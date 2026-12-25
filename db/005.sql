CREATE TABLE ensa.pending_passwords (
 account uuid PRIMARY KEY REFERENCES ensa.accounts ON DELETE CASCADE,
 creator uuid NOT NULL REFERENCES ensa.accounts,
 sealed bytea NOT NULL
);
REVOKE ALL ON ensa.pending_passwords FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON ensa.pending_passwords TO ensa_backend;
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='ensa_readonly') THEN
 REVOKE ALL ON ensa.pending_passwords FROM ensa_readonly;
 END IF;
END $$;
