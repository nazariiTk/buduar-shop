const ALLOWED_ORIGINS = new Set([
  'https://buduar.pp.ua',
  'https://www.buduar.pp.ua',
  'http://localhost:5173',
  'http://localhost:4173',
])

export const DEFAULT_SITE_ORIGIN = 'https://buduar.pp.ua'

export function resolveAllowedOrigin(origin: string | null | undefined): string {
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) {
    return origin
  }
  return DEFAULT_SITE_ORIGIN
}

export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin')
  const allowOrigin = origin && ALLOWED_ORIGINS.has(origin) ? origin : DEFAULT_SITE_ORIGIN

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}
