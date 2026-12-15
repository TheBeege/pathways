import type { Metadata } from "next";
import { listPathways } from "@/lib/data";
import { FACETS, PROGRESS_BANDS, type FacetSelection } from "@/lib/grouping";
import { Container } from "@/components/ui";
import { PathwayBrowser, type PathwaySort } from "@/components/pathway-browser";

export const metadata: Metadata = { title: "All pathways" };

const SORTS: PathwaySort[] = ["name", "size", "least", "most"];

export default async function PathwaysPage(props: PageProps<"/pathways">) {
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const list = (v: string | string[] | undefined) =>
    (Array.isArray(v) ? v : (v ?? "").split(","))
      .flatMap((x) => x.split(","))
      .map((x) => x.trim())
      .filter(Boolean);

  const selected: FacetSelection = {};
  for (const f of FACETS) {
    const v = list(sp[f.param]);
    if (v.length) selected[f.id] = v;
  }
  // Older links used ?show= for completeness.
  const show = one(sp.show);
  if (!selected.progress && show) {
    if (show === "incomplete") selected.progress = PROGRESS_BANDS.filter((b) => b.id !== "complete").map((b) => b.id);
    else if (PROGRESS_BANDS.some((b) => b.id === show)) selected.progress = [show];
  }
  const sort = one(sp.sort);
  const initial = {
    sort: SORTS.includes(sort as PathwaySort) ? (sort as PathwaySort) : "name",
    q: one(sp.q) ?? "",
    selected,
  } as const;
  const pathways = await listPathways();
  return (
    <Container className="py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Pathways</h1>
      <p className="mt-2 max-w-2xl text-muted">
        {pathways.filter((p) => p.kind === "metabolic").length} metabolic pathways from Human-GEM, plus transport and
        exchange. Filter by molecule type, what the pathway does, where in the cell it happens, or how complete it is;
        tick several to see any of them. The bar shows how much of each pathway has a known enzyme and mapped chemistry.
      </p>
      <PathwayBrowser pathways={pathways} initial={initial} />
    </Container>
  );
}
