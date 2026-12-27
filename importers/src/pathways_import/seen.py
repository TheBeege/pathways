"""Molecules seen in people that the model lacks, and reactions human enzymes run that it lacks.

Human-GEM only holds molecules some reaction makes or uses (about 4,000 unique ones). Mass
spectrometry and the literature report many more in human samples. This module lists those from
open sources and sorts each by how close it is to being placed:

* ChEBI (CC BY 4.0) records where each compound has been found ("compound origins": species,
  body component, and the MetaboLights study or paper that says so) and tags many compounds with
  the role "human metabolite". MetaboLights is EMBL-EBI's archive of metabolomics studies; its
  curators put what each study measured into ChEBI, so an origin from MetaboLights means a study
  detected the compound in human samples.
* Rhea (CC BY 4.0) is the reference set of enzyme reactions, with ChEBI ids for every participant.
* UniProt (CC BY 4.0) says which reviewed human proteins catalyse which Rhea reactions.

From those: is the molecule already in the model; if not, does any Rhea reaction use it, and does
a human enzyme run that reaction. Separately, Rhea reactions a human enzyme runs that the model
lacks. HMDB and Metabolomics Workbench are left out on purpose: HMDB is CC BY-NC and the
Workbench has no data licence, so neither can go into Pathways' CC BY downloads.

Everything is rebuilt each sync. Nothing here is a claim: these are leads for curators.
"""

from __future__ import annotations

import csv
import gzip
import logging
import re
import sys
import urllib.parse
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from pathways_import.enrich import UNIPROT_URL, Protein, ShrinkError, guard_shrink, parse_uniprot, rhea_master
from pathways_import.http import download, saved_headers

log = logging.getLogger(__name__)

CHEBI_BASE = "https://ftp.ebi.ac.uk/pub/databases/chebi/flat_files/"
CHEBI_TABLES = (
    "compounds",
    "relation",
    "relation_type",
    "compound_origins",
    "source",
    "names",
    "chemical_data",
    "structures",
)
RHEA_URL = "https://www.rhea-db.org/rhea/?" + urllib.parse.urlencode(
    {"query": "", "columns": "rhea-id,equation,chebi-id,ec,uniprot", "format": "tsv", "limit": "100000"}
)

HUMAN_METABOLITE = "CHEBI:77746"
# Roles that mark a compound as coming from outside the body. A compound that is also a human
# metabolite isn't counted as exogenous (adenosine is a drug too).
EXOGENOUS_ROLES = {
    "CHEBI:23888",  # drug
    "CHEBI:35703",  # xenobiotic
    "CHEBI:78298",  # environmental contaminant
    "CHEBI:25944",  # pesticide
}
PROTON, WATER = "CHEBI:15378", "CHEBI:15377"
# Rhea reactions on proteins, nucleic acids, carrier proteins and polymers. Human-GEM models
# small-molecule metabolism, so these are listed apart rather than as missing metabolism.
MACROMOLECULE = re.compile(
    r"\[[^\]]*(protein|RNA|DNA|histone|carrier|redoxin|cytochrome|peptide|enzyme|chain|ubiquitin|SUMO|"
    r"NEDD8|lipoyl|subunit|domain|complex|ribosom|glycogen|polysaccharide|glucan|mucin|collagen)[^\]]*\]"
    r"|\(n\)|\(n\+1\)|\(n-1\)",
    re.I,
)
TRANSPORT = re.compile(r"\((in|out)\)")
FAMILY_MIN = 5  # a ChEBI class names a family once this many human molecules sit directly under it
MAX_ORIGINS = 12
SHRINK_FLOOR = 50


def chebi_curie(value: str | int | None) -> str | None:
    m = re.search(r"(\d+)", str(value or ""))
    return f"CHEBI:{int(m.group(1))}" if m else None


def split_ids(value: str | None) -> list[str]:
    return [x for x in re.split(r"[;,\s|]+", value or "") if x]


def norm_name(name: str | None) -> str:
    """Names compared loosely: case, spaces, dashes, brackets and Greek spellings ignored."""
    s = (name or "").lower()
    s = re.sub(r"<[^>]+>", "", s)
    for greek, latin in (("α", "alpha"), ("β", "beta"), ("γ", "gamma"), ("δ", "delta"), ("ω", "omega")):
        s = s.replace(greek, latin)
    return re.sub(r"[^a-z0-9]", "", s)


