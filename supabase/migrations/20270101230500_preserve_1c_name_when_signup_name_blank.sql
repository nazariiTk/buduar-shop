-- ============================================================================
-- Preserve 1C customer name when linking via Telegram if signup name was blank
-- (during signup, blank name defaults to the user's email in the placeholder row).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.complete_telegram_phone_verification(
  p_token text,
  p_telegram_user_id bigint,
  p_phone_number text,
  p_telegram_username text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tok public.phone_verification_tokens%ROWTYPE;
  v_norm text;
  v_curr public.customers%ROWTYPE;
  v_matched public.customers%ROWTYPE;
  v_auth_email text;
  v_auth_name text;
  v_auth_address text;
  v_tg_username text := NULLIF(trim(p_telegram_username), '');
  v_claimed_by_other boolean := false;
BEGIN
  SELECT *
  INTO v_tok
  FROM public.phone_verification_tokens
  WHERE token = p_token
    AND used_at IS NULL
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid_token');
  END IF;

  v_norm := public.normalize_ua_phone(p_phone_number);
  IF v_norm IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_phone');
  END IF;

  SELECT *
  INTO v_curr
  FROM public.customers
  WHERE auth_user_id = v_tok.user_id
  LIMIT 1
  FOR UPDATE;

  SELECT
    email,
    NULLIF(trim(raw_user_meta_data ->> 'name'), ''),
    NULLIF(trim(raw_user_meta_data ->> 'address'), '')
  INTO v_auth_email, v_auth_name, v_auth_address
  FROM auth.users
  WHERE id = v_tok.user_id;

  -- Case A: user is already linked to a 1C card matching this verified phone
  IF v_curr.id IS NOT NULL
     AND v_curr.source_id IS NOT NULL
     AND (
       public.normalize_ua_phone(v_curr.phone) = v_norm
       OR public.normalize_ua_phone(v_curr.customer_code) = v_norm
       OR public.normalize_ua_phone(v_curr.name) = v_norm
     ) THEN
    UPDATE public.customers
    SET phone = v_norm,
        phone_verified_at = now(),
        telegram_id = p_telegram_user_id,
        telegram_username = v_tg_username,
        updated_at = now()
    WHERE id = v_curr.id;

    UPDATE public.phone_verification_tokens
    SET used_at = now()
    WHERE id = v_tok.id;

    RETURN jsonb_build_object(
      'status', 'linked_1c',
      'discount_percent', COALESCE(v_curr.discount_percent, 0),
      'total_spent', COALESCE(v_curr.total_spent, 0),
      'phone', v_norm
    );
  END IF;

  -- Case B: search for an unlinked 1C card matching the verified phone
  SELECT *
  INTO v_matched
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

  IF v_matched.id IS NOT NULL THEN
    -- Never silently overwrite an existing different 1C card
    IF v_curr.id IS NOT NULL AND v_curr.source_id IS NOT NULL THEN
      UPDATE public.customers
      SET phone = v_norm,
          phone_verified_at = now(),
          telegram_id = p_telegram_user_id,
          telegram_username = v_tg_username,
          updated_at = now()
      WHERE id = v_curr.id;

      UPDATE public.phone_verification_tokens
      SET used_at = now()
      WHERE id = v_tok.id;

      RETURN jsonb_build_object(
        'status', 'verified_only',
        'phone', v_norm
      );
    END IF;

    IF v_curr.id IS NOT NULL AND v_curr.source_id IS NULL THEN
      DELETE FROM public.customers WHERE id = v_curr.id;
    END IF;

    UPDATE public.customers
    SET auth_user_id = v_tok.user_id,
        email = COALESCE(NULLIF(trim(v_auth_email), ''), email),
        name = COALESCE(NULLIF(NULLIF(trim(v_curr.name), ''), v_auth_email), v_auth_name, name),
        phone = v_norm,
        phone_verified_at = now(),
        telegram_id = p_telegram_user_id,
        telegram_username = v_tg_username,
        address = COALESCE(NULLIF(trim(v_curr.address), ''), v_auth_address, address),
        updated_at = now()
    WHERE id = v_matched.id;

    UPDATE public.phone_verification_tokens
    SET used_at = now()
    WHERE id = v_tok.id;

    RETURN jsonb_build_object(
      'status', 'linked_1c',
      'discount_percent', COALESCE(v_matched.discount_percent, 0),
      'total_spent', COALESCE(v_matched.total_spent, 0),
      'phone', v_norm
    );
  END IF;

  -- Case C: check if a 1C card with this phone is already claimed by another account
  SELECT EXISTS (
    SELECT 1
    FROM public.customers
    WHERE auth_user_id IS NOT NULL
      AND auth_user_id <> v_tok.user_id
      AND source_id IS NOT NULL
      AND (
        public.normalize_ua_phone(phone) = v_norm
        OR public.normalize_ua_phone(customer_code) = v_norm
        OR public.normalize_ua_phone(name) = v_norm
      )
  )
  INTO v_claimed_by_other;

  IF v_claimed_by_other THEN
    UPDATE public.phone_verification_tokens
    SET used_at = now()
    WHERE id = v_tok.id;

    RETURN jsonb_build_object(
      'status', 'already_claimed_by_other',
      'phone', v_norm
    );
  END IF;

  -- Case D: no matching 1C card — mark phone verified on website customer profile
  IF v_curr.id IS NOT NULL THEN
    UPDATE public.customers
    SET phone = v_norm,
        phone_verified_at = now(),
        telegram_id = p_telegram_user_id,
        telegram_username = v_tg_username,
        updated_at = now()
    WHERE id = v_curr.id;
  ELSE
    INSERT INTO public.customers (
      auth_user_id, email, name, phone, address, phone_verified_at, telegram_id, telegram_username, is_active
    )
    VALUES (
      v_tok.user_id,
      v_auth_email,
      COALESCE(v_auth_name, v_auth_email),
      v_norm,
      v_auth_address,
      now(),
      p_telegram_user_id,
      v_tg_username,
      true
    );
  END IF;

  UPDATE public.phone_verification_tokens
  SET used_at = now()
  WHERE id = v_tok.id;

  RETURN jsonb_build_object(
    'status', 'verified_only',
    'phone', v_norm
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_telegram_phone_verification(text, bigint, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_telegram_phone_verification(text, bigint, text, text)
  TO service_role;
