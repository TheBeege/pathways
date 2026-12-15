"use client";

import Link from "next/link";
import { useActionState, useId, useState, useSyncExternalStore } from "react";
import { reportProblemAction, resolveReportAction, type ActionState } from "@/app/actions";
import { REPORT_PROBLEMS, type ReportProblem, type ReportTarget } from "@/lib/domain";

const inputCls =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";
const small =
  "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

/**
 * "Report a problem" on any reaction, metabolite or gene. Opens a short structured form; the
 * report goes to curators and shows on the page until it's closed.
 */
function subscribeHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

export function ReportProblem({
  targetKind,
  targetId,
  signedIn,
  next,
}: {
  targetKind: ReportTarget;
  targetId: string;
  signedIn: boolean;
  next: string;
}) {
  const problems = (Object.keys(REPORT_PROBLEMS) as ReportProblem[]).filter((p) =>
    REPORT_PROBLEMS[p].targets.includes(targetKind),
  );
  // "Report a problem" at the top of the page links to #report, which opens the form straight away
  // (and reopens it after signing in, since the sign-in link returns to #report).
  const linked = useSyncExternalStore(subscribeHash, () => window.location.hash === "#report", () => false);
  const [opened, setOpen] = useState<boolean | null>(null);
  const open = opened ?? linked;
  const [problem, setProblem] = useState<ReportProblem>(problems[0]);
  const [state, action, pending] = useActionState<ActionState, FormData>(reportProblemAction, {});
  const id = useId();

  if (state.ok) {
    return (
      <p role="status" className="rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm text-accent-strong">
        Thanks. Your report is listed below, and a curator will look at it. You&apos;ll get a notification when it&apos;s
        closed.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-medium hover:border-accent"
      >
        <FlagIcon /> Report a problem
      </button>
    );
  }

  if (!signedIn) {
    return (
      <div className="rounded-xl border border-dashed border-line p-4 text-sm">
        <p className="font-medium">Spotted something wrong?</p>
        <p className="mt-1 text-muted">Sign in so a curator can follow up with you, then report it here.</p>
        <Link
          href={`/signin?next=${encodeURIComponent(next)}`}
          className="mt-3 inline-flex rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong"
        >
          Sign in to report a problem
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4 rounded-xl border border-line bg-white p-5" aria-label="Report a problem">
      <input type="hidden" name="targetKind" value={targetKind} />
      <input type="hidden" name="targetId" value={targetId} />
      <div>
        <label htmlFor={`${id}-problem`} className="mb-1 block text-sm font-medium">
          What&apos;s wrong?
        </label>
        <select
          id={`${id}-problem`}
          name="problem"
          value={problem}
          onChange={(e) => setProblem(e.target.value as ReportProblem)}
          className={inputCls}
        >
          {problems.map((p) => (
            <option key={p} value={p}>
              {REPORT_PROBLEMS[p].label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-details`} className="mb-1 block text-sm font-medium">
          Details
        </label>
        <textarea
          id={`${id}-details`}
          name="details"
          required
          minLength={5}
          maxLength={2000}
          rows={3}
          placeholder={REPORT_PROBLEMS[problem].placeholder}
          className={inputCls}
        />
      </div>
      <div>
        <label htmlFor={`${id}-cite`} className="mb-1 block text-sm font-medium">
          Source <span className="font-normal text-faint">(optional: PubMed ID, DOI or link)</span>
        </label>
        <input id={`${id}-cite`} name="citation" placeholder="e.g. 12042361 or 10.1038/..." className={inputCls} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          disabled={pending}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-60"
        >
          {pending ? "Sending…" : "Send report"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-muted hover:underline">
          Cancel
        </button>
        {state.error && (
          <span role="alert" className="text-sm text-red-700">
            {state.error}
          </span>
        )}
      </div>
      <p className="text-xs text-faint">Reports don&apos;t change the data by themselves. A curator checks each one.</p>
    </form>
  );
}

/** Curator buttons on an open report. */
export function ResolveReportForm({ reportId }: { reportId: number }) {
  const [state, action, pending] = useActionState(resolveReportAction, {});
  const id = useId();
  if (state.ok) return <span className="text-xs text-faint">Closed</span>;
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="reportId" value={reportId} />
      <label htmlFor={`${id}-note`} className="sr-only">
        Note to the reporter
      </label>
      <input
        id={`${id}-note`}
        name="note"
        maxLength={1000}
        placeholder="Note to the reporter (optional)"
        className="h-8 w-56 rounded-lg border border-line px-2 text-xs"
      />
      <button name="outcome" value="resolved" disabled={pending} className={`${small} border-accent/40 bg-accent-soft text-accent-strong`}>
        Mark fixed
      </button>
      <button name="outcome" value="dismissed" disabled={pending} className={`${small} border-line bg-white`}>
        Dismiss
      </button>
      {state.error && (
        <span role="alert" className="text-xs text-red-700">
          {state.error}
        </span>
      )}
    </form>
  );
}

function FlagIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M3 14V2.5M3 2.5h8l-1.5 3L11 8.5H3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
