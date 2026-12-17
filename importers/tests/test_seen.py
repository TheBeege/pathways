from pathlib import Path

import pytest

from pathways_import import seen
from pathways_import.enrich import Activity, Protein, ShrinkError

from .test_literature import conn  # noqa: F401  (database fixture)

FIXTURES = Path(__file__).parent / "fixtures" / "seen"


def chebi() -> seen.Chebi:
    return seen.parse_chebi({t: FIXTURES / f"{t}.tsv" for t in seen.CHEBI_TABLES})


def proteins() -> list[Protein]:
    return [
        Protein(
            "P00001",
            "LDHX",
            "Lactate thing",
            None,
            activities=[
                Activity(rhea="RHEA:10000", ec="1.1.1.1", pmids=["1"], experimental=True),
            ],
        ),
        Protein(
            "P00002",
            "MULTI",
            "Busy enzyme",
            None,
            activities=[
                Activity(rhea="RHEA:10008", ec=None, pmids=[], experimental=False),
                Activity(rhea="RHEA:10012", ec="2.7.11.1", pmids=[], experimental=False),
                Activity(rhea="RHEA:10020", ec=None, pmids=[], experimental=False),
            ],
        ),
    ]


def model() -> seen.ModelFacts:
    return seen.ModelFacts(
        molecules={"MAM1": ("L-lactate", ["CHEBI:16651"]), "MAM2": ("foo acid", [])},
        rhea_masters=set(),
        reaction_chebis=[["CHEBI:16651", "CHEBI:15378"]],
    )


def result() -> seen.Result:
    return seen.build(chebi(), seen.parse_rhea(FIXTURES / "rhea.tsv"), seen.human_enzymes(proteins()), model())


def by_id(res: seen.Result) -> dict[str, seen.HumanMolecule]:
    return {m.chebi_id: m for m in res.molecules}


def test_parse_reads_relations_origins_and_charge_forms():
    c = chebi()
    assert c.root("CHEBI:422") == c.root("CHEBI:16651")
    assert "CHEBI:77746" in c.roles["CHEBI:422"]
    assert c.parents["CHEBI:91004"] == {"CHEBI:91010"}
    caffeine = c.origins["CHEBI:27732"]
    assert {o.accession for o in caffeine} == {"MTBLS90", "MTBLS91"} and all(o.detected for o in caffeine)
    assert not c.origins["CHEBI:91002"][0].detected
    assert "CHEBI:91020" not in c.origins  # mouse only


def test_human_set_needs_a_human_origin_or_role_and_a_formula():
    s = seen.human_set(chebi())
    assert {"CHEBI:422", "CHEBI:27732", "CHEBI:91001", "CHEBI:91002", "CHEBI:91003", "CHEBI:91004"} <= s
    assert "CHEBI:91020" not in s  # mouse metabolite
    assert "CHEBI:91011" not in s and "CHEBI:77746" not in s  # classes and roles


def test_molecules_are_matched_to_the_model_by_id_charge_form_or_name():
    m = by_id(result())
    assert (m["CHEBI:422"].molecule_id, m["CHEBI:422"].matched_by) == ("MAM1", "charge_form")
    assert (m["CHEBI:91001"].molecule_id, m["CHEBI:91001"].matched_by) == ("MAM2", "name")
    assert m["CHEBI:91002"].molecule_id is None


def test_unplaced_molecules_are_sorted_by_how_close_rhea_gets():
    m = by_id(result())
    assert m["CHEBI:91002"].rhea_status == "human_enzyme"
    assert m["CHEBI:91002"].rhea_ids == ["RHEA:10000"] and m["CHEBI:91002"].genes == ["LDHX"]
    assert m["CHEBI:91004"].rhea_status == "class_reaction"  # only "fatty acid class" is in Rhea
    assert m["CHEBI:91003"].rhea_status == "other_enzyme"
    assert m["CHEBI:27732"].rhea_status == "none"


