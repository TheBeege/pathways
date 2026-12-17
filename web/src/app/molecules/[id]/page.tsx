import { ReportsSection } from "@/components/reports-section";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Follow } from "@/components/follow";
import { PredictionsBlock } from "@/components/predictions";
import { predictionsForMolecule } from "@/lib/predictions";
import { seenForMolecule } from "@/lib/seen";
import { getUser } from "@/lib/auth";
import { listSubmissions, viewerInfo } from "@/lib/curation";
import { getMolecule, getXrefPathways } from "@/lib/data";
import { displayName, fullName } from "@/lib/abbreviations";
import { Structure } from "@/components/structure";
import { COMPARTMENT_NAMES, GAP_TYPES } from "@/lib/domain";
import { ContributeForm } from "@/components/contribute-form";
import { SubmissionList } from "@/components/submission-list";
import { Breadcrumbs, CompartmentTag, Container, ExternalId, GapBadge, Section } from "@/components/ui";

/** Lists longer than this are grouped by pathway. */
const GROUP_THRESHOLD = 12;

export async function generateMetadata({ params }: PageProps<"/molecules/[id]">): Promise<Metadata> {
  const m = await getMolecule((await params).id);
  if (!m) return { title: "Metabolite not found" };
  const description = `${m.name}${m.formula ? ` (${m.formula})` : ""} in human metabolism: the reactions that make and use it, where in the cell, and identifiers.`;
  return { title: m.name, description, alternates: { canonical: `/molecules/${m.id}` } };
}

