-- Data freshness, change history and sync conflicts (see docs/data-sync.md).
--
-- source.latest_*: what the upstream source offers now, filled by `pathways-import freshness`
-- (weekly, and at the end of Sync data). Compared with source.version on /data.
--
-- source_load: one row each time an importer loads a source, with its version and row counts.
-- data_change: field-level history of Human-GEM entities (what each release added, removed or
-- changed). Only changes are stored, so a re-import of the same release adds nothing.
--
-- community_override: an accepted contribution that changed an imported field (a reaction's Rhea
-- id or EC numbers). `base` is the upstream value the contributor saw. Every import re-applies the
-- override while upstream still has `base`; if upstream changed the field since, it records a
-- data_conflict for a curator instead of picking a side.
--
-- data_conflict: the curator queue (/review?tab=conflicts): a community edit whose field upstream
-- has since changed, or an entity upstream dropped that has community work on it.

ALTER TABLE source ADD COLUMN IF NOT EXISTS latest_version text;
ALTER TABLE source ADD COLUMN IF NOT EXISTS latest_checked_at timestamptz;
ALTER TABLE source ADD COLUMN IF NOT EXISTS latest_error text;

CREATE TABLE source_load (
    id bigserial PRIMARY KEY,
    source_id text NOT NULL REFERENCES source(id) ON DELETE CASCADE,
    version text,
    loaded_at timestamptz NOT NULL DEFAULT now(),
    detail jsonb NOT NULL DEFAULT '{}'      -- e.g. {"rows_before": 1, "rows_after": 2} or change counts
);
CREATE INDEX source_load_idx ON source_load (source_id, loaded_at DESC);

CREATE TABLE data_change (
    id bigserial PRIMARY KEY,
    load_id bigint NOT NULL REFERENCES source_load(id) ON DELETE CASCADE,
    entity_kind text NOT NULL,              -- reaction, molecule, gene, pathway
    entity_id text NOT NULL,
    change text NOT NULL CHECK (change IN ('added', 'removed', 'changed')),
    field text,                             -- for 'changed'
    old_value jsonb,
    new_value jsonb
);
CREATE INDEX data_change_entity_idx ON data_change (entity_kind, entity_id);
CREATE INDEX data_change_load_idx ON data_change (load_id);

CREATE TABLE community_override (
    id bigserial PRIMARY KEY,
    reaction_id text NOT NULL REFERENCES reaction(id) ON DELETE CASCADE,
    field text NOT NULL CHECK (field IN ('rhea_id', 'ec_codes')),
    value text NOT NULL,                    -- the Rhea id set, or the EC number added
    base jsonb,                             -- upstream value of the field when the edit was made
    submission_id bigint REFERENCES submission(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'upstream_has_it', 'conflict', 'superseded')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_override_reaction_idx ON community_override (reaction_id);

CREATE TABLE data_conflict (
    id bigserial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('edit_vs_upstream', 'upstream_removed')),
    entity_kind text NOT NULL,
    entity_id text NOT NULL,
    source_id text REFERENCES source(id) ON DELETE CASCADE,
    source_version text,
    override_id bigint REFERENCES community_override(id) ON DELETE CASCADE,
    detail jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'kept_community', 'took_upstream', 'dismissed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_by text REFERENCES app_user(id) ON DELETE SET NULL,
    resolved_at timestamptz,
    resolution_note text
);
CREATE UNIQUE INDEX data_conflict_open_idx
    ON data_conflict (kind, entity_kind, entity_id, coalesce(override_id, 0)) WHERE status = 'open';
CREATE INDEX data_conflict_status_idx ON data_conflict (status, created_at DESC);

-- Contributions already accepted before this migration: their Rhea ids were only ever set on
-- reactions that had none, and their EC numbers were appended to the reaction's list.
INSERT INTO community_override (reaction_id, field, value, base, submission_id, created_at)
SELECT s.reaction_id, 'rhea_id', s.applied ->> 'rhea', 'null'::jsonb, s.id, coalesce(s.resolved_at, s.created_at)
FROM submission s JOIN reaction r ON r.id = s.reaction_id
WHERE s.status = 'accepted' AND s.applied ? 'rhea';

INSERT INTO community_override (reaction_id, field, value, base, submission_id, created_at)
SELECT s.reaction_id, 'ec_codes', s.applied ->> 'ec',
       to_jsonb(array_remove(coalesce(r.ec_codes, '{}'), s.applied ->> 'ec')), s.id, coalesce(s.resolved_at, s.created_at)
FROM submission s JOIN reaction r ON r.id = s.reaction_id
WHERE s.status = 'accepted' AND s.applied ? 'ec';
