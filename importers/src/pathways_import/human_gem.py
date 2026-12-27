"""Import Human-GEM (https://github.com/SysBioChalmers/Human-GEM, CC BY 4.0).

The model YAML holds reactions, metabolites, genes and subsystems. The TSV files beside it hold
cross-references to other databases. A run replaces every row that came from Human-GEM in one
transaction, so readers never see a half-loaded database.
"""

import csv
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
import yaml

from pathways_import import history, http

log = logging.getLogger(__name__)

SOURCE_ID = "human-gem"
# The Human-GEM release Sync data imports. Pinned so a new upstream release can't land unseen:
# upgrade on purpose (see docs/human-gem-upgrades.md), after a dry run shows what it removes.
RELEASE = "v2.2.0"
RAW_BASE = "https://raw.githubusercontent.com/SysBioChalmers/Human-GEM/{ref}/model/"
FILES = ("Human-GEM.yml", "reactions.tsv", "metabolites.tsv", "genes.tsv")

PATHWAY_KIND = {
    "Transport reactions": "transport",
    "Exchange/demand reactions": "exchange",
    "Artificial reactions": "other",
    "Isolated": "other",
    "Miscellaneous": "other",
    "Pool reactions": "other",
    # Lumped pseudo-reactions: no single enzyme does these, so they aren't gaps (migration 017).
    "Protein assembly": "other",
    "Protein degradation": "other",
    "Dietary fiber binding": "other",
}

GENE_ID = re.compile(r"ENSG\d+")
PMID = re.compile(r"(?:PMID|PubMed)\s*:\s*(\d+)", re.IGNORECASE)


@dataclass
class Model:
    version: str
    compartments: dict[str, str]
    molecules: list[dict] = field(default_factory=list)
    genes: list[dict] = field(default_factory=list)
    reactions: list[dict] = field(default_factory=list)
    participants: list[tuple] = field(default_factory=list)  # (reaction, molecule, compartment, stoichiometry)
    pathways: dict[str, dict] = field(default_factory=dict)
    pathway_reactions: list[tuple] = field(default_factory=list)
    gene_claims: list[tuple] = field(default_factory=list)  # (reaction, gene)
    references: dict[str, list[str]] = field(default_factory=dict)  # reaction -> PMIDs


def loaded_ref(conn: psycopg.Connection) -> str:
    """The release tag of the Human-GEM version in the database (RELEASE if none is loaded yet).
    Differs from RELEASE only while an upgrade is held back by the conflicts queue."""
    row = conn.execute("SELECT version FROM source WHERE id = %s", (SOURCE_ID,)).fetchone()
    conn.rollback()
    if not row or not row[0] or row[0] == "unknown":
        return RELEASE
    return "v" + row[0].lstrip("v")


def download(dest: Path, ref: str = RELEASE) -> Path:
    dest.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        target = dest / name
        if target.exists():
            continue
        url = RAW_BASE.format(ref=ref) + name
        log.info("Downloading %s", url)
        http.download(url, target, refresh=True, timeout=120, backoff=5)
    return dest


def refresh_gap(cur: psycopg.Cursor) -> None:
    """Refresh the gap view without blocking the site's readers (CONCURRENTLY) once migration
    020's unique index exists and the view is populated; a plain refresh otherwise."""
    cur.execute(
        "SELECT ispopulated AND to_regclass('public.gap_key') IS NOT NULL FROM pg_matviews "
        "WHERE schemaname = 'public' AND matviewname = 'gap'"
    )
    row = cur.fetchone()
    cur.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY gap" if row and row[0] else "REFRESH MATERIALIZED VIEW gap")
    # A refresh fires no trigger, so tell the site its cached copy of the gaps is old (migration 027).
    cur.execute("SELECT bump_content_version()")


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def _omap(value) -> dict:
    """PyYAML loads !!omap as a list of (key, value) pairs."""
    return dict(value) if isinstance(value, list) else value


def _read_tsv(path: Path, key: str) -> dict[str, dict]:
    with path.open(newline="", encoding="utf-8") as fh:
        return {row[key]: row for row in csv.DictReader(fh, delimiter="\t")}


