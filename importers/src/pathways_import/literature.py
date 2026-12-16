"""Literature crawler: search Europe PMC for papers that could close a gap, have Claude read each
abstract, and file the promising ones as contributions in the review queue.

Nothing it finds is applied directly. Suggestions are ordinary submissions from the
'bot:literature' user, marked as machine-suggested, and need the same human approval as any
other contribution.
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Protocol

import psycopg

log = logging.getLogger(__name__)

EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
BOT_USER = "bot:literature"
DEFAULT_MODEL = "claude-opus-5-5"
SEARCHABLE = ("orphan_reaction", "unsupported_reaction")

# Cofactors and ions say nothing about which reaction a paper is about.
CURRENCY = {
    "h2o",
    "h+",
    "atp",
    "adp",
    "amp",
    "nad+",
    "nadh",
    "nadp+",
    "nadph",
    "fad",
    "fadh2",
    "coa",
    "co2",
    "o2",
    "pi",
    "ppi",
    "gtp",
    "gdp",
    "utp",
    "udp",
    "ctp",
    "cdp",
    "h2o2",
    "nh3",
    "na+",
    "k+",
    "cl-",
    "fe2+",
    "fe3+",
    "hco3-",
    "acetyl-coa",
    "ump",
    "gmp",
    "cmp",
    "sam",
    "sah",
    "s-adenosyl-l-methionine",
    "s-adenosyl-l-homocysteine",
}


@dataclass
class Gap:
    gap_type: str
    reaction_id: str
    reaction_name: str
    equation: str
    ec_codes: list[str]
    genes: list[str]  # known enzyme gene symbols (for unsupported reactions)
    substrates: list[str]
    products: list[str]

    @property
    def key(self) -> str:
        return f"{self.gap_type}:{self.reaction_id}"


@dataclass
class Paper:
    pmid: str | None
    doi: str | None
    title: str
    abstract: str
    year: str | None = None


@dataclass
class Verdict:
    supports: bool
    confidence: float
    gene_symbol: str | None = None
    quote: str = ""
    reason: str = ""


@dataclass
class RunStats:
    gaps: int = 0
    papers: int = 0
    judged: int = 0
    suggestions: int = 0
    skipped: list[str] = field(default_factory=list)
    errors: int = 0


# A few failures in a row means the model API itself is down or the key is wrong: stop the run.
MAX_CONSECUTIVE_ERRORS = 3


class Extractor(Protocol):
    def judge(self, gap: Gap, paper: Paper) -> Verdict | None: ...


def _main_names(names: list[str], n: int = 2) -> list[str]:
    return [x for x in names if x.lower() not in CURRENCY][:n]


def build_query(gap: Gap) -> str | None:
    """A Europe PMC query for papers about this reaction in humans."""
    chem = _main_names(gap.substrates) + _main_names(gap.products)
    quote = lambda s: '"' + s.replace('"', "") + '"'  # noqa: E731
    parts: list[str] = []
    if gap.gap_type == "unsupported_reaction" and gap.genes:
        parts.append("(" + " OR ".join(quote(g) for g in gap.genes[:6]) + ")")
        if chem:
            parts.append("(" + " OR ".join(quote(c) for c in chem) + ")")
    elif gap.gap_type == "orphan_reaction":
        if gap.ec_codes:
            parts.append("(" + " OR ".join(quote(f"EC {e}") for e in gap.ec_codes[:3]) + ")")
        if len(chem) >= 2:
            parts.append("(" + " AND ".join(quote(c) for c in chem[:3]) + ")")
        elif chem and not gap.ec_codes:
            return None  # one metabolite name alone is far too broad
    if not parts:
        return None
    parts.append('(human OR "Homo sapiens" OR patient*)')
    parts.append("HAS_ABSTRACT:y")
    return " AND ".join(parts)


def search_europe_pmc(query: str, page_size: int = 8, timeout: float = 30) -> list[Paper]:
    params = urllib.parse.urlencode(
        {"query": query, "format": "json", "resultType": "core", "pageSize": page_size, "sort": "RELEVANCE"}
    )
    req = urllib.request.Request(f"{EUROPE_PMC}?{params}", headers={"User-Agent": "pathways-literature-crawler"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        data = json.load(res)
    return parse_europe_pmc(data)


def parse_europe_pmc(data: dict) -> list[Paper]:
    papers = []
    for r in data.get("resultList", {}).get("result", []):
        abstract = (r.get("abstractText") or "").strip()
        if not abstract:
            continue
        papers.append(
            Paper(
                pmid=r.get("pmid"),
                doi=r.get("doi"),
                title=r.get("title") or "",
                abstract=abstract,
                year=r.get("pubYear"),
            )
        )
    return papers


VERDICT_SCHEMA = {
    "type": "object",
    "properties": {
        "supports": {
            "type": "boolean",
            "description": "True only if the abstract itself reports experimental evidence for the specific claim.",
        },
        "gene_symbol": {
            "type": ["string", "null"],
            "description": "HGNC symbol of the human gene whose product catalyzes the reaction, if named.",
        },
        "confidence": {"type": "number", "description": "0 to 1."},
        "quote": {"type": "string", "description": "The sentence from the abstract that supports the claim, verbatim."},
        "reason": {"type": "string", "description": "One sentence a reviewer can check quickly."},
    },
    "required": ["supports", "gene_symbol", "confidence", "quote", "reason"],
    "additionalProperties": False,
}

SYSTEM_PROMPT = """You help curate a database of human metabolism. You read one paper abstract and decide \
whether it gives direct evidence for one specific claim about one reaction. Reviewers will check your \
answer against the paper, so be strict and literal.

