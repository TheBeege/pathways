import type { Metadata } from "next";
import { Breadcrumbs, Container } from "@/components/ui";
import { PortfolioTool } from "@/components/portfolio-tool";

export const metadata: Metadata = { title: "Compare a portfolio with the gaps" };

export default function ComparePage() {
  return (
    <Container className="max-w-4xl py-10">
      <Breadcrumbs items={[{ href: "/landscape", label: "Funding view" }, { label: "Compare a portfolio" }]} />
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">Compare a portfolio with the gaps</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Paste what a funder, a department or a research group already covers: the genes it works on, its papers, or its
        grant abstracts. See which areas of metabolism it touches, and which poorly understood areas it leaves alone.
      </p>
      <div className="mt-8">
        <PortfolioTool />
      </div>
    </Container>
  );
}
