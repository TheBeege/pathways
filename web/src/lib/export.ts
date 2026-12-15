/** Bulk downloads: TSV tables and SBML (Level 3, with the fbc package for gene associations). */
import { createHash } from "node:crypto";
import { ALWAYS_CITE, refWithDoi } from "./citation";
import { query } from "./db";

export const EXPORTS = {
  "reactions.tsv": "Every reaction with its equation, enzymes (gene symbols), EC numbers, cross-references, pathways and open gaps.",
  "metabolites.tsv": "Every metabolite with formula, charge and cross-references (ChEBI, HMDB, KEGG, MetaNetX, PubChem, InChI).",
  "genes.tsv": "Every enzyme gene with Ensembl, UniProt and NCBI Gene ids.",
  "gaps.tsv": "Every open gap, by type, with its reaction or metabolite and pathway.",
  "evidence.tsv": "Every claim (reaction occurs, or reaction catalyzed by gene) with its citations, source and evidence type (with its ECO term), including accepted community contributions.",
  "contributions.tsv": "Accepted community contributions with their authors (ORCID iDs where available).",
  "network.sbml": "The whole reaction network as SBML Level 3 Version 1 with FBC v2 gene associations. Pathways are SBML groups.",
  "release.json": "What this download is: data version, date, counts, and a SHA-256 checksum of every file above, with a citation.",
} as const;
export type ExportName = keyof typeof EXPORTS;
export const isExportName = (s: string): s is ExportName => s in EXPORTS;

function tsv(header: string[], rows: Record<string, unknown>[]): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = Array.isArray(v) ? v.join(";") : String(v);
    return s.replace(/[\t\r\n]+/g, " ");
  };
  return [header.join("\t"), ...rows.map((r) => header.map((h) => cell(r[h])).join("\t"))].join("\n") + "\n";
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(6)));

/** "2 A[c] + B[c] => C[m]" */
const EQUATION_SQL = `(
  SELECT concat_ws(CASE WHEN r.reversible THEN ' <=> ' ELSE ' => ' END,
    string_agg(CASE WHEN rp.stoichiometry < 0 THEN
      CASE WHEN abs(rp.stoichiometry) = 1 THEN '' ELSE trim(to_char(abs(rp.stoichiometry), 'FM999999990.######')) || ' ' END
      || m.name || '[' || rp.compartment_id || ']' END, ' + '),
    string_agg(CASE WHEN rp.stoichiometry > 0 THEN
      CASE WHEN rp.stoichiometry = 1 THEN '' ELSE trim(to_char(rp.stoichiometry, 'FM999999990.######')) || ' ' END
      || m.name || '[' || rp.compartment_id || ']' END, ' + '))
  FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id WHERE rp.reaction_id = r.id)`;

export interface DataVersion {
  /** Human-GEM release the network comes from. */
  humanGem: string | null;
  /** Accepted community contributions included. */
  contributions: number;
  /** When the last accepted contribution was accepted (YYYY-MM-DD). */
  lastContribution: string | null;
  /** When this data was read (ISO timestamp). */
  generatedAt: string;
  /** "Human-GEM 2.1.1 + 12 community contributions (to 2026-12-14)" */
  label: string;
}

export async function dataVersion(): Promise<DataVersion> {
  const [row] = await query(
    `SELECT (SELECT version FROM source WHERE id = 'human-gem') AS human_gem,
            (SELECT count(*)::int FROM submission WHERE status = 'accepted') AS contributions,
            (SELECT max(resolved_at)::date::text FROM submission WHERE status = 'accepted') AS last_contribution`,
  );
  const humanGem = (row?.human_gem as string | null) ?? null;
  const contributions = (row?.contributions as number) ?? 0;
  const lastContribution = (row?.last_contribution as string | null) ?? null;
  const label =
    `Human-GEM ${humanGem ?? "(unknown version)"} + ${contributions} community contribution${contributions === 1 ? "" : "s"}` +
    (lastContribution ? ` (to ${lastContribution})` : "");
  return { humanGem, contributions, lastContribution, generatedAt: new Date().toISOString(), label };
}

const REPO = "https://github.com/TheBeege/pathways";

