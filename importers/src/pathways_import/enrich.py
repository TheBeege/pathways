"""Enrich the network from other open databases.

- UniProt (CC BY 4.0): protein names and function text for every enzyme gene, and catalytic
  activities. When UniProt says a human protein catalyzes a Rhea reaction that our map has but
  with no known enzyme, that is filed as a suggestion for review.
- Human Protein Atlas (CC BY 4.0): RNA expression per tissue.
- Reactome (CC0): which Reactome pathways each gene and metabolite belongs to.
- NCBI gene2pubmed (public domain): how many papers each gene has, a measure of research attention.
- Europe PMC: title, year and authors of every cited paper, so we can show who works near a gap.
- UniProt also gives disease involvement per gene (gene_disease), and enzyme speed (Km, Vmax,
  kcat, pH and temperature optimum), what regulates the enzyme, and its subunits (gene_kinetics).

Each source is downloaded to a cache directory, parsed by a pure function (tested against
fixtures), and loaded in one transaction.
"""

from __future__ import annotations

import csv
import gzip
import http.client
import io
import json
import logging
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

log = logging.getLogger(__name__)

UNIPROT_URL = "https://rest.uniprot.org/uniprotkb/stream?" + urllib.parse.urlencode(
    {
        "query": "organism_id:9606 AND reviewed:true",
        "format": "tsv",
        "fields": (
            "accession,gene_primary,protein_name,ec,cc_function,cc_catalytic_activity,cc_disease,"
            "kinetics,ph_dependence,temp_dependence,cc_activity_regulation,cc_subunit"
        ),
        # Gzipped is about a fifth of the size, so the long stream drops less often.
        "compressed": "true",
    }
)
HPA_URL = "https://www.proteinatlas.org/download/tsv/rna_tissue_consensus.tsv.zip"
REACTOME_GENES_URL = "https://reactome.org/download/current/Ensembl2Reactome.txt"
REACTOME_CHEBI_URL = "https://reactome.org/download/current/ChEBI2Reactome.txt"
GENE2PUBMED_URL = "https://ftp.ncbi.nlm.nih.gov/gene/DATA/gene2pubmed.gz"
EUROPEPMC_SEARCH = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
DB_BOT = "bot:databases"

SOURCES = {
    "uniprot": ("UniProt", "https://www.uniprot.org", "CC BY 4.0"),
    "hpa": ("Human Protein Atlas", "https://www.proteinatlas.org", "CC BY 4.0"),
    "reactome": ("Reactome", "https://reactome.org", "CC0"),
    "ncbi-gene": ("NCBI Gene", "https://www.ncbi.nlm.nih.gov/gene", "Public domain"),
    "europepmc": ("Europe PMC", "https://europepmc.org", "Metadata: CC0"),
}


def download(url: str, dest: Path, refresh: bool = False, attempts: int = 4) -> Path:
    """Download to dest via a temporary file, retrying dropped connections (UniProt's stream drops often)."""
    if dest.exists() and not refresh:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(1, attempts + 1):
        log.info("Downloading %s (attempt %d)", url, attempt)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "pathways-importer"})
            with urllib.request.urlopen(req, timeout=600) as res, tmp.open("wb") as fh:
                while chunk := res.read(1 << 20):
                    fh.write(chunk)
            tmp.replace(dest)
            return dest
        except (OSError, http.client.HTTPException) as exc:
            log.warning("Download failed: %s", exc)
            tmp.unlink(missing_ok=True)
            if attempt == attempts:
                raise
            time.sleep(10 * attempt)
    return dest


class ShrinkError(RuntimeError):
    """A source parsed to far fewer rows than we already have: likely a format change or outage."""


def guard_shrink(
    cur: psycopg.Cursor, label: str, existing_sql: str, new: int, min_ratio: float = 0.5, min_existing: int = 1
) -> None:
    """Refuse to replace a table's rows with a much smaller set (keeps the old data instead).

    Tables with fewer than min_existing stored rows aren't guarded: a handful of rows can
    legitimately all go (e.g. a model release fills the reactions they were about)."""
    cur.execute(existing_sql)
    existing = cur.fetchone()[0]
    if existing >= max(min_existing, 1) and new < existing * min_ratio:
        raise ShrinkError(
            f"{label}: parsed {new} rows but {existing} are stored; keeping the stored rows. "
            "Check whether the upstream file changed format."
        )


