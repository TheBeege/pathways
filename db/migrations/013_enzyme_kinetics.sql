-- Enzyme speed, regulation and subunits from UniProt (CC BY 4.0): the "Biophysicochemical
-- properties", "Activity regulation" and "Subunit" comments of each human protein.

-- What switches the enzyme on or off, and what it is built from, with the PubMed IDs UniProt cites.
ALTER TABLE gene ADD COLUMN activity_regulation text;
ALTER TABLE gene ADD COLUMN activity_regulation_pmids text[] NOT NULL DEFAULT '{}';
ALTER TABLE gene ADD COLUMN subunit text;
ALTER TABLE gene ADD COLUMN subunit_pmids text[] NOT NULL DEFAULT '{}';

-- One measured value per row:
--   km           Michaelis constant for one substrate (value + unit, e.g. 53.91 uM for pyruvate)
--   vmax         maximum rate (unit is free text, e.g. umol/min/mg enzyme)
--   kcat         turnover number, read from UniProt's kinetics note
--   ph           pH dependence (text)
--   temperature  temperature dependence (text)
--   note         any other kinetics note (text)
CREATE TABLE gene_kinetics (
    id serial PRIMARY KEY,
    gene_id text NOT NULL REFERENCES gene(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('km', 'vmax', 'kcat', 'ph', 'temperature', 'note')),
    substrate text,
    value double precision,
    unit text,
    conditions text,
    text text NOT NULL,
    pmids text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX gene_kinetics_gene_idx ON gene_kinetics (gene_id);