Count as evidence: activity of the purified or recombinant human enzyme on these substrates; loss of \
the reaction when the human gene is knocked out, silenced or mutated (including patients); isotope tracing \
in human cells or tissue. Do not count: other species alone, sequence similarity or prediction, expression \
data alone, or a different reaction that only shares a metabolite. If the abstract is about a related but \
different reaction, answer supports=false.

The quote must be copied exactly from the abstract. Confidence is how sure you are that a careful \
biochemist reading the abstract would agree."""


def claim_text(gap: Gap) -> str:
    ec = f" (EC {', '.join(gap.ec_codes)})" if gap.ec_codes else ""
    if gap.gap_type == "orphan_reaction":
        return (
            f"A specific human gene encodes the enzyme that catalyzes this reaction{ec}: {gap.equation}. "
            "If the abstract shows this, give that gene's HGNC symbol."
        )
    genes = ", ".join(gap.genes[:6])
    return (
        f"This reaction occurs in humans, catalyzed by the product of {genes}{ec}: {gap.equation}. "
        "Set gene_symbol to the gene the abstract shows doing it."
    )


class ClaudeExtractor:
    """Judges abstracts with Claude, using structured outputs so the answer is always valid JSON."""

    def __init__(self, model: str = DEFAULT_MODEL, client=None):
        if client is None:
            import anthropic  # optional dependency: pip install 'pathways-import[llm]'

            client = anthropic.Anthropic()  # ANTHROPIC_API_KEY, or an `ant auth login` profile
        self.client = client
        self.model = model

    def judge(self, gap: Gap, paper: Paper) -> Verdict | None:
        user = (
            f"Claim: {claim_text(gap)}\n\n"
            f"Paper title: {paper.title}\n"
            f"Year: {paper.year or 'unknown'}\n"
            f"Abstract:\n{paper.abstract}"
        )
        response = self.client.beta.messages.create(
            model=self.model,
            max_tokens=4000,
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": user}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": VERDICT_SCHEMA}},
            # If a safety classifier declines, retry on a fallback model inside the same call.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
        if response.stop_reason == "refusal":
            log.warning("Model declined to judge PMID %s", paper.pmid)
            return None
        text = next((b.text for b in response.content if b.type == "text"), None)
        if not text:
            return None
        data = json.loads(text)
        return Verdict(
            supports=bool(data["supports"]),
            confidence=max(0.0, min(1.0, float(data["confidence"]))),
            gene_symbol=data.get("gene_symbol") or None,
            quote=str(data.get("quote") or "")[:1000],
            reason=str(data.get("reason") or "")[:1000],
        )


def select_gaps(
    conn: psycopg.Connection, limit: int, types: tuple[str, ...] = SEARCHABLE, recheck_days: int = 90
) -> list[Gap]:
    """Gaps that are searchable, have no open contribution, and haven't been searched recently."""
    rows = conn.execute(
        """
        SELECT g.gap_type, r.id, r.name, r.ec_codes,
               COALESCE((SELECT array_agg(DISTINCT ge.symbol) FROM claim c JOIN gene ge ON ge.id = c.gene_id
                         WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
                           AND ge.symbol IS NOT NULL), '{}') AS genes,
               COALESCE((SELECT array_agg(m.name ORDER BY rp.stoichiometry) FROM reaction_participant rp
                         JOIN molecule m ON m.id = rp.molecule_id
                         WHERE rp.reaction_id = r.id AND rp.stoichiometry < 0), '{}') AS substrates,
               COALESCE((SELECT array_agg(m.name ORDER BY rp.stoichiometry DESC) FROM reaction_participant rp
                         JOIN molecule m ON m.id = rp.molecule_id
                         WHERE rp.reaction_id = r.id AND rp.stoichiometry > 0), '{}') AS products,
               r.reversible
        FROM gap g
        JOIN reaction r ON r.id = g.reaction_id
        LEFT JOIN literature_search ls ON ls.gap_key = g.gap_type || ':' || g.reaction_id
        WHERE g.gap_type = ANY(%s)
          AND (ls.searched_at IS NULL OR ls.searched_at < now() - make_interval(days => %s))
          AND NOT EXISTS (SELECT 1 FROM submission s WHERE s.reaction_id = r.id AND s.status = 'open')
        ORDER BY ls.searched_at NULLS FIRST,
                 (g.gap_type = 'unsupported_reaction') DESC,  -- quickest wins first
                 cardinality(r.ec_codes) DESC, r.id
        LIMIT %s
        """,
        (list(types), recheck_days, limit),
    ).fetchall()
    gaps = []
    for gap_type, rid, name, ec, genes, subs, prods, reversible in rows:
        arrow = " <=> " if reversible else " => "
        gaps.append(
            Gap(
                gap_type,
                rid,
                name,
                " + ".join(subs) + arrow + " + ".join(prods),
                list(ec or []),
                list(genes),
                list(subs),
                list(prods),
            )
        )
    return gaps


