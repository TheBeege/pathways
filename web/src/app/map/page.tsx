import type { Metadata } from "next";
import { getOverview } from "@/lib/data";
import { Container } from "@/components/ui";
import { OverviewMap } from "@/components/overview-map";

export const metadata: Metadata = {
  title: "Map of human metabolism",
  description: "Every metabolic pathway in Human-GEM on one map, linked by the metabolites they share, with open gaps shown.",
};

export default async function MapPage() {
  const { nodes, edges } = await getOverview();
  return (
    <Container className="py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Map of human metabolism</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Each circle is a pathway, sized by its number of reactions and colored by how complete it is. Lines join
        pathways that share metabolites (cofactors such as ATP and water are left out). Click a pathway to open it.
      </p>
      <div className="mt-6">
        <OverviewMap nodes={nodes} edges={edges} />
      </div>
    </Container>
  );
}
