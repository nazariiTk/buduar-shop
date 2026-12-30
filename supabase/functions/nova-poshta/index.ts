import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { getCorsHeaders } from '../_shared/cors.ts'

interface NovaPoshtaRequest {
  calledMethod?: unknown
  methodProperties?: unknown
}

function clampLimit(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw)
  if (!Number.isInteger(num) || num < 1) return fallback
  return Math.min(num, max)
}

function cleanString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return ''
  return raw.trim().slice(0, maxLen)
}

serve(async (req: Request): Promise<Response> => {
  const corsHeaders = getCorsHeaders(req)

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  try {
    let rawBody: unknown
    try {
      rawBody = await req.json()
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as NovaPoshtaRequest
    const calledMethod = typeof body.calledMethod === 'string' ? body.calledMethod : ''
    const props = (body.methodProperties && typeof body.methodProperties === 'object'
      ? body.methodProperties
      : {}) as Record<string, unknown>

    const npApiKey = Deno.env.get('NP_API_KEY')
    if (!npApiKey) {
      console.error('NP_API_KEY is not configured on the server')
      return new Response(JSON.stringify({ error: 'Сервіс доставки тимчасово недоступний' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    let modelName: string
    let safeProperties: Record<string, string | number>

    if (calledMethod === 'searchSettlements') {
      const cityName = cleanString(props.CityName, 100)
      if (cityName.length < 2) {
        return new Response(JSON.stringify({ success: true, data: [{ Addresses: [] }] }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      modelName = 'Address'
      safeProperties = {
        CityName: cityName,
        Limit: clampLimit(props.Limit, 7, 20),
        Language: 'UA',
      }
    } else if (calledMethod === 'getWarehouses') {
      const settlementRef = cleanString(props.SettlementRef, 64)
      const cityRef = cleanString(props.CityRef, 64)
      if (!settlementRef && !cityRef) {
        return new Response(JSON.stringify({ error: 'SettlementRef or CityRef is required' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      modelName = 'AddressGeneral'
      safeProperties = {
        FindByString: cleanString(props.FindByString, 100),
        Page: clampLimit(props.Page, 1, 10),
        Limit: clampLimit(props.Limit, 20, 50),
        Language: 'UA',
      }
      if (settlementRef) safeProperties.SettlementRef = settlementRef
      if (cityRef) safeProperties.CityRef = cityRef
    } else {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const response = await fetch('https://api.novaposhta.ua/v2.0/json/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        apiKey: npApiKey,
        modelName,
        calledMethod,
        methodProperties: safeProperties,
      }),
    })

    const data: unknown = await response.json()

    return new Response(JSON.stringify(data), {
      status: response.status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error: unknown) {
    console.error('Nova Poshta proxy error:', error)
    return new Response(JSON.stringify({ error: 'Помилка звернення до сервісу доставки' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    })
  }
})
