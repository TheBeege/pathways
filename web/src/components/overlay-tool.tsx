"use client";

import { useState, useTransition } from "react";
import { compareOverlayAction, createOverlayShareAction, deleteOverlayShareAction, overlayAction } from "@/app/actions";
import type { CompareResult, OverlayHit, OverlayResult } from "@/lib/overlay";
import type { SharedOverlay } from "@/lib/overlay-share";
import { saveOverlay, useOverlay, type Membership, type StoredOverlay } from "@/lib/overlay-store";
import { CompareResults, EnrichmentResults, MatchedList, NotFound, ReactionPathways } from "./overlay-results";

const EXAMPLE = `# Glycolysis up, TCA cycle down (made-up example)
gene\tlog2FC
HK2\t2.1
PFKP\t1.8
ALDOA\t1.2
GAPDH\t1.4
PGK1\t1.6
ENO1\t1.1
PKM\t2.4
LDHA\t2.9
SLC2A1\t2.2
CS\t-1.1
IDH2\t-0.9
OGDH\t-1.3
SDHB\t-1.6
FH\t-1.2
MDH2\t-0.8
L-lactate\t3.1
pyruvate\t1.0
citrate\t-1.4
succinate\t-0.6`;

// Signs follow Human-GEM's reaction directions: PGI, FBA, GAPD and PGM are written gluconeogenic,
// so glycolytic flux through them is negative and their arrows point the other way.
const EXAMPLE_FLUX = `# Made-up fluxes for glycolysis to lactate (BiGG reaction IDs; MAR, Rhea or MetaNetX IDs work too)
reaction\tflux
HEX1\t1.0
PGI\t-1.0
PFK\t1.0
FBA\t-1.0
TPI\t1.0
GAPD\t-2.0
PGK\t2.0
PGM\t-2.0
ENO\t2.0
PYK\t2.0
LDH_L\t1.6
G6PPer\t0`;

const EXAMPLE_A = `# Made-up example: genes up in a tumor sample
HK2
PFKP
PKM
LDHA
SLC2A1
GAPDH
G6PD
PHGDH
L-lactate`;

const EXAMPLE_B = `# Made-up example: genes up in matched normal tissue
GAPDH
PKM
CS
IDH2
OGDH
SDHB
FH
MDH2
citrate`;

type Mode = "one" | "compare";
export interface SharedProp {
  payload: SharedOverlay;
  expiresAt: string;
}

