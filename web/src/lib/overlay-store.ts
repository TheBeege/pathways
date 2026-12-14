"use client";
/** The current data overlay lives in the browser (localStorage), so nothing users paste is stored on the server. */
import { useSyncExternalStore } from "react";

export interface StoredOverlay {
  name: string;
  createdAt: number;
  hasValues: boolean;
  genes: Record<string, number | null>;
  molecules: Record<string, number | null>;
  /** The enrichment settings used, so other views rank pathways the same way. */
  background?: { genes: string[]; molecules: string[] } | null;
  excludeHubs?: boolean;
}

const KEY = "pathways-overlay";
const EVENT = "pathways-overlay-change";
let cacheRaw: string | null = null;
let cacheValue: StoredOverlay | null = null;

function read(): StoredOverlay | null {
  const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    try {
      cacheValue = raw ? (JSON.parse(raw) as StoredOverlay) : null;
    } catch {
      cacheValue = null;
    }
  }
  return cacheValue;
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
}

export function useOverlay(): StoredOverlay | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export function saveOverlay(o: StoredOverlay | null) {
  if (o) window.localStorage.setItem(KEY, JSON.stringify(o));
  else window.localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}

/** Diverging color for a value scaled to [-1, 1]: blue (down), white, red (up). */
export function divergingColor(t: number): string {
  const x = Math.max(-1, Math.min(1, t));
  const mix = (a: number[], b: number[], f: number) => a.map((v, i) => Math.round(v + (b[i] - v) * f));
  const white = [248, 250, 252];
  const rgb = x >= 0 ? mix(white, [220, 38, 38], x) : mix(white, [37, 99, 235], -x);
  return `rgb(${rgb.join(",")})`;
}

/** The largest absolute value in the overlay, for scaling colors. */
export function overlayScale(o: StoredOverlay): number {
  let m = 0;
  for (const v of [...Object.values(o.genes), ...Object.values(o.molecules)]) if (v !== null) m = Math.max(m, Math.abs(v));
  return m || 1;
}

export const HIT_COLOR = "#7c3aed";
