"""Guards that keep Sync data from destroying community work (code review 2026-12-16, #3 #8 #14 #15 #24)."""

import copy
import threading

import psycopg
import pytest

from pathways_import import checks, db, human_gem
from pathways_import.enrich import ShrinkError

from .conftest import database_url
from .test_human_gem import FIXTURE
from .test_literature import conn  # noqa: F401  (database fixture)

HEXOKINASE = "MAR04394"


def _without_hexokinase(model: human_gem.Model) -> human_gem.Model:
    m = copy.deepcopy(model)
    m.reactions = [r for r in m.reactions if r["id"] != HEXOKINASE]
    m.participants = [p for p in m.participants if p[0] != HEXOKINASE]
    m.pathway_reactions = [p for p in m.pathway_reactions if p[1] != HEXOKINASE]
    m.gene_claims = [c for c in m.gene_claims if c[0] != HEXOKINASE]
    m.references.pop(HEXOKINASE, None)
    return m


def _submit(c, reaction_id=HEXOKINASE):
    c.execute("INSERT INTO app_user (id, name) VALUES ('u1', 'Tester') ON CONFLICT DO NOTHING")
    c.execute(
        "INSERT INTO submission (kind, gap_type, reaction_id, note, user_id) "
        "VALUES ('note', 'orphan_reaction', %s, 'x', 'u1')",
        (reaction_id,),
    )
    c.commit()


def test_load_refuses_to_delete_a_reaction_with_submissions(conn):  # noqa: F811
    _submit(conn)
    smaller = _without_hexokinase(human_gem.parse(FIXTURE))
    with pytest.raises(human_gem.CommunityDataError, match=f"reaction {HEXOKINASE}: 1 submissions"):
        human_gem.load(conn, smaller)
    # Nothing changed: the reaction and the submission are both still there.
    assert conn.execute("SELECT count(*) FROM reaction WHERE id = %s", (HEXOKINASE,)).fetchone() == (1,)
    assert conn.execute("SELECT count(*) FROM submission").fetchone() == (1,)

    report = human_gem.report_removals(conn, smaller)
    assert "1 reaction ids would be removed: MAR04394" in report and "1 submissions" in report

    human_gem.load(conn, smaller, allow_community_loss=True)
    assert conn.execute("SELECT count(*) FROM submission").fetchone() == (0,)


def test_load_refuses_to_delete_a_renamed_pathway_with_a_layout(conn):  # noqa: F811
    model = human_gem.parse(FIXTURE)
    pid = conn.execute("SELECT pathway_id FROM pathway_reaction WHERE reaction_id = %s", (HEXOKINASE,)).fetchone()[0]
    conn.execute("INSERT INTO pathway_layout (pathway_id, positions) VALUES (%s, '{}')", (pid,))
    conn.commit()
    renamed = copy.deepcopy(model)
    p = renamed.pathways.pop(pid)
    renamed.pathways["renamed"] = {**p, "id": "renamed"}
    renamed.pathway_reactions = [("renamed" if a == pid else a, b) for a, b in renamed.pathway_reactions]
    with pytest.raises(human_gem.CommunityDataError, match="saved layouts"):
        human_gem.load(conn, renamed)


def test_load_without_removals_or_community_data_goes_ahead(conn):  # noqa: F811
    human_gem.load(conn, human_gem.parse(FIXTURE))  # same model again: nothing removed
    human_gem.load(conn, _without_hexokinase(human_gem.parse(FIXTURE)))  # removed, but no community data
    assert conn.execute("SELECT count(*) FROM reaction WHERE id = %s", (HEXOKINASE,)).fetchone() == (0,)


def test_checks_keep_old_rows_when_a_source_parses_to_nothing(conn, monkeypatch):  # noqa: F811
    monkeypatch.setattr(checks, "SHRINK_FLOOR", 2)
    qc = [checks.Check(HEXOKINASE, "dead_end", "x"), checks.Check(HEXOKINASE, "mass_imbalance", "y")]
    assert checks.load_checks(conn, qc, "v") == 2
    with pytest.raises(ShrinkError):
        checks.load_checks(conn, [], "v")
    assert conn.execute("SELECT count(*) FROM model_check").fetchone() == (2,)

    conn.execute(
        "INSERT INTO enzyme_hint (reaction_id, symbol, basis, detail, source) "
        "VALUES (%s, 'HK2', 'rhea', 'd', 's'), (%s, 'HK3', 'rhea', 'd', 's')",
        (HEXOKINASE, HEXOKINASE),
    )
    conn.commit()
    with pytest.raises(ShrinkError):
        checks.load_enzymes(conn, checks.EnzymeResult())
    assert conn.execute("SELECT count(*) FROM enzyme_hint").fetchone() == (2,)


def test_transport_drivers_are_seeded_on_a_fresh_database(conn):  # noqa: F811
    # The fixture database is migrated before Human-GEM is loaded, as CI and rebuilds are.
    assert conn.execute("SELECT count(*) FROM transport_driver").fetchone() == (12,)


def test_migrate_holds_an_advisory_lock(conn):  # noqa: F811
    url = database_url()
    # Another importer holds the lock: migrate waits for it instead of racing.
    with psycopg.connect(url) as other:
        other.execute("SELECT pg_advisory_lock(%s)", (db.MIGRATE_LOCK_KEY,))
        other.commit()
        result: list = []
        t = threading.Thread(target=lambda: result.append(db.migrate(psycopg.connect(url))))
        t.start()
        t.join(1)
        assert t.is_alive() and not result
        other.execute("SELECT pg_advisory_unlock(%s)", (db.MIGRATE_LOCK_KEY,))
        other.commit()
        t.join(10)
    assert result == [[]]  # nothing left to apply
    # And it lets go afterwards.
    held = conn.execute(
        "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = %s", (db.MIGRATE_LOCK_KEY,)
    ).fetchone()
    assert held == (0,)


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://user:pw@ep-cool-123.us-east-2.aws.neon.tech/neondb?sslmode=require",
        "postgresql://localhost/pathways",
        "host=localhost dbname=pathways_testing",
    ],
)
def test_tests_refuse_a_database_not_named_test(url):
    with pytest.raises(SystemExit, match="Refusing"):
        db.guard_test_database_url(url)


def test_tests_accept_a_test_database():
    assert db.guard_test_database_url("postgresql://localhost/pathways_test")
    assert db.guard_test_database_url(None) is None


def test_a_tiny_table_may_empty(conn):  # noqa: F811
    # human_absence holds a handful of rows; a release that fixes them all must not fail Sync.
    conn.execute(
        "INSERT INTO human_absence (reaction_id, kind, symbol, detail) VALUES (%s, 'pseudogene', 'X', 'd')",
        (HEXOKINASE,),
    )
    conn.commit()
    assert checks.load_enzymes(conn, checks.EnzymeResult()) == (0, 0)
    assert conn.execute("SELECT count(*) FROM human_absence").fetchone() == (0,)