def test_structures_give_each_molecule_its_smiles_and_ecs_come_from_rhea():
    m = by_id(result())
    assert m["CHEBI:91002"].smiles == "CCCCCCC(O)=O"
    assert m["CHEBI:91002"].rhea_ecs == ["1.1.1.1"]
    assert m["CHEBI:27732"].rhea_ecs == []  # no Rhea reaction at all


def test_detected_evidence_counts_studies_and_flags_exogenous_compounds():
    m = by_id(result())
    caffeine = m["CHEBI:27732"]
    assert caffeine.evidence == "detected" and caffeine.study_count == 2
    assert caffeine.components == ["blood serum", "urine"]
    assert caffeine.exogenous
    assert m["CHEBI:91002"].evidence == "reported" and m["CHEBI:91002"].study_count == 0
    assert not m["CHEBI:422"].exogenous


def test_families_group_five_or_more_siblings():
    m = by_id(result())
    assert {m[f"CHEBI:{n}"].family_name for n in range(91012, 91017)} == {"glycine conjugate"}
    assert m["CHEBI:91002"].family_id is None


def test_missing_reactions_skip_modelled_chemistry_and_sort_out_macromolecules():
    res = result()
    missing = {r.rhea_id: r for r in res.reactions}
    assert "RHEA:10020" not in missing  # same participants as a model reaction
    assert res.stats["rhea_same_chemistry_in_model"] == 1
    bar = missing["RHEA:10000"]
    assert bar.kind == "small_molecule" and bar.experimental
    assert (bar.participants, bar.in_model) == (4, 3)
    assert bar.new_molecules == [{"chebi_id": "CHEBI:91002", "name": "bar acid"}]
    assert missing["RHEA:10012"].kind == "macromolecule"


def test_reaction_kinds():
    def kind(eq):
        return seen.RheaReaction("RHEA:1", eq, [], [], 0).kind

    assert kind("glucose(out) = glucose(in)") == "transport"
    assert kind("[histone H3]-L-lysine + S-adenosyl-L-methionine = ...") == "macromolecule"
    assert kind("glycogen(n) + phosphate = glycogen(n-1) + glucose 1-phosphate") == "macromolecule"
    assert kind("butanoate + NAD(+) = (2E)-2-butenoate + NADH + H(+)") == "small_molecule"


def test_load_writes_both_tables_and_refuses_to_shrink(conn):  # noqa: F811
    res = result()
    # Point the matches at molecules the database fixture really has.
    mol = conn.execute("SELECT id FROM molecule ORDER BY id LIMIT 1").fetchone()[0]
    for m in res.molecules:
        m.molecule_id = mol if m.molecule_id else None
    seen.load(conn, res, {"chebi": "258", "rhea": None})
    assert conn.execute("SELECT count(*) FROM human_molecule").fetchone()[0] == len(res.molecules)
    assert conn.execute("SELECT count(*) FROM missing_reaction").fetchone()[0] == len(res.reactions)
    assert conn.execute("SELECT license FROM source WHERE id = 'chebi'").fetchone()[0] == "CC BY 4.0"

    big = seen.Result(res.molecules * 0 + [res.molecules[0]], [], {})
    conn.execute("DELETE FROM human_molecule")
    rows = [(f"CHEBI:{i}", "x", "reported", "none") for i in range(100)]
    with conn.cursor() as cur:
        cur.executemany(
            "INSERT INTO human_molecule (chebi_id, name, evidence, rhea_status) VALUES (%s, %s, %s, %s)", rows
        )
    with pytest.raises(ShrinkError):
        seen.load(conn, big, {})


def test_model_facts_reads_the_model(conn):  # noqa: F811
    facts = seen.model_facts(conn)
    assert facts.molecules
    assert all(c.startswith("CHEBI:") for _, chebis in facts.molecules.values() for c in chebis)
