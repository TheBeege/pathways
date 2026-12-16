"""Pathway summaries and main routes from Reactome (CC0).

Human-GEM groups reactions into subsystems ("Glycolysis / Gluconeogenesis") but has no text
about them. Reactome has a short expert-written "summation" for each of its pathways. We:

1. match each Human-GEM pathway to the Reactome pathway that shares the most enzyme genes
   (Dice overlap of the two gene sets, using the gene → Reactome links the `reactome` enrich step
   already stored in xref_pathway);
2. download that Reactome pathway's summation and store it in pathway_summary, with a link back;
3. seed the pathway's "main route": reactions whose enzymes are in the matched Reactome pathway
   and whose main metabolites (cofactors left out) mostly appear in it too. That drops side
   reactions that happen to share an enzyme (aldolase on sedoheptulose bisphosphate) and ones
   Reactome puts elsewhere (ethanol, acetate). Curators can add or remove steps on the site;
   their edits are kept across syncs.

Runs after the `reactome` step of `pathways-import enrich`.
"""

from __future__ import annotations

import html
import json
import logging
import re
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import psycopg

log = logging.getLogger(__name__)

CONTENT_URL = "https://reactome.org/ContentService/data/query/{}"
RELATION_URL = "https://reactome.org/download/current/ReactomePathwaysRelation.txt"
# Reactome's top-level "Metabolism" pathway. Only its sub-pathways are candidates: signalling or
# protein-import pathways can share many enzymes with a metabolic pathway without describing it.
METABOLISM = "R-HSA-1430728"
DETAIL_URL = "https://reactome.org/content/detail/{}"

MIN_SHARED_GENES = 3
MIN_DICE = 0.2
# Share of a reaction's main metabolites that must be in the Reactome pathway.
MIN_METABOLITE_SHARE = 0.5
# Fewer main-route steps than this isn't a route; leave the pathway without one.
MIN_ROUTE_STEPS = 3

# Cofactors, ions and other "currency" molecules that say nothing about which route a reaction is on.
CURRENCY = {
    "h2o", "h+", "atp", "adp", "amp", "nad+", "nadh", "nadp+", "nadph", "fad", "fadh2", "coa",
    "co2", "o2", "pi", "ppi", "gtp", "gdp", "gmp", "utp", "udp", "ump", "ctp", "cdp", "cmp",
    "nh3", "nh4+", "hco3-", "h2o2", "na+", "k+", "cl-", "fe2+", "fe3+", "ca2+", "mg2+",
    "acetyl-coa", "ubiquinone", "ubiquinol", "fmn", "fmnh2",
}  # fmt: skip


class FetchFailed(Exception):
    """Reactome didn't answer (as opposed to answering that it has no such pathway)."""


# After this many pathways in a row fail every attempt, Reactome is down: stop asking and keep the
# summaries already stored. (On 2026-12-15 it returned 503 for over an hour, the sync spent that
# hour retrying, and every pathway lost its summary.)
MAX_CONSECUTIVE_FAILURES = 3


@dataclass
class Match:
    pathway_id: str
    reactome_id: str
    reactome_name: str
    shared: int
    dice: float


def best_matches(
    pathway_genes: dict[str, set[str]], reactome_genes: dict[str, set[str]], names: dict[str, str]
) -> dict[str, Match]:
    """Best Reactome pathway per pathway, by Dice overlap of enzyme genes. Ties go to more shared genes."""
    by_gene: dict[str, set[str]] = {}
    for rid, genes in reactome_genes.items():
        for g in genes:
            by_gene.setdefault(g, set()).add(rid)
    out: dict[str, Match] = {}
    for pid, genes in pathway_genes.items():
        if not genes:
            continue
        shared: dict[str, int] = {}
        for g in genes:
            for rid in by_gene.get(g, ()):
                shared[rid] = shared.get(rid, 0) + 1
        best: Match | None = None
        for rid, n in shared.items():
            if n < MIN_SHARED_GENES:
                continue
            dice = 2 * n / (len(genes) + len(reactome_genes[rid]))
            if dice < MIN_DICE:
                continue
            cand = Match(pid, rid, names.get(rid, rid), n, round(dice, 3))
            if best is None or (cand.dice, cand.shared, -len(rid)) > (best.dice, best.shared, -len(best.reactome_id)):
                best = cand
        if best:
            out[pid] = best
    return out


