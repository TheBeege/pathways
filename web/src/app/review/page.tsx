import type { Metadata } from "next";
import Link from "next/link";
import { getUser } from "@/lib/auth";
import { listModerationLog, listOpenFlags, listSubmissions, viewerInfo } from "@/lib/curation";
import { ACCEPT_SCORE, TRUSTED_AFTER, VOTE_WEIGHT, isCurator } from "@/lib/domain";
import { SubmissionList } from "@/components/submission-list";
import { ResolveFlagForm } from "@/components/moderation-controls";
import { Container } from "@/components/ui";
import { ReportList } from "@/components/report-list";
import { listReports, openReportCount } from "@/lib/reports";
import { listSummaryProposals, openSummaryProposalCount } from "@/lib/summaries";
import { SummaryReviewList } from "@/components/summary-review";
import { listConflicts, openConflictCount } from "@/lib/data-status";
import { ConflictList } from "@/components/conflict-list";

export const metadata: Metadata = { title: "Review queue" };

const STATUSES = ["open", "accepted", "rejected", "reverted"] as const;
const LOG_LABEL: Record<string, string> = {
  accept: "accepted",
  reject: "rejected",
  revert: "reverted",
  uphold_flag: "upheld a flag on",
  dismiss_flag: "dismissed a flag on",
  set_role: "changed the role of",
  save_layout: "saved the map layout of",
  reset_layout: "reset the map layout of",
  resolve_report: "marked fixed",
  dismiss_report: "dismissed",
  accept_summary: "accepted a summary of",
  reject_summary: "rejected a summary of",
  add_route_step: "added a main-route step to",
  remove_route_step: "took a main-route step off",
  keep_community_value: "kept the community value over upstream on",
  take_upstream_value: "took upstream's version of",
};
/** Log entries whose note names a pathway (optionally "pathway:reaction"). */
const PATHWAY_ACTIONS = new Set(["save_layout", "reset_layout", "accept_summary", "reject_summary", "add_route_step", "remove_route_step"]);

