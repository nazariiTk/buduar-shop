-- ============================================================================
-- Оптимізація синхронізації та онлайн-пошуку для мобільного додатку
-- «Будуар Продавець» (is_seller_or_admin()):
-- 1. Виправлення product_view: видалені рядки stocks (s.is_deleted = true)
--    відфільтровуються в ON, щоб 79 активних артикулів не зникали з бази.
-- 2. get_seller_sync_status(p_since): точний серверний час, watermark змін
--    за індексами updated_at та точна кількість артикулів для прогрес-бару.
-- 3. get_seller_catalog_page(p_since, p_after_article_id, p_article_limit):
--    швидка інкрементальна (за updated_at) та повна keyset-синхронізація
--    по article_id без накладних витрат RLS на кожному з 80k+ рядків.
-- 4. search_seller_catalog(...): швидкий онлайн-пошук за штрихкодом,
--    артикулом/назвою (pg_trgm) або article_id з усіма складами кожного товару.
-- ============================================================================

-- 1. Виправляємо LEFT JOIN stocks у product_view (не ховаємо живі артикули зі старими видаленими залишками)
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
  a.is_deleted AS is_deleted
FROM public.articles a
LEFT JOIN public.units u ON a.unit_id = u.id
LEFT JOIN public.stocks s
  ON s.article_id = a.id
  AND s.office_id NOT IN (1, 183)
  AND NOT COALESCE(s.is_deleted, false)
LEFT JOIN public.shops sh ON s.office_id = sh.id;

REVOKE ALL ON public.product_view FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.product_view TO anon, authenticated, service_role;

