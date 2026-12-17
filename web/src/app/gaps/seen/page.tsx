import type { Metadata } from "next";
import Link from "next/link";
import { CandidateBadge } from "@/components/predictions";
import { Breadcrumbs, Card, Container, Pagination, Stat } from "@/components/ui";
import { predictionsByChebi, type Prediction } from "@/lib/predictions";
import {
  EVIDENCE,
  REACTION_KIND,
  RHEA_STATUS,
  SEEN_SOURCES,
  chebiHref,
  listHumanMolecules,
  listMissingReactions,
  originHref,
  rheaHref,
  seenSummary,
  type HumanMolecule,
  type MissingReaction,
  type RheaStatus,
} from "@/lib/seen";

export const metadata: Metadata = {
  title: "Seen in humans, missing from the model",
  description:
    "Molecules measured or reported in people that the human metabolic model doesn't contain, and reactions human enzymes are known to run that it lacks. From ChEBI, MetaboLights, Rhea and UniProt.",
  alternates: { canonical: "/gaps/seen" },
};

const PAGE_SIZE = 30;
const METHOD_TITLES: Record<string, string> = {
  molecule_chemistry: "nearest molecule the model knows",
  foreign_enzyme: "enzyme known in another species",
};
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function SeenPage({ searchParams }: PageProps<"/gaps/seen">) {
  const sp = await searchParams;
  const tab = one(sp.tab) === "reactions" ? "reactions" : "molecules";
  const page = Math.max(1, Number(one(sp.page) ?? 1) || 1);
  const state = {
    tab,
    status: one(sp.status),
    evidence: one(sp.evidence),
    family: one(sp.family),
    q: one(sp.q),
    exogenous: one(sp.exogenous) === "1" ? "1" : undefined,
    kind: one(sp.kind),
    ready: one(sp.ready) === "1" ? "1" : undefined,
    experimental: one(sp.experimental) === "1" ? "1" : undefined,
  };
  const href = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...state, page: undefined, ...next })) {
      if (v && !(k === "tab" && v === "molecules")) p.set(k, v);
    }
    const s = p.toString();
    return `/gaps/seen${s ? `?${s}` : ""}`;
  };

  const filter = {
    status: state.status,
    evidence: state.evidence,
    family: state.family,
    q: state.q,
    exogenous: !!state.exogenous,
  };
  const summary = await seenSummary(filter);

  return (
    <Container className="py-10">
      <Breadcrumbs items={[{ href: "/gaps", label: "Open gaps" }, { label: "Seen in humans" }]} />
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">Seen in humans, missing from the model</h1>
      <p className="mt-2 max-w-3xl text-muted">
        The model only contains molecules that some reaction makes or uses. Mass spectrometry and the literature find many
        more in human blood, urine and tissue. These are the ones the model doesn&apos;t have yet, sorted by how close
        known chemistry gets to explaining them, plus reactions that human enzymes are known to run but the model lacks.
        They are leads for curators, kept off the main gap list so they don&apos;t bury it.
      </p>

      {!summary || summary.total === 0 ? (
        <p className="mt-8 text-muted">This list hasn&apos;t been built yet. It arrives with the next data sync.</p>
      ) : (
        <>
          <Card className="mt-6 flex flex-wrap gap-x-10 gap-y-4 p-5">
            <Stat value={summary.total} label="Molecules reported in humans" hint="ChEBI entries with a formula" />
            <Stat value={summary.inModel} label="Already in the model" />
            <Stat
              value={summary.total - summary.inModel}
              label="Not in the model"
              hint={`${summary.exogenous.toLocaleString("en-US")} of them are drugs or pollutants`}
            />
            <Stat
              value={Object.values(summary.reactions).reduce((a, b) => a + b, 0)}
              label="Human enzyme reactions the model lacks"
              hint={`${summary.reactionsReady.toLocaleString("en-US")} use only molecules it already has`}
            />
          </Card>

          <nav className="mt-6 flex gap-2 border-b border-line text-sm" aria-label="Lists">
            <Tab href={href({ tab: "molecules", status: undefined })} active={tab === "molecules"}>
              Molecules
            </Tab>
            <Tab href={href({ tab: "reactions" })} active={tab === "reactions"}>
              Reactions
            </Tab>
          </nav>

          {tab === "molecules" ? (
            <Molecules state={state} page={page} href={href} summary={summary} filter={filter} />
          ) : (
            <Reactions state={state} page={page} href={href} summary={summary} />
          )}

          <SourcesNote />
        </>
      )}
    </Container>
  );
}

