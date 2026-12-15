"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

const COARSE = "(pointer: coarse)";
function subscribeCoarse(cb: () => void) {
  const mq = window.matchMedia(COARSE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/**
 * Keeps a map from swallowing page scrolling.
 *
 * - Mouse wheel: scrolls the page as usual. Ctrl/⌘ + wheel (and trackpad pinch, which browsers
 *   report as Ctrl + wheel) zooms the map. A plain wheel over the map shows a short hint.
 * - Touch screens: the map starts inactive, so swipes scroll the page. "Tap to explore" turns
 *   dragging and pinching on; "Done" turns them off again.
 *
 * Wheel events are caught in the capture phase, so the map library underneath never sees them.
 */
export function MapGestures({
  onZoom,
  children,
  className = "",
}: {
  /** Zoom by `factor` (above 1 zooms in) around a point given in client coordinates. */
  onZoom: (factor: number, clientX: number, clientY: number) => void;
  children: ReactNode;
  className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<string | null>(null);
  const coarse = useSyncExternalStore(
    subscribeCoarse,
    () => window.matchMedia(COARSE).matches,
    () => false,
  );
  const [active, setActive] = useState(false);
  const zoom = useRef(onZoom);
  useEffect(() => {
    zoom.current = onZoom;
  }, [onZoom]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      // Let wheel events on the toolbar or side panel behave normally.
      if (!(e.target as Element).closest("[data-map-surface]")) return;
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = Math.min(1.5, Math.max(1 / 1.5, Math.exp(-e.deltaY * 0.0025)));
        zoom.current(factor, e.clientX, e.clientY);
        setHint(null);
        return;
      }
      setHint(/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl");
      clearTimeout(timer);
      timer = setTimeout(() => setHint(null), 1400);
    };
    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel, { capture: true });
      clearTimeout(timer);
    };
  }, []);

  return (
    <div ref={wrap} className={`relative ${className}`}>
      <div data-map-surface>{children}</div>
      {hint && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 z-20 mx-auto w-fit -translate-y-1/2 rounded-lg bg-ink/85 px-4 py-2 text-sm text-white"
        >
          Hold {hint} and scroll to zoom the map
        </div>
      )}
      {coarse && !active && (
        <div className="absolute inset-0 z-10 flex items-end justify-center bg-white/10 pb-6">
          <button
            type="button"
            onClick={() => setActive(true)}
            className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white shadow-lg"
          >
            Tap to explore the map
          </button>
        </div>
      )}
      {coarse && active && (
        <button
          type="button"
          onClick={() => setActive(false)}
          className="absolute right-3 top-3 z-10 rounded-full bg-ink px-4 py-2 text-sm font-medium text-white shadow-lg"
        >
          Done
        </button>
      )}
    </div>
  );
}

/** Zoom a Cytoscape map around a point given in client coordinates. */
export function zoomCytoscape(
  cy: { zoom: { (): number; (o: { level: number; renderedPosition: { x: number; y: number } }): unknown }; container: () => HTMLElement | null; minZoom: () => number; maxZoom: () => number } | null,
  factor: number,
  clientX: number,
  clientY: number,
) {
  const el = cy?.container();
  if (!cy || !el) return;
  const r = el.getBoundingClientRect();
  const level = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor));
  cy.zoom({ level, renderedPosition: { x: clientX - r.left, y: clientY - r.top } });
}
