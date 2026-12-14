import type { Metadata } from "next";
import { Container } from "@/components/ui";
import { OverlayTool } from "@/components/overlay-tool";

export const metadata: Metadata = {
  title: "Overlay your data",
  description: "Paste genes or metabolites, with fold changes if you have them, to color the pathway maps and find enriched pathways.",
};

export default function OverlayPage() {
  return (
    <Container className="max-w-5xl py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Overlay your data</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Paste genes or metabolites, one per line, with a value such as a log2 fold change if you have one. Pathways
        colors the maps with your data and ranks pathways by how many of your hits they contain. Your list stays in this
        browser; it isn&apos;t saved on the server.
      </p>
      <div className="mt-8">
        <OverlayTool />
      </div>
    </Container>
  );
}
