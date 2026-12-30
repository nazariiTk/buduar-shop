import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SITE_URL = (Deno.env.get('SITE_URL') || 'https://buduar.pp.ua').replace(/\/+$/, '')
const PAGE_SIZE = 1000

interface ProductSitemapRow {
  slug: string | null
  created_at: string | null
}

serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405 })
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

    const allProducts: ProductSitemapRow[] = []
    let from = 0

    while (true) {
      const { data: batch, error: productsError } = await supabase
        .from('products')
        .select('slug, created_at')
        .eq('is_active', true)
        .not('slug', 'is', null)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)

      if (productsError) throw productsError
      if (!batch || batch.length === 0) break

      allProducts.push(...(batch as ProductSitemapRow[]))
      if (batch.length < PAGE_SIZE) break
      from += PAGE_SIZE
    }

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE_URL}/</loc>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${SITE_URL}/catalog</loc>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${SITE_URL}/contacts</loc>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
`

    for (const product of allProducts) {
      if (!product.slug || !product.slug.trim()) continue
      const encodedSlug = encodeURIComponent(product.slug)
      const lastmod = product.created_at ? new Date(product.created_at) : new Date()
      const isoDate = Number.isNaN(lastmod.getTime()) ? new Date().toISOString() : lastmod.toISOString()
      xml += `  <url>
    <loc>${SITE_URL}/product/${encodedSlug}</loc>
    <lastmod>${isoDate}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>\n`
    }

    xml += `</urlset>`

    return new Response(req.method === 'HEAD' ? null : xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    })
  } catch (err: unknown) {
    console.error('Error generating sitemap:', err)
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
</urlset>`,
      {
        headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        status: 500,
      }
    )
  }
})
