"use client";

import { useActionState } from "react";
import { voteAction } from "@/app/actions";
import { ACCEPT_SCORE } from "@/lib/domain";

export function VoteButtons({
  submissionId,
  score,
  myVote,
  disabled,
  reason,
  weight = 1,
}: {
  submissionId: number;
  score: number;
  myVote: number | null;
  disabled: boolean;
  reason?: string;
  weight?: number;
}) {
  const [state, action, pending] = useActionState(voteAction, {});
  const btn = (value: 1 | -1, label: string, active: boolean) => (
    <form action={action}>
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="value" value={value} />
      <button
        disabled={disabled || pending}
        aria-pressed={active}
        title={reason ?? label}
        className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
          active
            ? value === 1
              ? "border-good bg-green-50 text-good"
              : "border-red-300 bg-red-50 text-red-800"
            : "border-line hover:bg-surface"
        }`}
      >
        {value === 1 ? "✓" : "✕"} {label}
      </button>
    </form>
  );
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex gap-2">
        {btn(1, "Approve", myVote === 1)}
        {btn(-1, "Reject", myVote === -1)}
      </div>
      <span className="text-xs tabular-nums text-faint">
        score {score} / {ACCEPT_SCORE} to accept
      </span>
      {!disabled && weight > 1 && <span className="text-xs text-faint">your vote counts {weight}×</span>}
      {reason && disabled && <span className="text-xs text-faint">{reason}</span>}
      {state.error && <span role="alert" className="text-xs text-red-700">{state.error}</span>}
    </div>
  );
}
