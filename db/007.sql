-- Preserve UUID keys and references. Existing accounts are numbered oldest first.
ALTER TABLE ensa.accounts ADD COLUMN user_code text;
WITH numbered AS (
 SELECT id, (row_number() OVER (ORDER BY created_at,id) - 1)::text AS n FROM ensa.accounts
)
UPDATE ensa.accounts a SET user_code='EN'||lpad(n,greatest(4,length(n)),'0')
FROM numbered WHERE a.id=numbered.id;

ALTER TABLE ensa.accounts
 ALTER COLUMN user_code SET NOT NULL,
 ADD CONSTRAINT accounts_user_code_format CHECK (user_code ~ '^EN([0-9]{4}|[1-9][0-9]{4,18})$'),
 ADD CONSTRAINT accounts_user_code_unique UNIQUE (user_code);

CREATE SEQUENCE ensa.user_code_numbers MINVALUE 0 START 0;
SELECT setval('ensa.user_code_numbers',count(*),false) FROM ensa.accounts;
GRANT USAGE ON SEQUENCE ensa.user_code_numbers TO ensa_backend;

CREATE FUNCTION ensa.assign_user_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n text;
BEGIN
  -- Serialize manual reservations with automatic allocation.
  PERFORM pg_advisory_xact_lock(1748304);
  IF NEW.user_code IS NULL THEN
    LOOP
      n := nextval('ensa.user_code_numbers')::text;
      NEW.user_code := 'EN'||lpad(n,greatest(4,length(n)),'0');
      EXIT WHEN NOT EXISTS (SELECT FROM ensa.accounts WHERE user_code=NEW.user_code);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER assign_user_code BEFORE INSERT OR UPDATE OF user_code ON ensa.accounts
FOR EACH ROW EXECUTE FUNCTION ensa.assign_user_code();
