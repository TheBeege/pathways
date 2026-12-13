import type { Metadata } from "next";
import { listPathways } from "@/lib/data";
import { Container } from "@/components/ui";
import { PathwayBrowser } from "@/components/pathway-browser";

export const metadata: Metadata = { title: "Pathways" };

export default async function PathwaysPage() {
  const pathways = await listPathways();
  return (
    <Container className="py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Pathways</h1>
      <p className="mt-2 max-w-2xl text-muted">
        {pathways.filter((p) => p.kind === "metabolic").length} metabolic pathways from Human-GEM, grouped by what they
        do. The bar shows how much of each pathway is free of known gaps.
      </p>
      <PathwayBrowser pathways={pathways} />
    </Container>
  );
}
