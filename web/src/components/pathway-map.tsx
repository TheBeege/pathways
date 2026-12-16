"use client";

import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { saveLayoutAction } from "@/app/actions";
import { setRouteStepAction } from "@/app/summary-actions";
import type { ReactionRow } from "@/lib/data";
import { COMPARTMENT_COLORS, COMPARTMENT_NAMES, GAP_TYPES, reactionTitle } from "@/lib/domain";
import { buildGraph, elkPositions } from "@/lib/map-layout";
import { CheckBadge, Equation, GapBadge } from "./ui";
import { MapGestures, zoomCytoscape } from "./map-gestures";
import { MapSearch } from "./map-search";
import type { MapExit } from "@/lib/flow";
import {
  FLUX_COLOR,
  FLUX_NONE_COLOR,
  FLUX_ZERO_COLOR,
  fluxScale,
  fluxWidth,
  hasFlux,
  overlayColor,
  overlayValue,
  saveOverlay,
  useOverlay,
} from "@/lib/overlay-store";
import { OverlayLegend, SampleStepper } from "./overlay-map-key";
import { TissueLegend, TissuePicker, useTissueView } from "./tissue-view";
import { compareColor, formatNtpm, TISSUE_NO_DATA, TISSUE_THRESHOLD, tissueColor, tissueLabel } from "@/lib/tissue-scale";

const MAX_REACTIONS = 220;

/** Lower-case text a reaction is found by in "Find on map": name, equation, genes, ID. */
function reactionSearchText(r: ReactionRow): string {
  return [
    r.id,
    r.name ?? "",
    reactionTitle(r.name, r.id, r.participants),
    ...r.genes.flatMap((g) => [g.symbol ?? "", g.id]),
  ]
    .join(" ")
    .toLowerCase();
}

interface Props {
  pathwayId: string;
  reactions: ReactionRow[];
  deadEnds: { molecule_id: string; compartment_id: string; name: string }[];
  /** A curator-arranged layout (node id → [x, y]); used when cofactors are hidden. */
  layout?: Record<string, [number, number]> | null;
  layoutBy?: string | null;
  canEditLayout?: boolean;
  /** Reaction ids on the pathway's main route (backbone); empty when none is set. */
  mainRoute?: string[];
  /** Curators can add reactions to or take them off the main route. */
  canEditRoute?: boolean;
  /** Reactions whose enzyme genes UniProt links to a disease, for the "Outline disease-linked reactions" toggle. */
  diseaseReactionIds?: string[];
  /** Tissues with Human Protein Atlas expression data, for the tissue view; empty hides it. */
  tissues?: string[];
  /** Strongest neighbouring pathways, drawn as links beside the metabolites they share. */
  exits?: MapExit[];
}

/** How much of the pathway the map draws. */
export type Detail = "main" | "all" | "cofactors";
const DETAIL_LABEL: Record<Detail, string> = { main: "Main route", all: "All reactions", cofactors: "With cofactors" };
/** Fewer steps than this isn't worth a "main route" view. */
export const MIN_ROUTE_STEPS = 3;

type Selection =
  | { kind: "reaction"; id: string }
  | { kind: "molecule"; id: string; compartment: string; name: string; copies: number }
  | null;

