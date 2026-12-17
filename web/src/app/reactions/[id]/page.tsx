import { ReportsSection } from "@/components/reports-section";
import { ChangeHistory } from "@/components/change-history";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CiteThis } from "@/components/cite-this";
import { Follow } from "@/components/follow";
import { dataVersion } from "@/lib/export";
import { siteUrl } from "@/lib/site";
import { getUser } from "@/lib/auth";
import { listSubmissions, viewerInfo } from "@/lib/curation";
import { getGeneDiseases, getReaction } from "@/lib/data";
import { predictionsForReaction } from "@/lib/predictions";
import { forecastInfo } from "@/lib/forecasts";
import { CONDITIONS, asEnergy, energyForReaction, readsAs } from "@/lib/thermodynamics";
import { DiseaseList } from "@/components/disease-list";
import { GAP_TYPES, citationUrl, isCurrency, reactionLocation, reactionTitle } from "@/lib/domain";
import { ContributeForm } from "@/components/contribute-form";
import { GapQuality } from "@/components/gap-quality";
import { PredictionsBlock } from "@/components/predictions";
import { EnzymeKineticsSection } from "@/components/enzyme-kinetics";
import { SubmissionList } from "@/components/submission-list";
import { TrustBadge, TrustLine } from "@/components/trust";
import { EVIDENCE_TYPES, type EvidenceType } from "@/lib/trust";
import { Breadcrumbs, Card, CheckBadge, CompartmentBadge, Container, Equation, ExternalId, GapBadge, ReactionLocation, Section } from "@/components/ui";
import type { SameReaction } from "@/lib/data";

export async function generateMetadata({ params }: PageProps<"/reactions/[id]">): Promise<Metadata> {
  const r = await getReaction((await params).id);
  if (!r) return { title: "Reaction not found" };
  const title = reactionTitle(r.name, r.id, r.participants);
  return {
    title,
    description: `${title} (${r.id}) in human metabolism: equation, enzymes, evidence${r.gaps.length ? " and what's still unknown" : ""}.`,
    alternates: { canonical: `/reactions/${r.id}` },
  };
}

