"""Sync data history, community edits that stick, conflicts and freshness (migration 022)."""

import copy
import io
import json

import pytest

from pathways_import import enrich, freshness, history, http, human_gem

from .test_human_gem import FIXTURE
from .test_literature import conn  # noqa: F401  (database fixture)

TRANSPORT = "MAR09034"  # no Rhea id, no EC numbers in the fixture
HEXOKINASE = "MAR04394"


def _model(**changes) -> human_gem.Model:
    m = copy.deepcopy(human_gem.parse(FIXTURE))
    for rid, fields in changes.items():
        for r in m.reactions:
            if r["id"] == rid:
                r.update(fields)
    return m


def _accept_edit(c, field, value, reaction_id=TRANSPORT):
    """What the site does when a contribution naming a Rhea id or EC number is accepted."""
    c.execute("INSERT INTO app_user (id, name) VALUES ('u1', 'Tester') ON CONFLICT DO NOTHING")
    applied = {"rhea": value} if field == "rhea_id" else {"ec": value}
    sid = c.execute(
        "INSERT INTO submission (kind, gap_type, reaction_id, note, user_id, status, applied) "
        "VALUES ('citation', 'orphan_reaction', %s, 'x', 'u1', 'accepted', %s) RETURNING id",
        (reaction_id, json.dumps(applied)),
    ).fetchone()[0]
    if field == "rhea_id":
        base = c.execute("SELECT to_jsonb(rhea_id) FROM reaction WHERE id = %s", (reaction_id,)).fetchone()[0]
        c.execute("UPDATE reaction SET rhea_id = %s WHERE id = %s", (value, reaction_id))
    else:
        base = c.execute("SELECT to_jsonb(ec_codes) FROM reaction WHERE id = %s", (reaction_id,)).fetchone()[0]
        c.execute("UPDATE reaction SET ec_codes = array_append(ec_codes, %s) WHERE id = %s", (value, reaction_id))
    c.execute(
        "INSERT INTO community_override (reaction_id, field, value, base, submission_id) VALUES (%s, %s, %s, %s, %s)",
        (reaction_id, field, value, json.dumps(base), sid),
    )
    c.commit()
    return sid


def _rhea(c, rid=TRANSPORT):
    return c.execute("SELECT rhea_id FROM reaction WHERE id = %s", (rid,)).fetchone()[0]


def test_diff_rows_reports_added_removed_and_changed_fields():
    old = {"a": {"name": "A", "ec": ["1.1.1.1"]}, "b": {"name": "B", "ec": []}}
    new = {"a": {"name": "A2", "ec": ["1.1.1.1"]}, "c": {"name": "C", "ec": []}}
    out = history.diff_rows("reaction", old, new, ["name", "ec"])
    assert ("reaction", "c", "added", None, None, {"name": "C", "ec": []}) in out
    assert ("reaction", "b", "removed", None, {"name": "B", "ec": []}, None) in out
    assert ("reaction", "a", "changed", "name", "A", "A2") in out
    assert len(out) == 3
    # A first import is not history.
    assert history.diff_rows("reaction", {}, new, ["name"]) == []


def test_reimporting_the_same_release_records_a_load_but_no_changes(conn):  # noqa: F811
    human_gem.load(conn, human_gem.parse(FIXTURE))
    assert conn.execute("SELECT count(*) FROM source_load WHERE source_id = 'human-gem'").fetchone()[0] >= 2
    assert conn.execute("SELECT count(*) FROM data_change").fetchone() == (0,)


def test_a_new_release_records_what_changed(conn):  # noqa: F811
    human_gem.load(conn, _model(**{HEXOKINASE: {"name": "hexokinase 1", "ec_codes": ["2.7.1.1", "2.7.1.2"]}}))
    rows = conn.execute(
        "SELECT entity_id, change, field, old_value, new_value FROM data_change ORDER BY field"
    ).fetchall()
    assert (HEXOKINASE, "changed", "ec_codes", ["2.7.1.1"], ["2.7.1.1", "2.7.1.2"]) in rows
    assert (HEXOKINASE, "changed", "name", "hexokinase", "hexokinase 1") in rows
    detail = conn.execute("SELECT detail FROM source_load ORDER BY id DESC LIMIT 1").fetchone()[0]
    assert detail["changes"]["reaction"] == {"changed": 1}


