import type { ElementDefinition } from "cytoscape";
import type { ReactionRow } from "@/lib/data";
import { COMPARTMENT_COLORS, reactionTitle } from "@/lib/domain";
import type { buildGraph } from "@/lib/map-layout";

/** Lower-case text a reaction is found by in "Find on map": name, equation, genes, ID. */
export function reactionSearchText(r: ReactionRow): string {
  return [
    r.id,
    r.name ?? "",
    reactionTitle(r.name, r.id, r.participants),
    ...r.genes.flatMap((g) => [g.symbol ?? "", g.id]),
  ]
    .join(" ")
    .toLowerCase();
}

/** Cytoscape elements for a laid-out pathway graph: molecule and reaction nodes, then edges. */
export function mapElements(
  graph: ReturnType<typeof buildGraph>,
  reactions: ReactionRow[],
  deadEndKeys: Set<string>,
  byId: Map<string, ReactionRow>,
): ElementDefinition[] {
  const gapOf = new Map(reactions.map((r) => [r.id, r.gaps]));
  const els: ElementDefinition[] = graph.nodes.map((n) => {
    if (n.kind === "reaction") {
      const gaps = gapOf.get(n.id.slice(2)) ?? [];
      return {
        data: {
          id: n.id,
          kind: "reaction",
          label: n.side ? `${n.label}\n${n.side}` : n.label,
          fullName: (() => {
            const r = byId.get(n.id.slice(2));
            if (!r) return n.label;
            const genes = r.genes.map((g) => g.symbol).filter(Boolean).join(", ");
            return `${reactionTitle(r.name, r.id, r.participants)}${genes ? ` (${genes})` : ""}`;
          })(),
          gap: gaps.length > 0 ? 1 : 0,
          orphan: gaps.includes("orphan_reaction") ? 1 : 0,
          search: (() => {
            const r = byId.get(n.id.slice(2));
            return `${r ? reactionSearchText(r) : ""} ${n.label}`.toLowerCase();
          })(),
        },
      };
    }
    const key = `${n.moleculeId}@${n.compartment}`;
    return {
      data: {
        id: n.id,
        kind: "molecule",
        label: n.label,
        color: COMPARTMENT_COLORS[n.compartment ?? ""] ?? "#64748b",
        deadEnd: deadEndKeys.has(key) ? 1 : 0,
        minor: n.minor ? 1 : 0,
        copies: n.copies ?? 0,
        w: n.width,
        search: `${n.label} ${n.moleculeId ?? ""}`.toLowerCase(),
      },
    };
  });
  for (const e of graph.edges) {
    els.push({
      data: {
        id: e.id,
        source: e.source,
        target: e.target,
        reaction: e.reaction,
        flipped: e.flipped ? 1 : 0,
        reversible: e.reversible ? 1 : 0,
        gap: (gapOf.get(e.reaction) ?? []).length > 0 ? 1 : 0,
      },
    });
  }
  return els;
}