def read_tsv(path: Path) -> Iterator[dict[str, str]]:
    csv.field_size_limit(sys.maxsize)
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8", newline="") as fh:
        yield from csv.DictReader(fh, delimiter="\t")


def _col(row: dict[str, str], *names: str) -> str:
    for n in names:
        if n in row and row[n] is not None:
            return row[n]
    raise KeyError(f"none of {names} in columns {list(row)}")


# ------------------------------------------------------------------ ChEBI


@dataclass
class Origin:
    source: str
    accession: str | None
    component: str | None
    detected: bool


@dataclass
class Chebi:
    names: dict[str, str] = field(default_factory=dict)
    formulas: dict[str, str] = field(default_factory=dict)
    smiles: dict[str, str] = field(default_factory=dict)
    synonyms: dict[str, set[str]] = field(default_factory=dict)  # id -> normalised names
    parents: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))  # is_a
    roles: dict[str, set[str]] = field(default_factory=lambda: defaultdict(set))  # has_role
    origins: dict[str, list[Origin]] = field(default_factory=lambda: defaultdict(list))
    _uf: dict[str, str] = field(default_factory=dict)  # charge forms and tautomers

    def root(self, cid: str) -> str:
        """One id per set of charge forms and tautomers (L-lactic acid and L-lactate share one)."""
        uf = self._uf
        path = []
        while uf.get(cid, cid) != cid:
            path.append(cid)
            cid = uf[cid]
        for p in path:
            uf[p] = cid
        return cid

    def join(self, a: str, b: str) -> None:
        ra, rb = self.root(a), self.root(b)
        if ra != rb:
            self._uf[max(ra, rb)] = min(ra, rb)

    def descendants(self, cid: str) -> set[str]:
        children: dict[str, set[str]] = defaultdict(set)
        for child, ps in self.parents.items():
            for p in ps:
                children[p].add(child)
        out, todo = {cid}, [cid]
        while todo:
            for c in children.get(todo.pop(), ()):
                if c not in out:
                    out.add(c)
                    todo.append(c)
        return out

    def ancestors(self, cid: str, depth: int) -> set[str]:
        out: set[str] = set()
        level = {cid}
        for _ in range(depth):
            level = {p for c in level for p in self.parents.get(c, ())} - out
            out |= level
        return out


def is_human(row: dict[str, str]) -> bool:
    acc = row.get("species_accession") or ""
    text = (row.get("species_text") or "").strip().lower()
    return re.search(r"(^|\D)9606$", acc.strip()) is not None or text.startswith("homo sapiens")


