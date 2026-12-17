"""Flux-consistency gap filling: reactions that would let a stranded metabolite carry flux.

A dead-end metabolite is one the model can only make, or only use up. Mass balance then forces
every reaction that touches it to zero flux: in a flux-balance model those reactions are *blocked*,
and so is everything that depends on them. This method asks what single reaction, added to the
model, would let them run again — and then checks the answer by solving the model.

The candidates are deliberately dull, because the dull ones are usually what is missing from a
genome-scale model:

- a **transporter**: the metabolite already exists in another compartment, and nothing in the model
  moves it between the two. Missing transport is the best-known hole class in human GEMs.
- a **copy of a reaction from another compartment**: the same chemistry happens elsewhere, and
  every metabolite it needs is already present here.
- an **exchange** with the medium, for extracellular metabolites only.

Each candidate is then tested, not assumed: the candidate is added to the stoichiometric model as
a column and the linear program maximises flux through it. If it can carry flux at steady state,
then by mass balance the reactions that strand the metabolite must carry flux too, so the addition
really does unblock them. If the LP says zero, the candidate is dropped — most are.

Two things this is not. It is not evidence that the transporter exists: a model is not a cell, and
"the arithmetic works" is the weakest kind of support there is. And it is not MILP gap filling over
a universal reaction database (the usual textbook method), which proposes sets of reactions from
outside the model; everything here comes from the model's own chemistry, one reaction at a time, so
that a curator can read the reason in a sentence.

The LPs are solved with HiGHS directly rather than through COBRApy. COBRApy was the obvious tool
and is the one this method is modelled on, but the solver that ships with it here (GLPK) needs
about 0.4 s per flux-variability test, and one full consistency scan of the model took over ten
minutes; HiGHS solves the same LPs on the same model in a fraction of that, and the formulation
below (S·v = 0, bounds from reversibility) is the same one COBRApy would build.
"""

from __future__ import annotations

import logging
from collections import Counter
from dataclasses import dataclass, field

log = logging.getLogger(__name__)

# A metabolite in a place: the same molecule in two compartments is two nodes, as in any GEM.
Met = tuple[str, str]

# Flux bound for a reversible reaction, the convention Human-GEM itself uses.
BOUND = 1000.0
# A flux this small is numerical noise, not flux.
TOLERANCE = 1e-6

TRANSPORT = "transport"
REACTION_COPY = "reaction_copy"
EXCHANGE = "exchange"

# How sure each kind of candidate is, before any evidence of precedent is added.
BASE_SCORES = {TRANSPORT: 0.4, REACTION_COPY: 0.35, EXCHANGE: 0.3}
MAX_SCORE = 0.7


@dataclass
class Network:
    """The model as stoichiometry: what each reaction consumes and makes, and which way it runs."""

    stoichiometry: dict[str, dict[Met, float]] = field(default_factory=dict)
    reversible: dict[str, bool] = field(default_factory=dict)
    names: dict[str, str] = field(default_factory=dict)
    kinds: dict[str, str] = field(default_factory=dict)

    def add(self, reaction_id: str, stoichiometry: dict[Met, float], reversible: bool) -> None:
        self.stoichiometry[reaction_id] = stoichiometry
        self.reversible[reaction_id] = reversible

    @property
    def metabolites(self) -> set[Met]:
        return {met for s in self.stoichiometry.values() for met in s}

    def touching(self, met: Met) -> list[str]:
        return sorted(rid for rid, s in self.stoichiometry.items() if met in s)

    def compartments_of(self, molecule: str) -> set[str]:
        return {comp for (mol, comp) in self.metabolites if mol == molecule}


def reactions_by_molecule(network: Network) -> dict[str, list[str]]:
    """Which reactions touch each molecule, in any compartment. Built once, read per gap."""
    out: dict[str, list[str]] = {}
    for rid, stoichiometry in network.stoichiometry.items():
        for mol, _ in stoichiometry:
            out.setdefault(mol, []).append(rid)
    return out


