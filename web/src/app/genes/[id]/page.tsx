import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Follow } from "@/components/follow";
import { getGene } from "@/lib/data";
import { ReactionTable } from "@/components/reaction-table";
import { Breadcrumbs, Container, ExternalId, Section } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/genes/[id]">): Promise<Metadata> {
  const g = await getGene((await params).id);
  return { title: g?.symbol ?? "Gene not found" };
}

export default async function GenePage({ params }: PageProps<"/genes/[id]">) {
  const g = await getGene((await params).id);
  if (!g) notFound();
  return (
    <Container className="py-8">
      <Breadcrumbs items={[{ label: "Genes" }, { label: g.symbol ?? g.id }]} />
      <div className="mt-4 grid gap-8 lg:grid-cols-[2fr_1fr]">
        <div>
          <div className="text-sm font-medium uppercase tracking-wide text-faint">Gene</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-3xl font-semibold tracking-tight">{g.symbol ?? g.id}</h1>
            <Follow kind="gene" id={g.id} path={`/genes/${g.id}`} />
          </div>
          {g.name && <p className="mt-1 text-lg text-muted">{g.name}</p>}
        </div>
        <dl>
          <ExternalId label="Ensembl" id={g.id} href={`https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${g.id}`} />
          <ExternalId label="UniProt" id={g.uniprot_id} href={g.uniprot_id ? `https://www.uniprot.org/uniprotkb/${g.uniprot_id}` : undefined} />
          <ExternalId label="NCBI Gene" id={g.entrez_id} href={g.entrez_id ? `https://www.ncbi.nlm.nih.gov/gene/${g.entrez_id}` : undefined} />
        </dl>
      </div>
      <div className="mt-10">
        <Section title="Reactions it catalyzes" count={g.reactions.length}>
          {g.reactions.length ? <ReactionTable reactions={g.reactions} /> : <p className="text-sm text-muted">None recorded.</p>}
        </Section>
      </div>
    </Container>
  );
}
