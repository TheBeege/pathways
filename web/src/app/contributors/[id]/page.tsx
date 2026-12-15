import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getUser, isOrcid } from "@/lib/auth";
import { getUserProfile, listSubmissions, viewerInfo } from "@/lib/curation";
import { breakdown, creditEvents, leaderboard, milestones, pathwaysWorkedOn, reviewRecord } from "@/lib/credit";
import { listPathways } from "@/lib/data";
import { query } from "@/lib/db";
import { CREDIT_ACTIVITIES } from "@/lib/domain";
import { SubmissionList } from "@/components/submission-list";
import { RoleForm } from "@/components/moderation-controls";
import { Container, Section, Stat } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/contributors/[id]">): Promise<Metadata> {
  const u = await getUserProfile(decodeURIComponent((await params).id));
  return { title: u?.name ?? "Contributor" };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

export default async function ContributorPage({ params }: PageProps<"/contributors/[id]">) {
  const id = decodeURIComponent((await params).id);
  const [profile, viewer] = await Promise.all([getUserProfile(id), getUser()]);
  if (!profile) notFound();
  const own = viewer?.id === id;
  const [submissions, events, board, record, worked] = await Promise.all([
    listSubmissions({ userId: id, viewerId: viewer?.id }),
    creditEvents({ userId: id }),
    leaderboard({ limit: 10000 }),
    reviewRecord(query, id),
    own ? pathwaysWorkedOn(id) : Promise.resolve([]),
  ]);
  const earned = (await milestones(id, events)).filter((m) => m.earned);
  const points = events.reduce((s, e) => s + e.points, 0);
  const rank = board.findIndex((r) => r.id === id);
  const parts = breakdown(events);
  const accepted = submissions.filter((s) => s.status === "accepted").length;

  // On your own page: what's still open in the pathways you've already worked on.
  let nextUp: { id: string; name: string; gapReactions: number }[] = [];
  if (worked.length) {
    const all = new Map((await listPathways()).map((p) => [p.id, p]));
    nextUp = worked
      .map((w) => ({ id: w.id, name: w.name, gapReactions: all.get(w.id)?.anyGapReactions ?? 0 }))
      .filter((w) => w.gapReactions > 0);
  }

  return (
    <Container className="max-w-4xl py-10">
      <div className="text-sm font-medium uppercase tracking-wide text-faint">Contributor</div>
      <h1 className="mt-1 flex flex-wrap items-center gap-3 text-3xl font-semibold tracking-tight">
        {profile.name}
        {profile.role !== "member" && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${profile.role === "banned" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}
          >
            {profile.role}
          </span>
        )}
      </h1>
      <p className="mt-1 text-sm text-muted">
        {isOrcid(profile.id) ? (
          <a className="link" href={`https://orcid.org/${profile.id}`}>
            ORCID {profile.id}
          </a>
        ) : (
          "Demo account"
        )}
      </p>
      {viewer?.role === "admin" && viewer.id !== profile.id && (
        <div className="mt-4 rounded-lg border border-line p-3">
          <RoleForm userId={profile.id} role={profile.role} />
        </div>
      )}
      <div className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat value={points} label="points" />
        <Stat value={rank >= 0 ? `#${rank + 1}` : "–"} label="rank, all time" />
        <Stat value={accepted} label="accepted contributions" />
        <Stat
          value={record.decided ? `${Math.round((record.confirmed / record.decided) * 100)}%` : "–"}
          label={record.decided ? `of ${record.decided} decided reviews confirmed` : "review accuracy"}
        />
      </div>

      {nextUp.length > 0 && (
        <div className="mt-8 rounded-xl border border-line bg-surface/60 p-4" data-testid="next-up">
          <h2 className="font-semibold">Pick up where you left off</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {nextUp.map((p) => (
              <li key={p.id}>
                <Link className="link font-medium" href={`/gaps?pathway=${encodeURIComponent(p.id)}`}>
                  {p.name}
                </Link>
                <span className="text-muted">
                  {" "}
                  has {p.gapReactions} {p.gapReactions === 1 ? "reaction" : "reactions"} with open gaps
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-10 grid gap-10 md:grid-cols-2">
        <Section title="Milestones" count={earned.length} id="milestones">
          {earned.length === 0 ? (
            <p className="text-sm text-muted">
              None yet. The first one comes with the first accepted contribution.{" "}
              <Link className="link" href="/gaps?ease=good">
                Good first gaps
              </Link>
            </p>
          ) : (
            <ul className="space-y-3 text-sm">
              {earned.map((m) => (
                <li key={m.id} className="border-l-2 border-accent pl-3">
                  <div className="font-medium">{m.title}</div>
                  <div className="text-muted">
                    {m.criterion}
                    {m.detail ? `: ${m.detail}` : ""}
                    {m.at && (
                      <>
                        {" "}
                        · <time dateTime={m.at}>{formatDate(m.at)}</time>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section
          title="Where the points come from"
          id="points"
          action={
            <span className="text-sm">
              Credit record:{" "}
              <a className="link" href={`/api/contributors/${encodeURIComponent(id)}/credit?format=csv`} download>
                CSV
              </a>{" "}
              <a className="link" href={`/api/contributors/${encodeURIComponent(id)}/credit`}>
                JSON
              </a>
            </span>
          }
        >
          {parts.length === 0 ? (
            <p className="text-sm text-muted">
              No points yet. They arrive when work is accepted or a review is confirmed.{" "}
              <Link className="link" href="/leaderboard#how">
                How points work
              </Link>
            </p>
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">Points by activity</caption>
              <tbody className="divide-y divide-line">
                {parts.map((b) => (
                  <tr key={b.activity}>
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      {CREDIT_ACTIVITIES[b.activity].label}
                    </th>
                    <td className="py-2 pr-3 text-right tabular-nums text-muted">×{b.count}</td>
                    <td className="py-2 text-right font-medium tabular-nums">{b.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {record.pending > 0 && (
            <p className="mt-2 text-xs text-muted">
              {record.pending} {record.pending === 1 ? "review is" : "reviews are"} on work still being decided.
            </p>
          )}
        </Section>
      </div>

      <div className="mt-10">
        <Section title="Contributions" count={submissions.length}>
          <SubmissionList submissions={submissions} viewer={await viewerInfo(viewer)} />
        </Section>
      </div>
    </Container>
  );
}
