-- Opt-in share links for the data overlay. By default a pasted list stays in the browser;
-- only when someone presses "Create a share link" is the list stored here, under a random
-- token, until it expires. The delete key (stored hashed) lets the creator remove it early.

CREATE TABLE overlay_share (
    token text PRIMARY KEY,
    payload jsonb NOT NULL,              -- the pasted lists and settings, not the results
    delete_key_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX overlay_share_expires_idx ON overlay_share (expires_at);
