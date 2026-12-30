import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getCorsHeaders, resolveAllowedOrigin } from '../_shared/cors.ts'

const MONO_API = 'https://api.monobank.ua'
const MAX_CART_ITEMS = 50
const MAX_ITEM_QTY = 99
const ALLOWED_DELIVERY_TYPES = new Set(['np_branch', 'np_courier', 'pickup'])
const ALLOWED_PAYMENT_TYPES = new Set(['monobank', 'upon_receipt', 'card_online'])
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface CartItemInput {
  id?: unknown
  quantity?: unknown
}

interface OrderRequestBody {
  first_name?: unknown
  last_name?: unknown
  phone?: unknown
  email?: unknown
  delivery_type?: unknown
  payment_type?: unknown
  comment?: unknown
  city?: unknown
  city_ref?: unknown
  branch?: unknown
  branch_ref?: unknown
  courier_address?: unknown
  pickup_shop_id?: unknown
  pickup_shop_name?: unknown
  user_agent?: unknown
  referrer?: unknown
  origin?: unknown
  items?: unknown
}

interface ProductRow {
  id: number
  name: string | null
  slug: string | null
  is_active: boolean
  discount_percent: number | null
  discount_ends_at: string | null
}

interface NamedRelation {
  name: string | null
}

interface SkuMetaRow {
  article_id: number
  product_id: number
  products: ProductRow | ProductRow[] | null
  colors: NamedRelation | NamedRelation[] | null
  sizes: NamedRelation | NamedRelation[] | null
}

interface ProductPhotoRow {
  product_id: number
  url: string
  is_main: boolean
  sort_order: number | null
}

interface StockInfo {
  price: number
  total_quantity: number
}

interface ValidatedOrderItem {
  article_id: number
  product_name: string
  product_slug: string | null
  color: string | null
  size: string | null
  image_url: string | null
  price: number
  quantity: number
  total: number
}

interface MonoBasketItem {
  name: string
  qty: number
  sum: number
  unit: string
  code: string
}

function jsonResponse(body: Record<string, unknown>, status: number, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function sanitizeText(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, maxLen)
}

function firstRelation<T>(rel: T | T[] | null | undefined): T | null {
  if (!rel) return null
  return Array.isArray(rel) ? (rel[0] ?? null) : rel
}

