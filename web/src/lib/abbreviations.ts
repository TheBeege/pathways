/**
 * Human-GEM names many metabolites by their abbreviation ("AKG", "OAA"). Newcomers can't read those,
 * so equations show the full name and keep the abbreviation as a tooltip.
 *
 * Two lists:
 * - EXPANDED: shown by full name, because the abbreviation is opaque outside the field.
 * - FAMILIAR: kept short (ATP, NADH, H2O are how every textbook writes them, and spelling them out
 *   would make equations unreadable), but still get the full name as a tooltip.
 */

const EXPANDED: Record<string, string> = {
  AKG: "2-oxoglutarate",
  OAA: "oxaloacetate",
  DHAP: "dihydroxyacetone phosphate",
  PEP: "phosphoenolpyruvate",
  SAM: "S-adenosyl-L-methionine",
  SAH: "S-adenosyl-L-homocysteine",
  GSH: "glutathione",
  GSSG: "glutathione disulfide",
  GSSH: "glutathione persulfide",
  THF: "tetrahydrofolate",
  PRPP: "phosphoribosyl pyrophosphate",
  PAPS: "3'-phosphoadenosine 5'-phosphosulfate",
  PAP: "adenosine 3',5'-bisphosphate",
  DHA: "docosahexaenoate (DHA)",
  EPA: "eicosapentaenoate (EPA)",
  DPA: "docosapentaenoate (DPA)",
  AICAR: "aminoimidazole carboxamide ribotide",
  FAICAR: "formamidoimidazole carboxamide ribotide",
  AIR: "aminoimidazole ribotide",
  GAR: "glycinamide ribotide",
  PNP: "4-nitrophenol",
  NAPQI: "N-acetyl-p-benzoquinone imine",
  cPMP: "cyclic pyranopterin monophosphate",
  XTP: "xanthosine triphosphate",
  "3-UMP": "uridine 3'-monophosphate",
  PGH3: "prostaglandin H3",
  "O2-": "superoxide",
  CO: "carbon monoxide",
  H2S: "hydrogen sulfide",
  VLDL: "very-low-density lipoprotein",
  LDL: "low-density lipoprotein",
  HDL: "high-density lipoprotein",
};

const BASES: Record<string, string> = { A: "adenosine", G: "guanosine", C: "cytidine", U: "uridine", T: "thymidine", I: "inosine", X: "xanthosine" };
const PHOSPHATES: Record<string, string> = { MP: "monophosphate", DP: "diphosphate", TP: "triphosphate" };

const FAMILIAR: Record<string, string> = {
  H2O: "water",
  O2: "oxygen",
  CO2: "carbon dioxide",
  H2O2: "hydrogen peroxide",
  NH3: "ammonia",
  "HCO3-": "bicarbonate",
  PPi: "pyrophosphate",
  Pi: "phosphate",
  NAD: "nicotinamide adenine dinucleotide",
  "NAD+": "nicotinamide adenine dinucleotide (oxidised)",
  NADH: "nicotinamide adenine dinucleotide (reduced)",
  NADP: "nicotinamide adenine dinucleotide phosphate",
  "NADP+": "nicotinamide adenine dinucleotide phosphate (oxidised)",
  NADPH: "nicotinamide adenine dinucleotide phosphate (reduced)",
  FAD: "flavin adenine dinucleotide",
  FADH2: "flavin adenine dinucleotide (reduced)",
  FMN: "flavin mononucleotide",
  FMNH2: "flavin mononucleotide (reduced)",
  CoA: "coenzyme A",
  cAMP: "cyclic AMP (cyclic adenosine monophosphate)",
  cGMP: "cyclic GMP (cyclic guanosine monophosphate)",
  DNA: "deoxyribonucleic acid",
  RNA: "ribonucleic acid",
  tRNA: "transfer RNA",
};

/** The full name for a metabolite abbreviation, or null when the name isn't one we know. */
export function fullName(name: string): string | null {
  if (EXPANDED[name]) return EXPANDED[name];
  if (FAMILIAR[name]) return FAMILIAR[name];
  // AMP, dGTP, UDP ...: nucleotides.
  const n = name.match(/^(d?)([AGCUTIX])(MP|DP|TP)$/);
  if (n) return `${n[1] ? "deoxy" : ""}${BASES[n[2]]} ${PHOSPHATES[n[3]]}`;
  // 20-HETE etc.: hydroxyeicosatetraenoic acids.
  const hete = name.match(/^(\d+)-HETE$/);
  if (hete) return `${hete[1]}-hydroxyeicosatetraenoate`;
  return null;
}

/**
 * What to show for a metabolite name: `label` is the text, `title` (if any) the tooltip.
 * Opaque abbreviations become their full name with the abbreviation in the tooltip;
 * familiar ones stay short with the full name in the tooltip.
 */
export function displayName(name: string): { label: string; title?: string } {
  const full = fullName(name);
  if (!full) return { label: name };
  if (EXPANDED[name] || /^\d+-HETE$/.test(name)) {
    return { label: full, title: `${name}: ${full}` };
  }
  return { label: name, title: `${name}: ${full}` };
}
