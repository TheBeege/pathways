"""Gap quality: bring in what other tools already know about our gaps.

- Human-GEM's own quality control (MACAW dead-end and duplicate tests, mass and charge balance),
  committed by Human-GEM's CI to data/testResults/ for the same version as the model. Dead-end
  flags are grouped into connected clusters, as MACAW does, so one broken pathway reads as one
  problem rather than twenty.
- Human-GEM's development branch: which of our gaps it has already fixed since the release.
- UniProt (reviewed mammalian proteins) and HGNC: human proteins that could catalyze an orphan
  reaction (same Rhea reaction or same complete EC number), and orphan reactions whose enzyme
  humans have lost (a human pseudogene, like CMAH) or never had.

Each part is a pure parse step (tested against fixtures) and one load transaction.
"""

from __future__ import annotations

import csv
import gzip
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import psycopg

from pathways_import import human_gem
from pathways_import.enrich import ShrinkError, download, guard_shrink, rhea_master

log = logging.getLogger(__name__)

QC_BASE = "https://raw.githubusercontent.com/SysBioChalmers/Human-GEM/{ref}/data/testResults/"
# Below this many stored rows a table isn't shrink-guarded: human_absence holds about 5 rows and
# can rightly empty when a Human-GEM release gives those reactions genes (seen with v2.2.0).
SHRINK_FLOOR = 50
QC_FILES = ("macaw_results.tsv", "balance_results.csv")
COMMIT_API = "https://api.github.com/repos/SysBioChalmers/Human-GEM/commits/{ref}"
HGNC_URL = "https://storage.googleapis.com/public-download-files/hgnc/tsv/tsv/hgnc_complete_set.txt"
# Reviewed proteins from all mammals: human ones are candidates, the rest show what humans lack.
UNIPROT_MAMMALS_URL = "https://rest.uniprot.org/uniprotkb/stream?" + urllib.parse.urlencode(
    {
        "query": "taxonomy_id:40674 AND reviewed:true",
        "format": "tsv",
        "fields": "accession,gene_primary,organism_name,organism_id,ec,rhea",
        "compressed": "true",
    }
)
HUMAN_TAXON = "9606"
# A metabolite in more reactions than this (water, ATP, protons...) doesn't link two dead ends.
HUB_DEGREE = 12

# Well-known enzymes that other mammals have and humans lost. Used only when UniProt can't be
# reached, and only counted when HGNC confirms that the human gene is a pseudogene.
KNOWN_LOSSES = {"1.14.18.2": "Cmah", "1.7.3.3": "Uox", "1.1.3.8": "Gulo"}

MET_ID = re.compile(r"^(MAM\d+)([a-z]+)$")


# ------------------------------------------------------------------ Human-GEM QC (MACAW, balance)


@dataclass
class Check:
    reaction_id: str
    check_name: str
    detail: str
    cluster_id: int | None = None


def _split_met(met: str) -> tuple[str, str] | None:
    m = MET_ID.match(met.strip())
    return (m.group(1), m.group(2)) if m else None


def parse_macaw(path: Path) -> list[Check]:
    """MACAW writes one row per reaction; each test column is 'ok', 'N/A' or what it found."""
    columns = {
        "dead_end_test": "dead_end",
        "duplicate_test_exact": "duplicate",
        "duplicate_test_directions": "duplicate_direction",
        "duplicate_test_coefficients": "duplicate_coefficients",
        "duplicate_test_redox": "duplicate_redox",
    }
    out = []
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh, delimiter="\t"):
            for col, name in columns.items():
                value = (row.get(col) or "").strip()
                if value and value not in ("ok", "N/A"):
                    out.append(Check(row["reaction_id"], name, value))
    return out


def parse_balance(path: Path) -> list[Check]:
    out = []
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if (row.get("mass_imbalance") or "").strip():
                out.append(Check(row["reaction"], "mass_imbalance", row["mass_imbalance"].strip()))
            if (row.get("charge_imbalance") or "").strip():
                out.append(Check(row["reaction"], "charge_imbalance", row["charge_imbalance"].strip()))
    return out