def structurally_blocked(network: Network, skip: frozenset[str] = frozenset()) -> set[str]:
    """Reactions that cannot carry flux however the rest of the model is balanced.

    Drop every metabolite that nothing can make, or nothing can use up, together with the
    reactions that need it; that strands more metabolites, so repeat until nothing changes. This
    is the cheap half of the answer — it misses reactions blocked by stoichiometric coupling (a
    cofactor nobody can regenerate), which is what the linear program is for — but it costs a
    fraction of a second over the whole model, where the LP costs hours.
    """
    alive = {rid for rid in network.stoichiometry if rid not in skip}
    while True:
        makers: Counter[Met] = Counter()
        users: Counter[Met] = Counter()
        for rid in alive:
            reversible = network.reversible.get(rid, False)
            for met, coefficient in network.stoichiometry[rid].items():
                if coefficient > 0 or reversible:
                    makers[met] += 1
                if coefficient < 0 or reversible:
                    users[met] += 1
        stranded = {met for met in set(makers) | set(users) if not makers[met] or not users[met]}
        if not stranded:
            return {rid for rid in network.stoichiometry if rid not in alive}
        alive -= {rid for rid in alive if stranded & set(network.stoichiometry[rid])}


class FluxTest:
    """Can this reaction carry flux at steady state? One linear program, asked many times.

    The model is loaded once (S·v = 0, bounds from reversibility) and a candidate reaction is
    added as one more column, tested, and taken away again, so each question is a re-solve rather
    than a rebuild.
    """

    def __init__(self, network: Network, skip: frozenset[str] = frozenset()) -> None:
        import highspy  # imported here so this module loads without the `fba` extra
        import numpy as np

        self._np = np
        self._highs = highspy.Highs()
        self._highs.setOptionValue("output_flag", False)
        self._highs.changeObjectiveSense(highspy.ObjSense.kMaximize)
        self._network = network
        self._rows: dict[Met, int] = {}
        self._columns: dict[str, int] = {}

        reactions = [rid for rid in sorted(network.stoichiometry) if rid not in skip]
        for met in sorted({met for rid in reactions for met in network.stoichiometry[rid]}):
            self._rows[met] = len(self._rows)
        # Built in two calls rather than one per reaction: the model has thousands of each, and
        # adding them one at a time costs seconds that every held-out case would pay again.
        lower = np.array(
            [-BOUND if network.reversible.get(rid, False) else 0.0 for rid in reactions], dtype=float
        )
        self._columns = {rid: i for i, rid in enumerate(reactions)}
        self._highs.addCols(
            len(reactions),
            np.zeros(len(reactions)),
            lower,
            np.full(len(reactions), BOUND),
            0,
            np.array([], dtype=np.int32),
            np.array([], dtype=np.int32),
            np.array([]),
        )
        starts, indices, values = [], [], []
        by_row: dict[int, list[tuple[int, float]]] = {}
        for rid in reactions:
            column = self._columns[rid]
            for met, coefficient in network.stoichiometry[rid].items():
                by_row.setdefault(self._rows[met], []).append((column, coefficient))
        for row in range(len(self._rows)):
            starts.append(len(indices))
            for column, coefficient in by_row.get(row, []):
                indices.append(column)
                values.append(coefficient)
        self._highs.addRows(
            len(self._rows),
            np.zeros(len(self._rows)),
            np.zeros(len(self._rows)),
            len(indices),
            np.array(starts, dtype=np.int32),
            np.array(indices, dtype=np.int32),
            np.array(values, dtype=float),
        )

    def _best_flux(self, index: int, reversible: bool) -> float:
        """Maximise flux through one column, then the other way round if it came out at zero."""
        self._highs.changeColCost(index, 1.0)
        self._highs.run()
        best = self._highs.getObjectiveValue()
        if abs(best) <= TOLERANCE and reversible:
            self._highs.changeColCost(index, -1.0)
            self._highs.run()
            best = self._highs.getObjectiveValue()
        self._highs.changeColCost(index, 0.0)
        return abs(best)

    def flux_through(self, stoichiometry: dict[Met, float], reversible: bool = True) -> float:
        """The most flux a reaction with this stoichiometry could carry if the model had it.

        Zero means the addition changes nothing: whatever it would move still has nowhere to come
        from or nowhere to go, so the gap stays shut. A candidate that needs a metabolite the
        model doesn't have anywhere is not a candidate at all, and scores zero too.
        """
        if any(met not in self._rows for met in stoichiometry):
            return 0.0
        index = self._highs.getNumCol()
        rows = self._np.array([self._rows[met] for met in stoichiometry], dtype=self._np.int32)
        values = self._np.array([float(v) for v in stoichiometry.values()])
        self._highs.addCol(0.0, -BOUND if reversible else 0.0, BOUND, len(rows), rows, values)
        try:
            return self._best_flux(index, reversible)
        finally:
            self._highs.deleteCols(1, self._np.array([index], dtype=self._np.int32))

    def carries_flux(self, reaction_id: str) -> float:
        """The most flux a reaction the model already has can carry. Zero means it is blocked."""
        index = self._columns.get(reaction_id)
        if index is None:
            return 0.0
        return self._best_flux(index, self._network.reversible.get(reaction_id, False))


