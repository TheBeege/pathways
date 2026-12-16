"""History and conflicts for Sync data (migration 023, docs/data-sync.md).

- record_load: one source_load row per import of a source, with its version.
- diff_model: what a Human-GEM release adds, removes or changes, field by field, compared with
  what the previous import loaded (not with community edits on top of it).
- apply_overrides: after a Human-GEM import, put accepted community edits to imported fields back,
  unless upstream has changed that field since the edit was made: then file a conflict for a
  curator instead of choosing.
- record_removal_conflicts: when a release drops entities that have community work on them, file
  one conflict per entity (with a likely replacement where one is obvious) so a curator decides.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any

import psycopg
from psycopg.types.json import Jsonb

if TYPE_CHECKING:
    from pathways_import.human_gem import Model

log = logging.getLogger(__name__)

Change = tuple[str, str, str, str | None, Any, Any]  # (kind, id, change, field, old, new)

MOLECULE_FIELDS = [
    "name", "formula", "charge", "chebi_id", "kegg_id", "hmdb_id", "metanetx_id", "pubchem_id", "inchi", "smiles",
]  # fmt: skip
GENE_FIELDS = ["symbol", "name", "uniprot_id", "entrez_id"]
REACTION_FIELDS = [
    "name", "reversible", "spontaneous", "ec_codes", "gene_rule",
    "rhea_id", "reactome_id", "kegg_id", "bigg_id", "metanetx_id",
]  # fmt: skip
PATHWAY_FIELDS = ["name", "kind"]


def has_tables(cur: psycopg.Cursor) -> bool:
    cur.execute("SELECT to_regclass('public.data_conflict') IS NOT NULL")
    return bool(cur.fetchone()[0])


def record_load(cur: psycopg.Cursor, source_id: str, version: str | None, detail: dict | None = None) -> int | None:
    """Add a source_load row; returns its id (None before migration 023)."""
    if not has_tables(cur):
        return None
    cur.execute(
        "INSERT INTO source_load (source_id, version, detail) VALUES (%s, %s, %s) RETURNING id",
        (source_id, version, Jsonb(detail or {})),
    )
    return cur.fetchone()[0]


def _norm(value: Any) -> Any:
    if isinstance(value, (list, tuple)):
        return sorted(_norm(v) for v in value)
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def diff_rows(kind: str, old: dict[str, dict], new: dict[str, dict], fields: list[str]) -> list[Change]:
    """Field-level differences between two {id: row} maps. Pure, so it's tested without a database.

    A first import (nothing old) is not history: it returns no rows."""
    if not old:
        return []
    out: list[Change] = []
    for eid in sorted(new.keys() - old.keys()):
        out.append((kind, eid, "added", None, None, {f: new[eid].get(f) for f in fields}))
    for eid in sorted(old.keys() - new.keys()):
        out.append((kind, eid, "removed", None, {f: old[eid].get(f) for f in fields}, None))
    for eid in sorted(old.keys() & new.keys()):
        for f in fields:
            a, b = old[eid].get(f), new[eid].get(f)
            if _norm(a) != _norm(b):
                out.append((kind, eid, "changed", f, a, b))
    return out


def _rows(cur: psycopg.Cursor, table: str, fields: list[str], source_id: str) -> dict[str, dict]:
    cur.execute(f"SELECT id, {', '.join(fields)} FROM {table} WHERE source_id = %s", (source_id,))
    return {r[0]: dict(zip(fields, r[1:])) for r in cur.fetchall()}


def _grouped(pairs) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for a, b in pairs:
        out.setdefault(a, []).append(b)
    return {k: sorted(set(v)) for k, v in out.items()}


def _equation(rows) -> dict[str, list[str]]:
    return _grouped((rid, f"{float(s):g} {mol}[{comp}]") for rid, mol, comp, s in rows)


def diff_model(cur: psycopg.Cursor, model: Model, source_id: str) -> list[Change]:
    """What loading `model` changes compared with the last import. Reads the database as it is
    before the load. Fields that carry an applied community edit are compared using the upstream
    value the edit was made against, so a re-import of the same release shows no changes."""
    old_r = _rows(cur, "reaction", REACTION_FIELDS, source_id)
    if has_tables(cur):
        cur.execute(
            "SELECT reaction_id, field, value, base FROM community_override WHERE status = 'active' ORDER BY id"
        )
        for rid, fld, value, base in cur.fetchall():
            if rid not in old_r:
                continue
            if fld == "rhea_id":
                old_r[rid]["rhea_id"] = base
            elif fld == "ec_codes":
                old_r[rid]["ec_codes"] = [e for e in (old_r[rid]["ec_codes"] or []) if e != value]

    cur.execute(
        "SELECT rp.reaction_id, rp.molecule_id, rp.compartment_id, rp.stoichiometry FROM reaction_participant rp "
        "JOIN reaction r ON r.id = rp.reaction_id WHERE r.source_id = %s",
        (source_id,),
    )
    old_eq = _equation(cur.fetchall())
    cur.execute(
        "SELECT reaction_id, gene_id FROM claim WHERE source_id = %s AND predicate = 'catalyzed_by'", (source_id,)
    )
    old_genes = _grouped(cur.fetchall())
    for rid, row in old_r.items():
        row["equation"] = old_eq.get(rid, [])
        row["genes"] = old_genes.get(rid, [])

    new_eq = _equation(model.participants)
    new_genes = _grouped(model.gene_claims)
    new_r = {
        r["id"]: {**{f: r.get(f) for f in REACTION_FIELDS}, "equation": new_eq.get(r["id"], []),
                  "genes": new_genes.get(r["id"], [])}
        for r in model.reactions
    }  # fmt: skip
    changes = diff_rows("reaction", old_r, new_r, REACTION_FIELDS + ["equation", "genes"])

    changes += diff_rows(
        "molecule",
        _rows(cur, "molecule", MOLECULE_FIELDS, source_id),
        {m["id"]: m for m in model.molecules},
        MOLECULE_FIELDS,
    )
    changes += diff_rows(
        "gene", _rows(cur, "gene", GENE_FIELDS, source_id), {g["id"]: g for g in model.genes}, GENE_FIELDS
    )

    old_p = _rows(cur, "pathway", PATHWAY_FIELDS, source_id)
    cur.execute(
        "SELECT pr.pathway_id, pr.reaction_id FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id "
        "WHERE p.source_id = %s",
        (source_id,),
    )
    old_members = _grouped(cur.fetchall())
    for pid, row in old_p.items():
        row["reactions"] = old_members.get(pid, [])
    new_members = _grouped(model.pathway_reactions)
    new_p = {pid: {**p, "reactions": new_members.get(pid, [])} for pid, p in model.pathways.items()}
    changes += diff_rows("pathway", old_p, new_p, PATHWAY_FIELDS + ["reactions"])
    return [_compact(c) for c in changes]


def _compact(c: Change) -> Change:
    """Store membership changes as what was added and removed, not two long lists."""
    kind, eid, change, fld, old, new = c
    if change == "changed" and fld in ("reactions", "genes", "equation"):
        a, b = set(old or []), set(new or [])
        return (kind, eid, change, fld, sorted(a - b), sorted(b - a))
    return c


def save_changes(cur: psycopg.Cursor, load_id: int | None, changes: list[Change]) -> None:
    if load_id is None or not changes:
        return
    with cur.copy(
        "COPY data_change (load_id, entity_kind, entity_id, change, field, old_value, new_value) FROM STDIN"
    ) as copy:
        for kind, eid, change, fld, old, new in changes:
            copy.write_row(
                (load_id, kind, eid, change, fld, None if old is None else Jsonb(old),
                 None if new is None else Jsonb(new))
            )  # fmt: skip


def summarize(changes: list[Change]) -> dict[str, dict[str, int]]:
    """{'reaction': {'added': 3, 'removed': 1, 'changed': 12}, ...}; 'changed' counts entities."""
    out: dict[str, dict[str, set]] = {}
    for kind, eid, change, *_ in changes:
        out.setdefault(kind, {}).setdefault(change, set()).add(eid)
    return {k: {c: len(ids) for c, ids in v.items()} for k, v in out.items()}


# ------------------------------------------------------------------ community overrides


def _decide(fld: str, value: str, base: Any, upstream: Any) -> str:
    """'has_it' (upstream now agrees), 'apply' (upstream unchanged since the edit) or 'conflict'."""
    if fld == "rhea_id":
        if upstream == value:
            return "has_it"
        return "apply" if upstream == base else "conflict"
    ups = set(upstream or [])
    if value in ups:
        return "has_it"
    return "apply" if ups == set(base or []) else "conflict"


def apply_overrides(cur: psycopg.Cursor, model: Model, source_id: str) -> dict[str, int]:
    """Re-apply community edits after the Human-GEM rows were rewritten. Returns counts by outcome."""
    counts = {"applied": 0, "upstream_has_it": 0, "conflict": 0}
    if not has_tables(cur):
        return counts
    upstream = {r["id"]: r for r in model.reactions}
    cur.execute(
        "SELECT id, reaction_id, field, value, base, status FROM community_override "
        "WHERE status <> 'superseded' ORDER BY id FOR UPDATE"
    )
    for oid, rid, fld, value, base, status in cur.fetchall():
        if rid not in upstream:
            continue
        now = upstream[rid].get(fld)
        decision = _decide(fld, value, base, now)
        if decision == "conflict":
            counts["conflict"] += 1
            cur.execute("UPDATE community_override SET status = 'conflict', updated_at = now() WHERE id = %s", (oid,))
            detail = {"field": fld, "community": value, "upstream_before": base, "upstream_now": now}
            cur.execute(
                "INSERT INTO data_conflict "
                "(kind, entity_kind, entity_id, source_id, source_version, override_id, detail) "
                "VALUES ('edit_vs_upstream', 'reaction', %s, %s, %s, %s, %s) "
                "ON CONFLICT (kind, entity_kind, entity_id, coalesce(override_id, 0)) WHERE status = 'open' "
                "DO UPDATE SET detail = excluded.detail, source_version = excluded.source_version",
                (rid, source_id, model.version, oid, Jsonb(detail)),
            )
            continue
        if decision == "apply":
            counts["applied"] += 1
            if fld == "rhea_id":
                cur.execute("UPDATE reaction SET rhea_id = %s WHERE id = %s", (value, rid))
            else:
                cur.execute(
                    "UPDATE reaction SET ec_codes = array_append(ec_codes, %s) "
                    "WHERE id = %s AND NOT (%s = ANY(ec_codes))",
                    (value, rid, value),
                )
            new_status = "active"
            note = "Upstream went back to the value this edit was made against; the edit applies again."
        else:
            counts["upstream_has_it"] += 1
            new_status = "upstream_has_it"
            note = "Upstream now has the same value as the community edit."
        if new_status != status:
            cur.execute(
                "UPDATE community_override SET status = %s, updated_at = now() WHERE id = %s", (new_status, oid)
            )
        cur.execute(
            "UPDATE data_conflict SET status = 'dismissed', resolved_at = now(), resolution_note = %s "
            "WHERE override_id = %s AND status = 'open'",
            (note, oid),
        )
    if any(counts.values()):
        log.info("Community edits to imported fields: %s", counts)
    return counts


# ------------------------------------------------------------------ removals


def accepted_removals(cur: psycopg.Cursor) -> set[tuple[str, str]]:
    """(entity_kind, entity_id) pairs a curator agreed upstream may remove, with their community work."""
    if not has_tables(cur):
        return set()
    cur.execute(
        "SELECT entity_kind, entity_id FROM data_conflict WHERE kind = 'upstream_removed' AND status = 'took_upstream'"
    )
    return {(k, i) for k, i in cur.fetchall()}


def suggest_replacements(cur: psycopg.Cursor, model: Model, removed: dict[str, list[str]], source_id: str) -> dict:
    """A likely successor for each removed entity, where one is obvious:
    pathway: the new pathway sharing most of its reactions (at least half);
    reaction: a new reaction with exactly the same equation;
    gene: same symbol or UniProt; molecule: same ChEBI, InChI or name and formula."""
    out: dict[tuple[str, str], dict] = {}
    if removed.get("pathway"):
        cur.execute(
            "SELECT pathway_id, reaction_id FROM pathway_reaction WHERE pathway_id = ANY(%s)", (removed["pathway"],)
        )
        old = _grouped(cur.fetchall())
        new_members = _grouped(model.pathway_reactions)
        for pid, rids in old.items():
            best, score = None, 0.0
            for nid, nr in new_members.items():
                a, b = set(rids), set(nr)
                j = len(a & b) / len(a | b) if a | b else 0
                if j > score:
                    best, score = nid, j
            if best and score >= 0.5:
                out[("pathway", pid)] = {
                    "id": best,
                    "name": model.pathways[best]["name"],
                    "reason": f"shares {round(score * 100)}% of its reactions",
                }
    if removed.get("reaction"):
        cur.execute(
            "SELECT reaction_id, molecule_id, compartment_id, stoichiometry FROM reaction_participant "
            "WHERE reaction_id = ANY(%s)",
            (removed["reaction"],),
        )
        old_eq = {k: tuple(v) for k, v in _equation(cur.fetchall()).items()}
        by_eq: dict[tuple, str] = {}
        for rid, eq in _equation(model.participants).items():
            by_eq.setdefault(tuple(eq), rid)
        names = {r["id"]: r["name"] for r in model.reactions}
        for rid, eq in old_eq.items():
            if eq in by_eq:
                out[("reaction", rid)] = {"id": by_eq[eq], "name": names.get(by_eq[eq]), "reason": "same equation"}
    if removed.get("gene"):
        cur.execute("SELECT id, symbol, uniprot_id FROM gene WHERE id = ANY(%s)", (removed["gene"],))
        for gid, symbol, uniprot in cur.fetchall():
            for g in model.genes:
                if (symbol and g["symbol"] == symbol) or (uniprot and g["uniprot_id"] == uniprot):
                    out[("gene", gid)] = {"id": g["id"], "name": g["symbol"], "reason": "same symbol or UniProt entry"}
                    break
    if removed.get("molecule"):
        cur.execute(
            "SELECT id, name, formula, chebi_id, inchi FROM molecule WHERE id = ANY(%s)", (removed["molecule"],)
        )
        for mid, name, formula, chebi, inchi in cur.fetchall():
            for m in model.molecules:
                if (
                    (chebi and m["chebi_id"] == chebi)
                    or (inchi and m["inchi"] == inchi)
                    or (m["name"] == name and m["formula"] == formula)
                ):
                    out[("molecule", mid)] = {"id": m["id"], "name": m["name"], "reason": "same compound"}
                    break
    return out


def record_removal_conflicts(
    conn: psycopg.Connection, model: Model, work: dict[tuple[str, str], list[str]], removed: dict[str, list[str]],
    source_id: str,
) -> int:  # fmt: skip
    """File one open conflict per removed entity that has community work. Returns how many are open."""
    with conn.transaction(), conn.cursor() as cur:
        if not has_tables(cur):
            return 0
        hints = suggest_replacements(cur, model, removed, source_id)
        for (kind, eid), lines in work.items():
            detail = {"work": lines, "suggestion": hints.get((kind, eid))}
            cur.execute(
                "INSERT INTO data_conflict (kind, entity_kind, entity_id, source_id, source_version, detail) "
                "VALUES ('upstream_removed', %s, %s, %s, %s, %s) "
                "ON CONFLICT (kind, entity_kind, entity_id, coalesce(override_id, 0)) WHERE status = 'open' "
                "DO UPDATE SET detail = excluded.detail, source_version = excluded.source_version",
                (kind, eid, source_id, model.version, Jsonb(detail)),
            )
        return len(work)
