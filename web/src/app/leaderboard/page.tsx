import type { Metadata } from "next";
import Link from "next/link";
import { PERIODS, isPeriod, leaderboard, periodStart, type Period } from "@/lib/credit";
import { listPathways } from "@/lib/data";
import { CREDIT_ACTIVITIES, type CreditActivity } from "@/lib/domain";
import { isOrcid } from "@/lib/auth";
import { Container } from "@/components/ui";

export const metadata: Metadata = { title: "Leaderboard" };

function href(period: Period, pathway: string | undefined) {
  const p = new URLSearchParams();
  if (period !== "all") p.set("period", period);
  if (pathway) p.set("pathway", pathway);
  const qs = p.toString();
  return `/leaderboard${qs ? `?${qs}` : ""}`;
}

export default async function LeaderboardPage({ searchParams }: PageProps<"/leaderboard">) {
  const sp = await searchParams;
  const period: Period = isPeriod(sp.period) ? sp.period : "all";
  const pathways = (await listPathways()).filter((p) => p.reactions > 0).sort((a, b) => a.name.localeCompare(b.name));
  const pathway = typeof sp.pathway === "string" ? pathways.find((p) => p.id === sp.pathway) : undefined;
  const rows = await leaderboard({ since: periodStart(period), pathwayId: pathway?.id ?? null });
  const periodLabel = PERIODS.find((p) => p.id === period)!.label.toLowerCase();

  return (
    <Container className="max-w-3xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Leaderboard</h1>
      <p className="mt-2 text-muted">
        Points come only from work that held up: accepted contributions, fixed errors and reviews that matched the final
        decision. Harder gaps are worth more.{" "}
        <a className="link" href="#how">
          How points work
        </a>
      </p>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
        <nav aria-label="Time period" className="flex flex-wrap gap-1 rounded-lg border border-line p-1 text-sm">
          {PERIODS.map((p) => (
            <Link
              key={p.id}
              href={href(p.id, pathway?.id)}
              aria-current={p.id === period ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 ${p.id === period ? "bg-accent text-white" : "hover:bg-surface"}`}
            >
              {p.label}
            </Link>
          ))}
        </nav>
        <form action="/leaderboard" className="flex items-end gap-2 text-sm">
          {period !== "all" && <input type="hidden" name="period" value={period} />}
          <label className="flex flex-col gap-1">
            <span className="text-muted">Pathway</span>
            <select name="pathway" defaultValue={pathway?.id ?? ""} className="max-w-64 rounded-md border border-line bg-white px-2 py-1.5">
              <option value="">All pathways</option>
              {pathways.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-md border border-line px-3 py-1.5 font-medium hover:bg-surface">
            Show
          </button>
        </form>
      </div>
      {pathway && (
        <p className="mt-3 text-sm text-muted">
          Work on{" "}
          <Link className="link" href={`/pathways/${pathway.id}`}>
            {pathway.name}
          </Link>{" "}
          only.{" "}
          <Link className="link" href={href(period, undefined)}>
            Show all pathways
          </Link>
        </p>
      )}

      {rows.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-line p-8 text-center">
          <p className="font-medium">
            {period === "all" && !pathway ? "No one is on the board yet" : `No accepted work ${pathway ? "here " : ""}${period === "all" ? "yet" : periodLabel}`}
          </p>
          <p className="mt-1 text-sm text-muted">
            <Link className="link" href={pathway ? `/gaps?pathway=${encodeURIComponent(pathway.id)}&ease=good` : "/gaps?ease=good"}>
              Fill a good first gap
            </Link>{" "}
            and you&apos;ll be first once it&apos;s accepted.
          </p>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">
              Contributors ranked by points, {periodLabel}
              {pathway ? `, ${pathway.name}` : ""}
            </caption>
            <thead className="bg-surface text-xs uppercase tracking-wide text-faint">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">#</th>
                <th scope="col" className="px-4 py-3 font-medium">Contributor</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Accepted</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Confirmed reviews</th>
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
                    {isOrcid(r.id) && <span className="ml-2 text-xs text-faint">ORCID</span>}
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

      <section id="how" className="mt-12 scroll-mt-24">
        <h2 className="text-lg font-semibold tracking-tight">How points work</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wide text-faint">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Activity</th>
                <th scope="col" className="px-4 py-3 font-medium">Counts when</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(Object.keys(CREDIT_ACTIVITIES) as CreditActivity[]).map((a) => (
                <tr key={a}>
                  <td className="px-4 py-2.5">{CREDIT_ACTIVITIES[a].label}</td>
                  <td className="px-4 py-2.5 text-muted">{CREDIT_ACTIVITIES[a].when}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{CREDIT_ACTIVITIES[a].points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm text-muted">
          <li>Filing, voting and flagging earn nothing on their own. Points arrive when the work is decided.</li>
          <li>
            If a curator reverts a contribution, its points go, and so do the points of everyone who approved it. People
            who voted against it get theirs.
          </li>
          <li>A review that didn&apos;t hold up costs nothing, so disagreeing is safe. Contributor pages show review accuracy.</li>
          <li>Points are worked out from the public curation record each time, so they always match it.</li>
        </ul>
      </section>
    </Container>
  );
}