# ------------------------------------------------------------------ candidates


@dataclass(frozen=True)
class Stranded:
    """A dead-end metabolite gap: a molecule in a compartment that can only be made, or only used."""

    molecule_id: str
    compartment_id: str

    @property
    def met(self) -> Met:
        return (self.molecule_id, self.compartment_id)


@dataclass
class Candidate:
    """One reaction that, if the model had it, might let a stranded metabolite carry flux."""

    kind: str
    stoichiometry: dict[Met, float]
    reversible: bool
    label: str
    value: str  # identifies the candidate within a gap
    detail: dict = field(default_factory=dict)
    score: float = 0.0


def transport_precedent(network: Network) -> tuple[Counter[str], Counter[frozenset[str]]]:
    """What the model already moves: per molecule, and per pair of compartments.

    Precedent is the only thing separating a plausible transport from an invented one, so it is
    counted rather than assumed: how often this very molecule is moved somewhere, and how busy
    the membrane between these two compartments is.
    """
    per_molecule: Counter[str] = Counter()
    per_membrane: Counter[frozenset[str]] = Counter()
    for rid, stoichiometry in network.stoichiometry.items():
        if network.kinds.get(rid) != TRANSPORT:
            continue
        places: dict[str, set[str]] = {}
        for mol, comp in stoichiometry:
            places.setdefault(mol, set()).add(comp)
        for mol, comps in places.items():
            if len(comps) > 1:
                per_molecule[mol] += 1
                for a in sorted(comps):
                    for b in sorted(comps):
                        if a < b:
                            per_membrane[frozenset((a, b))] += 1
    return per_molecule, per_membrane


def candidates_for(
    gap: Stranded,
    network: Network,
    names: dict[str, str],
    compartments: dict[str, str],
    per_molecule: Counter[str],
    per_membrane: Counter[frozenset[str]],
    reactions_of_molecule: dict[str, list[str]] | None = None,
    metabolites: set[Met] | None = None,
    limit: int = 4,
) -> list[Candidate]:
    """Reactions worth testing for one stranded metabolite, best-looking first.

    Nothing here is tested yet: these are the shapes a missing reaction could take, and the LP
    decides which of them would actually let the metabolite move.
    """
    molecule = names.get(gap.molecule_id, gap.molecule_id)
    here = compartments.get(gap.compartment_id, gap.compartment_id)
    out: list[Candidate] = []


    present = metabolites if metabolites is not None else network.metabolites
    existing = {frozenset(s.items()) for s in network.stoichiometry.values()}
    elsewhere = sorted({comp for (mol, comp) in present if mol == gap.molecule_id} - {gap.compartment_id})
    for other in elsewhere:
        membrane = frozenset((gap.compartment_id, other))
        moved = per_molecule[gap.molecule_id]
        crossings = per_membrane[membrane]
        score = BASE_SCORES[TRANSPORT] + (0.15 if moved else 0.0) + (0.1 if crossings >= 50 else 0.0)
        out.append(
            Candidate(
                kind=TRANSPORT,
                stoichiometry={gap.met: -1.0, (gap.molecule_id, other): 1.0},
                reversible=True,
                label=f"Transport of {molecule} between {here} and {compartments.get(other, other)}",
                value=f"transport:{other}",
                score=round(min(MAX_SCORE, score), 2),
                detail={
                    "candidate": TRANSPORT,
                    "other_compartment": other,
                    "molecule_moved_elsewhere": moved,
                    "membrane_crossings": crossings,
                },
            )
        )

    touching = (reactions_of_molecule or {}).get(gap.molecule_id)
    if touching is None:
        touching = [rid for rid, s in network.stoichiometry.items() if any(m == gap.molecule_id for m, _ in s)]
    for rid in sorted(touching):
        stoichiometry = network.stoichiometry[rid]
        if gap.met in stoichiometry or network.kinds.get(rid) == EXCHANGE:
            continue
        source = {comp for mol, comp in stoichiometry if mol == gap.molecule_id}
        if len(source) != 1 or len(stoichiometry) > 6:
            continue
        origin = next(iter(source))
        if any(comp != origin for _, comp in stoichiometry):
            continue  # a transport reaction: copying it into one compartment makes no sense
        moved = {(mol, gap.compartment_id): v for (mol, _), v in stoichiometry.items()}
        if any(met not in present for met in moved) or frozenset(moved.items()) in existing:
            continue  # it would need a metabolite this compartment hasn't got, or it is already here
        out.append(
            Candidate(
                kind=REACTION_COPY,
                stoichiometry=moved,
                reversible=network.reversible.get(rid, False),
                label=f"{network.names.get(rid, rid)}, in {here}",
                value=f"copy:{rid}",
                score=round(BASE_SCORES[REACTION_COPY], 2),
                detail={
                    "candidate": REACTION_COPY,
                    "copy_of": rid,
                    "copy_of_name": network.names.get(rid),
                    "copy_from": origin,
                },
            )
        )

    if gap.compartment_id == "e":
        out.append(
            Candidate(
                kind=EXCHANGE,
                stoichiometry={gap.met: -1.0},
                reversible=True,
                label=f"Exchange of {molecule} with the medium",
                value="exchange",
                score=round(BASE_SCORES[EXCHANGE], 2),
                detail={"candidate": EXCHANGE},
            )
        )

    out.sort(key=lambda c: (-c.score, c.value))
    return out[:limit]