def cluster_dead_ends(checks: list[Check], participants: list[tuple[str, str, str]]) -> int:
    """Group dead-end reactions that share a metabolite into numbered clusters (largest first).

    participants: (reaction id, molecule id, compartment id) for the whole model. Hubs such as
    water or ATP are ignored, so clusters follow real pathways. Returns the number of clusters.
    """
    dead = {c.reaction_id: c for c in checks if c.check_name == "dead_end"}
    degree: dict[tuple[str, str], int] = {}
    for _, mol, comp in participants:
        degree[(mol, comp)] = degree.get((mol, comp), 0) + 1

    parent = {r: r for r in dead}

    def find(x: str) -> str:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    by_met: dict[tuple[str, str], list[str]] = {}
    for rid, mol, comp in participants:
        if rid in dead and degree[(mol, comp)] <= HUB_DEGREE:
            by_met.setdefault((mol, comp), []).append(rid)
    # The metabolites MACAW named are links even when they are busy.
    for c in dead.values():
        for met in c.detail.split(";"):
            key = _split_met(met)
            if key:
                by_met.setdefault(key, [])
                if c.reaction_id not in by_met[key]:
                    by_met[key].append(c.reaction_id)
    for rids in by_met.values():
        for other in rids[1:]:
            a, b = find(rids[0]), find(other)
            if a != b:
                parent[b] = a

    groups: dict[str, list[str]] = {}
    for rid in dead:
        groups.setdefault(find(rid), []).append(rid)
    ordered = sorted(groups.values(), key=lambda g: (-len(g), min(g)))
    for n, members in enumerate(ordered, start=1):
        for rid in members:
            dead[rid].cluster_id = n
    return len(ordered)


def load_checks(conn: psycopg.Connection, checks: list[Check], version: str) -> int:
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("SELECT id FROM reaction")
        known = {r[0] for r in cur.fetchall()}
        rows = {(c.reaction_id, c.check_name): c for c in checks if c.reaction_id in known}
        # A QC file that fails to download or changes format parses to nothing: keep the old flags.
        guard_shrink(cur, "Human-GEM QC", "SELECT count(*) FROM model_check", len(rows), min_existing=SHRINK_FLOOR)
        cur.execute("DELETE FROM model_check")
        with cur.copy(
            "COPY model_check (reaction_id, check_name, detail, cluster_id, source_version) FROM STDIN"
        ) as copy:
            for c in rows.values():
                copy.write_row((c.reaction_id, c.check_name, c.detail, c.cluster_id, version))
    log.info("Human-GEM QC: %d flags on %d reactions", len(rows), len({k[0] for k in rows}))
    return len(rows)


def fetch_qc(cache: Path, ref: str, refresh: bool = False) -> list[Check]:
    dest = cache / f"human-gem-qc-{ref}"
    paths = {}
    for name in QC_FILES:
        try:
            paths[name] = download(QC_BASE.format(ref=ref) + name, dest / name, refresh)
        except urllib.error.HTTPError as err:
            log.warning("Human-GEM QC file %s not available at %s (%s)", name, ref, err)
    checks = []
    if "macaw_results.tsv" in paths:
        checks += parse_macaw(paths["macaw_results.tsv"])
    if "balance_results.csv" in paths:
        checks += parse_balance(paths["balance_results.csv"])
    return checks


def load_qc(conn: psycopg.Connection, checks: list[Check], ref: str) -> int:
    with conn.cursor() as cur:
        cur.execute("SELECT reaction_id, molecule_id, compartment_id FROM reaction_participant")
        participants = cur.fetchall()
        cur.execute("SELECT version FROM source WHERE id = 'human-gem'")
        row = cur.fetchone()
    conn.commit()
    clusters = cluster_dead_ends(checks, participants)
    log.info("Human-GEM QC: %d dead-end clusters", clusters)
    return load_checks(conn, checks, row[0] if row else ref)


# ------------------------------------------------------------------ Upstream changes


@dataclass
class UpstreamChange:
    reaction_id: str
    change: str
    detail: str


