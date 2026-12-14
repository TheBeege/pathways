-- Moderation: roles, weighted votes, flags, reversible accepts and an audit log.

-- member: default. curator: can accept, reject and revert directly, and handles flags.
-- admin: a curator who can also change roles. banned: can read but not contribute or vote.
ALTER TABLE app_user ADD COLUMN role text NOT NULL DEFAULT 'member'
    CHECK (role IN ('member', 'curator', 'admin', 'banned'));

-- Vote weight is fixed when the vote is cast: 1 for members, 2 for trusted contributors
-- (3+ accepted contributions), 3 for curators. A submission is accepted at a total of +3.
ALTER TABLE vote ADD COLUMN weight smallint NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 5);

ALTER TABLE submission DROP CONSTRAINT submission_status_check;
ALTER TABLE submission ADD CONSTRAINT submission_status_check
    CHECK (status IN ('open', 'accepted', 'rejected', 'reverted'));
-- What accepting changed besides new claims (e.g. a Rhea id or EC number set on a reaction),
-- so a curator can revert it exactly.
ALTER TABLE submission ADD COLUMN applied jsonb NOT NULL DEFAULT '{}';
ALTER TABLE submission ADD COLUMN resolved_by text REFERENCES app_user(id) ON DELETE SET NULL;
ALTER TABLE submission ADD COLUMN resolution_note text;
CREATE INDEX submission_user_idx ON submission (user_id, created_at DESC);

CREATE TABLE flag (
    id bigserial PRIMARY KEY,
    submission_id bigint NOT NULL REFERENCES submission(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    reason text NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'dismissed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    resolved_by text REFERENCES app_user(id) ON DELETE SET NULL,
    UNIQUE (submission_id, user_id)
);
CREATE INDEX flag_status_idx ON flag (status, created_at DESC);

CREATE TABLE moderation_log (
    id bigserial PRIMARY KEY,
    actor_id text REFERENCES app_user(id) ON DELETE SET NULL,
    action text NOT NULL,          -- accept, reject, revert, uphold_flag, dismiss_flag, set_role
    submission_id bigint REFERENCES submission(id) ON DELETE SET NULL,
    target_user_id text REFERENCES app_user(id) ON DELETE SET NULL,
    note text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moderation_log_created_idx ON moderation_log (created_at DESC);
