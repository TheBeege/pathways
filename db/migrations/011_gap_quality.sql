-- Gap quality: what other tools already know about each gap, so contributors don't chase
-- gaps that are already fixed, can't be fixed, or aren't gaps at all.
--
--   model_check      Human-GEM's own quality-control results (MACAW dead-end and duplicate
--                    tests, mass and charge balance), imported from the same Human-GEM version
--                    as the model. Dead-end flags are grouped into connected clusters, the way
--                    MACAW reports them, so one root cause shows up as one problem.
--   upstream_change  Reactions that Human-GEM's development branch has already changed since
--                    the release we show (a gene added, chemistry mapped, reaction removed).
--   enzyme_hint      Human proteins that could catalyze an orphan reaction: same Rhea reaction
--                    or same complete EC number in UniProt or HGNC.
--   human_absence    Orphan reactions whose enzyme humans have lost (e.g. CMAH, a pseudogene
--                    in humans) or never had. These are modeling questions, not lookups.
--   gap_dismissal    A curator's "not a gap, because ...". Dismissed gaps leave the gap list.

CREATE TABLE model_check (
    reaction_id text NOT NULL,
    check_name text NOT NULL CHECK (check_name IN (
        'dead_end', 'duplicate', 'duplicate_direction', 'duplicate_coefficients', 'duplicate_redox',
        'mass_imbalance', 'charge_imbalance')),
    detail text NOT NULL DEFAULT '',          -- dead-end metabolite ids, duplicate reaction ids, imbalance
    cluster_id int,                           -- dead_end only: connected group of flagged reactions
    source_version text,
    PRIMARY KEY (reaction_id, check_name)
);
CREATE INDEX model_check_cluster_idx ON model_check (cluster_id) WHERE cluster_id IS NOT NULL;

CREATE TABLE upstream_change (
    reaction_id text PRIMARY KEY,
    change text NOT NULL CHECK (change IN ('removed', 'genes_added', 'genes_changed', 'chemistry_mapped')),
    detail text NOT NULL DEFAULT '',
    upstream_ref text NOT NULL,               -- e.g. 'develop@dfd59b2'
    checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE enzyme_hint (
    reaction_id text NOT NULL,
    symbol text NOT NULL,                     -- human gene symbol
    gene_id text,                             -- our gene id (Ensembl) when the gene is in the model
    uniprot_id text,
    basis text NOT NULL CHECK (basis IN ('rhea', 'ec')),
    detail text NOT NULL DEFAULT '',          -- the Rhea id or EC number that matched
    source text NOT NULL,                     -- 'uniprot' or 'hgnc'
    PRIMARY KEY (reaction_id, symbol, basis)
);
CREATE INDEX enzyme_hint_reaction_idx ON enzyme_hint (reaction_id);

CREATE TABLE human_absence (
    reaction_id text PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('pseudogene', 'no_human_gene')),
    symbol text,                              -- the human pseudogene or the other species' gene
    detail text NOT NULL
);

CREATE TABLE gap_dismissal (
    id bigserial PRIMARY KEY,
    gap_type text NOT NULL,
    reaction_id text,
    molecule_id text,
    compartment_id text,
    reason text NOT NULL CHECK (reason IN (
        'not_in_humans', 'spontaneous', 'model_artifact', 'fixed_upstream', 'known_elsewhere', 'other')),
    note text NOT NULL,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (reaction_id IS NOT NULL OR molecule_id IS NOT NULL)
);
CREATE UNIQUE INDEX gap_dismissal_key ON gap_dismissal
    (gap_type, COALESCE(reaction_id, ''), COALESCE(molecule_id, ''), COALESCE(compartment_id, ''));

ALTER TABLE moderation_log ADD COLUMN gap_dismissal_id bigint REFERENCES gap_dismissal(id) ON DELETE SET NULL;

-- The gap view, as in 001, minus gaps a curator has dismissed.
DROP MATERIALIZED VIEW gap;
CREATE MATERIALIZED VIEW gap AS
SELECT g.* FROM (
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
    SELECT 'unsupported_reaction', r.id, NULL, NULL
    FROM reaction r
    JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
    WHERE NOT EXISTS (
        SELECT 1 FROM claim c JOIN evidence e ON e.claim_id = c.id
        WHERE c.reaction_id = r.id AND c.status = 'accepted')
    UNION ALL
    SELECT 'unmapped_reaction', r.id, NULL, NULL
    FROM reaction r
    JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
    WHERE r.rhea_id IS NULL AND cardinality(r.ec_codes) = 0
    UNION ALL
    SELECT 'dead_end_metabolite', NULL, f.molecule_id, f.compartment_id
    FROM participant_flow f
    GROUP BY f.molecule_id, f.compartment_id
    HAVING NOT (bool_or(f.can_produce) AND bool_or(f.can_consume))
) g
WHERE NOT EXISTS (
    SELECT 1 FROM gap_dismissal d
    WHERE d.gap_type = g.gap_type
      AND d.reaction_id IS NOT DISTINCT FROM g.reaction_id
      AND d.molecule_id IS NOT DISTINCT FROM g.molecule_id
      AND d.compartment_id IS NOT DISTINCT FROM g.compartment_id);

CREATE INDEX gap_type_idx ON gap (gap_type);
CREATE INDEX gap_reaction_idx ON gap (reaction_id);
CREATE INDEX gap_molecule_idx ON gap (molecule_id, compartment_id);
