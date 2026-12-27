-- Lets the site tell cheaply whether its cached copies of big reads are still current.
--
-- Every transaction that changes imported data or its curation leaves one row here, so the row
-- count changes exactly when that transaction commits. Postgres's own write counters
-- (pg_stat_user_tables) don't do: Neon can reset them when it suspends the database, and the same
-- count could then stand for different data. One row per transaction, not one shared counter, so
-- writers never wait for each other.
CREATE TABLE content_version (
  tx xid8 PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);

-- Refreshing a materialized view fires no trigger, so code that refreshes `gap` calls this itself.
CREATE FUNCTION bump_content_version() RETURNS void LANGUAGE sql AS $$
  INSERT INTO content_version (tx) VALUES (pg_current_xact_id()) ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION content_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM bump_content_version();
  RETURN NULL;
END
$$;

-- The tables behind the cached reads (cachedQuery in web/src/lib/db.ts). A cached read of any
-- other table needs that table added here by a new migration.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'claim', 'compartment', 'enzyme_hint', 'evidence', 'gap_dismissal', 'gene', 'gene_disease',
    'gene_expression', 'human_absence', 'molecule', 'paper', 'pathway', 'pathway_reaction',
    'reaction', 'reaction_participant', 'transport_driver', 'upstream_change'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER content_changed AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I
         FOR EACH STATEMENT EXECUTE FUNCTION content_changed()', t);
  END LOOP;
END
$$;

SELECT bump_content_version();
