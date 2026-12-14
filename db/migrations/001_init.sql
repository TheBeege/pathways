-- Core schema for Pathways. See docs/spec.md for the model.

CREATE TABLE IF NOT EXISTS schema_migration (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE source (
    id text PRIMARY KEY,                 -- e.g. 'human-gem'
    name text NOT NULL,
    url text,
    license text,
    version text,
    imported_at timestamptz
);

CREATE TABLE compartment (
    id text PRIMARY KEY,                 -- e.g. 'c'
    name text NOT NULL
);

CREATE TABLE molecule (
    id text PRIMARY KEY,                 -- Human-GEM id without compartment, e.g. 'MAM01965'
    name text NOT NULL,
    formula text,
    charge numeric,
    chebi_id text,
    kegg_id text,
    hmdb_id text,
    metanetx_id text,
    pubchem_id text,
    inchi text,
    smiles text,
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE
);
CREATE INDEX molecule_name_idx ON molecule (lower(name));
CREATE INDEX molecule_chebi_idx ON molecule (chebi_id);

CREATE TABLE gene (
    id text PRIMARY KEY,                 -- Ensembl gene id
    symbol text,
    name text,
    uniprot_id text,
    entrez_id text,
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE
);
CREATE INDEX gene_symbol_idx ON gene (lower(symbol));

CREATE TABLE reaction (
    id text PRIMARY KEY,                 -- e.g. 'MAR04394'
    name text NOT NULL,
    reversible boolean NOT NULL,
    spontaneous boolean NOT NULL DEFAULT false,
    ec_codes text[] NOT NULL DEFAULT '{}',
    gene_rule text,
    rhea_id text,
    reactome_id text,
    kegg_id text,
    bigg_id text,
    metanetx_id text,
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE
);
CREATE INDEX reaction_name_idx ON reaction (lower(name));

CREATE TABLE reaction_participant (
    reaction_id text NOT NULL REFERENCES reaction(id) ON DELETE CASCADE,
    molecule_id text NOT NULL REFERENCES molecule(id) ON DELETE CASCADE,
    compartment_id text NOT NULL REFERENCES compartment(id),
    stoichiometry numeric NOT NULL,      -- negative = substrate, positive = product
    PRIMARY KEY (reaction_id, molecule_id, compartment_id)
);
CREATE INDEX reaction_participant_molecule_idx ON reaction_participant (molecule_id, compartment_id);

CREATE TABLE pathway (
    id text PRIMARY KEY,                 -- slug
    name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('metabolic', 'transport', 'exchange', 'other')),
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE
);

CREATE TABLE pathway_reaction (
    pathway_id text NOT NULL REFERENCES pathway(id) ON DELETE CASCADE,
    reaction_id text NOT NULL REFERENCES reaction(id) ON DELETE CASCADE,
    PRIMARY KEY (pathway_id, reaction_id)
);
CREATE INDEX pathway_reaction_reaction_idx ON pathway_reaction (reaction_id);

-- An assertion that can be supported by evidence and, later, voted on.
CREATE TABLE claim (
    id bigserial PRIMARY KEY,
    predicate text NOT NULL CHECK (predicate IN ('catalyzed_by', 'occurs')),
    reaction_id text NOT NULL REFERENCES reaction(id) ON DELETE CASCADE,
    gene_id text REFERENCES gene(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'proposed', 'rejected')),
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((predicate = 'catalyzed_by') = (gene_id IS NOT NULL))
);
CREATE INDEX claim_reaction_idx ON claim (reaction_id, predicate);
CREATE INDEX claim_gene_idx ON claim (gene_id);

CREATE TABLE evidence (
    id bigserial PRIMARY KEY,
    claim_id bigint NOT NULL REFERENCES claim(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('pmid', 'doi', 'url')),
    ref text NOT NULL,
    UNIQUE (claim_id, kind, ref)
);

-- ---------------------------------------------------------------- gaps

-- Which direction(s) each participant can flow, accounting for reversibility.
CREATE VIEW participant_flow AS
SELECT rp.molecule_id,
       rp.compartment_id,
       rp.reaction_id,
       (rp.stoichiometry > 0 OR r.reversible) AS can_produce,
       (rp.stoichiometry < 0 OR r.reversible) AS can_consume
FROM reaction_participant rp
JOIN reaction r ON r.id = rp.reaction_id;

CREATE VIEW reaction_kind AS
SELECT r.id AS reaction_id,
       CASE
           WHEN bool_or(p.kind = 'metabolic') THEN 'metabolic'
           WHEN bool_or(p.kind = 'transport') THEN 'transport'
           WHEN bool_or(p.kind = 'exchange') THEN 'exchange'
           ELSE 'other'
       END AS kind
FROM reaction r
LEFT JOIN pathway_reaction pr ON pr.reaction_id = r.id
LEFT JOIN pathway p ON p.id = pr.pathway_id
GROUP BY r.id;

-- Materialized so pages stay fast. Importers (and, later, claim review) refresh it.
CREATE MATERIALIZED VIEW gap AS
-- No known enzyme or gene
SELECT 'orphan_reaction'::text AS gap_type,
       r.id AS reaction_id,
       NULL::text AS molecule_id,
       NULL::text AS compartment_id
FROM reaction r
JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
WHERE NOT r.spontaneous
  AND NOT EXISTS (
      SELECT 1 FROM claim c
      WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted')
UNION ALL
-- No literature behind the reaction
SELECT 'unsupported_reaction', r.id, NULL, NULL
FROM reaction r
JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
WHERE NOT EXISTS (
    SELECT 1 FROM claim c JOIN evidence e ON e.claim_id = c.id
    WHERE c.reaction_id = r.id AND c.status = 'accepted')
UNION ALL
-- Chemistry not pinned to Rhea or an EC number
SELECT 'unmapped_reaction', r.id, NULL, NULL
FROM reaction r
JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
WHERE r.rhea_id IS NULL AND cardinality(r.ec_codes) = 0
UNION ALL
-- Produced but never consumed, or consumed but never produced
SELECT 'dead_end_metabolite', NULL, f.molecule_id, f.compartment_id
FROM participant_flow f
GROUP BY f.molecule_id, f.compartment_id
HAVING NOT (bool_or(f.can_produce) AND bool_or(f.can_consume));

CREATE INDEX gap_type_idx ON gap (gap_type);
CREATE INDEX gap_reaction_idx ON gap (reaction_id);
CREATE INDEX gap_molecule_idx ON gap (molecule_id, compartment_id);
