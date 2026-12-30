-- ============================================================================
-- Security Hardening:
-- 1. Lock down storage.objects ('products' bucket) to public read / admin write
-- 2. Restrict public.customers self-access from ALL to SELECT only
-- 3. Fix create_customer_profile() trigger (no unverified phone 1C hijack,
--    link guest orders only after email verification)
-- 4. Explicitly enable RLS on all 10 catalog/dictionary tables
-- 5. Harden public_read_articles & public_read_stocks (active products,
--    not deleted, exclude warehouses 1 and 183)
-- 6. Add explicit is_sync_admin() guard to save_parsed_product()
-- ============================================================================

-- 1. Storage bucket 'products': drop temporary allow-all policies & enforce admin writes
DROP POLICY IF EXISTS "TEMP_ALLOW_ALL 1ifhysk_0" ON storage.objects;
DROP POLICY IF EXISTS "TEMP_ALLOW_ALL 1ifhysk_1" ON storage.objects;
DROP POLICY IF EXISTS "TEMP_ALLOW_ALL 1ifhysk_2" ON storage.objects;
DROP POLICY IF EXISTS "TEMP_ALLOW_ALL 1ifhysk_3" ON storage.objects;
DROP POLICY IF EXISTS "Public Access to Product Images 1ifhysk_0" ON storage.objects;
DROP POLICY IF EXISTS "Public read products bucket" ON storage.objects;
DROP POLICY IF EXISTS "Admin insert products bucket" ON storage.objects;
DROP POLICY IF EXISTS "Admin update products bucket" ON storage.objects;
DROP POLICY IF EXISTS "Admin delete products bucket" ON storage.objects;

CREATE POLICY "Public read products bucket"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = 'products');

CREATE POLICY "Admin insert products bucket"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'products' AND public.is_sync_admin());

CREATE POLICY "Admin update products bucket"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'products' AND public.is_sync_admin())
  WITH CHECK (bucket_id = 'products' AND public.is_sync_admin());

CREATE POLICY "Admin delete products bucket"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'products' AND public.is_sync_admin());

-- 2. Customers: buyers may only SELECT their own row (never UPDATE discount/bonus/total_spent or DELETE)
DROP POLICY IF EXISTS customers_self_access ON public.customers;
DROP POLICY IF EXISTS customers_self_read ON public.customers;

CREATE POLICY customers_self_read
  ON public.customers FOR SELECT TO authenticated
  USING (auth_user_id = (SELECT auth.uid()));

-- 3. Fix create_customer_profile() trigger: prevent unverified phone/email hijacking
CREATE OR REPLACE FUNCTION public.create_customer_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.customers (
    auth_user_id, email, name, phone, address, is_active
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'name', NEW.email),
    NEW.raw_user_meta_data ->> 'phone',
    NEW.raw_user_meta_data ->> 'address',
    true
  )
  ON CONFLICT (auth_user_id) DO NOTHING;

  -- Link guest orders only when email is already confirmed
  IF NEW.email_confirmed_at IS NOT NULL AND NEW.email IS NOT NULL THEN
    UPDATE public.orders
    SET user_id = NEW.id
    WHERE user_id IS NULL
      AND lower(email) = lower(NEW.email);
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.link_orders_on_email_confirmed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL AND NEW.email IS NOT NULL THEN
    UPDATE public.orders
    SET user_id = NEW.id
    WHERE user_id IS NULL
      AND lower(email) = lower(NEW.email);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_email_confirmed_link_orders ON auth.users;
CREATE TRIGGER on_auth_user_email_confirmed_link_orders
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.link_orders_on_email_confirmed();

-- 4. Explicitly enforce RLS on all pre-existing catalog & dictionary tables
ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_skus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;

-- 5. Harden public_read_articles & public_read_stocks (active products, not deleted, exclude warehouses 1 & 183)
DROP POLICY IF EXISTS public_read_articles ON public.articles;
CREATE POLICY public_read_articles
  ON public.articles FOR SELECT TO public
  USING (
    NOT is_deleted
    AND EXISTS (
      SELECT 1
      FROM public.product_skus ps
      JOIN public.products p ON p.id = ps.product_id
      WHERE ps.article_id = articles.id
        AND p.is_active = true
    )
  );

DROP POLICY IF EXISTS public_read_stocks ON public.stocks;
CREATE POLICY public_read_stocks
  ON public.stocks FOR SELECT TO public
  USING (
    NOT is_deleted
    AND office_id NOT IN (1, 183)
    AND EXISTS (
      SELECT 1
      FROM public.product_skus ps
      JOIN public.products p ON p.id = ps.product_id
      WHERE ps.article_id = stocks.article_id
        AND p.is_active = true
    )
  );

