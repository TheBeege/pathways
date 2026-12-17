"""Predictions about molecules seen in humans that no reaction explains.

The `seen` step lists molecules ChEBI records in people that the model has no reaction for. This
module guesses what might account for them. Two methods, both deliberately weak claims:

* **molecule_chemistry** — the closest molecule the model does know, by shared substructures, and
  the enzymes that act on it. A molecule that looks like a bile acid is probably handled by the
  enzymes that handle bile acids. This says "look at this family", not "this enzyme does it".
* **foreign_enzyme** — the molecule has a Rhea reaction, but only non-human enzymes are known to
  run it. Human proteins carrying the same EC number are the obvious candidates.

Everything here follows the rules the other predictors follow: a prediction is never evidence,
closes no gap, is rebuilt from scratch each sync, and every method is measured by hiding answers
we already have and seeing how often it finds them again.
"""

from __future__ import annotations

import logging
import random
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import psycopg

from pathways_import import chemistry
from pathways_import.db import is_alive
from pathways_import.predict import (
    MIN_BENCHMARK_CASES,
    Enzyme,
    HumanProtein,
    Metric,
    Prediction,
    _ec_class,
    human_proteins,
    load_metrics,
    load_predictions,
    reactions_per_accession,
)

log = logging.getLogger(__name__)

MOLECULE_CHEMISTRY = "molecule_chemistry"
FOREIGN_ENZYME = "foreign_enzyme"
METHODS = (MOLECULE_CHEMISTRY, FOREIGN_ENZYME)

GAP_TYPE = "unexplained_molecule"
MAX_PER_MOLECULE = 3
# Molecule similarity is weaker evidence than reaction similarity: two molecules can look alike
# and be handled by unrelated enzymes. Scores are capped well below a confident claim.
SCORE_CAP = 0.6
# Shortlisting ignores how many of each substructure there are, so it is deliberately loose;
# the score that decides anything counts them.
MIN_SHORTLIST = 0.3
SHORTLIST = 12
MIN_SIMILARITY = 0.45
# Statuses worth guessing about. 'human_enzyme' molecules already have their answer in Rhea.
CHEMISTRY_STATUSES = ("none", "no_enzyme", "class_reaction", "other_enzyme")
FOREIGN_STATUSES = ("other_enzyme", "no_enzyme", "class_reaction")
BENCHMARK_SAMPLE = 400


@dataclass
class Unexplained:
    """A molecule seen in humans that the model has no reaction for."""

    chebi_id: str
    name: str
    smiles: str | None
    rhea_status: str
    rhea_ids: list[str] = field(default_factory=list)
    rhea_ecs: list[str] = field(default_factory=list)


@dataclass
class KnownMolecule:
    """A model molecule with a structure and at least one enzyme acting on it."""

    molecule_id: str
    name: str
    smiles: str
    reaction_id: str
    reaction_name: str
    ec_codes: list[str] = field(default_factory=list)
    enzymes: list[Enzyme] = field(default_factory=list)

    @property
    def symbols(self) -> list[str]:
        return [e.symbol or e.gene_id for e in self.enzymes]


# ------------------------------------------------------------------ nearest known molecule


def _index(knowns: list[KnownMolecule]) -> tuple[chemistry.SimilarityIndex, dict[str, KnownMolecule]]:
    by_id = {k.molecule_id: k for k in knowns}
    prints = {k.molecule_id: chemistry.molecule_fingerprint(k.smiles) for k in knowns}
    return chemistry.SimilarityIndex({mid: fp for mid, fp in prints.items() if fp}), by_id