def _blank(value: str | None) -> str | None:
    value = (value or "").strip()
    return value or None


class _Loader(getattr(yaml, "CSafeLoader", yaml.SafeLoader)):  # type: ignore[misc]
    """SafeLoader that reads only true/false as booleans. YAML 1.1 also reads yes/no/on/off, which
    turned nitric oxide (name and formula "NO") into False, stored as "f"."""


_Loader.yaml_implicit_resolvers = {
    k: [(tag, rx) for tag, rx in v if tag != "tag:yaml.org,2002:bool"]
    for k, v in yaml.SafeLoader.yaml_implicit_resolvers.items()
}
_Loader.add_implicit_resolver(
    "tag:yaml.org,2002:bool", re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$"), list("tTfF")
)


def parse(model_dir: Path) -> Model:
    log.info("Parsing Human-GEM from %s", model_dir)
    loader = _Loader
    with (model_dir / "Human-GEM.yml").open(encoding="utf-8") as fh:
        doc = _omap(yaml.load(fh, Loader=loader))

    meta = _omap(doc["metaData"])
    model = Model(version=str(meta.get("version", "unknown")), compartments=_omap(doc["compartments"]))

    rxn_xref = _read_tsv(model_dir / "reactions.tsv", "rxns")
    met_xref = _read_tsv(model_dir / "metabolites.tsv", "mets")
    gene_xref = _read_tsv(model_dir / "genes.tsv", "genes")

    # Metabolites are per compartment in the model; we store the compound once.
    met_compartment: dict[str, tuple[str, str]] = {}
    seen_molecules: set[str] = set()
    for raw in doc["metabolites"]:
        met = _omap(raw)
        x = met_xref.get(met["id"], {})
        molecule_id = _blank(x.get("metsNoComp")) or met["id"][:-1]
        met_compartment[met["id"]] = (molecule_id, met["compartment"])
        if molecule_id in seen_molecules:
            continue
        seen_molecules.add(molecule_id)
        model.molecules.append(
            {
                "id": molecule_id,
                "name": met["name"],
                "formula": _blank(met.get("formula")),
                "charge": met.get("charge"),
                "chebi_id": _blank(x.get("metChEBIID")),
                "kegg_id": _blank(x.get("metKEGGID")),
                "hmdb_id": _blank(x.get("metHMDBID")),
                "metanetx_id": _blank(x.get("metMetaNetXID")),
                "pubchem_id": _blank(x.get("metPubChemID")),
                "inchi": _blank(x.get("metInChI")),
                "smiles": _blank(x.get("metSmiles")),
            }
        )

    for raw in doc["genes"]:
        gene = _omap(raw)
        x = gene_xref.get(gene["id"], {})
        model.genes.append(
            {
                "id": gene["id"],
                "symbol": _blank(gene.get("name")) or _blank(x.get("geneSymbols")),
                "name": _blank(x.get("geneNames")),
                "uniprot_id": _blank(x.get("geneUniProtID")),
                "entrez_id": _blank(x.get("geneEntrezID")),
            }
        )
    known_genes = {g["id"] for g in model.genes}

    for raw in doc["reactions"]:
        rxn = _omap(raw)
        rid = rxn["id"]
        x = rxn_xref.get(rid, {})
        annotation = _omap(rxn.get("annotation") or {})
        ec_codes = [str(ec) for ec in annotation.get("ec-code") or []]
        rule = _blank(rxn.get("gene_reaction_rule"))
        model.reactions.append(
            {
                "id": rid,
                "name": rxn.get("name") or rid,
                "reversible": float(rxn.get("lower_bound", 0)) < 0,
                "spontaneous": x.get("spontaneous") == "1",
                "ec_codes": ec_codes,
                "gene_rule": rule,
                "rhea_id": _blank(x.get("rxnRheaID")),
                "reactome_id": _blank(x.get("rxnREACTOMEID")),
                "kegg_id": _blank(x.get("rxnKEGGID")),
                "bigg_id": _blank(x.get("rxnBiGGID")),
                "metanetx_id": _blank(x.get("rxnMetaNetXID")),
            }
        )
        for met_id, coeff in _omap(rxn["metabolites"]).items():
            molecule_id, compartment = met_compartment[met_id]
            model.participants.append((rid, molecule_id, compartment, coeff))

        for subsystem in rxn.get("subsystem") or []:
            slug = slugify(subsystem)
            model.pathways.setdefault(
                slug, {"id": slug, "name": subsystem, "kind": PATHWAY_KIND.get(subsystem, "metabolic")}
            )
            model.pathway_reactions.append((slug, rid))

        for gene_id in dict.fromkeys(GENE_ID.findall(rule or "")):
            if gene_id in known_genes:
                model.gene_claims.append((rid, gene_id))

        pmids = list(dict.fromkeys(PMID.findall(str(rxn.get("references") or ""))))
        model.references[rid] = pmids

    log.info(
        "Parsed Human-GEM %s: %d reactions, %d molecules, %d genes, %d pathways",
        model.version,
        len(model.reactions),
        len(model.molecules),
        len(model.genes),
        len(model.pathways),
    )
    return model