def main_route(
    reactions: dict[str, tuple[set[str], set[str]]],
    reactome_genes: set[str],
    reactome_molecules: set[str],
) -> list[str]:
    """Reaction ids on the main route.

    reactions: reaction id → (enzyme gene ids, main molecule ids with cofactors already removed).
    A reaction is on the route if one of its enzymes is in the Reactome pathway and, when Reactome
    lists metabolites for that pathway, at least half of its main molecules are among them.
    """
    by_gene = [rid for rid, (genes, _) in reactions.items() if genes & reactome_genes]
    if not reactome_molecules:
        return sorted(by_gene)
    keep = []
    for rid in by_gene:
        mols = reactions[rid][1]
        if not mols or len(mols & reactome_molecules) / len(mols) >= MIN_METABOLITE_SHARE:
            keep.append(rid)
    # Human-GEM and Reactome often use different ChEBI ids for the same molecule (acid vs anion),
    # so the metabolite check can wrongly drop most steps. Then trust the enzymes alone.
    if len(keep) < max(MIN_ROUTE_STEPS, len(by_gene) // 2):
        return sorted(by_gene)
    return sorted(keep)


def parse_relations(path: Path) -> dict[str, set[str]]:
    """Parent pathway → child pathways, from ReactomePathwaysRelation.txt (human only)."""
    children: dict[str, set[str]] = {}
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) == 2 and parts[0].startswith("R-HSA-"):
                children.setdefault(parts[0], set()).add(parts[1])
    return children


def descendants(children: dict[str, set[str]], root: str) -> set[str]:
    out: set[str] = set()
    todo = [root]
    while todo:
        for c in children.get(todo.pop(), ()):
            if c not in out:
                out.add(c)
                todo.append(c)
    return out


_TAG = re.compile(r"<[^>]+>")


def clean_text(raw: str) -> str:
    """Reactome summations are HTML fragments. Keep paragraphs, drop tags and entities."""
    s = re.sub(r"(?i)<\s*br\s*/?>|</\s*p\s*>", "\n\n", raw)
    s = html.unescape(_TAG.sub("", s))
    paras = [re.sub(r"[ \t\r\f\v]+", " ", p).strip() for p in re.split(r"\n\s*\n", s)]
    return "\n\n".join(p for p in paras if p)


def parse_summation(payload: dict) -> str | None:
    """Summation text from a ContentService /data/query/{id} response."""
    parts = []
    for item in payload.get("summation") or []:
        if isinstance(item, dict):
            t = item.get("text") or item.get("displayName")
            if t:
                parts.append(clean_text(t))
    text = "\n\n".join(p for p in parts if p)
    return text or None


def fetch_summation(stid: str, cache: Path, refresh: bool = False, attempts: int = 5) -> dict | None:
    """The Reactome record for one pathway, cached as JSON. None if Reactome doesn't have it.

    Raises FetchFailed when Reactome doesn't answer after every attempt."""
    dest = cache / f"{stid}.json"
    if dest.exists() and not refresh:
        return json.loads(dest.read_text())
    cache.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, attempts + 1):
        try:
            req = urllib.request.Request(
                CONTENT_URL.format(stid), headers={"User-Agent": "pathways-importer", "Accept": "application/json"}
            )
            with urllib.request.urlopen(req, timeout=60) as res:
                payload = json.loads(res.read())
            dest.write_text(json.dumps(payload))
            return payload
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            log.warning("Reactome %s: HTTP %s (attempt %d)", stid, exc.code, attempt)
        except (OSError, ValueError) as exc:
            log.warning("Reactome %s: %s (attempt %d)", stid, exc, attempt)
        # Reactome's ContentService returns 503 in bursts; back off well past them.
        if attempt < attempts:
            time.sleep(10 * attempt)
    raise FetchFailed(stid)


