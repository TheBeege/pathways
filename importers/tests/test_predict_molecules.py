import pytest

from pathways_import import chemistry
from pathways_import import predict_molecules as pm
from pathways_import.predict import Enzyme, HumanProtein

from .test_literature import conn  # noqa: F401  (database fixture)

pytest.importorskip("rdkit", reason="molecule fingerprints need RDKit (importers extra 'chem')")

# A short-chain fatty acid the model is pretending not to have, and its close relatives.
HEPTANOATE = pm.Unexplained("CHEBI:32362", "heptanoate", "CCCCCCC([O-])=O", "none")
CAFFEINE = pm.Unexplained("CHEBI:27732", "caffeine", "Cn1cnc2n(C)c(=O)n(C)c(=O)c12", "none")


def known(mid, name, smiles, *symbols, ec=("1.3.8.7",)):
    return pm.KnownMolecule(
        mid,
        name,
        smiles,
        f"MAR{mid}",
        f"{name} dehydrogenase",
        list(ec),
        [Enzyme(f"ENSG{s}", s, f"P{s}") for s in symbols],
    )


KNOWNS = [
    known("1", "hexanoate", "CCCCCC([O-])=O", "ACADM"),
    known("2", "octanoate", "CCCCCCCC([O-])=O", "ACADM", "ACADS"),
    known("3", "glucose", "OCC1OC(O)C(O)C(O)C1O", "HK1", ec=("2.7.1.1",)),
]


def test_a_molecule_gets_the_enzymes_of_whatever_it_looks_like():
    out = pm.molecule_chemistry([HEPTANOATE], KNOWNS)
    assert {p.value for p in out} == {"ACADM", "ACADS"}
    first = out[0]
    assert first.chebi_id == "CHEBI:32362" and first.molecule_id is None
    assert first.gap_type == "unexplained_molecule" and first.suggests == "enzyme"
    assert first.score <= pm.SCORE_CAP
    assert "heptanoate" in first.why and "% alike" in first.why
    assert "nothing here says this enzyme touches this molecule" in first.why
    assert first.detail["like_molecule"] in {"1", "2"} and first.detail["similarity"] > pm.MIN_SIMILARITY


def test_nothing_is_said_about_a_molecule_with_no_close_relative():
    assert pm.molecule_chemistry([CAFFEINE], KNOWNS) == []


def test_a_molecule_with_no_structure_is_skipped():
    no_structure = pm.Unexplained("CHEBI:1", "mystery", None, "none")
    assert pm.molecule_chemistry([no_structure], KNOWNS) == []


def test_suggestions_are_capped_per_molecule():
    many = KNOWNS + [known(str(i), f"acid {i}", "C" * (i - 3) + "CCCCC([O-])=O", f"GENE{i}") for i in range(4, 10)]
    out = pm.molecule_chemistry([HEPTANOATE], many)
    assert len(out) <= pm.MAX_PER_MOLECULE


def test_the_chemistry_method_is_measured_by_hiding_a_known_molecule():
    metrics = {m.metric: m for m in pm.evaluate_molecule_chemistry(KNOWNS, min_cases=1)}
    assert metrics["coverage"].sample == 3
    assert 0 <= metrics["hit_rate"].value <= 1
    assert metrics["hit_rate"].method == pm.MOLECULE_CHEMISTRY
    # Hexanoate's answer (ACADM) has to come from octanoate, not from itself.
    assert metrics["hit_rate"].value > 0


def test_a_tiny_set_is_not_measured():
    assert pm.evaluate_molecule_chemistry(KNOWNS[:1]) == []


PROTEINS = [
    HumanProtein("P00001", "ACOX3", "Acyl-CoA oxidase 3", ["1.3.3.6"]),
    HumanProtein("P00002", "ACOX1", "Acyl-CoA oxidase 1", ["1.3.3.6"]),
    HumanProtein("P00003", "AOX1", "Aldehyde oxidase", ["1.2.3.1"]),
]
FOREIGN = pm.Unexplained(
    "CHEBI:900", "weird acyl-CoA", None, "other_enzyme", rhea_ids=["RHEA:10000"], rhea_ecs=["1.3.3.6"]
)


