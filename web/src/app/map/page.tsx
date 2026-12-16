import type { Metadata } from "next";
import { getOverview } from "@/lib/data";
import { isGrouping, PROGRESS_FILTERS, type ProgressFilter } from "@/lib/grouping";
import { Container } from "@/components/ui";
import { OverviewMap } from "@/components/overview-map";
import { MapTabs } from "@/components/map-tabs";

export const metadata: Metadata = {
  title: "Map of human metabolism",
  description: "Every metabolic pathway in Human-GEM on one map, linked by the metabolites they share, with open gaps shown.",
};

export default async function MapPage(props: PageProps<"/map">) {
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const group = one(sp.group);
  const show = one(sp.show);
  const initial = {
    group: isGrouping(group) ? group : "process",
    progress: PROGRESS_FILTERS.some((f) => f.id === show) ? (show as ProgressFilter) : "any",
  } as const;
  const { nodes, edges } = await getOverview();
  return (
    <Container className="py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Map of human metabolism</h1>
      <MapTabs current="overview" />
      <p className="mt-4 max-w-3xl text-muted">
        Each circle is a pathway, sized by its number of reactions and colored by how complete it is. Lines join
        pathways that share metabolites (cofactors such as ATP and water are left out). Choose how to group the
        pathways, or show only those at a given completeness. Point at a circle to see its name (zoom in to see them all), and click it to open the pathway.
      </p>
      <div className="mt-6">
        <OverviewMap nodes={nodes} edges={edges} initial={initial} />
      </div>
    </Container>
  );
}