def _source(cur: psycopg.Cursor, key: str) -> None:
    name, url, license_ = SOURCES[key]
    cur.execute(
        "INSERT INTO source (id, name, url, license, imported_at) VALUES (%s, %s, %s, %s, now()) "
        "ON CONFLICT (id) DO UPDATE SET imported_at = now(), "
        "name = EXCLUDED.name, url = EXCLUDED.url, license = EXCLUDED.license",
        (key, name, url, license_),
    )


# ------------------------------------------------------------------ UniProt


@dataclass
class Activity:
    rhea: str  # master id, e.g. "RHEA:17824"
    ec: str | None
    pmids: list[str]
    experimental: bool  # backed by ECO:0000269 (experimental evidence)


@dataclass
class Kinetic:
    kind: str  # km, vmax, kcat, ph, temperature, note
    text: str
    substrate: str | None = None
    value: float | None = None
    unit: str | None = None
    conditions: str | None = None
    pmids: list[str] = field(default_factory=list)


@dataclass
class Protein:
    accession: str
    symbol: str | None
    name: str | None
    function: str | None
    activities: list[Activity] = field(default_factory=list)
    diseases: list[tuple[str, str | None, str | None]] = field(default_factory=list)  # (name, MIM id, description)
    kinetics: list[Kinetic] = field(default_factory=list)
    regulation: str | None = None
    regulation_pmids: list[str] = field(default_factory=list)
    subunit: str | None = None
    subunit_pmids: list[str] = field(default_factory=list)


def rhea_master(rhea_id: str) -> str | None:
    """Rhea gives each reaction a master id (divisible by 4) and three directional ids after it."""
    m = re.search(r"(\d+)", rhea_id or "")
    if not m:
        return None
    n = int(m.group(1))
    return f"RHEA:{n - n % 4}"


def _clean_function(text: str) -> str | None:
    text = re.sub(r"^FUNCTION:\s*", "", (text or "").strip())
    text = re.sub(r"\s*\{ECO:[^}]*\}", "", text)
    text = re.sub(r"\s*\(PubMed:[\d, PubMed:]+\)", "", text)
    return text.strip() or None


def _clean_name(text: str) -> str | None:
    # "Hexokinase-1 (EC 2.7.1.1) (Brain form hexokinase)" -> "Hexokinase-1"
    return re.split(r"\s+\(", (text or "").strip(), maxsplit=1)[0] or None


def parse_catalytic_activities(text: str) -> list[Activity]:
    """Parse UniProt's 'Catalytic activity' column (one or more CATALYTIC ACTIVITY: blocks)."""
    out = []
    for block in re.split(r"CATALYTIC ACTIVITY:\s*", text or ""):
        rhea = re.search(r"Xref=[^;]*?Rhea:(RHEA:\d+)", block)
        if not rhea:
            continue
        ec = re.search(r"EC=([\d.\-n]+)", block)
        evidence = " ".join(re.findall(r"Evidence=\{([^}]*)\}", block))
        pmids = re.findall(r"PubMed:(\d+)", evidence)
        out.append(
            Activity(
                rhea=rhea_master(rhea.group(1)) or rhea.group(1),
                ec=ec.group(1) if ec else None,
                pmids=list(dict.fromkeys(pmids)),
                experimental="ECO:0000269" in evidence,
            )
        )
    return out


def _disease_description(text: str) -> str | None:
    """UniProt's one-line disease description, without evidence codes and notes."""
    text = re.split(r"\s*Note=", text, maxsplit=1)[0]
    text = re.sub(r"\s*\{[^}]*\}", "", text).strip().rstrip(".").strip()
    return f"{text}." if text else None


def parse_diseases(text: str) -> list[tuple[str, str | None, str | None]]:
    """Parse UniProt's 'Involvement in disease' column into (disease name, MIM id, description) triples."""
    out: dict[str, tuple[str | None, str | None]] = {}
    for block in re.split(r"DISEASE:\s*", text or "")[1:]:
        m = re.match(r"(.+?)\s*\[MIM:(\d+)\]:?(.*)", block, re.S)
        if m:
            out.setdefault(m.group(1).strip(), (m.group(2), _disease_description(m.group(3))))
            continue
        name, _, rest = (re.split(r"([.:{])", block, maxsplit=1) + ["", ""])[:3]
        name = name.strip()
        if name:
            out.setdefault(name, (None, _disease_description(rest)))
    return [(name, mim, desc) for name, (mim, desc) in out.items()]