/** A citation for this exact data. */
export function citationFor(v: DataVersion, siteUrl: string): string {
  const date = v.generatedAt.slice(0, 10);
  return `Pathways contributors. Pathways: an open, community-curated map of human metabolism. Data version: ${v.label}, downloaded ${date}. ${siteUrl}/downloads (${REPO}).`;
}

async function buildRelease(siteUrl: string): Promise<string> {
  const version = await dataVersion();
  const files: Record<string, { bytes: number; sha256: string; rows?: number }> = {};
  for (const name of Object.keys(EXPORTS) as ExportName[]) {
    if (name === "release.json") continue;
    const { body } = await buildExport(name, siteUrl);
    files[`pathways-${name}`] = {
      bytes: Buffer.byteLength(body),
      sha256: createHash("sha256").update(body).digest("hex"),
      ...(name.endsWith(".tsv") ? { rows: Math.max(0, body.split("\n").length - 2) } : {}),
    };
  }
  return (
    JSON.stringify(
      {
        name: "Pathways data",
        version,
        license: "CC BY 4.0 (data), MIT (code)",
        citation: citationFor(version, siteUrl),
        cite_also: ALWAYS_CITE.map(refWithDoi),
        how_to_cite: `${siteUrl}/cite`,
        releases: `${REPO}/releases`,
        files,
      },
      null,
      2,
    ) + "\n"
  );
}

