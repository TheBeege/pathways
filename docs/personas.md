# Personas

These personas describe who will use Pathways and what they are trying to get done.
They were written **without reference to the current app**, on purpose: they are the
yardstick the app is measured against, not a description of it. The matching task list
is in [use-cases.md](use-cases.md).

They are grounded in published accounts of how metabolism researchers, biocurators,
students and self-experimenters actually work (sources at the end). They are still
hypotheses. The next step is to check them against a handful of real people from each
group (see "Validating these personas" below).

Priority follows the project direction: researchers first, curators because they are
who we hand curation to, then students and biohackers. Funders, research administrators
and policy analysts (P8–P10) were added later. Most aren't biochemists, but they decide where money and people go, which is how gaps actually get filled.

| # | Persona | Priority | One-line need |
|---|---------|----------|---------------|
| P1 | Maya, metabolic modeler | Primary | Trust and fix the reaction network her models run on |
| P2 | Daniel, wet-lab metabolism researcher | Primary | Understand what is known around *his* gene or metabolite, and map his data |
| P3 | Priya, professional biocurator | Primary (owner) | Keep the data correct with little time, and get credit for it |
| P4 | Tomás, PhD student hunting a project | Secondary | Find an open, tractable question with evidence to start from |
| P5 | Dr. Okafor, biochemical geneticist | Secondary | Go from an abnormal metabolite profile to candidate enzymes and genes |
| P6 | Jess, biochemistry or medical student | Secondary | See how pathways connect, without memorising the whole map |
| P7 | Sam, biohacker | Tertiary | Understand what a gene variant or supplement touches, and how sure anyone is |
| P8 | Renée, program officer at a funder | Secondary | See where human metabolism is poorly understood and which gaps a grant could close |
| P9 | Marcus, research development officer | Tertiary | Match his institution's people to gaps and funding calls |
| P10 | Aisha, science-policy analyst | Tertiary | Explain to non-scientists how much is still unknown, and where investment would pay off |

---

## P1 — Maya, metabolic modeler (systems biologist)

**Who.** Postdoc in a systems biology lab. Builds and runs genome-scale metabolic models
(GEMs) such as Human-GEM. Makes tissue- or tumour-specific models by combining the human
model with RNA-seq data, then runs flux balance analysis to predict which reactions
carry flux. Comfortable with Python/MATLAB (COBRApy, RAVEN), SBML and GitHub.

**What her work looks like.** A model either solves or it doesn't. Most of her time
goes into finding *why* a model can't make a metabolite it should, or makes something
from nothing. The usual culprits are a missing reaction, a wrong gene–protein–reaction
(GPR) rule, a reaction in the wrong compartment, a mass or charge imbalance, or a
metabolite with no producer or no consumer (a dead end). When she finds an error she
files a GitHub issue on Human-GEM, which is how that model is curated today.

**Goals**
- Check one reaction quickly: equation, compartment, GPR, balance, identifiers, evidence.
- Find every dead end and blocked reaction around a metabolite or subsystem.
- Know exactly which model version a fact came from, so her paper is reproducible.
- Get fixes into the model she uses, and get them back out (SBML, TSV, API).

**Frustrations**
- Identifiers don't line up across databases (about 12% of Human-GEM reactions have no
  standard cross-reference), so she maps IDs by hand.
- Errors she reports sit in an issue tracker for a long time, and the fix is invisible
  until the next release.
- Visual pathway maps that hide compartments and cofactors, so she can't tell if a map
  matches the model.

**What would make her come back.** Pathways shows the same reaction IDs as the model,
says which version it is, and lets her propose a fix in a minute with a citation.

**Quote (composite).** "I don't need a pretty picture. I need to know why this
metabolite can't be made, and whether anyone has a paper saying otherwise."

---

## P2 — Daniel, wet-lab metabolism researcher

**Who.** Associate professor in cancer metabolism. Runs mass-spec metabolomics and
RNA-seq on cell lines and patient samples. Strong biochemist, light coder (R, Excel,
web tools like MetaboAnalyst).

**What his work looks like.** He starts from a gene or a metabolite that came up in an
experiment, for example LDHA or 2-hydroxyglutarate. He wants to know which reactions
it is in, which enzymes and isoforms do them, where they are expressed, which
compartment, and what the key papers are. He also runs pathway enrichment on lists of
changed metabolites, which is easy to get wrong: results swing with the choice of
database, a missing background set makes p-values look far better than they are, and
hub metabolites like ATP appear in hundreds of pathways.

