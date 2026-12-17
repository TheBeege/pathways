"""Flux-consistency gap filling, on models small enough to check by hand."""

import pytest

from pathways_import import flux
from pathways_import.flux import Candidate, FluxTest, Network, Stranded

NAMES = {"A": "malate", "B": "citrate", "C": "pyruvate", "D": "carnitine", "E": "acetate"}
COMPARTMENTS = {"c": "Cytosol", "m": "Mitochondria", "e": "Extracellular", "x": "Peroxisome"}


def working_model() -> Network:
    """A → B → C in the cytosol, fed and drained, plus D stranded: made here, used only in m."""
    n = Network()
    n.add("feed", {("A", "c"): 1.0}, False)
    n.add("r1", {("A", "c"): -1.0, ("B", "c"): 1.0}, False)
    n.add("r2", {("B", "c"): -1.0, ("C", "c"): 1.0}, False)
    n.add("drain", {("C", "c"): -1.0}, False)
    n.add("r3", {("B", "c"): -1.0, ("D", "c"): 1.0}, False)
    n.add("r4", {("D", "m"): -1.0, ("E", "m"): 1.0}, False)
    n.add("drainE", {("E", "m"): -1.0}, False)
    n.names = {rid: rid.upper() for rid in n.stoichiometry}
    n.kinds = {"feed": "exchange", "drain": "exchange", "drainE": "exchange"}
    return n


def test_structural_pruning_finds_the_reactions_that_cannot_carry_flux():
    blocked = flux.structurally_blocked(working_model())
    # D can only be made in c and only used in m, so both sides of it are stuck, and so is
    # everything downstream of the mitochondrial half.
    assert blocked == {"r3", "r4", "drainE"}
    assert "r1" not in blocked


def test_structural_pruning_counts_a_reversible_reaction_as_both_a_maker_and_a_user():
    n = Network()
    n.add("feed", {("A", "c"): 1.0}, False)
    n.add("swap", {("A", "c"): -1.0, ("B", "c"): 1.0}, True)
    n.add("drain", {("B", "c"): -1.0}, False)
    assert flux.structurally_blocked(n) == set()


@pytest.mark.parametrize("reversible", [True, False])
def test_the_solver_agrees_with_the_pruning_and_prices_a_candidate(reversible):
    n = working_model()
    tester = FluxTest(n)
    assert tester.carries_flux("r1") > 0
    assert tester.carries_flux("r3") == pytest.approx(0.0)
    # A transporter for D between c and m joins the two halves, so flux can run again.
    assert tester.flux_through({("D", "c"): -1.0, ("D", "m"): 1.0}, reversible) > 0
    # Moving E out of the mitochondria changes nothing: it has nowhere to go in the cytosol.
    assert tester.flux_through({("E", "m"): -1.0, ("E", "c"): 1.0}, reversible) == pytest.approx(0.0)
    # A candidate built from a metabolite the model doesn't have is not a candidate.
    assert tester.flux_through({("Z", "c"): -1.0, ("Z", "m"): 1.0}) == pytest.approx(0.0)


def test_testing_a_candidate_leaves_the_model_as_it_was():
    tester = FluxTest(working_model())
    before = tester.carries_flux("r1")
    tester.flux_through({("D", "c"): -1.0, ("D", "m"): 1.0})
    assert tester.carries_flux("r3") == pytest.approx(0.0)
    assert tester.carries_flux("r1") == pytest.approx(before)


def test_candidates_are_transport_to_every_compartment_the_molecule_is_in():
    n = working_model()
    per_molecule, per_membrane = flux.transport_precedent(n)
    found = flux.candidates_for(
        Stranded("D", "c"), n, NAMES, COMPARTMENTS, per_molecule, per_membrane, flux.reactions_by_molecule(n)
    )
    assert [c.kind for c in found] == [flux.TRANSPORT]  # E exists only in m, so r4 can't be copied
    assert found[0].value == "transport:m"
    assert found[0].stoichiometry == {("D", "c"): -1.0, ("D", "m"): 1.0}
    assert "carnitine" in found[0].label and "Mitochondria" in found[0].label


def test_precedent_raises_the_score_and_is_counted_from_the_model():
    n = working_model()
    n.add("knownTransport", {("B", "c"): -1.0, ("B", "m"): 1.0}, True)
    n.kinds["knownTransport"] = flux.TRANSPORT
    per_molecule, per_membrane = flux.transport_precedent(n)
    assert per_molecule["B"] == 1 and per_membrane[frozenset(("c", "m"))] == 1
    index = flux.reactions_by_molecule(n)
    plain = flux.candidates_for(Stranded("D", "c"), n, NAMES, COMPARTMENTS, per_molecule, per_membrane, index)
    assert plain[0].score == flux.BASE_SCORES[flux.TRANSPORT]
    known = flux.candidates_for(Stranded("B", "c"), n, NAMES, COMPARTMENTS, per_molecule, per_membrane, index)
    assert known[0].score > plain[0].score