-- 2. Статус синхронізації продавця (серверний час, мітка останніх змін, точна к-ть артикулів)
CREATE OR REPLACE FUNCTION public.get_seller_sync_status(
  p_since timestamptz DEFAULT NULL
)
RETURNS TABLE (
  server_time timestamptz,
  latest_change_at timestamptz,
  total_articles bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_server_time timestamptz := now();
  v_max_article_ts timestamptz;
  v_max_stock_ts timestamptz;
  v_max_meta_ts timestamptz;
  v_latest timestamptz;
  v_total bigint := 0;
BEGIN
  IF NOT (
    (auth.uid() IS NULL AND (session_user = 'postgres' OR auth.role() = 'service_role'))
    OR public.is_seller_or_admin()
  ) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  SELECT max(updated_at) INTO v_max_article_ts FROM public.articles;
  SELECT max(updated_at) INTO v_max_stock_ts FROM public.stocks;
  SELECT max(last_finished_at)
    INTO v_max_meta_ts
    FROM public.sync_metadata
    WHERE id IN ('stocks_sync', 'articles_sync');

  v_latest := NULLIF(
    GREATEST(
      COALESCE(v_max_article_ts, '-infinity'::timestamptz),
      COALESCE(v_max_stock_ts, '-infinity'::timestamptz),
      COALESCE(v_max_meta_ts, '-infinity'::timestamptz)
    ),
    '-infinity'::timestamptz
  );

  IF p_since IS NULL THEN
    SELECT count(*)
      INTO v_total
      FROM public.articles a
      WHERE NOT a.is_deleted;
  ELSIF v_latest IS NOT NULL AND v_latest <= p_since THEN
    v_total := 0;
  ELSE
    SELECT count(*)
      INTO v_total
      FROM (
        SELECT a.id AS article_id
        FROM public.articles a
        WHERE a.updated_at >= p_since
        UNION
        SELECT s.article_id
        FROM public.stocks s
        WHERE s.updated_at >= p_since
      ) changed;
  END IF;

  RETURN QUERY
  SELECT v_server_time, COALESCE(v_latest, v_server_time), COALESCE(v_total, 0::bigint);
END;
$$;

-- 3. Сторінка каталогу для синхронізації (повна коли p_since IS NULL, інкрементальна коли p_since IS NOT NULL)
CREATE OR REPLACE FUNCTION public.get_seller_catalog_page(
  p_since timestamptz DEFAULT NULL,
  p_after_article_id bigint DEFAULT 0,
  p_article_limit integer DEFAULT 1000
)
RETURNS TABLE (
  article_id bigint,
  code text,
  text_name text,
  full_name text,
  barcode text,
  price numeric,
  unit_name text,
  office_id bigint,
  shop_name text,
  shop_full_name text,
  shop_address text,
  quantity numeric,
  updated_at timestamptz,
  is_deleted boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_after bigint := greatest(coalesce(p_after_article_id, 0), 0);
  v_limit integer := least(greatest(coalesce(p_article_limit, 1000), 1), 2000);
BEGIN
  IF NOT (
    (auth.uid() IS NULL AND (session_user = 'postgres' OR auth.role() = 'service_role'))
    OR public.is_seller_or_admin()
  ) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  IF p_since IS NULL THEN
    RETURN QUERY
    WITH page_articles AS (
      SELECT a.id, a.code, a.text_name, a.full_name, a.barcode, a.price, a.unit_id, a.updated_at
      FROM public.articles a
      WHERE NOT a.is_deleted
        AND a.id > v_after
      ORDER BY a.id ASC
      LIMIT v_limit
    )
    SELECT
      pa.id AS article_id,
      pa.code,
      pa.text_name,
      pa.full_name,
      pa.barcode,
      pa.price,
      u.text_name AS unit_name,
      COALESCE(s.office_id, 0::bigint) AS office_id,
      COALESCE(sh.text_name, 'Немає на складі'::text) AS shop_name,
      sh.full_name AS shop_full_name,
      sh.address AS shop_address,
      COALESCE(s.quantity, 0::numeric) AS quantity,
      GREATEST(
        COALESCE(pa.updated_at, '1900-01-01 00:00:00+00'::timestamptz),
        COALESCE(s.updated_at, '1900-01-01 00:00:00+00'::timestamptz)
      ) AS updated_at,
      false AS is_deleted
    FROM page_articles pa
    LEFT JOIN public.units u ON u.id = pa.unit_id
    LEFT JOIN public.stocks s
      ON s.article_id = pa.id
      AND s.office_id NOT IN (1, 183)
      AND NOT COALESCE(s.is_deleted, false)
    LEFT JOIN public.shops sh ON sh.id = s.office_id
    ORDER BY pa.id ASC, COALESCE(s.office_id, 0::bigint) ASC;
  ELSE
    RETURN QUERY
    WITH changed_ids AS (
      SELECT sub.aid
      FROM (
        SELECT a.id AS aid
        FROM public.articles a
        WHERE a.updated_at >= p_since
          AND a.id > v_after
        UNION
        SELECT s.article_id AS aid
        FROM public.stocks s
        WHERE s.updated_at >= p_since
          AND s.article_id > v_after
      ) sub
      ORDER BY sub.aid ASC
      LIMIT v_limit
    )
    SELECT
      ci.aid AS article_id,
      COALESCE(a.code, ''::text) AS code,
      COALESCE(a.text_name, ''::text) AS text_name,
      COALESCE(a.full_name, ''::text) AS full_name,
      COALESCE(a.barcode, ''::text) AS barcode,
      COALESCE(a.price, 0::numeric) AS price,
      u.text_name AS unit_name,
      CASE
        WHEN a.id IS NULL OR a.is_deleted THEN 0::bigint
        ELSE COALESCE(s.office_id, 0::bigint)
      END AS office_id,
      CASE
        WHEN a.id IS NULL OR a.is_deleted THEN 'Немає на складі'::text
        ELSE COALESCE(sh.text_name, 'Немає на складі'::text)
      END AS shop_name,
      sh.full_name AS shop_full_name,
      sh.address AS shop_address,
      CASE
        WHEN a.id IS NULL OR a.is_deleted THEN 0::numeric
        ELSE COALESCE(s.quantity, 0::numeric)
      END AS quantity,
      GREATEST(
        COALESCE(a.updated_at, '1900-01-01 00:00:00+00'::timestamptz),
        COALESCE(s.updated_at, '1900-01-01 00:00:00+00'::timestamptz)
      ) AS updated_at,
      (a.id IS NULL OR a.is_deleted) AS is_deleted
    FROM changed_ids ci
    LEFT JOIN public.articles a ON a.id = ci.aid
    LEFT JOIN public.units u ON u.id = a.unit_id AND NOT COALESCE(a.is_deleted, true)
    LEFT JOIN public.stocks s
      ON s.article_id = a.id
      AND NOT COALESCE(a.is_deleted, true)
      AND s.office_id NOT IN (1, 183)
      AND NOT COALESCE(s.is_deleted, false)
    LEFT JOIN public.shops sh ON sh.id = s.office_id
    ORDER BY ci.aid ASC, COALESCE(s.office_id, 0::bigint) ASC;
  END IF;
END;
$$;

-- 4. Швидкий онлайн-пошук продавця (за article_id, штрихкодом або кодом/назвою з pg_trgm)
CREATE OR REPLACE FUNCTION public.search_seller_catalog(
  p_query text DEFAULT '',
  p_barcode_only boolean DEFAULT false,
  p_article_id bigint DEFAULT NULL,
  p_limit integer DEFAULT 60
)
RETURNS TABLE (
  article_id bigint,
  code text,
  text_name text,
  full_name text,
  barcode text,
  price numeric,
  unit_name text,
  office_id bigint,
  shop_name text,
  shop_full_name text,
  shop_address text,
  quantity numeric,
  updated_at timestamptz,
  is_deleted boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_q text := trim(coalesce(p_query, ''));
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_has_exact_barcode boolean := false;
BEGIN
  IF NOT (
    (auth.uid() IS NULL AND (session_user = 'postgres' OR auth.role() = 'service_role'))
    OR public.is_seller_or_admin()
  ) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  IF p_article_id IS NOT NULL THEN
    RETURN QUERY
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
      false AS is_deleted
    FROM public.articles a
    LEFT JOIN public.units u ON u.id = a.unit_id
    LEFT JOIN public.stocks s
      ON s.article_id = a.id
      AND s.office_id NOT IN (1, 183)
      AND NOT COALESCE(s.is_deleted, false)
    LEFT JOIN public.shops sh ON sh.id = s.office_id
    WHERE a.id = p_article_id
      AND NOT a.is_deleted
    ORDER BY COALESCE(s.office_id, 0::bigint) ASC;
    RETURN;
  END IF;

  IF v_q = '' THEN
    RETURN;
  END IF;

  IF coalesce(p_barcode_only, false) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.articles a
      WHERE NOT a.is_deleted
        AND a.barcode = v_q
    ) INTO v_has_exact_barcode;

    IF v_has_exact_barcode THEN
      RETURN QUERY
      WITH matched AS (
        SELECT a.id, a.code, a.text_name, a.full_name, a.barcode, a.price, a.unit_id, a.updated_at
        FROM public.articles a
        WHERE NOT a.is_deleted
          AND a.barcode = v_q
        ORDER BY a.id ASC
        LIMIT v_limit
      )
      SELECT
        m.id AS article_id,
        m.code,
        m.text_name,
        m.full_name,
        m.barcode,
        m.price,
        u.text_name AS unit_name,
        COALESCE(s.office_id, 0::bigint) AS office_id,
        COALESCE(sh.text_name, 'Немає на складі'::text) AS shop_name,
        sh.full_name AS shop_full_name,
        sh.address AS shop_address,
        COALESCE(s.quantity, 0::numeric) AS quantity,
        GREATEST(
          COALESCE(m.updated_at, '1900-01-01 00:00:00+00'::timestamptz),
          COALESCE(s.updated_at, '1900-01-01 00:00:00+00'::timestamptz)
        ) AS updated_at,
        false AS is_deleted
      FROM matched m
      LEFT JOIN public.units u ON u.id = m.unit_id
      LEFT JOIN public.stocks s
        ON s.article_id = m.id
        AND s.office_id NOT IN (1, 183)
        AND NOT COALESCE(s.is_deleted, false)
      LEFT JOIN public.shops sh ON sh.id = s.office_id
      ORDER BY m.id ASC, COALESCE(s.office_id, 0::bigint) ASC;
      RETURN;
    END IF;

    RETURN QUERY
    WITH matched AS (
      SELECT a.id, a.code, a.text_name, a.full_name, a.barcode, a.price, a.unit_id, a.updated_at
      FROM public.articles a
      WHERE NOT a.is_deleted
        AND a.barcode ILIKE '%' || v_q || '%'
      ORDER BY a.id ASC
      LIMIT v_limit
    )
    SELECT
      m.id AS article_id,
      m.code,
      m.text_name,
      m.full_name,
      m.barcode,
      m.price,
      u.text_name AS unit_name,
      COALESCE(s.office_id, 0::bigint) AS office_id,
      COALESCE(sh.text_name, 'Немає на складі'::text) AS shop_name,
      sh.full_name AS shop_full_name,
      sh.address AS shop_address,
      COALESCE(s.quantity, 0::numeric) AS quantity,
      GREATEST(
        COALESCE(m.updated_at, '1900-01-01 00:00:00+00'::timestamptz),
        COALESCE(s.updated_at, '1900-01-01 00:00:00+00'::timestamptz)
      ) AS updated_at,
      false AS is_deleted
    FROM matched m
    LEFT JOIN public.units u ON u.id = m.unit_id
    LEFT JOIN public.stocks s
      ON s.article_id = m.id
      AND s.office_id NOT IN (1, 183)
      AND NOT COALESCE(s.is_deleted, false)
    LEFT JOIN public.shops sh ON sh.id = s.office_id
    ORDER BY m.id ASC, COALESCE(s.office_id, 0::bigint) ASC;
    RETURN;
  END IF;

  RETURN QUERY
  WITH matched AS (
    SELECT a.id, a.code, a.text_name, a.full_name, a.barcode, a.price, a.unit_id, a.updated_at
    FROM public.articles a
    WHERE NOT a.is_deleted
      AND (
        a.code ILIKE '%' || v_q || '%'
        OR a.text_name ILIKE '%' || v_q || '%'
        OR a.full_name ILIKE '%' || v_q || '%'
        OR a.barcode ILIKE '%' || v_q || '%'
      )
    ORDER BY
      CASE
        WHEN lower(a.code) = lower(v_q) THEN 0
        WHEN lower(a.code) LIKE lower(v_q) || '%' THEN 1
        ELSE 2
      END,
      a.id ASC
    LIMIT v_limit
  )
  SELECT
    m.id AS article_id,
    m.code,
    m.text_name,
    m.full_name,
    m.barcode,
    m.price,
    u.text_name AS unit_name,
    COALESCE(s.office_id, 0::bigint) AS office_id,
    COALESCE(sh.text_name, 'Немає на складі'::text) AS shop_name,
    sh.full_name AS shop_full_name,
    sh.address AS shop_address,
    COALESCE(s.quantity, 0::numeric) AS quantity,
    GREATEST(
      COALESCE(m.updated_at, '1900-01-01 00:00:00+00'::timestamptz),
      COALESCE(s.updated_at, '1900-01-01 00:00:00+00'::timestamptz)
    ) AS updated_at,
    false AS is_deleted
  FROM matched m
  LEFT JOIN public.units u ON u.id = m.unit_id
  LEFT JOIN public.stocks s
    ON s.article_id = m.id
    AND s.office_id NOT IN (1, 183)
    AND NOT COALESCE(s.is_deleted, false)
  LEFT JOIN public.shops sh ON sh.id = s.office_id
  ORDER BY
    CASE
      WHEN lower(m.code) = lower(v_q) THEN 0
      WHEN lower(m.code) LIKE lower(v_q) || '%' THEN 1
      ELSE 2
    END,
    m.id ASC,
    COALESCE(s.office_id, 0::bigint) ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_seller_sync_status(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_seller_sync_status(timestamptz) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_seller_catalog_page(timestamptz, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_seller_catalog_page(timestamptz, bigint, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.search_seller_catalog(text, boolean, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_seller_catalog(text, boolean, bigint, integer) TO authenticated, service_role;