def _pmids(text: str) -> list[str]:
    return list(dict.fromkeys(re.findall(r"PubMed:(\d+)", text or "")))


def _strip_evidence(text: str) -> str:
    text = re.sub(r"\s*\{ECO:[^}]*\}", "", text or "")
    text = re.sub(r"\s*\((?:PubMed:\d+,?\s*)+\)", "", text)
    text = re.sub(r"\.(\s*\.)+", ".", text)
    return re.sub(r"\s+", " ", text).strip(" ;")


def parse_comment(text: str, label: str) -> tuple[str | None, list[str]]:
    """A free-text UniProt comment ("ACTIVITY REGULATION: ...", "SUBUNIT: ...") as (text, PubMed IDs)."""
    if not (text or "").strip():
        return None, []
    pmids = _pmids(text)
    parts = [_strip_evidence(t) for t in re.split(rf"{label}:\s*", text) if t.strip()]
    out = " ".join(p for p in parts if p).strip()
    return (out or None), pmids


def _split_top(text: str, sep: str = ";") -> list[str]:
    """Split on sep, but not inside {...} or (...)."""
    out, depth, cur = [], 0, []
    for ch in text:
        if ch in "({[":
            depth += 1
        elif ch in ")}]":
            depth = max(0, depth - 1)
        if ch == sep and depth == 0:
            out.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    out.append("".join(cur))
    return [o.strip() for o in out if o.strip()]


_NUM = r"~?([0-9]+(?:\.[0-9]+)?(?:[eE]-?[0-9]+)?)"
_CONDITION = re.compile(
    r"^(.*?)\s*\(((?:at|in|with|when|using|under|for|from|by|pH|measured|presence|absence)\b"
    r"[^()]*(?:\([^()]*\)[^()]*)*)\)\s*$",
    re.I,
)


def _substrate_and_conditions(text: str) -> tuple[str, str | None]:
    text = text.strip().rstrip(".")
    m = _CONDITION.match(text)
    if m and m.group(1):
        return m.group(1).strip(), m.group(2).strip()
    # "pyruvate, at pH 7.4" / "pyruvate at 37 degrees Celsius"
    m = re.match(r"^(.*?)(?:,\s*|\s+)((?:at|in the presence of|in the absence of|with|when|using)\s.*)$", text)
    if m and m.group(1):
        return m.group(1).strip(), m.group(2).strip()
    return text, None


def _parse_rate(kind: str, body: str, pmids: list[str]) -> Kinetic:
    """KM=53.91 uM for pyruvate / Vmax=1.2 umol/min/mg enzyme toward NADH."""
    clean = _strip_evidence(body)
    m = re.match(rf"{_NUM}\s*(.+?)(?:\s+(?:for|toward|towards|with)\s+(.+))?$", clean)
    k = Kinetic(kind=kind, text=clean, pmids=pmids)
    if not m:
        return k
    k.value = float(m.group(1))
    k.unit = m.group(2).strip()
    if m.group(3):
        k.substrate, k.conditions = _substrate_and_conditions(m.group(3))
    return k


_KCAT = re.compile(
    rf"kcat\s+(?:is|of|=)\s*{_NUM}\s*((?:sec|s|min)\(-1\)|/(?:sec|s|min)|(?:sec|s|min)-1)"
    r"(?:\s+(?:for|with|toward|towards)\s+([^.;]+?))?(?=[.;]|\s+and\s|$)",
    re.I,
)


_HEADS = r"(Kinetic parameters|pH dependence|Temperature dependence|Redox potential|Absorption):"