# ------------------------------------------------------------------ proposals


@dataclass
class Proposal:
    """A candidate the linear program accepted, with the sentence a curator should read."""

    gap: Stranded
    candidate: Candidate
    flux: float
    why: str
    blocked: list[str] = field(default_factory=list)


def _place(compartment: str, compartments: dict[str, str]) -> str:
    """The compartment in a sentence: "extracellular" on its own reads as a dangling adjective."""
    name = compartments.get(compartment, compartment)
    return "extracellular space" if name.lower() == "extracellular" else name.lower()


def _why(
    gap: Stranded,
    candidate: Candidate,
    network: Network,
    names: dict[str, str],
    compartments: dict[str, str],
    blocked: list[str],
) -> str:
    molecule = names.get(gap.molecule_id, gap.molecule_id)
    here = _place(gap.compartment_id, compartments)
    stuck = (
        f"{len(blocked)} reactions that use or make it here cannot carry any flux"
        if len(blocked) != 1
        else f"{network.names.get(blocked[0], blocked[0])} ({blocked[0]}), the one reaction that touches it here, "
        "cannot carry any flux"
    )
    opening = f"{molecule} is stranded in the {here}: {stuck}, because the model has no way to balance it. "
    if candidate.kind == TRANSPORT:
        other = _place(candidate.detail["other_compartment"], compartments)
        moved = candidate.detail["molecule_moved_elsewhere"]
        crossings = candidate.detail["membrane_crossings"]
        middle = (
            f"The same molecule is already in the {other}, and nothing in the model moves it between the "
            f"two. Adding a transporter balances it, and solving the model confirms it: with that one reaction "
            f"the stranded reactions carry flux. "
        )
        support = (
            f"The model already moves {molecule} across {moved} other membrane"
            + ("s" if moved != 1 else "")
            + f", and it moves {crossings} different metabolites between these two compartments."
            if moved
            else f"Against it: the model never moves {molecule} anywhere, though it does move {crossings} other "
            f"metabolites between these two compartments."
        )
    elif candidate.kind == REACTION_COPY:
        origin = _place(candidate.detail["copy_from"], compartments)
        middle = (
            f"The model already does this chemistry in the {origin} "
            f"({candidate.detail['copy_of_name']}, {candidate.detail['copy_of']}), every metabolite it needs is "
            f"present here too, and solving the model confirms that a copy of it here would carry flux. "
        )
        support = (
            "A reaction happening in one compartment is no evidence that it happens in another: the enzyme has to "
            "be there, which this says nothing about."
        )
    else:
        middle = (
            "It sits outside the cell, where the model has no exchange for it, so nothing can take it away. "
            "An exchange reaction balances it. "
        )
        support = (
            "Exchanges are modelling conventions rather than biology: this one says the medium can absorb the "
            "metabolite, not that a human tissue does."
        )
    return (
        opening
        + middle
        + support
        + " This is arithmetic, not evidence: a reaction that makes the model balance is a hypothesis to test, "
        "and gap-filling by flux is well known for proposing transporters nobody has found."
    )


