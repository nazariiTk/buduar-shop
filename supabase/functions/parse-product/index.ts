import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getCorsHeaders } from '../_shared/cors.ts'

const MAX_PROMPT_LENGTH = 20000

interface GroqErrorPayload {
  error?: string | { message?: string }
}

serve(async (req: Request): Promise<Response> => {
  const corsHeaders = getCorsHeaders(req)

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    if (req.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 405,
      })
    }

    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } }
    )

    const {
      data: { user },
      error: userError,
    } = await supabaseClient.auth.getUser()

    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      })
    }

    // Strictly require administrator privileges (prevent buyers from abusing Groq API quota)
    const { data: isAdmin, error: adminErr } = await supabaseClient.rpc('is_sync_admin')
    if (adminErr || isAdmin !== true) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      })
    }

    let promptText = ''
    try {
      const body: unknown = await req.json()
      if (body && typeof body === 'object' && 'promptText' in body) {
        const raw = (body as { promptText?: unknown }).promptText
        if (typeof raw === 'string') {
          promptText = raw.trim()
        }
      }
    } catch {
      return new Response(JSON.stringify({ error: 'Request body must be valid JSON' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    if (!promptText) {
      return new Response(JSON.stringify({ error: 'promptText is required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    if (promptText.length > MAX_PROMPT_LENGTH) {
      return new Response(JSON.stringify({ error: 'promptText exceeds maximum allowed length' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const groqApiKey = Deno.env.get('GROQ_API_KEY')
    if (!groqApiKey) {
      console.error('GROQ_API_KEY is not configured on the server')
      return new Response(JSON.stringify({ error: { code: 'PARSER_CONFIG_ERROR', message: 'Сервіс тимчасово недоступний' } }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      })
    }
    const groqModel = Deno.env.get('GROQ_MODEL') ?? 'openai/gpt-oss-120b'

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${groqApiKey}`,
      },
      body: JSON.stringify({
        model: groqModel,
        messages: [{ role: 'user', content: promptText }],
        temperature: 0.1,
        response_format: { type: 'json_object' },
      }),
    })

    const responseText = await response.text()
    let data: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(responseText)
      data = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
    } catch {
      console.error('Groq returned non-JSON response:', response.status)
      data = { error: 'Invalid upstream response' }
    }

    const headers = new Headers({
      ...corsHeaders,
      'Content-Type': 'application/json',
      'x-ratelimit-limit-requests': response.headers.get('x-ratelimit-limit-requests') || '',
      'x-ratelimit-remaining-requests': response.headers.get('x-ratelimit-remaining-requests') || '',
      'x-ratelimit-reset-requests': response.headers.get('x-ratelimit-reset-requests') || '',
      'x-ratelimit-limit-tokens': response.headers.get('x-ratelimit-limit-tokens') || '',
      'x-ratelimit-remaining-tokens': response.headers.get('x-ratelimit-remaining-tokens') || '',
      'x-ratelimit-reset-tokens': response.headers.get('x-ratelimit-reset-tokens') || '',
    })

    if (!response.ok) {
      const errData = data as GroqErrorPayload
      console.error('Groq API error:', response.status, errData.error)
      return new Response(JSON.stringify({
        error: {
          code: 'GROQ_API_ERROR',
          message: 'Помилка зовнішнього AI-сервісу',
          providerStatus: response.status,
        },
      }), {
        status: 502,
        headers,
      })
    }

    return new Response(JSON.stringify(data), {
      status: 200,
      headers,
    })
  } catch (error: unknown) {
    console.error('Unexpected parse-product error:', error)
    return new Response(JSON.stringify({ error: { code: 'PARSER_ERROR', message: 'Помилка сервера' } }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    })
  }
})