def test_an_extracellular_metabolite_can_be_offered_an_exchange():
    n = working_model()
    n.add("secrete", {("C", "c"): -1.0, ("C", "e"): 1.0}, False)
    per_molecule, per_membrane = flux.transport_precedent(n)
    found = flux.candidates_for(
        Stranded("C", "e"), n, NAMES, COMPARTMENTS, per_molecule, per_membrane, flux.reactions_by_molecule(n)
    )
    assert flux.EXCHANGE in [c.kind for c in found]


def test_a_reaction_from_another_compartment_can_be_copied_where_every_metabolite_is_present():
    n = Network()
    n.add("feed", {("A", "c"): 1.0}, False)
    n.add("toB", {("A", "c"): -1.0, ("B", "c"): 1.0}, False)
    n.add("useB", {("B", "c"): -1.0}, False)
    n.add("mFeed", {("A", "m"): 1.0}, False)
    n.add("mToB", {("A", "m"): -1.0, ("B", "m"): 1.0}, False)  # B stranded in m
    n.names = {rid: rid for rid in n.stoichiometry}
    per_molecule, per_membrane = flux.transport_precedent(n)
    found = flux.candidates_for(
        Stranded("B", "m"), n, NAMES, COMPARTMENTS, per_molecule, per_membrane, flux.reactions_by_molecule(n)
    )
    copies = {c.detail["copy_of"]: c for c in found if c.kind == flux.REACTION_COPY}
    assert copies["useB"].stoichiometry == {("B", "m"): -1.0}
    # mToB already does toB's chemistry in m, so the model is not offered a duplicate of it.
    assert "toB" not in copies


def test_proposals_only_keep_candidates_the_solver_accepts_and_say_why():
    n = working_model()
    # Acetate also exists in the cytosol, so a transporter for it is a candidate on paper. It
    # cannot carry flux, because nothing can make acetate in the mitochondria while carnitine is
    # stranded, so the solver throws it out.
    n.add("spareE", {("E", "c"): -1.0, ("A", "c"): 1.0}, False)
    found, tally = flux.propose(
        [Stranded("D", "c"), Stranded("E", "m")],
        n,
        FluxTest(n),
        NAMES,
        COMPARTMENTS,
        blocked=flux.structurally_blocked(n),
    )
    # Carnitine can be freed two ways: move it to the mitochondria, or do the mitochondrial
    # reaction here. Both balance, so both are offered, the better-scoring one first.
    assert [p.candidate.value for p in found] == ["transport:m", "copy:r4"]
    assert tally["answered"] == 1 and tally["rejected_by_lp"] >= 1
    why = found[0].why
    assert "carnitine is stranded in the cytosol" in why
    assert "R3" in why  # the reaction that cannot carry flux
    assert "arithmetic, not evidence" in why
    assert found[0].blocked == ["r3"]


def test_a_metabolite_the_full_model_can_balance_is_left_alone():
    n = working_model()
    n.add("useD", {("D", "c"): -1.0}, False)  # the gap view may still call D a dead end
    found, tally = flux.propose(
        [Stranded("D", "c")], n, FluxTest(n), NAMES, COMPARTMENTS, blocked=flux.structurally_blocked(n)
    )
    assert found == [] and tally["not_blocked"] == 1


def test_the_benchmark_puts_back_a_transporter_it_was_not_shown():
    n = working_model()
    n.add("moveD", {("D", "c"): -1.0, ("D", "m"): 1.0}, True)
    n.kinds["moveD"] = flux.TRANSPORT
    n.names["moveD"] = "Transport of carnitine"
    scores = {s.metric: s for s in flux.evaluate(n, NAMES, COMPARTMENTS, min_cases=1)}
    assert scores["coverage"].value == 1.0
    assert scores["hit_rate"].value == 1.0
    assert scores["top_hit_rate"].value == 1.0
    assert "removed" in scores["precision"].detail


def test_the_benchmark_says_nothing_when_there_is_nothing_to_hold_out():
    assert flux.evaluate(working_model(), NAMES, COMPARTMENTS) == []


def test_a_candidate_carries_its_own_identity_for_the_prediction_row():
    candidate = Candidate(flux.TRANSPORT, {("D", "c"): -1.0}, True, "label", "transport:m")
    assert candidate.value == "transport:m" and candidate.score == 0.0
