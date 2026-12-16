-- Limits for overlay share links (code review 2026-12-16, item 13). Anyone could store up to 800 KB per link
-- with no limit. `owner` is 'user:<id>' for signed-in people, or 'ip:<keyed hash>' for everyone else (the
-- address itself is never stored); `bytes` is the stored payload size, for the storage caps.

ALTER TABLE overlay_share ADD COLUMN owner text;
ALTER TABLE overlay_share ADD COLUMN bytes integer NOT NULL DEFAULT 0;
UPDATE overlay_share SET bytes = octet_length(payload::text);
CREATE INDEX overlay_share_owner_idx ON overlay_share (owner, created_at DESC);
CREATE INDEX overlay_share_created_idx ON overlay_share (created_at DESC);
