CREATE TABLE ensa.accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text UNIQUE NOT NULL CHECK(email=lower(email)),
 name text NOT NULL, role text NOT NULL, buyer text,
 password_hash text NOT NULL, active boolean NOT NULL DEFAULT true,
 created_at timestamptz DEFAULT now() NOT NULL,
 CHECK (role <> 'Buyer' OR length(trim(coalesce(buyer,'')))>0)
);
CREATE TABLE ensa.sessions (
 digest text PRIMARY KEY, account uuid NOT NULL REFERENCES ensa.accounts,
 expires timestamptz NOT NULL
);
CREATE INDEX sessions_account ON ensa.sessions(account);
CREATE INDEX sessions_expiry ON ensa.sessions(expires);
CREATE SEQUENCE ensa.record_numbers START 10001;
CREATE TABLE ensa.records (
 id text PRIMARY KEY, module text NOT NULL, status text NOT NULL,
 due date, fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='object'),
 parent text REFERENCES ensa.records, owner_id uuid REFERENCES ensa.accounts NOT NULL,
 version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), archived boolean NOT NULL DEFAULT false
);
CREATE INDEX module_feed ON ensa.records(module, updated_at DESC,id DESC) WHERE NOT archived;
CREATE INDEX module_due ON ensa.records(module,due) WHERE NOT archived;
CREATE INDEX module_status ON ensa.records(module,status) WHERE NOT archived;
CREATE INDEX module_buyer ON ensa.records(module,(fields->>'Buyer')) WHERE NOT archived;
CREATE INDEX child_records ON ensa.records(parent) WHERE NOT archived;
CREATE UNIQUE INDEX employee_code ON ensa.records(lower(fields->>'Employee ID')) WHERE module='employees' AND NOT archived;
CREATE TABLE ensa.assignments (
 record text REFERENCES ensa.records, account uuid REFERENCES ensa.accounts,
 PRIMARY KEY (record,account)
);
CREATE INDEX account_assignments ON ensa.assignments(account,record);
CREATE TABLE ensa.events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor uuid NOT NULL REFERENCES ensa.accounts, role text NOT NULL,
 action text NOT NULL, module text NOT NULL, target text NOT NULL,
 version integer, at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX event_target ON ensa.events(target,seq DESC);
CREATE TABLE ensa.comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),record text NOT NULL REFERENCES ensa.records,
 author uuid NOT NULL REFERENCES ensa.accounts,body text NOT NULL,
 audience text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz
);
CREATE INDEX comment_record ON ensa.comments(record,created_at);
CREATE TABLE ensa.messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sender uuid NOT NULL REFERENCES ensa.accounts,
 recipient uuid NOT NULL REFERENCES ensa.accounts, body text NOT NULL,
 created_at timestamptz DEFAULT now() NOT NULL, read_at timestamptz
);
CREATE INDEX inbox ON ensa.messages(recipient,id DESC);
CREATE INDEX outbox ON ensa.messages(sender,id DESC);
CREATE TABLE ensa.attachments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),record text NOT NULL REFERENCES ensa.records,
 author uuid NOT NULL REFERENCES ensa.accounts, mime text NOT NULL,
 content bytea NOT NULL CHECK(octet_length(content)<=5242880), created_at timestamptz DEFAULT now()
);
CREATE INDEX record_files ON ensa.attachments(record);
-- Override broad provisioning defaults for sensitive tables.
REVOKE ALL ON ensa.accounts,ensa.events,ensa.records,ensa.comments,ensa.messages,ensa.sessions,ensa.attachments,ensa.assignments FROM ensa_backend;
GRANT SELECT, INSERT ON ensa.events TO ensa_backend;
GRANT SELECT, INSERT, UPDATE ON ensa.accounts,ensa.records,ensa.comments,ensa.messages TO ensa_backend;
GRANT SELECT, INSERT ON ensa.attachments TO ensa_backend;
GRANT SELECT, INSERT, DELETE ON ensa.sessions,ensa.assignments TO ensa_backend;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA ensa TO ensa_backend;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='ensa_readonly') THEN
 REVOKE ALL ON ensa.accounts,ensa.sessions,ensa.messages,ensa.comments,ensa.attachments FROM ensa_readonly;
 END IF;
END $$;