export default async function MoleculePage({ params }: PageProps<"/molecules/[id]">) {
  const { id } = await params;
  const [m, user] = await Promise.all([getMolecule(id), getUser()]);
  if (!m) notFound();
  const [submissions, reactome, predictions, seenIn] = await Promise.all([
    listSubmissions({ moleculeId: id, viewerId: user?.id }),
    getXrefPathways("molecule", id),
    predictionsForMolecule(id),
    seenForMolecule(id),
  ]);
  const seenStudies = seenIn.reduce((a, h) => a + h.study_count, 0);
  const seenWhere = [...new Set(seenIn.flatMap((h) => h.components))].slice(0, 4);
  const compartments = [...new Set(m.reactions.map((r) => r.compartment_id as string))];
  const produced = m.reactions.filter((r) => r.stoichiometry > 0 || r.reversible);
  const consumed = m.reactions.filter((r) => r.stoichiometry < 0 || r.reversible);
  const shown = displayName(m.name);
  const full = fullName(m.name);
  const chebiNum = m.chebi_id?.replace(/^CHEBI:/, "");

  const rowItem = (r: (typeof m.reactions)[number], showPathway: boolean) => (
    <li key={`${r.id}-${r.compartment_id}`} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
      <Link className="font-medium hover:text-accent hover:underline" href={`/reactions/${r.id}`}>
        {/^MAR\d+$/.test(r.name) ? r.id : r.name}
      </Link>
      <span className="flex items-center gap-3">
        {showPathway && r.pathway_id && (
          <Link className="text-xs text-faint hover:underline" href={`/pathways/${r.pathway_id}`}>
            {r.pathway}
          </Link>
        )}
        <CompartmentTag id={r.compartment_id} />
      </span>
    </li>
  );

  // Short lists stay flat. Long ones (pyruvate has 60+) are grouped by pathway, collapsed, biggest group first.
  const list = (rows: typeof m.reactions) => {
    if (rows.length <= GROUP_THRESHOLD) return <ul className="divide-y divide-line rounded-xl border border-line">{rows.map((r) => rowItem(r, true))}</ul>;
    const groups = new Map<string, { name: string; pathwayId: string | null; rows: typeof rows }>();
    for (const r of rows) {
      const key = (r.pathway_id as string | null) ?? "";
      if (!groups.has(key)) groups.set(key, { name: (r.pathway as string | null) ?? "Not in a pathway", pathwayId: r.pathway_id ?? null, rows: [] });
      groups.get(key)!.rows.push(r);
    }
    const sorted = [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
    return (
      <div className="divide-y divide-line rounded-xl border border-line">
        <p className="px-4 py-2.5 text-sm text-muted">
          {rows.length} reactions in {sorted.length} pathways. Open a pathway to see its reactions.
        </p>
        {sorted.map((g) => (
          <details key={g.pathwayId ?? "none"} className="group">
            <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 px-4 py-2.5 text-sm hover:bg-surface [&::-webkit-details-marker]:hidden">
              <span className="font-medium">
                <span aria-hidden className="mr-2 inline-block text-faint transition-transform group-open:rotate-90">
                  ▸
                </span>
                {g.name}
              </span>
              <span className="text-faint">
                {g.rows.length} {g.rows.length === 1 ? "reaction" : "reactions"}
              </span>
            </summary>
            <ul className="divide-y divide-line border-t border-line bg-surface/40 pl-4">
              {g.rows.map((r) => rowItem(r, false))}
              {g.pathwayId && (
                <li className="px-4 py-2 text-xs">
                  <Link className="text-accent hover:underline" href={`/pathways/${g.pathwayId}`}>
                    Open {g.name}
                  </Link>
                </li>
              )}
            </ul>
          </details>
        ))}
      </div>
    );
  };

  return (
    <Container className="py-8">
      <Breadcrumbs items={[{ label: "Metabolites" }, { label: m.name }]} />
      <div className="mt-4 flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="text-sm font-medium uppercase tracking-wide text-faint">Metabolite</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-3xl font-semibold tracking-tight">{shown.label}</h1>
            <Follow kind="molecule" id={m.id} path={`/molecules/${m.id}`} />
            <a href="#report" className="text-sm text-muted hover:text-ink hover:underline">
              Report a problem
            </a>
            <Link href="/contribute/paper" className="text-sm text-muted hover:text-ink hover:underline">
              Add evidence from a paper
            </Link>
            <Link href={`/route?from=${m.id}`} className="text-sm text-muted hover:text-ink hover:underline">
              Find a route from here
            </Link>
          </div>
          {full && (
            <p className="mt-1 text-sm text-muted">
              {shown.label === m.name ? `Short for ${full}` : `Written “${m.name}” in Human-GEM`}
            </p>
          )}
          <p className="mt-2 text-muted">
            {m.formula && <span className="font-mono">{m.formula}</span>}
            {m.charge !== null && <span className="ml-3">charge {m.charge > 0 ? `+${m.charge}` : m.charge}</span>}
            <span className="ml-3">in {m.reactionCount.toLocaleString("en-US")} reactions</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {compartments.map((c) => (
              <CompartmentTag key={c} id={c} />
            ))}
          </div>
          {seenIn.length > 0 && (
            <p className="mt-3 text-sm text-muted">
              Seen in humans:{" "}
              {seenStudies > 0
                ? `detected in ${seenStudies} MetaboLights ${seenStudies === 1 ? "study" : "studies"}`
                : "reported in ChEBI"}
              {seenWhere.length > 0 && ` (${seenWhere.join(", ")})`}.{" "}
              <Link className="link" href="/gaps/seen">
                Molecules seen in humans that the model lacks
              </Link>
            </p>
          )}
        </div>
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-10">
          <PredictionsBlock predictions={predictions} />
          {m.deadEnds.length > 0 && (
            <Section title="Help fill this gap" id="contribute">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <GapBadge type="dead_end_metabolite" size="md" />
                <span className="text-sm text-muted">
                  in {m.deadEnds.map((c) => (COMPARTMENT_NAMES[c] ?? c).toLowerCase()).join(", ")}
                </span>
              </div>
              <p className="mb-4 text-sm text-muted">{GAP_TYPES.dead_end_metabolite.description}</p>
              <ContributeForm
                gaps={["dead_end_metabolite"]}
                moleculeId={m.id}
                compartments={m.deadEnds.map((c) => ({ id: c, name: COMPARTMENT_NAMES[c] ?? c }))}
                signedIn={!!user}
                next={`/molecules/${m.id}#contribute`}
              />
            </Section>
          )}
          <Section title="Made by" count={produced.length}>
            {list(produced)}
          </Section>
          <Section title="Used by" count={consumed.length}>
            {list(consumed)}
          </Section>
          {submissions.length > 0 && (
            <Section title="Contributions" count={submissions.length}>
              <SubmissionList submissions={submissions} viewer={await viewerInfo(user)} showTarget={false} />
            </Section>
          )}
          <ReportsSection targetKind="molecule" targetId={m.id} />
        </div>
        <aside className="space-y-8">
          <Section title="Identifiers">
            <dl>
              <ExternalId label="ChEBI" id={m.chebi_id} href={chebiNum ? `https://www.ebi.ac.uk/chebi/searchId.do?chebiId=CHEBI:${chebiNum}` : undefined} />
              <ExternalId label="HMDB" id={m.hmdb_id} href={m.hmdb_id ? `https://hmdb.ca/metabolites/${m.hmdb_id}` : undefined} />
              <ExternalId label="PubChem" id={m.pubchem_id} href={m.pubchem_id ? `https://pubchem.ncbi.nlm.nih.gov/compound/${m.pubchem_id}` : undefined} />
              <ExternalId label="MetaNetX" id={m.metanetx_id} href={m.metanetx_id ? `https://www.metanetx.org/chem_info/${m.metanetx_id}` : undefined} />
              <ExternalId label="KEGG" id={m.kegg_id} href={m.kegg_id ? `https://www.kegg.jp/entry/${m.kegg_id}` : undefined} />
              <ExternalId label="Human-GEM" id={m.id} />
            </dl>
          </Section>
          {m.smiles && (
            <Section title="Structure">
              <Structure smiles={m.smiles} name={m.name} />
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-muted">SMILES and InChI</summary>
                <p className="mt-2 break-all rounded-lg bg-surface p-3 font-mono text-muted">{m.smiles}</p>
                {m.inchi && <p className="mt-2 break-all rounded-lg bg-surface p-3 font-mono text-muted">{m.inchi}</p>}
              </details>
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
        </aside>
      </div>
    </Container>
  );
}
