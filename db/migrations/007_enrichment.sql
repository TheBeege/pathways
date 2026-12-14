-- Enrichment from other open databases: UniProt (protein names, function, catalytic
-- activities), Human Protein Atlas (tissue expression), Reactome (pathway cross-links).

ALTER TABLE gene ADD COLUMN protein_name text;
ALTER TABLE gene ADD COLUMN function text;

CREATE TABLE gene_expression (
    gene_id text NOT NULL REFERENCES gene(id) ON DELETE CASCADE,
    tissue text NOT NULL,
    ntpm real NOT NULL,
    PRIMARY KEY (gene_id, tissue)
);

-- Pathways in other databases that a gene or metabolite belongs to.
CREATE TABLE xref_pathway (
    entity_kind text NOT NULL CHECK (entity_kind IN ('gene', 'molecule')),
    entity_id text NOT NULL,
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE,
    pathway_id text NOT NULL,
    name text NOT NULL,
    url text,
    PRIMARY KEY (entity_kind, entity_id, source_id, pathway_id)
);
CREATE INDEX xref_pathway_entity_idx ON xref_pathway (entity_kind, entity_id);

-- Suggestions can also come from curated databases (e.g. a UniProt catalytic activity).
ALTER TABLE submission DROP CONSTRAINT submission_origin_check;
ALTER TABLE submission ADD CONSTRAINT submission_origin_check CHECK (origin IN ('human', 'literature', 'database'));

INSERT INTO app_user (id, name, role) VALUES ('bot:databases', 'Database bot', 'bot') ON CONFLICT (id) DO NOTHING;
