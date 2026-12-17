-- Forecasts: a game played on predictions (migration 022), kept apart from claims and credit.
--
-- A player stakes game points on whether curators will accept a prediction as the answer to its
-- gap. Nothing here is evidence, touches trust, or counts toward the credit leaderboard. The
-- outcome is never stored: it is read from the submission record every time (an accepted
-- matching submission, a rejected one, or a different answer accepted for the gap), so a revert
-- corrects every forecast at once.
--
-- Predictions are deleted and rebuilt on every sync, so a forecast copies the prediction's
-- natural key (the UNIQUE columns of `prediction`) instead of pointing at its id. Gene and
-- reaction ids are plain text for the same reason: a Human-GEM upgrade must not delete history.

CREATE TABLE forecast (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    method text NOT NULL,
    gap_type text NOT NULL,
    reaction_id text,
    molecule_id text,
    compartment_id text,
    suggests text NOT NULL CHECK (suggests IN ('citation', 'enzyme')),
    value text NOT NULL,                      -- the PMID or gene the prediction names
    gene_id text,                             -- for enzyme predictions: what a submission must name
    label text NOT NULL,                      -- the prediction's one line, kept for history
    side text NOT NULL CHECK (side IN ('right', 'wrong')),
    stake integer NOT NULL CHECK (stake BETWEEN 1 AND 100),
    -- The chance the prediction is right that the odds were set from, when the forecast was made.
    chance numeric NOT NULL CHECK (chance > 0 AND chance < 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (reaction_id IS NOT NULL OR molecule_id IS NOT NULL),
    CHECK (suggests <> 'enzyme' OR gene_id IS NOT NULL),
    UNIQUE NULLS NOT DISTINCT (user_id, method, gap_type, reaction_id, molecule_id, compartment_id, value)
);

CREATE INDEX forecast_user_idx ON forecast (user_id, created_at DESC);
CREATE INDEX forecast_reaction_idx ON forecast (reaction_id);
CREATE INDEX forecast_key_idx ON forecast (method, gap_type, reaction_id, value);