def diff_upstream(ours: list[dict], upstream: human_gem.Model) -> list[UpstreamChange]:
    """Changes upstream that close one of our gaps.

    ours: dicts with id, gene_rule, rhea_id, ec_codes (Human-GEM reactions as we show them).
    """
    theirs = {r["id"]: r for r in upstream.reactions}
    symbols = {g["id"]: g["symbol"] or g["id"] for g in upstream.genes}
    out = []
    for r in ours:
        u = theirs.get(r["id"])
        if u is None:
            out.append(UpstreamChange(r["id"], "removed", "No longer in the model"))
            continue
        if not r["gene_rule"] and u["gene_rule"]:
            genes = [symbols.get(g, g) for g in dict.fromkeys(human_gem.GENE_ID.findall(u["gene_rule"]))]
            out.append(UpstreamChange(r["id"], "genes_added", ", ".join(genes)))
        elif not r["rhea_id"] and not r["ec_codes"] and (u["rhea_id"] or u["ec_codes"]):
            parts = ([f"Rhea {u['rhea_id']}"] if u["rhea_id"] else []) + [f"EC {e}" for e in u["ec_codes"]]
            out.append(UpstreamChange(r["id"], "chemistry_mapped", ", ".join(parts)))
    return out


def resolve_ref(ref: str) -> str:
    """'develop' -> 'develop@dfd59b2' when GitHub answers, else the ref as given."""
    try:
        req = urllib.request.Request(COMMIT_API.format(ref=ref), headers={"User-Agent": "pathways-importer"})
        with urllib.request.urlopen(req, timeout=30) as res:
            return f"{ref}@{json.load(res)['sha'][:7]}"
    except Exception as err:  # noqa: BLE001  (label only; never fail the import for it)
        log.warning("Could not resolve %s to a commit: %s", ref, err)
        return ref


def load_upstream(conn: psycopg.Connection, changes: list[UpstreamChange], label: str) -> int:
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("DELETE FROM upstream_change")
        with cur.copy("COPY upstream_change (reaction_id, change, detail, upstream_ref) FROM STDIN") as copy:
            for c in changes:
                copy.write_row((c.reaction_id, c.change, c.detail, label))
    counts: dict[str, int] = {}
    for c in changes:
        counts[c.change] = counts.get(c.change, 0) + 1
    log.info("Upstream %s: %s", label, counts)
    return len(changes)


def fetch_upstream(cache: Path, ref: str, refresh: bool = False) -> tuple[human_gem.Model, str]:
    model_dir = cache / f"human-gem-{ref}"
    if refresh:
        for name in human_gem.FILES:
            (model_dir / name).unlink(missing_ok=True)
    return human_gem.parse(human_gem.download(model_dir, ref)), resolve_ref(ref)


def load_upstream_diff(conn: psycopg.Connection, upstream: human_gem.Model, label: str) -> int:
    with conn.cursor() as cur:
        cur.execute("SELECT id, gene_rule, rhea_id, ec_codes FROM reaction WHERE source_id = 'human-gem'")
        ours = [dict(zip(("id", "gene_rule", "rhea_id", "ec_codes"), row)) for row in cur.fetchall()]
    conn.commit()
    return load_upstream(conn, diff_upstream(ours, upstream), label)


# ------------------------------------------------------------------ Enzyme hints and absence in humans


@dataclass
class HgncGene:
    symbol: str
    hgnc_id: str
    locus_type: str
    ensembl_id: str | None
    uniprot_ids: list[str]
    ecs: list[str]
    other_symbols: list[str]  # previous symbols and aliases


@dataclass
class MammalProtein:
    accession: str
    symbol: str | None
    organism: str
    taxon: str
    ecs: list[str]
    rheas: list[str]


@dataclass
class Orphan:
    reaction_id: str
    rhea_id: str | None
    ec_codes: list[str]


@dataclass
class Hint:
    reaction_id: str
    symbol: str
    uniprot_id: str | None
    basis: str
    detail: str
    source: str
    gene_id: str | None = None


@dataclass
class Absence:
    reaction_id: str
    kind: str
    symbol: str | None
    detail: str


@dataclass
class EnzymeResult:
    hints: list[Hint] = field(default_factory=list)
    absences: list[Absence] = field(default_factory=list)


def complete_ec(ec: str) -> bool:
    """3.5.2.17 is a complete EC number; 5.4.4.- and 2.7.1.n2 aren't specific enough to look up."""
    return bool(re.fullmatch(r"\d+\.\d+\.\d+\.\d+", ec.strip()))


