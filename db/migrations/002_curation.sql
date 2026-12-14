-- Contributors, their submissions against gaps, and review votes.

CREATE TABLE app_user (
    id text PRIMARY KEY,                 -- ORCID iD (0000-0002-1825-0097), or 'demo:<random>' in demo mode
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE submission (
    id bigserial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('enzyme', 'citation', 'note')),
    gap_type text NOT NULL,
    reaction_id text REFERENCES reaction(id) ON DELETE CASCADE,
    molecule_id text REFERENCES molecule(id) ON DELETE CASCADE,
    compartment_id text REFERENCES compartment(id),
    gene_id text REFERENCES gene(id) ON DELETE CASCADE,   -- for kind = 'enzyme'
    citation_kind text CHECK (citation_kind IN ('pmid', 'doi', 'url')),
    citation text,
    note text NOT NULL DEFAULT '',
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    CHECK (kind <> 'enzyme' OR gene_id IS NOT NULL),
    CHECK (citation IS NULL OR citation_kind IS NOT NULL),
    CHECK (reaction_id IS NOT NULL OR molecule_id IS NOT NULL)
);
CREATE INDEX submission_status_idx ON submission (status, created_at DESC);
CREATE INDEX submission_reaction_idx ON submission (reaction_id);
CREATE INDEX submission_molecule_idx ON submission (molecule_id, compartment_id);

CREATE TABLE vote (
    submission_id bigint NOT NULL REFERENCES submission(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    value smallint NOT NULL CHECK (value IN (-1, 1)),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (submission_id, user_id)
);

-- Which submission produced a claim, so accepted community work is traceable.
ALTER TABLE claim ADD COLUMN submission_id bigint REFERENCES submission(id) ON DELETE SET NULL;

INSERT INTO source (id, name, url, license, version)
VALUES ('community', 'Pathways contributors', NULL, 'CC BY 4.0', NULL)
ON CONFLICT (id) DO NOTHING;