def parse_chebi(files: dict[str, Path]) -> Chebi:
    """Read ChEBI's flat files (the ChEBI 2.0 layout: one TSV per database table, primary ids only)."""
    data = Chebi()
    for row in read_tsv(files["compounds"]):
        cid = chebi_curie(_col(row, "chebi_accession", "id"))
        if cid:
            data.names[cid] = (row.get("ascii_name") or "").strip() or _col(row, "name").strip()
    for row in read_tsv(files["chemical_data"]):
        cid = chebi_curie(_col(row, "compound_id"))
        formula = (row.get("formula") or "").strip()
        if cid and formula and cid not in data.formulas:
            data.formulas[cid] = formula

    # structures.tsv is the biggest file by far (molfiles); only SMILES is read out of it.
    for row in read_tsv(files["structures"]):
        cid = chebi_curie(_col(row, "compound_id"))
        smiles = (row.get("smiles") or "").strip()
        default = (row.get("default_structure") or "").strip().lower() in ("true", "t", "1", "y")
        if cid and smiles and (default or cid not in data.smiles):
            data.smiles[cid] = smiles

    types = {_col(r, "id"): _col(r, "code", "name") for r in read_tsv(files["relation_type"])}
    rows = [
        (types.get(_col(r, "relation_type_id")), chebi_curie(_col(r, "init_id")), chebi_curie(_col(r, "final_id")))
        for r in read_tsv(files["relation"])
    ]
    # The docs don't say which end is the subject. Roles are the objects of has_role, and
    # "human metabolite" is a role, so whichever column holds it is the object column.
    final_is_object = sum(1 for t, _, f in rows if t == "has_role" and f == HUMAN_METABOLITE) >= sum(
        1 for t, i, _ in rows if t == "has_role" and i == HUMAN_METABOLITE
    )
    for kind, a, b in rows:
        if not a or not b:
            continue
        subj, obj = (a, b) if final_is_object else (b, a)
        if kind == "is_a":
            data.parents[subj].add(obj)
        elif kind == "has_role":
            data.roles[subj].add(obj)
        elif kind in ("is_conjugate_acid_of", "is_conjugate_base_of", "is_tautomer_of"):
            data.join(subj, obj)

    sources = {_col(r, "id"): _col(r, "name", "title") for r in read_tsv(files["source"])}
    for row in read_tsv(files["compound_origins"]):
        if not is_human(row):
            continue
        cid = chebi_curie(_col(row, "compound_id"))
        if not cid:
            continue
        source = sources.get(row.get("source_id") or "", "") or "ChEBI"
        accession = (row.get("source_accession") or "").strip() or None
        detected = "metabolights" in source.lower() or (accession or "").upper().startswith("MTBLS")
        component = (row.get("component_text") or "").strip() or None
        data.origins[cid].append(Origin("MetaboLights" if detected else source, accession, component, detected))

    # Synonyms only for real molecules (with a formula): a few hundred thousand short strings.
    for row in read_tsv(files["names"]):
        cid = chebi_curie(_col(row, "compound_id"))
        if cid in data.formulas:
            n = norm_name(row.get("ascii_name") or row.get("name"))
            if n:
                data.synonyms.setdefault(cid, set()).add(n)
    for cid in data.formulas:
        if cid in data.names:
            data.synonyms.setdefault(cid, set()).add(norm_name(data.names[cid]))
    return data


def human_set(chebi: Chebi) -> set[str]:
    """Compounds ChEBI places in humans: an origin in Homo sapiens, or a human-metabolite role."""
    human_roles = chebi.descendants(HUMAN_METABOLITE)
    tagged = {c for c, roles in chebi.roles.items() if roles & human_roles}
    # Ontology classes (no formula) and the roles themselves aren't molecules anyone can place.
    return {c for c in set(chebi.origins) | tagged if c in chebi.formulas}


# ------------------------------------------------------------------ Rhea


@dataclass
class RheaReaction:
    rhea_id: str
    equation: str
    chebi_ids: list[str]
    ec_codes: list[str]
    enzymes: int  # UniProt entries, any organism

    @property
    def kind(self) -> str:
        if TRANSPORT.search(self.equation):
            return "transport"
        if MACROMOLECULE.search(self.equation):
            return "macromolecule"
        return "small_molecule"


def parse_rhea(path: Path) -> list[RheaReaction]:
    out = []
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8", newline="") as fh:
        reader = csv.reader(fh, delimiter="\t")
        next(reader, None)  # header: Reaction identifier, Equation, ChEBI identifier, EC number, Enzymes
        for row in reader:
            if len(row) < 3 or not row[0].startswith("RHEA:"):
                continue
            master = rhea_master(row[0]) or row[0]
            chebis = [c for c in (chebi_curie(x) for x in split_ids(row[2])) if c]
            ecs = [x.removeprefix("EC:") for x in split_ids(row[3] if len(row) > 3 else "")]
            try:
                n = int(row[4]) if len(row) > 4 and row[4].strip() else 0
            except ValueError:
                n = 0
            out.append(RheaReaction(master, row[1].strip(), chebis, ecs, n))
    return out


# ------------------------------------------------------------------ the model


@dataclass
class ModelFacts:
    molecules: dict[str, tuple[str, list[str]]]  # id -> (name, chebi ids)
    rhea_masters: set[str]
    reaction_chebis: list[list[str]]  # per reaction, ChEBI ids of its participants (unmapped -> skipped)


