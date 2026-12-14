import type { Metadata } from "next";
import Link from "next/link";
import { countGoodGaps, getGapCounts, getPathway, listGaps, listPathways } from "@/lib/data";
import { COMPARTMENT_NAMES, GAP_ORDER, GAP_TYPES, isGapType } from "@/lib/domain";
import { Container, GapIcon, Pagination } from "@/components/ui";

export const metadata: Metadata = { title: "Open gaps" };

export default async function GapsPage({ searchParams }: PageProps<"/gaps">) {
  const sp = await searchParams;
  const type = typeof sp.type === "string" && isGapType(sp.type) ? sp.type : undefined;
  const pathwayId = typeof sp.pathway === "string" ? sp.pathway : undefined;
  const page = Number(sp.page) || 1;
  const good = sp.good === "1";
  const [counts, gaps, pathway, pathways, goodCount] = await Promise.all([
    getGapCounts(),
    listGaps({ type, pathway: pathwayId, good, page }),
    pathwayId ? getPathway(pathwayId) : null,
    listPathways(),
    countGoodGaps(),
  ]);
  const href = (o: { type?: string; page?: number; pathway?: string | null; good?: boolean }) => {
    const p = new URLSearchParams();
    if ("good" in o ? o.good : good) p.set("good", "1");
    const t = "type" in o ? o.type : type;
    const pw = "pathway" in o ? o.pathway : pathwayId;
    if (t) p.set("type", t);
    if (pw) p.set("pathway", pw);
    if (o.page && o.page > 1) p.set("page", String(o.page));
    const s = p.toString();
    return `/gaps${s ? `?${s}` : ""}`;
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <Container className="py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Open gaps</h1>
      <p className="mt-2 max-w-2xl text-muted">
        Places where the map of human metabolism runs out of evidence. Pick one you know something about, add a citation,
        and other contributors will review it.
      </p>

      <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="Gap type">
        <Link
          href={href({ type: undefined, good: false })}
          role="tab"
          aria-selected={!type && !good}
          className={`rounded-full border px-3.5 py-1.5 text-sm ${!type && !good ? "border-ink bg-ink text-white" : "border-line hover:bg-surface"}`}
        >
          All <span className="opacity-70">{total.toLocaleString("en-US")}</span>
        </Link>
        <Link
          href={href({ type: undefined, good: true })}
          role="tab"
          aria-selected={good && !type}
          className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm ${
            good && !type ? "border-accent bg-accent text-white" : "border-accent/40 text-accent-strong hover:bg-accent/5"
          }`}
        >
          ★ Good first gaps <span className="font-normal">{goodCount.toLocaleString("en-US")}</span>
        </Link>
        {GAP_ORDER.map((t) => (
          <Link
            key={t}
            href={href({ type: t, good: false })}
            role="tab"
            aria-selected={type === t}
            className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm ${
              type === t ? "border-gap bg-gap-soft text-gap-strong" : "border-line hover:bg-surface"
            }`}
          >
            <GapIcon /> {GAP_TYPES[t].label} <span className="opacity-70">{(counts[t] ?? 0).toLocaleString("en-US")}</span>
          </Link>
        ))}
      </div>
      {type && <p className="mt-4 max-w-3xl text-sm text-muted">{GAP_TYPES[type].description} {GAP_TYPES[type].help}</p>}
      {good && (
        <p className="mt-4 max-w-3xl text-sm text-muted">
          Gaps you can close with one lookup: the enzyme or its EC number is already known, so the answer is usually one
          UniProt, Rhea or PubMed search away. New here? Read the{" "}
          <Link className="link" href="/guide">
            contributor guide
          </Link>
          .
        </p>
      )}
      <form action="/gaps" className="mt-6 flex flex-wrap items-end gap-3">
        {type && <input type="hidden" name="type" value={type} />}
        {good && <input type="hidden" name="good" value="1" />}
        <div>
          <label htmlFor="gap-pathway" className="mb-1 block text-sm font-medium">
            Pathway
          </label>
          <select
            id="gap-pathway"
            name="pathway"
            defaultValue={pathwayId ?? ""}
            className="w-80 max-w-full rounded-lg border border-line bg-white px-3 py-2 text-sm"
          >
            <option value="">All pathways</option>
            {pathways
              .filter((p) => p.anyGapReactions > 0)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.anyGapReactions})
                </option>
              ))}
          </select>
        </div>
        <button className="rounded-lg border border-line px-3 py-2 text-sm font-medium hover:bg-surface">Filter</button>
        {pathway && (
          <Link className="link py-2 text-sm" href={href({ pathway: null })}>
            Clear
          </Link>
        )}
      </form>

      <div className="mt-6 overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-surface text-xs uppercase tracking-wide text-faint">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Gap</th>
              <th scope="col" className="px-4 py-3 font-medium">Type</th>
              <th scope="col" className="px-4 py-3 font-medium">Pathway</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {gaps.rows.map((g) => {
              const target = g.reaction_id ? `/reactions/${g.reaction_id}#contribute` : `/molecules/${g.molecule_id}#contribute`;
              const name = g.reaction_id
                ? /^MAR\d+$/.test(g.reaction_name ?? "")
                  ? g.reaction_id
                  : g.reaction_name
                : `${g.molecule_name} (${(COMPARTMENT_NAMES[g.compartment_id ?? ""] ?? g.compartment_id ?? "").toLowerCase()})`;
              return (
                <tr key={`${g.gap_type}-${g.reaction_id}-${g.molecule_id}-${g.compartment_id}`} className="hover:bg-surface/60">
                  <td className="px-4 py-3">
                    <Link href={target} className="font-medium hover:text-accent hover:underline">
                      {name}
                    </Link>
                    <div className="text-xs text-faint">
                      {g.reaction_id ? `Reaction · ${g.reaction_id}` : "Metabolite"}
                      {g.good && <span className="ml-2 font-medium text-accent-strong">★ good first gap</span>}
                    </div>
                    {g.good && (
                      <div className="mt-0.5 text-xs text-muted">
                        {g.gap_type === "unsupported_reaction" && g.hint_genes?.length
                          ? `Enzyme known (${g.hint_genes.slice(0, 3).join(", ")}): find a paper showing it does this.`
                          : g.gap_type === "orphan_reaction" && g.hint_ec?.length
                            ? `EC ${g.hint_ec[0]}: look it up in UniProt for the human gene.`
                            : g.hint_ec?.length
                              ? `EC ${g.hint_ec[0]}: search Rhea by EC number for the matching reaction.`
                              : null}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gap-strong">{GAP_TYPES[g.gap_type].label}</td>
                  <td className="px-4 py-3">
                    {g.pathway_id ? (
                      <Link className="text-muted hover:underline" href={`/pathways/${g.pathway_id}`}>
                        {g.pathway_name}
                      </Link>
                    ) : (
                      <span className="text-faint">–</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {g.submissions > 0 ? (
                      <Link href="/review" className="text-xs text-sky-800 hover:underline">
                        {g.submissions} in review
                      </Link>
                    ) : (
                      <Link href={target} className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent hover:text-accent">
                        Contribute
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {gaps.rows.length === 0 && <p className="mt-6 text-muted">No open gaps here.</p>}
      <Pagination page={gaps.page} pageSize={gaps.pageSize} total={gaps.total} href={(p) => href({ page: p })} />
    </Container>
  );
}
