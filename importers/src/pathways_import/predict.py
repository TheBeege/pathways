"""Predictions: what the system guesses might fill a gap.

Nothing here is a claim. Each prediction carries the method that made it, a score and a
sentence saying why, and a curator has to agree with it before it becomes a submission and
travels the normal human path. Predictions are rebuilt from scratch on every data sync.

Methods so far:

- reaction_similarity: an orphan reaction (nobody knows its enzyme) changes the same chemistry as
  a reaction some human enzyme is known to catalyze. The idea behind BridgIT: compare what the
  reaction does to the molecules, not which molecules it uses, and carry the enzyme across.
- citation_hint: a reaction with no citation is already assigned to a gene, and UniProt's
  catalytic-activity annotation for that gene cites papers for exactly this chemistry (same
  Rhea reaction, or same EC number). Those papers are the obvious candidates for the missing
  citation. No guessing about biology, only a link nobody followed yet.

Every method is measured against data whose answer we already know: the predictor is run again
over reactions that do have the answer, with the answer hidden, and told how often it was right.
The numbers land in prediction_benchmark and show on /predictions/methods.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from pathways_import import chemistry, enrich
from pathways_import.db import is_alive
from pathways_import.enrich import Activity, rhea_master
from pathways_import.http import download

log = logging.getLogger(__name__)

CITATION_HINT = "citation_hint"
REACTION_SIMILARITY = "reaction_similarity"
METHODS = (CITATION_HINT, REACTION_SIMILARITY)

# How sure each kind of citation match is. A Rhea id is the same reaction; an EC number is the
# same kind of chemistry, which the paper may describe for a different substrate.
CITATION_SCORES = {
    ("rhea", True): 0.95,
    ("rhea", False): 0.85,
    ("ec", True): 0.70,
    ("ec", False): 0.55,
}
MAX_CITATIONS_PER_REACTION = 3
MAX_ENZYMES_PER_REACTION = 3
# At or above this similarity two reactions do the same chemistry, usually in another compartment.
NEAR_IDENTICAL = 0.99
# Below this many known answers a measurement says nothing, so none is published.
MIN_BENCHMARK_CASES = 10


@dataclass
class Prediction:
    method: str
    gap_type: str
    suggests: str  # citation, enzyme or reaction
    value: str  # the PMID, gene symbol or reaction id suggested
    label: str
    why: str
    score: float
    reaction_id: str | None = None
    molecule_id: str | None = None
    compartment_id: str | None = None
    gene_id: str | None = None
    detail: dict = field(default_factory=dict)


@dataclass
class Enzyme:
    """A gene the model already says catalyzes a reaction."""

    gene_id: str
    symbol: str | None
    uniprot_id: str | None


@dataclass
class ReactionFacts:
    id: str
    name: str
    rhea_id: str | None
    ec_codes: list[str]
    enzymes: list[Enzyme] = field(default_factory=list)
    known_pmids: set[str] = field(default_factory=set)  # only filled for benchmarking


# ------------------------------------------------------------------ citation hints


def _activity_match(reaction: ReactionFacts, act: Activity) -> tuple[str, str] | None:
    """How this catalytic activity lines up with the reaction: ('rhea'|'ec', what matched)."""
    master = rhea_master(reaction.rhea_id) if reaction.rhea_id else None
    if master and act.rhea == master:
        return "rhea", master
    if act.ec and act.ec in reaction.ec_codes:
        return "ec", act.ec
    return None


def citation_hints(
    reactions: list[ReactionFacts],
    activities: dict[str, list[Activity]],
    per_reaction: int = MAX_CITATIONS_PER_REACTION,
) -> list[Prediction]:
    """Papers UniProt already cites for the chemistry of a reaction that has no citation."""
    out: list[Prediction] = []
    for r in reactions:
        best: dict[str, Prediction] = {}
        for enzyme in r.enzymes:
            for act in activities.get(enzyme.uniprot_id or "", []):
                match = _activity_match(r, act)
                if not match:
                    continue
                basis, detail = match
                score = CITATION_SCORES[(basis, act.experimental)]
                for pmid in act.pmids:
                    kept = best.get(pmid)
                    if kept and kept.score >= score:
                        continue
                    name = enzyme.symbol or enzyme.uniprot_id or enzyme.gene_id
                    what = (
                        f"the same Rhea reaction ({detail})"
                        if basis == "rhea"
                        else f"the same EC number ({detail}) this reaction carries"
                    )
                    best[pmid] = Prediction(
                        method=CITATION_HINT,
                        gap_type="unsupported_reaction",
                        suggests="citation",
                        value=pmid,
                        label=f"PubMed {pmid}",
                        why=(
                            f"UniProt lists this paper as {'experimental ' if act.experimental else ''}evidence "
                            f"for a catalytic activity of {name} ({enzyme.uniprot_id}), the enzyme this reaction "
                            f"is assigned to, and that activity is {what}."
                        ),
                        score=score,
                        reaction_id=r.id,
                        gene_id=enzyme.gene_id,
                        detail={
                            "basis": basis,
                            "matched": detail,
                            "uniprot_id": enzyme.uniprot_id,
                            "symbol": enzyme.symbol,
                            "experimental": act.experimental,
                        },
                    )
        ranked = sorted(best.values(), key=lambda p: (-p.score, p.value))
        out.extend(ranked[:per_reaction])
    return out


# ------------------------------------------------------------------ enzymes by reaction similarity


@dataclass
class ReactionChemistry:
    """A reaction as chemistry: the structures on each side, and whoever is known to catalyze it."""

    id: str
    name: str
    substrates: list[str] = field(default_factory=list)  # SMILES
    products: list[str] = field(default_factory=list)
    ec_codes: list[str] = field(default_factory=list)
    enzymes: list[Enzyme] = field(default_factory=list)

    def fingerprint(self) -> frozenset[int]:
        return chemistry.reaction_fingerprint(self.substrates, self.products)


def _ec_class(ec: str, digits: int = 3) -> str:
    return ".".join(ec.split(".")[:digits])


def enzymes_by_similarity(
    queries: list[ReactionChemistry],
    references: list[ReactionChemistry],
    per_reaction: int = MAX_ENZYMES_PER_REACTION,
    neighbours: int = 3,
    max_similarity: float | None = None,
) -> list[Prediction]:
    """Candidate enzymes for a reaction with none, from reactions whose chemistry looks the same."""
    refs = {r.id: r for r in references if r.enzymes}
    prints = {rid: r.fingerprint() for rid, r in refs.items()}
    index = chemistry.SimilarityIndex({rid: fp for rid, fp in prints.items() if fp})
    out: list[Prediction] = []
    for q in queries:
        fp = q.fingerprint()
        if not fp:
            continue
        best: dict[str, Prediction] = {}
        for n in index.neighbours(fp, k=neighbours, max_similarity=max_similarity):
            ref = refs[n.id]
            score = round(min(0.9, n.similarity), 2)
            same_chemistry = n.similarity >= 0.99
            for enzyme in ref.enzymes:
                symbol = enzyme.symbol or enzyme.gene_id
                kept = best.get(symbol)
                if kept and kept.score >= score:
                    continue
                best[symbol] = Prediction(
                    method=REACTION_SIMILARITY,
                    gap_type="orphan_reaction",
                    suggests="enzyme",
                    value=symbol,
                    label=symbol,
                    why=(
                        "What this reaction changes is "
                        + ("the same as" if same_chemistry else f"{round(n.similarity * 100)}% like")
                        + f" {ref.name} ({ref.id}), which {symbol} is known to catalyze"
                        + (f" (EC {', '.join(ref.ec_codes[:2])})" if ref.ec_codes else "")
                        + ". Similarity is chemistry only: the substructures that appear or disappear across "
                        "the arrow. It says nothing about compartment, tissue or whether the gene is expressed here."
                    ),
                    score=score,
                    reaction_id=q.id,
                    gene_id=enzyme.gene_id,
                    detail={
                        "like_reaction": ref.id,
                        "like_name": ref.name,
                        "similarity": round(n.similarity, 3),
                        "uniprot_id": enzyme.uniprot_id,
                        "symbol": symbol,
                        "ec_codes": ref.ec_codes,
                    },
                )
        out.extend(sorted(best.values(), key=lambda p: (-p.score, p.value))[:per_reaction])
    return out


def evaluate_similarity(
    references: list[ReactionChemistry], sample: int = 300, min_cases: int = MIN_BENCHMARK_CASES
) -> list[Metric]:
    """Hide the enzymes of some reactions that have them, and see if the method finds them again.

    Every Nth reaction with an enzyme is held out, the index is built from the rest, and the
    method is scored on whether a real enzyme of that reaction comes back.
    """
    known = [r for r in references if r.enzymes and r.fingerprint()]
    if len(known) < min_cases:
        return []
    step = max(1, len(known) // sample)
    held = {r.id for r in known[::step]}
    cases = [r for r in known if r.id in held]
    rest = [r for r in known if r.id not in held]
    predictions: dict[str, list[Prediction]] = {}
    for p in enzymes_by_similarity(cases, rest):
        predictions.setdefault(p.reaction_id or "", []).append(p)
    # The same chemistry in another compartment is the easy case and inflates every number, so
    # score the hard case too: only reactions that are similar without being the same.
    novel: dict[str, list[Prediction]] = {}
    for p in enzymes_by_similarity(cases, rest, max_similarity=NEAR_IDENTICAL):
        novel.setdefault(p.reaction_id or "", []).append(p)

    answered = [r for r in cases if predictions.get(r.id)]
    truth = {r.id: {(e.symbol or e.gene_id) for e in r.enzymes} for r in cases}
    hits = [r for r in answered if any(p.value in truth[r.id] for p in predictions[r.id])]
    top = [r for r in answered if predictions[r.id][0].value in truth[r.id]]
    # Family-level accuracy: the reaction it matched does the same kind of chemistry (EC x.y.z).
    with_ec = [r for r in answered if r.ec_codes and predictions[r.id][0].detail.get("ec_codes")]
    family = [
        r
        for r in with_ec
        if {_ec_class(e) for e in r.ec_codes}
        & {_ec_class(str(e)) for e in predictions[r.id][0].detail.get("ec_codes") or []}
    ]
    novel_answered = [r for r in cases if novel.get(r.id)]
    novel_hits = [r for r in novel_answered if any(p.value in truth[r.id] for p in novel[r.id])]
    return [
        Metric(
            REACTION_SIMILARITY,
            "coverage",
            len(answered) / len(cases),
            len(cases),
            f"{len(answered)} of {len(cases)} reactions with a known enzyme had a chemically similar "
            "reaction to learn from.",
        ),
        Metric(
            REACTION_SIMILARITY,
            "hit_rate",
            (len(hits) / len(answered)) if answered else 0.0,
            len(answered),
            f"{len(hits)} of those {len(answered)} had a real enzyme of the reaction among the (up to "
            f"{MAX_ENZYMES_PER_REACTION}) suggestions.",
        ),
        Metric(
            REACTION_SIMILARITY,
            "top_hit_rate",
            (len(top) / len(answered)) if answered else 0.0,
            len(answered),
            f"{len(top)} had one as the first suggestion.",
        ),
        Metric(
            REACTION_SIMILARITY,
            "hit_rate_without_twins",
            (len(novel_hits) / len(novel_answered)) if novel_answered else 0.0,
            len(novel_answered),
            f"Harder test: with reactions of identical chemistry (the same reaction in another compartment) "
            f"thrown out, {len(novel_hits)} of {len(novel_answered)} still had a real enzyme suggested.",
        ),
        Metric(
            REACTION_SIMILARITY,
            "ec_class_match",
            (len(family) / len(with_ec)) if with_ec else 0.0,
            len(with_ec),
            f"{len(family)} of {len(with_ec)} were matched to a reaction doing the same kind of chemistry "
            "(the first three digits of the EC number), even where the gene itself was different.",
        ),
    ]


# ------------------------------------------------------------------ measuring a method


@dataclass
class Metric:
    method: str
    metric: str
    value: float
    sample: int
    detail: str = ""


def evaluate_citations(reactions: list[ReactionFacts], activities: dict[str, list[Activity]]) -> list[Metric]:
    """Run citation_hint over reactions that already have citations, and score it against them.

    Held-out answers are the PubMed ids Human-GEM records for the reaction; the method never
    looks at them. A proposed paper that isn't among them isn't necessarily wrong (Human-GEM
    cites one or two papers per reaction, not every paper), so treat the hit rate as a floor.
    """
    cases = [r for r in reactions if r.known_pmids]
    if not cases:
        return []
    by_reaction: dict[str, list[Prediction]] = {}
    for p in citation_hints(cases, activities):
        by_reaction.setdefault(p.reaction_id or "", []).append(p)

    answered = [r for r in cases if by_reaction.get(r.id)]
    hits = [r for r in answered if any(p.value in r.known_pmids for p in by_reaction[r.id])]
    top_hits = [r for r in answered if by_reaction[r.id][0].value in r.known_pmids]
    proposed = sum(len(v) for v in by_reaction.values())
    correct = sum(1 for r in answered for p in by_reaction[r.id] if p.value in r.known_pmids)
    return [
        Metric(
            CITATION_HINT,
            "coverage",
            len(answered) / len(cases),
            len(cases),
            f"{len(answered)} of {len(cases)} reactions with a known citation got at least one suggestion.",
        ),
        Metric(
            CITATION_HINT,
            "hit_rate",
            (len(hits) / len(answered)) if answered else 0.0,
            len(answered),
            f"{len(hits)} of those {len(answered)} had the recorded paper among the (up to "
            f"{MAX_CITATIONS_PER_REACTION}) suggestions.",
        ),
        Metric(
            CITATION_HINT,
            "top_hit_rate",
            (len(top_hits) / len(answered)) if answered else 0.0,
            len(answered),
            f"{len(top_hits)} had it as the first suggestion.",
        ),
        Metric(
            CITATION_HINT,
            "precision",
            (correct / proposed) if proposed else 0.0,
            proposed,
            f"{correct} of {proposed} suggested papers are ones Human-GEM records for that reaction. "
            "The rest are not necessarily wrong: Human-GEM rarely cites every paper for a reaction.",
        ),
    ]


# ------------------------------------------------------------------ database


def reactions_needing_citations(conn: psycopg.Connection) -> list[ReactionFacts]:
    """Reactions filed as 'needs a citation', with the genes the model assigns to them."""
    return _reactions(
        conn,
        """SELECT r.id, r.name, r.rhea_id, r.ec_codes FROM reaction r
           JOIN gap g ON g.reaction_id = r.id AND g.gap_type = 'unsupported_reaction'""",
    )


def reactions_with_citations(conn: psycopg.Connection, limit: int = 2000) -> list[ReactionFacts]:
    """The held-out set: reactions that do have a recorded paper, with those papers attached."""
    out = _reactions(
        conn,
        """SELECT r.id, r.name, r.rhea_id, r.ec_codes FROM reaction r
           WHERE EXISTS (SELECT 1 FROM claim c JOIN evidence e ON e.claim_id = c.id
                         WHERE c.reaction_id = r.id AND c.status = 'accepted' AND e.kind = 'pmid')
           ORDER BY r.id LIMIT %s""",
        (limit,),
    )
    with conn.cursor() as cur:
        cur.execute(
            """SELECT c.reaction_id, e.ref FROM claim c JOIN evidence e ON e.claim_id = c.id
               WHERE c.status = 'accepted' AND e.kind = 'pmid' AND c.reaction_id = ANY(%s)""",
            ([r.id for r in out],),
        )
        known: dict[str, set[str]] = {}
        for rid, ref in cur.fetchall():
            known.setdefault(rid, set()).add(ref)
    conn.commit()
    for r in out:
        r.known_pmids = known.get(r.id, set())
    return out


def _reactions(conn: psycopg.Connection, sql: str, params: tuple = ()) -> list[ReactionFacts]:
    with conn.cursor() as cur:
        cur.execute(sql, params)
        rows = {rid: ReactionFacts(rid, name, rhea, list(ecs or [])) for rid, name, rhea, ecs in cur.fetchall()}
        if rows:
            cur.execute(
                """SELECT c.reaction_id, g.id, g.symbol, g.uniprot_id
                   FROM claim c JOIN gene g ON g.id = c.gene_id
                   WHERE c.predicate = 'catalyzed_by' AND c.status = 'accepted'
                     AND c.reaction_id = ANY(%s)""",
                (list(rows),),
            )
            for rid, gid, symbol, acc in cur.fetchall():
                rows[rid].enzymes.append(Enzyme(gid, symbol, acc))
    conn.commit()
    return list(rows.values())


def gap_reaction_ids(conn: psycopg.Connection, gap_type: str) -> set[str]:
    with conn.cursor() as cur:
        cur.execute("SELECT reaction_id FROM gap WHERE gap_type = %s AND reaction_id IS NOT NULL", (gap_type,))
        out = {rid for (rid,) in cur.fetchall()}
    conn.commit()
    return out


def reaction_chemistry(conn: psycopg.Connection, only_orphans: bool = False) -> list[ReactionChemistry]:
    """Reactions as chemistry: the SMILES on each side, plus the enzymes the model assigns."""
    where = (
        "JOIN gap g ON g.reaction_id = r.id AND g.gap_type = 'orphan_reaction'"
        if only_orphans
        else "JOIN reaction_kind k ON k.reaction_id = r.id AND k.kind = 'metabolic'"
    )
    with conn.cursor() as cur:
        cur.execute(f"SELECT r.id, r.name, r.ec_codes FROM reaction r {where}")
        rows = {rid: ReactionChemistry(rid, name, ec_codes=list(ecs or [])) for rid, name, ecs in cur.fetchall()}
        if not rows:
            return []
        cur.execute(
            """SELECT p.reaction_id, p.stoichiometry < 0 AS is_substrate, m.smiles
               FROM reaction_participant p JOIN molecule m ON m.id = p.molecule_id
               WHERE m.smiles IS NOT NULL AND p.reaction_id = ANY(%s)""",
            (list(rows),),
        )
        for rid, is_substrate, smiles in cur.fetchall():
            side = rows[rid].substrates if is_substrate else rows[rid].products
            side.append(smiles)
        cur.execute(
            """SELECT c.reaction_id, g.id, g.symbol, g.uniprot_id
               FROM claim c JOIN gene g ON g.id = c.gene_id
               WHERE c.predicate = 'catalyzed_by' AND c.status = 'accepted' AND c.reaction_id = ANY(%s)""",
            (list(rows),),
        )
        for rid, gid, symbol, acc in cur.fetchall():
            rows[rid].enzymes.append(Enzyme(gid, symbol, acc))
    conn.commit()
    return list(rows.values())


def load_predictions(conn: psycopg.Connection, method: str, predictions: list[Prediction], version: str | None) -> int:
    """Replace one method's predictions. Each method stands alone, so one failing leaves the rest."""
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("DELETE FROM prediction WHERE method = %s", (method,))
        if predictions:
            with cur.copy(
                """COPY prediction (method, gap_type, reaction_id, molecule_id, compartment_id, suggests,
                                    value, gene_id, label, why, score, detail, source_version) FROM STDIN"""
            ) as copy:
                for p in predictions:
                    copy.write_row(
                        (
                            p.method,
                            p.gap_type,
                            p.reaction_id,
                            p.molecule_id,
                            p.compartment_id,
                            p.suggests,
                            p.value,
                            p.gene_id,
                            p.label,
                            p.why,
                            p.score,
                            Jsonb(p.detail),
                            version,
                        )
                    )
    log.info(
        "%s: %d predictions on %d gaps",
        method,
        len(predictions),
        len({(p.reaction_id, p.molecule_id, p.compartment_id) for p in predictions}),
    )
    return len(predictions)


