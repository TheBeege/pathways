"use client";

import { useActionState, useState } from "react";
import {
  flagAction,
  moderateAction,
  resolveFlagAction,
  setRoleAction,
  watchAction,
  type ActionState,
} from "@/app/actions";
import { ROLES, type Role } from "@/lib/domain";

const small =
  "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

function ErrorText({ state }: { state: ActionState }) {
  return state.error ? (
    <span role="alert" className="text-xs text-red-700">
      {state.error}
    </span>
  ) : null;
}

/** Curator controls on a submission: accept/reject when open, revert when accepted. */
export function CuratorControls({ submissionId, status }: { submissionId: number; status: string }) {
  const [state, action, pending] = useActionState(moderateAction, {});
  const [open, setOpen] = useState(false);
  if (status !== "open" && status !== "accepted") return null;
  return (
    <div className="flex flex-col items-end gap-1.5">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className={`${small} border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100`}>
          Curator actions
        </button>
      ) : (
        <form action={action} className="flex w-72 flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50/60 p-3">
          <input type="hidden" name="submissionId" value={submissionId} />
          <label className="text-xs font-medium text-amber-900" htmlFor={`note-${submissionId}`}>
            Note to the contributor (optional)
          </label>
          <textarea
            id={`note-${submissionId}`}
            name="note"
            rows={2}
            maxLength={500}
            className="rounded-md border border-line bg-white px-2 py-1.5 text-sm"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className={`${small} border-line bg-white`}>
              Cancel
            </button>
            {status === "open" ? (
              <>
                <button name="op" value="reject" disabled={pending} className={`${small} border-red-300 bg-white text-red-800`}>
                  Reject now
                </button>
                <button name="op" value="accept" disabled={pending} className={`${small} border-good bg-good text-white`}>
                  Accept now
                </button>
              </>
            ) : (
              <button name="op" value="revert" disabled={pending} className={`${small} border-red-300 bg-white text-red-800`}>
                Revert
              </button>
            )}
          </div>
          <ErrorText state={state} />
        </form>
      )}
    </div>
  );
}

export function FlagButton({ submissionId, flagged }: { submissionId: number; flagged: boolean }) {
  const [state, action, pending] = useActionState(flagAction, {});
  const [open, setOpen] = useState(false);
  if (flagged || state.ok) return <span className="text-xs text-faint">You flagged this</span>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-faint hover:text-red-700 hover:underline">
        Flag a problem
      </button>
    );
  }
  return (
    <form action={action} className="flex w-72 flex-col gap-2">
      <input type="hidden" name="submissionId" value={submissionId} />
      <label className="text-xs font-medium" htmlFor={`flag-${submissionId}`}>
        What&apos;s wrong? A curator will look.
      </label>
      <textarea
        id={`flag-${submissionId}`}
        name="reason"
        required
        minLength={5}
        maxLength={1000}
        rows={2}
        className="rounded-md border border-line px-2 py-1.5 text-sm"
        placeholder="e.g. The paper is about the yeast enzyme, not human"
      />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className={`${small} border-line`}>
          Cancel
        </button>
        <button disabled={pending} className={`${small} border-red-300 bg-red-50 text-red-800`}>
          Send flag
        </button>
      </div>
      <ErrorText state={state} />
    </form>
  );
}

export function ResolveFlagForm({ flagId }: { flagId: number }) {
  const [state, action, pending] = useActionState(resolveFlagAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="flagId" value={flagId} />
      <button name="outcome" value="dismissed" disabled={pending} className={`${small} border-line bg-white`}>
        Keep contribution
      </button>
      <button name="outcome" value="upheld" disabled={pending} className={`${small} border-red-300 bg-red-50 text-red-800`}>
        Uphold and remove
      </button>
      <ErrorText state={state} />
    </form>
  );
}

export function RoleForm({ userId, role }: { userId: string; role: Role }) {
  const [state, action, pending] = useActionState(setRoleAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-sm">
      <input type="hidden" name="userId" value={userId} />
      <label htmlFor="role" className="font-medium">
        Role
      </label>
      <select id="role" name="role" defaultValue={role} className="rounded-md border border-line px-2 py-1.5">
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
      <button disabled={pending} className={`${small} border-ink bg-ink text-white`}>
        Save
      </button>
      {state.ok && <span className="text-xs text-good">Saved</span>}
      <ErrorText state={state} />
    </form>
  );
}

export function WatchButton({
  kind,
  id,
  watching,
  signedIn,
  next,
}: {
  kind: "pathway" | "reaction" | "molecule" | "gene";
  id: string;
  watching: boolean;
  signedIn: boolean;
  next: string;
}) {
  const [state, action, pending] = useActionState(watchAction, {});
  if (!signedIn) {
    return (
      <a href={`/signin?next=${encodeURIComponent(next)}`} className={`${small} border-line text-muted hover:bg-surface`}>
        <BellIcon /> Follow
      </a>
    );
  }
  return (
    <form action={action}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="on" value={watching ? "0" : "1"} />
      <button
        disabled={pending}
        aria-pressed={watching}
        title={watching ? "Stop getting updates" : "Get notified about new contributions here"}
        className={`${small} ${watching ? "border-accent bg-accent/10 text-accent-strong" : "border-line text-muted hover:bg-surface"}`}
      >
        <BellIcon /> {watching ? "Following" : "Follow"}
      </button>
      <ErrorText state={state} />
    </form>
  );
}

export function BellIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden>
      <path d="M5 8a5 5 0 0 1 10 0c0 4 1.5 5.5 1.5 5.5h-13S5 12 5 8Z" strokeLinejoin="round" />
      <path d="M8.5 16a1.5 1.5 0 0 0 3 0" strokeLinecap="round" />
    </svg>
  );
}
