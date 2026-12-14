-- Watchlists and in-app notifications.

CREATE TABLE watch (
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    target_kind text NOT NULL CHECK (target_kind IN ('pathway', 'reaction', 'molecule', 'gene')),
    target_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, target_kind, target_id)
);
CREATE INDEX watch_target_idx ON watch (target_kind, target_id);

CREATE TABLE notification (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    kind text NOT NULL,      -- vote, accepted, rejected, reverted, flag_resolved, watched_submission, role
    message text NOT NULL,
    url text,
    submission_id bigint REFERENCES submission(id) ON DELETE CASCADE,
    actor_id text REFERENCES app_user(id) ON DELETE SET NULL,
    read_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_user_idx ON notification (user_id, created_at DESC);
CREATE INDEX notification_unread_idx ON notification (user_id) WHERE read_at IS NULL;
