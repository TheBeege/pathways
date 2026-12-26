"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { forecastAction } from "@/app/actions";

const MAX_STAKE = 20;

/** Mirrors winnings() in lib/forecasts.ts, which settles for real; this only previews. */
function gain(stake: number, side: "right" | "wrong", chance: number): number {
  const ratio = side === "right" ? (1 - chance) / chance : chance / (1 - chance);
  return Math.max(1, Math.round(stake * ratio));
}

export interface ForecastFormProps {
  predictionId: number;
  chance: number;
  closed: string | null;
  right: number;
  wrong: number;
  mine: { side: "right" | "wrong"; stake: number; chance: number } | null;
  signedIn: boolean;
}

/** The forecast game on one prediction. A game only: nothing here is evidence or credit. */
export function ForecastForm({ predictionId, chance, closed, right, wrong, mine, signedIn }: ForecastFormProps) {
  const [state, action, pending] = useActionState(forecastAction, {});
  const [stake, setStake] = useState(5);
  const id = useId();
  const crowd =
    right + wrong > 0 ? `${right} think it's right, ${wrong} think it's wrong.` : "Nobody has forecast this one yet.";
  const odds = `Odds from the method's tested hit rate: about ${Math.round(chance * 100)}% that curators accept it.`;

  if (mine || state.ok) {
    return (
      <p className="mt-2 rounded-md bg-surface px-3 py-2 text-xs text-muted" data-testid="forecast-mine">
        {mine
          ? `Your forecast: ${mine.side}, ${mine.stake} game points staked. Pays ${gain(mine.stake, mine.side, mine.chance)} if you're right.`
          : "Forecast made."}{" "}
        <Link className="link" href="/forecasts">
          Your forecasts
        </Link>
      </p>
    );
  }
  if (closed) {
    return (
      <p className="mt-2 text-xs text-faint">
        Forecast game: {closed} {crowd}
      </p>
    );
  }
  return (
    <details className="mt-2 rounded-md border border-line px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-muted">Forecast game: will curators accept this?</summary>
      <p className="mt-2 text-muted">
        Stake game points on it. {odds} {crowd} Game points are not credit and don&apos;t count toward anything else.{" "}
        <Link className="link" href="/forecasts#rules">
          Rules
        </Link>
      </p>
      {!signedIn ? (
        <p className="mt-2">
          <Link className="link font-medium" href="/signin?next=/predictions">
            Sign in to forecast
          </Link>
        </p>
      ) : (
        <form action={action} className="mt-2 flex flex-wrap items-end gap-3">
          <input type="hidden" name="predictionId" value={predictionId} />
          <fieldset className="flex gap-3">
            <legend className="sr-only">Your forecast</legend>
            <label className="flex items-center gap-1">
              <input type="radio" name="side" value="right" required /> Right (wins {gain(stake, "right", chance)})
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="side" value="wrong" required /> Wrong (wins {gain(stake, "wrong", chance)})
            </label>
          </fieldset>
          <label htmlFor={`${id}-stake`} className="flex items-center gap-1">
            Stake
            <input
              id={`${id}-stake`}
              name="stake"
              type="number"
              min={1}
              max={MAX_STAKE}
              value={stake}
              onChange={(e) => setStake(Math.min(MAX_STAKE, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
              className="w-16 rounded border border-line bg-white px-2 py-1"
            />
          </label>
          <button disabled={pending} className="rounded-md border border-ink bg-ink px-3 py-1 font-medium text-white disabled:opacity-50">
            Forecast
          </button>
          {state.error && (
            <span role="alert" className="text-red-700">
              {state.error}
            </span>
          )}
        </form>
      )}
    </details>
  );
}
