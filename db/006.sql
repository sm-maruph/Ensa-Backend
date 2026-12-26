CREATE TABLE ensa.role_profiles (
 id text PRIMARY KEY, base text NOT NULL, name text NOT NULL,
 grants jsonb NOT NULL DEFAULT '{}', revision integer NOT NULL DEFAULT 1,
 UNIQUE(id,base)
);
CREATE UNIQUE INDEX role_names ON ensa.role_profiles(lower(name));
INSERT INTO ensa.role_profiles(id,base,name)
 SELECT role,role,role FROM unnest(ARRAY['Management','Executive Director','Marketing','R&D','Merchandising','Merchandising Manager','Commercial','Accounts','Reception','Administration','QC Manager','QC','Buyer','User Administrator']) AS role;
ALTER TABLE ensa.accounts ADD COLUMN profile text,
 ADD COLUMN overrides jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN access_revision integer NOT NULL DEFAULT 1,
 ADD FOREIGN KEY (profile,role) REFERENCES ensa.role_profiles(id,base);
REVOKE ALL ON ensa.role_profiles FROM PUBLIC,ensa_backend;
GRANT SELECT,INSERT,UPDATE ON ensa.role_profiles TO ensa_backend;