def _nearest(
    smiles: str | None,
    index: chemistry.SimilarityIndex,
    by_id: dict[str, KnownMolecule],
    exclude: frozenset[str] = frozenset(),
    k: int = 3,
) -> list[tuple[KnownMolecule, float]]:
    """The model molecules most like this one: shortlisted on shared substructures, then scored
    counting how many of each there are, so chain length tells molecules of a series apart."""
    fp = chemistry.molecule_fingerprint(smiles)
    if not fp:
        return []
    counts = chemistry.molecule_counts(smiles)
    scored = []
    for n in index.neighbours(fp, k=SHORTLIST, min_similarity=MIN_SHORTLIST, exclude=exclude):
        ref = by_id[n.id]
        score = chemistry.count_similarity(counts, chemistry.molecule_counts(ref.smiles))
        if score >= MIN_SIMILARITY:
            scored.append((ref, score))
    scored.sort(key=lambda pair: (-pair[1], pair[0].molecule_id))
    return scored[:k]


def molecule_chemistry(
    queries: list[Unexplained],
    knowns: list[KnownMolecule],
    per_molecule: int = MAX_PER_MOLECULE,
    neighbours: int = 3,
) -> list[Prediction]:
    """For each unexplained molecule, the enzymes that act on the model molecules it looks like."""
    index, by_id = _index(knowns)
    out: list[Prediction] = []
    for q in queries:
        best: dict[str, Prediction] = {}
        for ref, sim in _nearest(q.smiles, index, by_id, k=neighbours):
            score = round(min(SCORE_CAP, sim), 2)
            for enzyme in ref.enzymes:
                symbol = enzyme.symbol or enzyme.gene_id
                kept = best.get(symbol)
                if kept and kept.score >= score:
                    continue
                best[symbol] = Prediction(
                    method=MOLECULE_CHEMISTRY,
                    gap_type=GAP_TYPE,
                    suggests="enzyme",
                    value=symbol,
                    label=symbol,
                    why=(
                        f"No reaction in the model makes or uses {q.name}. The closest molecule it does know is "
                        f"{ref.name}, {round(sim * 100)}% alike by shared substructures, and {symbol} acts "
                        f"on that in {ref.reaction_name}"
                        + (f" (EC {', '.join(ref.ec_codes[:2])})" if ref.ec_codes else "")
                        + f". So {symbol} and its family are a place to start looking for whatever handles "
                        f"{q.name}. This is chemical likeness alone: no paper, no measurement, and nothing here "
                        "says this enzyme touches this molecule."
                    ),
                    score=score,
                    chebi_id=q.chebi_id,
                    gene_id=enzyme.gene_id,
                    detail={
                        "like_molecule": ref.molecule_id,
                        "like_name": ref.name,
                        "similarity": round(sim, 3),
                        "example_reaction": ref.reaction_id,
                        "symbol": symbol,
                        "uniprot_id": enzyme.uniprot_id,
                        "ec_codes": ref.ec_codes,
                    },
                )
        out.extend(sorted(best.values(), key=lambda p: (-p.score, p.value))[:per_molecule])
    return out