def _multi(value: str | None, sep: str) -> list[str]:
    return [v.strip() for v in (value or "").strip().strip('"').split(sep) if v.strip()]


def parse_hgnc(path: Path) -> list[HgncGene]:
    out = []
    with path.open(newline="", encoding="utf-8") as fh:
        # HGNC quotes some multi-value fields but never escapes tabs, so read it unquoted.
        for row in csv.DictReader(fh, delimiter="\t", quoting=csv.QUOTE_NONE):
            if row.get("status") != "Approved":
                continue
            out.append(
                HgncGene(
                    symbol=row["symbol"],
                    hgnc_id=row["hgnc_id"],
                    locus_type=row.get("locus_type", ""),
                    ensembl_id=(row.get("ensembl_gene_id") or "").strip() or None,
                    uniprot_ids=_multi(row.get("uniprot_ids"), "|"),
                    ecs=_multi(row.get("enzyme_id"), "|"),
                    other_symbols=_multi(row.get("prev_symbol"), "|") + _multi(row.get("alias_symbol"), "|"),
                )
            )
    return out


def parse_uniprot_mammals(path: Path) -> list[MammalProtein]:
    out = []
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh, delimiter="\t"):
            rheas = [m for r in re.findall(r"RHEA:\d+", row.get("Rhea ID") or "") if (m := rhea_master(r))]
            out.append(
                MammalProtein(
                    accession=row["Entry"],
                    symbol=(row.get("Gene Names (primary)") or "").strip() or None,
                    organism=re.sub(r"\s*\(.*$", "", (row.get("Organism") or "").strip()),
                    taxon=(row.get("Organism (ID)") or "").strip(),
                    ecs=_multi(row.get("EC number"), ";"),
                    rheas=list(dict.fromkeys(rheas)),
                )
            )
    return out


def is_pseudogene(g: HgncGene) -> bool:
    return g.locus_type == "pseudogene" or "pseudogene" in g.locus_type