export async function buildExport(name: ExportName, siteUrl = ""): Promise<{ body: string; type: string }> {
  switch (name) {
    case "release.json":
      return { type: "application/json", body: await buildRelease(siteUrl) };
    case "reactions.tsv": {
      const rows = await query(
        `SELECT r.id, r.name, ${EQUATION_SQL} AS equation, r.reversible, r.spontaneous, r.ec_codes,
                (SELECT array_agg(DISTINCT g.symbol ORDER BY g.symbol) FROM claim c JOIN gene g ON g.id = c.gene_id
                  WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted') AS genes,
                r.gene_rule, r.rhea_id, r.reactome_id, r.kegg_id, r.bigg_id, r.metanetx_id,
                (SELECT array_agg(p.name ORDER BY p.name) FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
                  WHERE pr.reaction_id = r.id) AS pathways,
                (SELECT array_agg(DISTINCT g.gap_type) FROM gap g WHERE g.reaction_id = r.id) AS gaps
         FROM reaction r ORDER BY r.id`,
      );
      return {
        type: "text/tab-separated-values",
        body: tsv(
          ["id", "name", "equation", "reversible", "spontaneous", "ec_codes", "genes", "gene_rule", "rhea_id", "reactome_id", "kegg_id", "bigg_id", "metanetx_id", "pathways", "gaps"],
          rows,
        ),
      };
    }
    case "metabolites.tsv": {
      const rows = await query(
        `SELECT id, name, formula, charge, chebi_id, hmdb_id, kegg_id, metanetx_id, pubchem_id, inchi, smiles,
                (SELECT array_agg(DISTINCT compartment_id) FROM reaction_participant rp WHERE rp.molecule_id = m.id) AS compartments
         FROM molecule m ORDER BY id`,
      );
      return {
        type: "text/tab-separated-values",
        body: tsv(["id", "name", "formula", "charge", "chebi_id", "hmdb_id", "kegg_id", "metanetx_id", "pubchem_id", "inchi", "smiles", "compartments"], rows),
      };
    }
    case "genes.tsv": {
      const rows = await query(
        `SELECT g.id AS ensembl_id, g.symbol, g.name, g.uniprot_id, g.entrez_id,
                (SELECT count(DISTINCT c.reaction_id)::int FROM claim c WHERE c.gene_id = g.id AND c.status = 'accepted') AS reactions
         FROM gene g ORDER BY g.symbol NULLS LAST, g.id`,
      );
      return { type: "text/tab-separated-values", body: tsv(["ensembl_id", "symbol", "name", "uniprot_id", "entrez_id", "reactions"], rows) };
    }
    case "gaps.tsv": {
      const rows = await query(
        `SELECT g.gap_type, g.reaction_id, r.name AS reaction_name, g.molecule_id, m.name AS molecule_name, g.compartment_id,
                (SELECT array_agg(p.name ORDER BY p.name) FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
                  WHERE pr.reaction_id = g.reaction_id) AS pathways
         FROM gap g LEFT JOIN reaction r ON r.id = g.reaction_id LEFT JOIN molecule m ON m.id = g.molecule_id
         ORDER BY g.gap_type, g.reaction_id, g.molecule_id`,
      );
      return {
        type: "text/tab-separated-values",
        body: tsv(["gap_type", "reaction_id", "reaction_name", "molecule_id", "molecule_name", "compartment_id", "pathways"], rows),
      };
    }
    case "evidence.tsv": {
      const rows = await query(
        `SELECT c.id AS claim_id, c.predicate, c.reaction_id, g.symbol AS gene_symbol, c.gene_id, c.source_id AS source,
                c.submission_id, e.kind AS evidence_kind, e.ref AS evidence_ref, t.evidence_type, et.eco_id
         FROM claim c LEFT JOIN gene g ON g.id = c.gene_id LEFT JOIN evidence e ON e.claim_id = c.id
         LEFT JOIN evidence_typed t ON t.evidence_id = e.id LEFT JOIN evidence_type et ON et.id = t.evidence_type
         WHERE c.status = 'accepted' ORDER BY c.reaction_id, c.id`,
      );
      return {
        type: "text/tab-separated-values",
        body: tsv(["claim_id", "predicate", "reaction_id", "gene_symbol", "gene_id", "source", "submission_id", "evidence_kind", "evidence_ref", "evidence_type", "eco_id"], rows),
      };
    }
    case "contributions.tsv": {
      const rows = await query(
        `SELECT s.id, s.kind, s.gap_type, s.reaction_id, s.molecule_id, s.compartment_id, g.symbol AS gene_symbol,
                s.citation_kind, s.citation, s.note, u.name AS author,
                CASE WHEN u.id ~ '^\\d{4}-\\d{4}-\\d{4}-\\d{3}[0-9X]$' THEN u.id END AS author_orcid,
                s.created_at::date AS submitted, s.resolved_at::date AS accepted
         FROM submission s JOIN app_user u ON u.id = s.user_id LEFT JOIN gene g ON g.id = s.gene_id
         WHERE s.status = 'accepted' ORDER BY s.resolved_at`,
      );
      return {
        type: "text/tab-separated-values",
        body: tsv(
          ["id", "kind", "gap_type", "reaction_id", "molecule_id", "compartment_id", "gene_symbol", "citation_kind", "citation", "note", "author", "author_orcid", "submitted", "accepted"],
          rows,
        ),
      };
    }
    case "network.sbml":
      return { type: "application/sbml+xml", body: await buildSbml() };
  }
}

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
/** SBML ids must match [A-Za-z_][A-Za-z0-9_]*. */
const sid = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_").replace(/^([^A-Za-z_])/, "_$1");