def evaluate_molecule_chemistry(
    knowns: list[KnownMolecule], sample: int = BENCHMARK_SAMPLE, min_cases: int = MIN_BENCHMARK_CASES
) -> list[Metric]:
    """Hide a model molecule and ask the method which enzymes handle it.

    The held-out molecule's own entry is taken out of the index, so the answer has to come from
    other molecules. Its true answer is the set of enzymes the model says act on it.
    """
    cases = [k for k in knowns if k.enzymes and chemistry.molecule_fingerprint(k.smiles)]
    if len(cases) < min_cases:
        return []
    chosen = random.Random(20261217).sample(cases, min(sample, len(cases)))
    index, by_id = _index(knowns)
    answered = hits = first = twinless_answered = twinless_hits = 0
    for case in chosen:
        found = _nearest(case.smiles, index, by_id, exclude=frozenset({case.molecule_id}))
        suggestions = [s for ref, _ in found for s in ref.symbols]
        truth = set(case.symbols)
        if suggestions:
            answered += 1
            if truth & set(suggestions[:MAX_PER_MOLECULE]):
                hits += 1
            if suggestions[0] in truth:
                first += 1
        # The same question without near-identical twins: a molecule that differs by one bond
        # usually shares its enzymes, which flatters the method.
        strict = [s for ref, sim in found if sim < 0.95 for s in ref.symbols]
        if strict:
            twinless_answered += 1
            if truth & set(strict[:MAX_PER_MOLECULE]):
                twinless_hits += 1
    metrics = [
        Metric(
            MOLECULE_CHEMISTRY,
            "coverage",
            round(answered / len(chosen), 3),
            len(chosen),
            "How often a molecule has any close enough neighbour to say anything about",
        )
    ]
    if answered:
        metrics += [
            Metric(
                MOLECULE_CHEMISTRY,
                "hit_rate",
                round(hits / answered, 3),
                answered,
                "An enzyme the model says acts on the hidden molecule is among the three suggested",
            ),
            Metric(
                MOLECULE_CHEMISTRY,
                "top_hit_rate",
                round(first / answered, 3),
                answered,
                "The first suggestion is one of them",
            ),
        ]
    if twinless_answered:
        metrics.append(
            Metric(
                MOLECULE_CHEMISTRY,
                "hit_rate_without_twins",
                round(twinless_hits / twinless_answered, 3),
                twinless_answered,
                "The same, ignoring neighbours that are near-identical molecules",
            )
        )
    return metrics


# ------------------------------------------------------------------ enzyme known in another species


def _by_ec(proteins: list[HumanProtein]) -> tuple[dict[str, list[HumanProtein]], dict[str, list[HumanProtein]]]:
    exact: dict[str, list[HumanProtein]] = {}
    classes: dict[str, list[HumanProtein]] = {}
    for p in proteins:
        for ec in p.ec_codes:
            if "-" in ec or ec.count(".") < 3:
                continue
            exact.setdefault(ec, []).append(p)
            classes.setdefault(_ec_class(ec), []).append(p)
    return exact, classes


def foreign_enzyme(
    queries: list[Unexplained],
    proteins: list[HumanProtein],
    reactions_by_accession: dict[str, int] | None = None,
    per_molecule: int = MAX_PER_MOLECULE,
) -> list[Prediction]:
    """Human proteins carrying the EC number of a reaction only other species' enzymes are known to run."""
    exact, classes = _by_ec(proteins)
    counts = reactions_by_accession or {}
    out: list[Prediction] = []
    for q in queries:
        if q.rhea_status not in FOREIGN_STATUSES or not q.rhea_ecs:
            continue
        best: dict[str, Prediction] = {}
        for ec in q.rhea_ecs[:3]:
            for kind, candidates in (("exact", exact.get(ec, [])), ("class", classes.get(_ec_class(ec), []))):
                # A whole EC class can hold dozens of human proteins; that is not a prediction.
                if not candidates or len(candidates) > 12:
                    continue
                for p in candidates:
                    symbol = p.symbol or p.accession
                    score = round((0.45 if kind == "exact" else 0.25) - min(0.1, 0.01 * len(candidates)), 2)
                    kept = best.get(symbol)
                    if kept and kept.score >= score:
                        continue
                    where = (
                        "the same EC number" if kind == "exact" else f"the same kind of chemistry (EC {_ec_class(ec)})"
                    )
                    best[symbol] = Prediction(
                        method=FOREIGN_ENZYME,
                        gap_type=GAP_TYPE,
                        suggests="enzyme",
                        value=symbol,
                        label=symbol,
                        why=(
                            f"{q.name} takes part in {', '.join(q.rhea_ids[:2])} in Rhea, and enzymes in other "
                            f"species are known to run it, but no human enzyme is annotated to it. {symbol} "
                            f"({p.accession}) is a human protein with {where}, EC {ec}"
                            + (
                                ", and the model gives it no reaction at all"
                                if counts.get(p.accession, 0) == 0
                                else f", already used in {counts.get(p.accession, 0)} model reactions"
                            )
                            + f". Whether it accepts {q.name} is exactly the open question: the molecule may instead "
                            "come from food, drugs or gut bacteria, which no human enzyme would explain."
                        ),
                        score=max(score, 0.1),
                        chebi_id=q.chebi_id,
                        detail={
                            "uniprot_id": p.accession,
                            "symbol": symbol,
                            "ec": ec,
                            "match": kind,
                            "candidates_with_this_ec": len(candidates),
                            "rhea_ids": q.rhea_ids[:4],
                            "model_reactions": counts.get(p.accession, 0),
                        },
                    )
        out.extend(sorted(best.values(), key=lambda p: (-p.score, p.value))[:per_molecule])
    return out


