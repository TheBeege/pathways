"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Flow, FlowDetail, FlowNode } from "@/lib/flow";
import { FLOW_LAYOUTS, flowLabel, type FlowLayout } from "@/lib/flow-label";
import { completenessColor } from "./overview-map";
import { MapGestures } from "./map-gestures";

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PAD = 24;

const GROUP_SHADES = ["#dcfce7", "#dbeafe", "#fef3c7", "#fce7f3", "#ede9fe", "#ccfbf1", "#fee2e2", "#e0e7ff", "#ffedd5", "#e2e8f0", "#cffafe", "#fae8ff"];

function flowHref(detail: FlowDetail, layout: FlowLayout) {
  const q = new URLSearchParams();
  if (detail === "more") q.set("links", "more");
  if (layout !== "flat") q.set("layout", layout);
  const s = q.toString();
  return s ? `/map/flow?${s}` : "/map/flow";
}

/**
 * Changing the layout or link detail loads a new map, which remounts this component. Remember which
 * control was used so keyboard focus goes back to it instead of falling to the top of the page.
 */
let refocus: string | null = null;

export function FlowMap({ flow, detail, layout }: { flow: Flow; detail: FlowDetail; layout: FlowLayout }) {
  const router = useRouter();
  const svg = useRef<SVGSVGElement>(null);
  const full: View = useMemo(
    () => ({ x: -PAD, y: -PAD, w: flow.width + PAD * 2, h: flow.height + PAD * 2 }),
    [flow.width, flow.height],
  );
  const [view, setView] = useState<View>(full);
  const [focus, setFocus] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [active, setActive] = useState(0);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!refocus) return;
    controls.current?.querySelector<HTMLElement>(`[data-refocus="${refocus}"]`)?.focus();
    refocus = null;
  }, []);
  const listId = useId();
  const byId = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes]);

  const neighbours = useMemo(() => {
    if (!focus) return null;
    const ins = flow.edges.filter((e) => e.target === focus);
    const outs = flow.edges.filter((e) => e.source === focus);
    return { ins, outs, ids: new Set([focus, ...ins.map((e) => e.source), ...outs.map((e) => e.target)]) };
  }, [focus, flow.edges]);

  const term = find.trim().toLowerCase();
  const matches = useMemo(
    () => (term.length >= 2 ? flow.nodes.filter((n) => n.name.toLowerCase().includes(term)) : []),
    [term, flow.nodes],
  );

  const shownMatches = matches.slice(0, 12);

  // Zoom around a point given in SVG coordinates.
  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      setView((v) => {
        const w = Math.min(full.w * 1.5, Math.max(200, v.w / factor));
        const h = (w / v.w) * v.h;
        const px = cx ?? v.x + v.w / 2;
        const py = cy ?? v.y + v.h / 2;
        return { x: px - ((px - v.x) * w) / v.w, y: py - ((py - v.y) * h) / v.h, w, h };
      });
    },
    [full.w],
  );

  const toSvg = useCallback(
    (clientX: number, clientY: number) => {
      const el = svg.current!;
      const r = el.getBoundingClientRect();
      // preserveAspectRatio="xMidYMid meet": work out the scale actually used.
      const s = Math.min(r.width / view.w, r.height / view.h);
      const ox = (r.width - view.w * s) / 2;
      const oy = (r.height - view.h * s) / 2;
      return { x: view.x + (clientX - r.left - ox) / s, y: view.y + (clientY - r.top - oy) / s, s };
    },
    [view],
  );

  // Fitting the whole map makes its labels too small to read (about 7px on a laptop). Start
  // zoomed in on central carbon metabolism at a readable size instead; Fit shows everything.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const fitScale = Math.min(r.width / full.w, r.height / full.h);
    const scale = r.width < 700 ? 0.85 : 1;
    if (fitScale >= scale * 0.9) return;
    const w = r.width / scale;
    const h = r.height / scale;
    const c = flow.nodes.find((n) => n.id === "glycolysis-gluconeogenesis") ?? flow.nodes[0];
    if (c) setView({ x: c.x + c.w / 2 - w / 2, y: c.y + c.h / 2 - h / 2, w, h });
  }, [flow.nodes, full.w, full.h]);

  // Drag to pan, pinch to zoom.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const pinch = useRef<number | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    pinch.current = null;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const ps = pointers.current;
    if (ps.size === 2) {
      const [a, b] = [...ps.entries()];
      const other = a[0] === e.pointerId ? b[1] : a[1];
      const d = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (pinch.current) {
        const mid = toSvg((e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
        zoomAt(d / pinch.current, mid.x, mid.y);
      }
      pinch.current = d;
      moved.current = true;
    } else {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved.current = true;
      const { s } = toSvg(e.clientX, e.clientY);
      setView((v) => ({ ...v, x: v.x - dx / s, y: v.y - dy / s }));
    }
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = null;
  };

  const centerOn = (n: FlowNode) => {
    const w = Math.min(full.w, 900);
    const h = (w / view.w) * view.h;
    setView({ x: n.x + n.w / 2 - w / 2, y: n.y + n.h / 2 - h / 2, w, h });
    setFocus(n.id);
  };

  const focused = focus ? byId.get(focus) : null;
  const dim = (id: string) => (neighbours ? !neighbours.ids.has(id) : false);

  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div ref={controls} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2.5 text-sm">
        <div className="relative flex items-center gap-2">
          <label htmlFor={`${listId}-find`} className="sr-only">
            Find a pathway
          </label>
          <input
            id={`${listId}-find`}
            role="combobox"
            aria-expanded={shownMatches.length > 0}
            aria-controls={`${listId}-list`}
            aria-autocomplete="list"
            aria-activedescendant={shownMatches.length ? `${listId}-opt-${Math.min(active, shownMatches.length - 1)}` : undefined}
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && shownMatches.length) {
                e.preventDefault();
                setActive((a) => (a + 1) % shownMatches.length);
              } else if (e.key === "ArrowUp" && shownMatches.length) {
                e.preventDefault();
                setActive((a) => (a - 1 + shownMatches.length) % shownMatches.length);
              } else if (e.key === "Enter" && shownMatches.length) {
                e.preventDefault();
                centerOn(shownMatches[Math.min(active, shownMatches.length - 1)]);
                setFind("");
              } else if (e.key === "Escape") {
                setFind("");
              }
            }}
            placeholder="Find a pathway…"
            className="w-52 rounded-md border border-line bg-white px-2.5 py-1.5"
          />
          {shownMatches.length > 0 && (
            <ul
              id={`${listId}-list`}
              role="listbox"
              aria-label="Matching pathways"
              className="absolute left-0 top-full z-30 mt-1 max-h-64 w-72 overflow-auto rounded-md bg-white py-1 shadow ring-1 ring-line"
            >
              {shownMatches.map((n, i) => (
                <li
                  key={n.id}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`cursor-pointer px-3 py-1.5 ${i === active ? "bg-accent-soft" : "hover:bg-surface"}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    centerOn(n);
                    setFind("");
                  }}
                >
                  {n.name}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex items-center gap-1 rounded-md bg-white p-0.5 ring-1 ring-line" role="group" aria-label="How many links">
          {(
            [
              ["backbone", "Main links"],
              ["more", "More links"],
            ] as const
          ).map(([id, label]) => (
            <Link
              key={id}
              href={flowHref(id, layout)}
              replace
              scroll={false}
              data-refocus={id}
              onClick={() => (refocus = id)}
              aria-current={detail === id ? "true" : undefined}
              className={`rounded px-2.5 py-1 ${detail === id ? "bg-accent text-white" : "hover:bg-surface"}`}
            >
              {label}
            </Link>
          ))}
        </div>
        <label className="flex items-center gap-2">
          <span className="font-medium">Layout</span>
          <select
            value={layout}
            data-refocus="layout"
            onChange={(e) => {
              refocus = "layout";
              router.replace(flowHref(detail, e.target.value as FlowLayout), { scroll: false });
            }}
            className="rounded-md border border-line bg-white px-2 py-1.5"
          >
            {FLOW_LAYOUTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted">
          {flow.nodes.length} pathways · {flow.edges.length} links · {flow.crossings} crossings
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setView(full)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Fit map to view">
            Fit
          </button>
          <button onClick={() => zoomAt(1.3)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Zoom in">
            +
          </button>
          <button onClick={() => zoomAt(1 / 1.3)} className="rounded-md px-2 py-1 hover:bg-white" aria-label="Zoom out">
            −
          </button>
        </div>
      </div>
      <div className="relative">
        <MapGestures
          onZoom={(f, x, y) => {
            const p = toSvg(x, y);
            zoomAt(f, p.x, p.y);
          }}
        >
        <svg
          ref={svg}
          data-testid="flow-map"
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          preserveAspectRatio="xMidYMid meet"
          className="h-[min(80vh,860px)] min-h-[480px] w-full cursor-grab touch-none select-none bg-white active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={(e) => {
            if (!moved.current && e.target === e.currentTarget) setFocus(null);
          }}
          role="img"
          aria-label="Flow map: arrows show which pathways feed which. Use Find a pathway to pick one; each pathway's page also lists what feeds it and what it feeds."
        >
          <defs>
            <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
            </marker>
            <marker id="flow-bundle" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="16" markerHeight="16" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
            </marker>
            <marker id="flow-arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#0f766e" />
            </marker>
          </defs>
          <g aria-hidden="true" opacity={focus ? 0.5 : 1}>
            {flow.groups.map((g, i) => (
              <g key={g.id}>
                <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={12} fill={GROUP_SHADES[i % GROUP_SHADES.length]} fillOpacity={0.55} />
                <text x={g.x + 12} y={g.y + 19} fontSize={13} fontWeight={600} fill="#334155" fontFamily="Inter, system-ui, sans-serif">
                  {g.name}
                </text>
              </g>
            ))}
          </g>
          <g>
            {flow.bundles.map((b) => {
              const d = b.points.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
              const mid = b.points[Math.floor(b.points.length / 2)] ?? { x: 0, y: 0 };
              return (
                <g key={b.id} opacity={focus ? 0.25 : 1}>
                  <path
                    d={d}
                    fill="none"
                    stroke="#64748b"
                    strokeWidth={Math.min(9, 2 + Math.sqrt(b.count) * 1.5)}
                    strokeOpacity={0.6}
                    strokeLinejoin="round"
                    markerEnd="url(#flow-bundle)"
                  >
                    <title>{`${b.count} link${b.count === 1 ? "" : "s"} between these boxes`}</title>
                  </path>
                  <text x={mid.x + 6} y={mid.y - 4} fontSize={11} fill="#475569" fontFamily="Inter, system-ui, sans-serif">
                    {b.count}
                  </text>
                </g>
              );
            })}
            {focus &&
              flow.edges
                .filter((e) => e.between && (e.source === focus || e.target === focus))
                .map((e) => {
                  const a = byId.get(e.source);
                  const b = byId.get(e.target);
                  if (!a || !b) return null;
                  return (
                    <line
                      key={e.id}
                      x1={a.x + a.w / 2}
                      y1={a.y + a.h}
                      x2={b.x + b.w / 2}
                      y2={b.y}
                      stroke="#0f766e"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      markerEnd="url(#flow-arrow-hi)"
                    />
                  );
                })}
            {flow.edges.filter((e) => !e.between).map((e) => {
              const hi = focus && (e.source === focus || e.target === focus);
              const d = e.points.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
              return (
                <path
                  key={e.id}
                  d={d}
                  fill="none"
                  stroke={hi ? "#0f766e" : "#64748b"}
                  strokeOpacity={focus && !hi ? 0.15 : 0.9}
                  strokeWidth={Math.min(4, 1 + Math.log2(1 + e.weight) * 0.5)}
                  strokeLinejoin="round"
                  markerEnd={`url(#${hi ? "flow-arrow-hi" : "flow-arrow"})`}
                >
                  <title>
                    {byId.get(e.source)?.name} → {byId.get(e.target)?.name}: {e.examples.join(", ")}
                  </title>
                </path>
              );
            })}
          </g>
          <g>
            {flow.nodes.map((n) => {
              const done = n.reactions ? 1 - n.gapReactions / n.reactions : 1;
              const lines = flowLabel(n.name);
              const match = matches.some((m) => m.id === n.id);
              return (
                <g
                  key={n.id}
                  data-id={n.id}
                  transform={`translate(${n.x},${n.y})`}
                  opacity={dim(n.id) ? 0.25 : 1}
                  className="cursor-pointer"
                  onPointerEnter={(ev) => {
                    if (ev.pointerType === "mouse") setFocus(n.id);
                  }}
                  onClick={() => {
                    if (moved.current) return;
                    if (focus === n.id) router.push(`/pathways/${n.id}`);
                    else setFocus(n.id);
                  }}
                >
                  <rect
                    width={n.w}
                    height={n.h}
                    rx={7}
                    fill="#ffffff"
                    stroke={match || focus === n.id ? "#0f172a" : completenessColor(done)}
                    strokeWidth={match || focus === n.id ? 3 : 2}
                  />
                  <rect x={0} y={n.h - 4} width={n.w * done} height={4} rx={2} fill={completenessColor(done)} />
                  <text x={n.w / 2} y={14} textAnchor="middle" fontSize={11} fill="#0f172a" fontFamily="Inter, system-ui, sans-serif">
                    {lines.map((l, i) => (
                      <tspan key={i} x={n.w / 2} dy={i ? 14 : 0}>
                        {l}
                      </tspan>
                    ))}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
        </MapGestures>
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-white/90 px-3 py-2 text-xs text-muted shadow-sm ring-1 ring-line">
          <span className="h-2.5 w-16 rounded-sm" style={{ background: `linear-gradient(90deg, ${completenessColor(0)}, ${completenessColor(1)})` }} />
          many gaps → complete · arrows point from maker to user · Fit shows the whole map
        </div>
        <p className="sr-only" aria-live="polite">
          {focused && neighbours
            ? `${focused.name} selected. Fed by ${neighbours.ins.length} and feeds ${neighbours.outs.length} pathways; the list follows the map.`
            : ""}
        </p>
        {focused && neighbours && (
          <div role="region" aria-label={`Links for ${focused.name}`} className="absolute right-3 top-3 max-h-[70%] w-72 overflow-auto rounded-lg bg-white/95 p-3 text-sm shadow ring-1 ring-line">
            <p className="font-semibold leading-snug">{focused.name}</p>
            <p className="mt-1 text-muted">
              {focused.reactions} reactions ·{" "}
              {Math.round(((focused.reactions - focused.gapReactions) / Math.max(1, focused.reactions)) * 100)}% complete ·{" "}
              {focused.group}
            </p>
            {neighbours.ins.length > 0 && <FlowList title="Fed by" edges={neighbours.ins} pick="source" byId={byId} />}
            {neighbours.outs.length > 0 && <FlowList title="Feeds" edges={neighbours.outs} pick="target" byId={byId} />}
            <Link href={`/pathways/${focused.id}`} className="link mt-3 inline-block">
              Open pathway
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function FlowList({
  title,
  edges,
  pick,
  byId,
}: {
  title: string;
  edges: Flow["edges"];
  pick: "source" | "target";
  byId: Map<string, FlowNode>;
}) {
  return (
    <div className="mt-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-faint">{title}</p>
      <ul className="mt-1 space-y-1">
        {edges.map((e) => (
          <li key={e.id}>
            <Link href={`/pathways/${e[pick]}`} className="font-medium hover:text-accent hover:underline">
              {byId.get(e[pick])?.name}
            </Link>
            <span className="block text-xs text-muted">via {e.examples.slice(0, 3).join(", ")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