export function PathwayMap({
  pathwayId,
  reactions: allReactions,
  deadEnds,
  layout,
  layoutBy,
  canEditLayout,
  mainRoute = [],
  canEditRoute,
  diseaseReactionIds = [],
  tissues = [],
  exits = [],
}: Props) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const routeSet = useMemo(() => new Set(mainRoute), [mainRoute]);
  const routeCount = useMemo(() => allReactions.filter((r) => routeSet.has(r.id)).length, [allReactions, routeSet]);
  const hasRoute = routeCount >= MIN_ROUTE_STEPS;
  const [chosenDetail, setDetail] = useState<Detail | null>(null);
  const overlay = useOverlay();
  // Open on the main route, unless a curator arranged the full map by hand or the reader's own
  // data is loaded (their hits may be on side reactions).
  const detail: Detail =
    chosenDetail === "main" && !hasRoute ? "all" : (chosenDetail ?? (hasRoute && !layout && !overlay ? "main" : "all"));
  const showCofactors = detail === "cofactors";
  const reactions = useMemo(
    () => (detail === "main" ? allReactions.filter((r) => routeSet.has(r.id)) : allReactions),
    [detail, allReactions, routeSet],
  );
  const hidden = allReactions.length - reactions.length;
  const [routeMsg, setRouteMsg] = useState<string | null>(null);
  const [routeSaving, startRouteSaving] = useTransition();
  const toggleRoute = (reactionId: string, on: boolean) => {
    startRouteSaving(async () => {
      const res = await setRouteStepAction(pathwayId, reactionId, on).catch(() => ({ error: "Couldn't reach the server. Please reload the page and try again." }));
      if (res.error) {
        setRouteMsg(res.error);
        return;
      }
      setRouteMsg(on ? "Added to the main route." : "Taken off the main route.");
    });
  };
  const [highlightGaps, setHighlightGaps] = useState(false);
  const [outlineDisease, setOutlineDisease] = useState(false);
  const [force, setForce] = useState(false);
  const [selected, setSelected] = useState<Selection>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [ready, setReady] = useState(0);
  const [moved, setMoved] = useState(false);
  const [saving, startSaving] = useTransition();
  const [layoutMsg, setLayoutMsg] = useState<string | null>(null);
  const tissueView = useTissueView(pathwayId, tissues);

  const tooBig = reactions.length > MAX_REACTIONS && !force;
  const deadEndKeys = useMemo(() => new Set(deadEnds.map((d) => `${d.molecule_id}@${d.compartment_id}`)), [deadEnds]);
  const byId = useMemo(() => new Map(allReactions.map((r) => [r.id, r])), [allReactions]);

  const graph = useMemo(() => buildGraph(reactions, { showCofactors, splitHubs: true }), [reactions, showCofactors]);
  const elements = useMemo(() => {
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
  }, [graph, reactions, deadEndKeys, byId]);

  // ELK runs in the browser and is large, so it loads only when a map is drawn.
  const [positions, setPositions] = useState<{ graph: typeof graph; pos: Map<string, { x: number; y: number }> } | null>(null);
  useEffect(() => {
    if (tooBig) return;
    let cancelled = false;
    (async () => {
      const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
      const pos = await elkPositions(graph, new ELK());
      if (!cancelled) setPositions({ graph, pos });
    })();
    return () => {
      cancelled = true;
    };
  }, [graph, tooBig]);
  const autoPositions = positions?.graph === graph ? positions.pos : null;

  const usePreset = useMemo(() => {
    // A saved layout is arranged for all reactions; the main route gets its own compact drawing.
    if (!layout || detail !== "all") return false;
    const nodes = elements.filter((e) => !e.data.source);
    const covered = nodes.filter((n) => layout[n.data.id as string]).length;
    return covered >= nodes.length * 0.5;
  }, [layout, detail, elements]);

  useEffect(() => {
    if (tooBig || !box.current || (!usePreset && !autoPositions)) return;
    const instance = cytoscape({
      container: box.current,
      elements,
      wheelSensitivity: 0.25,
      minZoom: 0.15,
      maxZoom: 2.5,
      style: [
        {
          selector: "node[kind='molecule']",
          style: {
            shape: "round-rectangle",
            "background-color": "#ffffff",
            "border-width": 1.5,
            "border-color": "data(color)",
            label: "data(label)",
            "font-size": 11,
            "font-family": "Inter, system-ui, sans-serif",
            color: "#0f172a",
            "text-valign": "center",
            "text-halign": "center",
            "text-wrap": "ellipsis",
            "text-max-width": "120px",
            // Hide labels that would be too small to read; zoom in to see them.
            "min-zoomed-font-size": 7,
            width: "data(w)",
            height: 22,
          },
        },
        { selector: "node[minor=1]", style: { color: "#64748b", "border-style": "dotted", "font-size": 10 } },
        // Drawn more than once on this map (a busy metabolite split per reaction, as Escher does).
        { selector: "node[copies>0]", style: { "border-style": "double", "border-width": 3.5 } },
        {
          selector: "node[deadEnd=1]",
          style: { "border-color": "#b45309", "border-width": 2.5, "border-style": "dashed", "background-color": "#fffbeb" },
        },
        {
          selector: "node[kind='reaction']",
          style: {
            shape: "ellipse",
            width: 10,
            height: 10,
            "background-color": "#0f766e",
            label: "data(label)",
            "font-size": 9,
            color: "#115e59",
            "text-valign": "center",
            "text-halign": "right",
            "text-margin-x": 4,
            "text-wrap": "wrap",
            "text-max-width": "260px",
            "min-zoomed-font-size": 7,
            "text-justification": "left",
            "line-height": 1.3,
          },
        },
        {
          selector: "node[kind='reaction'][gap=1]",
          style: { "background-color": "#d97706", "border-width": 1.5, "border-color": "#92400e" },
        },
        {
          selector: "node[kind='reaction'][orphan=1]",
          style: { "background-color": "#fff", "border-width": 2, "border-color": "#b45309", "border-style": "dashed", color: "#92400e", width: 12, height: 12 },
        },
        {
          selector: "edge",
          style: {
            width: 1.4,
            "line-color": "#64748b",
            "target-arrow-color": "#64748b",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.8,
            "curve-style": "bezier",
          },
        },
        { selector: "edge[reversible=1]", style: { "source-arrow-shape": "triangle", "source-arrow-color": "#64748b" } },
        // Flux overlay (Escher-style): width by |flux|, one arrowhead in the direction the flux runs.
        {
          selector: "edge.flux",
          style: {
            width: "data(fw)",
            "line-color": FLUX_COLOR,
            "target-arrow-color": FLUX_COLOR,
            "source-arrow-color": FLUX_COLOR,
            "arrow-scale": 0.7,
            "z-index": 2,
          },
        },
        { selector: "edge.flux-fwd", style: { "target-arrow-shape": "triangle", "source-arrow-shape": "none" } },
        { selector: "edge.flux-rev", style: { "target-arrow-shape": "none", "source-arrow-shape": "triangle" } },
        {
          selector: "edge.flux-zero",
          style: { width: 1.2, "line-color": FLUX_ZERO_COLOR, "target-arrow-shape": "none", "source-arrow-shape": "none" },
        },
        {
          selector: "edge.flux-none",
          style: {
            width: 1,
            "line-color": FLUX_NONE_COLOR,
            "line-style": "dashed",
            "target-arrow-color": FLUX_NONE_COLOR,
            "source-arrow-color": FLUX_NONE_COLOR,
          },
        },
        { selector: ":selected", style: { "overlay-color": "#0f766e", "overlay-opacity": 0.15, "overlay-padding": 6 } },
        { selector: ".faded", style: { opacity: 0.2 } },
        {
          selector: "node.disease",
          style: { "underlay-color": "#be123c", "underlay-opacity": 0.5, "underlay-padding": 9, "underlay-shape": "ellipse" },
        },
        // Tissue view: reactions colored by how much of their enzyme the tissue makes.
        {
          selector: "node[kind='reaction'][tx]",
          style: { "background-color": "data(tx)", "border-width": 1.5, "border-color": "#334155", "border-style": "solid", width: 16, height: 16 },
        },
        { selector: ".tissue-off", style: { opacity: 0.22 } },
        // Links out to neighbouring pathways.
        {
          selector: "node[kind='exit']",
          style: {
            shape: "round-rectangle",
            "background-color": "#f0fdfa",
            "border-width": 1.5,
            "border-color": "#0f766e",
            label: "data(label)",
            "font-size": 11,
            "font-weight": 600,
            "font-family": "Inter, system-ui, sans-serif",
            color: "#115e59",
            "text-valign": "center",
            "text-halign": "center",
            "text-wrap": "wrap",
            "text-max-width": "170px",
            width: "label",
            height: "label",
            padding: "6px",
            "min-zoomed-font-size": 6,
          },
        },
        {
          selector: "edge[kind='exit']",
          style: { width: 1.2, "line-color": "#0f766e", "line-style": "dashed", "target-arrow-shape": "none", "source-arrow-shape": "none", "curve-style": "straight" },
        },
        // "Find on map" matches; the current one stands out more.
        {
          selector: "node.match",
          style: { "underlay-color": "#facc15", "underlay-opacity": 0.75, "underlay-padding": 7, "underlay-shape": "round-rectangle" },
        },
        {
          selector: "node.match-current",
          style: { "underlay-color": "#2563eb", "underlay-opacity": 0.45, "underlay-padding": 11 },
        },
        {
          selector: "node[kind='molecule'][ov]",
          style: { "background-color": "data(ov)", "border-width": 2 },
        },
        {
          selector: "node[kind='reaction'][ov]",
          style: { "background-color": "data(ov)", "border-width": 1.5, "border-color": "#334155", "border-style": "solid", width: 16, height: 16 },
        },
      ],
      layout: usePreset
        ? ({ name: "preset", positions: (n: cytoscape.NodeSingular) => {
            const p = layout![n.id()];
            return p ? { x: p[0], y: p[1] } : { x: 0, y: 0 };
          } } as unknown as cytoscape.LayoutOptions)
        : ({
            name: "preset",
            positions: (n: cytoscape.NodeSingular) => autoPositions!.get(n.id()) ?? { x: 0, y: 0 },
          } as unknown as cytoscape.LayoutOptions),
    });
    if (usePreset) {
      // Nodes added since the layout was saved go next to their placed neighbours.
      const missing = instance.nodes().filter((n) => !layout![n.id()]);
      missing.forEach((n, i) => {
        const placed = n.neighborhood("node").filter((m) => !!layout![m.id()]);
        if (placed.length) {
          const bb = placed.boundingBox();
          n.position({ x: (bb.x1 + bb.x2) / 2 + 30, y: (bb.y1 + bb.y2) / 2 + 30 + (i % 3) * 12 });
        } else {
          const bb = instance.nodes().filter((m) => !!layout![m.id()]).boundingBox();
          n.position({ x: bb.x2 + 80, y: bb.y1 + i * 30 });
        }
      });
    }
    instance.on("dragfree", "node", () => setMoved(true));
    // Labels are cut short on the map; show the full name on hover.
    instance.on("mouseover", "node", (e) => {
      const d = e.target.data();
      const el = instance.container();
      if (el) el.title = [d.fullName ?? d.label ?? "", d.tt].filter(Boolean).join("\n");
    });
    instance.on("mouseover", "edge", (e) => {
      const el = instance.container();
      const t = e.target.data("fluxTitle");
      if (el && t) el.title = t;
    });
    instance.on("mouseout", "node, edge", () => {
      const el = instance.container();
      if (el) el.title = "";
    });
    // Fitting a whole pathway usually makes labels unreadable. Frame the biggest connected part
    // at a readable zoom instead; the Fit button shows everything.
    const main = instance
      .elements()
      .components()
      .sort((a, b) => b.length - a.length)[0];
    if (usePreset) {
      instance.fit(undefined, 30);
      if (instance.zoom() < 0.6) {
        instance.zoom(0.6);
        instance.center(main);
      }
    } else if (main) {
      instance.fit(main, 40);
      const z = Math.min(1.1, Math.max(0.9, instance.zoom()));
      instance.zoom(z);
      instance.center(main);
      // A long route doesn't fit at a readable zoom. Centring it then hides both its start and its
      // end; show it from the top instead, where a reader starts (glucose, not triose phosphates).
      const bb = main.boundingBox();
      if (bb.h * z > instance.height() - 60) instance.pan({ x: instance.pan().x, y: 30 - bb.y1 * z });
    }
    instance.on("tap", "node", (e) => {
      const d = e.target.data();
      if (d.kind === "exit") router.push(`/pathways/${d.pathway}`);
      else if (d.kind === "reaction") setSelected({ kind: "reaction", id: d.id.slice(2) });
      else {
        const [mol, comp] = d.id.slice(2).split("#")[0].split("@");
        setSelected({ kind: "molecule", id: mol, compartment: comp, name: d.label, copies: d.copies || 0 });
      }
    });
    instance.on("tap", (e) => {
      if (e.target === instance) setSelected(null);
    });
    cy.current = instance;
    // Handy for debugging and end-to-end tests.
    (window as unknown as { __pathwayMap?: Core }).__pathwayMap = instance;
    setReady((n) => n + 1);
    setMoved(false);
    return () => {
      instance.destroy();
      cy.current = null;
    };
  }, [elements, tooBig, usePreset, layout, autoPositions, router]);

  const downloadPng = () => {
    const c = cy.current;
    if (!c) return;
    const blob = c.png({ full: true, scale: 3, bg: "#ffffff", output: "blob", maxWidth: 12000, maxHeight: 12000 });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${pathwayId}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const save = (reset = false) => {
    const c = cy.current;
    if (!c) return;
    const positions: Record<string, [number, number]> = {};
    c.nodes("[kind!='exit']").forEach((n) => {
      const p = n.position();
      positions[n.id()] = [p.x, p.y];
    });
    // Stay on the full map: without a saved layout the default would switch to the main route.
    setDetail(detail);
    startSaving(async () => {
      const res = await saveLayoutAction(pathwayId, reset ? null : positions).catch(() => ({ error: "Couldn't reach the server. Please reload the page and try again." }));
      setLayoutMsg(res.error ?? (reset ? "Layout reset to automatic." : "Layout saved for everyone."));
      if (!res.error) setMoved(false);
    });
  };

  // Exits to the strongest neighbouring pathways, beside the metabolites they share. Runs before
  // the highlight effects so the new nodes get faded or colored like the rest.
  const exitNodes = useMemo(() => {
    const out: { exit: MapExit; molecules: string[] }[] = [];
    for (const exit of exits) out.push({ exit, molecules: exit.via.map((v) => `m:${v.molecule_id}@${v.compartment_id}`) });
    return out;
  }, [exits]);
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.remove("[kind='exit']");
    if (!exitNodes.length) return;
    const bb = c.nodes().boundingBox();
    const midX = (bb.x1 + bb.x2) / 2;
    const used: { x: number; y: number }[] = [];
    // A metabolite drawn once has id m:mol@comp; a split hub has copies m:mol@comp#reaction.
    const findNode = (id: string): cytoscape.NodeSingular | null => {
      const exact = c.nodes().filter((n) => n.id() === id || n.id().startsWith(`${id}#`));
      if (exact.nonempty()) return exact[0];
      // The same metabolite in another compartment of this map.
      const mol = id.split("@")[0];
      const other = c.nodes("[kind='molecule']").filter((n) => n.id().startsWith(`${mol}@`));
      return other.nonempty() ? other[0] : null;
    };
    c.batch(() => {
      exitNodes.forEach(({ exit, molecules }) => {
        const anchors: cytoscape.NodeSingular[] = [];
        for (const m of molecules) {
          const n = findNode(m);
          if (n && !anchors.some((a) => a.id() === n.id())) anchors.push(n);
        }
        // A line to a second, far-away metabolite would cut across the map; keep the nearby ones.
        const first = anchors[0]?.position();
        if (first) anchors.splice(0, anchors.length, ...anchors.filter((a) => Math.abs(a.position().y - first.y) < 120 && Math.abs(a.position().x - first.x) < 300));
        if (!anchors.length) return;
        const p = anchors[0].position();
        const side = p.x >= midX ? 1 : -1;
        const pos = { x: p.x + side * 190, y: p.y };
        while (used.some((u) => Math.abs(u.x - pos.x) < 200 && Math.abs(u.y - pos.y) < 40)) pos.y += 44;
        used.push(pos);
        const id = `x:${exit.id}`;
        const via = exit.via.map((v) => v.name).join(", ");
        c.add({
          group: "nodes",
          data: {
            id,
            kind: "exit",
            pathway: exit.id,
            label: exit.direction === "feeds" ? `→ ${exit.name}` : `← from ${exit.name}`,
            fullName: `Opens ${exit.name}. ${exit.direction === "feeds" ? "This pathway feeds it" : "It feeds this pathway"} through ${via}.`,
          },
          position: pos,
        });
        anchors.forEach((a, j) =>
          c.add({ group: "edges", data: { id: `${id}-${j}`, kind: "exit", source: a.id(), target: id, reaction: "" } }),
        );
      });
    });
  }, [exitNodes, ready, elements]);

  // Find on map.
  const [findQuery, setFindQuery] = useState("");
  const needle = findQuery.trim().toLowerCase();
  const [found, setFound] = useState<{ needle: string; ids: string[] }>({ needle: "", ids: [] });
  const matchIds = needle.length >= 2 && found.needle === needle ? found.ids : [];
  const [step, setStep] = useState<{ needle: string; i: number }>({ needle: "", i: 0 });
  const matchIndex = step.needle === needle && step.i < matchIds.length ? step.i : 0;
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.nodes().removeClass("match match-current");
    if (needle.length < 2) return;
    const hits = c
      .nodes("[kind!='exit']")
      .filter((n) => String(n.data("search") ?? "").includes(needle))
      .sort((a, b) => {
        const pa = (a as cytoscape.NodeSingular).position();
        const pb = (b as cytoscape.NodeSingular).position();
        return pa.y - pb.y || pa.x - pb.x;
      });
    hits.addClass("match");
    setFound({ needle, ids: hits.map((n) => n.id()) });
  }, [needle, ready, elements]);
  const currentMatch = matchIds[matchIndex] ?? null;
  useEffect(() => {
    const c = cy.current;
    if (!c || !currentMatch) return;
    const n = c.getElementById(currentMatch);
    if (n.empty()) return;
    c.nodes().removeClass("match-current");
    n.addClass("match-current");
    c.stop();
    c.animate({ center: { eles: n }, zoom: Math.max(c.zoom(), 0.9) }, { duration: 250 });
    const d = n.data();
    if (d.kind === "reaction") setSelected({ kind: "reaction", id: d.id.slice(2) });
    else {
      const [mol, comp] = d.id.slice(2).split("#")[0].split("@");
      setSelected({ kind: "molecule", id: mol, compartment: comp, name: d.label, copies: d.copies || 0 });
    }
  }, [currentMatch, found]);
  const hiddenMatches = useMemo(() => {
    if (needle.length < 2 || detail !== "main") return 0;
    return allReactions.filter((r) => !routeSet.has(r.id) && reactionSearchText(r).includes(needle)).length;
  }, [needle, detail, allReactions, routeSet]);

  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.batch(() => {
      c.elements().removeClass("faded");
      if (highlightGaps) {
        c.elements().addClass("faded");
        const gapReactions = c.nodes("[kind='reaction'][gap=1]");
        gapReactions.removeClass("faded");
        gapReactions.neighborhood().removeClass("faded");
        c.nodes("[deadEnd=1]").removeClass("faded");
      }
    });
  }, [highlightGaps, elements, ready]);

  // Ring the reactions whose enzymes are linked to a disease.
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    const ids = new Set(diseaseReactionIds);
    c.batch(() => {
      c.nodes("[kind='reaction']").forEach((n) => {
        n.toggleClass("disease", outlineDisease && ids.has(n.id().slice(2)));
      });
    });
  }, [outlineDisease, diseaseReactionIds, elements, ready]);

  // Color nodes with the user's overlay: values on a blue–red scale, or a single hit color.
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.batch(() => {
      c.nodes().forEach((n) => {
        n.removeData("ov");
        if (!overlay || !showOverlay || n.data("kind") === "exit") return;
        const id: string = n.id().slice(2);
        if (n.data("kind") === "reaction") {
          const color = overlayColor(overlay, "gene", (byId.get(id)?.genes ?? []).map((g) => g.id));
          if (color) n.data("ov", color);
        } else {
          const color = overlayColor(overlay, "molecule", [id.split("#")[0].split("@")[0]]);
          if (color) n.data("ov", color);
        }
      });
    });
  }, [overlay, showOverlay, ready, byId]);

  // Tissue view: color reactions by their enzymes' RNA level in the tissue; fade what it barely makes.
  const levels = tissueView.levels;
  const tissueA = tissueView.tissue;
  const tissueB = tissueView.vs;
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.batch(() => {
      c.elements().removeClass("tissue-off");
      c.nodes().removeData("tx tt");
      if (!levels || !tissueA) return;
      const a = levels[tissueA] ?? {};
      const b = tissueB ? (levels[tissueB] ?? {}) : null;
      const off = new Set<string>();
      c.nodes("[kind='reaction']").forEach((n) => {
        const rid = n.id().slice(2);
        const la = a[rid];
        const describe = (t: string, l?: { ntpm: number; gene: string }) =>
          l ? `${tissueLabel(t)}: ${formatNtpm(l.ntpm)} nTPM (${l.gene})` : `${tissueLabel(t)}: no data`;
        if (!b) {
          n.data("tt", describe(tissueA, la));
          if (!la) n.data("tx", TISSUE_NO_DATA);
          else if (la.ntpm < TISSUE_THRESHOLD) {
            n.data("tx", TISSUE_NO_DATA);
            off.add(rid);
          } else n.data("tx", tissueColor(la.ntpm));
          return;
        }
        const lb = b[rid];
        n.data("tt", `${describe(tissueA, la)}\n${describe(tissueB!, lb)}`);
        if (!la && !lb) n.data("tx", TISSUE_NO_DATA);
        else if ((la?.ntpm ?? 0) < TISSUE_THRESHOLD && (lb?.ntpm ?? 0) < TISSUE_THRESHOLD) {
          n.data("tx", TISSUE_NO_DATA);
          off.add(rid);
        } else n.data("tx", compareColor(la?.ntpm ?? 0, lb?.ntpm ?? 0));
      });
      if (!off.size) return;
      c.nodes("[kind='reaction']").filter((n) => off.has(n.id().slice(2))).addClass("tissue-off");
      c.edges().filter((e) => off.has(e.data("reaction"))).addClass("tissue-off");
      // A metabolite fades when every reaction around it does.
      c.nodes("[kind='molecule']").forEach((m) => {
        const rs = m.connectedEdges().map((e) => e.data("reaction") as string);
        if (rs.length && rs.every((r) => off.has(r))) m.addClass("tissue-off");
      });
    });
  }, [levels, tissueA, tissueB, ready, elements]);

  // Reaction values (flux) as line width and arrow direction.
  const showFlux = !!overlay && showOverlay && hasFlux(overlay);
  useEffect(() => {
    const c = cy.current;
    if (!c) return;
    c.batch(() => {
      c.edges().forEach((e) => {
        e.removeClass("flux flux-fwd flux-rev flux-zero flux-none");
        e.removeData("fw fluxTitle");
        if (!overlay || !showFlux || e.data("kind") === "exit") return;
        const rid: string = e.data("reaction");
        const v = overlayValue(overlay, "reaction", rid);
        const r = byId.get(rid);
        const name = r ? reactionTitle(r.name, r.id, r.participants) : rid;
        if (v === undefined || v === null) {
          e.addClass("flux-none");
          e.data("fluxTitle", `${name}: no flux value`);
        } else if (v === 0) {
          e.addClass("flux-zero");
          e.data("fluxTitle", `${name}: flux 0`);
        } else {
          const forward = v > 0 !== !!e.data("flipped");
          e.addClass(`flux ${forward ? "flux-fwd" : "flux-rev"}`);
          e.data("fw", fluxWidth(v, fluxScale(overlay)));
          e.data("fluxTitle", `${name}: flux ${v}${v < 0 ? " (runs backwards)" : ""}`);
        }
      });
    });
  }, [overlay, showFlux, ready, byId]);

  const overlayHits = useMemo(() => {
    if (!overlay) return 0;
    const ids = new Set<string>();
    for (const r of reactions) {
      if (overlay.reactions && r.id in overlay.reactions) ids.add(`r:${r.id}`);
      for (const g of r.genes) if (g.id in overlay.genes) ids.add(`g:${g.id}`);
      for (const p of r.participants) if (p.molecule_id in overlay.molecules) ids.add(`m:${p.molecule_id}`);
    }
    return ids.size;
  }, [overlay, reactions]);

  const sel = selected?.kind === "reaction" ? byId.get(selected.id) : null;
  const compartments = useMemo(
    () => [...new Set(reactions.flatMap((r) => r.participants.map((p) => p.compartment_id)))].sort(),
    [reactions],
  );

  if (tooBig) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-line bg-surface p-6">
        <p className="font-medium">This pathway has {reactions.length.toLocaleString("en-US")} reactions.</p>
        <p className="text-sm text-muted">
          A map this size is hard to read, so the reaction table below is usually the better view.
          {hasRoute && " Its main route is much smaller."}
        </p>
        {hasRoute && (
          <button onClick={() => setDetail("main")} className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-strong">
            Draw the main route ({routeCount} steps)
          </button>
        )}
        <button onClick={() => setForce(true)} className="rounded-lg border border-line bg-white px-3 py-2 text-sm hover:bg-white/60">
          Draw the map anyway
        </button>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-surface px-4 py-2.5 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={highlightGaps} onChange={(e) => setHighlightGaps(e.target.checked)} className="h-4 w-4 accent-[#b45309]" />
          Highlight gaps
        </label>
        <fieldset className="flex items-center gap-2">
          <legend className="sr-only">How much to draw</legend>
          <span aria-hidden="true" className="text-muted">Show:</span>
          <span className="inline-flex overflow-hidden rounded-lg border border-line bg-white">
            {(["main", "all", "cofactors"] as Detail[])
              .filter((d) => d !== "main" || hasRoute)
              .map((d) => (
                <label
                  key={d}
                  title={
                    d === "main"
                      ? "Only the backbone steps, without side reactions"
                      : d === "all"
                        ? "Every reaction in the pathway"
                        : "Every reaction, with ATP, NADH, water and other helper molecules drawn as their own boxes"
                  }
                  className={`cursor-pointer border-l border-line px-2.5 py-1 first:border-l-0 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${detail === d ? "bg-ink text-white" : "hover:bg-surface"}`}
                >
                  <input
                    type="radio"
                    name={`detail-${pathwayId}`}
                    value={d}
                    checked={detail === d}
                    onChange={() => {
                      setDetail(d);
                      setSelected(null);
                    }}
                    className="sr-only"
                  />
                  {DETAIL_LABEL[d]}
                </label>
              ))}
          </span>
        </fieldset>
        {diseaseReactionIds.length > 0 && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={outlineDisease}
              onChange={(e) => {
                setOutlineDisease(e.target.checked);
                // Disease-linked reactions are often side reactions; draw them all rather than outline nothing.
                if (e.target.checked && detail === "main" && diseaseReactionIds.some((id) => !routeSet.has(id))) setDetail("all");
              }}
              className="h-4 w-4 accent-[#be123c]"
            />
            Outline disease-linked reactions ({diseaseReactionIds.length})
          </label>
        )}
        {tissues.length > 0 && <TissuePicker view={tissueView} tissues={tissues} />}
        {overlay && (
          <span className="flex items-center gap-2 rounded-full bg-violet-50 px-2.5 py-0.5 text-violet-900 ring-1 ring-violet-200">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={showOverlay} onChange={(e) => setShowOverlay(e.target.checked)} className="h-3.5 w-3.5 accent-[#7c3aed]" />
              {overlay.name}: {overlayHits} {overlayHits === 1 ? "hit" : "hits"} here
            </label>
            {showOverlay && <SampleStepper overlay={overlay} />}
            <button onClick={() => saveOverlay(null)} className="text-xs text-violet-700 hover:underline" aria-label="Clear overlay">
              Clear
            </button>
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {canEditLayout && detail === "all" && (
            <span className="mr-2 flex items-center gap-2 text-xs">
              {layoutMsg && <span role="status" className="text-muted">{layoutMsg}</span>}
              {moved && (
                <button onClick={() => save()} disabled={saving} className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 font-medium text-amber-900 hover:bg-amber-100">
                  {saving ? "Saving…" : "Save layout"}
                </button>
              )}
              {layout && !moved && (
                <button onClick={() => save(true)} disabled={saving} className="rounded-md px-2 py-1 text-muted hover:bg-white">
                  Reset layout
                </button>
              )}
            </span>
          )}
          <button onClick={downloadPng} className="mr-1 rounded-md px-2 py-1 hover:bg-white" title="Download the whole map as a high-resolution image">
            Download PNG
          </button>
          <button onClick={() => cy.current?.fit(undefined, 30)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Fit map to view">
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
      {detail === "main" && hidden > 0 && (
        <p role="status" className="border-b border-line bg-accent-soft/40 px-4 py-2 text-sm text-ink">
          Showing the main route: {reactions.length} of {allReactions.length} reactions. {hidden} side{" "}
          {hidden === 1 ? "reaction isn't" : "reactions aren't"} drawn;{" "}
          <button type="button" onClick={() => setDetail("all")} className="link">
            draw all reactions
          </button>{" "}
          or see them in the{" "}
          <a className="link" href="#reactions">
            reaction list
          </a>
          .
        </p>
      )}
      <div className="flex flex-col lg:flex-row">
        <div className="relative min-w-0 flex-1">
          <MapGestures onZoom={(f, x, y) => zoomCytoscape(cy.current, f, x, y)}>
            <div ref={box} className="h-[620px] w-full bg-white" role="img" aria-label="Pathway map. The reaction table below lists the same information." />
          </MapGestures>
          <MapSearch
            query={findQuery}
            onQuery={setFindQuery}
            count={matchIds.length}
            index={matchIndex}
            onStep={(d) => setStep({ needle, i: matchIds.length ? (matchIndex + d + matchIds.length) % matchIds.length : 0 })}
            hidden={hiddenMatches}
            onShowHidden={() => setDetail("all")}
          />
          {!usePreset && !autoPositions && (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-muted">Drawing the map…</p>
          )}
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-white/90 px-3 py-2 text-xs text-muted shadow-sm ring-1 ring-line">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-accent" /> reaction (enzyme)
            </span>
            {!tissueView.levels && (
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border border-[#92400e] bg-[#d97706]" /> has a gap
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-dashed border-gap" /> no enzyme / dead end
            </span>
            {tissueView.tissue && <TissueLegend view={tissueView} />}
            {overlay && showOverlay && <OverlayLegend overlay={overlay} />}
            {compartments.map((c) => (
              <span key={c} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border-2" style={{ borderColor: COMPARTMENT_COLORS[c] }} />
                {COMPARTMENT_NAMES[c] ?? c}
              </span>
            ))}
          </div>
        </div>
        <aside className="border-t border-line p-5 lg:w-80 lg:border-l lg:border-t-0" aria-live="polite">
          {!selected && (
            <div className="text-sm text-muted">
              <p className="font-medium text-ink">Click anything on the map</p>
              <p className="mt-1">
                Dots are reactions, labelled with their enzyme genes and, below, the cofactors they use (such as
                NAD+ → NADH). Boxes are metabolites, outlined by where in the cell they are. Drag to move around; zoom with
                the + and − buttons, Ctrl (⌘) + scroll, or a pinch. Hover over a label to see a name in full. Use “Find on map” to jump to a gene or metabolite.
              </p>
              {exits.length > 0 && (
                <div className="mt-4" data-testid="map-exits">
                  <p className="font-medium text-ink">Neighbouring pathways</p>
                  <ul className="mt-1 space-y-1.5">
                    {exits.map((x) => (
                      <li key={x.id}>
                        <Link href={`/pathways/${x.id}`} className="link font-medium">
                          {x.direction === "feeds" ? "→ " : "← "}
                          {x.name}
                        </Link>
                        {x.via.length > 0 && <span className="block text-xs">shares {x.via.map((v) => v.name).join(", ")}</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs">Also drawn as boxes at the edge of the map; click one to go there.</p>
                </div>
              )}
              <p className="mt-3 text-xs text-faint">
                {usePreset
                  ? `Layout arranged by ${layoutBy ?? "a curator"}.`
                  : "Layout drawn automatically."}{" "}
                {canEditLayout
                  ? "Drag nodes to tidy it, then save it for everyone."
                  : "You can drag nodes around; curators can save a tidier layout for everyone."}
              </p>
            </div>
          )}
          {sel && (
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium uppercase tracking-wide text-faint">Reaction</div>
                <h3 className="mt-1 font-semibold leading-snug">{reactionTitle(sel.name, sel.id, sel.participants)}</h3>
              </div>
              <div className="text-sm">
                <Equation participants={sel.participants} reversible={sel.reversible} />
              </div>
              <div>
                <div className="mb-1 text-xs font-medium uppercase tracking-wide text-faint">Enzyme genes</div>
                {sel.genes.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {sel.genes.map((g) => (
                      <Link key={g.id} href={`/genes/${g.id}`} className="rounded bg-violet-50 px-1.5 py-0.5 text-sm font-medium text-violet-800 hover:underline">
                        {g.symbol}
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gap-strong">None known</p>
                )}
              </div>
              {tissueView.tissue && tissueView.levels && (
                <div className="text-sm" data-testid="tissue-level">
                  <div className="mb-1 text-xs font-medium uppercase tracking-wide text-faint">Made in the tissue</div>
                  {[tissueView.tissue, tissueView.vs]
                    .filter((t): t is string => !!t)
                    .map((t) => {
                      const l = tissueView.levels?.[t]?.[sel.id];
                      return (
                        <p key={t} className="text-muted">
                          <span className="font-medium text-ink">{tissueLabel(t)}:</span>{" "}
                          {l
                            ? `${formatNtpm(l.ntpm)} nTPM, set by ${l.gene}${l.ntpm < TISSUE_THRESHOLD ? " (barely made there)" : ""}`
                            : "no expression data for its enzymes"}
                        </p>
                      );
                    })}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {sel.gaps.length ? sel.gaps.map((g) => <GapBadge key={g} type={g} />) : <CheckBadge>No open gaps</CheckBadge>}
              </div>
              {sel.gaps.length > 0 && <p className="text-sm text-muted">{GAP_TYPES[sel.gaps[0]].help}</p>}
              <Link href={`/reactions/${sel.id}`} className="inline-flex rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-strong">
                {sel.gaps.length ? "Open reaction and contribute" : "Open reaction"}
              </Link>
              {(canEditRoute || routeSet.has(sel.id)) && (
                <div className="border-t border-line pt-3 text-sm">
                  <p className="text-muted">
                    {routeSet.has(sel.id) ? "On the main route of this pathway." : "Not on the main route (a side reaction)."}
                  </p>
                  {canEditRoute && (
                    <button
                      type="button"
                      disabled={routeSaving}
                      onClick={() => toggleRoute(sel.id, !routeSet.has(sel.id))}
                      className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      {routeSaving ? "Saving…" : routeSet.has(sel.id) ? "Take off the main route" : "Add to the main route"}
                    </button>
                  )}
                  {routeMsg && (
                    <p role="status" className="mt-1 text-xs text-muted">
                      {routeMsg}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          {selected?.kind === "molecule" && (
            <div className="space-y-3">
              <div className="text-xs font-medium uppercase tracking-wide text-faint">Metabolite</div>
              <h3 className="font-semibold">{selected.name}</h3>
              <p className="text-sm text-muted">In the {(COMPARTMENT_NAMES[selected.compartment] ?? selected.compartment).toLowerCase()}</p>
              {selected.copies > 0 && (
                <p className="text-sm text-muted">
                  Used by {selected.copies} reactions here, so it&apos;s drawn next to each of them (double outline) instead of
                  as one hub.
                </p>
              )}
              {deadEndKeys.has(`${selected.id}@${selected.compartment}`) && (
                <>
                  <GapBadge type="dead_end_metabolite" size="md" />
                  <p className="text-sm text-muted">{GAP_TYPES.dead_end_metabolite.description}</p>
                </>
              )}
              <Link href={`/molecules/${selected.id}`} className="inline-flex rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-surface">
                Open metabolite
              </Link>
              {exits.some((x) => x.via.some((v) => v.molecule_id === selected.id)) && (
                <div className="text-sm">
                  <div className="mb-1 text-xs font-medium uppercase tracking-wide text-faint">Also used by</div>
                  <ul className="space-y-1">
                    {exits
                      .filter((x) => x.via.some((v) => v.molecule_id === selected.id))
                      .map((x) => (
                        <li key={x.id}>
                          <Link href={`/pathways/${x.id}`} className="link">
                            {x.name}
                          </Link>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
