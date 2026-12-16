"""The gap baseline record and the before/after comparison."""

import csv
import json

from pathways_import import baseline

from .test_gap_rules import _setup
from .test_literature import conn  # noqa: F401  (database fixture)


def test_snapshot_and_compare(conn, tmp_path):  # noqa: F811
    _setup(conn)
    before = tmp_path / "before"
    data = baseline.write_snapshot(conn, before)

    for name in ("baseline.json", "summary.md", "gaps.tsv", "left_out.tsv", "pathways.tsv", "community.tsv"):
        assert (before / name).exists(), name
    assert json.loads((before / "baseline.json").read_text())["gaps"]["total"] == data["gaps"]["total"]
    assert data["gaps"]["total"] == sum(data["gaps"]["by_type"].values())
    assert data["left_out"]["by_rule"]["transport"]["orphan_reaction"] >= 1
    assert data["left_out"]["candidates_before_cleanup"] == data["gaps"]["total"] + data["left_out"]["total"]
    assert data["dead_ends"]["by_cause"].get("only_one_reaction", 0) >= 1  # TLONE
    assert data["community"]["community_claims"] == 0
    with (before / "gaps.tsv").open() as fh:
        keys = {r["key"] for r in csv.DictReader(fh, delimiter="\t")}
    assert "dead_end_metabolite:TLONE@c" in keys
    assert "unsupported_reaction:TCHEM" in keys
    assert "False gaps removed" in (before / "summary.md").read_text()

    # A curator dismisses one gap: the comparison credits contributors with closing it.
    conn.execute("INSERT INTO app_user (id, name) VALUES ('0000-0001-0000-0001', 'Tester')")
    conn.execute(
        "INSERT INTO gap_dismissal (gap_type, molecule_id, compartment_id, reason, note, user_id) "
        "VALUES ('dead_end_metabolite', 'TLONE', 'c', 'model_artifact', 'test', '0000-0001-0000-0001')"
    )
    conn.execute("REFRESH MATERIALIZED VIEW gap")
    after = tmp_path / "after"
    baseline.write_snapshot(conn, after)
    table = baseline.compare(before, after)
    row = next(line for line in table.splitlines() if line.startswith("| Dead-end metabolite"))
    cells = [c.strip() for c in row.strip("|").split("|")]
    # label, before, after, change, closed, closed by contributors, new
    assert cells[3] == "-1" and cells[4] == "1" and cells[5] == "1" and cells[6] == "0"
