"""Thermodynamics: reading the files, judging a step, and the direction test.

Computing the energies needs eQuilibrator's 1.5 GB cache and runs only in the "Thermodynamics
refresh" workflow, so everything here works from files instead — the same files that workflow
writes.
"""

import json

import pytest

from pathways_import import predict, thermo
from pathways_import.thermo import CompoundEnergy, ReactionEnergy

from .test_literature import conn  # noqa: F401  (database fixture)


def energies() -> dict[str, CompoundEnergy]:
    return {
        "MAM00001": CompoundEnergy("MAM00001", -500.0, 2.0, "metanetx.chemical:MNXM1"),
        "MAM00002": CompoundEnergy("MAM00002", -540.0, 3.0, "chebi:CHEBI:15422"),  # downhill from 1
        "MAM00003": CompoundEnergy("MAM00003", -400.0, 2.0, "metanetx.chemical:MNXM3"),  # uphill from 1
        "MAM00004": CompoundEnergy("MAM00004", -498.0, 90.0, "metanetx.chemical:MNXM4"),  # hopeless error
    }


def test_identifiers_prefer_metanetx_and_never_name_kegg():
    assert thermo.accessions("MNXM12", "CHEBI:17234") == [
        "metanetx.chemical:MNXM12",
        "chebi:CHEBI:17234",
    ]
    assert thermo.accessions(None, "17234") == ["chebi:CHEBI:17234"]
    assert thermo.accessions(None, None) == []


def test_files_round_trip(tmp_path):
    compounds = list(energies().values())
    reactions = [ReactionEnergy("MAR00001", -12.5, 4.0, -18.0, 4, 4)]
    thermo.write_compounds(compounds, tmp_path)
    thermo.write_reactions(reactions, tmp_path)
    (tmp_path / thermo.META_FILE).write_text(json.dumps({"computed_at": "2026-12-17T00:00:00+00:00"}))
    read_back = thermo.read_compounds(tmp_path)
    assert read_back["MAM00002"].dgf_prime == pytest.approx(-540.0)
    assert read_back["MAM00002"].accession == "chebi:CHEBI:15422"
    assert thermo.read_reactions(tmp_path)["MAR00001"].dg_physiological == pytest.approx(-18.0)
    assert thermo.read_meta(tmp_path)["computed_at"].startswith("2026-12-17")


def test_missing_files_are_not_an_error(tmp_path):
    assert thermo.read_compounds(tmp_path) == {} and thermo.read_reactions(tmp_path) == {}
    assert thermo.read_meta(tmp_path) == {}


def test_a_step_is_the_difference_between_formation_energies():
    energy = thermo.step_energy(["MAM00001"], ["MAM00002"], energies())
    assert energy is not None
    value, uncertainty = energy
    assert value == pytest.approx(-40.0)
    assert uncertainty == pytest.approx((2.0**2 + 3.0**2) ** 0.5)
    assert thermo.verdict(value, uncertainty) == "downhill"


def test_a_step_with_an_unknown_metabolite_gets_no_number():
    assert thermo.step_energy(["MAM00001"], ["nothing-known"], energies()) is None
    assert thermo.step_energy([], [], energies()) is None


def test_the_verdict_refuses_to_judge_an_uncertain_estimate():
    assert thermo.verdict(100.0, 90.0) == "unknown"
    assert thermo.verdict(100.0, 2.0) == "uphill"
    assert thermo.verdict(0.0, 2.0) == "near equilibrium"
    assert "says nothing here" in thermo.sentence(100.0, 90.0)
    assert "uphill" in thermo.sentence(100.0, 2.0)


def prediction(from_id: str, to_id: str, score: float = 0.5) -> predict.Prediction:
    return predict.Prediction(
        method=predict.MISSING_STEP,
        gap_type="dead_end_metabolite",
        suggests="reaction",
        value=to_id,
        label=f"A reaction {from_id} → {to_id}",
        why="Borrowed chemistry.",
        score=score,
        molecule_id=from_id,
        compartment_id="c",
        detail={"from": from_id, "to": to_id},
    )


def test_screening_marks_an_uphill_step_and_rewards_a_downhill_one():
    downhill, uphill = prediction("MAM00001", "MAM00002"), prediction("MAM00001", "MAM00003")
    screened = predict.add_thermodynamics([downhill, uphill], energies())
    assert [p.detail["thermodynamics"] for p in screened] == ["downhill", "uphill"]
    assert screened[0].score == 0.55 and screened[1].score == 0.4
    assert "downhill as written" in screened[0].why
    assert screened[1].detail["dg_prime"] == pytest.approx(100.0)


