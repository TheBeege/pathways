import type { Metadata } from "next";
import { getFlow, type FlowDetail } from "@/lib/flow";
import { FLOW_LAYOUTS, type FlowLayout } from "@/lib/flow-label";
import { Container } from "@/components/ui";
import { FlowMap } from "@/components/flow-map";
import { MapTabs } from "@/components/map-tabs";

export const metadata: Metadata = {
  title: "How metabolism flows",
  description: "A map of which human metabolic pathways feed which, laid out so that as few lines as possible cross.",
};

export default async function FlowPage(props: PageProps<"/map/flow">) {
  const sp = await props.searchParams;
  const detail: FlowDetail = sp.links === "more" ? "more" : "backbone";
  const layout: FlowLayout = FLOW_LAYOUTS.some((l) => l.id === sp.layout) ? (sp.layout as FlowLayout) : "flat";
  const flow = await getFlow(detail, layout);
  return (
    <Container className="py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Map of human metabolism</h1>
      <MapTabs current="flow" />
      <p className="mt-4 max-w-3xl text-muted">
        Arrows run from a pathway that makes a metabolite to a pathway that uses it, so the map reads top to bottom.
        Only each pathway&apos;s strongest links are shown, and cofactors such as ATP and water are left out. Tap a
        pathway (or use Find a pathway) to see what feeds it and what it feeds; tap again to open it. The map opens
        zoomed in so names are readable: drag to move around, and use Fit to see all of it. Choose a layout with boxes to group related
        pathways; links between two boxes are then bundled into one arrow with a count.
      </p>
      <div className="mt-5">
        <FlowMap key={`${detail}:${layout}`} flow={flow} detail={detail} layout={layout} />
      </div>
    </Container>
  );
}
