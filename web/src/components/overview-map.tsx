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
import { overviewLayout, routeBundles, type Bundle } from "@/lib/overview-layout";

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
  const [group, setGroup] = useUrlState<GroupingId>("group", initial.group, "class");
  const [progress, setProgress] = useUrlState<ProgressFilter>("show", initial.progress, "any");
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const [hover, setHover] = useState<OverviewNode | null>(null);
  const [filter, setFilter] = useState("");
  const overlay = useOverlay();
  const [enrichment, setEnrichment] = useState<Map<string, PathwayEnrichment> | null>(null);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const router = useRouter();

  const groups = useMemo(() => groupItems(nodes, group), [nodes, group]);
  const layout = useMemo(() => {
    // Box titles are drawn about 30px high at the fitted zoom: boxes are at least as wide as their
    // title, and lines keep out from under them.
    const title = new Map(groups.map((g) => [g.id, g.name.length * 11 + 30]));
    const l = overviewLayout(nodes, edges, (n) => groupOf(n, group).id, (id) => 2 * (title.get(id) ?? 0));
    return { ...l, routes: routeBundles(l.boxes, l.bundles, (id) => title.get(id) ?? 130) };
  }, [nodes, edges, group, groups]);

  const elements = useMemo(() => {
    const els: ElementDefinition[] = [];
    const name = new Map(groups.map((g) => [g.id, g.name]));
    groups.forEach((g, i) => {
      const b = layout.boxes.get(g.id);
      if (!b) return;
      els.push({
        data: { id: `c:${g.id}`, label: g.name, kind: "category", color: GROUP_COLORS[i % GROUP_COLORS.length], w: b.w, h: b.h },
        position: { x: b.x + b.w / 2, y: b.y + b.h / 2 },
      });
    });
    for (const n of nodes) {
      els.push({
        data: {
          id: n.id,
          group: groupOf(n, group).id,
          kind: "pathway",
          label: n.name,
          size: 14 + Math.sqrt(n.reactions) * 4,
          color: completenessColor(n.reactions ? 1 - n.gapReactions / n.reactions : 1),
        },
        position: layout.positions.get(n.id) ?? { x: 0, y: 0 },
      });
    }
    // Links between groups: one right-angled line per pair of boxes, through the gaps between them.
    layout.routes.forEach((r, ri) => {
      const key = `b:${r.bundle.a}|${r.bundle.b}`;
      const ids = r.points.map((p, pi) => {
        const id = `${key}#${pi}`;
        els.push({ data: { id, kind: "bend", bundle: key }, position: p });
        return id;
      });
      // Put the count on the longest straight run.
      let longest = 0;
      let best = 0;
      for (let k = 0; k + 1 < r.points.length; k++) {
        const len = Math.abs(r.points[k + 1].x - r.points[k].x) + Math.abs(r.points[k + 1].y - r.points[k].y);
        if (len > best) {
          best = len;
          longest = k;
        }
      }
      for (let k = 0; k + 1 < ids.length; k++) {
        els.push({
          data: {
            id: `${key}~${k}`,
            source: ids[k],
            target: ids[k + 1],
            kind: "bundle",
            bundle: key,
            order: ri,
            // Thickness follows the number on the line: pathway pairs that share metabolites.
            w: Math.min(10, 1.5 + 1.6 * Math.log2(r.bundle.pairs)),
            label: k === longest ? String(r.bundle.pairs) : "",
            title: bundleTitle(r.bundle, name),
            a: `c:${r.bundle.a}`,
            b: `c:${r.bundle.b}`,
          },
        });
      }
    });
    // Pathway-to-pathway links: hidden until a reader points at or selects a pathway.
    for (const e of edges) {
      els.push({
        data: { id: `${e.source}|${e.target}`, source: e.source, target: e.target, kind: "link", w: Math.min(5, 0.8 + Math.log2(e.shared)) },
      });
    }
    return els;
  }, [nodes, edges, group, groups, layout]);

  const [bundleHover, setBundleHover] = useState<string | null>(null);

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
            width: "data(w)",
            height: "data(h)",
            "z-index": 0,
            events: "no",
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
        { selector: "node[kind='bend']", style: { width: 1, height: 1, opacity: 0, events: "no" } },
        {
          selector: "edge[kind='bundle']",
          style: {
            width: "data(w)",
            "line-color": "#64748b",
            "line-cap": "square",
            "curve-style": "straight",
            label: "data(label)",
            "font-size": 13,
            "font-weight": 600,
            color: "#334155",
            "text-background-color": "#ffffff",
            "text-background-opacity": 1,
            "text-background-padding": "3px",
            "text-background-shape": "roundrectangle",
            "text-border-width": 1,
            "text-border-color": "#cbd5e1",
            "text-border-opacity": 1,
          },
        },
        { selector: "edge[kind='bundle'].hot", style: { "line-color": "#0f172a" } },
        {
          selector: "edge[kind='link']",
          style: {
            display: "none",
            width: "data(w)",
            "line-color": "#475569",
            opacity: 0.8,
            "curve-style": "taxi",
            "taxi-direction": "auto",
            "taxi-turn": "50%",
            "z-index": 5,
          },
        },
        { selector: "edge[kind='link'].shown", style: { display: "element" } },
        { selector: "node[ov]", style: { "border-width": "data(ovw)", "border-color": "#7c3aed" } },
        { selector: ".faded", style: { opacity: 0.12 } },
        { selector: "node.dimmed", style: { opacity: 0.15, events: "no" } },
        { selector: "edge.dimmed", style: { opacity: 0.04 } },
        { selector: ".match", style: { "border-width": 4, "border-color": "#0f172a" } },
      ],
      layout: { name: "preset" },
      autoungrabify: true,
    });
    instance.fit(undefined, 20);
    // At the fitted zoom the group names were about 7px. Size them so they read at about 13px.
    const groupFont = Math.min(60, Math.max(22, 13 / instance.zoom()));
    instance.nodes("[kind='category']").style({ "font-size": groupFont, "text-margin-y": -groupFont / 3 });
    // Same for the group links: readable lines and counts at the fitted zoom, without ballooning when zoomed in.
    const lineScale = Math.min(2.5, Math.max(1, 0.8 / instance.zoom()));
    const countFont = Math.min(40, Math.max(13, 12 / instance.zoom()));
    instance.edges("[kind='bundle']").forEach((e) => {
      e.style({ width: e.data("w") * lineScale, "font-size": countFont });
    });
    instance.edges("[kind='link']").forEach((e) => {
      e.style({ width: e.data("w") * lineScale });
    });
    const focus = (n: cytoscape.NodeSingular | null) => {
      instance.batch(() => {
        instance.elements().removeClass("faded");
        instance.edges("[kind='link']").removeClass("shown");
        if (!n) return;
        // Show this pathway's own links; fade the rest of the map.
        instance.elements().addClass("faded");
        const own = n.connectedEdges("[kind='link']");
        own.addClass("shown").removeClass("faded");
        n.removeClass("faded");
        own.connectedNodes().removeClass("faded");
        instance.nodes("[kind='category']").removeClass("faded");
      });
    };
    let selected: string | null = null;
    instance.on("tap", "node[kind='pathway']", (e) => {
      // A touch can't hover: the first tap shows the links, the second opens the pathway.
      const touch = (e.originalEvent as Event | undefined)?.type?.startsWith("touch");
      const id = e.target.id();
      if (touch && selected !== id) {
        selected = id;
        setHover(byId.get(id) ?? null);
        focus(e.target);
        return;
      }
      router.push(`/pathways/${id}`);
    });
    instance.on("tap", (e) => {
      if (e.target === instance) {
        selected = null;
        setHover(null);
        focus(null);
      }
    });
    instance.on("mouseover", "node[kind='pathway']", (e) => {
      setHover(byId.get(e.target.id()) ?? null);
      focus(e.target);
    });
    instance.on("mouseout", "node[kind='pathway']", () => {
      if (!selected) focus(null);
    });
    instance.on("mouseover", "edge[kind='bundle']", (e) => {
      const key = e.target.data("bundle");
      instance.edges(`[bundle = "${key}"]`).addClass("hot");
      setBundleHover(e.target.data("title"));
    });
    instance.on("mouseout", "edge[kind='bundle']", (e) => {
      instance.edges(`[bundle = "${e.target.data("bundle")}"]`).removeClass("hot");
      setBundleHover(null);
    });
    cy.current = instance;
    (window as unknown as { __overviewMap?: Core }).__overviewMap = instance;
    return () => {
      instance.destroy();
      cy.current = null;
    };
  }, [elements, byId, router]);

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
          many gaps → complete · a line’s number and thickness: how many pathway pairs share metabolites · point at a pathway for its own links
        </div>
        {bundleHover && !hover && (
          <div className="pointer-events-none absolute right-3 top-3 w-64 rounded-lg bg-white/95 p-3 text-sm shadow ring-1 ring-line">
            {bundleHover}
          </div>
        )}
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

function bundleTitle(b: Bundle, name: Map<string, string>): string {
  const pairs = b.pairs === 1 ? "1 pair of pathways shares" : `${b.pairs} pairs of pathways share`;
  return `${name.get(b.a) ?? b.a} and ${name.get(b.b) ?? b.b}: ${pairs} metabolites.`;
}