def _copy(cur: psycopg.Cursor, table: str, columns: list[str], rows) -> None:
    with cur.copy(f"COPY {table} ({', '.join(columns)}) FROM STDIN") as copy:
        for row in rows:
            copy.write_row(row)


def _upsert(cur: psycopg.Cursor, table: str, columns: list[str], rows) -> None:
    """Upsert rows by id and delete this source's rows that are no longer upstream.

    Entities are upserted rather than deleted and re-inserted so that community submissions and
    claims that point at them survive a re-import.
    """
    # ON COMMIT DROP only fires at the outermost commit: when load() runs inside a caller's open
    # transaction (twice in a row, say), the last run's table is still there.
    cur.execute(f"DROP TABLE IF EXISTS pg_temp.tmp_{table}")
    cur.execute(f"CREATE TEMP TABLE tmp_{table} (LIKE {table} INCLUDING DEFAULTS) ON COMMIT DROP")
    _copy(cur, f"tmp_{table}", columns, rows)
    updates = ", ".join(f"{c} = excluded.{c}" for c in columns if c != "id")
    cols = ", ".join(columns)
    cur.execute(f"INSERT INTO {table} ({cols}) SELECT {cols} FROM tmp_{table} ON CONFLICT (id) DO UPDATE SET {updates}")
    cur.execute(
        f"DELETE FROM {table} t WHERE t.source_id = %s AND NOT EXISTS (SELECT 1 FROM tmp_{table} n WHERE n.id = t.id)",
        (SOURCE_ID,),
    )


class CommunityDataError(RuntimeError):
    """The new model drops entities that contributors have worked on; loading would delete that work."""


# What contributors have made that hangs off each kind of Human-GEM entity and would be deleted
# with it (ON DELETE CASCADE). Votes, flags and notifications go with their submission.
# Each query takes the list of ids about to disappear.
COMMUNITY_DATA = {
    "reaction": [
        ("submissions", "SELECT reaction_id, count(*) FROM submission WHERE reaction_id = ANY(%s) GROUP BY 1"),
        (
            "community claims",
            "SELECT reaction_id, count(*) FROM claim WHERE source_id <> 'human-gem' AND reaction_id = ANY(%s) "
            "GROUP BY 1",
        ),
        (
            "main-route edits",
            "SELECT reaction_id, count(*) FROM pathway_route_step WHERE origin = 'curator' AND reaction_id = ANY(%s) "
            "GROUP BY 1",
        ),
    ],
    "molecule": [
        ("submissions", "SELECT molecule_id, count(*) FROM submission WHERE molecule_id = ANY(%s) GROUP BY 1"),
    ],
    "gene": [
        ("submissions", "SELECT gene_id, count(*) FROM submission WHERE gene_id = ANY(%s) GROUP BY 1"),
        (
            "community claims",
            "SELECT gene_id, count(*) FROM claim WHERE source_id <> 'human-gem' AND gene_id = ANY(%s) GROUP BY 1",
        ),
    ],
    "pathway": [
        ("saved layouts", "SELECT pathway_id, count(*) FROM pathway_layout WHERE pathway_id = ANY(%s) GROUP BY 1"),
        (
            "community summaries",
            "SELECT pathway_id, count(*) FROM pathway_summary WHERE source_id = 'community' "
            "AND pathway_id = ANY(%s) GROUP BY 1",
        ),
        (
            "summary proposals",
            "SELECT pathway_id, count(*) FROM summary_proposal WHERE pathway_id = ANY(%s) GROUP BY 1",
        ),
        (
            "main-route edits",
            "SELECT pathway_id, count(*) FROM pathway_route_step WHERE origin = 'curator' AND pathway_id = ANY(%s) "
            "GROUP BY 1",
        ),
    ],
}