def test_community_rhea_id_survives_a_reimport(conn):  # noqa: F811
    _accept_edit(conn, "rhea_id", "RHEA:11111")
    human_gem.load(conn, human_gem.parse(FIXTURE))
    assert _rhea(conn) == "RHEA:11111"
    # ...and isn't mistaken for an upstream change.
    assert conn.execute("SELECT count(*) FROM data_change").fetchone() == (0,)


def test_community_ec_number_survives_a_reimport(conn):  # noqa: F811
    _accept_edit(conn, "ec_codes", "7.1.1.1")
    human_gem.load(conn, human_gem.parse(FIXTURE))
    assert conn.execute("SELECT ec_codes FROM reaction WHERE id = %s", (TRANSPORT,)).fetchone()[0] == ["7.1.1.1"]


def test_upstream_change_to_an_edited_field_becomes_a_conflict(conn):  # noqa: F811
    _accept_edit(conn, "rhea_id", "RHEA:11111")
    newer = _model(**{TRANSPORT: {"rhea_id": "RHEA:22222"}})
    human_gem.load(conn, newer)
    # Upstream is newer, so its value shows; a curator decides.
    assert _rhea(conn) == "RHEA:22222"
    rows = conn.execute("SELECT kind, entity_id, status, detail FROM data_conflict").fetchall()
    assert len(rows) == 1
    kind, eid, status, detail = rows[0]
    assert (kind, eid, status) == ("edit_vs_upstream", TRANSPORT, "open")
    assert detail == {"field": "rhea_id", "community": "RHEA:11111", "upstream_before": None,
                      "upstream_now": "RHEA:22222"}  # fmt: skip
    # Another Sync doesn't file it twice.
    human_gem.load(conn, newer)
    assert conn.execute("SELECT count(*) FROM data_conflict").fetchone() == (1,)


def test_curator_keeping_the_community_value_makes_it_stick(conn):  # noqa: F811
    _accept_edit(conn, "rhea_id", "RHEA:11111")
    newer = _model(**{TRANSPORT: {"rhea_id": "RHEA:22222"}})
    human_gem.load(conn, newer)
    # What /review?tab=conflicts does for "Keep the community value".
    conn.execute(
        "UPDATE community_override SET base = to_jsonb('RHEA:22222'::text), status = 'active' WHERE reaction_id = %s",
        (TRANSPORT,),
    )
    conn.execute("UPDATE data_conflict SET status = 'kept_community', resolved_at = now()")
    conn.commit()
    human_gem.load(conn, newer)
    assert _rhea(conn) == "RHEA:11111"
    assert conn.execute("SELECT count(*) FROM data_conflict WHERE status = 'open'").fetchone() == (0,)


def test_upstream_catching_up_closes_the_edit_and_its_conflict(conn):  # noqa: F811
    _accept_edit(conn, "rhea_id", "RHEA:11111")
    human_gem.load(conn, _model(**{TRANSPORT: {"rhea_id": "RHEA:22222"}}))
    human_gem.load(conn, _model(**{TRANSPORT: {"rhea_id": "RHEA:11111"}}))
    assert _rhea(conn) == "RHEA:11111"
    assert conn.execute("SELECT status FROM community_override").fetchone() == ("upstream_has_it",)
    assert conn.execute("SELECT status FROM data_conflict").fetchone() == ("dismissed",)


def _replace_reaction(model: human_gem.Model, old: str, new: str) -> human_gem.Model:
    m = copy.deepcopy(model)
    for r in m.reactions:
        if r["id"] == old:
            r["id"] = new
    m.participants = [(new if p[0] == old else p[0], *p[1:]) for p in m.participants]
    m.pathway_reactions = [(p, new if r == old else r) for p, r in m.pathway_reactions]
    m.gene_claims = [(new if r == old else r, g) for r, g in m.gene_claims]
    m.references = {new if k == old else k: v for k, v in m.references.items()}
    return m


