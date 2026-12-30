-- ============================================================================
-- Оптимізація пошуку непов'язаних артикулів (get_unlinked_articles / count)
-- Причина попереднього HTTP 500: statement_timeout через SECURITY INVOKER +
-- повторну перевірку RLS на 59k+ рядках articles та 65k+ рядках stocks без pg_trgm
-- ============================================================================

-- 1. Підключаємо pg_trgm у схемі extensions та додаємо часткові GIN-індекси
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS articles_code_trgm_idx
  ON public.articles USING gin (code extensions.gin_trgm_ops)
  WHERE NOT is_deleted;

CREATE INDEX IF NOT EXISTS articles_text_name_trgm_idx
  ON public.articles USING gin (text_name extensions.gin_trgm_ops)
  WHERE NOT is_deleted;

CREATE INDEX IF NOT EXISTS articles_full_name_trgm_idx
  ON public.articles USING gin (full_name extensions.gin_trgm_ops)
  WHERE NOT is_deleted;

CREATE INDEX IF NOT EXISTS articles_barcode_trgm_idx
  ON public.articles USING gin (barcode extensions.gin_trgm_ops)
  WHERE NOT is_deleted;

-- Частковий B-tree індекс для швидкої перевірки позитивних залишків на дозволених складах
CREATE INDEX IF NOT EXISTS stocks_allowed_positive_article_idx
  ON public.stocks (article_id, office_id)
  INCLUDE (quantity)
  WHERE NOT is_deleted AND quantity > 0 AND office_id NOT IN (1, 183);

-- 2. Переписуємо get_unlinked_articles як SECURITY DEFINER з явною перевіркою адміністратора
-- та пагінацією по distinct code ДО агрегації залишків у jsonb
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
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_q text := trim(coalesce(p_search, ''));
  v_in_stock boolean := coalesce(p_in_stock, true);
  v_limit integer := greatest(coalesce(p_limit, 50), 0);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  IF NOT (
    (auth.uid() IS NULL AND (session_user = 'postgres' OR auth.role() = 'service_role'))
    OR public.is_sync_admin()
  ) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH page_codes AS (
    SELECT a.code
    FROM public.articles a
    WHERE NOT a.is_deleted
      AND a.code IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.product_skus ps
        WHERE ps.article_id = a.id
      )
      AND (
        v_q = ''
        OR a.code ILIKE '%' || v_q || '%'
        OR a.text_name ILIKE '%' || v_q || '%'
        OR coalesce(a.full_name, '') ILIKE '%' || v_q || '%'
        OR coalesce(a.barcode, '') ILIKE '%' || v_q || '%'
      )
      AND (
        NOT v_in_stock
        OR EXISTS (
          SELECT 1
          FROM public.stocks s
          WHERE s.article_id = a.id
            AND NOT s.is_deleted
            AND s.office_id NOT IN (1, 183)
            AND s.quantity > 0
        )
      )
    GROUP BY a.code
    ORDER BY
      CASE
        WHEN v_q = '' THEN 2
        WHEN lower(a.code) = lower(v_q) THEN 0
        WHEN lower(a.code) LIKE lower(v_q) || '%' THEN 1
        ELSE 2
      END,
      a.code
    LIMIT v_limit
    OFFSET v_offset
  ),
  grouped AS (
    SELECT
      a.code,
      min(a.text_name) AS text_name,
      sum(coalesce(s.quantity, 0::numeric)) AS total_quantity,
      jsonb_agg(
        jsonb_build_object(
          'article_id', a.id,
          'code', a.code,
          'text_name', a.text_name,
          'barcode', a.barcode,
          'price', a.price,
          'quantity', coalesce(s.quantity, 0::numeric),
          'shop_name', coalesce(sh.text_name, 'Немає на складі'::text)
        )
        ORDER BY a.id
      ) AS articles
    FROM page_codes pc
    JOIN public.articles a ON a.code = pc.code
    LEFT JOIN public.stocks s
      ON s.article_id = a.id
      AND NOT s.is_deleted
      AND s.office_id NOT IN (1, 183)
    LEFT JOIN public.shops sh ON sh.id = s.office_id
    WHERE NOT a.is_deleted
      AND NOT EXISTS (
        SELECT 1
        FROM public.product_skus ps
        WHERE ps.article_id = a.id
      )
      AND (
        v_q = ''
        OR a.code ILIKE '%' || v_q || '%'
        OR a.text_name ILIKE '%' || v_q || '%'
        OR coalesce(a.full_name, '') ILIKE '%' || v_q || '%'
        OR coalesce(a.barcode, '') ILIKE '%' || v_q || '%'
      )
      AND (
        NOT v_in_stock
        OR coalesce(s.quantity, 0::numeric) > 0
      )
    GROUP BY a.code
  )
  SELECT g.code, g.text_name, g.total_quantity, g.articles
  FROM grouped g
  ORDER BY
    CASE
      WHEN v_q = '' THEN 2
      WHEN lower(g.code) = lower(v_q) THEN 0
      WHEN lower(g.code) LIKE lower(v_q) || '%' THEN 1
      ELSE 2
    END,
    g.code;
END;
$$;

-- 3. Переписуємо get_unlinked_articles_count без зайвих JOIN до shops/units
CREATE OR REPLACE FUNCTION public.get_unlinked_articles_count(
  p_search text DEFAULT '',
  p_in_stock boolean DEFAULT true
)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_q text := trim(coalesce(p_search, ''));
  v_in_stock boolean := coalesce(p_in_stock, true);
  v_count bigint;
BEGIN
  IF NOT (
    (auth.uid() IS NULL AND (session_user = 'postgres' OR auth.role() = 'service_role'))
    OR public.is_sync_admin()
  ) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  SELECT count(DISTINCT a.code)
  INTO v_count
  FROM public.articles a
  WHERE NOT a.is_deleted
    AND a.code IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.product_skus ps
      WHERE ps.article_id = a.id
    )
    AND (
      v_q = ''
      OR a.code ILIKE '%' || v_q || '%'
      OR a.text_name ILIKE '%' || v_q || '%'
      OR coalesce(a.full_name, '') ILIKE '%' || v_q || '%'
      OR coalesce(a.barcode, '') ILIKE '%' || v_q || '%'
    )
    AND (
      NOT v_in_stock
      OR EXISTS (
        SELECT 1
        FROM public.stocks s
        WHERE s.article_id = a.id
          AND NOT s.is_deleted
          AND s.office_id NOT IN (1, 183)
          AND s.quantity > 0
      )
    );

  RETURN coalesce(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_unlinked_articles(integer, integer, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unlinked_articles(integer, integer, text, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_unlinked_articles_count(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unlinked_articles_count(text, boolean) TO authenticated, service_role;