def find_enzymes(orphans: list[Orphan], hgnc: list[HgncGene], proteins: list[MammalProtein]) -> EnzymeResult:
    """Candidate human enzymes for each orphan reaction, or why humans may not have one."""
    coding = [g for g in hgnc if g.locus_type == "gene with protein product"]
    coding_by_uniprot = {acc: g for g in coding for acc in g.uniprot_ids}
    # UniProt keeps entries for some human pseudogenes (CMAH: Q9Y471); they are not candidates.
    pseudo_by_uniprot = {acc: g for g in hgnc if is_pseudogene(g) for acc in g.uniprot_ids}
    hgnc_by_symbol: dict[str, HgncGene] = {}
    for g in hgnc:
        hgnc_by_symbol.setdefault(g.symbol.upper(), g)
    for g in hgnc:  # previous symbols and aliases only where no current symbol claims the name
        for s in g.other_symbols:
            hgnc_by_symbol.setdefault(s.upper(), g)

    human = [p for p in proteins if p.taxon == HUMAN_TAXON]
    other = [p for p in proteins if p.taxon != HUMAN_TAXON]
    human_by_rhea: dict[str, list[MammalProtein]] = {}
    human_by_ec: dict[str, list[MammalProtein]] = {}
    for p in human:
        for r in p.rheas:
            human_by_rhea.setdefault(r, []).append(p)
        for e in p.ecs:
            human_by_ec.setdefault(e, []).append(p)
    hgnc_by_ec: dict[str, list[HgncGene]] = {}
    pseudo_by_ec: dict[str, list[HgncGene]] = {}
    for g in hgnc:
        for e in g.ecs:
            if g.locus_type == "gene with protein product":
                hgnc_by_ec.setdefault(e, []).append(g)
            elif is_pseudogene(g):
                pseudo_by_ec.setdefault(e, []).append(g)
    other_by_rhea: dict[str, list[MammalProtein]] = {}
    other_by_ec: dict[str, list[MammalProtein]] = {}
    for p in other:
        for r in p.rheas:
            other_by_rhea.setdefault(r, []).append(p)
        for e in p.ecs:
            other_by_ec.setdefault(e, []).append(p)

    result = EnzymeResult()
    for o in orphans:
        ecs = [e for e in o.ec_codes if complete_ec(e)]
        rhea = rhea_master(o.rhea_id) if o.rhea_id else None
        hints: dict[tuple[str, str], Hint] = {}

        def add(symbol: str | None, acc: str | None, basis: str, detail: str, source: str) -> None:
            if not symbol:
                return
            hints.setdefault((symbol, basis), Hint(o.reaction_id, symbol, acc, basis, detail, source))

        human_pseudo = None
        human_matches = [(p, "rhea", rhea) for p in human_by_rhea.get(rhea, [])] if rhea else []
        human_matches += [(p, "ec", e) for e in ecs for p in human_by_ec.get(e, [])]
        for p, basis, detail in human_matches:
            if p.accession in pseudo_by_uniprot:
                human_pseudo = human_pseudo or (None, pseudo_by_uniprot[p.accession])
                continue
            g = coding_by_uniprot.get(p.accession)
            add(g.symbol if g else p.symbol, p.accession, basis, detail, "uniprot")
        for e in ecs:
            for g in hgnc_by_ec.get(e, []):
                add(g.symbol, g.uniprot_ids[0] if g.uniprot_ids else None, "ec", e, "hgnc")
        if hints:
            result.hints.extend(hints.values())
            continue

        # No human candidate. Do other mammals have the enzyme, and what happened to it in humans?
        relatives = (other_by_rhea.get(rhea, []) if rhea else []) + [p for e in ecs for p in other_by_ec.get(e, [])]
        if not other:
            relatives += [
                MammalProtein("", KNOWN_LOSSES[e], "Other mammals", "", [e], []) for e in ecs if e in KNOWN_LOSSES
            ]
        pseudo = None
        for p in relatives:
            if pseudo:
                break
            if not p.symbol:
                continue
            for name in (p.symbol.upper(), p.symbol.upper() + "P"):
                g = hgnc_by_symbol.get(name)
                if g and is_pseudogene(g):
                    pseudo = (p, g)
                    break
        pseudo = pseudo or human_pseudo
        if not pseudo:
            for e in ecs:
                if pseudo_by_ec.get(e):
                    pseudo = (None, pseudo_by_ec[e][0])
                    break
        if pseudo:
            p, g = pseudo
            seen_in = "In"
            if p:
                where = f" (UniProt {p.accession})" if p.accession else ""
                seen_in = (
                    f"{p.organism} make{'' if p.organism == 'Other mammals' else 's'} it with {p.symbol}{where}, but in"
                )
            result.absences.append(
                Absence(
                    o.reaction_id,
                    "pseudogene",
                    g.symbol,
                    f"{seen_in} humans {g.symbol} is a pseudogene ({g.hgnc_id}). "
                    "Humans probably can't run this reaction, so it may not belong in a human model.",
                )
            )
            continue
        named = [p for p in relatives if p.symbol]
        if named and not any(hgnc_by_symbol.get(p.symbol.upper()) for p in named):
            p = named[0]
            species = sorted({q.organism for q in named})
            result.absences.append(
                Absence(
                    o.reaction_id,
                    "no_human_gene",
                    p.symbol,
                    f"UniProt lists this enzyme in {', '.join(species[:3])}{' and others' if len(species) > 3 else ''}"
                    f" ({p.symbol}, {p.accession}), but no human gene for it is known.",
                )
            )
    return result


