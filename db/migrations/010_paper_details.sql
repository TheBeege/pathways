-- What each cited paper studied, so evidence can say "studied in humans" or "a review" instead
-- of showing a bare PubMed ID. From Europe PMC: publication types and MeSH species headings.
-- details_at is null until a paper has been fetched with these fields, so the importer knows to
-- fetch papers that 009 stored without them.

ALTER TABLE paper ADD COLUMN pub_types text[] NOT NULL DEFAULT '{}';
ALTER TABLE paper ADD COLUMN species text[] NOT NULL DEFAULT '{}';
ALTER TABLE paper ADD COLUMN is_review boolean NOT NULL DEFAULT false;
ALTER TABLE paper ADD COLUMN details_at timestamptz;
