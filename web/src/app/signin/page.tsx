import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { demoCuratorsAllowed, demoSignInAllowed, getUser, orcidEnabled } from "@/lib/auth";
import { Container } from "@/components/ui";
import { DemoSignInForm } from "@/components/demo-signin-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/signin">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" ? sp.next : "/";
  const error = typeof sp.error === "string" ? sp.error : null;
  if (await getUser()) redirect(next);
  const demoAllowed = demoSignInAllowed;

  return (
    <Container className="max-w-md py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Sign in to contribute</h1>
      <p className="mt-3 text-muted">
        Browsing is open to everyone. Sign in to suggest enzymes, add citations and review other people&apos;s
        contributions. Accepted work is credited to you.
      </p>
      {error && (
        <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}
      <div className="mt-8 space-y-6">
        {orcidEnabled ? (
          <a
            href={`/auth/orcid?next=${encodeURIComponent(next)}`}
            className="flex w-full items-center justify-center gap-3 rounded-lg bg-[#a6ce39] px-4 py-3 font-semibold text-[#1e2a05] hover:brightness-95"
          >
            <OrcidMark />
            Sign in with ORCID
          </a>
        ) : !demoAllowed ? (
          <div role="status" className="rounded-lg border border-line bg-surface px-4 py-3 text-sm text-muted">
            <p className="font-medium text-ink">Sign-in is unavailable right now</p>
            <p className="mt-1">Browsing still works. Please try again later.</p>
          </div>
        ) : (
          <div className="rounded-lg border border-line bg-surface px-4 py-3 text-sm text-muted">
            <p className="font-medium text-ink">Sign in with ORCID is coming</p>
            <p className="mt-1">
              ORCID will be how researchers sign in, so contributions are tied to a real, citable identity. Until it is
              switched on, use a demo name below.
            </p>
          </div>
        )}
        {demoAllowed && <DemoSignInForm next={next} allowCurator={demoCuratorsAllowed} />}
      </div>
    </Container>
  );
}

function OrcidMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="11" cy="11" r="11" fill="#fff" />
      <text x="11" y="15.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="#a6ce39" fontFamily="Arial">
        iD
      </text>
    </svg>
  );
}