def removed_ids(cur: psycopg.Cursor, model: Model) -> dict[str, list[str]]:
    """Human-GEM ids in the database that the new model no longer has, by table."""
    new = {
        "reaction": {r["id"] for r in model.reactions},
        "molecule": {m["id"] for m in model.molecules},
        "gene": {g["id"] for g in model.genes},
        "pathway": set(model.pathways),
    }
    out = {}
    for table, ids in new.items():
        cur.execute(f"SELECT id FROM {table} WHERE source_id = %s", (SOURCE_ID,))
        out[table] = sorted(row[0] for row in cur.fetchall() if row[0] not in ids)
    return out


def community_work(cur: psycopg.Cursor, removed: dict[str, list[str]]) -> dict[tuple[str, str], list[str]]:
    """{(table, id): ['2 submissions', ...]} for removed entities that have community work."""
    out: dict[tuple[str, str], list[str]] = {}
    for table, queries in COMMUNITY_DATA.items():
        ids = removed.get(table) or []
        if not ids:
            continue
        for label, sql in queries:
            cur.execute(sql, (ids,))
            for entity, n in sorted(cur.fetchall()):
                out.setdefault((table, entity), []).append(f"{n} {label}")
    return dict(sorted(out.items()))


def community_losses(cur: psycopg.Cursor, removed: dict[str, list[str]]) -> list[str]:
    """One line per kind of community data that loading would delete, e.g.
    'reaction MAR04394: 2 submissions'. Empty when nothing would be lost."""
    return [f"{t} {e}: {line}" for (t, e), lines in community_work(cur, removed).items() for line in lines]


def report_removals(conn: psycopg.Connection, model: Model) -> str:
    """Plain-text report for --dry-run: what loading this model would remove, and what community
    work that would delete. Read-only."""
    with conn.cursor() as cur:
        removed = removed_ids(cur, model)
        losses = community_losses(cur, removed)
    conn.rollback()
    lines = [f"Human-GEM {model.version} compared with the database:"]
    for table, ids in removed.items():
        sample = ", ".join(ids[:10]) + (" ..." if len(ids) > 10 else "")
        lines.append(f"  {len(ids)} {table} ids would be removed" + (f": {sample}" if ids else ""))
    if losses:
        lines.append("Community work that loading would delete (the load will refuse):")
        lines += [f"  {x}" for x in losses]
    else:
        lines.append("No community work would be deleted.")
    return "\n".join(lines)


def blocking_work(cur: psycopg.Cursor, model: Model) -> tuple[dict[str, list[str]], dict[tuple[str, str], list[str]]]:
    """Removed ids, and the community work on them that no curator has agreed to let go."""
    removed = removed_ids(cur, model)
    ok = history.accepted_removals(cur)
    work = {k: v for k, v in community_work(cur, removed).items() if k not in ok}
    return removed, work