def test_screening_can_throw_the_uphill_steps_out_instead():
    kept = predict.add_thermodynamics(
        [prediction("MAM00001", "MAM00002"), prediction("MAM00001", "MAM00003")],
        energies(),
        drop_uphill=True,
    )
    assert [p.detail["to"] for p in kept] == ["MAM00002"]


def test_screening_leaves_alone_what_it_cannot_judge():
    unknown = prediction("MAM00001", "MAM00004")  # the estimate's error is larger than the step
    enzyme_hint = predict.Prediction(
        method=predict.REACTION_SIMILARITY,
        gap_type="orphan_reaction",
        suggests="enzyme",
        value="HK1",
        label="HK1",
        why="Similar chemistry.",
        score=0.6,
        reaction_id="MAR00001",
    )
    screened = predict.add_thermodynamics([unknown, enzyme_hint], energies())
    assert screened[0].score == 0.5 or screened[1].score == 0.5  # scores untouched
    assert all(p.score in (0.5, 0.6) for p in screened)
    assert "thermodynamics" not in enzyme_hint.detail
    assert predict.add_thermodynamics([prediction("MAM00001", "MAM00002")], {})[0].score == 0.5


def test_the_direction_test_scores_against_human_gem_s_own_directions():
    reactions = {
        "ok1": ReactionEnergy("ok1", -20.0, 3.0, -25.0, 3, 3),
        "ok2": ReactionEnergy("ok2", -5.0, 3.0, -1.0, 3, 3),
        "wrong": ReactionEnergy("wrong", 60.0, 3.0, 55.0, 3, 3),
        "reversible": ReactionEnergy("reversible", 2.0, 3.0, 1.0, 3, 3),
        "too_uncertain": ReactionEnergy("too_uncertain", 80.0, 99.0, 80.0, 3, 3),
    }
    reversible = {"ok1": False, "ok2": False, "wrong": False, "reversible": True, "too_uncertain": False}
    scores = {s.metric: s for s in thermo.direction_scores(reactions, reversible, min_cases=1)}
    assert scores["direction_agreement"].value == pytest.approx(2 / 3)
    assert scores["direction_agreement"].sample == 3  # the uncertain one is not judged
    assert scores["direction_conflict"].value == pytest.approx(1 / 3)
    assert scores["reversible_near_equilibrium"].value == 1.0


def test_the_direction_test_says_nothing_without_enough_one_way_reactions():
    assert thermo.direction_scores({}, {}) == []


def test_load_stores_only_entities_the_model_still_has(conn):  # noqa: F811
    molecules = {mol for (mol,) in conn.execute("SELECT id FROM molecule LIMIT 2").fetchall()}
    reaction = conn.execute("SELECT id FROM reaction LIMIT 1").fetchone()[0]
    compounds = {
        mol: CompoundEnergy(mol, -500.0 - i, 2.0, "metanetx.chemical:MNXM1")
        for i, mol in enumerate(sorted(molecules))
    }
    compounds["MAM-gone"] = CompoundEnergy("MAM-gone", -1.0, 1.0, "chebi:CHEBI:1")
    reactions = {
        reaction: ReactionEnergy(reaction, -12.0, 3.0, -16.0, 4, 4),
        "MAR-gone": ReactionEnergy("MAR-gone", 1.0, 1.0, 1.0, 1, 1),
    }
    stored = thermo.load(conn, compounds, reactions, "2026-12-17T00:00:00+00:00")
    assert stored == 1
    assert conn.execute("SELECT count(*) FROM molecule_energy").fetchone()[0] == len(molecules)
    row = conn.execute(
        "SELECT dg_physiological, mapped, source_version FROM reaction_energy WHERE reaction_id = %s",
        (reaction,),
    ).fetchone()
    assert float(row[0]) == pytest.approx(-16.0) and row[1] == 4 and row[2].startswith("2026-12-17")
    # Loading again replaces rather than duplicates.
    thermo.load(conn, compounds, reactions, "2026-12-18T00:00:00+00:00")
    assert conn.execute("SELECT count(*) FROM reaction_energy").fetchone()[0] == 1