**Goals**
- Land on his gene or metabolite and see its neighbourhood in one screen.
- See how strong the evidence is for each step, and read the source papers.
- Paste a list of metabolites or genes (with fold changes) and see where they land.
- Publish a figure he can cite, with the data version.
- Once he publishes a paper that characterises an enzyme, get it into the record and
  get credit for it.

**Frustrations**
- Every database has a slightly different pathway, and none say why.
- Tools that report enrichment without saying which database version and background
  set they used.
- Long curation forms. He will give five minutes, not an afternoon.

**What would make him come back.** He can answer "what's known about my enzyme?" in
under a minute, and he gets a prompt to add his own paper when it comes out.

**Quote (composite).** "Is this step actually shown in human cells, or did someone copy
it from yeast in 1978?"

---

## P3 — Priya, professional biocurator (handoff owner)

**Who.** Biocurator at a pathway resource (the profile of people at Human-GEM/Metabolic
Atlas, WikiPathways or Reactome). PhD in biochemistry. Reads literature, extracts facts,
maps them to identifiers and ontologies, reviews community submissions, and talks to
the groups who use the data. Often on a short contract funded by grants that don't
budget for curation, so her time is very limited.

**What her work looks like.** Triage first: what's new, what's flagged, what's
disputed. Then check evidence against the paper, fix identifiers, merge duplicates and
decide on conflicting claims. Community curation projects show that drive-by
submissions are rare and uneven, while targeted invitations to authors work (PomBase
reached a 50% response rate by inviting authors within months of publication). Her job
includes running that loop.

**Goals**
- A queue ordered by what matters: new claims, flags, disputes, stale items.
- See a claim, its evidence and its history side by side, and decide in one action.
- Undo anything, and see who did what.
- Bulk operations: re-map identifiers, re-import from upstream, close a batch of
  duplicates.
- Send accepted changes upstream (for example as Human-GEM issues or pull requests).
- Count her own and contributors' curation work in a form she can report (ORCID,
  APICURON-style credit).

**Frustrations**
- Low-quality submissions that take longer to check than to do herself.
- Gamification that rewards volume over correctness.
- Her curation work being invisible to funders.

**What would make her adopt it.** It saves her time compared with her current tools,
quality control is in her hands, and the work is credited.

**Quote (composite).** "I'd rather have ten good submissions a month than a thousand
votes."

---

## P4 — Tomás, PhD student hunting a project

**Who.** Second-year PhD student in biochemistry or bioinformatics. Needs a thesis
chapter, a rotation project, or a small paper.

**What his work looks like.** He's looking for an open question that is small enough to
answer. Metabolism has plenty: in one survey about 23% of EC enzyme activities had no
known sequence ("orphan enzymes"), and a literature-and-database search found sequences
for a quarter of those, before any lab work. That search is a standard workflow: EC
number and names, then BRENDA and MetaCyc, PubMed, patents, then BLAST to verify.

**Goals**
- A list of gaps he can filter by type, difficulty and how much evidence exists already.
- For one gap: what is known, what was tried, who else is working on it.
- Claim a gap so he isn't duplicating someone's work, and record his progress.
- A visible record of what he solved, for his CV.

**Frustrations**
- Not knowing if a gap is truly open or just undocumented.
- Spending a week on something a lab solved in 2015.

**Quote (composite).** "Show me ten gaps where the answer is probably already in the
literature."

---

## P5 — Dr. Okafor, biochemical geneticist (clinical lab)

**Who.** Laboratory specialist in biochemical genetics. Interprets metabolite panels
(amino acids, organic acids, purines) and genetic variants for patients with suspected
inborn errors of metabolism.

**What her work looks like.** She starts with a pattern of high and low metabolites.
She works back to which blocked step would explain it, which enzyme does that step, and
which gene encodes it, then decides on follow-up tests. Published frameworks do exactly
this: they map altered markers onto curated pathways linking metabolites, enzymes
(UniProt), reactions (Rhea) and disorders (OMIM), and draw the network coloured by
fold change.

**Goals**
- Enter a set of up and down metabolites and see which steps sit between them.
- Go from a reaction to its enzyme, gene and any known disorder.
- Trust that the information is human-specific and sourced.