def metabolism_pathways(cache: Path, refresh: bool = False) -> set[str]:
    """Every Reactome pathway under Metabolism, or an empty set (no filter) if the download fails."""
    from pathways_import.enrich import download

    try:
        path = download(RELATION_URL, cache / "ReactomePathwaysRelation.txt", refresh)
    except Exception:  # noqa: BLE001
        log.warning("Couldn't download the Reactome pathway hierarchy; matching against all pathways")
        return set()
    return descendants(parse_relations(path), METABOLISM)


# ------------------------------------------------------------------ database


def read_inputs(conn: psycopg.Connection):
    """Gene sets per pathway and per Reactome pathway, and each pathway's reactions."""
    pathway_genes: dict[str, set[str]] = {}
    reactions: dict[str, dict[str, tuple[set[str], set[str]]]] = {}
    with conn.cursor() as cur:
        cur.execute(
            """SELECT pr.pathway_id, pr.reaction_id, c.gene_id
               FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
               LEFT JOIN claim c ON c.reaction_id = pr.reaction_id
                    AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
               WHERE p.kind = 'metabolic'"""
        )
        for pid, rid, gid in cur.fetchall():
            entry = reactions.setdefault(pid, {}).setdefault(rid, (set(), set()))
            if gid:
                entry[0].add(gid)
                pathway_genes.setdefault(pid, set()).add(gid)
        cur.execute(
            """SELECT pr.pathway_id, pr.reaction_id, rp.molecule_id, m.name
               FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
               JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
               JOIN molecule m ON m.id = rp.molecule_id
               WHERE p.kind = 'metabolic'"""
        )
        for pid, rid, mid, name in cur.fetchall():
            if (name or "").strip().lower() in CURRENCY:
                continue
            reactions[pid].setdefault(rid, (set(), set()))[1].add(mid)
        cur.execute("SELECT entity_kind, entity_id, pathway_id, name FROM xref_pathway WHERE source_id = 'reactome'")
        r_genes: dict[str, set[str]] = {}
        r_mols: dict[str, set[str]] = {}
        names: dict[str, str] = {}
        for kind, eid, rid, name in cur.fetchall():
            (r_genes if kind == "gene" else r_mols).setdefault(rid, set()).add(eid)
            names[rid] = name
    return pathway_genes, reactions, r_genes, r_mols, names


def load(
    conn: psycopg.Connection,
    summaries: dict[str, tuple[Match, str]],
    routes: dict[str, list[str]],
    keep: set[str] = frozenset(),  # type: ignore[assignment]
) -> None:
    """Replace the Reactome summaries and route steps. Pathways in `keep` (no fresh summary this
    time) keep the one they already have."""
    with conn.transaction(), conn.cursor() as cur:
        cur.execute(
            "DELETE FROM pathway_summary WHERE source_id = 'reactome' AND NOT (pathway_id = ANY(%s))",
            (sorted(keep),),
        )
        for pid, (m, text) in summaries.items():
            cur.execute(
                """INSERT INTO pathway_summary
                     (pathway_id, source_id, source_pathway_id, source_pathway_name, text, url)
                   VALUES (%s, 'reactome', %s, %s, %s, %s)""",
                (pid, m.reactome_id, m.reactome_name, text, DETAIL_URL.format(m.reactome_id)),
            )
        cur.execute("DELETE FROM pathway_route_step WHERE origin = 'reactome'")
        for pid, steps in routes.items():
            for rid in steps:
                cur.execute(
                    """INSERT INTO pathway_route_step (pathway_id, reaction_id, on_route, origin)
                       VALUES (%s, %s, true, 'reactome') ON CONFLICT (pathway_id, reaction_id) DO NOTHING""",
                    (pid, rid),
                )


def apply_review(
    matches: dict[str, Match],
    pathway_genes: dict[str, set[str]],
    reactome_genes: dict[str, set[str]],
    names: dict[str, str],
    reviewed: dict[str, str | None],
) -> dict[str, Match]:
    """Swap in reviewed matches: drop rejected ones, replace corrected ones. Unreviewed ones stay
    (for the main route) but get no summary."""
    out: dict[str, Match] = {}
    for pid in set(matches) | {p for p, r in reviewed.items() if r}:
        if pid in reviewed:
            rid = reviewed[pid]
            if rid is None or rid not in reactome_genes or pid not in pathway_genes:
                continue
            if pid in matches and matches[pid].reactome_id == rid:
                out[pid] = matches[pid]
                continue
            genes, theirs = pathway_genes[pid], reactome_genes[rid]
            n = len(genes & theirs)
            out[pid] = Match(pid, rid, names.get(rid, rid), n, round(2 * n / (len(genes) + len(theirs)), 3))
        else:
            out[pid] = matches[pid]
    return out


