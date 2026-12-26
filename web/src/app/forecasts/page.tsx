import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs, Card, Container, Stat } from "@/components/ui";
import { getUser } from "@/lib/auth";
import {
  DAILY_FORECASTS,
  MAX_CHANCE,
  MAX_STAKE,
  MIN_CHANCE,
  STARTING_POINTS,
  forecasters,
  forecastsFor,
  purseOf,
  winnings,
  type Forecast,
} from "@/lib/forecasts";
import { METHODS } from "@/lib/predictions";

export const metadata: Metadata = {
  title: "Forecast game",
  description:
    "A game on Pathways' predictions: stake game points on whether curators will accept what a method suggests. Separate from credit, trust and evidence.",
  alternates: { canonical: "/forecasts" },
};

const STATE_LABEL: Record<Forecast["state"], string> = {
  open: "Waiting for curators",
  right: "Accepted",
  wrong: "Not accepted",
  void: "Called off",
};

export default async function ForecastsPage() {
  const user = await getUser();
  const [mine, board] = await Promise.all([user ? forecastsFor(user.id) : Promise.resolve([]), forecasters()]);
  const purse = purseOf(mine);

  return (
    <Container className="max-w-3xl py-10">
      <Breadcrumbs items={[{ href: "/predictions", label: "Predictions" }, { label: "Forecast game" }]} />
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">Forecast game</h1>
      <p className="mt-2 text-muted">
        Pathways&apos; methods guess what might fill each gap. Here you bet on the guesses: stake game points on whether
        curators will accept a prediction as the answer. It is a game. Game points are not{" "}
        <Link className="link" href="/leaderboard">
          contributor credit
        </Link>
        , they don&apos;t show on your credit record, and nothing here is evidence or changes how much any reaction is
        trusted.
      </p>

      {user ? (
        <Card className="mt-6 flex flex-wrap gap-x-10 gap-y-4 p-5">
          <Stat value={purse.available} label="Game points free to stake" hint={`Everyone starts with ${STARTING_POINTS}`} />
          <Stat value={purse.staked} label="Riding on open forecasts" />
          <Stat value={purse.net >= 0 ? `+${purse.net}` : purse.net} label="Won so far" hint="Settled forecasts only" />
        </Card>
      ) : (
        <p className="mt-6">
          <Link className="link font-medium" href="/signin?next=/forecasts">
            Sign in
          </Link>{" "}
          to play, then pick a prediction on the{" "}
          <Link className="link" href="/predictions">
            predictions page
          </Link>
          .
        </p>
      )}

      {user && (
        <section className="mt-10">
          <h2 className="text-2xl font-semibold tracking-tight">Your forecasts</h2>
          {mine.length === 0 ? (
            <p className="mt-2 text-muted">
              None yet. Open a prediction on the{" "}
              <Link className="link" href="/predictions">
                predictions page
              </Link>{" "}
              and choose &ldquo;Forecast game&rdquo;.
            </p>
          ) : (
            <ul className="mt-4 space-y-2" data-testid="my-forecasts">
              {mine.map((f) => (
                <li key={f.id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      <span className="font-medium">{f.label}</span> for{" "}
                      {f.reaction_id ? (
                        <Link className="link" href={`/reactions/${f.reaction_id}#predictions`}>
                          {f.reaction_name ?? f.reaction_id}
                        </Link>
                      ) : (
                        f.molecule_id
                      )}
                    </span>
                    <span className={f.net > 0 ? "font-medium text-good" : f.net < 0 ? "font-medium text-red-700" : "text-muted"}>
                      {STATE_LABEL[f.state]}
                      {f.net !== 0 && ` (${f.net > 0 ? "+" : ""}${f.net})`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-faint">
                    You said {f.side}, staking {f.stake} at {Math.round(f.chance * 100)}% odds (pays{" "}
                    {winnings(f.stake, f.side, f.chance)}). Method: {METHODS[f.method]?.title ?? f.method}.
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="mt-10">
        <h2 className="text-2xl font-semibold tracking-tight">Best forecasters</h2>
        {board.length === 0 ? (
          <p className="mt-2 text-muted">Nobody has played yet.</p>
        ) : (
          <table className="mt-4 w-full text-sm">
            <thead className="text-left text-faint">
              <tr>
                <th className="py-1 font-medium">Player</th>
                <th className="py-1 text-right font-medium">Won</th>
                <th className="py-1 text-right font-medium">Right</th>
                <th className="py-1 text-right font-medium">Open</th>
              </tr>
            </thead>
            <tbody>
              {board.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-1.5">
                    <Link className="link" href={`/contributors/${encodeURIComponent(r.id)}`}>
                      {r.name}
                    </Link>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{r.net > 0 ? `+${r.net}` : r.net}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {r.right} of {r.settled}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{r.open}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section id="rules" className="mt-10 scroll-mt-24">
        <h2 className="text-2xl font-semibold tracking-tight">Rules</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-muted">
          <li>
            Everyone starts with {STARTING_POINTS} game points. A forecast stakes 1 to {MAX_STAKE} of them, at most{" "}
            {DAILY_FORECASTS} forecasts a day, one per prediction.
          </li>
          <li>
            The question is always the same: will curators accept this prediction as the answer to its gap? Only
            citation and enzyme predictions can be played, because those are what a contribution names.
          </li>
          <li>
            <strong>Right</strong> when a contribution naming the same paper or gene for the same reaction is accepted.{" "}
            <strong>Wrong</strong> when such a contribution is rejected or reverted, or when curators accept a different
            answer for the gap. A rejection of your own contribution never settles your own forecast. A revert changes
            the outcome after the fact, and your points with it.
          </li>
          <li>
            <strong>Called off</strong> (your stake comes back) when a curator decides the gap isn&apos;t one, or the
            prediction disappears in a data sync before anything settles it.
          </li>
          <li>
            Odds come from how often the method is right when it is tested against answers we already know, between{" "}
            {Math.round(MIN_CHANCE * 100)}% and {Math.round(MAX_CHANCE * 100)}%. Backing a method&apos;s first guess pays
            little when the method is usually right; spotting the one it got wrong pays well.
          </li>
          <li>
            Forecasting on a gap closes as soon as anyone files a contribution that could settle it, so nobody forecasts
            with the votes in front of them.
          </li>
          <li>
            If you have a forecast on a gap you can&apos;t vote on, accept, reject or revert contributions to it. Someone
            without a stake decides.
          </li>
          <li>
            Points only move when curators decide something real. Filing the contribution yourself is fine and is the
            point of the game: you still need someone else to accept it.
          </li>
        </ul>
      </section>
    </Container>
  );
}