type Href = (next: Record<string, string | undefined>) => string;
type State = Record<string, string | undefined>;

async function Molecules({
  state,
  page,
  href,
  summary,
  filter,
}: {
  state: State;
  page: number;
  href: Href;
  summary: NonNullable<Awaited<ReturnType<typeof seenSummary>>>;
  filter: Parameters<typeof listHumanMolecules>[0];
}) {
  const { rows, total } = await listHumanMolecules({ ...filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  const guesses = await predictionsByChebi(rows.map((r) => r.chebi_id));
  const family = state.family ? summary.families.find((f) => f.id === state.family) : undefined;
  return (
    <section className="mt-6">
      <form action="/gaps/seen" className="flex flex-wrap items-center gap-2 text-sm">
        {Object.entries(state)
          .filter(([k, v]) => v && k !== "q" && k !== "tab")
          .map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
        <label className="sr-only" htmlFor="seen-q">
          Search molecules
        </label>
        <input
          id="seen-q"
          name="q"
          defaultValue={state.q}
          placeholder="Search by name or ChEBI id"
          className="w-64 rounded-md border border-line px-3 py-1.5"
        />
        <button className="rounded-md border border-line px-3 py-1.5 hover:bg-surface">Search</button>
      </form>

      <ChipRow label="Closest known chemistry">
        <Chip href={href({ status: undefined })} active={!state.status}>
          All
        </Chip>
        {(Object.keys(RHEA_STATUS) as RheaStatus[]).map((s) => (
          <Chip key={s} href={href({ status: s })} active={state.status === s} title={RHEA_STATUS[s].help}>
            {RHEA_STATUS[s].label} ({(summary.byStatus[s] ?? 0).toLocaleString("en-US")})
          </Chip>
        ))}
      </ChipRow>
      <ChipRow label="Evidence">
        <Chip href={href({ evidence: undefined })} active={!state.evidence}>
          Any
        </Chip>
        {(Object.keys(EVIDENCE) as (keyof typeof EVIDENCE)[]).map((e) => (
          <Chip key={e} href={href({ evidence: e })} active={state.evidence === e} title={EVIDENCE[e].help}>
            {EVIDENCE[e].label} ({(summary.byEvidence[e] ?? 0).toLocaleString("en-US")})
          </Chip>
        ))}
        <Chip href={href({ exogenous: state.exogenous ? undefined : "1" })} active={!!state.exogenous}>
          {state.exogenous ? "Showing drugs and pollutants" : "Show drugs and pollutants"}
        </Chip>
      </ChipRow>
      {summary.families.length > 0 && (
        <details className="mt-3 text-sm" open={!!state.family}>
          <summary className="cursor-pointer text-muted">
            {family ? (
              <>
                Family: <strong className="text-ink">{family.name}</strong> ·{" "}
                <Link className="link" href={href({ family: undefined })}>
                  show all
                </Link>
              </>
            ) : (
              "Browse by chemical family"
            )}
          </summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {summary.families.map((f) => (
              <Chip key={f.id} href={href({ family: f.id })} active={state.family === f.id}>
                {f.name} ({f.n.toLocaleString("en-US")})
              </Chip>
            ))}
          </div>
        </details>
      )}

      {state.status && (
        <p className="mt-4 max-w-3xl text-sm text-muted">{RHEA_STATUS[state.status as RheaStatus]?.help}</p>
      )}

      <p className="mt-4 text-sm text-faint">{total.toLocaleString("en-US")} molecules</p>
      <ul className="mt-2 space-y-3">
        {rows.map((m) => (
          <MoleculeRow key={m.chebi_id} m={m} guesses={guesses[m.chebi_id] ?? []} />
        ))}
      </ul>
      {rows.length === 0 && <p className="mt-4 text-muted">Nothing matches these filters.</p>}
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} href={(p) => href({ page: String(p) })} />
    </section>
  );
}

function MoleculeRow({ m, guesses = [] }: { m: HumanMolecule; guesses?: Prediction[] }) {
  return (
    <li>
      <Card className="p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <a className="font-medium hover:text-accent hover:underline" href={chebiHref(m.chebi_id)} target="_blank" rel="noreferrer">
              {m.name}
            </a>{" "}
            <span className="text-xs text-faint">
              {m.chebi_id}
              {m.formula ? ` · ${m.formula}` : ""}
            </span>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${
              m.evidence === "detected" ? "bg-emerald-50 text-emerald-800" : "bg-surface text-muted"
            }`}
            title={EVIDENCE[m.evidence].help}
          >
            {m.evidence === "detected"
              ? `Detected in ${m.study_count} ${m.study_count === 1 ? "study" : "studies"}`
              : "Reported"}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted">
          <span title={RHEA_STATUS[m.rhea_status].help}>{RHEA_STATUS[m.rhea_status].label}</span>
          {m.genes.length > 0 && <> · {m.genes.slice(0, 5).join(", ")}</>}
          {m.rhea_ids.length > 0 && (
            <>
              {" "}
              ·{" "}
              {m.rhea_ids.slice(0, 3).map((r, i) => (
                <span key={r}>
                  {i > 0 && ", "}
                  <a className="link" href={rheaHref(r)} target="_blank" rel="noreferrer">
                    {r}
                  </a>
                </span>
              ))}
            </>
          )}
          {m.family_name && <> · {m.family_name}</>}
          {m.exogenous && <> · drug or pollutant</>}
        </p>
        {guesses.length > 0 && (
          <details className="mt-2 rounded-lg border border-dashed border-line bg-surface/60 p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
              <CandidateBadge />
              <span className="text-muted">
                {guesses.length === 1 ? "A guess at what might handle it" : `${guesses.length} guesses at what might handle it`}:{" "}
                {guesses.map((g) => g.label).join(", ")}
              </span>
            </summary>
            <ul className="mt-2 space-y-2">
              {guesses.map((g) => (
                <li key={g.id} className="text-sm">
                  <span className="font-medium">{g.label}</span> <span className="text-xs text-faint">({METHOD_TITLES[g.method] ?? g.method})</span>
                  <p className="mt-0.5 text-muted">{g.why}</p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-faint">
              Nobody has checked these. They close nothing and are not evidence.{" "}
              <Link className="link" href="/predictions/methods">
                How the methods work, and how often they are right
              </Link>
              .
            </p>
          </details>
        )}
        {(m.components.length > 0 || m.origins.length > 0) && (
          <p className="mt-1 text-xs text-faint">
            {m.components.length > 0 && <>Found in {m.components.slice(0, 4).join(", ")}. </>}
            {m.origins.length > 0 && (
              <>
                Source:{" "}
                {m.origins.slice(0, 4).map((o, i) => {
                  const link = originHref(o);
                  const text = o.accession ? `${o.source} ${o.accession}` : o.source;
                  return (
                    <span key={`${o.source}-${o.accession}-${i}`}>
                      {i > 0 && ", "}
                      {link ? (
                        <a className="link" href={link} target="_blank" rel="noreferrer">
                          {text}
                        </a>
                      ) : (
                        text
                      )}
                    </span>
                  );
                })}
              </>
            )}
          </p>
        )}
      </Card>
    </li>
  );
}

async function Reactions({
  state,
  page,
  href,
  summary,
}: {
  state: State;
  page: number;
  href: Href;
  summary: NonNullable<Awaited<ReturnType<typeof seenSummary>>>;
}) {
  const kind = state.kind && state.kind in REACTION_KIND ? state.kind : "small_molecule";
  const { rows, total } = await listMissingReactions({
    kind,
    ready: !!state.ready,
    experimental: !!state.experimental,
    q: state.q,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  return (
    <section className="mt-6">
      <p className="max-w-3xl text-sm text-muted">
        Reactions in Rhea that a reviewed human protein in UniProt catalyses, with no matching reaction in the model
        (by Rhea id, or by the same set of molecules). The easiest ones use only molecules the model already has: adding
        the reaction and its enzyme is enough.
      </p>
      <ChipRow label="Kind">
        {(Object.keys(REACTION_KIND) as (keyof typeof REACTION_KIND)[]).map((k) => (
          <Chip key={k} href={href({ kind: k === "small_molecule" ? undefined : k })} active={kind === k}>
            {REACTION_KIND[k]} ({(summary.reactions[k] ?? 0).toLocaleString("en-US")})
          </Chip>
        ))}
      </ChipRow>
      <ChipRow label="Narrow to">
        <Chip href={href({ ready: state.ready ? undefined : "1" })} active={!!state.ready}>
          Uses only molecules in the model
        </Chip>
        <Chip href={href({ experimental: state.experimental ? undefined : "1" })} active={!!state.experimental}>
          Enzyme shown by experiment
        </Chip>
      </ChipRow>
      <p className="mt-4 text-sm text-faint">{total.toLocaleString("en-US")} reactions</p>
      <ul className="mt-2 space-y-3">
        {rows.map((r) => (
          <ReactionRow key={r.rhea_id} r={r} />
        ))}
      </ul>
      {rows.length === 0 && <p className="mt-4 text-muted">Nothing matches these filters.</p>}
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} href={(p) => href({ page: String(p) })} />
    </section>
  );
}

function ReactionRow({ r }: { r: MissingReaction }) {
  const missing = r.participants - r.in_model;
  return (
    <li>
      <Card className="p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <a className="font-medium hover:text-accent hover:underline" href={rheaHref(r.rhea_id)} target="_blank" rel="noreferrer">
            {r.equation}
          </a>
          <span className="text-xs text-faint">
            {r.rhea_id}
            {r.ec_codes.length > 0 ? ` · EC ${r.ec_codes.slice(0, 2).join(", ")}` : ""}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted">
          {r.enzymes
            .slice(0, 6)
            .map((e) => e.symbol ?? e.accession)
            .join(", ")}
          {r.enzymes.length > 6 && ` and ${r.enzymes.length - 6} more`}
          {r.experimental ? " · shown by experiment" : " · inferred, not measured"}
          {" · "}
          {missing === 0 ? (
            "every molecule is already in the model"
          ) : (
            <>
              new to the model: {r.new_molecules.slice(0, 3).map((m) => m.name).join(", ")}
              {r.new_molecules.length > 3 && ` and ${r.new_molecules.length - 3} more`}
            </>
          )}
        </p>
      </Card>
    </li>
  );
}

function SourcesNote() {
  return (
    <p className="mt-10 max-w-3xl text-xs text-faint">
      Sources:{" "}
      {SEEN_SOURCES.map((s, i) => (
        <span key={s.name}>
          {i > 0 && ", "}
          <a className="link" href={s.href} target="_blank" rel="noreferrer">
            {s.name}
          </a>{" "}
          ({s.licence})
        </span>
      ))}
      . A molecule counts as in the model when its ChEBI id, a charge form of it, or its name matches a model molecule.
      HMDB isn&apos;t used: its licence forbids commercial reuse, which Pathways&apos; open downloads can&apos;t carry.
      Rebuilt on every data sync.
    </p>
  );
}

function Tab({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`-mb-px border-b-2 px-3 py-2 ${active ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-ink"}`}
    >
      {children}
    </Link>
  );
}

function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-faint">{label}:</span>
      {children}
    </div>
  );
}

function Chip({
  href,
  active,
  title,
  children,
}: {
  href: string;
  active: boolean;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      title={title}
      aria-current={active ? "true" : undefined}
      className={`rounded-full border px-3 py-1 ${
        active ? "border-accent bg-accent/10 font-medium text-accent" : "border-line text-muted hover:border-accent/50 hover:text-ink"
      }`}
    >
      {children}
    </Link>
  );
}
