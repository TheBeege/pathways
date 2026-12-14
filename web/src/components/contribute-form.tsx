"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useState } from "react";
import { submitContributionAction, type ContributionState } from "@/app/actions";
import { GAP_TYPES, type GapType } from "@/lib/domain";

interface Props {
  gaps: GapType[];
  reactionId?: string;
  moleculeId?: string;
  compartments?: { id: string; name: string }[];
  signedIn: boolean;
  next: string;
}

const inputCls =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";

export function ContributeForm({ gaps, reactionId, moleculeId, compartments, signedIn, next }: Props) {
  const [gapType, setGapType] = useState<GapType>(gaps[0]);
  const [state, action, pending] = useActionState<ContributionState, FormData>(submitContributionAction, {});
  const id = useId();
  // A new key after each successful submission clears the form.
  const formKey = state.ok ? (state.at ?? 0) : 0;

  if (!signedIn) {
    return (
      <div className="rounded-xl border border-dashed border-gap/50 bg-gap-soft/40 p-5">
        <p className="font-medium">Know the answer?</p>
        <p className="mt-1 text-sm text-muted">{GAP_TYPES[gaps[0]].help}</p>
        <Link
          href={`/signin?next=${encodeURIComponent(next)}`}
          className="mt-4 inline-flex rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong"
        >
          Sign in to contribute
        </Link>
      </div>
    );
  }

  const kind = GAP_TYPES[gapType].contribution;
  return (
    <form key={formKey} action={action} className="space-y-4 rounded-xl border border-line bg-white p-5">
      <input type="hidden" name="gapType" value={gapType} />
      {reactionId && <input type="hidden" name="reactionId" value={reactionId} />}
      {moleculeId && <input type="hidden" name="moleculeId" value={moleculeId} />}

      {gaps.length > 1 && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Which gap are you filling?</legend>
          <div className="flex flex-wrap gap-2">
            {gaps.map((g) => (
              <label
                key={g}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm ${
                  g === gapType ? "border-gap bg-gap-soft text-gap-strong" : "border-line text-muted hover:border-gap/50"
                }`}
              >
                <input type="radio" className="sr-only" name="_gap" checked={g === gapType} onChange={() => setGapType(g)} />
                {GAP_TYPES[g].label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="text-sm text-muted">{GAP_TYPES[gapType].help}</p>

      {compartments && compartments.length > 0 && (
        <div>
          <label htmlFor={`${id}-comp`} className="mb-1 block text-sm font-medium">
            Compartment
          </label>
          <select id={`${id}-comp`} name="compartmentId" className={inputCls} defaultValue={compartments[0].id}>
            {compartments.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {kind === "enzyme" && <GenePicker />}

      <div>
        <label htmlFor={`${id}-cite`} className="mb-1 block text-sm font-medium">
          Citation {kind === "note" && <span className="font-normal text-faint">(optional)</span>}
        </label>
        <input
          id={`${id}-cite`}
          name="citation"
          className={inputCls}
          placeholder="PubMed ID, DOI, or link, e.g. 25709564 or 10.1038/nature12345"
          required={kind === "enzyme"}
        />
      </div>

      <div>
        <label htmlFor={`${id}-note`} className="mb-1 block text-sm font-medium">
          {kind === "note" ? "What's missing?" : "Note"}{" "}
          {kind !== "note" && <span className="font-normal text-faint">(optional)</span>}
        </label>
        <textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={2000}
          className={inputCls}
          required={kind === "note"}
          placeholder={
            gapType === "unmapped_reaction"
              ? "Include the Rhea ID (RHEA:12345) or EC number (EC 1.2.3.4) that matches this reaction."
              : kind === "note"
                ? "e.g. Exported by SLC16A1 (MCT1) into the extracellular space."
                : "Anything reviewers should know, e.g. tissue or assay."
          }
        />
      </div>

      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-good">
          Thanks! Your contribution is in the <Link href="/review" className="underline">review queue</Link>. It is
          applied to the map once other contributors or a curator approve it.
        </p>
      )}
      <button
        disabled={pending}
        className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-60"
      >
        {pending ? "Submitting…" : "Submit for review"}
      </button>
    </form>
  );
}

function GenePicker() {
  const id = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; symbol: string; name: string | null }[]>([]);
  const [picked, setPicked] = useState<{ id: string; symbol: string } | null>(null);

  useEffect(() => {
    if (picked || q.trim().length < 1) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/genes?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d) => setResults(d.results ?? []))
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, picked]);

  return (
    <div className="relative">
      <label htmlFor={`${id}-gene`} className="mb-1 block text-sm font-medium">
        Gene that encodes the enzyme
      </label>
      <input type="hidden" name="geneId" value={picked?.id ?? ""} />
      {picked ? (
        <div className="flex items-center justify-between rounded-lg border border-accent bg-accent-soft/40 px-3 py-2 text-sm">
          <span className="font-medium">{picked.symbol}</span>
          <button type="button" className="text-accent hover:underline" onClick={() => setPicked(null)}>
            Change
          </button>
        </div>
      ) : (
        <input
          id={`${id}-gene`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className={inputCls}
          placeholder="Gene symbol, e.g. HK1"
          autoComplete="off"
        />
      )}
      {!picked && q.trim().length > 0 && results.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full rounded-lg border border-line bg-white py-1 shadow-lg">
          {results.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                onClick={() => setPicked({ id: g.id, symbol: g.symbol })}
                className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface"
              >
                <span className="font-medium">{g.symbol}</span>
                <span className="truncate text-xs text-faint">{g.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-faint">Only genes already in Human-GEM can be picked for now.</p>
    </div>
  );
}