export function OverlayTool({ shared }: { shared?: SharedProp | null }) {
  const current = useOverlay();
  const sp = shared?.payload;
  const [mode, setMode] = useState<Mode>(sp?.list2 ? "compare" : "one");
  const [text, setText] = useState(sp?.list ?? "");
  const [text2, setText2] = useState(sp?.list2 ?? "");
  const [names, setNames] = useState<[string, string]>(sp?.names ?? ["", ""]);
  const [name, setName] = useState(sp?.name ?? "");
  const [background, setBackground] = useState(sp?.background ?? "");
  const [excludeHubs, setExcludeHubs] = useState(sp?.excludeHubs ?? true);
  const [result, setResult] = useState<OverlayResult | null>(null);
  const [compared, setCompared] = useState<CompareResult | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const listNames = (): [string, string] => [names[0].trim() || "List 1", names[1].trim() || "List 2"];

  const run = () => {
    setError(null);
    start(async () => {
      try {
        if (mode === "compare") {
          const r = await compareOverlayAction(text, text2, { background, excludeHubs, names: listNames() });
          setResult(null);
          setCompared(r);
          const genes: Record<string, null> = {};
          const molecules: Record<string, null> = {};
          const member: NonNullable<StoredOverlay["compare"]> = { names: r.names, genes: {}, molecules: {} };
          const mark = (hits: OverlayHit[], bit: 1 | 2) => {
            for (const h of hits) {
              if (h.kind === "reaction") continue; // flux is drawn in one-list mode only
              (h.kind === "gene" ? genes : molecules)[h.id] = null;
              const t = h.kind === "gene" ? member.genes : member.molecules;
              t[h.id] = ((t[h.id] ?? 0) | bit) as Membership;
            }
          };
          mark(r.a.hits, 1);
          mark(r.b.hits, 2);
          if (r.a.hits.length || r.b.hits.length)
            saveOverlay({
              name: name.trim() || `${r.names[0]} vs ${r.names[1]}`,
              createdAt: Date.now(),
              hasValues: false,
              genes,
              molecules,
              background: r.a.test.background ? { genes: r.a.test.background.genes, molecules: r.a.test.background.molecules } : null,
              excludeHubs,
              compare: member,
            });
          return;
        }
        const r = await overlayAction(text, { background, excludeHubs });
        setCompared(null);
        setResult(r);
        if (r.hits.length) {
          const genes: Record<string, number | null> = {};
          const molecules: Record<string, number | null> = {};
          const reactions: Record<string, number | null> = {};
          const series: NonNullable<StoredOverlay["series"]> = { genes: {}, molecules: {}, reactions: {} };
          for (const h of r.hits) {
            if (h.kind === "reaction") {
              // A Rhea or MetaNetX ID can name the same reaction in several compartments; draw them all.
              for (const id of h.ids ?? [h.id]) {
                reactions[id] = h.value;
                series.reactions![id] = h.values ?? [h.value];
              }
              continue;
            }
            (h.kind === "gene" ? genes : molecules)[h.id] = h.value;
            (h.kind === "gene" ? series.genes : series.molecules)[h.id] = h.values ?? [h.value];
          }
          const many = r.columns.length > 1;
          saveOverlay({
            name: name.trim() || "My data",
            createdAt: Date.now(),
            hasValues: r.hasValues,
            genes,
            molecules,
            ...(Object.keys(reactions).length ? { reactions } : {}),
            background: r.test.background ? { genes: r.test.background.genes, molecules: r.test.background.molecules } : null,
            excludeHubs,
            ...(many ? { samples: r.columns, series, sample: 0 } : {}),
          });
        }
      } catch {
        setError("Something went wrong mapping your list. Please try again.");
      }
    });
  };

  /** Swap an unmatched name for a suggested one in the pasted list. */
  const applySuggestion = (input: string, label: string) => {
    setText((t) =>
      t
        .split(/\r?\n/)
        .map((line) => (line.trim().startsWith(input) ? line.replace(input, label) : line))
        .join("\n"),
    );
    setResult((r) =>
      r
        ? {
            ...r,
            unmatched: r.unmatched.filter((u) => u !== input),
            suggestions: Object.fromEntries(Object.entries(r.suggestions).filter(([k]) => k !== input)),
          }
        : r,
    );
  };

  const genes = result?.hits.filter((h) => h.kind === "gene") ?? [];
  const mols = result?.hits.filter((h) => h.kind === "molecule") ?? [];
  const rxns = result?.hits.filter((h) => h.kind === "reaction") ?? [];
  const canRun = mode === "one" ? !!text.trim() : !!text.trim() && !!text2.trim();
  const sharePayload: SharedOverlay = {
    name: name.trim() || (mode === "compare" ? `${listNames()[0]} vs ${listNames()[1]}` : "Shared data"),
    list: text,
    background,
    excludeHubs,
    ...(mode === "compare" ? { list2: text2, names: listNames() } : {}),
  };

  return (
    <div className="space-y-8">
      {shared && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm">
          <p>
            <span className="font-medium">Shared with a link:</span> {shared.payload.name}. It&apos;s stored on Pathways
            until {new Date(shared.expiresAt).toLocaleDateString("en-US", { dateStyle: "medium" })}. Press “Map my data”
            to see it; that replaces any overlay you have on now.
          </p>
        </div>
      )}
      {current && !result && !compared && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm">
          <span>
            <span className="font-medium">Overlay on:</span> {current.name}, with {Object.keys(current.genes).length} genes
            and {Object.keys(current.molecules).length} metabolites
            {current.reactions ? <> and {Object.keys(current.reactions).length} reaction values</> : null}. Pathway maps are
            colored with it.
          </span>
          <button onClick={() => saveOverlay(null)} className="rounded-md border border-violet-300 bg-white px-2.5 py-1 hover:bg-violet-100">
            Clear overlay
          </button>
        </div>
      )}
      <div role="radiogroup" aria-label="What to paste" className="inline-flex rounded-lg border border-line p-0.5 text-sm">
        {(
          [
            ["one", "One list"],
            ["compare", "Compare two lists"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="radio"
            aria-checked={mode === id}
            onClick={() => setMode(id)}
            className={`rounded-md px-3 py-1 ${mode === id ? "bg-accent text-white" : "hover:bg-surface"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        {mode === "one" ? (
          <div>
            <label htmlFor="overlay-text" className="mb-1 block text-sm font-medium">
              Genes or metabolites
            </label>
            <textarea
              id="overlay-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={12}
              spellCheck={false}
              className="w-full rounded-lg border border-line px-3 py-2 font-mono text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              placeholder={"HK2\t2.1\nPKM\t2.4\nL-lactate\t3.1\n…"}
            />
            <p className="mt-1 text-xs text-muted">
              Several samples or time points? Add more value columns, with a header row naming them (gene, 0h, 6h, 24h).
              Maps then get ◀ ▶ buttons to step through them.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {[0, 1].map((i) => (
              <div key={i}>
                <label htmlFor={`overlay-list-${i + 1}`} className="mb-1 block text-sm font-medium">
                  List {i + 1}
                </label>
                <input
                  aria-label={`Name for list ${i + 1}`}
                  value={names[i]}
                  onChange={(e) => setNames((n) => (i === 0 ? [e.target.value, n[1]] : [n[0], e.target.value]))}
                  className="mb-2 w-full rounded-lg border border-line px-3 py-1.5 text-sm"
                  placeholder={i === 0 ? "e.g. Tumor" : "e.g. Normal"}
                />
                <textarea
                  id={`overlay-list-${i + 1}`}
                  value={i === 0 ? text : text2}
                  onChange={(e) => (i === 0 ? setText : setText2)(e.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="w-full rounded-lg border border-line px-3 py-2 font-mono text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  placeholder={i === 0 ? "HK2\nPKM\nLDHA\n…" : "HK2\nCS\nIDH2\n…"}
                />
              </div>
            ))}
            <p className="text-xs text-muted sm:col-span-2">
              Maps color items only in list 1, only in list 2, or in both. Values are ignored in this mode.
            </p>
          </div>
        )}
        <div className="space-y-4 text-sm">
          <div>
            <label htmlFor="overlay-name" className="mb-1 block font-medium">
              Name (optional)
            </label>
            <input
              id="overlay-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-line px-3 py-2"
              placeholder="e.g. Hypoxia vs normoxia"
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="font-medium">Enrichment test</legend>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={excludeHubs}
                onChange={(e) => setExcludeHubs(e.target.checked)}
                className="mt-0.5"
              />
              <span>Leave out hub metabolites (water, ATP, NAD+ and similar)</span>
            </label>
            <details className="rounded-lg border border-line px-3 py-2" open={!!background}>
              <summary className="cursor-pointer">Background set{background.trim() ? " (in use)" : " (recommended)"}</summary>
              <p className="mt-2 text-muted">
                Everything your assay could have detected, one per line. Pathways are then tested against this list
                instead of the whole network, which keeps p-values honest.
              </p>
              <label htmlFor="overlay-background" className="sr-only">
                Background set
              </label>
              <textarea
                id="overlay-background"
                value={background}
                onChange={(e) => setBackground(e.target.value)}
                rows={5}
                spellCheck={false}
                className="mt-2 w-full rounded-lg border border-line px-2 py-1.5 font-mono text-xs"
                placeholder={"All measured metabolites\nor genes, one per line"}
              />
            </details>
          </fieldset>
          <div className="text-muted">
            <p className="font-medium text-ink">Accepted identifiers</p>
            <p className="mt-1">
              Genes: HGNC symbol, Ensembl, UniProt or NCBI Gene. Metabolites: name, ChEBI, HMDB, KEGG, MetaNetX or PubChem.
              Reactions (flux): Human-GEM (MAR04394), BiGG (HEX1), Rhea (RHEA:23444) or MetaNetX (MNXR101040); maps draw
              them as arrow thickness. Separate values with a tab, comma or space.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={run}
              disabled={pending || !canRun}
              className="rounded-lg bg-accent px-4 py-2 font-medium text-white hover:bg-accent-strong disabled:opacity-60"
            >
              {pending ? "Mapping…" : mode === "compare" ? "Compare lists" : "Map my data"}
            </button>
            <button
              onClick={() => {
                if (mode === "compare") {
                  setText(EXAMPLE_A);
                  setText2(EXAMPLE_B);
                  setNames(["Tumor", "Normal"]);
                  setName("Example: tumor vs normal");
                } else {
                  setText(EXAMPLE);
                  setName("Example: Warburg shift");
                }
              }}
              className="rounded-lg border border-line px-3 py-2 hover:bg-surface"
            >
              Load example
            </button>
            {mode === "one" && (
              <button
                onClick={() => {
                  setText(EXAMPLE_FLUX);
                  setName("Example: glycolysis flux");
                }}
                className="rounded-lg border border-line px-3 py-2 hover:bg-surface"
              >
                Load flux example
              </button>
            )}
          </div>
          {!text.trim() && <p className="text-xs text-faint">Paste at least one gene or metabolite, or load the example.</p>}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
      </div>

      {compared && (
        <div aria-live="polite" className="space-y-8">
          <CompareResults result={compared} />
          <ShareLink payload={sharePayload} />
        </div>
      )}

      {result && (
        <div className="space-y-8">
          <div className="rounded-xl border border-line bg-surface px-4 py-3 text-sm" role="status">
            Matched <strong>{genes.length}</strong> genes{rxns.length ? "," : " and"} <strong>{mols.length}</strong> metabolites
            {rxns.length > 0 && (
              <>
                {" "}
                and <strong>{rxns.length}</strong> reactions
              </>
            )}
            {result.unmatched.length > 0 && <>; {result.unmatched.length} not found</>}.{" "}
            {result.hits.length > 0 && "The overlay is on: open any pathway to see it on the map."}
            {result.merged.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-muted">
                {result.merged.slice(0, 20).map((m) => (
                  <li key={m.input}>
                    “{m.input}” and “{m.sameAs}” are the same {m.label === m.sameAs ? "item" : <>item ({m.label})</>}, so
                    it&apos;s counted once with the first value.
                  </li>
                ))}
                {result.merged.length > 20 && <li>…and {result.merged.length - 20} more merged.</li>}
              </ul>
            )}
          </div>

          {result.enrichment.length > 0 && (
            <div>
              <EnrichmentResults result={result} name={name.trim() || "My data"} />
              <TestInfo info={result.test} matched={result.hits.length} />
            </div>
          )}

          {result.reactionPathways.length > 0 && <ReactionPathways rows={result.reactionPathways} hasValues={result.hasValues} />}

          {result.hits.length > 0 && <MatchedList result={result} />}
          <NotFound result={result} onPick={applySuggestion} />
          {result.hits.length > 0 && <ShareLink payload={sharePayload} />}
        </div>
      )}
    </div>
  );
}

/** Opt-in: store the pasted lists under a random link that expires. */
function ShareLink({ payload }: { payload: SharedOverlay }) {
  const [link, setLink] = useState<{ url: string; token: string; deleteKey: string; expiresAt: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const create = () =>
    start(async () => {
      setMsg(null);
      const r = await createOverlayShareAction(payload).catch(() => ({ error: "Couldn't reach the server. Please reload the page and try again." }));
      if ("error" in r) return setMsg(r.error);
      setLink({ ...r, url: `${window.location.origin}/overlay?share=${r.token}` });
    });
  const remove = () =>
    start(async () => {
      if (!link) return;
      const ok = await deleteOverlayShareAction(link.token, link.deleteKey).catch(() => null);
      if (ok === null) return setMsg("Couldn't reach the server. Please reload the page and try again.");
      setLink(null);
      setMsg(ok ? "Link deleted. Your list is no longer stored on Pathways." : "That link was already gone.");
    });
  return (
    <section className="rounded-xl border border-line px-4 py-3 text-sm">
      <h2 className="font-semibold">Share these results</h2>
      {!link ? (
        <>
          <p className="mt-1 text-muted">
            Your list stays in this browser unless you make a link. A link stores what you pasted on Pathways for 30
            days, so anyone who has the link can open it.
          </p>
          <button onClick={create} disabled={busy} className="mt-2 rounded-lg border border-line px-3 py-1.5 hover:bg-surface disabled:opacity-60">
            {busy ? "Creating…" : "Create a share link"}
          </button>
        </>
      ) : (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-2">
            <label htmlFor="share-url" className="sr-only">
              Share link
            </label>
            <input id="share-url" readOnly value={link.url} className="min-w-0 flex-1 rounded-lg border border-line px-2 py-1.5 font-mono text-xs" onFocus={(e) => e.target.select()} />
            <button
              onClick={() => navigator.clipboard?.writeText(link.url).then(() => setMsg("Copied."), () => setMsg("Select the link and copy it."))}
              className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface"
            >
              Copy
            </button>
            <button onClick={remove} disabled={busy} className="rounded-lg border border-red-200 px-3 py-1.5 text-red-800 hover:bg-red-50">
              Delete link
            </button>
          </div>
          <p className="text-muted">
            Stored on Pathways until {new Date(link.expiresAt).toLocaleDateString("en-US", { dateStyle: "medium" })}. Only
            this page can delete it early, so delete it before you close the page if you change your mind.
          </p>
        </div>
      )}
      {msg && (
        <p role="status" className="mt-2 text-muted">
          {msg}
        </p>
      )}
    </section>
  );
}

function TestInfo({ info, matched }: { info: OverlayResult["test"]; matched: number }) {
  return (
    <div className="mt-4 space-y-1 rounded-lg border border-line px-3 py-2 text-sm text-muted">
      <p>
        Tested <strong className="text-ink">{info.tested}</strong> of your {matched} matched items (the rest are in no
        metabolic pathway{info.excludeHubs ? " or are hubs" : ""}) against{" "}
        <strong className="text-ink">{info.universe.toLocaleString()}</strong>{" "}
        {info.background ? (
          <>
            genes and metabolites from your background set ({info.background.matched} of {info.background.given} lines
            matched, plus your hits).
          </>
        ) : (
          <>genes and metabolites in metabolic pathways.</>
        )}
        {info.excludeHubs &&
          (info.hubsLeftOut.length ? (
            <> Hub metabolites left out: {info.hubsLeftOut.join(", ")}.</>
          ) : (
            <> Hub metabolites such as ATP are left out.</>
          ))}
        {info.dataVersion && <> Data: Human-GEM {info.dataVersion}.</>}
      </p>
      {!info.background && (
        <p className="text-amber-800">
          No background set: this assumes your assay could have detected anything in the network, which usually makes
          p-values too small. Add the list of everything you measured for a fairer test.
        </p>
      )}
    </div>
  );
}