def load_metrics(conn: psycopg.Connection, metrics: list[Metric]) -> None:
    with conn.transaction(), conn.cursor() as cur:
        for m in metrics:
            cur.execute(
                """INSERT INTO prediction_benchmark (method, metric, value, sample, detail, run_at)
                   VALUES (%s, %s, %s, %s, %s, now())
                   ON CONFLICT (method, metric)
                   DO UPDATE SET value = EXCLUDED.value, sample = EXCLUDED.sample,
                                 detail = EXCLUDED.detail, run_at = now()""",
                (m.method, m.metric, m.value, m.sample, m.detail),
            )
    for m in metrics:
        log.info("%s %s: %.2f over %d cases", m.method, m.metric, m.value, m.sample)


# ------------------------------------------------------------------ running


def uniprot_activities(cache: Path, refresh: bool = False) -> dict[str, list[Activity]]:
    """UniProt's catalytic-activity annotations for reviewed human proteins, by accession."""
    path = download(enrich.UNIPROT_URL, cache / "uniprot-human.tsv.gz", refresh)
    proteins = enrich.parse_uniprot(path)
    return {p.accession: p.activities for p in proteins if p.activities}


def run_all(
    conn: psycopg.Connection,
    cache: Path,
    only: set[str] | None = None,
    refresh: bool = False,
    benchmark: bool = True,
    reconnect: Callable[[], psycopg.Connection] | None = None,
) -> None:
    """Download first, then predict: downloads take minutes and Neon drops idle connections."""
    want = only or set(METHODS)
    activities = uniprot_activities(cache, refresh) if CITATION_HINT in want else {}

    opened = None
    if not is_alive(conn):
        if reconnect is None:
            raise RuntimeError("The database connection was dropped during downloads")
        log.info("Database connection was dropped; reconnecting")
        conn = opened = reconnect()
    try:
        if CITATION_HINT in want:
            load_predictions(conn, CITATION_HINT, citation_hints(reactions_needing_citations(conn), activities), None)
            if benchmark:
                load_metrics(conn, evaluate_citations(reactions_with_citations(conn), activities))
        if REACTION_SIMILARITY in want:
            everything = reaction_chemistry(conn)
            orphan_ids = gap_reaction_ids(conn, "orphan_reaction")
            orphans = [r for r in everything if r.id in orphan_ids]
            load_predictions(conn, REACTION_SIMILARITY, enzymes_by_similarity(orphans, everything), None)
            if benchmark:
                load_metrics(conn, evaluate_similarity(everything))
    finally:
        if opened is not None:
            opened.close()