def test_a_blocked_removal_goes_to_the_conflicts_queue_with_a_likely_replacement(conn):  # noqa: F811
    _accept_edit(conn, "rhea_id", "RHEA:11111", reaction_id=TRANSPORT)
    renamed = _replace_reaction(human_gem.parse(FIXTURE), TRANSPORT, "MAR99999")
    with pytest.raises(human_gem.CommunityDataError, match="conflicts queue"):
        human_gem.load(conn, renamed)
    assert human_gem.file_removal_conflicts(conn, renamed) == 1
    kind, eid, detail = conn.execute("SELECT kind, entity_id, detail FROM data_conflict").fetchone()
    assert (kind, eid) == ("upstream_removed", TRANSPORT)
    assert detail["suggestion"]["id"] == "MAR99999" and detail["suggestion"]["reason"] == "same equation"
    assert "1 submissions" in detail["work"]

    # A curator accepts the removal; the next import goes ahead.
    conn.execute("UPDATE data_conflict SET status = 'took_upstream'")
    conn.commit()
    human_gem.load(conn, renamed)
    assert conn.execute("SELECT count(*) FROM reaction WHERE id = %s", (TRANSPORT,)).fetchone() == (0,)


def test_loaded_ref_follows_the_database(conn):  # noqa: F811
    assert human_gem.loaded_ref(conn) == "v0.0.1-test"


def test_enrich_records_versions_and_loads(conn, monkeypatch, tmp_path):  # noqa: F811
    from .test_enrich import FIX

    files = {"Ensembl2Reactome.txt": FIX / "Ensembl2Reactome.txt", "ChEBI2Reactome.txt": FIX / "ChEBI2Reactome.txt"}
    monkeypatch.setattr(enrich, "download", lambda url, dest, refresh=False: files[dest.name])
    monkeypatch.setattr(freshness, "reactome_version", lambda: "95")
    enrich.run_all(conn, tmp_path, {"reactome"})
    assert conn.execute("SELECT version FROM source WHERE id = 'reactome'").fetchone() == ("95",)
    version, detail = conn.execute("SELECT version, detail FROM source_load WHERE source_id = 'reactome'").fetchone()
    assert version == "95" and detail == {"rows": 2}


def test_freshness_stores_latest_versions_and_keeps_going_after_an_error(conn):  # noqa: F811
    def down():
        raise OSError("503")

    conn.execute("INSERT INTO source (id, name) VALUES ('reactome', 'Reactome')")
    conn.commit()
    out = freshness.run(conn, {"human-gem": lambda: "v2.3.0", "reactome": down})
    assert out == {"human-gem": "v2.3.0", "reactome": None}
    rows = dict((r[0], r[1:]) for r in conn.execute("SELECT id, latest_version, latest_error FROM source").fetchall())
    assert rows["human-gem"] == ("v2.3.0", None)
    assert rows["reactome"][1] == "503"


def test_version_from_headers():
    assert freshness.file_date({"Last-Modified": "Tue, 01 Dec 2026 10:00:00 GMT"}) == "2026-12-01"
    assert freshness.file_date({}) is None
    assert freshness.uniprot_release({"x-uniprot-release": "2026_05"}) == "2026_05"
    assert freshness.uniprot_release({"Last-Modified": "Tue, 01 Dec 2026 10:00:00 GMT"}) == "2026-12-01"


def test_download_keeps_version_headers(monkeypatch, tmp_path):
    class Res(io.BytesIO):
        headers = {"Last-Modified": "Tue, 01 Dec 2026 10:00:00 GMT", "Content-Type": "text/plain"}

    monkeypatch.setattr(http.urllib.request, "urlopen", lambda req, timeout: Res(b"data"))
    dest = tmp_path / "f.tsv"
    http.download("https://example.org/f.tsv", dest)
    assert http.saved_headers(dest) == {"Last-Modified": "Tue, 01 Dec 2026 10:00:00 GMT"}
    assert freshness.loaded_version("hpa", dest) == "2026-12-01"