serve(async (req: Request): Promise<Response> => {
  const corsHeaders = getCorsHeaders(req)

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders)
  }

  try {
    let rawBody: unknown
    try {
      rawBody = await req.json()
    } catch {
      return jsonResponse({ error: 'Некоректний формат запиту' }, 400, corsHeaders)
    }

    if (!rawBody || typeof rawBody !== 'object') {
      return jsonResponse({ error: 'Некоректний формат запиту' }, 400, corsHeaders)
    }

    const body = rawBody as OrderRequestBody

    const firstName = sanitizeText(body.first_name, 100)
    const lastName = sanitizeText(body.last_name, 100)
    const phone = sanitizeText(body.phone, 32)
    const email = sanitizeText(body.email, 254)
    const deliveryType = sanitizeText(body.delivery_type, 32)
    const paymentType = sanitizeText(body.payment_type, 32)

    if (!firstName || !lastName || !phone || !email || !deliveryType || !paymentType) {
      return jsonResponse({ error: 'Заповніть усі обов\'язкові поля' }, 400, corsHeaders)
    }

    if (phone.replace(/\D/g, '').length < 10) {
      return jsonResponse({ error: 'Невірний номер телефону' }, 400, corsHeaders)
    }

    if (!EMAIL_REGEX.test(email)) {
      return jsonResponse({ error: 'Невірний формат email' }, 400, corsHeaders)
    }

    if (!ALLOWED_DELIVERY_TYPES.has(deliveryType)) {
      return jsonResponse({ error: 'Некоректний спосіб доставки' }, 400, corsHeaders)
    }

    if (!ALLOWED_PAYMENT_TYPES.has(paymentType)) {
      return jsonResponse({ error: 'Некоректний спосіб оплати' }, 400, corsHeaders)
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return jsonResponse({ error: 'Кошик порожній' }, 400, corsHeaders)
    }

    if (body.items.length > MAX_CART_ITEMS) {
      return jsonResponse({ error: 'Забагато позицій у замовленні' }, 400, corsHeaders)
    }

    // Aggregate quantities by article_id to prevent duplicate-item stock bypass
    const requestedQtyMap = new Map<number, number>()
    for (const rawItem of body.items) {
      if (!rawItem || typeof rawItem !== 'object') {
        return jsonResponse({ error: 'Некоректна позиція в кошику' }, 400, corsHeaders)
      }
      const item = rawItem as CartItemInput
      const articleId = Number(item.id)
      const reqQty = Number(item.quantity)

      if (!Number.isInteger(articleId) || articleId <= 0) {
        return jsonResponse({ error: 'Некоректний ідентифікатор товару' }, 400, corsHeaders)
      }

      if (!Number.isInteger(reqQty) || reqQty < 1 || reqQty > MAX_ITEM_QTY) {
        return jsonResponse({ error: 'Некоректна кількість товару' }, 400, corsHeaders)
      }

      const nextQty = (requestedQtyMap.get(articleId) ?? 0) + reqQty
      if (nextQty > MAX_ITEM_QTY) {
        return jsonResponse({ error: `Перевищено максимальну кількість для одного товару (${MAX_ITEM_QTY})` }, 400, corsHeaders)
      }
      requestedQtyMap.set(articleId, nextQty)
    }

    const uniqueArticleIds = Array.from(requestedQtyMap.keys())

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
      return jsonResponse({ error: 'Помилка конфігурації сервера' }, 500, corsHeaders)
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey)

    const authorization = req.headers.get('Authorization')
    let userId: string | null = null
    if (authorization?.startsWith('Bearer ')) {
      const { data: userData } = await supabase.auth.getUser(
        authorization.slice('Bearer '.length)
      )
      userId = userData.user?.id || null
    }

    // 1. Fetch SKU + active product metadata from DB (never trust client metadata/prices/discounts)
    const { data: skuRows, error: skuError } = await supabase
      .from('product_skus')
      .select('article_id, product_id, products!inner(id, name, slug, is_active, discount_percent, discount_ends_at), colors(name), sizes(name)')
      .in('article_id', uniqueArticleIds)
      .eq('products.is_active', true)

    if (skuError) throw skuError

    const skuMetaMap = new Map<number, {
      productId: number
      name: string
      slug: string | null
      color: string | null
      size: string | null
      discountPercent: number
    }>()
    const productIds = new Set<number>()
    const nowMs = Date.now()

    for (const rawRow of (skuRows ?? []) as unknown as SkuMetaRow[]) {
      const prod = firstRelation(rawRow.products)
      if (!prod || !prod.is_active) continue

      const rawPct = Number(prod.discount_percent ?? 0)
      let activeDiscount = 0
      if (rawPct > 0) {
        if (!prod.discount_ends_at) {
          activeDiscount = Math.min(90, Math.round(rawPct))
        } else {
          const endsMs = new Date(prod.discount_ends_at).getTime()
          if (!Number.isFinite(endsMs) || endsMs > nowMs) {
            activeDiscount = Math.min(90, Math.round(rawPct))
          }
        }
      }

      const colorRel = firstRelation(rawRow.colors)
      const sizeRel = firstRelation(rawRow.sizes)

      productIds.add(prod.id)
      skuMetaMap.set(rawRow.article_id, {
        productId: prod.id,
        name: prod.name || `Товар #${rawRow.article_id}`,
        slug: prod.slug || null,
        color: colorRel?.name || null,
        size: sizeRel?.name || null,
        discountPercent: activeDiscount,
      })
    }

    // 2. Fetch main product photos from DB
    const photoMap = new Map<number, string>()
    if (productIds.size > 0) {
      const { data: photoRows } = await supabase
        .from('product_photos')
        .select('product_id, url, is_main, sort_order')
        .in('product_id', Array.from(productIds))
        .order('is_main', { ascending: false })
        .order('sort_order', { ascending: true })

      for (const photo of (photoRows ?? []) as ProductPhotoRow[]) {
        if (!photoMap.has(photo.product_id) && photo.url) {
          photoMap.set(photo.product_id, photo.url)
        }
      }
    }

    // 3. Fetch live prices & stock from product_view (excluding deleted rows and warehouses 1, 183)
    const { data: dbItems, error: dbError } = await supabase
      .from('product_view')
      .select('article_id, price, quantity')
      .in('article_id', uniqueArticleIds)
      .eq('is_deleted', false)

    if (dbError) throw dbError

    const stockMap = new Map<number, StockInfo>()
    for (const row of (dbItems ?? []) as Array<{ article_id: number; price: number | string; quantity: number | string }>) {
      const id = Number(row.article_id)
      if (!stockMap.has(id)) {
        stockMap.set(id, { price: Number(row.price), total_quantity: 0 })
      }
      const current = stockMap.get(id)!
      current.total_quantity += Number(row.quantity) || 0
    }

    // 4. Validate each aggregated SKU against active product, price, and live stock
    let subtotal = 0
    const validatedOrderItems: ValidatedOrderItem[] = []
    const monoBasketOrder: MonoBasketItem[] = []

    for (const [articleId, reqQty] of requestedQtyMap.entries()) {
      const meta = skuMetaMap.get(articleId)
      const dbInfo = stockMap.get(articleId)

      if (!meta || !dbInfo) {
        return jsonResponse({ error: `Товар (артикул #${articleId}) недоступний або знятий з продажу.` }, 400, corsHeaders)
      }

      if (!Number.isFinite(dbInfo.price) || dbInfo.price <= 0) {
        return jsonResponse({ error: `Некоректна ціна для товару "${meta.name}".` }, 400, corsHeaders)
      }

      if (dbInfo.total_quantity < reqQty) {
        return jsonResponse({
          error: `Недостатньо на складі: "${meta.name}". Доступно: ${dbInfo.total_quantity}`,
        }, 400, corsHeaders)
      }

      const unitPrice = meta.discountPercent > 0
        ? Math.round((dbInfo.price * (100 - meta.discountPercent)) / 100)
        : dbInfo.price
      const itemTotal = unitPrice * reqQty
      subtotal += itemTotal

      validatedOrderItems.push({
        article_id: articleId,
        product_name: meta.name,
        product_slug: meta.slug,
        color: meta.color,
        size: meta.size,
        image_url: photoMap.get(meta.productId) ?? null,
        price: unitPrice,
        quantity: reqQty,
        total: itemTotal,
      })

      monoBasketOrder.push({
        name: `${meta.name}${meta.size ? ` (${meta.size})` : ''}`,
        qty: reqQty,
        sum: Math.round(unitPrice * 100),
        unit: 'шт.',
        code: String(articleId),
      })
    }

    if (!Number.isFinite(subtotal) || subtotal <= 0) {
      return jsonResponse({ error: 'Некоректна сума замовлення' }, 400, corsHeaders)
    }

    // 5. Save order and order_items (rollback order if order_items insert fails)
    const pickupShopId = body.pickup_shop_id !== null && body.pickup_shop_id !== undefined && body.pickup_shop_id !== ''
      ? Number(body.pickup_shop_id)
      : null

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert({
        first_name: firstName,
        last_name: lastName,
        phone,
        email,
        delivery_type: deliveryType,
        payment_type: paymentType,
        payment_status: 'pending',
        comment: sanitizeText(body.comment, 1000),
        city: sanitizeText(body.city, 200),
        city_ref: sanitizeText(body.city_ref, 100),
        branch: sanitizeText(body.branch, 300),
        branch_ref: sanitizeText(body.branch_ref, 100),
        courier_address: deliveryType === 'np_courier' ? sanitizeText(body.courier_address, 300) : null,
        pickup_shop_id: pickupShopId !== null && Number.isInteger(pickupShopId) && pickupShopId > 0 ? pickupShopId : null,
        pickup_shop_name: sanitizeText(body.pickup_shop_name, 200),
        subtotal,
        total: subtotal,
        user_agent: sanitizeText(body.user_agent, 500),
        referrer: sanitizeText(body.referrer, 500),
        user_id: userId,
      })
      .select('id, order_number')
      .single()

    if (orderError) throw orderError

    const itemsToInsert = validatedOrderItems.map((i) => ({ ...i, order_id: order.id }))
    const { error: itemsError } = await supabase
      .from('order_items')
      .insert(itemsToInsert)

    if (itemsError) {
      // Clean up orphan order on failure
      await supabase.from('orders').delete().eq('id', order.id)
      throw itemsError
    }

    // 6. Create Monobank invoice if online payment is selected
    let paymentUrl: string | null = null
    let invoiceId: string | null = null

    if (paymentType === 'monobank' || paymentType === 'card_online') {
      const monoToken = Deno.env.get('MONOBANK_TOKEN')
      if (monoToken) {
        try {
          const webhookUrl = `${supabaseUrl}/functions/v1/monobank-webhook`
          const safeOrigin = resolveAllowedOrigin(typeof body.origin === 'string' ? body.origin : null)
          const redirectUrl = `${safeOrigin}/checkout?order=${encodeURIComponent(order.order_number)}&status=success`

          const monoPayload = {
            amount: Math.round(subtotal * 100),
            ccy: 980,
            merchantPaymInfo: {
              reference: order.order_number,
              destination: `Оплата замовлення ${order.order_number} у бутику «Будуар»`,
              basketOrder: monoBasketOrder,
            },
            redirectUrl,
            webHookUrl: webhookUrl,
            validity: 3600,
            paymentType: 'debit',
          }

          const monoResp = await fetch(`${MONO_API}/api/merchant/invoice/create`, {
            method: 'POST',
            headers: {
              'X-Token': monoToken,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(monoPayload),
          })

          const monoData = (await monoResp.json()) as { invoiceId?: string; pageUrl?: string }

          if (!monoResp.ok) {
            console.error('Monobank invoice creation failed:', monoResp.status, monoData)
          } else if (monoData.invoiceId && monoData.pageUrl) {
            invoiceId = monoData.invoiceId
            paymentUrl = monoData.pageUrl

            await supabase
              .from('orders')
              .update({ payment_invoice_id: invoiceId })
              .eq('id', order.id)
          }
        } catch (monoErr: unknown) {
          console.error('Error contacting Monobank API:', monoErr)
        }
      }
    }

    return jsonResponse({
      success: true,
      order_number: order.order_number,
      payment_url: paymentUrl,
      invoice_id: invoiceId,
    }, 200, corsHeaders)
  } catch (err: unknown) {
    console.error('Order error:', err)
    return jsonResponse({ error: 'Помилка при оформленні замовлення. Спробуйте пізніше.' }, 500, corsHeaders)
  }
})
