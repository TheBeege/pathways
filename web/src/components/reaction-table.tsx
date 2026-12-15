import Link from "next/link";
import type { ReactionRow } from "@/lib/data";
import { COMPARTMENT_NAMES, reactionTitle } from "@/lib/domain";
import { TrustBadge } from "./trust";
import { CheckBadge, Equation, GapBadge } from "./ui";

export function ReactionTable({ reactions }: { reactions: ReactionRow[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-surface text-xs uppercase tracking-wide text-faint">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Reaction</th>
            <th scope="col" className="px-4 py-3 font-medium">Chemistry</th>
            <th scope="col" className="px-4 py-3 font-medium">Enzyme genes</th>
            <th scope="col" className="px-4 py-3 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {reactions.map((r) => (
            <tr key={r.id} className="align-top hover:bg-surface/60">
              <td className="w-64 px-4 py-3">
                <Link href={`/reactions/${r.id}`} className="font-medium hover:text-accent hover:underline">
                  {reactionTitle(r.name, r.id, r.participants)}
                </Link>
                <div className="mt-0.5 font-mono text-xs text-faint">
                  {r.id}
                  {r.ec_codes.length > 0 && ` · EC ${r.ec_codes.join(", ")}`}
                </div>
                <div className="text-xs text-faint">
                  {[...new Set(r.participants.map((p) => p.compartment_id))]
                    .map((c) => COMPARTMENT_NAMES[c] ?? c)
                    .join(", ")}
                </div>
              </td>
              <td className="px-4 py-3">
                <Equation participants={r.participants} reversible={r.reversible} />
              </td>
              <td className="w-48 px-4 py-3">
                {r.genes.length ? (
                  <span className="flex flex-wrap gap-1">
                    {r.genes.slice(0, 6).map((g) => (
                      <Link key={g.id} href={`/genes/${g.id}`} className="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-800 hover:underline">
                        {g.symbol}
                      </Link>
                    ))}
                    {r.genes.length > 6 && <span className="text-xs text-faint">+{r.genes.length - 6}</span>}
                  </span>
                ) : (
                  <span className="text-xs text-gap-strong">none known</span>
                )}
              </td>
              <td className="w-40 px-4 py-3">
                <span className="flex flex-wrap gap-1">
                  {r.gaps.length ? r.gaps.map((g) => <GapBadge key={g} type={g} />) : <CheckBadge>Complete</CheckBadge>}
                  {r.trust && <TrustBadge trust={r.trust} short />}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