export default async function ReactionPage({ params }: PageProps<"/reactions/[id]">) {
  const { id } = await params;
  const [r, user, version] = await Promise.all([getReaction(id), getUser(), dataVersion()]);
  if (!r) notFound();
  const [submissions, diseases, predictions, energy] = await Promise.all([
    listSubmissions({ reactionId: id, viewerId: user?.id }),
    getGeneDiseases(r.geneClaims.map((g) => g.id as string)),
    predictionsForReaction(id),
    energyForReaction(id),
  ]);
  const forecast = { info: await forecastInfo(predictions, user), signedIn: !!user };
  const title = reactionTitle(r.name, r.id, r.participants);
  const pathway = r.pathways.find((p) => p.kind === "metabolic") ?? r.pathways[0];
  const rheaNum = r.rhea_id?.replace(/^RHEA:/, "");

  return (
    <Container className="py-8">
      <Breadcrumbs
        items={[
          { href: "/pathways", label: "Pathways" },
          ...(pathway ? [{ href: `/pathways/${pathway.id}`, label: pathway.name as string }] : []),
          { label: r.id },
        ]}
      />
      <div className="mt-4">
        <div className="text-sm font-medium uppercase tracking-wide text-faint">Reaction</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
            <Follow kind="reaction" id={r.id} path={`/reactions/${r.id}`} />
            <a href="#report" className="text-sm text-muted hover:text-ink hover:underline">
              Report a problem
            </a>
            <Link href={`/contribute/paper?add=${r.id}`} className="text-sm text-muted hover:text-ink hover:underline">
              Add evidence from a paper
            </Link>
          </div>
        {title !== r.name && r.name !== r.id && <p className="mt-1 text-muted">{r.name}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {r.gaps.length ? r.gaps.map((g) => <GapBadge key={g} type={g} size="md" />) : <CheckBadge>No open gaps</CheckBadge>}
          {r.trust && (
            <a href="#evidence" className="rounded-full hover:opacity-80">
              <TrustBadge trust={r.trust} size="md" />
            </a>
          )}
          {r.spontaneous && <span className="rounded-full bg-surface px-2.5 py-1 text-sm text-muted">Spontaneous</span>}
        </div>
      </div>

      <Card className="mt-6 p-5">
        <HappensIn participants={r.participants} />
        <div className="mt-3 text-base">
          <Equation participants={r.participants} reversible={r.reversible} />
        </div>
        <p className="mt-3 text-xs text-faint">
          {r.reversible ? "Reversible" : "Irreversible"}. Cofactors such as ATP and water are shown in grey. Subscripts mark
          compartments when the reaction crosses them.
        </p>
        {energy && (
          <div className="mt-4 border-t border-line pt-3 text-sm">
            <span className="font-medium">Energy</span>{" "}
            <span title={`\u0394rG'\u00b0 ${asEnergy(energy.dg_prime, energy.uncertainty)} at standard concentrations`}>
              {asEnergy(energy.dg_physiological)} at 1 mM
            </span>{" "}
            <span className="text-muted">({asEnergy(energy.dg_prime, energy.uncertainty)} at 1 M)</span>
            <p className="mt-1 text-xs text-faint">
              {readsAs(energy, r.reversible)} Estimated by{" "}
              <a className="link" href="https://equilibrator.weizmann.ac.il" target="_blank" rel="noreferrer">
                eQuilibrator
              </a>{" "}
              from the reaction\u2019s component groups at {CONDITIONS}, not measured for this reaction. It is not
              evidence and closes no gap.
            </p>
          </div>
        )}
      </Card>

      <div className="mt-10 grid gap-10 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-10">
          <GapQuality
            reaction={{
              id: r.id,
              name: r.name,
              title,
              reversible: r.reversible,
              participants: r.participants,
              gaps: r.gaps,
              gene_rule: r.gene_rule ?? null,
              geneClaims: r.geneClaims,
            }}
          />
          <PredictionsBlock predictions={predictions} forecast={forecast} />
          {r.gaps.length > 0 && (
            <Section title="Help fill this gap" id="contribute">
              <div className="mb-4 space-y-2">
                {r.gaps.map((g) => (
                  <p key={g} className="text-sm text-muted">
                    <span className="font-medium text-gap-strong">{GAP_TYPES[g].label}.</span> {GAP_TYPES[g].description}
                  </p>
                ))}
              </div>
              <LookupLinks
                ec={r.ec_codes}
                genes={r.geneClaims.map((g) => g.symbol as string).filter(Boolean)}
                substrates={r.participants.filter((p) => p.stoichiometry < 0).map((p) => p.name)}
                products={r.participants.filter((p) => p.stoichiometry > 0).map((p) => p.name)}
              />
              <ContributeForm gaps={r.gaps} reactionId={r.id} signedIn={!!user} next={`/reactions/${r.id}#contribute`} />
            </Section>
          )}

          <Section title="Enzyme genes" count={r.geneClaims.length}>
            {r.geneClaims.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {r.geneClaims.map((g) => (
                  <li key={g.id}>
                    <Link href={`/genes/${g.id}`} className="block rounded-lg border border-line px-3 py-2 hover:border-accent">
                      <span className="font-medium">{g.symbol}</span>
                      <span className="ml-2 text-sm text-muted">{g.name}</span>
                      {g.source_id === "community" && (
                        <span className="ml-2 rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent-strong">community</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No enzyme is known for this reaction.</p>
            )}
            {r.gene_rule && (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-muted">Gene rule from the model</summary>
                <p className="mt-2 break-words font-mono text-xs text-muted">{r.gene_rule}</p>
              </details>
            )}
          </Section>

          <SameElsewhere reactions={r.elsewhere} />

          {diseases.length > 0 && (
            <Section title="Diseases linked to its enzymes" count={diseases.length} id="diseases">
              <p className="mb-3 text-sm text-muted">
                Changes in these enzyme genes are known to cause these diseases. The reaction may or may not be the cause.
              </p>
              <DiseaseList diseases={diseases} showGenes />
            </Section>
          )}

          <EnzymeKineticsSection kinetics={r.kinetics} participants={r.participants.map((p) => p.name)} />

          <Section title="Evidence" count={r.evidence.length} id="evidence">
            {r.trust && <TrustLine trust={r.trust} />}
            <p className="mb-3 text-sm text-muted">
              Know a paper about this reaction?{" "}
              <Link className="link" href={`/contribute/paper?add=${encodeURIComponent(r.id)}`}>
                Add evidence from a paper
              </Link>
            </p>
            {r.evidence.length ? (
              <>
                {!r.trust && <EvidenceSummary evidence={r.evidence} />}
                <ul className="space-y-3 text-sm">
                  {r.evidence.map((e) => (
                    <li key={`${e.kind}-${e.ref}-${e.predicate}`}>
                      <a className="link font-medium" href={citationUrl(e.kind, e.ref)} target="_blank" rel="noreferrer">
                        {e.publication?.title ??
                          (e.kind === "pmid" ? `PMID ${e.ref}` : e.kind === "doi" ? `doi:${e.ref}` : e.ref)}
                      </a>
                      {e.publication && (
                        <p className="mt-0.5 text-muted">
                          {[e.publication.authors, e.publication.year && `(${e.publication.year})`, e.publication.journal]
                            .filter(Boolean)
                            .join(" ")}
                          {(e.publication.species as string[]).map((sp) => (
                            <span
                              key={sp}
                              className={`ml-2 rounded px-1.5 py-0.5 text-xs ${sp === "human" ? "bg-accent-soft text-accent-strong" : "bg-surface text-muted"}`}
                            >
                              {sp}
                            </span>
                          ))}
                        </p>
                      )}
                      {e.evidence_type && (
                        <p className="mt-1">
                          <EvidenceTypeTag type={e.evidence_type as EvidenceType} />
                        </p>
                      )}
                      <p className="mt-0.5 text-xs text-faint">
                        {e.predicate === "catalyzed_by" ? `Supports ${e.gene_symbol} as the enzyme` : "Supports the reaction"}{" "}
                        · from {e.source_name}
                        {e.publication && ` · PMID ${e.ref}`}
                      </p>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-muted">No citations yet.</p>
            )}
          </Section>

          <Section title="Contributions" count={submissions.length}>
            <SubmissionList submissions={submissions} viewer={await viewerInfo(user)} showTarget={false} />
          </Section>

          <ReportsSection targetKind="reaction" targetId={r.id} />
        </div>

        <aside className="space-y-8">
          <Section title="Pathways">
            <ul className="space-y-1 text-sm">
              {r.pathways.map((p) => (
                <li key={p.id}>
                  <Link className="link" href={`/pathways/${p.id}`}>
                    {p.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Identifiers">
            <dl>
              <ExternalId label="Human-GEM" id={r.id} />
              <ExternalId label="Rhea" id={r.rhea_id} href={rheaNum ? `https://www.rhea-db.org/rhea/${rheaNum}` : undefined} />
              {r.ec_codes.map((ec) => (
                <ExternalId key={ec} label="EC" id={ec} href={`https://enzyme.expasy.org/EC/${ec}`} />
              ))}
              <ExternalId label="Reactome" id={r.reactome_id} href={r.reactome_id ? `https://reactome.org/content/detail/${r.reactome_id}` : undefined} />
              <ExternalId label="MetaNetX" id={r.metanetx_id} href={r.metanetx_id ? `https://www.metanetx.org/equa_info/${r.metanetx_id}` : undefined} />
              <ExternalId label="BiGG" id={r.bigg_id} href={r.bigg_id ? `http://bigg.ucsd.edu/universal/reactions/${r.bigg_id}` : undefined} />
              <ExternalId label="KEGG" id={r.kegg_id} href={r.kegg_id ? `https://www.kegg.jp/entry/${r.kegg_id}` : undefined} />
            </dl>
          </Section>
          <ChangeHistory kind="reaction" id={r.id} />
          <Section title="Cite this reaction" id="cite">
            <CiteThis target={{ kind: "reaction", name: title, id: r.id, url: `${siteUrl()}/reactions/${r.id}`, version: version.label }} />
          </Section>
          <p className="text-xs text-faint">
            <Link className="hover:underline" href={`/api/reactions/${r.id}`}>
              This reaction as JSON
            </Link>
          </p>
        </aside>
      </div>
    </Container>
  );
}

/** One-click searches in the databases where the answer usually is. */
function LookupLinks({ ec, genes, substrates, products }: { ec: string[]; genes: string[]; substrates: string[]; products: string[] }) {
  const main = (names: string[]) => names.filter((n) => !isCurrency(n)).slice(0, 2);
  const chem = [...main(substrates), ...main(products)];
  const links: [string, string][] = [];
  for (const e of ec.slice(0, 2)) {
    links.push([`UniProt: human enzymes with EC ${e}`, `https://www.uniprot.org/uniprotkb?query=${encodeURIComponent(`ec:${e} AND organism_id:9606`)}`]);
    links.push([`Rhea: reactions with EC ${e}`, `https://www.rhea-db.org/rhea?query=${encodeURIComponent(`ec:${e}`)}`]);
  }
  if (chem.length) {
    links.push([`Rhea: ${chem.join(" + ")}`, `https://www.rhea-db.org/rhea?query=${encodeURIComponent(chem.map((c) => `"${c}"`).join(" "))}`]);
  }
  const lit = [...genes.slice(0, 2), ...chem.slice(0, 2)];
  if (lit.length) {
    links.push([
      `Europe PMC: ${lit.join(", ")}`,
      `https://europepmc.org/search?query=${encodeURIComponent(lit.map((t) => `"${t}"`).join(" AND ") + " AND (human OR \"homo sapiens\")")}`,
    ]);
  }
  if (!links.length) return null;
  return (
    <div className="mb-4 rounded-lg bg-surface px-4 py-3 text-sm">
      <p className="font-medium">Where to look</p>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        {links.map(([label, href]) => (
          <li key={href}>
            <a className="link" href={href} target="_blank" rel="noreferrer">
              {label} ↗
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-faint">
        Not sure what counts as evidence? See the{" "}
        <Link className="underline" href="/guide">
          contributor guide
        </Link>
        .
      </p>
    </div>
  );
}

/** One line on what the cited papers studied, from PubMed's MeSH indexing. */
function EvidenceSummary({ evidence }: { evidence: { publication?: { species: string[]; is_review: boolean } | null }[] }) {
  const known = evidence.filter((e) => e.publication);
  if (!known.length) return null;
  const human = known.filter((e) => e.publication!.species.includes("human")).length;
  const reviews = known.filter((e) => e.publication!.is_review).length;
  return (
    <p className="mb-3 text-sm text-muted">
      {human} of {known.length} papers studied humans
      {reviews ? `, and ${reviews} ${reviews === 1 ? "is a review" : "are reviews"}` : ""}. Species tags come from
      PubMed&apos;s subject indexing (MeSH), so they say what a paper studied, not how strong its evidence is.
    </p>
  );
}

/** What kind of evidence one citation is, with its Evidence & Conclusion Ontology term. */
function EvidenceTypeTag({ type }: { type: EvidenceType }) {
  const t = EVIDENCE_TYPES[type];
  const strong = type === "human";
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-xs ${strong ? "bg-green-50 text-green-800" : "bg-surface text-muted"}`}
      title={t.eco ? `Evidence & Conclusion Ontology term ${t.eco}` : "PubMed doesn't say what this paper studied, or we haven't fetched its details yet"}
    >
      {t.label}
      {t.eco && <span className="ml-1 font-mono text-[11px] opacity-80">{t.eco}</span>}
    </span>
  );
}

function HappensIn({ participants }: { participants: Parameters<typeof reactionLocation>[0] }) {
  const { compartments, moves } = reactionLocation(participants);
  if (!compartments.length) return null;
  if (moves.length) {
    return (
      <div className="space-y-1.5 text-sm" data-testid="happens-in">
        {moves.map((m) => (
          <p key={`${m.from}-${m.to}`} className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted">Moves {m.names.slice(0, 3).join(", ")}
              {m.names.length > 3 ? ` and ${m.names.length - 3} more` : ""} from</span>
            <CompartmentBadge id={m.from} size="md" />
            <span className="text-muted">to</span>
            <CompartmentBadge id={m.to} size="md" />
          </p>
        ))}
      </div>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="happens-in">
      <span className="text-muted">Happens in</span>
      {compartments.map((c) => (
        <CompartmentBadge key={c} id={c} size="md" />
      ))}
    </p>
  );
}

const MATCH_NOTE: Record<SameReaction["match"], string> = {
  same: "",
  reversed: "written the other way round",
  rhea: "same Rhea reaction and EC number",
};

function SameElsewhere({ reactions }: { reactions: SameReaction[] }) {
  if (!reactions.length) return null;
  return (
    <Section title="Same reaction elsewhere in the cell" count={reactions.length} id="elsewhere">
      <p className="mb-3 text-sm text-muted">
        Cells often run the same chemistry in more than one place, for example in the cytosol and inside mitochondria.
        The model lists each place as its own reaction, so these are not duplicates.
      </p>
      <ul className="space-y-2" data-testid="same-elsewhere">
        {reactions.map((o) => (
          <li key={o.id}>
            <Link
              href={`/reactions/${o.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2 hover:border-accent"
            >
              <span className="font-mono text-sm font-medium">{o.id}</span>
              <ReactionLocation participants={o.participants} />
              {o.genes.length > 0 && (
                <span className="text-xs text-muted">{o.genes.slice(0, 4).map((g) => g.symbol).join(", ")}
                  {o.genes.length > 4 ? ` +${o.genes.length - 4}` : ""}</span>
              )}
              {MATCH_NOTE[o.match] && <span className="text-xs text-faint">({MATCH_NOTE[o.match]})</span>}
              {o.gaps.length > 0 && <GapBadge type={o.gaps[0]} />}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