def model_facts(conn: psycopg.Connection) -> ModelFacts:
    with conn.cursor() as cur:
        cur.execute("SELECT id, name, chebi_id FROM molecule")
        molecules = {mid: (name, [c for c in (chebi_curie(x) for x in split_ids(ch)) if c]) for mid, name, ch in cur}
        cur.execute("SELECT rhea_id FROM reaction WHERE rhea_id IS NOT NULL")
        masters = {m for (r,) in cur for m in (rhea_master(x) for x in split_ids(r)) if m}
        cur.execute(
            """SELECT rp.reaction_id, array_agg(DISTINCT m.chebi_id) FILTER (WHERE m.chebi_id IS NOT NULL),
                      bool_and(m.chebi_id IS NOT NULL)
               FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id GROUP BY rp.reaction_id"""
        )
        reactions = [
            [c for v in (chebis or []) for c in (chebi_curie(x) for x in split_ids(v)) if c]
            for _, chebis, complete in cur
            if complete
        ]
    return ModelFacts(molecules, masters, reactions)


# ------------------------------------------------------------------ putting it together


@dataclass
class HumanMolecule:
    chebi_id: str
    name: str
    formula: str | None
    smiles: str | None
    evidence: str
    study_count: int
    components: list[str]
    origins: list[dict]
    exogenous: bool
    family_id: str | None
    family_name: str | None
    molecule_id: str | None
    matched_by: str | None
    rhea_status: str
    rhea_ids: list[str]
    rhea_ecs: list[str]
    genes: list[str]


@dataclass
class MissingReaction:
    rhea_id: str
    equation: str
    ec_codes: list[str]
    chebi_ids: list[str]
    enzymes: list[dict]
    experimental: bool
    kind: str
    participants: int
    in_model: int
    new_molecules: list[dict]


@dataclass
class Result:
    molecules: list[HumanMolecule]
    reactions: list[MissingReaction]
    stats: dict[str, int]


def human_enzymes(proteins: list[Protein]) -> dict[str, list[dict]]:
    """Rhea master id -> the reviewed human proteins that catalyse it."""
    out: dict[str, list[dict]] = defaultdict(list)
    for p in proteins:
        for act in p.activities:
            if act.rhea and not any(e["accession"] == p.accession for e in out[act.rhea]):
                out[act.rhea].append(
                    {
                        "accession": p.accession,
                        "symbol": p.symbol,
                        "experimental": act.experimental,
                        "pmids": act.pmids[:5],
                    }
                )
    return out


