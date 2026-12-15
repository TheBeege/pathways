-- Plain-language pathway summaries and the "main route" of each pathway.
--
-- pathway_summary: one short text per pathway and source. 'reactome' rows are imported
-- (Reactome summation of the best-matching Reactome pathway, CC0) and replaced on every sync;
-- 'community' rows are written on this site and accepted by a curator.
--
-- pathway_route_step: which of a pathway's reactions form its backbone, drawn by the map's
-- "Main route" view. 'reactome' rows are a first guess from the matched Reactome pathway and are
-- replaced on every sync; 'curator' rows are edits and always win (on_route = false removes a step).
-- Kept apart from pathway_reaction because the Human-GEM import rewrites that table.

INSERT INTO source (id, name, url, license)
VALUES ('community', 'Pathways contributors', NULL, 'CC BY 4.0')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE pathway_summary (
    pathway_id text NOT NULL REFERENCES pathway(id) ON DELETE CASCADE,
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE,
    source_pathway_id text,            -- e.g. R-HSA-70171
    source_pathway_name text,
    text text NOT NULL,
    url text,
    user_id text REFERENCES app_user(id) ON DELETE SET NULL,  -- author of a community summary
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (pathway_id, source_id)
);

CREATE TABLE summary_proposal (
    id bigserial PRIMARY KEY,
    pathway_id text NOT NULL REFERENCES pathway(id) ON DELETE CASCADE,
    text text NOT NULL,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_by text REFERENCES app_user(id) ON DELETE SET NULL,
    resolved_at timestamptz,
    resolution_note text
);
CREATE INDEX summary_proposal_status_idx ON summary_proposal (status, created_at DESC);

CREATE TABLE pathway_route_step (
    pathway_id text NOT NULL REFERENCES pathway(id) ON DELETE CASCADE,
    reaction_id text NOT NULL REFERENCES reaction(id) ON DELETE CASCADE,
    on_route boolean NOT NULL,
    origin text NOT NULL CHECK (origin IN ('reactome', 'curator')),
    user_id text REFERENCES app_user(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (pathway_id, reaction_id)
);
