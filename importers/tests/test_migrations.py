"""Guards for db/migrations (applied by filename in db.migrate)."""

from pathlib import Path

from .test_literature import conn  # noqa: F401  (database fixture)

MIGRATIONS = Path(__file__).resolve().parents[2] / "db" / "migrations"


def test_migration_numbers_are_unique():
    # Parallel branches often pick the same number. Two 019_*.sql files would both apply, in
    # name order, and renaming one that's already applied makes it run again and break Sync.
    prefixes = [p.name.split("_", 1)[0] for p in sorted(MIGRATIONS.glob("*.sql"))]
    dupes = sorted({p for p in prefixes if prefixes.count(p) > 1})
    assert not dupes, f"Duplicate migration numbers: {dupes}. Renumber the new one (never an applied one)."
    assert all(p.isdigit() and len(p) == 3 for p in prefixes), prefixes



def test_gap_refresh_does_not_block_readers(conn):  # noqa: F811
    import os

    import psycopg

    from pathways_import.human_gem import refresh_gap

    before = conn.execute("SELECT count(*) FROM gap").fetchone()[0]
    with conn.cursor() as cur:
        refresh_gap(cur)  # inside an open transaction, as in the import and the web app
    with psycopg.connect(os.environ["TEST_DATABASE_URL"]) as reader:
        reader.execute("SET lock_timeout = '2s'")
        assert reader.execute("SELECT count(*) FROM gap").fetchone()[0] == before
    conn.commit()