def build(chebi: Chebi, rhea: list[RheaReaction], enzymes: dict[str, list[dict]], model: ModelFacts) -> Result:
    stats: Counter[str] = Counter()
    root = chebi.root
    trivial = {root(PROTON), root(WATER)}

    # Model molecules by ChEBI id, by charge-form set, and by name.
    by_chebi: dict[str, str] = {}
    by_root: dict[str, str] = {}
    by_name: dict[str, str] = {}
    for mid, (name, chebis) in sorted(model.molecules.items()):
        for c in chebis:
            by_chebi.setdefault(c, mid)
            by_root.setdefault(root(c), mid)
        by_name.setdefault(norm_name(name), mid)
    model_roots = set(by_root)

    # Rhea: which reactions use each molecule (by charge-form set), and who runs them.
    uses: dict[str, set[str]] = defaultdict(set)
    rhea_by_id = {}
    for r in rhea:
        rhea_by_id[r.rhea_id] = r
        for c in r.chebi_ids:
            uses[root(c)].add(r.rhea_id)

    def ecs_of(ids: list[str]) -> list[str]:
        """The EC numbers of these Rhea reactions, fully specified ones first."""
        out = {e for m in ids for e in rhea_by_id[m].ec_codes if e.count(".") == 3 and "-" not in e}
        return sorted(out)[:6]

    def placement(cid: str) -> tuple[str, list[str], list[str], list[str]]:
        found = uses.get(root(cid), set())
        human = sorted(m for m in found if m in enzymes)
        if human:
            genes = sorted({e["symbol"] for m in human for e in enzymes[m] if e.get("symbol")})
            return "human_enzyme", human[:8], ecs_of(human), genes[:8]
        for anc in sorted(chebi.ancestors(cid, 3)):
            classed = sorted(m for m in uses.get(root(anc), ()) if m in enzymes)
            if classed:
                genes = sorted({e["symbol"] for m in classed for e in enzymes[m] if e.get("symbol")})
                return "class_reaction", classed[:8], ecs_of(classed), genes[:8]
        ordered = sorted(found)
        if any(rhea_by_id[m].enzymes > 0 for m in found):
            return "other_enzyme", ordered[:8], ecs_of(ordered), []
        if found:
            return "no_enzyme", ordered[:8], ecs_of(ordered), []
        return "none", [], [], []

    # Families: the ChEBI class with the most human molecules directly under it.
    seen = human_set(chebi)
    under: Counter[str] = Counter(p for c in seen for p in chebi.parents.get(c, ()))
    human_roles = chebi.descendants(HUMAN_METABOLITE)

    molecules = []
    for cid in sorted(seen, key=lambda c: int(c.split(":")[1])):
        origins = chebi.origins.get(cid, [])
        detected = [o for o in origins if o.detected]
        roles = chebi.roles.get(cid, set())
        mid, how = by_chebi.get(cid), "chebi"
        if not mid:
            mid, how = by_root.get(root(cid)), "charge_form"
        if not mid:
            mid = next((by_name[n] for n in sorted(chebi.synonyms.get(cid, ())) if n in by_name), None)
            how = "name"
        status, rhea_ids, rhea_ecs, genes = placement(cid)
        fam = max(
            (p for p in chebi.parents.get(cid, ()) if under[p] >= FAMILY_MIN),
            key=lambda p: (under[p], p),
            default=None,
        )
        molecules.append(
            HumanMolecule(
                chebi_id=cid,
                name=chebi.names.get(cid, cid),
                formula=chebi.formulas.get(cid),
                smiles=chebi.smiles.get(cid),
                evidence="detected" if detected else "reported",
                study_count=len({o.accession for o in detected if o.accession}),
                components=sorted({o.component for o in origins if o.component})[:10],
                origins=[
                    {"source": o.source, "accession": o.accession, "component": o.component}
                    for o in sorted(origins, key=lambda o: (not o.detected, o.source, o.accession or ""))[:MAX_ORIGINS]
                ],
                exogenous=bool(roles & EXOGENOUS_ROLES) and not (roles & human_roles),
                family_id=fam,
                family_name=chebi.names.get(fam) if fam else None,
                molecule_id=mid,
                matched_by=how if mid else None,
                rhea_status=status,
                rhea_ids=rhea_ids,
                rhea_ecs=rhea_ecs,
                genes=genes,
            )
        )
        stats["in_model" if mid else f"gap_{status}"] += 1

    # Reactions human enzymes run that the model lacks.
    signatures = {frozenset(root(c) for c in chebis) - trivial for chebis in model.reaction_chebis}
    signatures.discard(frozenset())
    reactions = []
    for master, enz in sorted(enzymes.items()):
        r = rhea_by_id.get(master)
        if r is None:
            stats["rhea_unknown"] += 1
            continue
        if master in model.rhea_masters:
            stats["rhea_in_model"] += 1
            continue
        sig = frozenset(root(c) for c in r.chebi_ids) - trivial
        if sig and sig in signatures:
            stats["rhea_same_chemistry_in_model"] += 1
            continue
        parts = list(dict.fromkeys(r.chebi_ids))
        present = [c for c in parts if root(c) in model_roots or root(c) in trivial]
        new = [{"chebi_id": c, "name": chebi.names.get(c, c)} for c in parts if c not in present]
        reactions.append(
            MissingReaction(
                rhea_id=master,
                equation=r.equation,
                ec_codes=r.ec_codes,
                chebi_ids=parts,
                enzymes=enz,
                experimental=any(e["experimental"] for e in enz),
                kind=r.kind,
                participants=len(parts),
                in_model=len(present),
                new_molecules=new,
            )
        )
        stats[f"missing_{r.kind}"] += 1
    return Result(molecules, reactions, dict(stats))