def file_suggestion(conn: psycopg.Connection, gap: Gap, paper: Paper, verdict: Verdict) -> bool:
    """Create a machine-suggested submission. Returns False if it duplicates existing work."""
    gene_id = None
    if gap.gap_type == "orphan_reaction":
        if not verdict.gene_symbol:
            return False
        row = conn.execute("SELECT id FROM gene WHERE lower(symbol) = lower(%s)", (verdict.gene_symbol,)).fetchone()
        if not row:
            log.info("Gene %s from PMID %s is not in the model; skipping", verdict.gene_symbol, paper.pmid)
            return False
        gene_id = row[0]
    kind = "enzyme" if gene_id else "citation"
    citation_kind, citation = ("pmid", paper.pmid) if paper.pmid else ("doi", paper.doi) if paper.doi else (None, None)
    if not citation:
        return False
    dupe = conn.execute(
        """SELECT 1 FROM submission WHERE reaction_id = %s AND status IN ('open', 'accepted')
           AND (citation = %s OR (gene_id IS NOT NULL AND gene_id = %s))""",
        (gap.reaction_id, citation, gene_id),
    ).fetchone()
    if dupe:
        return False
    note = (
        f'Suggested by the literature crawler from "{paper.title}" ({paper.year or "n.d."}). {verdict.reason}'.strip()
    )
    conn.execute(
        """INSERT INTO submission (kind, gap_type, reaction_id, gene_id, citation_kind, citation, note, user_id,
                                   origin, confidence, evidence_quote)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'literature', %s, %s)""",
        (
            kind,
            gap.gap_type,
            gap.reaction_id,
            gene_id,
            citation_kind,
            citation,
            note[:2000],
            BOT_USER,
            verdict.confidence,
            verdict.quote,
        ),
    )
    return True