export default async function ReviewPage({ searchParams }: PageProps<"/review">) {
  const sp = await searchParams;
  const user = await getUser();
  const curator = isCurator(user?.role);
  const tab =
    sp.tab === "reports" || sp.tab === "summaries" || sp.tab === "conflicts"
      ? sp.tab
      : curator && (sp.tab === "flags" || sp.tab === "log")
        ? sp.tab
        : (STATUSES as readonly string[]).includes(String(sp.status))
          ? String(sp.status)
          : "open";
  const [viewer, openReports, openSummaries, openConflicts] = await Promise.all([
    viewerInfo(user),
    openReportCount(),
    openSummaryProposalCount(),
    openConflictCount(),
  ]);
  const single = Number.isSafeInteger(Number(sp.id)) && Number(sp.id) > 0 ? Number(sp.id) : null;
  const origin = sp.origin === "literature" || sp.origin === "database" ? sp.origin : undefined;
  const tabs: [string, string, string][] = [
    ["open", "Needs review", "/review"],
    ["accepted", "Accepted", "/review?status=accepted"],
    ["rejected", "Rejected", "/review?status=rejected"],
    ["reverted", "Reverted", "/review?status=reverted"],
    ["reports", `Problem reports${openReports ? ` (${openReports})` : ""}`, "/review?tab=reports"],
    ["summaries", `Summaries${openSummaries ? ` (${openSummaries})` : ""}`, "/review?tab=summaries"],
    ["conflicts", `Sync conflicts${openConflicts ? ` (${openConflicts})` : ""}`, "/review?tab=conflicts"],
  ];
  if (curator) {
    tabs.push(["flags", "Flags", "/review?tab=flags"], ["log", "Moderation log", "/review?tab=log"]);
  }

  return (
    <Container className="max-w-4xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Review queue</h1>
      <p className="mt-2 text-muted">
        Check the citation, then approve or reject. A contribution is applied to the map once its score reaches{" "}
        {ACCEPT_SCORE}, and closed at −{ACCEPT_SCORE}. A review counts {VOTE_WEIGHT.member}, or {VOTE_WEIGHT.trusted} from
        contributors with {TRUSTED_AFTER}+ accepted contributions, or {VOTE_WEIGHT.curator} from a curator. You can&apos;t
        review your own.
        {!user && (
          <>
            {" "}
            <Link className="link" href="/signin?next=/review">
              Sign in
            </Link>{" "}
            to review.
          </>
        )}
      </p>
      {curator && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You&apos;re a curator: you can accept, reject or revert directly, and you handle flags.
        </p>
      )}
      <nav aria-label="Review sections" className="mt-6 flex flex-wrap gap-2">
        {tabs.map(([key, label, href]) => (
          <Link
            key={key}
            href={href}
            aria-current={!single && tab === key ? "page" : undefined}
            className={`rounded-full border px-3.5 py-1.5 text-sm ${!single && tab === key ? "border-ink bg-ink text-white" : "border-line hover:bg-surface"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="mt-6">
        {single ? (
          <>
            <SingleSubmission id={single} viewer={viewer} />
            <p className="mt-4 text-sm">
              <Link className="link" href="/review">
                Back to the review queue
              </Link>
            </p>
          </>
        ) : tab === "flags" ? (
          <FlagQueue viewer={viewer} />
        ) : tab === "log" ? (
          <ModerationLog />
        ) : tab === "reports" ? (
          <ReportQueue curator={curator} closed={sp.closed === "1"} />
        ) : tab === "summaries" ? (
          <SummaryQueue curator={curator} closed={sp.closed === "1"} />
        ) : tab === "conflicts" ? (
          <ConflictQueue curator={curator} closed={sp.closed === "1"} />
        ) : (
          <>
            {tab === "open" && (
              <p className="mb-4 text-sm">
                {origin ? (
                  <Link className="link" href="/review">
                    Show all contributions
                  </Link>
                ) : (
                  <Link className="link" href="/review?origin=literature">
                    Show only machine-suggested ones (from the literature crawler)
                  </Link>
                )}
              </p>
            )}
            <StatusList status={tab} viewer={viewer} origin={origin} />
          </>
        )}
      </div>
    </Container>
  );
}

async function StatusList({
  status,
  viewer,
  origin,
}: {
  status: string;
  viewer: Awaited<ReturnType<typeof viewerInfo>>;
  origin?: "literature" | "database";
}) {
  const submissions = await listSubmissions({ status, viewerId: viewer?.id, origin, limit: 100 });
  if (submissions.length === 0 && status === "open") {
    return (
      <div className="rounded-xl border border-dashed border-line p-8 text-center">
        <p className="font-medium">Nothing waiting for review</p>
        <p className="mt-1 text-sm text-muted">
          Contributions show up here.{" "}
          <Link className="link" href="/gaps?good=1">
            Find a good first gap
          </Link>
          .
        </p>
      </div>
    );
  }
  return <SubmissionList submissions={submissions} viewer={viewer} />;
}

async function SingleSubmission({ id, viewer }: { id: number; viewer: Awaited<ReturnType<typeof viewerInfo>> }) {
  const submissions = await listSubmissions({ id, viewerId: viewer?.id });
  if (!submissions.length) return <p className="text-sm text-muted">That contribution doesn&apos;t exist.</p>;
  return <SubmissionList submissions={submissions} viewer={viewer} />;
}

async function FlagQueue({ viewer }: { viewer: Awaited<ReturnType<typeof viewerInfo>> }) {
  const [flags, submissions] = await Promise.all([
    listOpenFlags(),
    listSubmissions({ flagged: true, viewerId: viewer?.id, limit: 100 }),
  ]);
  if (!flags.length) return <p className="text-sm text-muted">No open flags.</p>;
  return (
    <ul className="space-y-6">
      {submissions.map((s) => (
        <li key={s.id} className="space-y-3">
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50/40 p-4">
            {flags
              .filter((f) => f.submission_id === s.id)
              .map((f) => (
                <div key={f.id} className="flex flex-wrap items-start justify-between gap-3">
                  <p className="text-sm">
                    <span className="font-medium">{f.user_name}</span> flagged this: {f.reason}
                  </p>
                  <ResolveFlagForm flagId={f.id} />
                </div>
              ))}
          </div>
          <SubmissionList submissions={[s]} viewer={viewer} />
        </li>
      ))}
    </ul>
  );
}

async function ModerationLog() {
  const log = await listModerationLog();
  if (!log.length) return <p className="text-sm text-muted">No moderation actions yet.</p>;
  return (
    <ol className="divide-y divide-line rounded-xl border border-line">
      {log.map((l) => (
        <li key={l.id} className="px-4 py-3 text-sm">
          <span className="font-medium">{l.actor_name ?? "Someone"}</span> {LOG_LABEL[l.action] ?? l.action}{" "}
          {l.submission_id ? (
            <Link className="link" href={`/review?id=${l.submission_id}`}>
              contribution #{l.submission_id}
            </Link>
          ) : l.report_id ? (
            <Link className="link" href="/review?tab=reports&closed=1">
              problem report #{l.report_id}
            </Link>
          ) : l.target_user_id ? (
            <Link className="link" href={`/contributors/${encodeURIComponent(l.target_user_id)}`}>
              {l.target_name}
            </Link>
          ) : PATHWAY_ACTIONS.has(l.action) && l.note ? (
            <Link className="link" href={`/pathways/${l.note.split(":")[0]}`}>
              {l.note.replace(":", ", reaction ")}
            </Link>
          ) : null}
          {l.note && !PATHWAY_ACTIONS.has(l.action) && <span className="text-muted"> · {l.note}</span>}
          <span className="block text-xs text-faint">{new Date(l.created_at).toLocaleString("en-US")}</span>
        </li>
      ))}
    </ol>
  );
}

async function ReportQueue({ curator, closed }: { curator: boolean; closed: boolean }) {
  const reports = await listReports({ status: closed ? "closed" : "open", limit: 200 });
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Problems people reported on reactions, metabolites and genes.{" "}
        {curator ? "Fix the data, then mark the report fixed, or dismiss it with a note." : "Curators close these."}{" "}
        <Link className="link" href={closed ? "/review?tab=reports" : "/review?tab=reports&closed=1"}>
          {closed ? "Show open reports" : "Show closed reports"}
        </Link>
      </p>
      {reports.length ? (
        <ReportList reports={reports} curator={curator} showTarget />
      ) : (
        <p className="text-sm text-muted">{closed ? "No closed reports yet." : "No open problem reports."}</p>
      )}
    </>
  );
}

async function SummaryQueue({ curator, closed }: { curator: boolean; closed: boolean }) {
  const proposals = await listSummaryProposals({ status: closed ? "closed" : "open", limit: 200 });
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Plain-language pathway summaries written by contributors.{" "}
        {curator ? "Check the facts and the wording, then accept or reject." : "Curators review these."}{" "}
        <Link className="link" href={closed ? "/review?tab=summaries" : "/review?tab=summaries&closed=1"}>
          {closed ? "Show waiting summaries" : "Show reviewed summaries"}
        </Link>
      </p>
      {proposals.length ? (
        <SummaryReviewList proposals={proposals} curator={curator} />
      ) : (
        <p className="text-sm text-muted">{closed ? "No reviewed summaries yet." : "No summaries waiting for review."}</p>
      )}
    </>
  );
}

async function ConflictQueue({ curator, closed }: { curator: boolean; closed: boolean }) {
  const conflicts = await listConflicts(closed ? "closed" : "open", 200);
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Things a data sync found and didn&apos;t decide on its own: a community edit to a field that the upstream source has
        since changed, or an entry the source dropped that has community work on it. Until a curator decides, the
        upstream value shows and dropped entries stay.{" "}
        <Link className="link" href="/data">
          How syncing works
        </Link>
        {" · "}
        <Link className="link" href={closed ? "/review?tab=conflicts" : "/review?tab=conflicts&closed=1"}>
          {closed ? "Show open conflicts" : "Show settled conflicts"}
        </Link>
      </p>
      {conflicts.length ? (
        <ConflictList conflicts={conflicts} curator={curator} />
      ) : (
        <p className="text-sm text-muted">{closed ? "No settled conflicts yet." : "No sync conflicts. Every sync so far agreed with community edits."}</p>
      )}
    </>
  );
}
