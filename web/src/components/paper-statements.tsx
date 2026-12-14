"use client";

import Link from "next/link";
import { useActionState } from "react";
import { submitPaperAction } from "@/app/actions";
import type { SuggestedReaction } from "@/lib/papers";

interface Props {
  citation: string;
  suggestions: SuggestedReaction[];
  signedIn: boolean;
  next: string;
}

type State = Awaited<ReturnType<typeof submitPaperAction>>;

export function PaperStatements({ citation, suggestions, signedIn, next }: Props) {
  const [state, action, pending] = useActionState<State, FormData>(submitPaperAction, {});
  if (!suggestions.length) return null;

  return (
    <form key={state.ok ? state.at : 0} action={action} className="mt-4 space-y-3">
      <input type="hidden" name="citation" value={citation} />
      <ul className="space-y-3">
        {suggestions.map((s) => {
          // Genes the paper mentions come first; then the reaction's known enzymes.
          const geneOptions = [...s.genes, ...s.enzymes.filter((e) => !s.genes.some((g) => g.id === e.id))].slice(0, 6);
          return (
            <li key={s.id} className="rounded-xl border border-line bg-white p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link href={`/reactions/${s.id}`} className="link font-medium" target="_blank">
                  {s.title}
                </Link>
                <span className="font-mono text-xs text-faint">{s.id}</span>
              </div>
              <p className="mt-1 text-xs text-muted">
                {[
                  s.genes.length ? `Mentions ${s.genes.map((g) => g.symbol).join(", ")}` : null,
                  s.molecules.length ? `mentions ${s.molecules.join(", ")}` : null,
                  s.orphan ? "no known enzyme yet" : null,
                ]
                  .filter(Boolean)
                  .join("; ")}
              </p>
              <fieldset className="mt-3 space-y-1.5 text-sm">
                <legend className="sr-only">What the paper shows about {s.title}</legend>
                <label className={`flex items-start gap-2 ${s.alreadyCited ? "text-faint" : ""}`}>
                  <input type="checkbox" name="statement" value={s.id} disabled={s.alreadyCited || !signedIn} className="mt-0.5" />
                  <span>
                    It shows this reaction happens in humans
                    {s.alreadyCited && " (already cited for this reaction)"}
                  </span>
                </label>
                {geneOptions.map((g) => (
                  <label key={g.id} className="flex items-start gap-2">
                    <input type="checkbox" name="statement" value={`${s.id}|${g.id}`} disabled={!signedIn} className="mt-0.5" />
                    <span>
                      It shows <strong>{g.symbol}</strong> is the enzyme
                      {s.enzymes.some((e) => e.id === g.id) ? (
                        <span className="text-faint"> (already linked; adds this paper as evidence)</span>
                      ) : (
                        <span className="text-faint"> (new link)</span>
                      )}
                    </span>
                  </label>
                ))}
              </fieldset>
            </li>
          );
        })}
      </ul>

      {signedIn ? (
        <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
          <div>
            <label htmlFor="paper-note" className="mb-1 block text-sm font-medium">
              Note for reviewers <span className="font-normal text-faint">(optional)</span>
            </label>
            <textarea
              id="paper-note"
              name="note"
              rows={2}
              maxLength={1500}
              className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm"
              placeholder="e.g. Figure 3: purified enzyme assay, human liver."
            />
          </div>
          <button disabled={pending} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-60">
            {pending ? "Filing…" : "File for review"}
          </button>
          {state.error && (
            <p role="alert" className="text-sm text-red-700">
              {state.error}
            </p>
          )}
          {state.ok && (
            <p role="status" className="text-sm text-emerald-800">
              Filed {state.filed} statement{state.filed === 1 ? "" : "s"} for review.{" "}
              <Link className="link" href="/review">
                See the review queue
              </Link>
            </p>
          )}
          {state.skipped && state.skipped.length > 0 && (
            <ul className="text-sm text-muted">
              {state.skipped.map((s) => (
                <li key={s}>Skipped {s}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <Link
          href={`/signin?next=${encodeURIComponent(next)}`}
          className="inline-flex rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong"
        >
          Sign in to file what it shows
        </Link>
      )}
    </form>
  );
}
