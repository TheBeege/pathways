import type { Metadata } from "next";
import Link from "next/link";
import { leaderboard } from "@/lib/curation";
import { POINTS } from "@/lib/domain";
import { Container } from "@/components/ui";

export const metadata: Metadata = { title: "Leaderboard" };

export default async function LeaderboardPage() {
  const rows = await leaderboard();
  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Leaderboard</h1>
      <p className="mt-2 text-muted">
        {POINTS.accepted} points for each accepted contribution, {POINTS.vote} for each review.
      </p>
      {rows.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-line p-8 text-center">
          <p className="font-medium">No one is on the board yet</p>
          <p className="mt-1 text-sm text-muted">
            <Link className="link" href="/gaps">
              Fill a gap
            </Link>{" "}
            and you&apos;ll be first.
          </p>
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wide text-faint">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">#</th>
                <th scope="col" className="px-4 py-3 font-medium">Contributor</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Accepted</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Reviews</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 tabular-nums text-faint">{i + 1}</td>
                  <td className="px-4 py-3">
                    <Link className="font-medium hover:underline" href={`/contributors/${encodeURIComponent(r.id)}`}>
                      {r.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.accepted}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.reviews}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{r.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Container>
  );
}
