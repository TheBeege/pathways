import json
from pathlib import Path

import pytest

from pathways_import import summaries as s

from .test_literature import conn  # noqa: F401  (database fixture)

FIX = Path(__file__).parent / "fixtures" / "summaries"


def test_best_match_prefers_the_closest_gene_set():
    pathway = {"glycolysis-gluconeogenesis": {"HK1", "GPI", "PFKM", "ALDOA", "TPI1", "ADH1A", "ALDH2"}, "empty": set()}
    reactome = {
        "R-HSA-70171": {"HK1", "GPI", "PFKM", "ALDOA", "TPI1", "PKM"},
        "R-HSA-70263": {"ALDOA", "TPI1", "FBP1", "PCK1", "PC", "G6PC1"},
        "R-HSA-71384": {"ADH1A", "ALDH2"},  # too few shared genes
    }
    names = {"R-HSA-70171": "Glycolysis"}
    m = s.best_matches(pathway, reactome, names)
    assert list(m) == ["glycolysis-gluconeogenesis"]
    g = m["glycolysis-gluconeogenesis"]
    assert (g.reactome_id, g.reactome_name, g.shared) == ("R-HSA-70171", "Glycolysis", 5)
    assert g.dice == round(10 / 13, 3)


def test_main_route_drops_side_reactions():
    reactions = {
        "HK": ({"HK1"}, {"glc", "g6p"}),
        "GPI": ({"GPI"}, {"g6p", "f6p"}),
        "PFK": ({"PFKM"}, {"f6p", "fbp"}),
        "ALDO": ({"ALDOA"}, {"fbp", "dhap", "g3p"}),
        "ALDO_SIDE": ({"ALDOA"}, {"s17bp", "dhap", "e4p"}),  # same enzyme, other sugar
        "ADH": ({"ADH1A"}, {"ethanol", "acetaldehyde"}),  # enzyme not in the Reactome pathway
        "NO_GENE": (set(), {"f6p"}),
    }
    genes = {"HK1", "GPI", "PFKM", "ALDOA"}
    mols = {"glc", "g6p", "f6p", "fbp", "dhap", "g3p"}
    assert s.main_route(reactions, genes, mols) == ["ALDO", "GPI", "HK", "PFK"]
    # Without metabolite links, the enzyme alone decides.
    assert s.main_route(reactions, genes, set()) == ["ALDO", "ALDO_SIDE", "GPI", "HK", "PFK"]
    # Metabolite ids that don't line up (acid vs anion ChEBI ids) would drop nearly every step:
    # fall back to the enzymes.
    assert s.main_route(reactions, genes, {"glc"}) == ["ALDO", "ALDO_SIDE", "GPI", "HK", "PFK"]


def test_only_metabolism_pathways_are_candidates(tmp_path):
    rel = tmp_path / "rel.txt"
    rel.write_text(
        "R-HSA-1430728\tR-HSA-70326\nR-HSA-70326\tR-HSA-70171\nR-HSA-162582\tR-HSA-418555\nR-MMU-1\tR-MMU-2\n"
    )
    meta = s.descendants(s.parse_relations(rel), s.METABOLISM)
    assert meta == {"R-HSA-70326", "R-HSA-70171"}


def test_parse_summation_strips_html():
    payload = json.loads((FIX / "R-HSA-70171.json").read_text())
    assert s.parse_summation(payload) == (
        "The reactions of glycolysis (e.g., van Wijk & van Solinge 2005) convert glucose 6-phosphate to pyruvate."
        "\n\nThe process yields ATP and NADH."
    )
    assert s.parse_summation({"summation": []}) is None


