"use client";
/** The current data overlay lives in the browser (localStorage), so nothing users paste is stored on the server. */
import { useSyncExternalStore } from "react";

export interface StoredOverlay {
  name: string;
  createdAt: number;
  hasValues: boolean;
  genes: Record<string, number | null>;
  molecules: Record<string, number | null>;
  /** Reaction values (fluxes) by Human-GEM reaction ID, drawn as arrow thickness. Absent in older overlays. */
  reactions?: Record<string, number | null>;
  /** The enrichment settings used, so other views rank pathways the same way. */
  background?: { genes: string[]; molecules: string[] } | null;
  excludeHubs?: boolean;
  /** Several value columns (samples, time points): their names and every item's values. */
  samples?: string[];
  series?: {
    genes: Record<string, (number | null)[]>;
    molecules: Record<string, (number | null)[]>;
    reactions?: Record<string, (number | null)[]>;
  };
  /** The sample shown on maps, an index into samples. */
  sample?: number;
  /** Two lists compared: which list each item is in (1 = first only, 2 = second only, 3 = both). */
  compare?: { names: [string, string]; genes: Record<string, Membership>; molecules: Record<string, Membership> };
}

export type Membership = 1 | 2 | 3;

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

/** Gene and metabolite values (colors). Reaction values are fluxes, scaled on their own (line width). */
function allValues(o: StoredOverlay, sample?: number): (number | null)[] {
  if (o.series) {
    const rows = [...Object.values(o.series.genes), ...Object.values(o.series.molecules)];
    return sample === undefined ? rows.flat() : rows.map((r) => r[sample] ?? null);
  }
  return [...Object.values(o.genes), ...Object.values(o.molecules)];
}

function fluxValues(o: StoredOverlay, sample?: number): (number | null)[] {
  if (o.series?.reactions) {
    const rows = Object.values(o.series.reactions);
    return sample === undefined ? rows.flat() : rows.map((r) => r[sample] ?? null);
  }
  return Object.values(o.reactions ?? {});
}

/** True when genes or metabolites have values (a blue–red scale), not only reactions. */
export function hasColorValues(o: StoredOverlay): boolean {
  return !!o.hasValues && allValues(o).some((v) => v !== null);
}

/** True when the overlay has gene or metabolite entries (something to color). */
export function hasNodeHits(o: StoredOverlay): boolean {
  return Object.keys(o.genes).length + Object.keys(o.molecules).length > 0;
}

/** True when the overlay has reaction values to draw as arrow thickness. */
export function hasFlux(o: StoredOverlay): boolean {
  return !!o.hasValues && fluxValues(o).some((v) => v !== null);
}

/** The largest absolute flux in the overlay, over all samples, so a width means the same in each. */
export function fluxScale(o: StoredOverlay): number {
  let m = 0;
  for (const v of fluxValues(o)) if (v !== null) m = Math.max(m, Math.abs(v));
  return m || 1;
}

/** Lowest and highest flux in the sample shown, or null when it has none. */
export function fluxRange(o: StoredOverlay): { min: number; max: number } | null {
  const vals = fluxValues(o, o.series ? currentSample(o) : undefined).filter((v): v is number => v !== null);
  return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null;
}

export const FLUX_MIN_WIDTH = 1.5;
export const FLUX_MAX_WIDTH = 14;
/** Edges of reactions that carry flux, those at zero, and those with no value. */
export const FLUX_COLOR = "#0f766e";
export const FLUX_ZERO_COLOR = "#94a3b8";
export const FLUX_NONE_COLOR = "#cbd5e1";

/** Line width for a flux: linear in |value|, from thin (near zero) to thick (the largest in your data). */
export function fluxWidth(value: number, scale: number): number {
  return FLUX_MIN_WIDTH + (FLUX_MAX_WIDTH - FLUX_MIN_WIDTH) * Math.min(1, Math.abs(value) / (scale || 1));
}

/** The largest absolute value in the overlay (over all samples, so colors mean the same in each), for scaling colors. */
export function overlayScale(o: StoredOverlay): number {
  let m = 0;
  for (const v of allValues(o)) if (v !== null) m = Math.max(m, Math.abs(v));
  return m || 1;
}

/** Lowest and highest value in the sample shown, or null when it has none. */
export function overlayRange(o: StoredOverlay): { min: number; max: number } | null {
  const vals = allValues(o, o.series ? currentSample(o) : undefined).filter((v): v is number => v !== null);
  return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null;
}

export function currentSample(o: StoredOverlay): number {
  const n = o.samples?.length ?? 1;
  return Math.min(Math.max(0, o.sample ?? 0), n - 1);
}

/** Show another sample on maps. */
export function setOverlaySample(o: StoredOverlay, sample: number) {
  saveOverlay({ ...o, sample });
}

/** An item's value in the sample shown: undefined if it's not in the list, null if it has no value there. */
export function overlayValue(o: StoredOverlay, kind: "gene" | "molecule" | "reaction", id: string): number | null | undefined {
  const plain = (kind === "gene" ? o.genes : kind === "molecule" ? o.molecules : o.reactions) ?? {};
  if (!(id in plain)) return undefined;
  if (o.series) {
    const row = (kind === "gene" ? o.series.genes : kind === "molecule" ? o.series.molecules : o.series.reactions)?.[id];
    return row?.[currentSample(o)] ?? null;
  }
  return plain[id];
}

export const HIT_COLOR = "#7c3aed";
/** In the list, but no value in the sample shown. */
export const NO_VALUE_COLOR = "#9ca3af";
/** Compare mode (Okabe–Ito colors, readable with color-blindness). */
export const COMPARE_COLORS: Record<Membership, string> = { 1: "#0072b2", 2: "#e69f00", 3: "#009e73" };

/**
 * Map color for a gene or metabolite, or for a reaction from its genes; null = not in the overlay.
 * Reactions take the strongest value among their genes, or the union of their genes' lists.
 */
export function overlayColor(o: StoredOverlay, kind: "gene" | "molecule", ids: string[]): string | null {
  if (o.compare) {
    const table = kind === "gene" ? o.compare.genes : o.compare.molecules;
    let m = 0;
    for (const id of ids) m |= table[id] ?? 0;
    return m ? COMPARE_COLORS[m as Membership] : null;
  }
  const vals = ids.map((id) => overlayValue(o, kind, id)).filter((v) => v !== undefined);
  if (!vals.length) return null;
  if (!hasColorValues(o)) return HIT_COLOR;
  const nums = vals.filter((v): v is number => v !== null);
  if (!nums.length) return NO_VALUE_COLOR;
  const v = nums.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  return divergingColor(v / overlayScale(o));
}
