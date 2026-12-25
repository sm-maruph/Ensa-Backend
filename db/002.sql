ALTER TABLE ensa.records ADD COLUMN quotes jsonb NOT NULL DEFAULT '[]',
 ADD COLUMN revisions jsonb NOT NULL DEFAULT '[]', ADD COLUMN submissions jsonb NOT NULL DEFAULT '[]';
CREATE INDEX qc_officer_plan ON ensa.records((fields->>'inspector'),due) WHERE module='qcPlans' AND NOT archived;
CREATE INDEX owned_records ON ensa.records(owner_id,module) WHERE NOT archived;
CREATE INDEX events_by_module ON ensa.events(module,seq DESC);
CREATE UNIQUE INDEX order_per_enquiry ON ensa.records((fields->>'Enquiry reference')) WHERE module='orders' AND NOT archived AND coalesce(fields->>'Enquiry reference','')<>'';
CREATE INDEX open_enquiry_links ON ensa.records((fields->>'Enquiry reference')) WHERE NOT archived;