def load(conn: psycopg.Connection, result: Result, versions: dict[str, str | None]) -> None:
    with conn.transaction(), conn.cursor() as cur:
        guard_shrink(
            cur,
            "Seen in humans",
            "SELECT count(*) FROM human_molecule",
            len(result.molecules),
            min_existing=SHRINK_FLOOR,
        )
        guard_shrink(
            cur,
            "Missing reactions",
            "SELECT count(*) FROM missing_reaction",
            len(result.reactions),
            min_existing=SHRINK_FLOOR,
        )
        for key, name, url in (
            ("chebi", "ChEBI", "https://www.ebi.ac.uk/chebi"),
            ("rhea", "Rhea", "https://www.rhea-db.org"),
        ):
            cur.execute(
                "INSERT INTO source (id, name, url, license, version, imported_at) "
                "VALUES (%s, %s, %s, 'CC BY 4.0', %s, now()) "
                "ON CONFLICT (id) DO UPDATE SET imported_at = now(), version = EXCLUDED.version, "
                "name = EXCLUDED.name, url = EXCLUDED.url, license = EXCLUDED.license",
                (key, name, url, versions.get(key)),
            )
        cur.execute("DELETE FROM human_molecule")
        cur.execute("DELETE FROM missing_reaction")
        with cur.copy(
            "COPY human_molecule (chebi_id, name, formula, smiles, evidence, study_count, components, origins, "
            "exogenous, family_id, family_name, molecule_id, matched_by, rhea_status, rhea_ids, rhea_ecs, genes) "
            "FROM STDIN"
        ) as copy:
            for m in result.molecules:
                copy.write_row(
                    (
                        m.chebi_id,
                        m.name,
                        m.formula,
                        m.smiles,
                        m.evidence,
                        m.study_count,
                        m.components,
                        Jsonb(m.origins),
                        m.exogenous,
                        m.family_id,
                        m.family_name,
                        m.molecule_id,
                        m.matched_by,
                        m.rhea_status,
                        m.rhea_ids,
                        m.rhea_ecs,
                        m.genes,
                    )
                )
        with cur.copy(
            "COPY missing_reaction (rhea_id, equation, ec_codes, chebi_ids, enzymes, experimental, kind, "
            "participants, in_model, new_molecules) FROM STDIN"
        ) as copy:
            for r in result.reactions:
                copy.write_row(
                    (
                        r.rhea_id,
                        r.equation,
                        r.ec_codes,
                        r.chebi_ids,
                        Jsonb(r.enzymes),
                        r.experimental,
                        r.kind,
                        r.participants,
                        r.in_model,
                        Jsonb(r.new_molecules),
                    )
                )


def fetch(cache: Path, enrich_cache: Path, refresh: bool) -> tuple[dict[str, Path], Path, Path]:
    # EBI's file server often refuses connections, so eight files need more tries than usual.
    chebi = {
        t: download(f"{CHEBI_BASE}{t}.tsv.gz", cache / f"chebi-{t}.tsv.gz", refresh, attempts=8) for t in CHEBI_TABLES
    }
    rhea = download(RHEA_URL, cache / "rhea-reactions.tsv", refresh)
    # The same UniProt file enrich downloads; reused when enrich ran first in this job.
    uniprot = download(UNIPROT_URL, enrich_cache / "uniprot-human.tsv.gz", refresh)
    return chebi, rhea, uniprot


def run(conn: psycopg.Connection, cache: Path, enrich_cache: Path, refresh: bool = False, reconnect=None) -> Result:
    # Download and compute before touching the database: Neon drops connections left idle.
    chebi_files, rhea_path, uniprot_path = fetch(cache, enrich_cache, refresh)
    chebi = parse_chebi(chebi_files)
    rhea = parse_rhea(rhea_path)
    if len(rhea) < 5000:
        raise ShrinkError(f"Rhea: only {len(rhea)} reactions parsed; the download looks cut short.")
    enzymes = human_enzymes(parse_uniprot(uniprot_path))
    log.info(
        "ChEBI: %d compounds, %d with human origins; Rhea: %d reactions, %d run by human enzymes",
        len(chebi.names),
        len(chebi.origins),
        len(rhea),
        len(enzymes),
    )
    versions = {
        "chebi": saved_headers(chebi_files["compounds"]).get("Last-Modified"),
        "rhea": saved_headers(rhea_path).get("Last-Modified"),
    }
    if reconnect is not None:
        with reconnect() as fresh:
            result = build(chebi, rhea, enzymes, model_facts(fresh))
            load(fresh, result, versions)
    else:
        result = build(chebi, rhea, enzymes, model_facts(conn))
        load(conn, result, versions)
    log.info(
        "Seen in humans: %d molecules, %d missing reactions; %s",
        len(result.molecules),
        len(result.reactions),
        ", ".join(f"{k}={v}" for k, v in sorted(result.stats.items())),
    )
    return result


__all__ = ["run", "build", "parse_chebi", "parse_rhea", "human_set", "Chebi", "RheaReaction", "ModelFacts"]
