-- ============================================================================
-- Phone-based 1C customer linking on email-confirmed registration &
-- readable offline purchase history RPC for /account
-- ============================================================================

-- 1. Ukrainian phone normalization helper (returns 10-digit '0XXXXXXXXX' or NULL)
CREATE OR REPLACE FUNCTION public.normalize_ua_phone(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits text;
BEGIN
  v_digits := regexp_replace(coalesce(raw, ''), '\D', '', 'g');

  IF length(v_digits) = 12 AND left(v_digits, 3) = '380' THEN
    RETURN right(v_digits, 10);
  ELSIF length(v_digits) = 11 AND left(v_digits, 2) = '80' THEN
    RETURN right(v_digits, 10);
  ELSIF length(v_digits) = 10 AND left(v_digits, 1) = '0' THEN
    RETURN v_digits;
  ELSIF length(v_digits) = 9 AND left(v_digits, 1) <> '0' THEN
    RETURN '0' || v_digits;
  END IF;

  RETURN NULL;
END;
$$;

-- Partial functional indexes for fast lookup of unlinked 1C customers
CREATE INDEX IF NOT EXISTS customers_unlinked_norm_phone_idx
  ON public.customers (public.normalize_ua_phone(phone))
  WHERE auth_user_id IS NULL AND source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS customers_unlinked_norm_code_idx
  ON public.customers (public.normalize_ua_phone(customer_code))
  WHERE auth_user_id IS NULL AND source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS customers_unlinked_norm_name_idx
  ON public.customers (public.normalize_ua_phone(name))
  WHERE auth_user_id IS NULL AND source_id IS NOT NULL;

-- 2. Internal helper to link an auth user to an unlinked 1C customer card by phone
--    Callable only by DB triggers / privileged roles.
CREATE OR REPLACE FUNCTION public.link_customer_profile_by_phone(
  p_user_id uuid,
  p_email text,
  p_name text,
  p_phone text,
  p_address text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm text;
  v_matched_id bigint;
BEGIN
  -- Already linked to a 1C customer record
  IF EXISTS (
    SELECT 1
    FROM public.customers
    WHERE auth_user_id = p_user_id
      AND source_id IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  v_norm := public.normalize_ua_phone(p_phone);

  IF v_norm IS NOT NULL THEN
    SELECT id
    INTO v_matched_id
    FROM public.customers
    WHERE auth_user_id IS NULL
      AND source_id IS NOT NULL
      AND (
        public.normalize_ua_phone(phone) = v_norm
        OR public.normalize_ua_phone(customer_code) = v_norm
        OR public.normalize_ua_phone(name) = v_norm
      )
    ORDER BY total_spent DESC NULLS LAST, id ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF v_matched_id IS NOT NULL THEN
      -- Remove any temporary placeholder profile row created before email confirmation
      DELETE FROM public.customers
      WHERE auth_user_id = p_user_id
        AND source_id IS NULL;

      UPDATE public.customers
      SET auth_user_id = p_user_id,
          email = COALESCE(NULLIF(trim(p_email), ''), email),
          name = COALESCE(NULLIF(trim(p_name), ''), name),
          phone = CASE
            WHEN public.normalize_ua_phone(phone) IS NULL AND NULLIF(trim(p_phone), '') IS NOT NULL
              THEN trim(p_phone)
            ELSE phone
          END,
          address = COALESCE(NULLIF(trim(p_address), ''), address),
          updated_at = now()
      WHERE id = v_matched_id;

      RETURN;
    END IF;
  END IF;

  -- No 1C match found: ensure a plain website customer row exists
  INSERT INTO public.customers (auth_user_id, email, name, phone, address, is_active)
  SELECT
    p_user_id,
    p_email,
    COALESCE(NULLIF(trim(p_name), ''), p_email),
    NULLIF(trim(p_phone), ''),
    NULLIF(trim(p_address), ''),
    true
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.customers
    WHERE auth_user_id = p_user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.link_customer_profile_by_phone(uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;

-- 3. Auth triggers: link 1C customer & guest orders only when email is confirmed
CREATE OR REPLACE FUNCTION public.create_customer_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email_confirmed_at IS NOT NULL THEN
    PERFORM public.link_customer_profile_by_phone(
      NEW.id,
      NEW.email,
      NEW.raw_user_meta_data ->> 'name',
      NEW.raw_user_meta_data ->> 'phone',
      NEW.raw_user_meta_data ->> 'address'
    );

    IF NEW.email IS NOT NULL THEN
      UPDATE public.orders
      SET user_id = NEW.id
      WHERE user_id IS NULL
        AND lower(email) = lower(NEW.email);
    END IF;
  ELSE
    -- Create placeholder row until email is confirmed so unverified signups cannot claim 1C cards
    INSERT INTO public.customers (auth_user_id, email, name, phone, address, is_active)
    SELECT
      NEW.id,
      NEW.email,
      COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''), NEW.email),
      NULLIF(trim(NEW.raw_user_meta_data ->> 'phone'), ''),
      NULLIF(trim(NEW.raw_user_meta_data ->> 'address'), ''),
      true
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.customers
      WHERE auth_user_id = NEW.id
    );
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
  IF OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL THEN
    PERFORM public.link_customer_profile_by_phone(
      NEW.id,
      NEW.email,
      NEW.raw_user_meta_data ->> 'name',
      NEW.raw_user_meta_data ->> 'phone',
      NEW.raw_user_meta_data ->> 'address'
    );

    IF NEW.email IS NOT NULL THEN
      UPDATE public.orders
      SET user_id = NEW.id
      WHERE user_id IS NULL
        AND lower(email) = lower(NEW.email);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_customer_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_customer_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.create_customer_profile();

DROP TRIGGER IF EXISTS on_auth_user_email_confirmed_link_orders ON auth.users;
CREATE TRIGGER on_auth_user_email_confirmed_link_orders
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.link_orders_on_email_confirmed();

-- 4. RPC returning the authenticated buyer's offline boutique receipts
--    with readable shop & item names (never exposing article_id or raw articles table).
CREATE OR REPLACE FUNCTION public.get_my_offline_sales()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', cs.id,
        'source_id', cs.source_id,
        'document_number', cs.document_number,
        'document_date', cs.document_date,
        'office_id', cs.office_id,
        'shop_name', COALESCE(NULLIF(trim(regexp_replace(sh.text_name, '^\d+\s+', '')), ''), 'Бутик'),
        'total_amount', cs.total_amount,
        'discount_percent', cs.discount_percent,
        'items', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', csi.id,
                'item_name', COALESCE(prod.name, NULLIF(trim(a.text_name), ''), 'Товар'),
                'product_slug', CASE WHEN prod.is_active THEN prod.slug ELSE NULL END,
                'quantity', csi.quantity,
                'unit_price', csi.unit_price,
                'discount_percent', csi.discount_percent
              )
              ORDER BY csi.id ASC
            )
            FROM public.customer_sale_items csi
            LEFT JOIN public.articles a
              ON a.id = csi.article_id
            LEFT JOIN LATERAL (
              SELECT p.name, p.slug, p.is_active
              FROM public.product_skus ps
              JOIN public.products p ON p.id = ps.product_id
              WHERE ps.article_id = csi.article_id
                AND p.is_active = true
              LIMIT 1
            ) prod ON true
            WHERE csi.sale_source_id = cs.source_id
          ),
          '[]'::jsonb
        )
      )
      ORDER BY cs.document_date DESC NULLS LAST, cs.source_id DESC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.customer_sales cs
  JOIN public.customers c
    ON c.source_id = cs.customer_source_id
  LEFT JOIN public.shops sh
    ON sh.id = cs.office_id
  WHERE c.auth_user_id = v_uid;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_offline_sales() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_offline_sales() TO authenticated;
