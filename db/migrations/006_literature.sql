-- Literature crawler: machine-suggested contributions from Europe PMC, reviewed by people.

ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check
    CHECK (role IN ('member', 'curator', 'admin', 'banned', 'bot'));

ALTER TABLE submission ADD COLUMN origin text NOT NULL DEFAULT 'human' CHECK (origin IN ('human', 'literature'));
ALTER TABLE submission ADD COLUMN confidence real;           -- the extractor's confidence, 0..1
ALTER TABLE submission ADD COLUMN evidence_quote text;       -- the sentence from the abstract that supports it

-- When each gap was last searched, so the crawler works through the backlog instead of repeating itself.
CREATE TABLE literature_search (
    gap_key text PRIMARY KEY,          -- '<gap_type>:<reaction or molecule id>'
    searched_at timestamptz NOT NULL DEFAULT now(),
    papers int NOT NULL DEFAULT 0,
    suggestions int NOT NULL DEFAULT 0
);

INSERT INTO app_user (id, name, role) VALUES ('bot:literature', 'Literature bot', 'bot')
ON CONFLICT (id) DO NOTHING;