def propose(
    gaps: list[Stranded],
    network: Network,
    tester: FluxTest,
    names: dict[str, str],
    compartments: dict[str, str],
    blocked: set[str] | None = None,
    per_gap: int = 2,
    per_gap_tested: int = 4,
) -> tuple[list[Proposal], Counter[str]]:
    """Test candidates for each stranded metabolite and keep the ones that restore flux.

    Returns the proposals and a tally of what happened to the rest, so the run can say honestly
    how many gaps it could not speak for and why.
    """
    per_molecule, per_membrane = transport_precedent(network)
    index = reactions_by_molecule(network)
    present = network.metabolites
    tally: Counter[str] = Counter()
    out: list[Proposal] = []
    for gap in gaps:
        touching = network.touching(gap.met)
        if not touching:
            tally["no_reactions"] += 1
            continue
        stuck = sorted(rid for rid in touching if (blocked is None or rid in blocked))
        if blocked is not None and not stuck:
            # Structural pruning is the cheap test and misses reactions blocked by stoichiometric
            # coupling, so ask the solver before giving up on the gap. Some dead ends really are
            # not blocked: the gap view leaves pool and placeholder metabolites out of the flow,
            # and the full stoichiometry can balance the metabolite through one of those.
            stuck = sorted(rid for rid in touching[:3] if tester.carries_flux(rid) <= TOLERANCE)
        if not stuck:
            tally["not_blocked"] += 1
            continue
        accepted: list[Proposal] = []
        for candidate in candidates_for(
            gap,
            network,
            names,
            compartments,
            per_molecule,
            per_membrane,
            index,
            metabolites=present,
            limit=per_gap_tested,
        ):
            flux = tester.flux_through(candidate.stoichiometry, candidate.reversible)
            tally["tested"] += 1
            if flux <= TOLERANCE:
                tally["rejected_by_lp"] += 1
                continue
            accepted.append(
                Proposal(
                    gap,
                    candidate,
                    flux,
                    _why(gap, candidate, network, names, compartments, stuck),
                    blocked=stuck[:5],
                )
            )
        if not accepted:
            tally["no_candidate_works"] += 1
            continue
        accepted.sort(key=lambda p: (-p.candidate.score, p.candidate.value))
        out.extend(accepted[:per_gap])
        tally["answered"] += 1
    return out, tally


# ------------------------------------------------------------------ measuring


@dataclass
class Score:
    metric: str
    value: float
    sample: int
    detail: str


def _sole_link(network: Network) -> list[tuple[str, Met, str]]:
    """Transport reactions whose removal would strand the metabolite they move.

    These are the fair held-out cases: in one of the two compartments, this transporter is the
    only thing on one side of the metabolite's balance, so taking it away leaves a metabolite
    that can only be made, or only be used up — exactly the situation the method is for.
    Symporters and antiporters are left out: removing one is a bigger change than one link.
    (reaction, the metabolite that would be stranded, the compartment it was connected to)
    """
    touching: dict[Met, list[str]] = {}
    for rid, stoichiometry in network.stoichiometry.items():
        for met in stoichiometry:
            touching.setdefault(met, []).append(rid)
    out = []
    for rid, stoichiometry in network.stoichiometry.items():
        if network.kinds.get(rid) != TRANSPORT:
            continue
        places: dict[str, set[str]] = {}
        for mol, comp in stoichiometry:
            places.setdefault(mol, set()).add(comp)
        moved = [(mol, comps) for mol, comps in places.items() if len(comps) == 2]
        if len(moved) != 1 or len(stoichiometry) != 2:
            continue
        molecule, comps = moved[0]
        for comp in sorted(comps):
            met = (molecule, comp)
            rest = [other for other in touching[met] if other != rid]
            if not rest:
                continue  # nothing else uses it there: removing the transport deletes the node
            makers = sum(
                1
                for other in rest
                if network.stoichiometry[other][met] > 0 or network.reversible.get(other, False)
            )
            users = sum(
                1
                for other in rest
                if network.stoichiometry[other][met] < 0 or network.reversible.get(other, False)
            )
            if makers and users:
                continue  # the rest of the model balances it anyway
            out.append((rid, met, next(c for c in comps if c != comp)))
    return sorted(out)


