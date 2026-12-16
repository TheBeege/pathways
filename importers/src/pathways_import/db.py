import os
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

MIGRATIONS_DIR = Path(__file__).resolve().parents[3] / "db" / "migrations"


def connect() -> psycopg.Connection:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is not set")
    return psycopg.connect(url)


def is_alive(conn: psycopg.Connection) -> bool:
    """True if conn still answers. Neon drops connections that sit idle during long downloads."""
    if conn.closed or conn.broken:
        return False
    try:
        conn.execute("SELECT 1")
        conn.commit()
        return True
    except psycopg.OperationalError:
        return False


# Any fixed number shared by every process that migrates this database ("pathways" in hex-ish).
MIGRATE_LOCK_KEY = 0x7061_7468


def migrate(conn: psycopg.Connection, migrations_dir: Path = MIGRATIONS_DIR) -> list[str]:
    """Apply any .sql files in migrations_dir that haven't been applied yet, in name order.

    Holds a Postgres advisory lock throughout, so two importers starting at once (Sync data and
    the literature crawler, or a manual run) can't both apply the same migration. The second one
    waits, then finds nothing left to do. Needs a direct connection, not a transaction pooler.
    """
    conn.commit()
    conn.execute("SELECT pg_advisory_lock(%s)", (MIGRATE_LOCK_KEY,))
    conn.commit()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "CREATE TABLE IF NOT EXISTS schema_migration "
                "(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
            )
            cur.execute("SELECT name FROM schema_migration")
            done = {row[0] for row in cur.fetchall()}
        conn.commit()

        applied = []
        for path in sorted(migrations_dir.glob("*.sql")):
            if path.name in done:
                continue
            with conn.transaction(), conn.cursor() as cur:
                cur.execute(path.read_text())
                cur.execute("INSERT INTO schema_migration (name) VALUES (%s)", (path.name,))
            applied.append(path.name)
        return applied
    finally:
        if not conn.closed and not conn.broken:
            conn.rollback()
            conn.execute("SELECT pg_advisory_unlock(%s)", (MIGRATE_LOCK_KEY,))
            conn.commit()


def guard_test_database_url(url: str | None) -> str | None:
    """TEST_DATABASE_URL, checked: the tests drop the whole public schema, so refuse any database
    whose name doesn't end in _test (e.g. a production Neon URL pasted by mistake)."""
    if not url:
        return None
    name = conninfo_to_dict(url).get("dbname") or ""
    if not name.endswith("_test"):
        raise SystemExit(
            f"Refusing to run tests against database {name!r}: the tests wipe it. "
            "Use a database whose name ends in _test, e.g. postgresql://localhost/pathways_test"
        )
    return url
