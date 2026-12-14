-- Problem reports: anyone signed in can report something wrong with any reaction, metabolite or
-- gene, whether or not it has an open gap. Curators resolve or dismiss them; nothing changes in
-- the data automatically.

CREATE TABLE report (
    id bigserial PRIMARY KEY,
    target_kind text NOT NULL CHECK (target_kind IN ('reaction', 'molecule', 'gene')),
    target_id text NOT NULL,
    problem text NOT NULL CHECK (problem IN (
        'wrong_enzyme', 'missing_enzyme', 'wrong_compartment', 'wrong_equation',
        'wrong_identifier', 'wrong_pathway', 'not_in_humans', 'duplicate', 'other')),
    details text NOT NULL,
    citation_kind text CHECK (citation_kind IN ('pmid', 'doi', 'url')),
    citation text,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    resolved_by text REFERENCES app_user(id) ON DELETE SET NULL,
    resolution_note text,
    CHECK (citation IS NULL OR citation_kind IS NOT NULL)
);
CREATE INDEX report_target_idx ON report (target_kind, target_id);
CREATE INDEX report_status_idx ON report (status, created_at DESC);
CREATE INDEX report_user_idx ON report (user_id, created_at DESC);

ALTER TABLE moderation_log ADD COLUMN report_id bigint REFERENCES report(id) ON DELETE SET NULL;