@dataclass
class EcCase:
    """A model reaction whose EC and human enzymes are both known: the held-out answer."""

    rhea_id: str
    ec_codes: list[str]
    symbols: set[str]


def evaluate_foreign_enzyme(
    cases: list[EcCase], proteins: list[HumanProtein], min_cases: int = MIN_BENCHMARK_CASES
) -> list[Metric]:
    """Hide the human enzymes of reactions that have them, and guess them back from the EC number.

    This is an easier question than the real one: these reactions have a human enzyme annotated,
    while the molecules the method runs on have none. Read it as a ceiling, not an expectation.
    """
    usable = [c for c in cases if c.symbols and c.ec_codes]
    if len(usable) < min_cases:
        return []
    answered = hits = 0
    for case in usable:
        query = Unexplained(
            chebi_id="benchmark",
            name="held-out reaction",
            smiles=None,
            rhea_status="other_enzyme",
            rhea_ids=[case.rhea_id],
            rhea_ecs=case.ec_codes,
        )
        # The true enzymes are taken out of the candidate pool, so the method can't read the answer.
        pool = [p for p in proteins if (p.symbol or p.accession) not in case.symbols]
        suggestions = [p.value for p in foreign_enzyme([query], pool)]
        if suggestions:
            answered += 1
            # A suggestion can only be "right" here as a family-level hint: the true enzyme is
            # hidden, so a hit means the method named a protein of the same EC the answer carries.
            if any(set(p.ec_codes) & set(case.ec_codes) for p in proteins if (p.symbol or p.accession) in suggestions):
                hits += 1
    metrics = [
        Metric(
            FOREIGN_ENZYME,
            "coverage",
            round(answered / len(usable), 3),
            len(usable),
            "How often the EC number has few enough human proteins to name any",
        )
    ]
    if answered:
        metrics.append(
            Metric(
                FOREIGN_ENZYME,
                "hit_rate",
                round(hits / answered, 3),
                answered,
                "A named protein carries the EC number of the hidden answer (family level, not the enzyme itself)",
            )
        )
    return metrics


# ------------------------------------------------------------------ reading the database


def unexplained(conn: psycopg.Connection, statuses: tuple[str, ...] = CHEMISTRY_STATUSES) -> list[Unexplained]:
    with conn.cursor() as cur:
        cur.execute(
            """SELECT chebi_id, name, smiles, rhea_status, rhea_ids, rhea_ecs
               FROM human_molecule
               WHERE molecule_id IS NULL AND NOT exogenous AND rhea_status = ANY(%s)
               ORDER BY (evidence = 'detected') DESC, study_count DESC, chebi_id""",
            (list(statuses),),
        )
        rows = [Unexplained(c, n, s, st, list(ids or []), list(ecs or [])) for c, n, s, st, ids, ecs in cur.fetchall()]
    conn.commit()
    return rows


