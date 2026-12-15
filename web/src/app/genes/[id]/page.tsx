import Link from "next/link";
import { ReportsSection } from "@/components/reports-section";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Follow } from "@/components/follow";
import { getEnzymeKinetics, getExpression, getGene, getGeneDiseases, getXrefPathways } from "@/lib/data";
import { DiseaseList } from "@/components/disease-list";
import { EnzymeKineticsSection } from "@/components/enzyme-kinetics";
import { ReactionTable } from "@/components/reaction-table";
import { Breadcrumbs, Container, ExternalId, Section } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/genes/[id]">): Promise<Metadata> {
  const g = await getGene((await params).id);
  if (!g) return { title: "Gene not found" };
  const description = `${g.symbol ?? g.id}${g.protein_name ? ` (${g.protein_name})` : ""}: the reactions it catalyzes in human metabolism, with evidence, expression and links.`;
  return { title: g.symbol ?? g.id, description, alternates: { canonical: `/genes/${g.id}` } };
}

export default async function GenePage({ params }: PageProps<"/genes/[id]">) {
  const g = await getGene((await params).id);
  if (!g) notFound();
  const [expression, reactome, diseases, kinetics] = await Promise.all([
    getExpression(g.id),
    getXrefPathways("gene", g.id),
    getGeneDiseases([g.id]),
    getEnzymeKinetics([g.id]),
  ]);
  const top = expression.slice(0, 12);
  const max = Math.max(1, ...top.map((e) => e.ntpm));
  return (
    <Container className="py-8">
      <Breadcrumbs items={[{ label: "Genes" }, { label: g.symbol ?? g.id }]} />
      <div className="mt-4 grid gap-8 lg:grid-cols-[2fr_1fr]">
        <div>
          <div className="text-sm font-medium uppercase tracking-wide text-faint">Gene</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-3xl font-semibold tracking-tight">{g.symbol ?? g.id}</h1>
            <Follow kind="gene" id={g.id} path={`/genes/${g.id}`} />
            <a href="#report" className="text-sm text-muted hover:text-ink hover:underline">
              Report a problem
            </a>
            <Link href="/contribute/paper" className="text-sm text-muted hover:text-ink hover:underline">
              Add evidence from a paper
            </Link>
          </div>
          {(g.protein_name || g.name) && <p className="mt-1 text-lg text-muted">{g.protein_name ?? g.name}</p>}
          {g.function && (
            <div className="mt-4 max-w-3xl text-[15px] leading-7">
              <p>{g.function}</p>
              <p className="mt-1 text-xs text-faint">
                Function from{" "}
                <a className="underline" href={`https://www.uniprot.org/uniprotkb/${g.uniprot_id}`}>
                  UniProt
                </a>{" "}
                (CC BY 4.0)
              </p>
            </div>
          )}
        </div>
        <dl>
          <ExternalId label="Ensembl" id={g.id} href={`https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${g.id}`} />
          <ExternalId label="UniProt" id={g.uniprot_id} href={g.uniprot_id ? `https://www.uniprot.org/uniprotkb/${g.uniprot_id}` : undefined} />
          <ExternalId label="NCBI Gene" id={g.entrez_id} href={g.entrez_id ? `https://www.ncbi.nlm.nih.gov/gene/${g.entrez_id}` : undefined} />
        </dl>
      </div>
      {diseases.length > 0 && (
        <div className="mt-10 max-w-3xl">
          <Section title="Linked diseases" count={diseases.length} id="diseases">
            <p className="mb-3 text-sm text-muted">Changes in this gene are known to cause these diseases.</p>
            <DiseaseList diseases={diseases} />
          </Section>
        </div>
      )}
      {(top.length > 0 || reactome.length > 0) && (
        <div className="mt-10 grid gap-10 lg:grid-cols-2">
          {top.length > 0 && (
            <Section title="Where it's expressed">
              <ul className="space-y-1.5" aria-label="RNA expression by tissue, highest first">
                {top.map((e) => (
                  <li key={e.tissue} className="grid grid-cols-[9rem_1fr_4rem] items-center gap-3 text-sm">
                    <span className="truncate capitalize">{e.tissue}</span>
                    <span className="h-2.5 rounded-full bg-surface">
                      <span className="block h-2.5 rounded-full bg-accent" style={{ width: `${(e.ntpm / max) * 100}%` }} />
                    </span>
                    <span className="text-right tabular-nums text-muted">{e.ntpm.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-faint">
                RNA, nTPM, top {top.length} of {expression.length} tissues. From the{" "}
                <a className="underline" href={`https://www.proteinatlas.org/${g.id}/tissue`}>
                  Human Protein Atlas
                </a>{" "}
                (CC BY 4.0,{" "}
                <Link className="underline" href="/cite#hpa">
                  how to cite
                </Link>
                ).
              </p>
            </Section>
          )}
          {reactome.length > 0 && (
            <Section title="Also in Reactome" count={reactome.length}>
              <ul className="flex flex-wrap gap-2">
                {reactome.map((p) => (
                  <li key={p.pathway_id}>
                    <a className="inline-block rounded-md border border-line px-2.5 py-1 text-sm hover:border-accent" href={p.url ?? "#"}>
                      {p.name}
                    </a>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
      {kinetics.length > 0 && (
        <div className="mt-10 max-w-3xl">
          <EnzymeKineticsSection kinetics={kinetics} showGene={false} />
        </div>
      )}
      <div className="mt-10">
        <Section title="Reactions it catalyzes" count={g.reactions.length}>
          {g.reactions.length ? <ReactionTable reactions={g.reactions} /> : <p className="text-sm text-muted">None recorded.</p>}
        </Section>
      </div>
      <div className="mt-10 max-w-3xl">
        <ReportsSection targetKind="gene" targetId={g.id} />
      </div>
    </Container>
  );
}
