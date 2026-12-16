"use client";

import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { overlayEnrichmentAction } from "@/app/actions";
import type { OverviewEdge, OverviewNode } from "@/lib/data";
import { groupItems, groupOf, matchesProgress, type GroupingId, type ProgressFilter } from "@/lib/grouping";
import type { PathwayEnrichment } from "@/lib/overlay";
import { GroupBySelect, ProgressSelect, useUrlState } from "./grouping-controls";
import { saveOverlay, useOverlay } from "@/lib/overlay-store";
import { MapGestures, zoomCytoscape } from "./map-gestures";

const GROUP_COLORS = [
  "#dcfce7",
  "#dbeafe",
  "#fef3c7",
  "#fce7f3",
  "#ede9fe",
  "#ccfbf1",
  "#fee2e2",
  "#e0e7ff",
  "#fde68a",
  "#e2e8f0",
  "#cffafe",
  "#fae8ff",
];

/** Complete pathways are teal; the more gaps, the more amber. */
export function completenessColor(done: number): string {
  const a = [245, 158, 11];
  const b = [15, 118, 110];
  const t = Math.max(0, Math.min(1, done));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;
}

export function OverviewMap({
  nodes,
  edges,
  initial,
}: {
  nodes: OverviewNode[];
  edges: OverviewEdge[];
  initial: { group: GroupingId; progress: ProgressFilter };
}) {
  const [group, setGroup] = useUrlState<GroupingId>("group", initial.group, "process");
  const [progress, setProgress] = useUrlState<ProgressFilter>("show", initial.progress, "any");
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const [hover, setHover] = useState<OverviewNode | null>(null);
  const [filter, setFilter] = useState("");
  const overlay = useOverlay();
  const [enrichment, setEnrichment] = useState<Map<string, PathwayEnrichment> | null>(null);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const router = useRouter();

  const elements = useMemo(() => {
    const els: ElementDefinition[] = [];
    groupItems(nodes, group).forEach((g, i) => {
      els.push({ data: { id: `c:${g.id}`, label: g.name, kind: "category", color: GROUP_COLORS[i % GROUP_COLORS.length] } });
    });
    for (const n of nodes) {
      els.push({
        data: {
          id: n.id,
          parent: `c:${groupOf(n, group).id}`,
          kind: "pathway",
          label: n.name,
          size: 14 + Math.sqrt(n.reactions) * 4,
          color: completenessColor(n.reactions ? 1 - n.gapReactions / n.reactions : 1),
        },
      });
    }
    for (const e of edges) {
      els.push({ data: { id: `${e.source}|${e.target}`, source: e.source, target: e.target, w: Math.min(6, 0.6 + Math.log2(e.shared)) } });
    }
    return els;
  }, [nodes, edges, group]);

  const positions = useMemo(() => atlasLayout(nodes, edges, (n) => groupOf(n, group).id), [nodes, edges, group]);

  useEffect(() => {
    if (!box.current) return;
    const instance = cytoscape({
      container: box.current,
      elements,
      wheelSensitivity: 0.25,
      minZoom: 0.1,
      maxZoom: 3,
      style: [
        {
          selector: "node[kind='category']",
          style: {
            "background-color": "data(color)",
            "background-opacity": 0.55,
            "border-width": 0,
            shape: "round-rectangle",
            label: "data(label)",
            "text-valign": "top",
            "text-halign": "center",
            "font-size": 22,
            "font-weight": 600,
            color: "#334155",
            "text-margin-y": -6,
            padding: "18px",
          },
        },
        {
          selector: "node[kind='pathway']",
          style: {
            width: "data(size)",
            height: "data(size)",
            "background-color": "data(color)",
            "border-width": 1.5,
            "border-color": "#ffffff",
            label: "data(label)",
            "font-size": 11,
            "min-zoomed-font-size": 7,
            "font-family": "Inter, system-ui, sans-serif",
            color: "#0f172a",
            "text-wrap": "wrap",
            "text-max-width": "110px",
            "text-valign": "bottom",
            "text-margin-y": 3,
            "text-background-color": "#ffffff",
            "text-background-opacity": 0.7,
            "text-background-padding": "1px",
          },
        },
        {
          selector: "edge",
          style: { width: "data(w)", "line-color": "#cbd5e1", opacity: 0.6, "curve-style": "haystack" },
        },
        { selector: "node[ov]", style: { "border-width": "data(ovw)", "border-color": "#7c3aed" } },
        { selector: ".faded", style: { opacity: 0.12 } },
        { selector: "node.dimmed", style: { opacity: 0.15, events: "no" } },
        { selector: "edge.dimmed", style: { opacity: 0.04 } },
        { selector: ".match", style: { "border-width": 4, "border-color": "#0f172a" } },
      ],
      layout: {
        name: "preset",
        positions: (n: cytoscape.NodeSingular) => positions.get(n.id()) ?? { x: 0, y: 0 },
      } as unknown as cytoscape.LayoutOptions,
    });
    instance.fit(undefined, 20);
    // At the fitted zoom the group names were about 7px. Size them so they read at about 13px.
    const groupFont = Math.min(60, Math.max(22, 13 / instance.zoom()));
    instance.nodes("[kind='category']").style({ "font-size": groupFont, "text-margin-y": -groupFont / 3 });
    instance.on("tap", "node[kind='pathway']", (e) => {
      router.push(`/pathways/${e.target.id()}`);
    });
    instance.on("mouseover", "node[kind='pathway']", (e) => {
      setHover(byId.get(e.target.id()) ?? null);
      const n = e.target;
      instance.elements().addClass("faded");
      n.closedNeighborhood().removeClass("faded");
      n.closedNeighborhood().parents().removeClass("faded");
    });
    instance.on("mouseout", "node[kind='pathway']", () => {
      instance.elements().removeClass("faded");
    });
    cy.current = instance;
    (window as unknown as { __overviewMap?: Core }).__overviewMap = instance;
    return () => {
      instance.destroy();
      cy.current = null;
    };
  }, [elements, byId, router, positions]);

  // Fetch per-pathway hits for the user's overlay.
  useEffect(() => {
    if (!overlay) return;
    let cancelled = false;
    overlayEnrichmentAction(Object.keys(overlay.genes), Object.keys(overlay.molecules), {
      backgroundGenes: overlay.background?.genes ?? null,
      backgroundMolecules: overlay.background?.molecules ?? null,
      excludeHubs: overlay.excludeHubs !== false,
    }).then((rows) => {
      if (!cancelled) setEnrichment(new Map(rows.map((r) => [r.id, r])));
    }).catch((err) => console.error("Overlay enrichment failed", err));
    return () => {
      cancelled = true;
    };
  }, [overlay]);

  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.batch(() => {
      c.nodes("[kind='pathway']").forEach((n) => {
        n.removeData("ov");
        n.removeData("ovw");
        const e = overlay ? enrichment?.get(n.id()) : undefined;
        if (e) {
          n.data("ov", 1);
          n.data("ovw", e.q < 0.05 ? 6 : e.q < 0.25 ? 4 : 2);
        }
      });
    });
  }, [overlay, enrichment]);

  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    const q = filter.trim().toLowerCase();
    c.batch(() => {
      c.nodes().removeClass("match");
      if (q.length >= 2) c.nodes("[kind='pathway']").filter((n) => String(n.data("label")).toLowerCase().includes(q)).addClass("match");
    });
  }, [filter]);

  const shown = useMemo(() => nodes.filter((n) => matchesProgress(n, progress)).length, [nodes, progress]);
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.batch(() => {
      c.elements().removeClass("dimmed");
      if (progress === "any") return;
      const off = c.nodes("[kind='pathway']").filter((n) => {
        const p = byId.get(n.id());
        return !p || !matchesProgress(p, progress);
      });
      off.addClass("dimmed");
      off.connectedEdges().addClass("dimmed");
    });
  }, [progress, byId, elements]);

  const e = hover && overlay ? enrichment?.get(hover.id) : undefined;
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-surface px-4 py-2.5 text-sm">
        <label className="flex items-center gap-2">
          <span className="sr-only">Find a pathway</span>
          <input
            value={filter}
            onChange={(ev) => setFilter(ev.target.value)}
            placeholder="Find a pathway…"
            className="w-52 rounded-md border border-line bg-white px-2.5 py-1.5"
          />
        </label>
        <GroupBySelect value={group} onChange={setGroup} includeMapOnly id="map-group" compact />
        <ProgressSelect value={progress} onChange={setProgress} id="map-progress" compact />
        {progress !== "any" && (
          <span className="text-muted" aria-live="polite">
            {shown} of {nodes.length} pathways
          </span>
        )}
        {overlay ? (
          <span className="flex items-center gap-2 rounded-full bg-violet-50 px-2.5 py-0.5 text-violet-900 ring-1 ring-violet-200">
            {overlay.name}: thicker purple rings mean stronger enrichment
            <button onClick={() => saveOverlay(null)} className="text-xs text-violet-700 hover:underline">
              Clear
            </button>
          </span>
        ) : (
          <Link className="link" href="/overlay">
            Overlay your own data
          </Link>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => cy.current?.fit(undefined, 20)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Fit map to view">
            Fit
          </button>
          <button onClick={() => cy.current?.zoom(cy.current.zoom() * 1.25)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Zoom in">
            +
          </button>
          <button onClick={() => cy.current?.zoom(cy.current.zoom() / 1.25)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Zoom out">
            −
          </button>
        </div>
      </div>
      <div className="relative">
        <MapGestures onZoom={(f, x, y) => zoomCytoscape(cy.current, f, x, y)}>
          <div ref={box} className="h-[min(78vh,820px)] min-h-[480px] w-full bg-white" role="img" aria-label="Overview map of metabolic pathways. The pathways page lists them all." />
        </MapGestures>
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white/90 px-3 py-2 text-xs text-muted shadow-sm ring-1 ring-line">
          <span className="h-2.5 w-16 rounded-sm" style={{ background: `linear-gradient(90deg, ${completenessColor(0)}, ${completenessColor(1)})` }} />
          many gaps → complete · zoom in for names
        </div>
        {hover && (
          <div className="pointer-events-none absolute right-3 top-3 w-64 rounded-lg bg-white/95 p-3 text-sm shadow ring-1 ring-line">
            <p className="font-semibold leading-snug">{hover.name}</p>
            <p className="mt-1 text-muted">
              {hover.reactions} reactions · {hover.gapReactions} incomplete ·{" "}
              {Math.round(((hover.reactions - hover.gapReactions) / Math.max(1, hover.reactions)) * 100)}% complete
            </p>
            <p className="mt-0.5 text-xs text-faint">
              {hover.category.name}
            </p>
            {e && (
              <p className="mt-1 text-violet-800">
                {e.hits} of your hits · q = {e.q < 0.001 ? e.q.toExponential(1) : e.q.toFixed(3)}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A tidy, deterministic "atlas" layout: one block per group, pathways on a grid inside it,
 * ordered so that pathways sharing many metabolites sit next to each other.
 */
function atlasLayout(
  nodes: OverviewNode[],
  edges: OverviewEdge[],
  groupKey: (n: OverviewNode) => string,
): Map<string, { x: number; y: number }> {
  const CELL_W = 150;
  const CELL_H = 110;
  const GAP = 90;
  const MAX_W = 2000;
  const weight = new Map<string, Map<string, number>>();
  for (const e of edges) {
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ]) {
      const m = weight.get(a) ?? new Map<string, number>();
      m.set(b, (m.get(b) ?? 0) + e.shared);
      weight.set(a, m);
    }
  }
  const groups = new Map<string, OverviewNode[]>();
  for (const n of nodes) {
    const list = groups.get(groupKey(n)) ?? [];
    list.push(n);
    groups.set(groupKey(n), list);
  }
  // Greedy ordering: start at the most connected pathway, then repeatedly take the unplaced
  // pathway most strongly linked to the ones already placed.
  const order = (list: OverviewNode[]) => {
    const left = new Set(list.map((n) => n.id));
    const out: string[] = [];
    const score = (id: string) => [...(weight.get(id) ?? new Map()).entries()].filter(([k]) => left.has(k) || out.includes(k)).reduce((a, [, w]) => a + w, 0);
    while (left.size) {
      let best = "";
      let bestScore = -1;
      for (const id of left) {
        const w = out.length ? out.slice(-4).reduce((a, o) => a + (weight.get(id)?.get(o) ?? 0), 0) : score(id);
        if (w > bestScore) {
          best = id;
          bestScore = w;
        }
      }
      out.push(best);
      left.delete(best);
    }
    return out;
  };
  const blocks = [...groups.entries()]
    .map(([id, list]) => {
      const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.5)));
      const rows = Math.ceil(list.length / cols);
      return { id, ids: order(list), cols, w: cols * CELL_W, h: rows * CELL_H };
    })
    .sort((a, b) => b.ids.length - a.ids.length);
  const pos = new Map<string, { x: number; y: number }>();
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const b of blocks) {
    if (x > 0 && x + b.w > MAX_W) {
      x = 0;
      y += rowH + GAP;
      rowH = 0;
    }
    b.ids.forEach((id, i) => {
      const r = Math.floor(i / b.cols);
      // Snake rows so consecutive pathways stay adjacent.
      const c = r % 2 === 0 ? i % b.cols : b.cols - 1 - (i % b.cols);
      pos.set(id, { x: x + c * CELL_W + CELL_W / 2, y: y + r * CELL_H + CELL_H / 2 });
    });
    x += b.w + GAP;
    rowH = Math.max(rowH, b.h);
  }
  return pos;
}
