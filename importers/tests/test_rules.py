"""RetroRules candidates: parsing the rule file, firing templates, and the predictions they make.

Downloading RetroRules needs the network and the enumeration takes hours, so the rule set here is
four lines in RetroRules' own CSV shape and the chemistry is alcohols and aldehydes. RDKit does
the real work either way.
"""

import pytest

from pathways_import import predict, rules

from .test_literature import conn  # noqa: F401  (database fixture)

# The columns and their spelling are RetroRules' own (retrorules_rr02_rp2_flat_all.csv).
RULE_CSV = [
    '"Rule ID","Rule","EC number","Reaction order","Diameter","Score","Legacy ID",'
    '"Reaction direction","Rule relative direction","Rule usage","Score normalized"',
    '"RR-02-oxidise","[#6:1]-[#8;H1:2]>>[#6:1]=[#8:2]","1.1.1.1","1","16","0.9","MNXR01","1","1","forward","0.9"',
    '"RR-02-reduce","[#6:1]=[#8:2]>>[#6:1]-[#8;H1:2]","1.1.1.1","1","16","0.8","MNXR01","1","-1","retro","0.8"',
    '"RR-02-anything","[#6:1]>>[#6:1]","9.9.9.9","1","2","0.1","MNXR99","1","1","forward","0.1"',
]
SMILES = {"ethanol": "CCO", "acetaldehyde": "CC=O", "propanol": "CCCO", "propanal": "CCC=O"}


def rule_set() -> list[rules.Rule]:
    return rules.parse_rules(RULE_CSV)


def test_the_rule_file_is_read_by_header_and_filtered_by_diameter():
    parsed = rule_set()
    assert [r.id for r in parsed] == ["RR-02-oxidise", "RR-02-reduce"]  # diameter 2 is too generic
    assert parsed[0].ec == "1.1.1.1" and parsed[0].usage == "forward"
    assert parsed[0].diameter == 16 and parsed[0].score == pytest.approx(0.9)
    assert parsed[0].reaction_id == "MNXR01"
    assert rules.parse_rules(RULE_CSV, diameters=(2,))[0].id == "RR-02-anything"
    assert rules.parse_rules(RULE_CSV, limit=1) == rules.parse_rules(RULE_CSV)[:1]
    assert rules.parse_rules([]) == []


def test_an_unknown_header_is_refused_loudly():
    with pytest.raises(ValueError, match="no column like"):
        rules.parse_rules(["a,b,c", "1,2,3"])


def test_a_template_proposes_the_product_the_compartment_already_has():
    found, tally = rules.apply_rules(
        rule_set(), [("ethanol", "c", "producer")], SMILES, {"c": set(SMILES)}
    )
    assert tally["candidates"] == 1
    candidate = found[0]
    assert candidate.partners == ["acetaldehyde"] and candidate.direction == "consumes"
    assert candidate.rule_id == "RR-02-oxidise" and candidate.exact


def test_a_metabolite_that_needs_a_producer_gets_the_retro_template():
    found, _ = rules.apply_rules(
        rule_set(), [("acetaldehyde", "c", "consumer")], SMILES, {"c": set(SMILES)}
    )
    assert [c.partners for c in found] == [["ethanol"]]
    assert found[0].direction == "produces" and found[0].rule_id == "RR-02-reduce"


def test_a_template_written_with_explicit_hydrogens_still_fires():
    """The rr02 RP2 set names hydrogens as atoms; without AddHs such a template matches nothing.

    This is why the first real enumeration run produced zero candidates from 131,889 templates.
    """
    hydrogen_rule = [
        RULE_CSV[0],
        '"RR-02-explicit-h","[#1:4]-[#6:1]-[#8:2]-[#1:3]>>[#6:1]=[#8:2].[#1:3].[#1:4]",'
        '"1.1.1.1","1","16","0.9","MNXR02","1","1","forward","0.9"',
    ]
    assert rules.wants_explicit_hydrogens("[#1:4]-[#6:1]-[#8:2]-[#1:3]>>[#6:1]=[#8:2]")
    assert not rules.wants_explicit_hydrogens("[#6:1]-[#8;H1:2]>>[#6:1]=[#8:2]")
    found, tally = rules.apply_rules(
        rules.parse_rules(hydrogen_rule), [("ethanol", "c", "producer")], SMILES, {"c": set(SMILES)}
    )
    assert tally["rule_wants_explicit_hydrogens"] == 1
    assert tally["template_fired"] >= 1
    assert [c.partners for c in found] == [["acetaldehyde"]]


def test_a_product_the_compartment_hasnt_got_is_not_a_candidate():
    found, tally = rules.apply_rules(
        rule_set(), [("ethanol", "c", "producer")], SMILES, {"c": {"ethanol", "propanol"}}
    )
    assert found == []
    assert tally["partner_not_in_this_compartment"] == 1


