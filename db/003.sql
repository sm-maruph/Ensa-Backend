ALTER TABLE ensa.events ADD COLUMN changes jsonb NOT NULL DEFAULT '[]';
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='ensa_readonly') THEN
 REVOKE ALL ON ensa.events FROM ensa_readonly;
 END IF;
END $$;
CREATE TABLE ensa.alert_reads (
 account uuid REFERENCES ensa.accounts, record text REFERENCES ensa.records, version integer NOT NULL,
 seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account,record)
);
REVOKE ALL ON ensa.alert_reads FROM ensa_backend;
GRANT SELECT,INSERT,UPDATE ON ensa.alert_reads TO ensa_backend;