**Boundaries.** Pathways is a research reference, not a diagnostic tool. She needs to
see sources and evidence strength. She will not use anything that looks like it gives
a diagnosis.

**Quote (composite).** "Which enzyme sits between the thing that's high and the thing
that's low?"

---

## P6 — Jess, biochemistry or medical student

**Who.** Second-year undergraduate in biochemistry, or a first-year medical student
preparing for board exams.

**What her work looks like.** Biochemistry is taught as lists of enzymes and
intermediates, and students tend to memorise them. That adds load without showing how
pathways connect or fail in disease, and biochemistry is among the least retained basic
sciences. Studies of map-based teaching find that a reference map helps, but only when
introduced in small sections first, because the full map overwhelms.

**Goals**
- See one pathway simply, then zoom out to see what feeds it and what it feeds.
- Follow a metabolite across pathways ("where does acetyl-CoA go?").
- Understand why a step matters: regulation, disease, drug targets.
- Quiz herself.

**Frustrations**
- Expert tools full of cofactors, compartments and IDs on the first screen.
- Textbook diagrams that stop at the edge of the page.

**Quote (composite).** "I know glycolysis. I don't know how it connects to anything."

---

## P7 — Sam, biohacker

**Who.** Software engineer, health-optimisation hobbyist. Has 23andMe raw data, runs it
through third-party reports (for example "methylation" panels covering MTHFR, MTR,
COMT), reads forums and listens to podcasts, takes supplements, sometimes gets blood
work.

**What his work looks like.** He goes from a gene or supplement he's heard about to
"what does this actually do in my body?". He is curious, technical and motivated, but
not trained in biochemistry. He is the person most likely to over-read weak evidence.