def run(
    conn: psycopg.Connection,
    extractor: Extractor,
    *,
    gaps: int = 25,
    papers_per_gap: int = 6,
    max_suggestions: int = 20,
    min_confidence: float = 0.75,
    types: tuple[str, ...] = SEARCHABLE,
    search=search_europe_pmc,
    dry_run: bool = False,
    pause: float = 0.3,
) -> RunStats:
    stats = RunStats()
    selected = select_gaps(conn, gaps, types)
    conn.commit()  # don't hold a transaction open across the network calls below
    consecutive_errors = 0
    for gap in selected:
        if stats.suggestions >= max_suggestions:
            break
        stats.gaps += 1
        query = build_query(gap)
        found = 0
        gap_papers = 0
        gap_errors = 0
        if not query:
            stats.skipped.append(gap.key)
        else:
            try:
                papers = search(query, page_size=papers_per_gap)
            except Exception as err:  # network trouble: try the next gap
                log.warning("Europe PMC search failed for %s: %s", gap.key, err)
                continue
            gap_papers = len(papers)
            stats.papers += gap_papers
            for paper in papers:
                try:
                    verdict = extractor.judge(gap, paper)
                except Exception as err:  # one bad answer or API hiccup: try the next paper
                    stats.errors += 1
                    gap_errors += 1
                    consecutive_errors += 1
                    log.warning("Judging PMID %s for %s failed: %s", paper.pmid, gap.key, err)
                    if consecutive_errors >= MAX_CONSECUTIVE_ERRORS:
                        raise RuntimeError(f"{consecutive_errors} judgments failed in a row; stopping") from err
                    continue
                consecutive_errors = 0
                stats.judged += 1
                if not verdict or not verdict.supports or verdict.confidence < min_confidence:
                    continue
                if verdict.quote and verdict.quote[:60].lower() not in paper.abstract.lower():
                    log.info("Quote for PMID %s isn't in the abstract; skipping", paper.pmid)
                    continue
                if dry_run:
                    log.info("Would suggest %s for %s: %s", paper.pmid, gap.key, verdict.reason)
                    found += 1
                elif file_suggestion(conn, gap, paper, verdict):
                    found += 1
                if found:
                    break  # one good paper per gap is enough for review
                time.sleep(pause)
        stats.suggestions += found
        # A gap whose papers couldn't all be judged is searched again next run.
        if not dry_run and not (gap_errors and not found):
            conn.execute(
                """INSERT INTO literature_search (gap_key, papers, suggestions) VALUES (%s, %s, %s)
                   ON CONFLICT (gap_key) DO UPDATE SET searched_at = now(), papers = excluded.papers,
                     suggestions = literature_search.suggestions + excluded.suggestions""",
                (gap.key, gap_papers, found),
            )
            conn.commit()
        time.sleep(pause)
    log.info(
        "Searched %d gaps, read %d abstracts, filed %d suggestions, %d errors",
        stats.gaps,
        stats.judged,
        stats.suggestions,
        stats.errors,
    )
    return stats


def default_extractor(model: str | None = None) -> Extractor:
    return ClaudeExtractor(model or os.environ.get("PATHWAYS_LLM_MODEL", DEFAULT_MODEL))
