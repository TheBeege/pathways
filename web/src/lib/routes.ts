/**
 * Route finder (/route): loads the reaction network once per server instance, searches it in
 * memory (lib/route-search.ts) and describes each step in plain words.
 */
import { search } from "./data";
import { query, type Row } from "./db";
import { isCurrency, reactionTitle, type Participant } from "./domain";
import {
  ROUTE_THROUGH,
  buildRouteGraph,
  compartmentOf,
  findRoutes,
  moleculeOf,
  type RouteGraph,
  type RouteParticipant,
  type RouteReactionInfo,
} from "./route-search";
import type { TrustLevel } from "./trust";

/** Steps on a pathway's main route (B3) cost this share of a normal step. */
const MAIN_ROUTE_WEIGHT = 0.4;
/** Steps backed by papers cost less, by how strong the evidence is (B7). */
const TRUST_WEIGHT: Record<TrustLevel, number> = { strong: 0.6, moderate: 0.7, cited: 0.85, inferred: 1 };
/** Bookkeeping pathways of Human-GEM whose reactions aren't chemistry. */
const EXCLUDED_PATHWAYS = ["Artificial reactions", "Pool reactions", "Exchange/demand reactions"];

/** Molecules a route never passes through (water, ATP, NADH…), except the few in ROUTE_THROUGH. */
export const isRouteHub = (name: string) => isCurrency(name) && !ROUTE_THROUGH.has(name.toLowerCase());

async function optional(sql: string, params: unknown[] = []): Promise<Row[]> {
  try {
    return await query(sql, params);
  } catch {
    // Tables from later migrations (trust, main routes) may not exist yet; routes still work.
    return [];
  }
}

async function loadGraph(): Promise<RouteGraph> {
  const [participants, reactions, onRoute, trust] = await Promise.all([
    query(
      `SELECT rp.reaction_id, rp.molecule_id, rp.compartment_id, rp.stoichiometry::float8 AS stoichiometry, m.name, m.formula
       FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id`,
    ),
    query(
      `SELECT r.id, r.reversible,
              (r.spontaneous OR EXISTS (SELECT 1 FROM claim c WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by'
                                         AND c.status = 'accepted')) AS "hasEnzyme",
              EXISTS (SELECT 1 FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
                      WHERE pr.reaction_id = r.id AND (p.kind = 'exchange' OR p.name = ANY($1::text[]))) AS excluded
       FROM reaction r`,
      [EXCLUDED_PATHWAYS],
    ),
    optional(`SELECT DISTINCT reaction_id FROM pathway_route_step WHERE on_route`),
    optional(`SELECT reaction_id, level FROM reaction_trust`),
  ]);
  const routeSet = new Set(onRoute.map((r) => r.reaction_id as string));
  const levels = new Map(trust.map((r) => [r.reaction_id as string, r.level as TrustLevel]));
  const infos: RouteReactionInfo[] = reactions.map((r) => ({
    id: r.id,
    reversible: r.reversible,
    hasEnzyme: r.hasEnzyme,
    excluded: r.excluded,
    weight: (routeSet.has(r.id) ? MAIN_ROUTE_WEIGHT : 1) * (TRUST_WEIGHT[levels.get(r.id) ?? "inferred"] ?? 1),
  }));
  return buildRouteGraph(participants as RouteParticipant[], infos, isRouteHub);
}

const GRAPH_TTL_MS = 60 * 60 * 1000;
let graphCache: { at: number; graph: Promise<RouteGraph> } | null = null;
/** The network, built once per server instance and refreshed hourly (after a data sync, say). */
function routeGraph(): Promise<RouteGraph> {
  if (!graphCache || Date.now() - graphCache.at > GRAPH_TTL_MS) {
    const graph = loadGraph();
    graphCache = { at: Date.now(), graph };
    graph.catch(() => {
      graphCache = null;
    });
  }
  return graphCache.graph;
}

export interface RoutePlace {
  id: string;
  name: string;
  compartment: string;
}

export interface RouteStep {
  from: RoutePlace;
  to: RoutePlace;
  /** moves the molecule between compartments rather than changing it */
  transport: boolean;
  reaction: {
    id: string;
    name: string;
    reversible: boolean;
    /** happens without an enzyme */
    spontaneous: boolean;
    genes: string[];
    /** helper molecules (ATP, NAD+…) the step uses and makes, in the route's direction */
    helpers: { uses: string[]; makes: string[] };
    trust: TrustLevel | null;
    onMainRoute: boolean;
    pathway: { id: string; name: string } | null;
  };
  /** other reactions that do the same step (isozyme entries, duplicates) */
  alternatives: string[];
}

