"""Guards for db/migrations (applied by filename in db.migrate)."""

from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[2] / "db" / "migrations"


def test_migration_numbers_are_unique():
    # Parallel branches often pick the same number. Two 019_*.sql files would both apply, in
    # name order, and renaming one that's already applied makes it run again and break Sync.
    prefixes = [p.name.split("_", 1)[0] for p in sorted(MIGRATIONS.glob("*.sql"))]
    dupes = sorted({p for p in prefixes if prefixes.count(p) > 1})
    assert not dupes, f"Duplicate migration numbers: {dupes}. Renumber the new one (never an applied one)."
    assert all(p.isdigit() and len(p) == 3 for p in prefixes), prefixes