def check_removals(cur: psycopg.Cursor, model: Model, allow_community_loss: bool = False) -> None:
    """Log what the new model removes, and refuse to load if that would delete community work
    (unless a curator accepted that removal in the conflicts queue)."""
    removed, work = blocking_work(cur, model)
    counts = {t: len(ids) for t, ids in removed.items() if ids}
    if counts:
        log.info("Human-GEM %s removes %s", model.version, counts)
    losses = [f"{t} {e}: {line}" for (t, e), lines in work.items() for line in lines]
    if not losses:
        return
    shown = "\n  ".join(losses[:50]) + (f"\n  ... and {len(losses) - 50} more" if len(losses) > 50 else "")
    if allow_community_loss:
        log.warning("Deleting community data as asked (--allow-deleting-community-data):\n  %s", shown)
        return
    raise CommunityDataError(
        f"Human-GEM {model.version} no longer has entities that contributors worked on; loading it would "
        f"delete their work:\n  {shown}\n"
        "Nothing was changed. Each one is now in the curators' conflicts queue (/review?tab=conflicts): accept the "
        "removal there, or move the work to the replacement first (a renamed subsystem gets a new pathway id). "
        "Or rerun with --allow-deleting-community-data if losing it is intended. See docs/human-gem-upgrades.md."
    )


def file_removal_conflicts(conn: psycopg.Connection, model: Model) -> int:
    """After a CommunityDataError: put each blocked removal in the curators' conflicts queue."""
    conn.rollback()
    with conn.cursor() as cur:
        removed, work = blocking_work(cur, model)
    conn.rollback()
    return history.record_removal_conflicts(conn, model, work, removed, SOURCE_ID)


MOLECULE_COLS = [
    "id", "name", "formula", "charge", "chebi_id", "kegg_id", "hmdb_id",
    "metanetx_id", "pubchem_id", "inchi", "smiles",
]  # fmt: skip
GENE_COLS = ["id", "symbol", "name", "uniprot_id", "entrez_id"]
REACTION_COLS = [
    "id", "name", "reversible", "spontaneous", "ec_codes", "gene_rule",
    "rhea_id", "reactome_id", "kegg_id", "bigg_id", "metanetx_id",
]  # fmt: skip