**Goals**
- Look up a gene or nutrient (folate, B12, NAD+) and see the reactions it takes part in.
- Understand in plain language what a step does and what happens if it slows down.
- See how strong the evidence is, in words, not only scores.
- Contribute something useful (he's keen and has time).

**Risks to design for.** Pathways must not read as medical or supplement advice. Show
evidence strength plainly. His contributions are best routed to low-risk tasks
(identifier checks, finding papers, flagging problems) rather than votes on
biochemistry.

**Quote (composite).** "I have the slow MTHFR variant. What does that enzyme actually
do, and does it matter?"

---

## P8 — Renée, program officer at a research funder

**Who.** Program officer (or "program director") at a government funder such as an NIH
institute, UKRI or the ERC, or research director at a foundation or patient
organisation. PhD in a life science, but not in metabolism: she might be a
neuroscientist or an epidemiologist managing a metabolism portfolio. Reads summaries,
not reaction equations.

**What her work looks like.** She writes funding calls, steers applications, manages a
portfolio of grants, and reports to councils and boards on why the money went where it
did. Published accounts of how NIH institutes set priorities name the same inputs every
time: scientific need and opportunity, **gaps in funded research**, burden of disease,
public health need, and mission and budget. She does portfolio analysis (what are we
already funding?) and gap analysis (what isn't anyone funding?), and she has to show
her reasoning to non-specialists.

Two findings make her job harder in metabolism. First, attention follows history,
not importance: about 27% of human protein-coding genes have never been the focus of a
paper, genes reported by 1991 (16% of genes) still get about half the literature, and
NIH spending per gene tracks publication counts almost perfectly (Spearman 0.95). Second,
the cure for that has a known shape: NIH's Illuminating the Druggable Genome program
targeted understudied protein families directly and used small grants (R03) that could
grow into larger ones. Evidence gap maps, used by development funders such as 3ie, are
the established way to show a funder "where evidence is plentiful and where it's
missing" in one picture, while leaving the recommendation to them.

**Goals**
- One overview of human metabolism showing where knowledge is thin, in plain words.
- Weigh how little is known against how much it matters (disease links, how central the
  pathway is, how many other things depend on it).
- For a gap area, understand what kind of work would close it: a literature search, a
  computational study, or years of lab work. That decides the grant mechanism and size.
- Avoid funding what's already solved or already funded.
- Find who could do the work.
- Show a board or council the case, with sources, and later show what changed.

**Frustrations**
- Tools built for biochemists: identifiers, stoichiometry and compartments on the first
  screen.
- Counts with no denominator ("312 gaps") that she can't compare or explain.
- Being unable to tell a real unknown from a gap in the database.
- Applicants who all propose work on the same well-studied genes.

**Risks to design for.** She will quote whatever she sees. Every number needs a plain
definition, a date, a data version and its known limits, so a gap count isn't read as a
measure of scientific importance on its own. Pathways describes the landscape; it
doesn't tell her what to fund.

**What would make her come back.** She can build a one-page, defensible picture of
"where the unknowns are in human metabolism and what it would take to close them" in an
afternoon, and update it next year to show progress.

**Quote (composite).** "I don't need to know what the enzyme does. I need to know
whether a hundred-thousand-dollar grant would move it, and how I'd explain that to my
council."

---

## P9 — Marcus, research development officer (institution)

**Who.** Works in a university's office of the vice-president for research, in research
development or sponsored programs. Background in science administration; may have a
master's in biology from years ago. Supports dozens of departments, not one field.

**What his work looks like.** University research development offices scan for funding
calls, build interdisciplinary teams for large bids, run internal competitions for
"limited submission" calls (where a funder accepts only one or two applications per
institution), hand out seed grants, and advise leadership on strategic research areas
and core facility investments. He spends his day matching people to opportunities.

**Goals**
- When a call on metabolism or rare disease comes out, quickly understand which areas
  it touches and which are open.
- See which of his institution's researchers already work near a gap (through their
  papers and contributions), so he can assemble a team.
- Back up an internal selection or a seed-grant decision with something better than
  "it sounds important".
- Show leadership where the institution could stake out a distinctive area.

**Frustrations**
- Can't judge biochemistry himself, so he depends on faculty who each argue for their
  own area.
- Expertise directories that list keywords, not what people actually did.

**Quote (composite).** "Give me the three areas where this call, our people and an open
problem overlap."

---

## P10 — Aisha, science-policy analyst

**Who.** Analyst or adviser at a science agency, a legislative committee, a think tank,
or a rare-disease advocacy group. Trained in policy, economics or public health. Writes
briefings for people with no science background at all.

**What her work looks like.** She answers questions like "is basic metabolism research
underfunded?", "how much of human biology is still unknown?", or "should we fund the
databases researchers depend on?". The last one is live: the Global Biodata Coalition
lists 52 core biodata resources that most life science depends on, and says many lack
stable funding and there is no coordinated international plan to sustain them. Patient
groups are a growing source of research money too: the Chan Zuckerberg Initiative's
Rare As One program funds patient-led organisations to set research agendas for their
disease, and there are about 1,450 known inherited metabolic disorders. Priority-setting
methods such as the James Lind Alliance turn "uncertainties" into a ranked research
agenda with patients and clinicians, and she needs the evidence base those start from.

**Goals**
- Headline figures she can cite: how many reactions, enzymes or pathways in human
  metabolism lack direct human evidence, with a date and source.
- Trends: is the unknown shrinking, and where?
- Link gaps to diseases and patient groups, in words a legislator understands.
- A shareable chart or short summary she can put in a briefing, with a citation.

**Risks to design for.** Figures will be taken out of context. Each one needs its
definition and caveats attached, in a form that survives copy and paste.

**Quote (composite).** "Can you give me one sentence and one chart on how much of human
metabolism we still don't understand?"

---

## Who Pathways is not for (anti-personas)

- **People seeking medical, dosing or supplement advice.** We point them to clinicians.
- **Non-human organisms.** Pathways is human metabolism only. Microbiome, plant and
  model-organism users are better served by MetaCyc, KEGG or BiGG.
- **Flux simulation.** Pathways feeds modeling tools with clean data; it doesn't run
  simulations.
- **Automatic funding decisions or researcher rankings.** Pathways shows where knowledge
  is thin and who has worked nearby. It doesn't score grant applications, rank
  researchers or institutions, or say what should be funded. Like an evidence gap map,
  it informs the decision and leaves it to people.

## What the research says about contribution and gamification

These findings shape how contributors are asked to help:

1. **Drive-by crowdsourcing mostly failed** in biology databases. SGD dropped its
   submission tool for lack of use; EcoliWiki fell from about 46 contributors a year to
   about 10. (Gene Wiki got many editors, but its free text can't be computed on.)
2. **Targeted, timely asks work.** Inviting authors right after they publish, with a
   short structured form and a named curator, got 44–50% response (FlyBase, PomBase).
3. **Credit matters more than points.** Curators and researchers value ORCID-linked,
   citable credit (APICURON, Contributor Roles Taxonomy). Leaderboards help only when
   they reward accepted, correct work.
4. **Structure beats prose.** Contributions must be structured claims with evidence,
   not free text, or they can't be reviewed or computed on.

## Validating these personas

Before relying on these heavily, talk to two or three people from each of P1–P3 and one
or two from P4–P7. Good places to find them: Human-GEM GitHub issue authors, the
WikiPathways community, the International Society for Biocuration, metabolomics forums,
and biochemistry instructors. Ask each person to walk through the last time they did
one of the tasks in [use-cases.md](use-cases.md), and note where the persona was wrong.

## Sources

- Human-GEM contribution workflow: [Human-GEM wiki](https://github.com/SysBioChalmers/Human-GEM/wiki);
  Robinson et al. 2020, *Sci Signal*, "An atlas of human metabolism" ([PMC7331181](https://pmc.ncbi.nlm.nih.gov/articles/PMC7331181)).
- Biocurator work and pain points: "Working in biocuration: contemporary experiences and perspectives" ([PMC11817794](https://pmc.ncbi.nlm.nih.gov/articles/PMC11817794)).
- Community curation outcomes: Karp 2016, "Crowd-sourcing and author submission as alternatives to professional curation" ([PMC5199147](https://pmc.ncbi.nlm.nih.gov/articles/PMC5199147));
  Lock et al. 2020, "Community curation in PomBase" ([PMC7192550](https://pmc.ncbi.nlm.nih.gov/articles/PMC7192550/)).
- Pathway analysis pitfalls: "Avoiding the misuse of pathway analysis tools in environmental metabolomics" ([PMC9583613](https://pmc.ncbi.nlm.nih.gov/articles/PMC9583613/)).
- Orphan enzymes: Shearer et al. 2014, "Finding sequences for over 270 orphan enzymes" ([PMC4020792](https://pmc.ncbi.nlm.nih.gov/articles/PMC4020792)).
- Inborn errors workflow: urine biomarker pathway framework ([PMC10131334](https://pmc.ncbi.nlm.nih.gov/articles/PMC10131334)).
- Teaching metabolism with maps: ([PMC8360249](https://pmc.ncbi.nlm.nih.gov/articles/PMC8360249)).
- Biohacker methylation reports: [SelfDecode methylation FAQ](https://selfdecode.helpscoutdocs.com/article/890-methylation-pathway-report-faq).
- Funder priority setting: US GAO 2014, "NIH: Research Funding Priorities" ([GAO-14-246](https://www.gao.gov/products/gao-14-246));
  NIH, "Burden of Disease and NIH Funding Priorities" ([OSP](https://osp.od.nih.gov/burden-of-disease-and-nih-funding-priorities)).
- Understudied genes and funding: Stoeger et al. 2018, *PLoS Biol*, "Large-scale investigation of the reasons why potentially important genes are ignored" ([PMC6143198](https://pmc.ncbi.nlm.nih.gov/articles/PMC6143198)).
- Funding understudied proteins: NIH Illuminating the Druggable Genome ([NCATS summary](https://ncats.nih.gov/news-events/news/a-decade-long-program-investigating-understudied-proteins-builds-a-foundation-for-the-future); [Common Fund](https://commonfund.nih.gov/idg)).
- Evidence gap maps for funders: [3ie evidence gap maps](https://www.3ieimpact.org/evidence-hub/evidence-gap-maps);
  "Evidence and gap maps: a comparison of different approaches" ([PMC8428058](https://pmc.ncbi.nlm.nih.gov/articles/PMC8428058/)).
- Research development offices and limited submissions: for example [University of Iowa RDO](https://www.research.uiowa.edu/research-development-office).
- Data infrastructure funding: [Global Biodata Coalition explainer](https://globalbiodata.org/wp-content/uploads/GBC_Explainer_Updated_2024.pdf).
- Patient-led research funding: [CZI Rare As One](https://chanzuckerberg.com/rfa/rare-as-one/).
- Inherited metabolic disorders: Ferreira et al. 2021, *J Inherit Metab Dis*, "An international classification of inherited metabolic disorders (ICIMD)" ([PMID 33340416](https://pubmed.ncbi.nlm.nih.gov/33340416/)).
- Research priority setting with patients: James Lind Alliance method ([PMC5611574](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5611574/)).
