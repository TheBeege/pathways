/**
 * How to cite Pathways, a data release, a single page, and the sources Pathways draws from.
 * Everything here is plain data and string builders, so server pages and the client "Cite this" box share it.
 */

export const TITLE = "Pathways: an open, community-curated map of human metabolism";
export const AUTHOR = "Pathways contributors";
export const REPO = "https://github.com/TheBeege/pathways";
export const RELEASES = `${REPO}/releases`;

/**
 * The Zenodo concept DOI (always resolves to the newest data release), once releases are archived on Zenodo.
 * Set ZENODO_CONCEPT_DOI (for example "10.5281/zenodo.1234567") in the site's environment; null until then.
 */
export function conceptDoi(): string | null {
  const v = (process.env.ZENODO_CONCEPT_DOI ?? process.env.NEXT_PUBLIC_ZENODO_CONCEPT_DOI ?? "").trim();
  return v ? v.replace(/^https?:\/\/doi\.org\//, "") : null;
}

export interface Reference {
  /** Short label, e.g. "Luo et al. 2026". */
  short: string;
  /** Full reference in Vancouver-like style, without the DOI. */
  text: string;
  doi?: string;
}

export interface SourceCitation {
  id: string;
  name: string;
  url: string;
  license: string;
  licenseUrl?: string;
  /** What Pathways takes from it. */
  use: string;
  /** "required": the licence or the provider requires credit; "requested": the provider asks to be cited; "links": identifiers only. */
  ask: "required" | "requested" | "links";
  /** The provider's own wording or rule, paraphrased. */
  rule: string;
  references: Reference[];
  /** Where the provider states its citation rules. */
  policyUrl?: string;
}

const CC_BY = "https://creativecommons.org/licenses/by/4.0/";
const CC0 = "https://creativecommons.org/publicdomain/zero/1.0/";

export const HUMAN2: Reference = {
  short: "Luo et al. 2026",
  text: "Luo J, Wang H, Moyer D, Guo Z, Robinson JL, Gustafsson J, Anton M, Chen Y, Kerkhoven EJ, Nielsen J, Li F. Reconstruction of human metabolic models with large language models. Proc Natl Acad Sci USA. 2026;123(15):e2516511123.",
  doi: "10.1073/pnas.2516511123",
};

export const HUMAN1: Reference = {
  short: "Robinson et al. 2020",
  text: "Robinson JL, Kocabaş P, Wang H, et al. An atlas of human metabolism. Sci Signal. 2020;13(624):eaaz1482.",
  doi: "10.1126/scisignal.aaz1482",
};

/** Sources in the order a reader is most likely to need them. */
export const SOURCES: SourceCitation[] = [
  {
    id: "human-gem",
    name: "Human-GEM (Human2)",
    url: "https://github.com/SysBioChalmers/Human-GEM",
    license: "CC BY 4.0",
    licenseUrl: CC_BY,
    use: "The reaction network: every reaction, metabolite, enzyme association, compartment and pathway, plus its quality-check results.",
    ask: "required",
    rule: "CC BY 4.0 requires credit. The Human-GEM README asks users of Human2 (Human-GEM 2.x, which Pathways uses) to cite Luo et al. 2026, and users of Human1 to cite Robinson et al. 2020. Cite both if you are unsure.",
    references: [HUMAN2, HUMAN1],
    policyUrl: "https://github.com/SysBioChalmers/Human-GEM#citation",
  },
  {
    id: "uniprot",
    name: "UniProt",
    url: "https://www.uniprot.org",
    license: "CC BY 4.0",
    licenseUrl: CC_BY,
    use: "Enzyme function, catalytic activity, kinetics, subunits and literature evidence on gene pages, and candidate enzymes for orphan reactions.",
    ask: "required",
    rule: "UniProt data is CC BY 4.0, so credit is required. UniProt asks you to cite its latest Nucleic Acids Research paper.",
    references: [
      {
        short: "UniProt Consortium 2025",
        text: "The UniProt Consortium. UniProt: the Universal Protein Knowledgebase in 2025. Nucleic Acids Res. 2025;53(D1):D609–D617.",
        doi: "10.1093/nar/gkae1010",
      },
    ],
    policyUrl: "https://www.uniprot.org/help/publications",
  },
  {
    id: "hpa",
    name: "Human Protein Atlas",
    url: "https://www.proteinatlas.org",
    license: "CC BY 4.0",
    licenseUrl: CC_BY,
    use: "RNA expression by tissue (consensus nTPM) on gene pages and in the funding view.",
    ask: "required",
    rule: "The Human Protein Atlas asks for two things whenever its data is shown: one of its publications (for tissue data, Uhlén et al. 2015) and the website, “Human Protein Atlas proteinatlas.org”, ideally with the version, for example v24.proteinatlas.org.",
    references: [
      {
        short: "Uhlén et al. 2015",
        text: "Uhlén M, Fagerberg L, Hallström BM, et al. Tissue-based map of the human proteome. Science. 2015;347(6220):1260419.",
        doi: "10.1126/science.1260419",
      },
    ],
    policyUrl: "https://www.proteinatlas.org/about/licence",
  },
  {
    id: "reactome",
    name: "Reactome",
    url: "https://reactome.org",
    license: "CC0 (data), CC BY 4.0 (diagrams and text)",
    licenseUrl: CC0,
    use: "Which Reactome pathways each gene takes part in, and links from reactions to Reactome.",
    ask: "requested",
    rule: "Reactome data is CC0, so attribution is encouraged rather than required. Reactome asks users to cite its latest knowledgebase paper.",
    references: [
      {
        short: "Ragueneau et al. 2026",
        text: "Ragueneau E, Gong C, et al. The Reactome Knowledgebase 2026. Nucleic Acids Res. 2026;54(D1):D673–D681.",
        doi: "10.1093/nar/gkaf1223",
      },
    ],
    policyUrl: "https://reactome.org/pages/about/license-agreement/",
  },
  {
    id: "hgnc",
    name: "HGNC",
    url: "https://www.genenames.org",
    license: "Free to use (no restrictions stated)",
    use: "Gene symbols and EC numbers used to suggest candidate enzymes, and pseudogenes that show an enzyme was lost in humans.",
    ask: "requested",
    rule: "HGNC asks authors to cite its latest paper and the database itself as “HGNC Database, HUGO Gene Nomenclature Committee (HGNC), www.genenames.org”, with the month and year the data was retrieved.",
    references: [
      {
        short: "Seal et al. 2026",
        text: "Seal RL, Braschi B, Gray K, et al. Genenames.org: the HGNC and PGNC resources in 2026. Nucleic Acids Res. 2026;54(D1):D1098–D1107.",
        doi: "10.1093/nar/gkaf1229",
      },
    ],
    policyUrl: "https://www.genenames.org/help/faq/",
  },
  {
    id: "macaw",
    name: "MACAW",
    url: "https://github.com/Devlin-Moyer/macaw",
    license: "Results published by Human-GEM (CC BY 4.0)",
    licenseUrl: CC_BY,
    use: "Error flags on reactions (dead ends, loops, duplicates, dilution), read from Human-GEM's own test results.",
    ask: "requested",
    rule: "If your work relies on the model-check flags, cite the MACAW paper.",
    references: [
      {
        short: "Moyer et al. 2025",
        text: "Moyer DC, Reimertz J, Segrè D, Fuxman Bass JI. MACAW: a method for semi-automatic detection of errors in genome-scale metabolic models. Genome Biol. 2025;26.",
        doi: "10.1186/s13059-025-03533-6",
      },
    ],
  },
  {
    id: "europepmc",
    name: "Europe PMC",
    url: "https://europepmc.org",
    license: "Metadata CC0",
    licenseUrl: CC0,
    use: "Titles, abstracts and links for the papers cited as evidence, and paper lookups when contributors add evidence.",
    ask: "requested",
    rule: "Europe PMC metadata is free to reuse. Europe PMC asks users of its services to cite its latest paper.",
    references: [
      {
        short: "Rosonovski et al. 2024",
        text: "Rosonovski S, Levchenko M, Bhatnagar R, et al. Europe PMC in 2023. Nucleic Acids Res. 2024;52(D1):D1668–D1676.",
        doi: "10.1093/nar/gkad1085",
      },
    ],
    policyUrl: "https://europepmc.org/Help",
  },
  {
    id: "ncbi-gene",
    name: "NCBI Gene",
    url: "https://www.ncbi.nlm.nih.gov/gene",
    license: "Public domain (US government work)",
    use: "How many papers each gene has (gene2pubmed), as a measure of research attention in the funding view.",
    ask: "requested",
    rule: "NCBI data is in the public domain. NCBI asks users to acknowledge it, usually by citing its annual database resources paper.",
    references: [
      {
        short: "Sayers et al. 2026",
        text: "Sayers EW, Bolton EE, Fine AM, et al. Database resources of the National Center for Biotechnology Information in 2026. Nucleic Acids Res. 2026;54(D1):D20–D27.",
        doi: "10.1093/nar/gkaf1060",
      },
    ],
    policyUrl: "https://www.ncbi.nlm.nih.gov/home/about/policies/",
  },
  {
    id: "rhea",
    name: "Rhea",
    url: "https://www.rhea-db.org",
    license: "CC BY 4.0",
    licenseUrl: CC_BY,
    use: "Reaction identifiers only (taken from Human-GEM's cross-references), shown as links. Pathways copies no Rhea content.",
    ask: "links",
    rule: "Cite Rhea if you follow the links and use its reactions or chemistry in your work.",
    references: [
      {
        short: "Bansal et al. 2022",
        text: "Bansal P, Morgat A, Axelsen KB, et al. Rhea, the reaction knowledgebase in 2022. Nucleic Acids Res. 2022;50(D1):D693–D700.",
        doi: "10.1093/nar/gkab1016",
      },
    ],
  },
  {
    id: "chebi",
    name: "ChEBI",
    url: "https://www.ebi.ac.uk/chebi/",
    license: "CC BY 4.0",
    licenseUrl: CC_BY,
    use: "Metabolite identifiers only (taken from Human-GEM's cross-references), shown as links. Pathways copies no ChEBI content.",
    ask: "links",
    rule: "Cite ChEBI if you follow the links and use its chemical data in your work.",
    references: [
      {
        short: "Malik et al. 2026",
        text: "Malik A, Arsalan M, Moreno C, et al. ChEBI: re-engineered for a sustainable future. Nucleic Acids Res. 2026;54(D1):D1768–D1778.",
        doi: "10.1093/nar/gkaf1271",
      },
    ],
    policyUrl: "https://www.ebi.ac.uk/chebi/about",
  },
];

/** Sources every user of Pathways data relies on, whatever page they cite. */
export const ALWAYS_CITE: Reference[] = [HUMAN2, HUMAN1];

export const refWithDoi = (r: Reference) => (r.doi ? `${r.text} doi:${r.doi}` : r.text);

// ------------------------------------------------------------------ builders

export interface CiteTarget {
  /** What is cited: the whole site, or a page. */
  kind: "site" | "pathway" | "reaction" | "release";
  /** Page title (pathway or reaction name), or the release tag. */
  name?: string;
  /** Stable id: pathway id, reaction id, or release tag. */
  id?: string;
  /** Absolute URL of the cited page. */
  url: string;
  /** Data version label, e.g. "Human-GEM 2.1.1 + 3 community contributions (to 2026-12-14)". */
  version: string;
  /** Access date, YYYY-MM-DD. */
  accessed: string;
  doi?: string | null;
}

const KIND_LABEL = { site: "", pathway: "Pathway", reaction: "Reaction", release: "Data release" } as const;

function year(date: string): string {
  return date.slice(0, 4);
}

/** Plain-text citation, close to APA/Vancouver for web resources. */
export function plainCitation(t: CiteTarget): string {
  const doi = t.doi ? ` doi:${t.doi}` : "";
  if (t.kind === "site") {
    return `${AUTHOR}. ${TITLE}. Data version: ${t.version}. ${t.url} (accessed ${t.accessed}).${doi}`;
  }
  if (t.kind === "release") {
    return `${AUTHOR}. ${TITLE}. Data release ${t.id} (${t.version}). ${t.url}.${doi}`;
  }
  return `${AUTHOR}. ${t.name} [${KIND_LABEL[t.kind].toLowerCase()} ${t.id}]. In: ${TITLE}. Data version: ${t.version}. ${t.url} (accessed ${t.accessed}).${doi}`;
}

function bibEscape(s: string): string {
  return s.replace(/\\/g, "\\textbackslash{}").replace(/([{}&%$#_])/g, "\\$1").replace(/~/g, "\\textasciitilde{}").replace(/\^/g, "\\textasciicircum{}");
}

/** A BibTeX key made of letters, digits and dashes. */
export function bibKey(t: CiteTarget): string {
  const part = (t.id ?? "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return ["pathways", part, year(t.accessed)].filter(Boolean).join("-").toLowerCase();
}

export function bibtexCitation(t: CiteTarget): string {
  const title =
    t.kind === "site" ? TITLE : t.kind === "release" ? `${TITLE}, data release ${t.id}` : `${t.name} (${KIND_LABEL[t.kind].toLowerCase()} ${t.id})`;
  const fields: [string, string][] = [
    ["author", `{${AUTHOR}}`],
    ["title", `{${bibEscape(title)}}`],
    ...(t.kind === "pathway" || t.kind === "reaction" ? ([["booktitle", `{${bibEscape(TITLE)}}`]] as [string, string][]) : []),
    ["year", `{${year(t.accessed)}}`],
    ["url", `{${t.url}}`],
    ...(t.doi ? ([["doi", `{${t.doi}}`]] as [string, string][]) : []),
    ["urldate", `{${t.accessed}}`],
    ["note", `{Data version: ${bibEscape(t.version)}}`],
  ];
  const entry = t.kind === "release" ? "dataset" : "misc";
  return `@${entry}{${bibKey(t)},\n${fields.map(([k, v]) => `  ${k} = ${v}`).join(",\n")}\n}`;
}

/** RIS, which Zotero, EndNote and Mendeley import. */
export function risCitation(t: CiteTarget): string {
  const title = t.kind === "site" ? TITLE : t.kind === "release" ? `${TITLE}, data release ${t.id}` : `${t.name} (${KIND_LABEL[t.kind].toLowerCase()} ${t.id})`;
  const lines: [string, string][] = [
    ["TY", t.kind === "release" ? "DATA" : "ELEC"],
    ["AU", AUTHOR],
    ["TI", title],
    ...(t.kind === "pathway" || t.kind === "reaction" ? ([["T2", TITLE]] as [string, string][]) : []),
    ["PY", year(t.accessed)],
    ["Y2", t.accessed.replace(/-/g, "/")],
    ["UR", t.url],
    ...(t.doi ? ([["DO", t.doi]] as [string, string][]) : []),
    ["N1", `Data version: ${t.version}`],
    ["ER", ""],
  ];
  return lines.map(([k, v]) => `${k}  - ${v}`.trimEnd()).join("\n") + "\n";
}

export const FORMATS = {
  text: { label: "Plain text", build: plainCitation, ext: "txt", mime: "text/plain" },
  bibtex: { label: "BibTeX", build: bibtexCitation, ext: "bib", mime: "application/x-bibtex" },
  ris: { label: "RIS", build: risCitation, ext: "ris", mime: "application/x-research-info-systems" },
} as const;
export type CiteFormat = keyof typeof FORMATS;