def load_enzymes(conn: psycopg.Connection, result: EnzymeResult) -> tuple[int, int]:
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("SELECT id, upper(symbol), uniprot_id FROM gene")
        by_symbol, by_acc = {}, {}
        for gid, symbol, acc in cur.fetchall():
            if symbol:
                by_symbol.setdefault(symbol, gid)
            if acc:
                by_acc.setdefault(acc, gid)
        # HGNC or UniProt parsing to (almost) nothing would wipe every hint: keep the old ones.
        guard_shrink(
            cur, "Enzyme hints", "SELECT count(*) FROM enzyme_hint", len(result.hints), min_existing=SHRINK_FLOOR
        )
        guard_shrink(
            cur, "Human absence", "SELECT count(*) FROM human_absence", len(result.absences), min_existing=SHRINK_FLOOR
        )
        cur.execute("DELETE FROM enzyme_hint")
        cur.execute("DELETE FROM human_absence")
        with cur.copy(
            "COPY enzyme_hint (reaction_id, symbol, gene_id, uniprot_id, basis, detail, source) FROM STDIN"
        ) as copy:
            for h in result.hints:
                gene = by_acc.get(h.uniprot_id or "") or by_symbol.get(h.symbol.upper())
                copy.write_row((h.reaction_id, h.symbol, gene, h.uniprot_id, h.basis, h.detail, h.source))
        with cur.copy("COPY human_absence (reaction_id, kind, symbol, detail) FROM STDIN") as copy:
            for a in result.absences:
                copy.write_row((a.reaction_id, a.kind, a.symbol, a.detail))
    log.info(
        "Enzymes: %d hints on %d orphan reactions; %d reactions probably absent in humans",
        len(result.hints),
        len({h.reaction_id for h in result.hints}),
        len(result.absences),
    )
    return len(result.hints), len(result.absences)


def orphans(conn: psycopg.Connection) -> list[Orphan]:
    with conn.cursor() as cur:
        cur.execute(
            """SELECT r.id, r.rhea_id, r.ec_codes FROM reaction r
               WHERE EXISTS (SELECT 1 FROM gap g WHERE g.reaction_id = r.id AND g.gap_type = 'orphan_reaction')
                  OR EXISTS (SELECT 1 FROM gap_dismissal d WHERE d.reaction_id = r.id
                             AND d.gap_type = 'orphan_reaction')"""
        )
        out = [Orphan(rid, rhea, list(ecs or [])) for rid, rhea, ecs in cur.fetchall()]
    conn.commit()
    return out


def fetch_enzyme_sources(
    cache: Path, refresh: bool = False, uniprot: bool = True
) -> tuple[list[HgncGene], list[MammalProtein]]:
    hgnc = parse_hgnc(download(HGNC_URL, cache / "hgnc_complete_set.txt", refresh))
    proteins: list[MammalProtein] = []
    if uniprot:
        try:
            proteins = parse_uniprot_mammals(download(UNIPROT_MAMMALS_URL, cache / "uniprot-mammals.tsv.gz", refresh))
        except (urllib.error.URLError, OSError) as err:
            log.warning("UniProt unavailable (%s); using HGNC only", err)
    return hgnc, proteins


def run_all(
    conn: psycopg.Connection,
    cache: Path,
    ref: str = human_gem.RELEASE,
    upstream_ref: str = "develop",
    only: set[str] | None = None,
    refresh: bool = False,
    reconnect: Callable[[], psycopg.Connection] | None = None,
) -> None:
    """Download everything first, then load. Downloads can take many minutes, and Neon drops
    connections left idle that long, so the connection is checked (and reopened) before loading.
    """
    want = only or {"qc", "upstream", "enzymes"}
    qc = fetch_qc(cache, ref, refresh) if "qc" in want else None
    upstream = (
        fetch_upstream(cache, upstream_ref, refresh)
        if "upstream" in want and upstream_ref and upstream_ref != ref
        else None
    )
    sources = fetch_enzyme_sources(cache, refresh) if "enzymes" in want else None

    opened = None
    if conn.closed or conn.broken or not _alive(conn):
        if reconnect is None:
            raise RuntimeError("The database connection was dropped during downloads")
        log.info("Database connection was dropped; reconnecting")
        conn = opened = reconnect()
    # A refused (shrinking) load keeps that table's old rows; carry on with the others, fail at the end.
    refused: list[ShrinkError] = []
    try:
        if qc is not None:
            try:
                load_qc(conn, qc, ref)
            except ShrinkError as err:
                log.error("%s", err)
                refused.append(err)
        if upstream is not None:
            load_upstream_diff(conn, *upstream)
        if sources is not None:
            try:
                load_enzymes(conn, find_enzymes(orphans(conn), *sources))
            except ShrinkError as err:
                log.error("%s", err)
                refused.append(err)
        if refused:
            raise refused[0]
    finally:
        if opened is not None:
            opened.close()


def _alive(conn: psycopg.Connection) -> bool:
    try:
        conn.execute("SELECT 1")
        conn.commit()
        return True
    except psycopg.OperationalError:
        return False
