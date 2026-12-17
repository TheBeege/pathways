import Link from "next/link";
import { GAP_TYPES, type GapType } from "@/lib/domain";
import type { ForecastInfo } from "@/lib/forecasts";
import { METHODS, SUGGESTS_LABELS, confidenceWord, type Prediction } from "@/lib/predictions";
import { ForecastForm } from "./forecast-form";
import { Card } from "./ui";

/** The forecast game's state for each prediction on a page, and whether the viewer can play. */
export interface ForecastProps {
  info: Record<number, ForecastInfo>;
  signedIn: boolean;
}
/** Labels for the pseudo gap types that aren't rows of the gap view. */
const GAP_LABELS: Record<string, string> = {
  unexplained_molecule: "Seen in humans, no reaction",
};

/** The badge that marks everything a method guessed, as opposed to anything a person decided. */
export function CandidateBadge({ size = "sm" }: { size?: "sm" | "md" }) {
  return (
    <span
      title="Suggested by one of Pathways' own methods. Nobody has checked it. It is not evidence and does not fill the gap."
      className={`inline-flex items-center gap-1 rounded-full border border-dashed border-accent/60 bg-accent/5 font-medium text-accent ${
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm"
      }`}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" className="h-3.5 w-3.5">
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.6 2.2" />
      </svg>
      Prediction
    </span>
  );
}

/** What a curator can do with a prediction: always the ordinary human path, never a shortcut. */
function action(p: Prediction): { href: string; label: string } | null {
  if (p.suggests === "citation" && p.reaction_id) {
    return { href: `/contribute/paper?ref=${encodeURIComponent(p.value)}&add=${p.reaction_id}`, label: "Check this paper" };
  }
  if (p.suggests === "enzyme" && p.reaction_id) {
    return { href: `/reactions/${p.reaction_id}#contribute`, label: "Propose this enzyme" };
  }
  if (p.suggests === "reaction" && p.molecule_id) {
    return { href: `/molecules/${p.molecule_id}#contribute`, label: "Explain this dead end" };
  }
  return null;
}

export function PredictionRow({ p, showGap = false, forecast }: { p: Prediction; showGap?: boolean; forecast?: ForecastProps }) {
  const method = METHODS[p.method];
  const act = action(p);
  const game = forecast?.info[p.id];
  return (
    <li className="rounded-lg border border-dashed border-line bg-surface/60 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <CandidateBadge />
          <span className="text-sm font-medium text-faint">{SUGGESTS_LABELS[p.suggests].label}</span>
          <span className="font-semibold">{p.label}</span>
          {p.suggests === "citation" && (
            <a className="link text-sm" href={`https://pubmed.ncbi.nlm.nih.gov/${p.value}/`} target="_blank" rel="noreferrer">
              PubMed
            </a>
          )}
        </div>
        <span className="text-sm text-muted" title={`The method scores this ${p.score.toFixed(2)} out of 1.`}>
          {confidenceWord(p.score)} match
        </span>
      </div>
      {showGap && (
        <p className="mt-1 text-sm text-muted">
          {p.reaction_id && (
            <Link className="link" href={`/reactions/${p.reaction_id}`}>
              {p.reaction_name ?? p.reaction_id}
            </Link>
          )}
          {p.molecule_id && (
            <Link className="link" href={`/molecules/${p.molecule_id}`}>
              {p.molecule_name ?? p.molecule_id}
            </Link>
          )}
          {p.chebi_id && !p.molecule_id && (
            <a className="link" href={`https://www.ebi.ac.uk/chebi/${p.chebi_id}`} target="_blank" rel="noreferrer">
              {p.chebi_name ?? p.chebi_id}
            </a>
          )}
          <span> · {GAP_TYPES[p.gap_type as GapType]?.label ?? GAP_LABELS[p.gap_type] ?? p.gap_type}</span>
        </p>
      )}
      <p className="mt-2 text-sm">{p.why}</p>
      <p className="mt-2 text-xs text-faint">
        Method:{" "}
        <Link className="link" href={`/predictions/methods#${p.method}`}>
          {method?.title ?? p.method}
        </Link>
        . Nobody has checked this yet.
        {act && (
          <>
            {" "}
            <Link className="link font-medium" href={act.href}>
              {act.label}
            </Link>
          </>
        )}
      </p>
      {game && <ForecastForm predictionId={p.id} signedIn={!!forecast?.signedIn} {...game} />}
    </li>
  );
}

/** The predictions block on a reaction or metabolite page. */
export function PredictionsBlock({ predictions, forecast }: { predictions: Prediction[]; forecast?: ForecastProps }) {
  if (!predictions.length) return null;
  return (
    <section id="predictions" className="scroll-mt-24">
      <h2 className="text-2xl font-semibold tracking-tight">What the system guesses</h2>
      <p className="mt-2 max-w-3xl text-muted">
        These are suggestions from Pathways&apos; own methods, not findings. No person has looked at them, they are not
        evidence, and the gap stays open until someone checks one and files it the normal way. Each says which method
        produced it and why;{" "}
        <Link className="link" href="/predictions/methods">
          how the methods work and how often they are right
        </Link>
        .
      </p>
      <Card className="mt-4 p-5">
        <ul className="space-y-3">
          {predictions.map((p) => (
            <PredictionRow key={p.id} p={p} forecast={forecast} />
          ))}
        </ul>
      </Card>
    </section>
  );
}