def parse_kinetics(text: str, default: str = "Kinetic parameters") -> list[Kinetic]:
    """Parse UniProt's biophysicochemical properties (the Kinetics, pH dependence and Temperature
    dependence columns): Km, Vmax, kcat, pH and temperature. Text before any section heading is
    read as the `default` section, since each column holds one section."""
    text = re.sub(r"BIOPHYSICOCHEMICAL PROPERTIES:\s*", " ", text or "").strip()
    if not text:
        return []
    if not re.match(_HEADS, text):
        text = f"{default}: {text}"
    out: list[Kinetic] = []
    pieces = re.split(_HEADS, text)
    for head, body in zip(pieces[1::2], pieces[2::2]):
        body = body.strip()
        if head == "pH dependence" or head == "Temperature dependence":
            kind = "ph" if head == "pH dependence" else "temperature"
            clean = _strip_evidence(body)
            if clean:
                out.append(Kinetic(kind=kind, text=clean.rstrip(";"), pmids=_pmids(body)))
            continue
        if head != "Kinetic parameters":
            continue
        for item in _split_top(body):
            pm = _pmids(item)
            item = re.sub(r"^Kinetic parameters:\s*", "", item)
            if m := re.match(r"KM\s*=\s*(.*)$", item, re.S):
                out.append(_parse_rate("km", m.group(1), pm))
            elif m := re.match(r"Vmax\s*=\s*(.*)$", item, re.S):
                out.append(_parse_rate("vmax", m.group(1), pm))
            elif m := re.match(r"Note\s*=\s*(.*)$", item, re.S):
                note = _strip_evidence(m.group(1)).rstrip(".")
                if not note:
                    continue
                kcats = list(_KCAT.finditer(note))
                for kc in kcats:
                    sub = re.sub(r"\s+as (?:a |the )?substrates?$", "", kc.group(3) or "") or None
                    substrate, conditions = _substrate_and_conditions(sub) if sub else (None, None)
                    out.append(
                        Kinetic(
                            kind="kcat",
                            text=kc.group(0).strip(),
                            substrate=substrate,
                            value=float(kc.group(1)),
                            unit="s⁻¹" if kc.group(2).lower().startswith(("s", "/s")) else "min⁻¹",
                            conditions=conditions,
                            pmids=pm,
                        )
                    )
                out.append(Kinetic(kind="note", text=note + ".", pmids=pm))
    return out


def parse_uniprot(path: Path) -> list[Protein]:
    proteins = []
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh, delimiter="\t"):
            proteins.append(
                Protein(
                    accession=row["Entry"],
                    symbol=(row.get("Gene Names (primary)") or "").strip() or None,
                    name=_clean_name(row.get("Protein names", "")),
                    function=_clean_function(row.get("Function [CC]", "")),
                    activities=parse_catalytic_activities(row.get("Catalytic activity", "")),
                    diseases=parse_diseases(row.get("Involvement in disease", "")),
                    kinetics=parse_kinetics(row.get("Kinetics", ""))
                    + parse_kinetics(row.get("pH dependence", ""), "pH dependence")
                    + parse_kinetics(row.get("Temperature dependence", ""), "Temperature dependence"),
                )
            )
            p = proteins[-1]
            p.regulation, p.regulation_pmids = parse_comment(row.get("Activity regulation", ""), "ACTIVITY REGULATION")
            p.subunit, p.subunit_pmids = parse_comment(row.get("Subunit structure", ""), "SUBUNIT")
    return proteins


