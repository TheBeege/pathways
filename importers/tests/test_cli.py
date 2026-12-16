"""The pathways-import command line: argument handling and wiring, end to end where it's cheap."""

import os
import sys

import psycopg
import pytest

from pathways_import import cli, db, literature

from .test_human_gem import FIXTURE


def run(monkeypatch, *argv):
    monkeypatch.setattr(sys, "argv", ["pathways-import", *argv])
    cli.main()


@pytest.fixture
def db_url(monkeypatch):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    with psycopg.connect(url) as c:
        c.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
    monkeypatch.setenv("DATABASE_URL", url)
    return url


def test_no_command_is_a_usage_error(monkeypatch, capsys):
    with pytest.raises(SystemExit) as exit_:
        run(monkeypatch)
    assert exit_.value.code == 2
    assert "usage: pathways-import" in capsys.readouterr().err


def test_unknown_command_is_a_usage_error(monkeypatch):
    with pytest.raises(SystemExit) as exit_:
        run(monkeypatch, "sync-everything")
    assert exit_.value.code == 2


def test_missing_database_url_stops_with_a_message(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(SystemExit, match="DATABASE_URL is not set"):
        run(monkeypatch, "migrate")


def test_human_gem_parses_before_connecting(monkeypatch, tmp_path):
    """A bad model directory fails before any database connection is opened (PR 63's ordering)."""
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(FileNotFoundError):
        run(monkeypatch, "human-gem", "--model-dir", str(tmp_path / "missing"))


def test_migrate_then_human_gem_from_a_local_model(monkeypatch, db_url):
    run(monkeypatch, "migrate")
    with psycopg.connect(db_url) as c:
        applied = c.execute("SELECT count(*) FROM schema_migration").fetchone()[0]
    assert applied == len(list(db.MIGRATIONS_DIR.glob("*.sql"))) > 0

    run(monkeypatch, "human-gem", "--model-dir", str(FIXTURE))
    run(monkeypatch, "human-gem", "--model-dir", str(FIXTURE))  # a re-run is safe
    with psycopg.connect(db_url) as c:
        assert c.execute("SELECT version FROM source WHERE id = 'human-gem'").fetchone()[0] == "0.0.1-test"
        assert c.execute("SELECT count(*) FROM reaction").fetchone()[0] > 0
        # Each run records a landscape snapshot for the change-over-time chart.
        assert c.execute("SELECT count(*) FROM landscape_snapshot").fetchone()[0] > 0


def test_baseline_snapshot_and_compare(monkeypatch, db_url, tmp_path, capsys):
    run(monkeypatch, "human-gem", "--model-dir", str(FIXTURE))
    run(monkeypatch, "baseline", "snapshot", str(tmp_path / "a"))
    run(monkeypatch, "baseline", "snapshot", str(tmp_path / "b"))
    assert (tmp_path / "a" / "baseline.json").exists()

    # compare needs no database.
    monkeypatch.delenv("DATABASE_URL")
    run(monkeypatch, "baseline", "compare", str(tmp_path / "a"), str(tmp_path / "b"))
    assert "|" in capsys.readouterr().out
    run(monkeypatch, "baseline", "compare", str(tmp_path / "a"), str(tmp_path / "b"), "--out", str(tmp_path / "t.md"))
    assert (tmp_path / "t.md").read_text().strip()


def test_baseline_snapshot_does_not_migrate(monkeypatch, db_url, tmp_path):
    """The record must show the database as it is, so baseline never applies migrations."""
    with pytest.raises(psycopg.errors.UndefinedTable):
        run(monkeypatch, "baseline", "snapshot", str(tmp_path / "x"))
    with psycopg.connect(db_url) as c:
        assert c.execute("SELECT to_regclass('schema_migration')").fetchone()[0] is None


def test_literature_passes_options_and_drops_unknown_types(monkeypatch, db_url):
    run(monkeypatch, "migrate")
    seen = {}
    monkeypatch.setattr(literature, "default_extractor", lambda model: seen.setdefault("model", model) or object())
    monkeypatch.setattr(literature, "run", lambda conn, extractor, **kw: seen.update(kw))
    run(
        monkeypatch,
        "literature",
        "--gaps", "3",
        "--types", "orphan_reaction,not_a_type",
        "--model", "some-model",
        "--dry-run",
    )  # fmt: skip
    assert seen["model"] == "some-model"
    assert seen["gaps"] == 3 and seen["dry_run"] is True
    assert seen["types"] == ("orphan_reaction",)

    run(monkeypatch, "literature", "--types", "nonsense")
    assert seen["types"] == literature.SEARCHABLE  # nothing valid: fall back to every type