def test_an_ec_known_in_another_species_points_at_human_proteins_with_that_ec():
    out = pm.foreign_enzyme([FOREIGN], PROTEINS, {"P00001": 0, "P00002": 4})
    assert {p.value for p in out} == {"ACOX1", "ACOX3"}
    why = next(p.why for p in out if p.value == "ACOX3")
    assert "no human enzyme is annotated" in why and "the model gives it no reaction at all" in why
    assert "may instead come from food, drugs or gut bacteria" in why
    assert all(p.chebi_id == "CHEBI:900" and p.suggests == "enzyme" for p in out)
    assert all(p.score < 0.5 for p in out)  # never a confident claim


def test_molecules_whose_chemistry_humans_already_run_are_left_alone():
    settled = pm.Unexplained("CHEBI:901", "x", None, "human_enzyme", rhea_ids=["RHEA:1"], rhea_ecs=["1.3.3.6"])
    assert pm.foreign_enzyme([settled], PROTEINS) == []
    no_ec = pm.Unexplained("CHEBI:902", "y", None, "other_enzyme", rhea_ids=["RHEA:1"])
    assert pm.foreign_enzyme([no_ec], PROTEINS) == []


def test_a_crowded_ec_class_says_nothing():
    crowd = [HumanProtein(f"P{i}", f"GENE{i}", "x", ["1.3.3.6"]) for i in range(20)]
    assert pm.foreign_enzyme([FOREIGN], crowd) == []


def test_the_foreign_method_is_measured_against_reactions_whose_enzyme_is_known():
    cases = [pm.EcCase("RHEA:10000", ["1.3.3.6"], {"ACOX1"}) for _ in range(10)]
    metrics = {m.metric: m for m in pm.evaluate_foreign_enzyme(cases, PROTEINS, min_cases=1)}
    assert metrics["coverage"].value == 1.0
    assert metrics["hit_rate"].value == 1.0  # ACOX3 carries the same EC as the hidden ACOX1


def test_molecule_fingerprints_compare_structures():
    a = chemistry.molecule_fingerprint("CCCCCC([O-])=O")
    b = chemistry.molecule_fingerprint("CCCCCCC([O-])=O")
    assert chemistry.similarity(a, b) > 0.5
    assert chemistry.molecule_fingerprint(None) == frozenset()
    assert chemistry.molecule_fingerprint("not a structure") == frozenset()


def test_database_reads_and_stale_cleanup(conn):  # noqa: F811
    knowns = pm.known_molecules(conn)
    assert all(k.smiles and k.enzymes for k in knowns)
    assert pm.unexplained(conn) == []  # nothing listed yet in the fixture database

    with conn.cursor() as cur:
        cur.execute(
            """INSERT INTO human_molecule (chebi_id, name, smiles, evidence, rhea_status, rhea_ecs)
               VALUES ('CHEBI:32362', 'heptanoate', 'CCCCCCC([O-])=O', 'detected', 'none', '{}')"""
        )
    conn.commit()
    assert [q.chebi_id for q in pm.unexplained(conn)] == ["CHEBI:32362"]

    from pathways_import.predict import load_predictions

    # Gene ids have to exist; use the ones the fixture database carries.
    gene = conn.execute("SELECT id, symbol, uniprot_id FROM gene ORDER BY id LIMIT 1").fetchone()
    knowns = [known("1", "hexanoate", "CCCCCC([O-])=O", "X")]
    knowns[0].enzymes = [Enzyme(gene[0], gene[1], gene[2])]
    load_predictions(conn, pm.MOLECULE_CHEMISTRY, pm.molecule_chemistry(pm.unexplained(conn), knowns), None)
    kept = conn.execute("SELECT count(*) FROM prediction WHERE chebi_id IS NOT NULL").fetchone()[0]
    assert kept > 0
    assert pm.drop_stale(conn) == 0

    conn.execute("DELETE FROM human_molecule")
    conn.commit()
    assert pm.drop_stale(conn) == kept
