"""Gap baselines: a dated, reproducible record of the gap analysis, and a diff between two records.

`snapshot` writes one directory:

    baseline.json     every count below, machine-readable
    summary.md        the same counts as tables, for people
    gaps.tsv          every open gap (one row each), so a later record can say which gaps closed
    left_out.tsv      every gap the cleanup rules keep off the list, with the rule
    pathways.tsv      per Human-GEM subsystem: reactions, gap reactions, gaps by type, dead ends
    community.tsv     accepted contributions and curator dismissals (what testers did)

`compare` reads two such directories and writes a before/after table, attributing each closed gap
to the community (an accepted contribution or a dismissal for that gap) or to something else
(a new Human-GEM release, an importer or rule change).

Only reads the database; never changes it.
"""

from __future__ import annotations

import csv
import json
import re
import subprocess
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import psycopg

GAP_TYPES = ("orphan_reaction", "unsupported_reaction", "unmapped_reaction", "dead_end_metabolite")
GAP_LABEL = {
    "orphan_reaction": "No known enzyme",
    "unsupported_reaction": "No paper cited",
    "unmapped_reaction": "Chemistry not mapped (no Rhea or EC)",
    "dead_end_metabolite": "Dead-end metabolite",
}
LEFT_OUT_LABEL = {
    "transport": "Only moves molecules across a membrane, though filed under a metabolic subsystem",
    "pseudo": "Lumped pseudo-reaction (protein assembly/degradation, fibre binding)",
    "enzyme_elsewhere": "Same chemistry has a known enzyme in another compartment",
    "placeholder": "Dead end on a pool, macromolecule or undefined molecule",
}
MET_ID = re.compile(r"^(MAM\d+)([a-z]+)$")


def _person(col: str) -> str:
    """SQL test for a real contributor: an ORCID iD, not a 'demo:' or 'bot:' account."""
    return f"{col} ~ '^[0-9]{{4}}-[0-9]{{4}}-[0-9]{{4}}-[0-9]{{3}}[0-9X]$'"


def _rows(conn: psycopg.Connection, sql: str, params: tuple = ()) -> list[tuple]:
    with conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchall()


def _one(conn: psycopg.Connection, sql: str, params: tuple = ()):
    return _rows(conn, sql, params)[0][0]


def _exists(conn: psycopg.Connection, name: str) -> bool:
    return bool(_one(conn, "SELECT to_regclass(%s) IS NOT NULL", (f"public.{name}",)))


def gap_key(gap_type: str, reaction_id: str | None, molecule_id: str | None, compartment_id: str | None) -> str:
    """One stable id per gap: 'orphan_reaction:MAR04394' or 'dead_end_metabolite:MAM01234@c'."""
    target = reaction_id or f"{molecule_id}@{compartment_id}"
    return f"{gap_type}:{target}"


# ------------------------------------------------------------------ snapshot


