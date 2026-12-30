import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { Buffer } from 'node:buffer'
import { createVerify } from 'node:crypto'

const MONO_API = 'https://api.monobank.ua'
const KEY_REFRESH_COOLDOWN_MS = 60_000

let cachedPubKey: string | null = null
let lastKeyRefreshAt = 0

interface MonobankWebhookPayload {
  invoiceId?: unknown
  status?: unknown
  reference?: unknown
  amount?: unknown
  ccy?: unknown
  modifiedDate?: unknown
}

interface OrderRecord {
  id: number
  order_number: string
  payment_status: string | null
  status: string | null
  total: number | string | null
  payment_invoice_id: string | null
  confirmed_at: string | null
  payment_details: { modifiedDate?: string } | null
}

async function getPubKey(token: string, forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && cachedPubKey) return cachedPubKey

  const now = Date.now()
  if (forceRefresh && now - lastKeyRefreshAt < KEY_REFRESH_COOLDOWN_MS) {
    return cachedPubKey
  }

  const resp = await fetch(`${MONO_API}/api/merchant/pubkey`, {
    headers: { 'X-Token': token },
  })
  if (!resp.ok) {
    console.error(`Failed to fetch Monobank pubkey: ${resp.status}`)
    return null
  }
  const data = (await resp.json()) as { key?: string }
  if (!data.key || typeof data.key !== 'string') {
    console.error('Monobank pubkey response missing key')
    return null
  }

  cachedPubKey = data.key
  lastKeyRefreshAt = now
  return cachedPubKey
}

async function verifySignature(rawBody: Uint8Array, xSignB64: string, token: string): Promise<boolean> {
  try {
    const pubKeyB64 = await getPubKey(token, false)
    if (!pubKeyB64) return false

    const pemStr = Buffer.from(pubKeyB64, 'base64').toString('utf-8')
    const signature = Buffer.from(xSignB64, 'base64')

    const verify = createVerify('SHA256')
    verify.update(rawBody)
    if (verify.verify(pemStr, signature)) {
      return true
    }

    // Cooldown-protected single key refresh in case Monobank rotated its signing key
    const freshPubKeyB64 = await getPubKey(token, true)
    if (!freshPubKeyB64 || freshPubKeyB64 === pubKeyB64) {
      return false
    }

    const freshPemStr = Buffer.from(freshPubKeyB64, 'base64').toString('utf-8')
    const retryVerify = createVerify('SHA256')
    retryVerify.update(rawBody)
    return retryVerify.verify(freshPemStr, signature)
  } catch (err: unknown) {
    console.error('Signature verification error:', err)
    return false
  }
}

serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const token = Deno.env.get('MONOBANK_TOKEN')
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!token || !supabaseUrl || !serviceKey) {
    console.error('monobank-webhook missing required env vars')
    return new Response(JSON.stringify({ error: 'Server misconfigured' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const xSign = req.headers.get('X-Sign')
  if (!xSign) {
    return new Response(JSON.stringify({ error: 'Missing X-Sign header' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const rawBody = new Uint8Array(await req.arrayBuffer())
  const isValid = await verifySignature(rawBody, xSign, token)

  if (!isValid) {
    console.error('Invalid Monobank signature')
    return new Response(JSON.stringify({ error: 'Invalid signature' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  let payload: MonobankWebhookPayload
  try {
    const text = new TextDecoder().decode(rawBody)
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Payload must be object')
    }
    payload = parsed as MonobankWebhookPayload
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const invoiceId = typeof payload.invoiceId === 'string' && payload.invoiceId.trim() ? payload.invoiceId.trim() : null
  const reference = typeof payload.reference === 'string' && payload.reference.trim() ? payload.reference.trim() : null
  const status = typeof payload.status === 'string' ? payload.status : ''

  if (!invoiceId && !reference) {
    return new Response(JSON.stringify({ error: 'Missing invoiceId and reference' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const supabase = createClient(supabaseUrl, serviceKey)

  try {
    // Parameterized lookups (no raw .or() string interpolation)
    let order: OrderRecord | null = null
    if (invoiceId) {
      const { data, error } = await supabase
        .from('orders')
        .select('id, order_number, payment_status, status, total, payment_invoice_id, confirmed_at, payment_details')
        .eq('payment_invoice_id', invoiceId)
        .limit(1)
        .maybeSingle()
      if (error) throw error
      order = (data as OrderRecord | null)
    }

    if (!order && reference) {
      const { data, error } = await supabase
        .from('orders')
        .select('id, order_number, payment_status, status, total, payment_invoice_id, confirmed_at, payment_details')
        .eq('order_number', reference)
        .limit(1)
        .maybeSingle()
      if (error) throw error
      order = (data as OrderRecord | null)
    }

    if (!order) {
      console.warn(`Order not found for invoice=${invoiceId} reference=${reference}`)
      return new Response(JSON.stringify({ received: true, note: 'Order not found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    // Stale webhook protection
    const prevModified = order.payment_details?.modifiedDate
    const nextModified = typeof payload.modifiedDate === 'string' ? payload.modifiedDate : null
    if (prevModified && nextModified) {
      const prevMs = new Date(prevModified).getTime()
      const nextMs = new Date(nextModified).getTime()
      if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) {
        return new Response(JSON.stringify({ status: 'ignored_stale', order_number: order.order_number }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
    }

    const currentPayStatus = order.payment_status || 'pending'
    let newPaymentStatus = currentPayStatus
    let newOrderStatus = order.status || 'new'

    if (status === 'success') {
      // Idempotency: already paid
      if (currentPayStatus === 'paid') {
        return new Response(JSON.stringify({ status: 'ok', order_number: order.order_number }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      // Do not resurrect refunded orders
      if (currentPayStatus === 'refunded') {
        return new Response(JSON.stringify({ status: 'ignored_refunded', order_number: order.order_number }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      // Verify paid currency and amount match DB order total
      const expectedAmount = Math.round(Number(order.total ?? 0) * 100)
      const paidAmount = Number(payload.amount)
      const paidCcy = Number(payload.ccy)
      if (paidCcy !== 980 || !Number.isInteger(paidAmount) || paidAmount !== expectedAmount) {
        console.error(`Payment mismatch for order ${order.order_number}: expected ${expectedAmount} (980), got ${paidAmount} (${paidCcy})`)
        return new Response(JSON.stringify({ error: 'Amount or currency mismatch' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      newPaymentStatus = 'paid'
      if (newOrderStatus === 'new') {
        newOrderStatus = 'confirmed'
      }
    } else if (status === 'failure') {
      // Never regress a paid or refunded order back to failed
      if (currentPayStatus === 'paid' || currentPayStatus === 'refunded') {
        return new Response(JSON.stringify({ status: 'ignored_terminal', order_number: order.order_number }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      newPaymentStatus = 'failed'
    } else if (status === 'reversed') {
      newPaymentStatus = 'refunded'
    }

    const updatePayload: Record<string, unknown> = {
      payment_status: newPaymentStatus,
      status: newOrderStatus,
      payment_invoice_id: invoiceId || order.payment_invoice_id,
      payment_details: payload,
      updated_at: new Date().toISOString(),
    }

    if (status === 'success' && !order.confirmed_at) {
      updatePayload.confirmed_at = new Date().toISOString()
    }

    const { error: updateError } = await supabase
      .from('orders')
      .update(updatePayload)
      .eq('id', order.id)

    if (updateError) throw updateError

    return new Response(JSON.stringify({ status: 'ok', order_number: order.order_number }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err: unknown) {
    console.error('Error processing order update:', err)
    return new Response(JSON.stringify({ error: 'Internal error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
})
