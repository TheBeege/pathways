"""Reviewed Human-GEM → Reactome pathway matches, for pathway summaries.

Matching by shared enzyme genes alone often lands on the wrong Reactome pathway: promiscuous
enzyme families pull in "Glucuronidation" or "Glutathione conjugation", and one shared complex
sent "Vitamin E metabolism" to "Complex I biogenesis". A wrong summary is worse than none, so a
pathway shows a Reactome summary only when its match is listed here.

Each entry is the Reactome pathway whose summary describes the Human-GEM pathway:
- the same id the gene matching found (confirmed), or
- a different id (the gene matching found a neighbour; use this one instead), or
- None: no Reactome pathway fits well enough. No summary, and no Reactome-seeded main route.

Pathways missing from this list (e.g. new in a Human-GEM release) get no summary, but keep the
gene-matched main route. Reviewed 2026-12-16 against the matches logged by the 15 Dec sync.
"""

from __future__ import annotations

REVIEWED: dict[str, str | None] = {
    # Confirmed: the gene match is the right pathway (sometimes its main part).
    "acylglycerides-metabolism": "R-HSA-1482883",  # Acyl chain remodeling of DAG and TAG
    "alanine-aspartate-and-glutamate-metabolism": "R-HSA-8964539",  # Glutamate and glutamine metabolism
    "androgen-metabolism": "R-HSA-193048",  # Androgen biosynthesis
    "beta-oxidation-of-di-unsaturated-fatty-acids-n-6-peroxisomal": "R-HSA-390247",
    "beta-oxidation-of-even-chain-fatty-acids-peroxisomal": "R-HSA-390247",
    "beta-oxidation-of-unsaturated-fatty-acids-n-7-peroxisomal": "R-HSA-390247",
    "beta-oxidation-of-unsaturated-fatty-acids-n-9-peroxisomal": "R-HSA-390247",
    "beta-oxidation-of-unsaturated-fatty-acids-n-7-mitochondrial": "R-HSA-77288",
    "beta-oxidation-of-unsaturated-fatty-acids-n-9-mitochondrial": "R-HSA-77288",
    "bile-acid-biosynthesis": "R-HSA-193368",
    "bile-acid-recycling": "R-HSA-159418",
    "biopterin-metabolism": "R-HSA-1474151",  # Tetrahydrobiopterin (BH4) synthesis
    "blood-group-biosynthesis": "R-HSA-9037629",  # Lewis blood group biosynthesis
    "butanoate-metabolism": "R-HSA-77111",  # Synthesis of ketone bodies
    "carnitine-shuttle-endoplasmic-reticular": "R-HSA-200425",
    "carnitine-shuttle-peroxisomal": "R-HSA-200425",
    "chondroitin-heparan-sulfate-biosynthesis": "R-HSA-2022928",
    "chondroitin-sulfate-degradation": "R-HSA-2024101",
    "cholesterol-biosynthesis-1-bloch-pathway": "R-HSA-6807047",
    "cholesterol-biosynthesis-2": "R-HSA-9969901",
    "eicosanoid-metabolism": "R-HSA-2162123",  # Synthesis of prostaglandins and thromboxanes
    "fatty-acid-elongation-even-chain": "R-HSA-75876",  # Synthesis of very long-chain fatty acyl-CoAs
    "fatty-acid-elongation-odd-chain": "R-HSA-75876",
    "folate-metabolism": "R-HSA-196757",
    "galactose-metabolism": "R-HSA-70370",
    "glucocorticoid-biosynthesis": "R-HSA-194002",
    "glutathione-metabolism": "R-HSA-174403",
    "glycolysis-gluconeogenesis": "R-HSA-70171",
    "glycosphingolipid-biosynthesis-ganglio-series": "R-HSA-9840309",
    "glycosphingolipid-biosynthesis-globo-series": "R-HSA-9840309",
    "heparan-sulfate-degradation": "R-HSA-2024096",
    "histidine-metabolism": "R-HSA-70921",
    "keratan-sulfate-biosynthesis": "R-HSA-2022854",
    "keratan-sulfate-degradation": "R-HSA-2022857",
    "nicotinate-and-nicotinamide-metabolism": "R-HSA-196807",
    "oxidative-phosphorylation": "R-HSA-611105",  # Respiratory electron transport
    "pantothenate-and-coa-metabolism": "R-HSA-196783",
    "pentose-and-glucuronate-interconversions": "R-HSA-5661270",  # Formation of xylulose-5-phosphate
    "pentose-phosphate-pathway": "R-HSA-71336",
    "phosphatidylinositol-phosphate-metabolism": "R-HSA-1660499",
    "porphyrin-metabolism": "R-HSA-189451",  # Heme biosynthesis
    "pyruvate-metabolism": "R-HSA-70268",
    "riboflavin-metabolism": "R-HSA-196843",
    "tricarboxylic-acid-cycle-and-glyoxylate-dicarboxylate-metabolism": "R-HSA-71403",
    "ubiquinone-synthesis": "R-HSA-2142789",
    "valine-leucine-and-isoleucine-metabolism": "R-HSA-70895",
    "vitamin-b6-metabolism": "R-HSA-964975",
    "vitamin-d-metabolism": "R-HSA-196791",
    # Better pathway than the gene match (which found one step, or a neighbour).
    "beta-oxidation-of-di-unsaturated-fatty-acids-n-6-mitochondrial": "R-HSA-77288",  # was one step
    "beta-oxidation-of-even-chain-fatty-acids-mitochondrial": "R-HSA-77289",  # was one step
    "beta-oxidation-of-odd-chain-fatty-acids-mitochondrial": "R-HSA-77289",  # was one step
    "beta-oxidation-of-poly-unsaturated-fatty-acids-mitochondrial": "R-HSA-77288",  # was one step
    "cholesterol-biosynthesis-3-kandustch-russell-pathway": "R-HSA-9969901",  # was the Bloch pathway
    "fatty-acid-oxidation": "R-HSA-77289",  # was very long-chain acyl-CoA synthesis
    # No good match: the gene match is about something else, or only a small part.
    "acyl-coa-hydrolysis": None,  # matched beta-oxidation
    "amino-sugar-and-nucleotide-sugar-metabolism": None,  # matched glycolysis
    "aminoacyl-trna-biosynthesis": None,  # matched selenoamino acid metabolism
    "arachidonic-acid-metabolism": None,  # matched glutathione conjugation
    "beta-oxidation-of-branched-chain-fatty-acids-mitochondrial": None,  # matched one step
    "beta-oxidation-of-phytanic-acid-peroxisomal": None,  # phytanic acid needs alpha-oxidation first
    "c5-branched-dibasic-acid-metabolism": None,  # matched the TCA cycle
    "cholesterol-metabolism": None,  # matched lanosterol biosynthesis only
    "cysteine-and-methionine-metabolism": None,  # matched methionine salvage only
    "drug-metabolism": None,  # matched glucuronidation only
    "estrogen-metabolism": None,  # matched glutathione conjugation
    "ether-lipid-metabolism": None,  # matched PC acyl chain remodelling
    "fatty-acid-activation-cytosolic": None,  # matched salicylate conjugation
    "fatty-acid-activation-endoplasmic-reticular": None,  # matched very long-chain acyl-CoA synthesis
    "fatty-acid-biosynthesis": None,  # matched alpha-linolenic acid metabolism
    "fatty-acid-biosynthesis-even-chain": None,  # matched ChREBP gene regulation
    "fatty-acid-biosynthesis-unsaturated": None,  # matched elongation only
    "fatty-acid-metabolism": None,  # matched sphingolipid catabolism
    "fructose-and-mannose-metabolism": None,  # matched fructose 2,6-bisphosphate regulation
    "glycerolipid-metabolism": None,  # matched phosphatidic acid synthesis only
    "glycerophospholipid-metabolism": None,  # matched phosphatidic acid synthesis only
    "glycosphingolipid-biosynthesis-lacto-and-neolacto-series": None,  # matched Lewis antigens only
    "glycosphingolipid-metabolism": None,  # matched catabolism only
    "inositol-phosphate-metabolism": None,  # matched plasma-membrane PIP synthesis only
    "linoleate-metabolism": None,  # matched glucuronidation
    "lipoic-acid-metabolism": None,  # matched iron-sulfur cluster biogenesis
    "metabolism-of-other-amino-acids": None,  # matched selenomethionine metabolism
    "octane-oxidation": None,  # matched sphingolipid catabolism
    "omega-3-fatty-acid-metabolism": None,  # matched elongation only
    "omega-6-fatty-acid-metabolism": None,  # matched elongation only
    "phenylalanine-tyrosine-and-tryptophan-biosynthesis": None,  # matched glucuronidation
    "propanoate-metabolism": None,  # matched branched-chain amino acid catabolism
    "prostaglandin-biosynthesis": None,  # matched glutathione conjugation
    "purine-metabolism": None,  # matched nucleotide phosphate interconversion only
    "pyrimidine-metabolism": None,  # matched nucleotide phosphate interconversion only
    "retinol-metabolism": None,  # matched glucuronidation
    "serotonin-and-melatonin-biosynthesis": None,  # matched ethanol oxidation
    "sphingolipid-metabolism": None,  # matched glycosphingolipid catabolism only
    "starch-and-sucrose-metabolism": None,  # matched glycogen synthesis only
    "steroid-metabolism": None,  # matched glucuronidation
    "sulfur-metabolism": None,  # matched iron-sulfur cluster biogenesis
    "terpenoid-backbone-biosynthesis": None,  # matched ubiquinol biosynthesis
    "thiamine-metabolism": None,  # matched the PDH complex
    "tryptophan-metabolism": None,  # matched EET synthesis
    "tyrosine-metabolism": None,  # matched glucuronidation
    "vitamin-e-metabolism": None,  # matched Complex I biogenesis
    "xenobiotics-metabolism": None,  # matched glucuronidation only
}