/** SBML for the whole network, or for the reactions of one pathway. */
export async function buildSbml(pathwayId?: string): Promise<string> {
  const version = await dataVersion();
  const filter = pathwayId ? `WHERE r.id IN (SELECT reaction_id FROM pathway_reaction WHERE pathway_id = $1)` : "";
  const params = pathwayId ? [pathwayId] : [];
  const [reactions, participants, species, genes, pathways, compartments, claims] = await Promise.all([
    query(`SELECT r.id, r.name, r.reversible, r.ec_codes, r.rhea_id FROM reaction r ${filter} ORDER BY r.id`, params),
    query(
      `SELECT rp.reaction_id, rp.molecule_id, rp.compartment_id, rp.stoichiometry::float AS s
       FROM reaction_participant rp JOIN reaction r ON r.id = rp.reaction_id ${filter}`,
      params,
    ),
    query(
      `SELECT DISTINCT m.id, m.name, m.formula, m.charge::float AS charge, m.chebi_id, m.hmdb_id, m.kegg_id, rp.compartment_id
       FROM reaction_participant rp JOIN molecule m ON m.id = rp.molecule_id JOIN reaction r ON r.id = rp.reaction_id ${filter}`,
      params,
    ),
    query(
      `SELECT DISTINCT g.id, g.symbol, g.uniprot_id FROM claim c JOIN gene g ON g.id = c.gene_id JOIN reaction r ON r.id = c.reaction_id
       ${filter ? `${filter} AND` : "WHERE"} c.predicate = 'catalyzed_by' AND c.status = 'accepted'`,
      params,
    ),
    query(
      `SELECT p.id, p.name, array_agg(pr.reaction_id) AS reactions FROM pathway p JOIN pathway_reaction pr ON pr.pathway_id = p.id
       ${pathwayId ? "WHERE p.id = $1" : ""} GROUP BY p.id ORDER BY p.name`,
      params,
    ),
    query(`SELECT id, name FROM compartment ORDER BY id`),
    query(
      `SELECT c.reaction_id, array_agg(DISTINCT c.gene_id) AS genes FROM claim c JOIN reaction r ON r.id = c.reaction_id
       ${filter ? `${filter} AND` : "WHERE"} c.predicate = 'catalyzed_by' AND c.status = 'accepted' GROUP BY c.reaction_id`,
      params,
    ),
  ]);
  const partsBy = new Map<string, typeof participants>();
  for (const p of participants) {
    const list = partsBy.get(p.reaction_id) ?? [];
    list.push(p);
    partsBy.set(p.reaction_id, list);
  }
  const genesBy = new Map(claims.map((c) => [c.reaction_id as string, c.genes as string[]]));
  const usedComps = new Set(species.map((s) => s.compartment_id));
  const spId = (m: string, c: string) => sid(`M_${m}_${c}`);
  const out: string[] = [];
  const modelId = sid(pathwayId ? `pathways_${pathwayId}` : "pathways_human");
  out.push(
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<sbml xmlns="http://www.sbml.org/sbml/level3/version1/core" level="3" version="1" sboTerm="SBO:0000624"`,
    `      xmlns:fbc="http://www.sbml.org/sbml/level3/version1/fbc/version2" fbc:required="false"`,
    `      xmlns:groups="http://www.sbml.org/sbml/level3/version1/groups/version1" groups:required="false">`,
    `  <model id="${modelId}" name="${esc(pathwayId ? pathways[0]?.name : "Human metabolism (Pathways)")}" fbc:strict="false">`,
    `    <notes><body xmlns="http://www.w3.org/1999/xhtml"><p>Exported from Pathways on ${version.generatedAt.slice(0, 10)}. Data version: ${esc(version.label)}. Network from Human-GEM (CC BY 4.0) plus accepted community contributions (CC BY 4.0). Flux bounds are not included.</p></body></notes>`,
    `    <listOfCompartments>`,
  );
  for (const c of compartments) {
    if (usedComps.has(c.id)) out.push(`      <compartment id="${sid(`C_${c.id}`)}" name="${esc(c.name)}" constant="true"/>`);
  }
  out.push(`    </listOfCompartments>`, `    <listOfSpecies>`);
  for (const s of species) {
    const attrs = [
      `id="${spId(s.id, s.compartment_id)}"`,
      `name="${esc(s.name)}"`,
      `compartment="${sid(`C_${s.compartment_id}`)}"`,
      `hasOnlySubstanceUnits="false" boundaryCondition="false" constant="false"`,
      s.charge !== null ? `fbc:charge="${Math.round(s.charge)}"` : "",
      s.formula ? `fbc:chemicalFormula="${esc(s.formula)}"` : "",
      `metaid="${spId(s.id, s.compartment_id)}"`,
    ].filter(Boolean);
    const refs = [
      s.chebi_id && `https://identifiers.org/${s.chebi_id.startsWith("CHEBI:") ? s.chebi_id : `CHEBI:${s.chebi_id}`}`,
      s.hmdb_id && `https://identifiers.org/hmdb:${s.hmdb_id}`,
      s.kegg_id && `https://identifiers.org/kegg.compound:${s.kegg_id}`,
    ].filter(Boolean) as string[];
    out.push(`      <species ${attrs.join(" ")}>${annotation(spId(s.id, s.compartment_id), refs)}</species>`);
  }
  out.push(`    </listOfSpecies>`, `    <listOfReactions>`);
  for (const r of reactions) {
    const parts = partsBy.get(r.id) ?? [];
    const refs = [
      ...((r.ec_codes as string[]) ?? []).map((e) => `https://identifiers.org/ec-code:${e}`),
      r.rhea_id && `https://identifiers.org/rhea:${String(r.rhea_id).replace(/^RHEA:/, "")}`,
    ].filter(Boolean) as string[];
    const rid = sid(`R_${r.id}`);
    out.push(`      <reaction id="${rid}" metaid="${rid}" name="${esc(r.name)}" reversible="${r.reversible}" fast="false">`);
    if (refs.length) out.push(`        ${annotation(rid, refs)}`);
    const reactants = parts.filter((p) => p.s < 0);
    const products = parts.filter((p) => p.s > 0);
    if (reactants.length) {
      out.push(`        <listOfReactants>`);
      for (const p of reactants) out.push(`          <speciesReference species="${spId(p.molecule_id, p.compartment_id)}" stoichiometry="${fmt(-p.s)}" constant="true"/>`);
      out.push(`        </listOfReactants>`);
    }
    if (products.length) {
      out.push(`        <listOfProducts>`);
      for (const p of products) out.push(`          <speciesReference species="${spId(p.molecule_id, p.compartment_id)}" stoichiometry="${fmt(p.s)}" constant="true"/>`);
      out.push(`        </listOfProducts>`);
    }
    const gs = genesBy.get(r.id) ?? [];
    if (gs.length) {
      out.push(`        <fbc:geneProductAssociation>`);
      if (gs.length === 1) out.push(`          <fbc:geneProductRef fbc:geneProduct="${sid(`G_${gs[0]}`)}"/>`);
      else {
        out.push(`          <fbc:or>`);
        for (const g of gs) out.push(`            <fbc:geneProductRef fbc:geneProduct="${sid(`G_${g}`)}"/>`);
        out.push(`          </fbc:or>`);
      }
      out.push(`        </fbc:geneProductAssociation>`);
    }
    out.push(`      </reaction>`);
  }
  out.push(`    </listOfReactions>`);
  if (genes.length) {
    out.push(`    <fbc:listOfGeneProducts>`);
    for (const g of genes) {
      const gid = sid(`G_${g.id}`);
      const refs = [`https://identifiers.org/ensembl:${g.id}`, g.uniprot_id && `https://identifiers.org/uniprot:${g.uniprot_id}`].filter(Boolean) as string[];
      out.push(`      <fbc:geneProduct fbc:id="${gid}" metaid="${gid}" fbc:label="${esc(g.symbol ?? g.id)}" fbc:name="${esc(g.symbol ?? g.id)}">${annotation(gid, refs)}</fbc:geneProduct>`);
    }
    out.push(`    </fbc:listOfGeneProducts>`);
  }
  if (pathways.length) {
    out.push(`    <groups:listOfGroups>`);
    for (const p of pathways) {
      out.push(`      <groups:group groups:id="${sid(`P_${p.id}`)}" groups:name="${esc(p.name)}" groups:kind="partonomy">`, `        <groups:listOfMembers>`);
      for (const r of p.reactions as string[]) out.push(`          <groups:member groups:idRef="${sid(`R_${r}`)}"/>`);
      out.push(`        </groups:listOfMembers>`, `      </groups:group>`);
    }
    out.push(`    </groups:listOfGroups>`);
  }
  out.push(`  </model>`, `</sbml>`, ``);
  return out.join("\n");
}

function annotation(metaid: string, refs: string[]): string {
  if (!refs.length) return "";
  return (
    `<annotation><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:bqbiol="http://biomodels.net/biology-qualifiers/">` +
    `<rdf:Description rdf:about="#${metaid}"><bqbiol:is><rdf:Bag>` +
    refs.map((r) => `<rdf:li rdf:resource="${esc(r)}"/>`).join("") +
    `</rdf:Bag></bqbiol:is></rdf:Description></rdf:RDF></annotation>`
  );
}
