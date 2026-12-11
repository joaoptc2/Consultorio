ALTER TABLE "users" ADD COLUMN "phone_e164" text;--> statement-breakpoint
CREATE INDEX "users_tenant_phone_e164_idx" ON "users" USING btree ("tenant_id","phone_e164") WHERE "users"."role" = 'patient';--> statement-breakpoint
-- Same rules as `toE164()` / `isValidBrNational()` of @jornada/shared (packages/shared/src/phone.ts),
-- used to backfill `phone_e164` of existing users. New writes are normalized by the API in
-- TypeScript; a test keeps both implementations in agreement.
CREATE OR REPLACE FUNCTION "core_is_valid_br_national"(num text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(num ~ '^[1-9][1-9]([2-9][0-9]{7}|9[0-9]{8})$', false)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "core_phone_to_e164"(input text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  raw text := regexp_replace(input, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  digits text;
  trunk boolean;
BEGIN
  IF raw IS NULL OR raw = '' OR length(raw) > 40 OR raw !~ '^[+0-9[:space:]()./-]*$' THEN
    RETURN NULL;
  END IF;
  IF position('+' IN substr(raw, 2)) > 0 THEN
    RETURN NULL;
  END IF;
  digits := regexp_replace(raw, '[^0-9]', '', 'g');
  IF digits = '' THEN
    RETURN NULL;
  END IF;
  IF left(raw, 1) <> '+' THEN
    IF left(digits, 2) = '00' THEN
      digits := substr(digits, 3);
    ELSE
      trunk := left(digits, 1) = '0';
      digits := regexp_replace(digits, '^0+', '');
      IF trunk AND length(digits) IN (12, 13) AND core_is_valid_br_national(substr(digits, 3)) THEN
        digits := substr(digits, 3);
      END IF;
      IF length(digits) IN (10, 11) THEN
        IF NOT core_is_valid_br_national(digits) THEN
          RETURN NULL;
        END IF;
        digits := '55' || digits;
      ELSIF length(digits) < 12 THEN
        RETURN NULL;
      END IF;
    END IF;
  END IF;
  IF left(digits, 1) = '0' OR length(digits) < 8 OR length(digits) > 15 THEN
    RETURN NULL;
  END IF;
  IF left(digits, 2) = '55' AND NOT core_is_valid_br_national(substr(digits, 3)) THEN
    RETURN NULL;
  END IF;
  RETURN '+' || digits;
END
$$;--> statement-breakpoint
UPDATE "users" SET "phone_e164" = core_phone_to_e164("phone") WHERE "phone" IS NOT NULL;