export interface Route {
  steps: RouteStep[];
  /** chemical steps, not counting moves between compartments */
  reactions: number;
  moves: number;
  /** pathways the route runs through, in order */
  pathways: { id: string; name: string; steps: number }[];
  /** steps with no known enzyme */
  orphans: number;
}

export interface RouteAnswer {
  from: { id: string; name: string };
  to: { id: string; name: string };
  routes: Route[];
  /** why there are no routes, in plain words */
  problem?: string;
}

const TRUST_RANK: Record<TrustLevel, number> = { strong: 0, moderate: 1, cited: 2, inferred: 3 };

export async function getMoleculeName(id: string): Promise<string | null> {
  const rows = await query(`SELECT name FROM molecule WHERE id = $1`, [id]);
  return (rows[0]?.name as string | undefined) ?? null;
}

/** A molecule by id ("MAM01965") or by name or identifier ("glucose", "CHEBI:4167"): the best search match. */
export async function resolveMolecule(q: string): Promise<{ id: string; name: string } | null> {
  const byId = await query(`SELECT id, name FROM molecule WHERE id = $1`, [q.toUpperCase()]);
  if (byId[0]) return { id: byId[0].id, name: byId[0].name };
  const hit = (await search(q, 5)).find((h) => h.type === "molecule");
  return hit ? { id: hit.id, name: hit.label } : null;
}

export async function findRoutesBetween(fromId: string, toId: string, k = 3): Promise<RouteAnswer | null> {
  const [fromName, toName] = await Promise.all([getMoleculeName(fromId), getMoleculeName(toId)]);
  if (!fromName || !toName) return null;
  const answer: RouteAnswer = { from: { id: fromId, name: fromName }, to: { id: toId, name: toName }, routes: [] };
  if (fromId === toId) return { ...answer, problem: "Pick two different molecules." };
  const hub = [fromName, toName].find(isRouteHub);
  if (hub) {
    return {
      ...answer,
      problem: `${hub} is a helper molecule that takes part in hundreds of reactions, so any route to or from it is meaningless. Routes step around helpers like ATP, NADH and water.`,
    };
  }
  const graph = await routeGraph();
  const found = findRoutes(graph, fromId, toId, k);
  if (!found.length) {
    return {
      ...answer,
      problem: `No route found. Nothing in the network turns ${fromName} into ${toName} within 40 steps, without going through helper molecules or reactions the direction rules out.`,
    };
  }
  const ids = [...new Set(found.flatMap((r) => r.steps.flatMap((s) => s.reactions)))];
  const details = await reactionDetails(ids);
  const place = (key: string): RoutePlace => {
    const id = moleculeOf(key);
    return { id, name: graph.names.get(id) ?? id, compartment: compartmentOf(key) };
  };
  answer.routes = found.map((r) => {
    const steps: RouteStep[] = r.steps.map((s) => {
      // Show the best-supported of the reactions that make this step.
      const ranked = [...s.reactions].sort((a, b) => rank(details.get(a)) - rank(details.get(b)) || a.localeCompare(b));
      const d = details.get(ranked[0]);
      const from = place(s.from);
      // Reactions are written one way round; turn the helpers to match the route's direction.
      const backwards = !!d?.participants.some((p) => p.molecule_id === from.id && p.compartment_id === from.compartment && p.stoichiometry > 0);
      return {
        from,
        to: place(s.to),
        transport: s.transport,
        reaction: d ? { ...withoutParticipants(d), helpers: helpers(d.participants, backwards) } : {
          id: ranked[0],
          name: ranked[0],
          reversible: false,
          spontaneous: false,
          genes: [],
          helpers: { uses: [], makes: [] },
          trust: null,
          onMainRoute: false,
          pathway: null,
        },
        alternatives: ranked.slice(1),
      };
    });
    const pathways: Route["pathways"] = [];
    for (const s of steps) {
      const p = s.transport ? null : s.reaction.pathway;
      if (!p) continue;
      const last = pathways[pathways.length - 1];
      if (last?.id === p.id) last.steps++;
      else pathways.push({ ...p, steps: 1 });
    }
    return {
      steps,
      reactions: steps.filter((s) => !s.transport).length,
      moves: steps.filter((s) => s.transport).length,
      pathways,
      orphans: steps.filter((s) => !s.transport && !s.reaction.genes.length && !s.reaction.spontaneous).length,
    };
  });
  return answer;
}

