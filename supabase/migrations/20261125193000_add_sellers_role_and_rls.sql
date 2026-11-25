-- ============================================================================
-- Роль продавця (sellers) та права читання повної бази артикулів/залишків 1С
-- ============================================================================

-- 1. Таблиця продавців (прив'язка до auth.users та магазину public.shops)
CREATE TABLE IF NOT EXISTS public.sellers (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_id integer REFERENCES public.shops(id) ON DELETE SET NULL,
  full_name text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sellers ENABLE ROW LEVEL SECURITY;

-- 2. Функція перевірки ролі продавця або адміністратора
CREATE OR REPLACE FUNCTION public.is_seller_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_sync_admin()
    OR EXISTS (
      SELECT 1 FROM public.sellers
      WHERE user_id = auth.uid()
        AND is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.is_seller_or_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_seller_or_admin() TO authenticated;

-- 3. RLS-політики для таблиці public.sellers
DROP POLICY IF EXISTS sellers_self_read ON public.sellers;
CREATE POLICY sellers_self_read ON public.sellers
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS admin_manage_sellers ON public.sellers;
CREATE POLICY admin_manage_sellers ON public.sellers
  FOR ALL TO authenticated
  USING (public.is_sync_admin())
  WITH CHECK (public.is_sync_admin());

-- 4. Політики читання (read-only) для персоналу (продавці та адміни)
--    Існуючі політики public_read_* та admin_manage_* залишаються без змін.
DROP POLICY IF EXISTS staff_read_articles ON public.articles;
CREATE POLICY staff_read_articles ON public.articles
  FOR SELECT TO authenticated
  USING (public.is_seller_or_admin());

DROP POLICY IF EXISTS staff_read_stocks ON public.stocks;
CREATE POLICY staff_read_stocks ON public.stocks
  FOR SELECT TO authenticated
  USING (public.is_seller_or_admin());

DROP POLICY IF EXISTS staff_read_sync_metadata ON public.sync_metadata;
CREATE POLICY staff_read_sync_metadata ON public.sync_metadata
  FOR SELECT TO authenticated
  USING (public.is_seller_or_admin());

-- 5. Індекси продуктивності для пошуку та інкрементальної синхронізації
CREATE INDEX IF NOT EXISTS articles_barcode_idx ON public.articles (barcode);
CREATE INDEX IF NOT EXISTS articles_code_idx ON public.articles (code);
CREATE INDEX IF NOT EXISTS articles_updated_at_idx ON public.articles (updated_at);
CREATE INDEX IF NOT EXISTS stocks_updated_at_idx ON public.stocks (updated_at);