def known_molecules(conn: psycopg.Connection) -> list[KnownMolecule]:
    """Model molecules with a structure and the enzymes of the reactions they take part in."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT m.id, m.name, m.smiles FROM molecule m
               WHERE m.smiles IS NOT NULL AND m.smiles <> ''"""
        )
        rows = {mid: KnownMolecule(mid, name, smiles, "", "") for mid, name, smiles in cur.fetchall()}
        if not rows:
            conn.commit()
            return []
        # One example reaction per molecule, preferring one with an enzyme, and all its enzymes.
        cur.execute(
            """SELECT DISTINCT ON (rp.molecule_id)
                      rp.molecule_id, r.id, r.name, r.ec_codes
               FROM reaction_participant rp
               JOIN reaction r ON r.id = rp.reaction_id
               JOIN claim c ON c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
               ORDER BY rp.molecule_id, r.id"""
        )
        example = {}
        for mid, rid, rname, ecs in cur.fetchall():
            if mid in rows:
                rows[mid].reaction_id, rows[mid].reaction_name = rid, rname
                rows[mid].ec_codes = list(ecs or [])
                example[mid] = rid
        cur.execute(
            """SELECT DISTINCT rp.molecule_id, g.id, g.symbol, g.uniprot_id
               FROM reaction_participant rp
               JOIN claim c ON c.reaction_id = rp.reaction_id
                           AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
               JOIN gene g ON g.id = c.gene_id"""
        )
        for mid, gid, symbol, acc in cur.fetchall():
            row = rows.get(mid)
            if row is not None and len(row.enzymes) < 8:
                row.enzymes.append(Enzyme(gid, symbol, acc))
    conn.commit()
    return [r for r in rows.values() if r.enzymes]


def ec_cases(conn: psycopg.Connection, limit: int = 400) -> list[EcCase]:
    """Model reactions that have both an EC number and known human enzymes."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT r.rhea_id, r.ec_codes, array_agg(DISTINCT coalesce(g.symbol, g.id))
               FROM reaction r
               JOIN claim c ON c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
               JOIN gene g ON g.id = c.gene_id
               WHERE r.rhea_id IS NOT NULL AND array_length(r.ec_codes, 1) > 0
               GROUP BY r.id, r.rhea_id, r.ec_codes
               ORDER BY r.id LIMIT %s""",
            (limit,),
        )
        rows = [EcCase(rhea or "", list(ecs or []), set(syms or [])) for rhea, ecs, syms in cur.fetchall()]
    conn.commit()
    return rows


def drop_stale(conn: psycopg.Connection) -> int:
    """Predictions whose molecule is no longer listed (human_molecule is rebuilt each sync)."""
    with conn.transaction(), conn.cursor() as cur:
        cur.execute(
            """DELETE FROM prediction p WHERE p.chebi_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM human_molecule h WHERE h.chebi_id = p.chebi_id)"""
        )
        return cur.rowcount


def run_all(
    conn: psycopg.Connection,
    cache: Path,
    only: set[str] | None = None,
    refresh: bool = False,
    benchmark: bool = True,
    reconnect: Callable[[], psycopg.Connection] | None = None,
) -> None:
    want = (only or set(METHODS)) & set(METHODS)
    if not want:
        return
    proteins = human_proteins(cache, refresh) if FOREIGN_ENZYME in want else []
    opened = None
    if not is_alive(conn):
        if reconnect is None:
            raise RuntimeError("The database connection was dropped during downloads")
        conn = opened = reconnect()
    try:
        if MOLECULE_CHEMISTRY in want:
            knowns = known_molecules(conn)
            load_predictions(conn, MOLECULE_CHEMISTRY, molecule_chemistry(unexplained(conn), knowns), None)
            if benchmark:
                load_metrics(conn, evaluate_molecule_chemistry(knowns))
        if FOREIGN_ENZYME in want:
            queries = unexplained(conn, FOREIGN_STATUSES)
            load_predictions(
                conn, FOREIGN_ENZYME, foreign_enzyme(queries, proteins, reactions_per_accession(conn)), None
            )
            if benchmark:
                load_metrics(conn, evaluate_foreign_enzyme(ec_cases(conn), proteins))
        log.info("Dropped %d predictions whose molecule is no longer listed", drop_stale(conn))
    finally:
        if opened is not None:
            opened.close()
