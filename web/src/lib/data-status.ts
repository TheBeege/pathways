/**
 * Data freshness, sync history and sync conflicts (migration 022, docs/data-sync.md).
 *
 * - Each source's loaded release (source.version) next to what upstream offers now
 *   (source.latest_version, from the weekly freshness check).
 * - What each Human-GEM import changed (data_change), and every load (source_load).
 * - Conflicts a Sync found and left for a curator: a community edit to an imported field that
 *   upstream has since changed, or an entity upstream dropped that has community work on it.
 */
import { isMissingSchema, query, refreshGapAfterCommit, transaction } from "./db";
import type { Viewer } from "./auth";
import { CurationError } from "./curation";
import { isCurator } from "./domain";

export type Freshness = "current" | "newer" | "pinned" | "live" | "unknown";

export interface SourceStatus {
  id: string;
  name: string;
  url: string | null;
  license: string | null;
  version: string | null;
  importedAt: string | null;
  latestVersion: string | null;
  latestCheckedAt: string | null;
  latestError: string | null;
  freshness: Freshness;
}

/** Sources whose history we load; 'community' is the site itself and isn't listed. */
const ORDER = ["human-gem", "uniprot", "reactome", "hpa", "ncbi-gene", "europepmc"];

function rank(id: string): number {
  const i = ORDER.indexOf(id);
  return i < 0 ? ORDER.length : i;
}

function bare(v: string | null): string | null {
  return v ? v.trim().replace(/^v/i, "") : null;
}

/** Compare what we loaded with what upstream offers now. Pure, for tests. */
export function freshnessOf(id: string, version: string | null, latest: string | null): Freshness {
  if (id === "europepmc") return "live";
  const a = bare(version);
  const b = bare(latest);
  if (!a || !b) return "unknown";
  if (a === b) return "current";
  return id === "human-gem" ? "pinned" : "newer";
}

export async function sourceStatuses(): Promise<SourceStatus[]> {
  let rows: Record<string, unknown>[];
  try {
    rows = await query(
      `SELECT id, name, url, license, version, imported_at::text AS imported_at,
              latest_version, latest_checked_at::text AS latest_checked_at, latest_error
       FROM source WHERE id <> 'community'`,
    );
  } catch (err) {
    if (!isMissingSchema(err)) throw err;
    // Before migration 022 reaches this database.
    rows = (await query(
      `SELECT id, name, url, license, version, imported_at::text AS imported_at FROM source WHERE id <> 'community'`,
    )) as Record<string, unknown>[];
  }
  return rows
    .map((r) => {
      const id = String(r.id);
      const version = (r.version as string | null) ?? null;
      const latestVersion = (r.latest_version as string | null) ?? null;
      return {
        id,
        name: String(r.name),
        url: (r.url as string | null) ?? null,
        license: (r.license as string | null) ?? null,
        version,
        importedAt: (r.imported_at as string | null) ?? null,
        latestVersion,
        latestCheckedAt: (r.latest_checked_at as string | null) ?? null,
        latestError: (r.latest_error as string | null) ?? null,
        freshness: freshnessOf(id, version, latestVersion),
      };
    })
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}

export interface LoadView {
  id: number;
  sourceId: string;
  sourceName: string;
  version: string | null;
  loadedAt: string;
  detail: { rows?: number; changes?: Record<string, Record<string, number>> };
}

export async function recentLoads(limit = 30): Promise<LoadView[]> {
  try {
    const rows = await query(
      `SELECT l.id::int AS id, l.source_id, s.name, l.version, l.loaded_at::text AS loaded_at, l.detail
       FROM source_load l JOIN source s ON s.id = l.source_id ORDER BY l.loaded_at DESC, l.id DESC LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      sourceId: String(r.source_id),
      sourceName: String(r.name),
      version: (r.version as string | null) ?? null,
      loadedAt: String(r.loaded_at),
      detail: (r.detail ?? {}) as LoadView["detail"],
    }));
  } catch (err) {
    if (isMissingSchema(err)) return [];
    throw err;
  }
}

export interface ChangeView {
  entityKind: string;
  entityId: string;
  change: "added" | "removed" | "changed";
  field: string | null;
  oldValue: unknown;
  newValue: unknown;
  version: string | null;
  loadedAt: string;
}

/** Field changes from Human-GEM imports, newest first; for one entity when given. */
export async function recentChanges(opts: { entityKind?: string; entityId?: string; limit?: number } = {}): Promise<ChangeView[]> {
  const params: unknown[] = [];
  let where = "";
  if (opts.entityKind && opts.entityId) {
    params.push(opts.entityKind, opts.entityId);
    where = "WHERE c.entity_kind = $1 AND c.entity_id = $2";
  }
  params.push(Math.min(Math.max(opts.limit ?? 50, 1), 500));
  try {
    const rows = await query(
      `SELECT c.entity_kind, c.entity_id, c.change, c.field, c.old_value, c.new_value, l.version,
              l.loaded_at::text AS loaded_at
       FROM data_change c JOIN source_load l ON l.id = c.load_id ${where}
       ORDER BY l.loaded_at DESC, c.id LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => ({
      entityKind: String(r.entity_kind),
      entityId: String(r.entity_id),
      change: r.change as ChangeView["change"],
      field: (r.field as string | null) ?? null,
      oldValue: r.old_value,
      newValue: r.new_value,
      version: (r.version as string | null) ?? null,
      loadedAt: String(r.loaded_at),
    }));
  } catch (err) {
    if (isMissingSchema(err)) return [];
    throw err;
  }
}

