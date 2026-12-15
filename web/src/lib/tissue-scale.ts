/**
 * Tissue view: which reactions a tissue can run, from Human Protein Atlas RNA levels of their enzymes.
 * Client-safe: no database access here.
 */

/** HPA calls a gene "not detected" in a tissue below 1 nTPM; reactions below this are faded. */
export const TISSUE_THRESHOLD = 1;

/** One reaction's level in a tissue: the value that limits it and the enzyme gene it comes from. */
export interface TissueLevel {
  ntpm: number;
  gene: string;
}

/**
 * Evaluate a gene rule ("A and (B or C)") on expression values: "and" takes the lowest of its parts
 * (a complex needs every subunit), "or" the highest (any isozyme will do). Genes with no value are
 * skipped; returns null when no gene in the rule has a value.
 */
export function evalGeneRule(rule: string, value: (gene: string) => number | undefined): { ntpm: number; gene: string } | null {
  const tokens = rule.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  type V = { ntpm: number; gene: string } | null;
  const combine = (a: V, b: V, op: "and" | "or"): V => {
    if (!a) return b;
    if (!b) return a;
    return op === "and" ? (b.ntpm < a.ntpm ? b : a) : b.ntpm > a.ntpm ? b : a;
  };
  const atom = (): V => {
    const t = tokens[i++];
    if (t === undefined) return null;
    if (t === "(") {
      const v = orExpr();
      if (tokens[i] === ")") i++;
      return v;
    }
    const n = value(t);
    return n === undefined ? null : { ntpm: n, gene: t };
  };
  const andExpr = (): V => {
    let v = atom();
    while (tokens[i]?.toLowerCase() === "and") {
      i++;
      v = combine(v, atom(), "and");
    }
    return v;
  };
  const orExpr = (): V => {
    let v = andExpr();
    while (tokens[i]?.toLowerCase() === "or") {
      i++;
      v = combine(v, andExpr(), "or");
    }
    return v;
  };
  return orExpr();
}

/** Top of the color scale: 10,000 nTPM and above look the same. */
export const TISSUE_MAX = 10000;
/** Yellow → green → blue → navy (ColorBrewer YlGnBu), one stop per tenfold: 1, 10, 100, 1,000, 10,000 nTPM. */
const STOPS = [
  [255, 237, 160],
  [161, 218, 180],
  [65, 182, 196],
  [34, 94, 168],
  [12, 44, 132],
];

const mix = (a: number[], b: number[], f: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * f)).join(",")})`;

/** Color for an RNA level, on a log scale from 1 nTPM (pale yellow) to 10,000+ (navy). */
export function tissueColor(ntpm: number): string {
  const x = Math.max(0, Math.min(STOPS.length - 1, Math.log10(Math.max(ntpm, 1))));
  const i = Math.min(STOPS.length - 2, Math.floor(x));
  return mix(STOPS[i], STOPS[i + 1], x - i);
}
export const TISSUE_GRADIENT = `linear-gradient(90deg, ${STOPS.map((c) => `rgb(${c.join(",")})`).join(", ")})`;
/** Reactions with no enzyme, or no expression data for their enzymes. */
export const TISSUE_NO_DATA = "#cbd5e1";

/**
 * Comparing two tissues: green where the first makes more, purple where the second does (ColorBrewer
 * PRGn, readable with color-blindness and clear of the orange used for gaps).
 */
export const COMPARE_A = [27, 120, 55];
export const COMPARE_B = [118, 42, 131];
const NEUTRAL = [248, 250, 252];
/** Fold change (log2) at which the compare colors are at full strength: 32×. */
export const COMPARE_MAX_LOG2 = 5;

/** log2 of how much higher the first tissue is than the second, with +1 so zeros don't blow up. */
export function log2Ratio(a: number, b: number): number {
  return Math.log2((a + 1) / (b + 1));
}
export function compareColor(a: number, b: number): string {
  const t = Math.max(-1, Math.min(1, log2Ratio(a, b) / COMPARE_MAX_LOG2));
  return t >= 0 ? mix(NEUTRAL, COMPARE_A, t) : mix(NEUTRAL, COMPARE_B, -t);
}
export const COMPARE_GRADIENT = `linear-gradient(90deg, ${mix(NEUTRAL, COMPARE_B, 1)}, rgb(${NEUTRAL.join(",")}), ${mix(NEUTRAL, COMPARE_A, 1)})`;

export function formatNtpm(v: number): string {
  return v >= 100 ? Math.round(v).toLocaleString("en-US") : v >= 10 ? v.toFixed(1) : v.toFixed(2).replace(/\.?0+$/, "") || "0";
}

/** HPA tissue names are lower case ("skeletal muscle"); show them in sentence case. */
export function tissueLabel(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
