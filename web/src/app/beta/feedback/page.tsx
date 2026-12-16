import type { Metadata } from "next";
import Link from "next/link";
import { getUser } from "@/lib/auth";
import { BetaFeedbackForm } from "@/components/beta-feedback-form";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "Beta feedback",
  description: "Tell us what worked and what didn't when you tried Pathways.",
};

export default async function BetaFeedbackPage({ searchParams }: PageProps<"/beta/feedback">) {
  const sp = await searchParams;
  const user = await getUser();
  const track = typeof sp.track === "string" ? sp.track : undefined;
  return (
    <Container className="max-w-3xl py-10">
      <div className="text-sm font-medium uppercase tracking-wide text-faint">Beta testing</div>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">How did it go?</h1>
      <p className="mt-3 text-[15px] leading-7">
        About 5 minutes. Every question is optional, so skip what doesn&apos;t apply. Haven&apos;t tried anything yet? Start
        with the{" "}
        <Link className="link" href="/beta">
          tester guide
        </Link>
        .
      </p>
      <div className="mt-8">
        <BetaFeedbackForm initialTrack={track} signedInAs={user?.name} />
      </div>
    </Container>
  );
}
