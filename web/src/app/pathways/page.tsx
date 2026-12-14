import type { Metadata } from "next";
import { listPathways } from "@/lib/data";
import { isGrouping, PROGRESS_FILTERS, type ProgressFilter } from "@/lib/grouping";
import { Container } from "@/components/ui";
import { PathwayBrowser, type PathwaySort } from "@/components/pathway-browser";

export const metadata: Metadata = { title: "Pathways" };

const SORTS: PathwaySort[] = ["name", "size", "least", "most"];

export default async function PathwaysPage(props: PageProps<"/pathways">) {
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const group = one(sp.group);
  const sort = one(sp.sort);
  const show = one(sp.show);
  const initial = {
    group: isGrouping(group) && group !== "network" ? group : "process",
    sort: SORTS.includes(sort as PathwaySort) ? (sort as PathwaySort) : "name",
    progress: PROGRESS_FILTERS.some((f) => f.id === show) ? (show as ProgressFilter) : "any",
  } as const;
  const pathways = await listPathways();
  return (
    <Container className="py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Pathways</h1>
      <p className="mt-2 max-w-2xl text-muted">
        {pathways.filter((p) => p.kind === "metabolic").length} metabolic pathways from Human-GEM. Group them by what
        they do, by molecule type, by where they happen in the cell, or by how complete they are. The bar shows how much
        of each pathway has a known enzyme and mapped chemistry.
      </p>
      <PathwayBrowser pathways={pathways} initial={initial} />
    </Container>
  );
}