def load_uniprot(conn: psycopg.Connection, proteins: list[Protein], max_suggestions: int = 500) -> int:
    """Update gene descriptions and file enzyme suggestions for orphan reactions. Returns suggestions filed."""
    filed = 0
    with conn.transaction(), conn.cursor() as cur:
        _source(cur, "uniprot")
        # Human-GEM already links genes to UniProt accessions; fall back to the gene symbol.
        cur.execute("SELECT id, uniprot_id, symbol FROM gene")
        by_acc: dict[str, list[str]] = {}
        by_symbol: dict[str, list[str]] = {}
        for gid, acc, symbol in cur.fetchall():
            if acc:
                by_acc.setdefault(acc, []).append(gid)
            if symbol:
                by_symbol.setdefault(symbol.upper(), []).append(gid)

        def genes_of(p: Protein) -> list[str]:
            return by_acc.get(p.accession) or by_symbol.get((p.symbol or "").upper(), [])

        updated = 0
        cur.execute("DELETE FROM gene_disease")
        cur.execute("DELETE FROM gene_kinetics")
        kinetics = 0
        for p in proteins:
            for gene in genes_of(p):
                cur.execute(
                    """UPDATE gene SET protein_name = %s, function = %s, activity_regulation = %s,
                         activity_regulation_pmids = %s, subunit = %s, subunit_pmids = %s WHERE id = %s""",
                    (p.name, p.function, p.regulation, p.regulation_pmids, p.subunit, p.subunit_pmids, gene),
                )
                for k in p.kinetics:
                    cur.execute(
                        """INSERT INTO gene_kinetics (gene_id, kind, substrate, value, unit, conditions, text, pmids)
                           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                        (gene, k.kind, k.substrate, k.value, k.unit, k.conditions, k.text, k.pmids),
                    )
                    kinetics += 1
                for disease, mim, description in p.diseases:
                    cur.execute(
                        "INSERT INTO gene_disease (gene_id, disease, mim_id, description) VALUES (%s, %s, %s, %s) "
                        "ON CONFLICT DO NOTHING",
                        (gene, disease, mim, description),
                    )
                updated += 1

        # Orphan reactions that carry a Rhea id: which human proteins does UniProt say catalyze it?
        cur.execute(
            """SELECT r.id, r.rhea_id FROM gap g JOIN reaction r ON r.id = g.reaction_id
               WHERE g.gap_type = 'orphan_reaction' AND r.rhea_id IS NOT NULL"""
        )
        orphans: dict[str, list[str]] = {}
        for rid, rhea in cur.fetchall():
            master = rhea_master(rhea)
            if master:
                orphans.setdefault(master, []).append(rid)
        for p in proteins:
            for act in p.activities:
                for reaction_id in orphans.get(act.rhea, []):
                    genes = genes_of(p)
                    if not genes or filed >= max_suggestions:
                        continue
                    gene = genes[0]
                    cur.execute(
                        """SELECT 1 FROM submission WHERE reaction_id = %s AND gene_id = %s
                           AND status IN ('open', 'accepted')""",
                        (reaction_id, gene),
                    )
                    if cur.fetchone():
                        continue
                    pmid = act.pmids[0] if act.pmids else None
                    note = (
                        f"UniProt {p.accession} ({p.symbol or p.name}) lists {act.rhea} as a catalytic activity"
                        f"{' with experimental evidence' if act.experimental else ''}. "
                        f"Check https://www.uniprot.org/uniprotkb/{p.accession}#function"
                    )
                    cur.execute(
                        """INSERT INTO submission (kind, gap_type, reaction_id, gene_id, citation_kind, citation,
                                                   note, user_id, origin, confidence)
                           VALUES ('enzyme', 'orphan_reaction', %s, %s, %s, %s, %s, %s, 'database', %s)""",
                        (
                            reaction_id,
                            gene,
                            "pmid" if pmid else "url",
                            pmid or f"https://www.uniprot.org/uniprotkb/{p.accession}",
                            note,
                            DB_BOT,
                            0.95 if act.experimental else 0.8,
                        ),
                    )
                    filed += 1
    log.info("UniProt: described %d genes, %d kinetics values, filed %d enzyme suggestions", updated, kinetics, filed)
    return filed


# ------------------------------------------------------------------ Human Protein Atlas


def parse_hpa(path: Path) -> list[tuple[str, str, float]]:
    """(ensembl gene, tissue, nTPM) from rna_tissue_consensus.tsv, zipped or not."""
    if path.suffix == ".zip":
        with zipfile.ZipFile(path) as zf:
            name = next(n for n in zf.namelist() if n.endswith(".tsv"))
            text = zf.read(name).decode("utf-8")
    else:
        text = path.read_text(encoding="utf-8")
    rows = []
    for row in csv.DictReader(io.StringIO(text), delimiter="\t"):
        try:
            value = float(row.get("nTPM") or row.get("NX") or "")
        except ValueError:
            continue
        rows.append((row["Gene"], row["Tissue"], value))
    return rows


def load_hpa(conn: psycopg.Connection, rows: list[tuple[str, str, float]]) -> int:
    with conn.transaction(), conn.cursor() as cur:
        _source(cur, "hpa")
        cur.execute("SELECT id FROM gene")
        known = {r[0] for r in cur.fetchall()}
        keep = [r for r in rows if r[0] in known]
        guard_shrink(cur, "HPA", "SELECT count(*) FROM gene_expression", len(keep))
        cur.execute("DELETE FROM gene_expression")
        with cur.copy("COPY gene_expression (gene_id, tissue, ntpm) FROM STDIN") as copy:
            for r in keep:
                copy.write_row(r)
    log.info("HPA: %d expression values for %d genes", len(keep), len({r[0] for r in keep}))
    return len(keep)


# ------------------------------------------------------------------ Reactome


def parse_reactome(path: Path, id_pattern: str) -> list[tuple[str, str, str, str]]:
    """(entity id, pathway id, name, url) for Homo sapiens rows of a Reactome mapping file."""
    out = []
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 6 or parts[5] != "Homo sapiens" or not re.fullmatch(id_pattern, parts[0]):
                continue
            out.append((parts[0], parts[1], parts[3], parts[2]))
    return out


def load_reactome(conn: psycopg.Connection, genes: list[tuple], chebi: list[tuple]) -> int:
    with conn.transaction(), conn.cursor() as cur:
        _source(cur, "reactome")
        cur.execute("SELECT id FROM gene")
        known_genes = {r[0] for r in cur.fetchall()}
        cur.execute("SELECT id, regexp_replace(chebi_id, '^CHEBI:', '') FROM molecule WHERE chebi_id IS NOT NULL")
        by_chebi: dict[str, list[str]] = {}
        for mid, chebi_num in cur.fetchall():
            by_chebi.setdefault(chebi_num, []).append(mid)
        rows = {("gene", g, p, n, u) for g, p, n, u in genes if g in known_genes}
        for c, p, n, u in chebi:
            for mid in by_chebi.get(c, []):
                rows.add(("molecule", mid, p, n, u))
        guard_shrink(cur, "Reactome", "SELECT count(*) FROM xref_pathway WHERE source_id = 'reactome'", len(rows))
        cur.execute("DELETE FROM xref_pathway WHERE source_id = 'reactome'")
        with cur.copy(
            "COPY xref_pathway (entity_kind, entity_id, source_id, pathway_id, name, url) FROM STDIN"
        ) as copy:
            for kind, eid, p, n, u in rows:
                copy.write_row((kind, eid, "reactome", p, n, u))
    log.info("Reactome: %d pathway links", len(rows))
    return len(rows)


# ------------------------------------------------------------------ NCBI gene2pubmed


def parse_gene2pubmed(path: Path, tax_id: str = "9606") -> dict[str, int]:
    """Papers per NCBI Gene id for one species, from gene2pubmed (gzipped or not)."""
    opener = gzip.open if path.suffix == ".gz" else open
    counts: dict[str, int] = {}
    with opener(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            if not line.startswith(tax_id + "\t"):
                continue
            gene = line.split("\t", 2)[1]
            counts[gene] = counts.get(gene, 0) + 1
    return counts


def load_publications(conn: psycopg.Connection, counts: dict[str, int]) -> int:
    with conn.transaction(), conn.cursor() as cur:
        _source(cur, "ncbi-gene")
        cur.execute("SELECT id, entrez_id FROM gene WHERE entrez_id IS NOT NULL")
        rows = [(counts.get(str(entrez).split(".")[0], 0), gid) for gid, entrez in cur.fetchall()]
        guard_shrink(
            cur, "NCBI gene2pubmed", "SELECT count(*) FROM gene WHERE publications > 0", sum(1 for n, _ in rows if n)
        )
        cur.executemany("UPDATE gene SET publications = %s WHERE id = %s", rows)
    log.info("NCBI gene2pubmed: publication counts for %d genes", len(rows))
    return len(rows)


# ------------------------------------------------------------------ Europe PMC paper records


@dataclass
class Paper:
    pmid: str
    doi: str | None
    title: str | None
    year: int | None
    journal: str | None
    authors: list[dict]
    pub_types: list[str] = field(default_factory=list)
    species: list[str] = field(default_factory=list)

    @property
    def is_review(self) -> bool:
        return any(t.lower() in ("review", "systematic review") for t in self.pub_types)


# MeSH descriptor -> species label. PubMed indexers assign these by hand, so they say what a paper
# studied (not how strong its evidence is).
MESH_SPECIES = {
    "Humans": "human",
    "Mice": "mouse",
    "Rats": "rat",
    "Cattle": "cow",
    "Swine": "pig",
    "Rabbits": "rabbit",
    "Dogs": "dog",
    "Chickens": "chicken",
    "Guinea Pigs": "guinea pig",
    "Cricetinae": "hamster",
    "Saccharomyces cerevisiae": "yeast",
    "Escherichia coli": "bacteria",
    "Bacteria": "bacteria",
    "Drosophila melanogaster": "fly",
    "Caenorhabditis elegans": "worm",
    "Zebrafish": "zebrafish",
    "Plants": "plant",
}


def mesh_species(record: dict) -> list[str]:
    mesh = {h.get("descriptorName") for h in (record.get("meshHeadingList") or {}).get("meshHeading", [])}
    out: list[str] = []
    for descriptor, label in MESH_SPECIES.items():
        if descriptor in mesh and label not in out:
            out.append(label)
    return out


def parse_europepmc(payload: dict) -> list[Paper]:
    """Papers from a Europe PMC search response (resultType=core)."""
    out = []
    for r in payload.get("resultList", {}).get("result", []):
        if not r.get("pmid"):
            continue
        authors = []
        for a in (r.get("authorList") or {}).get("author", []):
            name = a.get("fullName") or " ".join(x for x in (a.get("firstName"), a.get("lastName")) if x)
            if not name:
                continue
            orcid = a.get("authorId") or {}
            affs = (a.get("authorAffiliationDetailsList") or {}).get("authorAffiliation") or []
            authors.append(
                {
                    "name": name,
                    "orcid": orcid.get("value") if orcid.get("type") == "ORCID" else None,
                    "affiliation": affs[0].get("affiliation") if affs else None,
                }
            )
        year = r.get("pubYear")
        out.append(
            Paper(
                pmid=str(r["pmid"]),
                doi=r.get("doi"),
                title=r.get("title"),
                year=int(year) if year and str(year).isdigit() else None,
                journal=(r.get("journalInfo") or {}).get("journal", {}).get("title") or r.get("journalTitle"),
                authors=authors,
                pub_types=list((r.get("pubTypeList") or {}).get("pubType", [])),
                species=mesh_species(r),
            )
        )
    return out


def fetch_europepmc(pmids: list[str], batch: int = 100) -> list[Paper]:
    papers: list[Paper] = []
    for i in range(0, len(pmids), batch):
        ids = pmids[i : i + batch]
        params = urllib.parse.urlencode(
            {
                "query": f"SRC:MED AND EXT_ID:({' OR '.join(ids)})",
                "resultType": "core",
                "format": "json",
                "pageSize": str(batch),
            }
        )
        papers.extend(parse_europepmc(_get_json(f"{EUROPEPMC_SEARCH}?{params}")))
        time.sleep(0.2)
    return papers


def _get_json(url: str, attempts: int = 4, timeout: int = 120):
    """GET a JSON API, retrying server errors and dropped connections (Europe PMC returns
    occasional 500s that made a whole Sync data run fail)."""
    for attempt in range(1, attempts + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "pathways-importer"})
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.load(res)
        except urllib.error.HTTPError as exc:
            if (exc.code < 500 and exc.code != 429) or attempt == attempts:
                raise
            log.warning("HTTP %s from %s; retrying (%d/%d)", exc.code, url.split("?")[0], attempt, attempts - 1)
        except (OSError, http.client.HTTPException, json.JSONDecodeError) as exc:
            if attempt == attempts:
                raise
            log.warning("Request to %s failed (%s); retrying (%d/%d)", url.split("?")[0], exc, attempt, attempts - 1)
        time.sleep(10 * attempt)


PAPER_CHUNK = 500


def cited_pmids(conn: psycopg.Connection, only_missing: bool = True) -> list[str]:
    with conn.cursor() as cur:
        cur.execute(
            "SELECT DISTINCT e.ref FROM evidence e WHERE e.kind = 'pmid'"
            + (
                " AND NOT EXISTS (SELECT 1 FROM paper p WHERE p.pmid = e.ref AND p.details_at IS NOT NULL)"
                if only_missing
                else ""
            )
            + " ORDER BY 1"
        )
        return [r[0] for r in cur.fetchall()]


def load_papers(conn: psycopg.Connection, papers: list[Paper]) -> int:
    with conn.transaction(), conn.cursor() as cur:
        _source(cur, "europepmc")
        for p in papers:
            cur.execute(
                """INSERT INTO paper
                     (pmid, doi, title, year, journal, authors, pub_types, species, is_review, details_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                   ON CONFLICT (pmid) DO UPDATE SET doi = EXCLUDED.doi, title = EXCLUDED.title,
                     year = EXCLUDED.year, journal = EXCLUDED.journal, authors = EXCLUDED.authors,
                     pub_types = EXCLUDED.pub_types, species = EXCLUDED.species,
                     is_review = EXCLUDED.is_review, details_at = now()""",
                (p.pmid, p.doi, p.title, p.year, p.journal, Jsonb(p.authors), p.pub_types, p.species, p.is_review),
            )
    log.info("Europe PMC: %d paper records", len(papers))
    return len(papers)


def record_snapshot(conn: psycopg.Connection) -> None:
    """Store today's per-pathway knowledge counts, for change over time on the landscape page."""
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("SELECT record_landscape_snapshot()")


def run_all(
    conn: psycopg.Connection,
    cache: Path,
    only: set[str] | None = None,
    refresh: bool = False,
    reconnect: Callable[[], psycopg.Connection] | None = None,
) -> None:
    """Run each source on its own, so one failing download doesn't stop the others. Raises at the end if any failed.

    Downloads can take many minutes, and Neon closes connections that sit idle that long. So each
    source downloads first and only then touches the database, reconnecting (with `reconnect`) if
    the connection was dropped in the meantime.
    """
    want = only or {"uniprot", "hpa", "reactome", "summaries", "publications", "papers"}
    current = [conn]
    opened: list[psycopg.Connection] = []

    def live() -> psycopg.Connection:
        c = current[0]
        if not c.closed and not c.broken:
            try:
                c.execute("SELECT 1")
                c.commit()
                return c
            except psycopg.OperationalError:
                pass
        if reconnect is None:
            return c
        log.info("Database connection was dropped; reconnecting")
        current[0] = reconnect()
        opened.append(current[0])
        return current[0]

    def uniprot() -> None:
        proteins = parse_uniprot(download(UNIPROT_URL, cache / "uniprot-human.tsv.gz", refresh))
        load_uniprot(live(), proteins)

    def hpa() -> None:
        rows = parse_hpa(download(HPA_URL, cache / "hpa-rna-tissue.tsv.zip", refresh))
        load_hpa(live(), rows)

    def reactome() -> None:
        genes = parse_reactome(download(REACTOME_GENES_URL, cache / "Ensembl2Reactome.txt", refresh), r"ENSG\d+")
        chebi = parse_reactome(download(REACTOME_CHEBI_URL, cache / "ChEBI2Reactome.txt", refresh), r"\d+")
        load_reactome(live(), genes, chebi)

    def summaries() -> None:
        from pathways_import import summaries as summ

        summ.run(live(), cache / "reactome-pathways", refresh, live=live)

    def publications() -> None:
        counts = parse_gene2pubmed(download(GENE2PUBMED_URL, cache / "gene2pubmed.gz", refresh))
        load_publications(live(), counts)

    def papers() -> None:
        c = live()
        pmids = cited_pmids(c, only_missing=not refresh)
        # End the read transaction before minutes of Europe PMC calls: Neon drops connections left
        # idle in a transaction. Store in chunks so a late failure keeps what was already fetched.
        c.commit()
        for i in range(0, len(pmids), PAPER_CHUNK):
            batch = fetch_europepmc(pmids[i : i + PAPER_CHUNK])
            load_papers(live(), batch)

    steps = {
        "uniprot": uniprot,
        "hpa": hpa,
        "reactome": reactome,
        "summaries": summaries,
        "publications": publications,
        "papers": papers,
    }
    failed = []
    try:
        for name, step in steps.items():
            if name not in want:
                continue
            try:
                step()
            except Exception:
                log.exception("%s failed; continuing with the other sources", name)
                c = current[0]
                if not c.closed and not c.broken:
                    c.rollback()
                failed.append(name)
        record_snapshot(live())
    finally:
        for c in opened:
            c.close()
    if failed:
        raise SystemExit(f"Enrichment failed for: {', '.join(failed)}")