def run(
    conn: psycopg.Connection,
    cache: Path,
    refresh: bool = False,
    fetch: Callable[[str, Path, bool], dict | None] = fetch_summation,
    live: Callable[[], psycopg.Connection] | None = None,
    metabolism: set[str] | None = None,
    reviewed: dict[str, str | None] | None = None,
) -> tuple[int, int]:
    """Match, fetch and store. Returns (pathways with a summary, pathways with a main route)."""
    if reviewed is None:
        from pathways_import.reactome_matches import REVIEWED as reviewed
    pathway_genes, reactions, r_genes, r_mols, names = read_inputs(conn)
    conn.commit()
    if not r_genes:
        raise RuntimeError("No Reactome gene links yet; run `pathways-import enrich --only reactome` first.")
    if metabolism is None:
        metabolism = metabolism_pathways(cache, refresh)
    if metabolism:
        r_genes = {rid: genes for rid, genes in r_genes.items() if rid in metabolism}
    matches = apply_review(best_matches(pathway_genes, r_genes, names), pathway_genes, r_genes, names, reviewed)
    # Only reviewed matches get a summary; see reactome_matches.py.
    with_summary = {pid: m for pid, m in matches.items() if reviewed.get(pid) == m.reactome_id}

    routes: dict[str, list[str]] = {}
    for pid, m in matches.items():
        steps = main_route(reactions.get(pid, {}), r_genes[m.reactome_id], r_mols.get(m.reactome_id, set()))
        if len(steps) >= MIN_ROUTE_STEPS:
            routes[pid] = steps

    # Several pathways can match the same Reactome pathway; fetch each once. Minutes of HTTP calls
    # happen before the write transaction, so a dropped connection costs nothing (see enrich.run_all).
    texts: dict[str, str | None] = {}
    failed: set[str] = set()
    in_a_row = 0
    for rid in sorted({m.reactome_id for m in with_summary.values()}):
        if in_a_row >= MAX_CONSECUTIVE_FAILURES:
            failed.add(rid)
            continue
        try:
            payload = fetch(rid, cache, refresh)
            in_a_row = 0
        except FetchFailed:
            failed.add(rid)
            in_a_row += 1
            if in_a_row == MAX_CONSECUTIVE_FAILURES:
                log.warning("Reactome isn't answering; keeping the stored summaries for the remaining pathways")
            continue
        texts[rid] = parse_summation(payload) if payload else None
        time.sleep(0.1)
    summaries = {pid: (m, texts[m.reactome_id]) for pid, m in with_summary.items() if texts.get(m.reactome_id)}
    # Any reviewed pathway that didn't get a fresh summary this run (Reactome didn't answer, had no
    # record, or returned no text) keeps the one it has: skip it rather than delete it. Only a
    # pathway whose match was rejected or dropped from the review loses its summary.
    keep = {pid for pid in with_summary if pid not in summaries}

    load(live() if live else conn, summaries, routes, keep)
    for pid in sorted(matches):
        m = matches[pid]
        state = (
            "summary" if pid in summaries
            else "kept old summary" if pid in keep and m.reactome_id in failed
            else "no new text, kept old summary" if pid in keep
            else "not reviewed, no summary" if pid not in reviewed
            else "no summary"
        )  # fmt: skip
        log.info(
            "  %s -> %s %s (%d shared genes, dice %.2f): %s, main route %d of %d reactions",
            pid, m.reactome_id, m.reactome_name, m.shared, m.dice,
            state, len(routes.get(pid, [])), len(reactions.get(pid, {})),
        )  # fmt: skip
    log.info(
        "Summaries: %d of %d metabolic pathways matched a Reactome pathway; %d have a new summary, "
        "%d kept their old one (no fresh text from Reactome), %d a main route",
        len(matches), len(reactions), len(summaries), len(keep), len(routes),
    )  # fmt: skip
    return len(summaries), len(routes)