type Detail = Omit<RouteStep["reaction"], "helpers"> & { participants: Participant[] };

function withoutParticipants(d: Detail): Omit<RouteStep["reaction"], "helpers"> {
  const { participants: _, ...rest } = d;
  void _;
  return rest;
}

function rank(d: Detail | undefined): number {
  if (!d) return 100;
  return (d.onMainRoute ? 0 : 10) + (d.genes.length ? 0 : 20) + (d.trust ? TRUST_RANK[d.trust] : 4);
}

/** The helper molecules a step uses and makes (ATP → ADP), which route drawings write beside the arrow. */
export function helpers(participants: Participant[], backwards = false): { uses: string[]; makes: string[] } {
  const minor = participants.filter((p) => isCurrency(p.name) && p.name !== "H+" && !ROUTE_THROUGH.has(p.name.toLowerCase()));
  const names = (sign: number) => [...new Set(minor.filter((p) => Math.sign(p.stoichiometry) === sign).map((p) => p.name))];
  const ins = names(-1);
  const outs = names(1);
  return backwards ? { uses: outs, makes: ins } : { uses: ins, makes: outs };
}

async function reactionDetails(ids: string[]): Promise<Map<string, Detail>> {
  if (!ids.length) return new Map();
  const [rows, parts, routeRows, trustRows] = await Promise.all([
    query(
      `SELECT r.id, r.name, r.reversible, r.spontaneous,
              COALESCE((SELECT array_agg(DISTINCT g.symbol ORDER BY g.symbol) FROM claim c JOIN gene g ON g.id = c.gene_id
                        WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted'
                          AND g.symbol IS NOT NULL), '{}') AS genes,
              (SELECT json_build_object('id', p.id, 'name', p.name) FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
                WHERE pr.reaction_id = r.id AND p.kind = 'metabolic' ORDER BY p.name LIMIT 1) AS pathway
       FROM reaction r WHERE r.id = ANY($1::text[])`,
      [ids],
    ),
    query(
      `SELECT rp.reaction_id, rp.molecule_id, m.name, rp.compartment_id, rp.stoichiometry::float8 AS stoichiometry
       FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id WHERE rp.reaction_id = ANY($1::text[])`,
      [ids],
    ),
    optional(
      `SELECT DISTINCT s.reaction_id, s.pathway_id, p.name AS pathway_name FROM pathway_route_step s
       JOIN pathway p ON p.id = s.pathway_id WHERE s.on_route AND s.reaction_id = ANY($1::text[])`,
      [ids],
    ),
    optional(`SELECT reaction_id, level FROM reaction_trust WHERE reaction_id = ANY($1::text[])`, [ids]),
  ]);
  const byReaction = new Map<string, Participant[]>();
  for (const p of parts) {
    const list = byReaction.get(p.reaction_id) ?? [];
    list.push(p as Participant);
    byReaction.set(p.reaction_id, list);
  }
  const mainRoute = new Map<string, { id: string; name: string }>();
  for (const r of routeRows) mainRoute.set(r.reaction_id, { id: r.pathway_id, name: r.pathway_name });
  const trust = new Map(trustRows.map((r) => [r.reaction_id as string, r.level as TrustLevel]));
  const out = new Map<string, Detail>();
  for (const r of rows) {
    const ps = byReaction.get(r.id) ?? [];
    // A step on a pathway's main route belongs to that pathway, even when it's listed in others too.
    const pathway = mainRoute.get(r.id) ?? (r.pathway as { id: string; name: string } | null) ?? null;
    out.set(r.id, {
      id: r.id,
      name: reactionTitle(r.name, r.id, ps),
      reversible: r.reversible,
      spontaneous: r.spontaneous,
      genes: r.genes,
      participants: ps,
      trust: trust.get(r.id) ?? null,
      onMainRoute: mainRoute.has(r.id),
      pathway,
    });
  }
  return out;
}
