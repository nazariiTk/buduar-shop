-- ============================================================================
-- 1. Виключаємо залишки зі складів "5 Головний Офіс" (1) та "4 FRIENDS" (183)
-- 2. Покращуємо пошук у get_unlinked_articles / get_unlinked_articles_count
-- 3. Додаємо поля знижок (discount_percent, discount_ends_at) до public.products
-- ============================================================================

-- 1. Оновлюємо product_view, щоб залишки зі складів 1 та 183 не підтягувалися
CREATE OR REPLACE VIEW public.product_view
WITH (security_invoker = true) AS
SELECT
  a.id AS article_id,
  a.code,
  a.text_name,
  a.full_name,
  a.barcode,
  a.price,
  u.text_name AS unit_name,
  COALESCE(s.office_id, 0::bigint) AS office_id,
  COALESCE(sh.text_name, 'Немає на складі'::text) AS shop_name,
  sh.full_name AS shop_full_name,
  sh.address AS shop_address,
  COALESCE(s.quantity, 0::numeric) AS quantity,
  GREATEST(
    COALESCE(a.updated_at, '1900-01-01 00:00:00+00'::timestamptz),
    COALESCE(s.updated_at, '1900-01-01 00:00:00+00'::timestamptz)
  ) AS updated_at,
  (a.is_deleted OR COALESCE(s.is_deleted, false)) AS is_deleted
FROM public.articles a
LEFT JOIN public.units u ON a.unit_id = u.id
LEFT JOIN public.stocks s ON s.article_id = a.id AND s.office_id NOT IN (1, 183)
LEFT JOIN public.shops sh ON s.office_id = sh.id;

REVOKE ALL ON public.product_view FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.product_view TO anon, authenticated, service_role;

-- 2. Покращуємо RPC пошуку непов'язаних артикулів (trim, full_name, barcode, not deleted, релевантність)
CREATE OR REPLACE FUNCTION public.get_unlinked_articles(
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_search text DEFAULT '',
  p_in_stock boolean DEFAULT true
)
RETURNS TABLE (
  code text,
  text_name text,
  total_quantity numeric,
  articles jsonb
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH params AS (
    SELECT trim(coalesce(p_search, '')) AS q
  ),
  available AS (
    SELECT
      pv.article_id,
      pv.code,
      pv.text_name,
      pv.barcode,
      pv.price,
      pv.quantity,
      pv.shop_name
    FROM public.product_view pv
    CROSS JOIN params p
    WHERE NOT pv.is_deleted
      AND NOT EXISTS (
        SELECT 1
        FROM public.product_skus ps
        WHERE ps.article_id = pv.article_id
      )
      AND (
        p.q = ''
        OR pv.code ILIKE '%' || p.q || '%'
        OR pv.text_name ILIKE '%' || p.q || '%'
        OR coalesce(pv.full_name, '') ILIKE '%' || p.q || '%'
        OR coalesce(pv.barcode, '') ILIKE '%' || p.q || '%'
      )
      AND (NOT coalesce(p_in_stock, true) OR pv.quantity > 0)
  ),
  grouped AS (
    SELECT
      a.code,
      min(a.text_name) AS text_name,
      sum(coalesce(a.quantity, 0)) AS total_quantity,
      jsonb_agg(
        jsonb_build_object(
          'article_id', a.article_id,
          'code', a.code,
          'text_name', a.text_name,
          'barcode', a.barcode,
          'price', a.price,
          'quantity', a.quantity,
          'shop_name', a.shop_name
        )
        ORDER BY a.article_id
      ) AS articles
    FROM available a
    GROUP BY a.code
  )
  SELECT g.code, g.text_name, g.total_quantity, g.articles
  FROM grouped g
  CROSS JOIN params p
  ORDER BY
    CASE
      WHEN p.q = '' THEN 2
      WHEN lower(g.code) = lower(p.q) THEN 0
      WHEN lower(g.code) LIKE lower(p.q) || '%' THEN 1
      ELSE 2
    END,
    g.code
  LIMIT greatest(coalesce(p_limit, 50), 0)
  OFFSET greatest(coalesce(p_offset, 0), 0);
$$;

CREATE OR REPLACE FUNCTION public.get_unlinked_articles_count(
  p_search text DEFAULT '',
  p_in_stock boolean DEFAULT true
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH params AS (
    SELECT trim(coalesce(p_search, '')) AS q
  )
  SELECT count(DISTINCT pv.code)
  FROM public.product_view pv
  CROSS JOIN params p
  WHERE NOT pv.is_deleted
    AND NOT EXISTS (
      SELECT 1
      FROM public.product_skus ps
      WHERE ps.article_id = pv.article_id
    )
    AND (
      p.q = ''
      OR pv.code ILIKE '%' || p.q || '%'
      OR pv.text_name ILIKE '%' || p.q || '%'
      OR coalesce(pv.full_name, '') ILIKE '%' || p.q || '%'
      OR coalesce(pv.barcode, '') ILIKE '%' || p.q || '%'
    )
    AND (NOT coalesce(p_in_stock, true) OR pv.quantity > 0);
$$;

REVOKE ALL ON FUNCTION public.get_unlinked_articles(integer, integer, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unlinked_articles(integer, integer, text, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.get_unlinked_articles_count(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unlinked_articles_count(text, boolean) TO authenticated;

-- 3. Додаємо поля знижки до public.products
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS discount_percent integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_ends_at timestamptz NULL;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_discount_percent_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_discount_percent_check
  CHECK (discount_percent >= 0 AND discount_percent <= 90);