def evaluate(
    network: Network,
    names: dict[str, str],
    compartments: dict[str, str],
    sample: int = 120,
    min_cases: int = 10,
) -> list[Score]:
    """Take a transporter out of the model and see whether the method puts it back.

    Each held-out case is a transport reaction that is the only reaction touching a metabolite in
    one compartment. With it removed, that metabolite is stranded; the method is run on the
    smaller model and scored on whether it proposes transport to the compartment the removed
    reaction actually connected to.

    The easy part of this test is proposing *a* transporter, which is the method's whole shape.
    The part that can be got wrong is *which* compartment, so the numbers are also reported for
    the cases where the metabolite exists in several other compartments and the method has to
    choose.
    """
    cases = _sole_link(network)
    if len(cases) < min_cases:
        return []
    step = max(1, len(cases) // sample)
    cases = cases[::step][:sample]
    answered = hits = top_hits = proposals = correct = 0
    choices = choice_hits = 0
    for rid, met, other in cases:
        smaller = Network(
            stoichiometry={k: v for k, v in network.stoichiometry.items() if k != rid},
            reversible={k: v for k, v in network.reversible.items() if k != rid},
            names=network.names,
            kinds=network.kinds,
        )
        gap = Stranded(met[0], met[1])
        blocked = structurally_blocked(smaller)
        tester = FluxTest(smaller)
        found, _ = propose(
            [gap], smaller, tester, names, compartments, blocked=blocked, per_gap=2, per_gap_tested=4
        )
        options = len(smaller.compartments_of(met[0]) - {met[1]})
        if options > 2:
            choices += 1
        if not found:
            continue
        answered += 1
        proposals += len(found)
        right = [
            p
            for p in found
            if p.candidate.kind == TRANSPORT and p.candidate.detail["other_compartment"] == other
        ]
        correct += len(right)
        if right:
            hits += 1
            if options > 2:
                choice_hits += 1
        if found[0].candidate.kind == TRANSPORT and found[0].candidate.detail["other_compartment"] == other:
            top_hits += 1
    return [
        Score(
            "coverage",
            answered / len(cases),
            len(cases),
            f"{answered} of {len(cases)} held-out transporters left a metabolite this method could speak for: "
            "a candidate reaction that the solved model agrees would let it carry flux again.",
        ),
        Score(
            "hit_rate",
            (hits / answered) if answered else 0.0,
            answered,
            f"{hits} of those {answered} had transport to the compartment the removed reaction actually "
            "connected among the suggestions.",
        ),
        Score(
            "top_hit_rate",
            (top_hits / answered) if answered else 0.0,
            answered,
            f"{top_hits} had it as the first suggestion.",
        ),
        Score(
            "hit_rate_with_a_choice",
            (choice_hits / choices) if choices else 0.0,
            choices,
            f"Harder test: on the {choices} cases where the metabolite also exists in three or more other "
            f"compartments, so the method has to pick one, {choice_hits} picked the compartment the removed "
            "reaction connected.",
        ),
        Score(
            "precision",
            (correct / proposals) if proposals else 0.0,
            proposals,
            f"{correct} of {proposals} suggestions name the removed reaction's own compartment pair. The rest "
            "are not necessarily wrong — another transporter can balance the same metabolite — but only one of "
            "them is the reaction that was taken away.",
        ),
    ]


# ------------------------------------------------------------------ database


def load_network(conn) -> Network:
    """The model as the solver needs it: stoichiometry, direction, names and kinds."""
    network = Network()
    with conn.cursor() as cur:
        cur.execute("SELECT id, name, reversible FROM reaction")
        reversible = {}
        for rid, name, rev in cur.fetchall():
            network.names[rid] = name
            reversible[rid] = rev
        cur.execute("SELECT reaction_id, kind FROM reaction_kind")
        for rid, kind in cur.fetchall():
            network.kinds[rid] = kind
        cur.execute("SELECT reaction_id, molecule_id, compartment_id, stoichiometry FROM reaction_participant")
        stoichiometry: dict[str, dict[Met, float]] = {}
        for rid, molecule, compartment, coefficient in cur.fetchall():
            stoichiometry.setdefault(rid, {})[(molecule, compartment)] = float(coefficient)
    conn.commit()
    for rid, mets in stoichiometry.items():
        network.add(rid, mets, bool(reversible.get(rid, False)))
    return network


def stranded_gaps(conn) -> list[Stranded]:
    with conn.cursor() as cur:
        cur.execute(
            "SELECT molecule_id, compartment_id FROM gap WHERE gap_type = 'dead_end_metabolite' "
            "ORDER BY molecule_id, compartment_id"
        )
        out = [Stranded(mol, comp) for mol, comp in cur.fetchall()]
    conn.commit()
    return out


def molecule_names(conn) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute("SELECT id, name FROM molecule")
        out = dict(cur.fetchall())
    conn.commit()
    return out


def compartment_names(conn) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute("SELECT id, name FROM compartment")
        out = dict(cur.fetchall())
    conn.commit()
    return out
