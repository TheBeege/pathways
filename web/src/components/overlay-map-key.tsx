"use client";
/** Map key and sample switcher for the user's data overlay, shared by the pathway maps. */
import {
  COMPARE_COLORS,
  HIT_COLOR,
  NO_VALUE_COLOR,
  currentSample,
  divergingColor,
  overlayRange,
  overlayScale,
  setOverlaySample,
  type StoredOverlay,
} from "@/lib/overlay-store";

const fmt = (v: number) => {
  const r = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
  return v > 0 ? `+${r}` : r.replace("-", "−");
};

function Swatch({ color, round = true }: { color: string; round?: boolean }) {
  return <span className={`h-2.5 w-2.5 shrink-0 ring-1 ring-black/10 ${round ? "rounded-full" : "rounded-sm"}`} style={{ background: color }} />;
}

/** What the overlay colors mean on this map: the scale with its ends and your data's range, and what grey means. */
export function OverlayLegend({ overlay }: { overlay: StoredOverlay }) {
  if (overlay.compare) {
    const [a, b] = overlay.compare.names;
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="overlay-legend">
        <span className="flex items-center gap-1.5">
          <Swatch color={COMPARE_COLORS[1]} /> only in {a}
        </span>
        <span className="flex items-center gap-1.5">
          <Swatch color={COMPARE_COLORS[2]} /> only in {b}
        </span>
        <span className="flex items-center gap-1.5">
          <Swatch color={COMPARE_COLORS[3]} /> in both
        </span>
        <span>uncolored: in neither list</span>
      </span>
    );
  }
  if (!overlay.hasValues) {
    return (
      <span className="flex items-center gap-1.5" data-testid="overlay-legend">
        <Swatch color={HIT_COLOR} /> in your list (uncolored: not in it)
      </span>
    );
  }
  const scale = overlayScale(overlay);
  const range = overlayRange(overlay);
  const sample = overlay.samples && overlay.samples.length > 1 ? overlay.samples[currentSample(overlay)] : null;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="overlay-legend">
      <span className="flex items-center gap-1.5">
        <span className="tabular-nums">{fmt(-scale)}</span>
        <span
          className="h-2.5 w-16 rounded-sm ring-1 ring-black/10"
          style={{ background: `linear-gradient(90deg, ${divergingColor(-1)}, ${divergingColor(0)}, ${divergingColor(1)})` }}
          role="img"
          aria-label={`Blue for low values, white for zero, red for high values, from ${fmt(-scale)} to ${fmt(scale)}`}
        />
        <span className="tabular-nums">{fmt(scale)}</span>
      </span>
      <span>
        {sample ? <>{sample}: </> : <>your data: </>}
        {range ? (
          <>
            lowest {fmt(range.min)}, highest {fmt(range.max)}
          </>
        ) : (
          <>no values</>
        )}
      </span>
      <span className="flex items-center gap-1.5">
        <Swatch color={NO_VALUE_COLOR} /> in your list, no value{sample ? " in this sample" : ""}
      </span>
      <span>uncolored: not in your list</span>
    </span>
  );
}

/** ◀ ▶ through the value columns (samples, time points) of an overlay with more than one. */
export function SampleStepper({ overlay }: { overlay: StoredOverlay }) {
  const samples = overlay.samples ?? [];
  if (samples.length < 2) return null;
  const i = currentSample(overlay);
  const go = (d: number) => setOverlaySample(overlay, (i + d + samples.length) % samples.length);
  return (
    <span className="flex items-center gap-1" role="group" aria-label="Sample shown on the map">
      <button onClick={() => go(-1)} className="rounded px-1.5 hover:bg-violet-100" aria-label="Previous sample">
        ◀
      </button>
      <span className="min-w-[6rem] text-center text-xs" aria-live="polite">
        {samples[i]} <span className="text-violet-700">({i + 1} of {samples.length})</span>
      </span>
      <button onClick={() => go(1)} className="rounded px-1.5 hover:bg-violet-100" aria-label="Next sample">
        ▶
      </button>
    </span>
  );
}