-- 6. Add explicit is_sync_admin() check to save_parsed_product()
CREATE OR REPLACE FUNCTION public.save_parsed_product(
  p_product_id bigint DEFAULT NULL,
  p_product_data jsonb DEFAULT NULL,
  p_photos jsonb DEFAULT NULL,
  p_variants jsonb DEFAULT '[]'::jsonb,
  p_materials jsonb DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_product_id bigint := p_product_id;
  v_variant jsonb;
  v_article_id bigint;
  v_is_main boolean;
  v_main_id bigint;
  v_photo jsonb;
  v_material_id bigint;
BEGIN
  IF NOT public.is_sync_admin() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  IF v_product_id IS NULL THEN
    IF p_product_data IS NULL OR coalesce(p_product_data->>'name', '') = '' THEN
      RAISE EXCEPTION 'Product data with a name is required for a new product';
    END IF;

    INSERT INTO products (
      name,
      slug,
      category_id,
      description,
      keywords,
      base_article_code,
      brand_id,
      gender,
      is_active
    )
    VALUES (
      p_product_data->>'name',
      p_product_data->>'slug',
      nullif(p_product_data->>'category_id', '')::bigint,
      coalesce(p_product_data->>'description', ''),
      nullif(p_product_data->>'keywords', ''),
      nullif(p_product_data->>'base_article_code', ''),
      nullif(p_product_data->>'brand_id', '')::bigint,
      nullif(p_product_data->>'gender', ''),
      coalesce((p_product_data->>'is_active')::boolean, true)
    )
    RETURNING id INTO v_product_id;
  ELSE
    PERFORM 1 FROM products WHERE id = v_product_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % does not exist', v_product_id;
    END IF;
  END IF;

  IF jsonb_typeof(coalesce(p_variants, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(coalesce(p_variants, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'At least one product variant is required';
  END IF;

  SELECT (variant->>'article_id')::bigint
  INTO v_article_id
  FROM jsonb_array_elements(p_variants) AS variant
  GROUP BY (variant->>'article_id')::bigint
  HAVING count(*) > 1
  LIMIT 1;
  IF v_article_id IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate article_id % in product variants', v_article_id;
  END IF;

  FOR v_variant IN SELECT value FROM jsonb_array_elements(p_variants)
  LOOP
    v_article_id := nullif(v_variant->>'article_id', '')::bigint;
    IF v_article_id IS NULL THEN
      RAISE EXCEPTION 'Every product variant must have an article_id';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM product_view WHERE article_id = v_article_id) THEN
      RAISE EXCEPTION 'Article % does not exist in product_view', v_article_id;
    END IF;

    IF EXISTS (
      SELECT 1 FROM product_skus
      WHERE article_id = v_article_id AND product_id <> v_product_id
    ) THEN
      RAISE EXCEPTION 'Article % is already linked to another product', v_article_id;
    END IF;
  END LOOP;

  UPDATE product_skus
  SET is_main = false
  WHERE product_id = v_product_id;

  FOR v_variant IN SELECT value FROM jsonb_array_elements(p_variants)
  LOOP
    v_article_id := (v_variant->>'article_id')::bigint;
    v_is_main := coalesce((v_variant->>'is_main')::boolean, false);

    INSERT INTO product_skus (product_id, article_id, size_id, color_id, is_main)
    VALUES (
      v_product_id,
      v_article_id,
      nullif(v_variant->>'size_id', '')::bigint,
      nullif(v_variant->>'color_id', '')::bigint,
      false
    )
    ON CONFLICT (article_id) DO UPDATE
      SET product_id = excluded.product_id,
          size_id = excluded.size_id,
          color_id = excluded.color_id;

    IF v_is_main AND v_main_id IS NULL THEN
      v_main_id := v_article_id;
    END IF;
  END LOOP;

  IF v_main_id IS NULL THEN
    SELECT id INTO v_main_id
    FROM product_skus
    WHERE product_id = v_product_id
    ORDER BY id
    LIMIT 1;
  ELSE
    SELECT id INTO v_main_id
    FROM product_skus
    WHERE product_id = v_product_id AND article_id = v_main_id;
  END IF;

  IF v_main_id IS NULL THEN
    RAISE EXCEPTION 'Could not determine the main SKU for product %', v_product_id;
  END IF;

  UPDATE product_skus
  SET is_main = true
  WHERE id = v_main_id;

  IF jsonb_typeof(coalesce(p_photos, '[]'::jsonb)) = 'array' THEN
    FOR v_photo IN SELECT value FROM jsonb_array_elements(p_photos)
    LOOP
      INSERT INTO product_photos (product_id, url, is_main, sort_order)
      VALUES (
        v_product_id,
        v_photo->>'url',
        coalesce((v_photo->>'is_main')::boolean, false),
        coalesce((v_photo->>'sort_order')::integer, 0)
      );
    END LOOP;
  END IF;

  IF jsonb_typeof(coalesce(p_materials, '[]'::jsonb)) = 'array' THEN
    DELETE FROM product_materials WHERE product_id = v_product_id;
    FOR v_material_id IN
      SELECT value::text::bigint FROM jsonb_array_elements_text(p_materials)
    LOOP
      INSERT INTO product_materials (product_id, material_id)
      SELECT v_product_id, v_material_id
      WHERE NOT EXISTS (
        SELECT 1
        FROM product_materials pm
        WHERE pm.product_id = v_product_id
          AND pm.material_id = v_material_id
      );
    END LOOP;
  END IF;

  RETURN v_product_id;
END;
$$;
