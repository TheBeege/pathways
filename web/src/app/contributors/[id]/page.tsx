import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getUser, isOrcid } from "@/lib/auth";
import { getUserProfile, listSubmissions, viewerInfo } from "@/lib/curation";
import { SubmissionList } from "@/components/submission-list";
import { RoleForm } from "@/components/moderation-controls";
import { Container, Section, Stat } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/contributors/[id]">): Promise<Metadata> {
  const u = await getUserProfile(decodeURIComponent((await params).id));
  return { title: u?.name ?? "Contributor" };
}

export default async function ContributorPage({ params }: PageProps<"/contributors/[id]">) {
  const id = decodeURIComponent((await params).id);
  const [profile, viewer] = await Promise.all([getUserProfile(id), getUser()]);
  if (!profile) notFound();
  const submissions = await listSubmissions({ userId: id, viewerId: viewer?.id });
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
        <Stat value={profile.points} label="points" />
        <Stat value={profile.rank ? `#${profile.rank}` : "–"} label="rank" />
        <Stat value={profile.accepted} label="accepted" />
        <Stat value={profile.reviews} label="reviews" />
      </div>
      <div className="mt-10">
        <Section title="Contributions" count={submissions.length}>
          <SubmissionList submissions={submissions} viewer={await viewerInfo(viewer)} />
        </Section>
      </div>
    </Container>
  );
}
