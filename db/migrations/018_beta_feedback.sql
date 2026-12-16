-- Beta tester feedback from /beta/feedback. Anyone can send it, signed in or not, so testers
-- don't have to make an account first. Only admins can read it (it may hold an email address).
--
-- answers holds the form as JSON: the task results for the chosen track and the answers to the
-- general questions. Keeping them as JSON lets the tester guide change without a migration.
-- ip_hash is a keyed hash of the sender's address, used only to limit how many a day one sender
-- can post; the address itself is never stored.

CREATE TABLE beta_feedback (
    id bigserial PRIMARY KEY,
    track text NOT NULL,
    answers jsonb NOT NULL DEFAULT '{}'::jsonb,
    rating smallint CHECK (rating BETWEEN 1 AND 5),
    name text,
    email text,
    follow_up boolean NOT NULL DEFAULT false,
    user_id text REFERENCES app_user(id) ON DELETE SET NULL,
    ip_hash text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX beta_feedback_created_idx ON beta_feedback (created_at DESC);
CREATE INDEX beta_feedback_ip_idx ON beta_feedback (ip_hash, created_at DESC);