def test_a_metabolite_without_a_structure_is_counted_and_skipped():
    found, tally = rules.apply_rules(rule_set(), [("mystery", "c", "producer")], SMILES, {"c": set(SMILES)})
    assert found == [] and tally["no_structure"] == 1


def test_the_best_candidates_per_gap_prefer_specific_templates_and_exact_matches():
    rough = rules.Candidate("m", "c", "consumes", ["p1"], "r-rough", "1.1", 12, 0.9, "MNXR1", exact=False)
    sharp = rules.Candidate("m", "c", "consumes", ["p2"], "r-sharp", "1.1", 16, 0.5, "MNXR2", exact=True)
    duplicate = rules.Candidate("m", "c", "consumes", ["p2"], "r-other", "1.1", 16, 0.4, "MNXR3", exact=True)
    kept = rules.best_per_gap([rough, sharp, duplicate], per_gap=2)
    assert [c.rule_id for c in kept] == ["r-sharp", "r-rough"]  # the duplicate pairing is dropped


def test_candidates_round_trip_through_the_file(tmp_path):
    candidate = rules.Candidate("m", "c", "produces", ["p1", "p2"], "r1", "2.3.1.-", 14, 0.75, "MNXR9", exact=False)
    rules.write_candidates([candidate], tmp_path)
    (read_back,) = rules.read_candidates(tmp_path)
    assert read_back == candidate
    assert rules.read_candidates(tmp_path / "nothing-here") == []


def test_the_benchmark_file_round_trips(tmp_path):
    rules.write_benchmark([rules.Score("hit_rate", 0.4, 25, "detail")], tmp_path)
    (score,) = rules.read_benchmark(tmp_path)
    assert score.metric == "hit_rate" and score.value == pytest.approx(0.4) and score.sample == 25
    assert rules.read_benchmark(tmp_path / "nothing-here") == []


def test_the_held_out_test_asks_the_templates_to_rebuild_a_hidden_reaction():
    scores = {
        s.metric: s
        for s in rules.evaluate(
            rule_set(),
            [("r1", ["ethanol"], ["acetaldehyde"]), ("r2", ["propanol"], ["propanal"])],
            SMILES,
            sample=5,
        )
    }
    assert scores["coverage"].value == 1.0
    assert scores["hit_rate"].value == 1.0
    assert scores["top_hit_rate"].value == 1.0
    assert scores["precision"].value == 1.0
    assert rules.evaluate(rule_set(), [], SMILES) == []


def test_predictions_are_written_for_open_gaps_only(conn):  # noqa: F811
    gap = conn.execute(
        "SELECT molecule_id, compartment_id FROM gap WHERE gap_type = 'dead_end_metabolite' LIMIT 1"
    ).fetchone()
    if gap is None:
        pytest.skip("the fixture model has no dead-end metabolite")
    molecule, compartment = gap
    partner = conn.execute(
        "SELECT molecule_id FROM reaction_participant WHERE molecule_id <> %s LIMIT 1", (molecule,)
    ).fetchone()[0]
    def candidate(mol: str) -> rules.Candidate:
        return rules.Candidate(
            mol, compartment, "consumes", [partner], "RR-02-oxidise", "1.1.1.1", 16, 0.9, "MNXR01", True
        )

    found = [candidate(molecule), candidate("not-a-gap")]
    predictions = predict.rule_predictions(conn, found)
    assert len(predictions) == 1
    row = predictions[0]
    assert row.method == predict.RULE_STEP and row.suggests == "reaction"
    assert row.molecule_id == molecule and row.compartment_id == compartment
    assert row.detail["rule_id"] == "RR-02-oxidise" and row.detail["from"] == molecule
    assert "RetroRules template RR-02-oxidise" in row.why
    assert "nothing about whether a human enzyme does it here" in row.why
    assert 0 < row.score <= 0.5


def test_a_skeleton_match_is_said_out_loud(conn):  # noqa: F811
    molecule, compartment = conn.execute(
        "SELECT molecule_id, compartment_id FROM gap WHERE gap_type = 'dead_end_metabolite' LIMIT 1"
    ).fetchone() or (None, None)
    if molecule is None:
        pytest.skip("the fixture model has no dead-end metabolite")
    partner = conn.execute(
        "SELECT molecule_id FROM reaction_participant WHERE molecule_id <> %s LIMIT 1", (molecule,)
    ).fetchone()[0]
    rough = rules.Candidate(molecule, compartment, "produces", [partner], "r1", "", 12, 0.5, "MNXR01", exact=False)
    (row,) = predict.rule_predictions(conn, [rough])
    assert "molecular skeleton rather than the exact structure" in row.why
    assert row.score < 0.45
