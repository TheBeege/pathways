import Link from "next/link";
import type { GeneDisease } from "@/lib/data";

/** Diseases from UniProt's "Involvement in disease", with OMIM links. `showGenes` says which gene each comes through. */
export function DiseaseList({ diseases, showGenes = false }: { diseases: GeneDisease[]; showGenes?: boolean }) {
  return (
    <>
      <ul className="space-y-2" aria-label="Linked diseases">
        {diseases.map((d) => (
          <li key={d.disease} className="rounded-lg border border-line px-3 py-2 text-sm">
            <span className="font-medium">{d.disease}</span>
            {d.mim_id && (
              <a className="link ml-2 text-xs" href={`https://omim.org/entry/${d.mim_id}`} aria-label={`OMIM ${d.mim_id}: ${d.disease}`}>
                OMIM {d.mim_id}
              </a>
            )}
            {showGenes && (
              <span className="ml-2 text-muted">
                via{" "}
                {d.genes.map((g, i) => (
                  <span key={g.id}>
                    {i > 0 && ", "}
                    <Link className="link" href={`/genes/${g.id}`}>
                      {g.symbol}
                    </Link>
                  </span>
                ))}
              </span>
            )}
            {d.description && <p className="mt-1 text-muted">{d.description}</p>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-faint">
        From{" "}
        <a className="underline" href="https://www.uniprot.org/help/involvement_in_disease">
          UniProt
        </a>{" "}
        (CC BY 4.0). OMIM has the clinical details.
      </p>
    </>
  );
}