export interface ConflictView {
  id: number;
  kind: "edit_vs_upstream" | "upstream_removed";
  entityKind: string;
  entityId: string;
  entityName: string | null;
  sourceVersion: string | null;
  detail: {
    field?: "rhea_id" | "ec_codes";
    community?: string;
    upstream_before?: unknown;
    upstream_now?: unknown;
    work?: string[];
    suggestion?: { id: string; name: string | null; reason: string } | null;
  };
  submissionId: number | null;
  status: "open" | "kept_community" | "took_upstream" | "dismissed";
  createdAt: string;
  resolvedAt: string | null;
  resolverName: string | null;
  resolutionNote: string | null;
}

export async function listConflicts(status: "open" | "closed" = "open", limit = 100): Promise<ConflictView[]> {
  try {
    const rows = await query(
      `SELECT d.id::int AS id, d.kind, d.entity_kind, d.entity_id, d.source_version, d.detail, d.status,
              o.submission_id::int AS submission_id, d.created_at::text AS created_at,
              d.resolved_at::text AS resolved_at, d.resolution_note, u.name AS resolver_name,
              coalesce(r.name, m.name, g.symbol, p.name) AS entity_name
       FROM data_conflict d
       LEFT JOIN community_override o ON o.id = d.override_id
       LEFT JOIN app_user u ON u.id = d.resolved_by
       LEFT JOIN reaction r ON d.entity_kind = 'reaction' AND r.id = d.entity_id
       LEFT JOIN molecule m ON d.entity_kind = 'molecule' AND m.id = d.entity_id
       LEFT JOIN gene g ON d.entity_kind = 'gene' AND g.id = d.entity_id
       LEFT JOIN pathway p ON d.entity_kind = 'pathway' AND p.id = d.entity_id
       WHERE ${status === "open" ? "d.status = 'open'" : "d.status <> 'open'"}
       ORDER BY coalesce(d.resolved_at, d.created_at) DESC LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind as ConflictView["kind"],
      entityKind: String(r.entity_kind),
      entityId: String(r.entity_id),
      entityName: (r.entity_name as string | null) ?? null,
      sourceVersion: (r.source_version as string | null) ?? null,
      detail: (r.detail ?? {}) as ConflictView["detail"],
      submissionId: r.submission_id == null ? null : Number(r.submission_id),
      status: r.status as ConflictView["status"],
      createdAt: String(r.created_at),
      resolvedAt: (r.resolved_at as string | null) ?? null,
      resolverName: (r.resolver_name as string | null) ?? null,
      resolutionNote: (r.resolution_note as string | null) ?? null,
    }));
  } catch (err) {
    if (isMissingSchema(err)) return [];
    throw err;
  }
}

export async function openConflictCount(): Promise<number> {
  try {
    const [r] = await query(`SELECT count(*)::int AS n FROM data_conflict WHERE status = 'open'`);
    return Number(r?.n ?? 0);
  } catch (err) {
    if (isMissingSchema(err)) return 0;
    throw err;
  }
}

export type ConflictOutcome = "kept_community" | "took_upstream";

/**
 * A curator settles a conflict.
 * - Edit vs upstream: "kept_community" puts the community value back and makes it stick from now on
 *   (its base becomes upstream's current value); "took_upstream" retires the community edit.
 * - Removed upstream: "took_upstream" lets the next Sync remove the entity and the community work
 *   on it. Moving that work to a replacement is done by hand first.
 */
export async function resolveConflict(user: Viewer, id: number, outcome: ConflictOutcome, note?: string | null) {
  if (!isCurator(user.role)) throw new CurationError("Only curators can settle sync conflicts.");
  const cleanNote = note?.trim().slice(0, 1000) || null;
  await transaction(async (q) => {
    const [c] = await q(`SELECT id, kind, entity_id, override_id, status FROM data_conflict WHERE id = $1 FOR UPDATE`, [id]);
    if (!c) throw new CurationError("That conflict doesn't exist.");
    if (c.status !== "open") throw new CurationError("That conflict is already settled.");
    if (c.kind === "upstream_removed" && outcome !== "took_upstream") {
      throw new CurationError("Upstream no longer has this entry; move the work by hand, or let it go.");
    }
    if (c.kind === "edit_vs_upstream" && c.override_id != null) {
      const [o] = await q(`SELECT id, reaction_id, field, value FROM community_override WHERE id = $1 FOR UPDATE`, [c.override_id]);
      if (o && outcome === "kept_community") {
        await q(
          `UPDATE community_override SET status = 'active', updated_at = now(),
             base = (SELECT detail -> 'upstream_now' FROM data_conflict WHERE id = $2)
           WHERE id = $1`,
          [o.id, id],
        );
        if (o.field === "rhea_id") {
          await q(`UPDATE reaction SET rhea_id = $1 WHERE id = $2`, [o.value, o.reaction_id]);
        } else {
          await q(`UPDATE reaction SET ec_codes = array_append(ec_codes, $1) WHERE id = $2 AND NOT ($1 = ANY(ec_codes))`, [
            o.value,
            o.reaction_id,
          ]);
        }
        refreshGapAfterCommit(q);
      } else if (o) {
        await q(`UPDATE community_override SET status = 'superseded', updated_at = now() WHERE id = $1`, [o.id]);
      }
    }
    await q(`UPDATE data_conflict SET status = $2, resolved_at = now(), resolved_by = $3, resolution_note = $4 WHERE id = $1`, [
      id,
      outcome,
      user.id,
      cleanNote,
    ]);
    await q(`INSERT INTO moderation_log (actor_id, action, note) VALUES ($1, $2, $3)`, [
      user.id,
      outcome === "kept_community" ? "keep_community_value" : "take_upstream_value",
      `${c.entity_id}${cleanNote ? `: ${cleanNote}` : ""}`,
    ]);
  });
}
