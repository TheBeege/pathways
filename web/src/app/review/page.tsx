import type { Metadata } from "next";
import Link from "next/link";
import { getUser } from "@/lib/auth";
import { listSubmissions } from "@/lib/curation";
import { ACCEPT_SCORE } from "@/lib/domain";
import { SubmissionList } from "@/components/submission-list";
import { Container } from "@/components/ui";

export const metadata: Metadata = { title: "Review queue" };

export default async function ReviewPage({ searchParams }: PageProps<"/review">) {
  const sp = await searchParams;
  const status = sp.status === "accepted" || sp.status === "rejected" ? sp.status : "open";
  const user = await getUser();
  const submissions = await listSubmissions({ status, viewerId: user?.id, limit: 100 });
  const tabs = [
    ["open", "Needs review"],
    ["accepted", "Accepted"],
    ["rejected", "Rejected"],
  ] as const;

  return (
    <Container className="max-w-4xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Review queue</h1>
      <p className="mt-2 text-muted">
        Check the citation, then approve or reject. A contribution is applied to the map once its score reaches{" "}
        {ACCEPT_SCORE}, and closed at −{ACCEPT_SCORE}. You can&apos;t review your own.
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
      <div className="mt-6 flex gap-2">
        {tabs.map(([s, label]) => (
          <Link
            key={s}
            href={s === "open" ? "/review" : `/review?status=${s}`}
            aria-current={status === s ? "page" : undefined}
            className={`rounded-full border px-3.5 py-1.5 text-sm ${status === s ? "border-ink bg-ink text-white" : "border-line hover:bg-surface"}`}
          >
            {label}
          </Link>
        ))}
      </div>
      <div className="mt-6">
        {submissions.length === 0 && status === "open" ? (
          <div className="rounded-xl border border-dashed border-line p-8 text-center">
            <p className="font-medium">Nothing waiting for review</p>
            <p className="mt-1 text-sm text-muted">
              Contributions show up here.{" "}
              <Link className="link" href="/gaps">
                Find a gap to work on
              </Link>
              .
            </p>
          </div>
        ) : (
          <SubmissionList submissions={submissions} viewerId={user?.id ?? null} />
        )}
      </div>
    </Container>
  );
}
