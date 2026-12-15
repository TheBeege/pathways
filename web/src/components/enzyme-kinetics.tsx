import Link from "next/link";
import type { EnzymeKinetics, KineticValue } from "@/lib/data";
import { citationUrl } from "@/lib/domain";
import { Card } from "@/components/ui";

/** "NAD(+)" and "NAD+" or "Pyruvate" and "pyruvate" are the same molecule for matching. */
const norm = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** UniProt writes units in ASCII ("uM", "umol/sec/g"); show them the usual way. */
export function prettyUnit(unit: string | null): string {
  if (!unit) return "";
  return unit
    .replace(/\bu(M|mol|g|l|L)\b/g, "µ$1")
    .replace(/\bsec\b/g, "s");
}

function Papers({ pmids }: { pmids: string[] }) {
  if (!pmids.length) return null;
  return (
    <>
      {pmids.slice(0, 4).map((p, i) => (
        <span key={p}>
          {i ? ", " : " "}
          <a className="underline" href={citationUrl("pmid", p)} target="_blank" rel="noreferrer">
            PMID {p}
          </a>
        </span>
      ))}
      {pmids.length > 4 && ` and ${pmids.length - 4} more`}
    </>
  );
}

function RateTable({ rows, caption }: { rows: KineticValue[]; caption: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs text-faint">
          <tr>
            <th scope="col" className="py-1 pr-4 font-medium">
              Molecule
            </th>
            <th scope="col" className="py-1 pr-4 font-medium">
              Value
            </th>
            <th scope="col" className="py-1 pr-4 font-medium">
              Measured
            </th>
            <th scope="col" className="py-1 font-medium">
              Paper
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((k, i) => (
            <tr key={`${k.kind}-${i}`} className="border-t border-line align-top">
              <td className="py-1.5 pr-4">{k.substrate ?? <span className="text-faint">not stated</span>}</td>
              <td className="py-1.5 pr-4 whitespace-nowrap tabular-nums">
                {k.value !== null ? (
                  <>
                    <span className="text-faint">{k.kind === "km" ? "Km" : k.kind === "kcat" ? "kcat" : "Vmax"} </span>
                    {k.value} {prettyUnit(k.unit)}
                  </>
                ) : (
                  k.text
                )}
              </td>
              <td className="py-1.5 pr-4 text-muted">{k.conditions ?? ""}</td>
              <td className="py-1.5 text-muted">
                <Papers pmids={k.pmids} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EnzymeCard({ e, participants, showGene }: { e: EnzymeKinetics; participants?: string[]; showGene: boolean }) {
  const here = new Set((participants ?? []).map(norm));
  const inReaction = (k: KineticValue) => !participants || (k.substrate !== null && here.has(norm(k.substrate)));
  const rates = e.values.filter((k) => k.kind === "km" || k.kind === "kcat" || k.kind === "vmax");
  const main = rates.filter(inReaction);
  const other = rates.filter((k) => !inReaction(k));
  const optimum = e.values.filter((k) => k.kind === "ph" || k.kind === "temperature");
  const notes = e.values.filter((k) => k.kind === "note");
  const allPmids = [
    ...new Set([...e.values.flatMap((k) => k.pmids), ...e.activity_regulation_pmids, ...e.subunit_pmids]),
  ];
  const uniprotUrl = e.uniprot_id ? `https://www.uniprot.org/uniprotkb/${e.uniprot_id}/entry#function` : undefined;

  return (
    <Card className="p-4">
      {showGene && (
        <h3 className="font-medium">
          <Link className="link" href={`/genes/${e.gene_id}`}>
            {e.symbol}
          </Link>
        </h3>
      )}
      <div className="space-y-4">
        {rates.length > 0 && (
          <div className={showGene ? "mt-2" : ""}>
            <h4 className="text-sm font-medium">Speed</h4>
            {main.length > 0 ? (
              <RateTable rows={main} caption={`Speed of ${e.symbol} for molecules in this reaction`} />
            ) : (
              participants && (
                <p className="mt-1 text-sm text-muted">No values for the molecules in this reaction.</p>
              )
            )}
            {other.length > 0 && (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-muted">
                  {other.length} more value{other.length === 1 ? "" : "s"} for other molecules or none stated
                </summary>
                <div className="mt-2">
                  <RateTable rows={other} caption={`Other speed values for ${e.symbol}`} />
                </div>
              </details>
            )}
          </div>
        )}
        {optimum.length > 0 && (
          <p className="text-sm">
            <span className="font-medium">Works best: </span>
            {optimum.map((k) => k.text).join(" ")}
          </p>
        )}
        {notes.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Notes on the measurements</summary>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
              {notes.map((k, i) => (
                <li key={i}>{k.text}</li>
              ))}
            </ul>
          </details>
        )}
        {e.activity_regulation && (
          <div className="text-sm">
            <h4 className="font-medium">What switches it on or off</h4>
            <p className="mt-0.5 leading-6">{e.activity_regulation}</p>
          </div>
        )}
        {e.subunit && (
          <div className="text-sm">
            <h4 className="font-medium">What it&apos;s built from</h4>
            <p className="mt-0.5 leading-6">{e.subunit}</p>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-faint">
        From{" "}
        {uniprotUrl ? (
          <a className="underline" href={uniprotUrl} target="_blank" rel="noreferrer">
            UniProt {e.uniprot_id}
          </a>
        ) : (
          "UniProt"
        )}{" "}
        (CC BY 4.0).
        {allPmids.length > 0 && (
          <>
            {" "}
            Papers UniProt cites:
            <Papers pmids={allPmids} />.
          </>
        )}
      </p>
    </Card>
  );
}

/**
 * "How fast and what controls it": Km/Vmax/kcat, pH and temperature optimum, regulation and
 * subunits per enzyme, from UniProt. On a reaction page, pass the reaction's molecule names so
 * values for those molecules come first.
 */
export function EnzymeKineticsSection({
  kinetics,
  participants,
  showGene = true,
}: {
  kinetics: EnzymeKinetics[];
  participants?: string[];
  showGene?: boolean;
}) {
  if (!kinetics.length) return null;
  const hasKm = kinetics.some((e) => e.values.some((k) => k.kind === "km"));
  return (
    <section id="kinetics" className="scroll-mt-24">
      <h2 className="mb-3 text-lg font-semibold tracking-tight">How fast and what controls it</h2>
      {hasKm && (
        <p className="mb-3 text-sm text-muted">
          Km is how much of a molecule the enzyme needs to run at half its top speed. A lower Km means the enzyme grabs
          that molecule more readily. Values are from lab measurements and depend on the conditions shown.
        </p>
      )}
      <div className="space-y-3">
        {kinetics.map((e) => (
          <EnzymeCard key={e.gene_id} e={e} participants={participants} showGene={showGene} />
        ))}
      </div>
    </section>
  );
}