def test_run_stores_summary_and_route_and_keeps_curator_edits(conn, monkeypatch, tmp_path):  # noqa: F811
    monkeypatch.setattr(s, "MIN_SHARED_GENES", 1)
    monkeypatch.setattr(s, "MIN_ROUTE_STEPS", 1)
    conn.execute("INSERT INTO source (id, name) VALUES ('reactome', 'Reactome') ON CONFLICT DO NOTHING")
    for g in ("ENSG00000156515", "ENSG00000159399"):
        conn.execute(
            "INSERT INTO xref_pathway (entity_kind, entity_id, source_id, pathway_id, name, url) "
            "VALUES ('gene', %s, 'reactome', 'R-HSA-70171', 'Glycolysis', 'https://x')",
            (g,),
        )
    pid = conn.execute("SELECT pathway_id FROM pathway_reaction WHERE reaction_id = 'MAR04394'").fetchone()[0]
    conn.commit()

    def fake_fetch(stid, cache, refresh):
        return json.loads((FIX / f"{stid}.json").read_text())

    assert s.run(conn, tmp_path, fetch=fake_fetch, metabolism={"R-HSA-70171"}) == (1, 1)
    text, url = conn.execute(
        "SELECT text, url FROM pathway_summary WHERE pathway_id = %s AND source_id = 'reactome'", (pid,)
    ).fetchone()
    assert text.startswith("The reactions of glycolysis") and url == "https://reactome.org/content/detail/R-HSA-70171"
    assert conn.execute("SELECT reaction_id, origin FROM pathway_route_step").fetchall() == [("MAR04394", "reactome")]

    # A curator takes the step off the route; the next sync keeps that.
    conn.execute("UPDATE pathway_route_step SET on_route = false, origin = 'curator'")
    conn.commit()
    s.run(conn, tmp_path, fetch=fake_fetch, metabolism={"R-HSA-70171"})
    assert conn.execute("SELECT on_route, origin FROM pathway_route_step").fetchall() == [(False, "curator")]
    assert conn.execute("SELECT count(*) FROM pathway_summary").fetchone()[0] == 1

    # Reactome is down on the next sync: the stored summary stays.
    def down(stid, cache, refresh):
        raise s.FetchFailed(stid)

    assert s.run(conn, tmp_path, fetch=down, metabolism={"R-HSA-70171"}) == (0, 1)
    assert conn.execute("SELECT count(*) FROM pathway_summary").fetchone()[0] == 1

    # Reactome answers but has no record or no text: skip it and keep the stored summary too.
    for empty in (None, {"summation": []}):
        assert s.run(conn, tmp_path, fetch=lambda *a, e=empty: e, metabolism={"R-HSA-70171"}) == (0, 1)
        assert conn.execute("SELECT text FROM pathway_summary").fetchone()[0].startswith("The reactions of glycolysis")


def test_fetch_gives_up_when_reactome_is_down(monkeypatch, tmp_path):
    def unavailable(req, timeout):
        raise s.urllib.error.HTTPError(req.full_url, 503, "Service Unavailable", {}, None)

    monkeypatch.setattr(s.urllib.request, "urlopen", unavailable)
    monkeypatch.setattr(s.time, "sleep", lambda _: None)
    with pytest.raises(s.FetchFailed):
        s.fetch_summation("R-HSA-70171", tmp_path, attempts=2)


def test_review_drops_wrong_matches_and_swaps_in_better_ones():
    genes = {"fa": {"a", "b", "c"}, "vitE": {"d", "e"}, "glyc": {"f", "g"}, "new": {"h"}}
    reactome = {"R-SPH": {"a", "b"}, "R-BETA": {"a", "c", "x"}, "R-CI": {"d", "e"}, "R-GLY": {"f", "g"}, "R-H": {"h"}}
    names = {"R-SPH": "Sphingolipid catabolism", "R-BETA": "Beta-oxidation"}
    found = {
        "fa": s.Match("fa", "R-SPH", "Sphingolipid catabolism", 2, 0.8),
        "vitE": s.Match("vitE", "R-CI", "Complex I biogenesis", 2, 1.0),
        "glyc": s.Match("glyc", "R-GLY", "Glycolysis", 2, 1.0),
        "new": s.Match("new", "R-H", "H", 1, 1.0),
    }
    out = s.apply_review(found, genes, reactome, names, {"fa": "R-BETA", "vitE": None, "glyc": "R-GLY"})
    assert out["fa"].reactome_id == "R-BETA" and out["fa"].shared == 2 and out["fa"].reactome_name == "Beta-oxidation"
    assert "vitE" not in out
    assert out["glyc"] is found["glyc"]
    assert out["new"] is found["new"]  # unreviewed: kept for the main route, but run() gives it no summary


def test_every_reviewed_pathway_id_looks_like_a_slug():
    from pathways_import.reactome_matches import REVIEWED

    assert all(k == k.lower() and " " not in k for k in REVIEWED)
    assert all(v is None or v.startswith("R-HSA-") for v in REVIEWED.values())