def collect(conn: psycopg.Connection) -> dict:
    """Every number in the baseline, from the live database."""
    out: dict = {}

    out["taken_at"] = datetime.now(UTC).replace(microsecond=0).isoformat()
    out["sources"] = {
        sid: {"name": name, "version": version, "imported_at": imported.isoformat() if imported else None}
        for sid, name, version, imported in _rows(conn, "SELECT id, name, version, imported_at FROM source ORDER BY id")
    }
    try:
        out["code_commit"] = subprocess.run(
            ["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        out["code_commit"] = None
    out["migrations"] = [r[0] for r in _rows(conn, "SELECT name FROM schema_migration ORDER BY name")]

    # --- the model
    kinds = dict(_rows(conn, "SELECT kind, count(*) FROM reaction_kind GROUP BY kind"))
    out["model"] = {
        "reactions": _one(conn, "SELECT count(*) FROM reaction"),
        "reactions_by_kind": kinds,
        "metabolic_reactions": kinds.get("metabolic", 0),
        "molecules": _one(conn, "SELECT count(*) FROM molecule"),
        "metabolites_in_compartments": _one(
            conn, "SELECT count(*) FROM (SELECT DISTINCT molecule_id, compartment_id FROM reaction_participant) x"
        ),
        "genes": _one(conn, "SELECT count(*) FROM gene"),
        "subsystems": dict(_rows(conn, "SELECT kind, count(*) FROM pathway GROUP BY kind")),
    }

    # --- open gaps
    by_type = dict(_rows(conn, "SELECT gap_type, count(*) FROM gap GROUP BY gap_type"))
    distinct_chem = (
        dict(
            _rows(
                conn,
                "SELECT g.gap_type, count(DISTINCT coalesce(s.sig, g.reaction_id)) FROM gap g "
                "LEFT JOIN reaction_signature s ON s.reaction_id = g.reaction_id "
                "WHERE g.reaction_id IS NOT NULL GROUP BY g.gap_type",
            )
        )
        if _exists(conn, "reaction_signature")
        else {}
    )
    gap_reactions = _one(conn, "SELECT count(DISTINCT reaction_id) FROM gap WHERE reaction_id IS NOT NULL")
    out["gaps"] = {
        "total": sum(by_type.values()),
        "by_type": {t: by_type.get(t, 0) for t in GAP_TYPES},
        "reaction_gaps_counting_compartment_copies_once": distinct_chem,
        "metabolic_reactions_with_any_gap": gap_reactions,
        "metabolic_reactions_with_no_gap": out["model"]["metabolic_reactions"] - gap_reactions,
    }
    out["knowledge_levels"] = dict(_rows(conn, "SELECT level, count(*) FROM reaction_knowledge GROUP BY level"))

    # --- what the cleanup rules removed
    left = []
    if _exists(conn, "gap_left_out"):
        left = _rows(
            conn,
            "SELECT reason, gap_type, count(*) FROM gap_left_out GROUP BY reason, gap_type ORDER BY reason, gap_type",
        )
    left_total = sum(n for _, _, n in left)
    out["left_out"] = {
        "total": left_total,
        "by_rule": {
            reason: {gt: n for r, gt, n in left if r == reason} for reason in dict.fromkeys(r for r, _, _ in left)
        },
        "candidates_before_cleanup": out["gaps"]["total"] + left_total,
    }

    # --- curator dismissals (the "not a gap, because" button)
    out["dismissals"] = dict(_rows(conn, "SELECT reason, count(*) FROM gap_dismissal GROUP BY reason"))

    # --- dead ends: why, and where
    out["dead_ends"] = {
        "by_cause": dict(
            _rows(
                conn,
                """
                SELECT cause, count(*) FROM (
                    SELECT CASE WHEN count(DISTINCT f.reaction_id) < 2 THEN 'only_one_reaction'
                                WHEN NOT bool_or(f.can_produce) THEN 'never_produced'
                                ELSE 'never_consumed' END AS cause
                    FROM participant_flow f
                    JOIN gap g ON g.gap_type = 'dead_end_metabolite'
                              AND g.molecule_id = f.molecule_id AND g.compartment_id = f.compartment_id
                    GROUP BY f.molecule_id, f.compartment_id) x
                GROUP BY cause
                """,
            )
        ),
        "by_compartment": dict(
            _rows(
                conn,
                "SELECT coalesce(c.name, g.compartment_id), count(*) FROM gap g "
                "LEFT JOIN compartment c ON c.id = g.compartment_id "
                "WHERE g.gap_type = 'dead_end_metabolite' GROUP BY 1 ORDER BY 2 DESC",
            )
        ),
    }

    # --- orphans: how many have a lead
    if _exists(conn, "enzyme_hint"):
        orphan_leads = _rows(
            conn,
            """
            SELECT
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM enzyme_hint h
                                     WHERE h.reaction_id = g.reaction_id AND h.basis = 'rhea')),
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM enzyme_hint h WHERE h.reaction_id = g.reaction_id)),
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM human_absence a WHERE a.reaction_id = g.reaction_id)),
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM upstream_change u WHERE u.reaction_id = g.reaction_id)),
              count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM enzyme_hint h WHERE h.reaction_id = g.reaction_id)
                                 AND NOT EXISTS (SELECT 1 FROM human_absence a WHERE a.reaction_id = g.reaction_id)
                                 AND NOT EXISTS (SELECT 1 FROM upstream_change u WHERE u.reaction_id = g.reaction_id))
            FROM gap g WHERE g.gap_type = 'orphan_reaction'
            """,
        )[0]
        out["orphans"] = {
            "total": out["gaps"]["by_type"]["orphan_reaction"],
            "with_candidate_human_enzyme_same_rhea": orphan_leads[0],
            "with_candidate_human_enzyme_any": orphan_leads[1],
            "enzyme_lost_in_humans": orphan_leads[2],
            "already_changed_upstream": orphan_leads[3],
            "no_lead": orphan_leads[4],
        }
        out["upstream_changes"] = dict(_rows(conn, "SELECT change, count(*) FROM upstream_change GROUP BY change"))

    # --- Human-GEM's own QC (MACAW, balance) and agreement with our dead ends
    if _exists(conn, "model_check"):
        out["model_qc"] = {
            "flags_by_check": dict(_rows(conn, "SELECT check_name, count(*) FROM model_check GROUP BY check_name")),
            "dead_end_clusters": _one(
                conn, "SELECT count(DISTINCT cluster_id) FROM model_check WHERE cluster_id IS NOT NULL"
            ),
            "source_version": _one(conn, "SELECT max(source_version) FROM model_check"),
        }
        out["macaw_agreement"] = macaw_agreement(conn)

    # --- community activity (zero before testers)
    out["community"] = {
        "users": _one(conn, f"SELECT count(*) FROM app_user WHERE {_person('id')}"),
        "submissions_by_status": dict(
            _rows(conn, f"SELECT status, count(*) FROM submission WHERE {_person('user_id')} GROUP BY status")
        ),
        "accepted_by_kind": dict(
            _rows(
                conn,
                f"SELECT kind, count(*) FROM submission WHERE status = 'accepted' AND {_person('user_id')} "
                "GROUP BY kind",
            )
        ),
        "community_claims": _one(
            conn,
            "SELECT count(*) FROM claim c JOIN submission s ON s.id = c.submission_id "
            f"WHERE c.status = 'accepted' AND {_person('s.user_id')}",
        ),
    }
    return out


def macaw_agreement(conn: psycopg.Connection) -> dict:
    """Our dead-end metabolites vs the ones MACAW names in Human-GEM's QC results.

    MACAW's dead-end test lists, per reaction, the metabolites that make it a dead end. We compare
    metabolite-in-compartment sets: ours (open gaps), ours plus the placeholders we leave out, and MACAW's.
    """
    macaw: set[tuple[str, str]] = set()
    for (detail,) in _rows(conn, "SELECT detail FROM model_check WHERE check_name = 'dead_end'"):
        for met in detail.split(";"):
            m = MET_ID.match(met.strip())
            if m:
                macaw.add((m.group(1), m.group(2)))
    ours = set(_rows(conn, "SELECT molecule_id, compartment_id FROM gap WHERE gap_type = 'dead_end_metabolite'"))
    placeholders = set()
    if _exists(conn, "gap_left_out"):
        placeholders = set(
            _rows(conn, "SELECT molecule_id, compartment_id FROM gap_left_out WHERE gap_type = 'dead_end_metabolite'")
        )
    both = ours & macaw
    return {
        "macaw_dead_end_metabolites": len(macaw),
        "our_dead_end_metabolites": len(ours),
        "both": len(both),
        "only_ours": len(ours - macaw),
        "only_macaw": len(macaw - ours),
        "only_macaw_that_we_left_out_as_placeholders": len((macaw - ours) & placeholders),
        "jaccard": round(len(both) / len(ours | macaw), 3) if ours | macaw else None,
    }


def write_snapshot(conn: psycopg.Connection, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    data = collect(conn)
    (out_dir / "baseline.json").write_text(json.dumps(data, indent=2, sort_keys=True, default=str) + "\n")

    def tsv(name: str, header: list[str], rows: list[tuple]) -> None:
        with (out_dir / name).open("w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh, delimiter="\t", lineterminator="\n")
            w.writerow(header)
            w.writerows(rows)

    tsv(
        "gaps.tsv",
        ["key", "gap_type", "reaction_id", "molecule_id", "compartment_id", "name"],
        [
            (gap_key(t, r, m, c), t, r or "", m or "", c or "", name or "")
            for t, r, m, c, name in _rows(
                conn,
                "SELECT g.gap_type, g.reaction_id, g.molecule_id, g.compartment_id, coalesce(r.name, m.name) "
                "FROM gap g LEFT JOIN reaction r ON r.id = g.reaction_id LEFT JOIN molecule m ON m.id = g.molecule_id "
                "ORDER BY 1, 2, 3, 4",
            )
        ],
    )
    if _exists(conn, "gap_left_out"):
        tsv(
            "left_out.tsv",
            ["key", "rule", "gap_type", "reaction_id", "molecule_id", "compartment_id", "detail"],
            [
                (gap_key(t, r, m, c), rule, t, r or "", m or "", c or "", d or "")
                for rule, t, r, m, c, d in _rows(
                    conn,
                    "SELECT reason, gap_type, reaction_id, molecule_id, compartment_id, detail FROM gap_left_out "
                    "ORDER BY 1, 2, 3, 4, 5",
                )
            ],
        )
    tsv(
        "pathways.tsv",
        ["subsystem", "metabolic_reactions", "reactions_with_gap", "pct_without_gap", *GAP_TYPES],
        pathway_rows(conn),
    )
    tsv(
        "community.tsv",
        ["key", "what", "detail"],
        [
            (gap_key(t, r, m, c), what, detail or "")
            for what, t, r, m, c, detail in _rows(
                conn,
                "SELECT 'accepted_' || kind, gap_type, reaction_id, molecule_id, compartment_id, "
                "coalesce(gene_id, citation, '') FROM submission "
                f"WHERE status = 'accepted' AND {_person('user_id')} "
                "UNION ALL "
                "SELECT 'dismissed_' || reason, gap_type, reaction_id, molecule_id, compartment_id, note "
                "FROM gap_dismissal ORDER BY 1, 2, 3, 4, 5",
            )
        ],
    )
    (out_dir / "summary.md").write_text(render_summary(data))
    return data


def pathway_rows(conn: psycopg.Connection) -> list[tuple]:
    rows = _rows(
        conn,
        """
        WITH pr AS (
            SELECT p.name, pr.reaction_id
            FROM pathway p
            JOIN pathway_reaction pr ON pr.pathway_id = p.id
            JOIN reaction_kind rk ON rk.reaction_id = pr.reaction_id AND rk.kind = 'metabolic'
            WHERE p.kind = 'metabolic'
        ), rg AS (
            SELECT pr.name, g.gap_type, count(DISTINCT g.reaction_id) AS n
            FROM pr JOIN gap g ON g.reaction_id = pr.reaction_id GROUP BY 1, 2
        ), de AS (
            SELECT pr.name, count(DISTINCT (g.molecule_id, g.compartment_id)) AS n
            FROM pr
            JOIN reaction_participant rp ON rp.reaction_id = pr.reaction_id
            JOIN gap g ON g.gap_type = 'dead_end_metabolite'
                      AND g.molecule_id = rp.molecule_id AND g.compartment_id = rp.compartment_id
            GROUP BY 1
        ), tot AS (
            SELECT pr.name, count(DISTINCT pr.reaction_id) AS reactions,
                   count(DISTINCT pr.reaction_id) FILTER (WHERE EXISTS (
                       SELECT 1 FROM gap g WHERE g.reaction_id = pr.reaction_id)) AS with_gap
            FROM pr GROUP BY 1
        )
        SELECT t.name, t.reactions, t.with_gap,
               coalesce((SELECT n FROM rg WHERE rg.name = t.name AND rg.gap_type = 'orphan_reaction'), 0),
               coalesce((SELECT n FROM rg WHERE rg.name = t.name AND rg.gap_type = 'unsupported_reaction'), 0),
               coalesce((SELECT n FROM rg WHERE rg.name = t.name AND rg.gap_type = 'unmapped_reaction'), 0),
               coalesce((SELECT n FROM de WHERE de.name = t.name), 0)
        FROM tot t
        ORDER BY t.with_gap DESC, t.name
        """,
    )
    return [(name, n, g, round(100 * (n - g) / n) if n else 100, o, u, m, d) for name, n, g, o, u, m, d in rows]


# ------------------------------------------------------------------ rendering


def _table(header: list[str], rows: list[list]) -> str:
    lines = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    lines += ["| " + " | ".join(f"{c:,}" if isinstance(c, int) else str(c) for c in r) + " |" for r in rows]
    return "\n".join(lines) + "\n"


def _pct(n: int, of: int) -> str:
    return f"{100 * n / of:.0f}%" if of else "–"


def render_summary(d: dict) -> str:
    hg = d["sources"].get("human-gem", {})
    m, g, lo = d["model"], d["gaps"], d["left_out"]
    s = [
        "# Gap baseline\n",
        f"Taken {d['taken_at']} from the live Pathways database. Human-GEM {hg.get('version') or '?'} "
        f"(imported {hg.get('imported_at') or '?'}). Code {d.get('code_commit') or '?'}.\n",
        "Regenerate with `uv run pathways-import baseline snapshot <dir>` against the same data; "
        "compare two records with `uv run pathways-import baseline compare <before> <after>`.\n",
        "## The model\n",
        _table(
            ["", "Count"],
            [
                ["Reactions", m["reactions"]],
                ["  of which metabolic (gap-checked)", m["metabolic_reactions"]],
                ["Metabolites (unique molecules)", m["molecules"]],
                ["Metabolites in a compartment", m["metabolites_in_compartments"]],
                ["Genes", m["genes"]],
                ["Metabolic subsystems", m["subsystems"].get("metabolic", 0)],
            ],
        ),
        "## Open gaps\n",
        _table(
            ["Gap type", "Open", "Counting compartment copies once"],
            [
                [GAP_LABEL[t], g["by_type"][t], g["reaction_gaps_counting_compartment_copies_once"].get(t, "–")]
                for t in GAP_TYPES
            ]
            + [["**All gaps**", g["total"], ""]],
        ),
        f"{g['metabolic_reactions_with_any_gap']:,} of {m['metabolic_reactions']:,} metabolic reactions "
        f"({_pct(g['metabolic_reactions_with_any_gap'], m['metabolic_reactions'])}) have at least one gap.\n",
        "## False gaps removed by the cleanup rules\n",
        f"Before cleanup the rules found {lo['candidates_before_cleanup']:,} candidate gaps; "
        f"{lo['total']:,} were left out as model artifacts ({_pct(lo['total'], lo['candidates_before_cleanup'])}).\n",
        _table(
            ["Rule", "Gap type", "Left out"],
            [
                [LEFT_OUT_LABEL.get(rule, rule), GAP_LABEL.get(t, t), n]
                for rule, types in lo["by_rule"].items()
                for t, n in types.items()
            ],
        ),
        "Curator dismissals: " + (", ".join(f"{k} {v:,}" for k, v in d["dismissals"].items()) or "none") + ".\n",
        "## Dead ends\n",
        _table(["Cause", "Metabolites"], [[k.replace("_", " "), v] for k, v in d["dead_ends"]["by_cause"].items()]),
        _table(["Compartment", "Dead ends"], [[k, v] for k, v in d["dead_ends"]["by_compartment"].items()]),
    ]
    if "macaw_agreement" in d:
        a = d["macaw_agreement"]
        s += [
            "### Agreement with MACAW (Human-GEM's own dead-end test)\n",
            _table(
                ["", "Metabolites"],
                [
                    ["Named by MACAW", a["macaw_dead_end_metabolites"]],
                    ["Found by Pathways", a["our_dead_end_metabolites"]],
                    ["Both", a["both"]],
                    ["Only Pathways", a["only_ours"]],
                    ["Only MACAW", a["only_macaw"]],
                    [
                        "  of which Pathways leaves out as placeholders",
                        a["only_macaw_that_we_left_out_as_placeholders"],
                    ],
                    ["Jaccard overlap", a["jaccard"]],
                ],
            ),
        ]
    if "orphans" in d:
        o = d["orphans"]
        s += [
            "## Orphan reactions: how many have a lead\n",
            _table(
                ["", "Orphans"],
                [
                    ["All orphan reactions", o["total"]],
                    ["Candidate human enzyme, same Rhea reaction", o["with_candidate_human_enzyme_same_rhea"]],
                    ["Candidate human enzyme, Rhea or EC", o["with_candidate_human_enzyme_any"]],
                    ["Enzyme lost in humans (pseudogene)", o["enzyme_lost_in_humans"]],
                    ["Already changed on Human-GEM's development branch", o["already_changed_upstream"]],
                    ["No lead at all", o["no_lead"]],
                ],
            ),
        ]
    if "model_qc" in d:
        q = d["model_qc"]
        s += [
            "## Human-GEM QC flags imported\n",
            _table(["Check", "Reactions flagged"], [[k, v] for k, v in sorted(q["flags_by_check"].items())]),
            f"Dead-end flags form {q['dead_end_clusters']:,} connected clusters.\n",
        ]
    c = d["community"]
    s += [
        "## Community activity\n",
        _table(
            ["", "Count"],
            [
                ["Signed-in contributors (ORCID)", c["users"]],
                ["Submissions", sum(c["submissions_by_status"].values())],
                ["  accepted", c["submissions_by_status"].get("accepted", 0)],
                ["Accepted community claims", c["community_claims"]],
            ],
        ),
        "Per-subsystem numbers are in `pathways.tsv`; every open gap is in `gaps.tsv`.\n",
    ]
    return "\n".join(s)


# ------------------------------------------------------------------ compare


@dataclass
class Record:
    data: dict
    gaps: dict[str, str]  # key -> gap_type
    community: dict[str, str]  # key -> what


def _read(dir_: Path) -> Record:
    data = json.loads((dir_ / "baseline.json").read_text())

    def keyed(name: str, col: str) -> dict[str, str]:
        path = dir_ / name
        if not path.exists():
            return {}
        with path.open(newline="", encoding="utf-8") as fh:
            return {r["key"]: r[col] for r in csv.DictReader(fh, delimiter="\t")}

    return Record(data, keyed("gaps.tsv", "gap_type"), keyed("community.tsv", "what"))


def compare(before_dir: Path, after_dir: Path) -> str:
    b, a = _read(before_dir), _read(after_dir)
    closed = set(b.gaps) - set(a.gaps)
    opened = set(a.gaps) - set(b.gaps)
    by_community = {k for k in closed if k in a.community}
    closed_by = Counter(b.gaps[k] for k in closed)
    closed_comm = Counter(b.gaps[k] for k in by_community)
    opened_by = Counter(a.gaps[k] for k in opened)

    def v(rec: Record, *path):
        x = rec.data
        for p in path:
            x = x.get(p, {}) if isinstance(x, dict) else {}
        return x if isinstance(x, int) else 0

    rows = []
    for t in GAP_TYPES:
        before, after = v(b, "gaps", "by_type", t), v(a, "gaps", "by_type", t)
        rows.append([GAP_LABEL[t], before, after, f"{after - before:+,}", closed_by[t], closed_comm[t], opened_by[t]])
    rows.append(
        [
            "**All gaps**",
            v(b, "gaps", "total"),
            v(a, "gaps", "total"),
            f"{v(a, 'gaps', 'total') - v(b, 'gaps', 'total'):+,}",
            len(closed),
            len(by_community),
            len(opened),
        ]
    )
    bh = b.data["sources"].get("human-gem", {}).get("version")
    ah = a.data["sources"].get("human-gem", {}).get("version")
    out = [
        "# Gap baseline: before and after\n",
        f"Before: {b.data['taken_at']} (Human-GEM {bh}). After: {a.data['taken_at']} (Human-GEM {ah}).\n",
    ]
    if bh != ah:
        out.append("Human-GEM changed between the two records, so some closed or new gaps come from the new release.\n")
    out += [
        _table(["Gap type", "Before", "After", "Change", "Closed", "Closed by contributors", "New"], rows),
        _table(
            ["Community", "Before", "After"],
            [
                ["Contributors", v(b, "community", "users"), v(a, "community", "users")],
                [
                    "Accepted community claims",
                    v(b, "community", "community_claims"),
                    v(a, "community", "community_claims"),
                ],
                [
                    "Curator dismissals",
                    sum(b.data.get("dismissals", {}).values()),
                    sum(a.data.get("dismissals", {}).values()),
                ],
            ],
        ),
    ]
    return "\n".join(out)
