ALTER TABLE ensa.records ADD COLUMN workflow jsonb NOT NULL DEFAULT '{}';
ALTER TABLE ensa.attachments ADD COLUMN filename text, ADD COLUMN kind text;
CREATE UNIQUE INDEX buyer_quality_plan ON ensa.records((fields->>'Name')) WHERE module='qualitySettings' AND NOT archived;
