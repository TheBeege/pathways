-- Predictions: what the system guesses might fill a gap, kept strictly apart from claims.
--
-- A prediction is never a fact and never counts as filling a gap. It is a suggestion with a
-- method, a score and a plain-language reason, regenerated from scratch on every data sync.
-- A curator turns one into a submission (the human path) if they agree with it; nothing here
-- can reach the trust ladder or the upstream-ready gate on its own.

CREATE TABLE prediction (
    id bigserial PRIMARY KEY,
    method text NOT NULL,                     -- see web/src/lib/predictions.ts METHODS
    gap_type text NOT NULL,                   -- the gap this would fill
    reaction_id text REFERENCES reaction(id) ON DELETE CASCADE,
    molecule_id text REFERENCES molecule(id) ON DELETE CASCADE,
    compartment_id text REFERENCES compartment(id) ON DELETE CASCADE,
    suggests text NOT NULL CHECK (suggests IN ('citation', 'enzyme', 'reaction')),
    value text NOT NULL,                      -- the PMID, gene symbol or reaction id suggested
    gene_id text REFERENCES gene(id) ON DELETE SET NULL,
    label text NOT NULL,                      -- one line: what it suggests
    why text NOT NULL,                        -- why the method suggests it, for a curator to judge
    score numeric NOT NULL CHECK (score >= 0 AND score <= 1),
    detail jsonb NOT NULL DEFAULT '{}'::jsonb,
    source_version text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (reaction_id IS NOT NULL OR molecule_id IS NOT NULL),
    UNIQUE NULLS NOT DISTINCT (method, gap_type, reaction_id, molecule_id, compartment_id, value)
);

CREATE INDEX prediction_reaction_idx ON prediction (reaction_id);
CREATE INDEX prediction_molecule_idx ON prediction (molecule_id, compartment_id);
CREATE INDEX prediction_method_idx ON prediction (method, score DESC);
CREATE INDEX prediction_gene_idx ON prediction (gene_id);

-- How well each method does against data we already know the answer to: the predictor is run
-- again with those answers hidden, and told how often it got them right.
CREATE TABLE prediction_benchmark (
    method text NOT NULL,
    metric text NOT NULL,                     -- hit_rate, coverage, precision, mean_rank...
    value numeric NOT NULL,
    sample integer NOT NULL,                  -- how many held-out cases the metric is over
    detail text NOT NULL DEFAULT '',
    run_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (method, metric)
);
