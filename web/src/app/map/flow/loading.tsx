import { Container } from "@/components/ui";
import { MapTabs } from "@/components/map-tabs";

/** Shown at once when the Flow tab is clicked, while the server sends the laid-out map. */
export default function FlowLoading() {
  return (
    <Container className="py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Map of human metabolism</h1>
      <MapTabs current="flow" />
      <div
        role="status"
        aria-live="polite"
        className="mt-5 flex h-[60vh] min-h-80 items-center justify-center rounded-xl border border-line text-muted"
      >
        <span className="animate-pulse">Loading the flow map…</span>
      </div>
    </Container>
  );
}
