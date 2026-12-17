import type { Metadata } from "next";
import Link from "next/link";
import { listGaps, listPathways } from "@/lib/data";
import { listTissues } from "@/lib/tissue";
import { COMPARTMENT_NAMES, DISMISS_REASONS, GAP_TYPES, isDismissReason } from "@/lib/domain";
import { gapQueryString, parseGapQuery, statusOf } from "@/lib/gap-filters";
import { Container, Pagination } from "@/components/ui";
import { GapFilters } from "@/components/gap-filters";
import { countLeftOut, gapNotes, upstreamLabel } from "@/lib/quality";

export const metadata: Metadata = { title: "Open gaps" };

export default async function GapsPage({ searchParams }: PageProps<"/gaps">) {
  const sp = await searchParams;
  const query = parseGapQuery((k) => sp[k]);
  const page = Number(sp.page) || 1;
  const [gaps, pathways, tissues, leftOut] = await Promise.all([
    listGaps(query, { page }),
    listPathways(),
    listTissues(),
    countLeftOut(),
  ]);
  const notes = await gapNotes(gaps.rows.map((g) => g.reaction_id).filter((id): id is string => !!id));
  const typeSel = query.selected.type ?? [];
  const oneType = typeSel.length === 1 && typeSel[0] in GAP_TYPES ? GAP_TYPES[typeSel[0] as keyof typeof GAP_TYPES] : null;
  const goodOnly = query.selected.ease?.length === 1 && query.selected.ease[0] === "good";

  return (
    <Container className="py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Open gaps</h1>
      <p className="mt-2 max-w-2xl text-muted">
        Places where the map of human metabolism runs out of evidence. Pick one you know something about, add a citation,
        and other contributors will review it.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        Each gap is checked against Human-GEM&apos;s own quality control, its development version, UniProt and HGNC, so you
        can see when a gap is already fixed, when humans simply lack the enzyme, and which human proteins could fill it.
        Gaps already fixed in Human-GEM&apos;s next version are hidden unless you tick them under Status.
        {leftOut > 0 && (
          <>
            {" "}
            {leftOut.toLocaleString("en-US")} model artifacts, such as drug transport steps and lumped protein reactions, are{" "}
            <Link className="link" href="/gaps/checks#left-out">
              left off the list
            </Link>
            .
          </>
        )}{" "}
        <Link className="link" href="/gaps/checks">
          Dead ends grouped by pathway
        </Link>
        .{" "}
        <Link className="link" href="/gaps/seen">
          Molecules seen in humans that the model lacks
        </Link>{" "}
        are listed apart, with reactions human enzymes run that it doesn&apos;t have.{" "}
        <Link className="link" href="/predictions">
          What the system guesses might fill a gap
        </Link>{" "}
        is kept separate: those are suggestions nobody has checked, and they close nothing. Have a paper that settles
        one?{" "}
        <Link className="link" href="/contribute/paper">
          Add evidence from a paper
        </Link>
        .
      </p>

      <GapFilters
        key={gapQueryString(query)}
        query={query}
        options={gaps.options}
        pathways={pathways.filter((p) => p.anyGapReactions > 0).map((p) => ({ id: p.id, name: p.name }))}
        total={gaps.total}
        tissues={tissues}
      />
      {oneType && <p className="mt-4 max-w-3xl text-sm text-muted">{oneType.description} {oneType.help}</p>}
      {goodOnly && (
        <p className="mt-4 max-w-3xl text-sm text-muted">
          Gaps you can close with one lookup: the enzyme is known and needs a paper, a few specific human proteins are
          candidates, or a complete EC number points to the chemistry. The answer is usually one UniProt, Rhea or PubMed
          search away. Gaps already fixed in Human-GEM, and enzymes humans don&apos;t have, are left out. New here? Read the{" "}
          <Link className="link" href="/guide">
            contributor guide
          </Link>
          .
        </p>
      )}

      {gaps.family ? (
        <p className="mt-4 max-w-3xl text-sm text-muted" data-testid="family-note">
          The {gaps.family.members.length.toLocaleString("en-US")} gaps in the group &ldquo;{gaps.family.label}&rdquo;, one by
          one. They differ only in the substrate, so one enzyme or paper often settles many of them.{" "}
          <Link className="link" href={`/gaps${gapQueryString({ ...query, family: undefined })}`}>
            Back to all gaps
          </Link>
          .
        </p>
      ) : query.family ? (
        <p className="mt-4 max-w-3xl text-sm text-muted">
          That group of similar gaps no longer exists.{" "}
          <Link className="link" href={`/gaps${gapQueryString({ ...query, family: undefined })}`}>
            Back to all gaps
          </Link>
          .
        </p>
      ) : gaps.families > 0 ? (
        <p className="mt-4 max-w-3xl text-sm text-muted" data-testid="families-note">
          Near-identical gaps, such as one reaction repeated for hundreds of different peptides, are grouped into one row
          each ({gaps.families} group{gaps.families === 1 ? "" : "s"}). These rows stand for {gaps.gaps.toLocaleString("en-US")} gaps in all.{" "}
          <Link className="link" href={`/gaps${gapQueryString({ ...query, similar: "each" })}`}>
            List every gap separately
          </Link>
          .
        </p>
      ) : query.similar ? (
        <p className="mt-4 max-w-3xl text-sm text-muted">
          Near-identical gaps are listed one by one.{" "}
          <Link className="link" href={`/gaps${gapQueryString({ ...query, similar: undefined })}`}>
            Group them again
          </Link>
          .
        </p>
      ) : null}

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
              const note = g.reaction_id ? notes.get(g.reaction_id) : undefined;
              const target = g.reaction_id ? `/reactions/${g.reaction_id}#contribute` : `/molecules/${g.molecule_id}#contribute`;
              if (g.family) {
                const f = g.family;
                const href = `/gaps${gapQueryString({ ...query, similar: undefined, family: f.key })}`;
                // Show only what varies, e.g. "AlaArgCys" rather than "Hydrolysis of AlaArgCys".
                let prefix = f.members[0].name;
                for (const m of f.members) while (!m.name.startsWith(prefix)) prefix = prefix.slice(0, -1);
                prefix = prefix.slice(0, prefix.lastIndexOf(" ") + 1);
                const examples = f.members.slice(0, 3).map((m) => m.name.slice(prefix.length) || m.name);
                return (
                  <tr key={`family-${f.key}`} className="hover:bg-surface/60" data-testid="gap-family">
                    <td className="px-4 py-3">
                      <Link href={href} className="font-medium hover:text-accent hover:underline">
                        {f.label}
                      </Link>
                      <div className="text-xs text-faint">
                        Group of {f.members.length.toLocaleString("en-US")} similar gaps
                        {g.good && <span className="ml-2 font-medium text-accent-strong">★ includes good first gaps</span>}
                      </div>
                      <div className="mt-0.5 text-xs text-muted">
                        The same kind of reaction on different substrates ({examples.join("; ")}, …). One enzyme or paper
                        often settles many of them.
                      </div>
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-muted hover:text-accent">
                          Show all {f.members.length.toLocaleString("en-US")}
                        </summary>
                        <ul className="mt-1 grid max-h-64 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                          {f.members.map((m) => (
                            <li key={m.reaction_id}>
                              <Link className="link" href={`/reactions/${m.reaction_id}#contribute`}>
                                {/^MAR\d+$/.test(m.name) ? m.reaction_id : m.name}
                              </Link>
                              {m.copies?.length ? <span className="text-faint"> +{m.copies.length} compartment{m.copies.length === 1 ? "" : "s"}</span> : null}
                            </li>
                          ))}
                        </ul>
                      </details>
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
                      <Link href={href} className="whitespace-nowrap rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent hover:text-accent">
                        {g.submissions > 0 ? `${g.submissions} in review · open` : "Open group"}
                      </Link>
                    </td>
                  </tr>
                );
              }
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
                    {g.copies?.length ? (
                      <div className="mt-0.5 text-xs text-muted">
                        Same reaction, same gap in {g.copies.length === 1 ? "another compartment" : `${g.copies.length} other compartments`}:{" "}
                        {g.copies.map((id, i) => (
                          <span key={id}>
                            {i > 0 && ", "}
                            <Link className="link" href={`/reactions/${id}`}>
                              {id}
                            </Link>
                          </span>
                        ))}
                        . One answer usually settles all of them.
                      </div>
                    ) : null}
                    {g.good && (
                      <div className="mt-0.5 text-xs text-muted">
                        {g.gap_type === "unsupported_reaction" && g.hint_genes?.length
                          ? `Enzyme known (${g.hint_genes.slice(0, 3).join(", ")}): find a paper showing it does this.`
                          : g.gap_type === "orphan_reaction" && note?.hints?.length
                            ? `Candidates: ${note.hints.join(", ")}. Check which one UniProt or a paper shows doing this.`
                            : g.gap_type === "orphan_reaction" && g.hint_ec?.length
                              ? `EC ${g.hint_ec[0]}: look it up in UniProt for the human gene.`
                              : g.hint_ec?.length
                                ? `EC ${g.hint_ec[0]}: search Rhea by EC number for the matching reaction.`
                                : null}
                      </div>
                    )}
                    {g.dismissed && (
                      <div className="mt-1 text-xs font-medium text-muted">
                        Dismissed by a curator: {isDismissReason(g.dismissed) ? DISMISS_REASONS[g.dismissed] : g.dismissed}
                      </div>
                    )}
                    {g.disease_genes > 0 && (
                      <div className="mt-1 text-xs text-muted">
                        {g.disease_genes === 1 ? "An enzyme or candidate here is" : `${g.disease_genes} enzymes or candidates here are`} linked to a disease
                      </div>
                    )}
                    {note?.upstream && (
                      <div className="mt-1 text-xs font-medium text-good">✓ {upstreamLabel(note.upstream.change, note.upstream.detail)}</div>
                    )}
                    {note?.absence && g.gap_type === "orphan_reaction" && (
                      <div className="mt-1 text-xs font-medium text-amber-800">
                        Probably not in humans{note.absence.symbol ? ` (${note.absence.symbol} is a pseudogene)` : ""}
                      </div>
                    )}
                    {!g.good && g.gap_type === "orphan_reaction" && !note?.absence && note?.hints?.length ? (
                      <div className="mt-0.5 text-xs text-muted">
                        {note.hintCount} candidate{note.hintCount === 1 ? "" : "s"} share its EC number ({note.hints.join(", ")}
                        {(note.hintCount ?? 0) > note.hints.length ? ", …" : ""})
                      </div>
                    ) : null}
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
                    {statusOf(g) === "dismissed" ? (
                      <span className="text-xs text-faint">Dismissed</span>
                    ) : g.submissions > 0 ? (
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
      {gaps.rows.length === 0 && <p className="mt-6 text-muted">No gaps match these filters.</p>}
      <Pagination page={gaps.page} pageSize={gaps.pageSize} total={gaps.total} href={(p) => `/gaps${gapQueryString(query, p)}`} />
    </Container>
  );
}
