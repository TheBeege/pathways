import Link from "next/link";
import { displayName } from "@/lib/abbreviations";
import { COMPARTMENT_COLORS, compartmentName } from "@/lib/domain";
import type { Route, RoutePlace, RouteStep } from "@/lib/routes";
import { TRUST_LEVELS } from "@/lib/trust";

/**
 * One route, drawn top to bottom in the main-route style of the pathway maps: molecules as boxes
 * edged in their compartment's colour, each step as a dot on the arrow with its enzymes, and the
 * helpers it uses (ATP → ADP) written beside it instead of drawn.
 */
export function RouteDiagram({ route, index }: { route: Route; index: number }) {
  const first = route.steps[0].from;
  return (
    <ol aria-label={`Route ${index + 1}, step by step`} className="relative">
      <li>
        <MoleculeBox place={first} />
      </li>
      {route.steps.map((s, i) => (
        <li key={i}>
          <StepArrow step={s} n={i + 1} />
          <MoleculeBox place={s.to} />
        </li>
      ))}
    </ol>
  );
}

function MoleculeBox({ place }: { place: RoutePlace }) {
  const color = COMPARTMENT_COLORS[place.compartment] ?? "#64748b";
  const shown = displayName(place.name);
  return (
    <div className="flex items-center gap-2">
      <Link
        href={`/molecules/${place.id}`}
        className="inline-flex max-w-full items-center rounded-lg border-2 bg-white px-3 py-1.5 text-sm font-medium hover:bg-surface"
        style={{ borderColor: color }}
        title={shown.title}
      >
        <span className="truncate">{shown.label}</span>
      </Link>
      <span className="inline-flex items-center gap-1 text-xs text-muted">
        <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden="true" />
        {compartmentName(place.compartment)}
      </span>
    </div>
  );
}

function StepArrow({ step, n }: { step: RouteStep; n: number }) {
  const r = step.reaction;
  const genes = r.genes.slice(0, 4).join(", ") + (r.genes.length > 4 ? ` +${r.genes.length - 4}` : "");
  return (
    <div className="ml-5 flex gap-3 border-l-2 py-2 pl-4" style={{ borderColor: step.transport ? "#94a3b8" : "#0f766e", borderStyle: step.transport ? "dashed" : "solid" }}>
      <div className="min-w-0 text-sm">
        <p>
          <span className="sr-only">Step {n}: </span>
          <span aria-hidden="true" className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-ink align-middle" />
          {step.transport ? (
            <>
              Moves from {compartmentName(step.from.compartment)} to {compartmentName(step.to.compartment)}
              {r.genes.length ? <> via {genes}</> : <span className="text-muted"> (transporter not known)</span>}
            </>
          ) : r.genes.length ? (
            <span className="font-medium">{genes}</span>
          ) : r.spontaneous ? (
            <span className="font-medium">Happens on its own</span>
          ) : (
            <span className="font-medium text-gap-strong">Enzyme not known</span>
          )}
          {helperText(r.helpers) && <span className="ml-2 text-xs text-muted">{helperText(r.helpers)}</span>}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          <Link href={`/reactions/${r.id}`} className="link">
            {r.name}
          </Link>
          {r.reversible ? " · reversible" : ""}
          {r.pathway && !step.transport && <> · {r.pathway.name}</>}
          {r.onMainRoute && <> · main route</>}
          {r.trust && (
            <span title={TRUST_LEVELS[r.trust].meaning}> · evidence: {TRUST_LEVELS[r.trust].label.toLowerCase()}</span>
          )}
          {step.alternatives.length > 0 && (
            <> · {step.alternatives.length} other {step.alternatives.length === 1 ? "reaction does" : "reactions do"} the same step</>
          )}
        </p>
      </div>
    </div>
  );
}

/** "uses ATP, makes ADP" */
export function helperText(h: { uses: string[]; makes: string[] }): string {
  const parts = [h.uses.length && `uses ${h.uses.join(" + ")}`, h.makes.length && `makes ${h.makes.join(" + ")}`].filter(Boolean);
  return parts.join(", ");
}

/** "10 steps through Glycolysis / Gluconeogenesis (9) and Pyruvate metabolism (1), 1 move between compartments" */
export function routeSummary(route: Route): string {
  const parts = [`${route.reactions} ${route.reactions === 1 ? "step" : "steps"}`];
  if (route.pathways.length) {
    const ps = route.pathways.slice(0, 3).map((p) => `${p.name} (${p.steps})`);
    parts.push(`through ${ps.join(", ")}${route.pathways.length > 3 ? ` and ${route.pathways.length - 3} more` : ""}`);
  }
  let s = parts.join(" ");
  if (route.moves) s += `, ${route.moves} ${route.moves === 1 ? "move" : "moves"} between compartments`;
  return s;
}