def load(conn: psycopg.Connection, model: Model, allow_community_loss: bool = False) -> None:
    """Sync the database with the parsed model in one transaction.

    Raises CommunityDataError, before changing anything, if the model drops a reaction, molecule,
    gene or pathway that contributors have work on (unless allow_community_loss)."""
    with conn.transaction(), conn.cursor() as cur:
        check_removals(cur, model, allow_community_loss)
        cur.execute(
            "INSERT INTO source (id, name, url, license, version, imported_at) VALUES (%s, %s, %s, %s, %s, now()) "
            "ON CONFLICT (id) DO UPDATE SET version = excluded.version, imported_at = excluded.imported_at",
            (SOURCE_ID, "Human-GEM", "https://github.com/SysBioChalmers/Human-GEM", "CC BY 4.0", model.version),
        )
        # History: what this release changes compared with the last import (nothing on a re-import).
        changes = history.diff_model(cur, model, SOURCE_ID)
        load_id = history.record_load(cur, SOURCE_ID, model.version, {"changes": history.summarize(changes)})
        history.save_changes(cur, load_id, changes)
        if changes:
            log.info("Human-GEM %s changes: %s", model.version, history.summarize(changes))
        for cid, name in model.compartments.items():
            cur.execute(
                "INSERT INTO compartment (id, name) VALUES (%s, %s) "
                "ON CONFLICT (id) DO UPDATE SET name = excluded.name",
                (cid, name),
            )

        # Relationships owned by this source are rebuilt from scratch.
        cur.execute(
            "DELETE FROM reaction_participant rp USING reaction r WHERE r.id = rp.reaction_id AND r.source_id = %s",
            (SOURCE_ID,),
        )
        cur.execute(
            "DELETE FROM pathway_reaction pr USING pathway p WHERE p.id = pr.pathway_id AND p.source_id = %s",
            (SOURCE_ID,),
        )
        # Claims are rebuilt too, but evidence that contributors attached to a Human-GEM claim
        # (a paper cited for an enzyme link the model already has) must survive: keep it aside
        # and re-attach it to the rebuilt claim below.
        cur.execute("DROP TABLE IF EXISTS pg_temp.tmp_kept_evidence, pg_temp.tmp_ref")
        cur.execute(
            "CREATE TEMP TABLE tmp_kept_evidence ON COMMIT DROP AS "
            "SELECT c.predicate, c.reaction_id, c.gene_id, e.kind, e.ref, e.evidence_type "
            "FROM evidence e JOIN claim c ON c.id = e.claim_id WHERE c.source_id = %s",
            (SOURCE_ID,),
        )
        cur.execute("DELETE FROM claim WHERE source_id = %s", (SOURCE_ID,))

        _upsert(
            cur,
            "molecule",
            MOLECULE_COLS + ["source_id"],
            ([m[c] for c in MOLECULE_COLS] + [SOURCE_ID] for m in model.molecules),
        )
        _upsert(cur, "gene", GENE_COLS + ["source_id"], ([g[c] for c in GENE_COLS] + [SOURCE_ID] for g in model.genes))
        _upsert(
            cur,
            "reaction",
            REACTION_COLS + ["source_id"],
            ([r[c] for c in REACTION_COLS] + [SOURCE_ID] for r in model.reactions),
        )
        _upsert(
            cur,
            "pathway",
            ["id", "name", "kind", "source_id"],
            ((p["id"], p["name"], p["kind"], SOURCE_ID) for p in model.pathways.values()),
        )

        _copy(
            cur,
            "reaction_participant",
            ["reaction_id", "molecule_id", "compartment_id", "stoichiometry"],
            model.participants,
        )
        _copy(cur, "pathway_reaction", ["pathway_id", "reaction_id"], model.pathway_reactions)
        _copy(
            cur,
            "claim",
            ["predicate", "reaction_id", "gene_id", "source_id"],
            (("catalyzed_by", rid, gid, SOURCE_ID) for rid, gid in model.gene_claims),
        )

        # One 'occurs' claim per reaction, carrying the model's literature references as evidence.
        cur.execute(
            "INSERT INTO claim (predicate, reaction_id, source_id) "
            "SELECT 'occurs', id, %s FROM reaction WHERE source_id = %s",
            (SOURCE_ID, SOURCE_ID),
        )
        cur.execute("CREATE TEMP TABLE tmp_ref (reaction_id text, pmid text) ON COMMIT DROP")
        _copy(
            cur,
            "tmp_ref",
            ["reaction_id", "pmid"],
            ((rid, pmid) for rid, pmids in model.references.items() for pmid in pmids),
        )
        cur.execute(
            "INSERT INTO evidence (claim_id, kind, ref) "
            "SELECT DISTINCT c.id, 'pmid', t.pmid FROM tmp_ref t "
            "JOIN claim c ON c.reaction_id = t.reaction_id AND c.predicate = 'occurs' AND c.source_id = %s",
            (SOURCE_ID,),
        )
        cur.execute(
            "INSERT INTO evidence (claim_id, kind, ref, evidence_type) "
            "SELECT DISTINCT ON (c.id, k.kind, k.ref) c.id, k.kind, k.ref, k.evidence_type FROM tmp_kept_evidence k "
            "JOIN claim c ON c.source_id = %s AND c.predicate = k.predicate AND c.reaction_id = k.reaction_id "
            "AND c.gene_id IS NOT DISTINCT FROM k.gene_id "
            "ON CONFLICT (claim_id, kind, ref) DO NOTHING",
            (SOURCE_ID,),
        )
        lost = cur.execute(
            "SELECT count(*) FROM tmp_kept_evidence k WHERE NOT EXISTS (SELECT 1 FROM claim c "
            "WHERE c.source_id = %s AND c.predicate = k.predicate AND c.reaction_id = k.reaction_id "
            "AND c.gene_id IS NOT DISTINCT FROM k.gene_id)",
            (SOURCE_ID,),
        ).fetchone()[0]
        if lost:
            log.warning("%d evidence rows pointed at links this Human-GEM version no longer has; dropped", lost)
        # Community edits to imported fields (a Rhea id or EC number) stick unless upstream changed them.
        history.apply_overrides(cur, model, SOURCE_ID)
        refresh_gap(cur)
        cur.execute("SELECT to_regclass('public.gap_left_out') IS NOT NULL")
        if cur.fetchone()[0]:
            cur.execute("REFRESH MATERIALIZED VIEW gap_left_out")
    log.info("Loaded Human-GEM %s", model.version)
