"use client";

import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import dagre from "cytoscape-dagre";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactionRow } from "@/lib/data";
import { COMPARTMENT_COLORS, COMPARTMENT_NAMES, GAP_TYPES, isCurrency, reactionTitle } from "@/lib/domain";
import { CheckBadge, Equation, GapBadge } from "./ui";

cytoscape.use(dagre);

const MAX_REACTIONS = 220;

interface Props {
  reactions: ReactionRow[];
  deadEnds: { molecule_id: string; compartment_id: string; name: string }[];
}

type Selection = { kind: "reaction"; id: string } | { kind: "molecule"; id: string; compartment: string; name: string } | null;

export function PathwayMap({ reactions, deadEnds }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const [showCofactors, setShowCofactors] = useState(false);
  const [highlightGaps, setHighlightGaps] = useState(false);
  const [force, setForce] = useState(false);
  const [selected, setSelected] = useState<Selection>(null);

  const tooBig = reactions.length > MAX_REACTIONS && !force;
  const deadEndKeys = useMemo(() => new Set(deadEnds.map((d) => `${d.molecule_id}@${d.compartment_id}`)), [deadEnds]);
  const byId = useMemo(() => new Map(reactions.map((r) => [r.id, r])), [reactions]);

  const elements = useMemo(() => {
    const els: ElementDefinition[] = [];
    const mols = new Map<string, ElementDefinition>();
    const keyOf = (p: { molecule_id: string; compartment_id: string }) => `${p.molecule_id}@${p.compartment_id}`;
    const shownParts = (r: ReactionRow) => {
      const shown = r.participants.filter((p) => showCofactors || !isCurrency(p.name));
      return shown.length ? shown : r.participants;
    };
    const flip = orientReactions(reactions, shownParts, keyOf);
    for (const r of reactions) {
      els.push({
        data: {
          id: `r:${r.id}`,
          kind: "reaction",
          label: r.genes.length ? r.genes.slice(0, 2).map((g) => g.symbol).join(", ") + (r.genes.length > 2 ? "…" : "") : "?",
          gap: r.gaps.length > 0 ? 1 : 0,
          orphan: r.gaps.includes("orphan_reaction") ? 1 : 0,
        },
      });
      for (const p of shownParts(r)) {
        const key = keyOf(p);
        if (!mols.has(key)) {
          mols.set(key, {
            data: {
              id: `m:${key}`,
              kind: "molecule",
              label: p.name,
              color: COMPARTMENT_COLORS[p.compartment_id] ?? "#64748b",
              deadEnd: deadEndKeys.has(key) ? 1 : 0,
              minor: isCurrency(p.name) ? 1 : 0,
            },
          });
        }
        // Draw reversible reactions in the direction the pathway flows, so the layout reads top to bottom.
        const forward = flip.has(r.id) ? p.stoichiometry > 0 : p.stoichiometry < 0;
        els.push({
          data: {
            id: `e:${r.id}:${key}`,
            source: forward ? `m:${key}` : `r:${r.id}`,
            target: forward ? `r:${r.id}` : `m:${key}`,
            reversible: r.reversible ? 1 : 0,
            gap: r.gaps.length > 0 ? 1 : 0,
          },
        });
      }
    }
    return [...mols.values(), ...els];
  }, [reactions, showCofactors, deadEndKeys]);

  useEffect(() => {
    if (tooBig || !box.current) return;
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
            width: "label",
            height: 22,
            padding: "6px",
          },
        },
        { selector: "node[minor=1]", style: { color: "#64748b", "border-style": "dotted", "font-size": 10 } },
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
            "font-style": "italic",
            color: "#115e59",
            "text-valign": "center",
            "text-halign": "right",
            "text-margin-x": 4,
          },
        },
        {
          selector: "node[kind='reaction'][gap=1]",
          style: { "background-color": "#f59e0b" },
        },
        {
          selector: "node[kind='reaction'][orphan=1]",
          style: { "background-color": "#fff", "border-width": 2, "border-color": "#b45309", "border-style": "dashed", color: "#92400e", width: 12, height: 12 },
        },
        {
          selector: "edge",
          style: {
            width: 1.4,
            "line-color": "#94a3b8",
            "target-arrow-color": "#94a3b8",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.8,
            "curve-style": "bezier",
          },
        },
        { selector: "edge[reversible=1]", style: { "source-arrow-shape": "triangle", "source-arrow-color": "#94a3b8" } },
        { selector: ":selected", style: { "overlay-color": "#0f766e", "overlay-opacity": 0.15, "overlay-padding": 6 } },
        { selector: ".faded", style: { opacity: 0.2 } },
      ],
      layout: {
        name: "dagre",
        rankDir: "TB",
        nodeSep: 18,
        rankSep: 34,
        edgeSep: 6,
        animate: false,
      } as cytoscape.LayoutOptions,
    });
    // Fitting a whole pathway usually makes labels unreadable. Frame the biggest connected part
    // at a readable zoom instead; the Fit button shows everything.
    const main = instance
      .elements()
      .components()
      .sort((a, b) => b.length - a.length)[0];
    if (main) {
      instance.fit(main, 40);
      const z = Math.min(1.1, Math.max(0.75, instance.zoom()));
      instance.zoom(z);
      instance.center(main);
    }
    instance.on("tap", "node", (e) => {
      const d = e.target.data();
      if (d.kind === "reaction") setSelected({ kind: "reaction", id: d.id.slice(2) });
      else {
        const [mol, comp] = d.id.slice(2).split("@");
        setSelected({ kind: "molecule", id: mol, compartment: comp, name: d.label });
      }
    });
    instance.on("tap", (e) => {
      if (e.target === instance) setSelected(null);
    });
    cy.current = instance;
    return () => {
      instance.destroy();
      cy.current = null;
    };
  }, [elements, tooBig]);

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
  }, [highlightGaps, elements]);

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
        </p>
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
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showCofactors} onChange={(e) => setShowCofactors(e.target.checked)} className="h-4 w-4 accent-[#0f766e]" />
          Show cofactors (ATP, NADH, water…)
        </label>
        <div className="ml-auto flex items-center gap-1">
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
      <div className="flex flex-col lg:flex-row">
        <div className="relative min-w-0 flex-1">
          <div ref={box} className="h-[620px] w-full bg-white" role="img" aria-label="Pathway map. The reaction table below lists the same information." />
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-white/90 px-3 py-2 text-xs text-muted shadow-sm ring-1 ring-line">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-accent" /> reaction (enzyme)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> has a gap
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-dashed border-gap" /> no enzyme / dead end
            </span>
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
                Dots are reactions, labelled with their enzyme genes. Boxes are metabolites, outlined by where in the
                cell they are. Scroll to zoom, drag to pan.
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
              <div className="flex flex-wrap gap-1.5">
                {sel.gaps.length ? sel.gaps.map((g) => <GapBadge key={g} type={g} />) : <CheckBadge>No open gaps</CheckBadge>}
              </div>
              {sel.gaps.length > 0 && <p className="text-sm text-muted">{GAP_TYPES[sel.gaps[0]].help}</p>}
              <Link href={`/reactions/${sel.id}`} className="inline-flex rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-strong">
                {sel.gaps.length ? "Open reaction and contribute" : "Open reaction"}
              </Link>
            </div>
          )}
          {selected?.kind === "molecule" && (
            <div className="space-y-3">
              <div className="text-xs font-medium uppercase tracking-wide text-faint">Metabolite</div>
              <h3 className="font-semibold">{selected.name}</h3>
              <p className="text-sm text-muted">In the {(COMPARTMENT_NAMES[selected.compartment] ?? selected.compartment).toLowerCase()}</p>
              {deadEndKeys.has(`${selected.id}@${selected.compartment}`) && (
                <>
                  <GapBadge type="dead_end_metabolite" size="md" />
                  <p className="text-sm text-muted">{GAP_TYPES.dead_end_metabolite.description}</p>
                </>
              )}
              <Link href={`/molecules/${selected.id}`} className="inline-flex rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-surface">
                Open metabolite
              </Link>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/**
 * Decide which reversible reactions to draw backwards. Starting from metabolites that nothing in the
 * pathway produces, walk the network breadth-first; a reversible reaction whose products sit closer
 * to the start than its substrates is flipped.
 */
function orientReactions(
  reactions: ReactionRow[],
  partsOf: (r: ReactionRow) => ReactionRow["participants"],
  keyOf: (p: { molecule_id: string; compartment_id: string }) => string,
): Set<string> {
  const produced = new Map<string, number>();
  const neighbors = new Map<string, Set<string>>();
  for (const r of reactions) {
    const parts = partsOf(r);
    for (const p of parts) {
      const k = keyOf(p);
      if (p.stoichiometry > 0 || r.reversible) produced.set(k, (produced.get(k) ?? 0) + 1);
      const set = neighbors.get(k) ?? new Set<string>();
      for (const q of parts) if (q !== p) set.add(keyOf(q));
      neighbors.set(k, set);
    }
  }
  const all = [...neighbors.keys()];
  let roots = all.filter((k) => !produced.has(k));
  if (!roots.length) roots = all.sort((a, b) => (neighbors.get(b)?.size ?? 0) - (neighbors.get(a)?.size ?? 0)).slice(0, 1);
  const dist = new Map<string, number>(roots.map((k) => [k, 0]));
  const queue = [...roots];
  while (queue.length) {
    const k = queue.shift()!;
    for (const n of neighbors.get(k) ?? []) {
      if (!dist.has(n)) {
        dist.set(n, dist.get(k)! + 1);
        queue.push(n);
      }
    }
  }
  const avg = (ks: string[]) => (ks.length ? ks.reduce((a, k) => a + (dist.get(k) ?? 99), 0) / ks.length : 99);
  const flip = new Set<string>();
  for (const r of reactions) {
    if (!r.reversible) continue;
    const parts = partsOf(r);
    const subs = avg(parts.filter((p) => p.stoichiometry < 0).map(keyOf));
    const prods = avg(parts.filter((p) => p.stoichiometry > 0).map(keyOf));
    if (prods < subs) flip.add(r.id);
  }
  return flip;
}
