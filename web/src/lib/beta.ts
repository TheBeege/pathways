/**
 * The beta tester kit: what each kind of tester is asked to try (shown on /beta) and the feedback
 * form that reports back (/beta/feedback). Tracks follow the personas in docs/personas.md and
 * tasks follow the use cases in docs/use-cases.md, so results can be read against both.
 */

export interface BetaTask {
  id: string;
  title: string;
  /** What to do, in one or two sentences. */
  steps: string;
  href: string;
  linkLabel: string;
  /** What we most want to learn from this task. */
  question: string;
  /** Use case ids from docs/use-cases.md. */
  uc: string[];
}

export interface BetaTrack {
  id: string;
  label: string;
  /** Who this track is for, in the tester's words. */
  who: string;
  personas: string[];
  tasks: BetaTask[];
}

const lookUp: BetaTask = {
  id: "find",
  title: "Find something you know well",
  steps:
    "Use the search box at the top to find a gene, enzyme, metabolite or pathway you know well. Time yourself.",
  href: "/search",
  linkLabel: "Search",
  question: "Did you find it in under a minute? Is what the page says about it right?",
  uc: ["UC-01"],
};

const trust: BetaTask = {
  id: "trust",
  title: "Decide whether to trust one step",
  steps:
    "Open a reaction you know, for example lactate dehydrogenase, and read its trust level, enzyme genes and evidence.",
  href: "/reactions/MAR04388",
  linkLabel: "Lactate dehydrogenase",
  question: "Could you tell how well supported the step is, and would you cite it?",
  uc: ["UC-02"],
};

const report: BetaTask = {
  id: "report",
  title: "Report something wrong",
  steps:
    "Find any reaction, metabolite or gene that's wrong or incomplete and use “Report a problem” on its page. Sign in with ORCID first.",
  href: "/signin?next=/beta",
  linkLabel: "Sign in with ORCID",
  question: "Was reporting quick, and did the form let you say what was wrong?",
  uc: ["UC-05"],
};

export const BETA_TRACKS: BetaTrack[] = [
  {
    id: "modeler",
    label: "Metabolic modeler",
    who: "You build or use genome-scale models such as Human-GEM or Recon.",
    personas: ["P1"],
    tasks: [
      {
        id: "dead-ends",
        title: "Find dead ends in an area you know",
        steps: "Open the gap list, filter it to a pathway you know and look at the dead-end metabolites and orphan reactions.",
        href: "/gaps",
        linkLabel: "Gap list",
        question: "Are these real gaps, already solved, or artifacts of the model?",
        uc: ["UC-04"],
      },
      { ...trust, title: "Check one reaction against your model", question: "Do the identifiers, equation, compartment and evidence match what you know?" },
      {
        id: "download",
        title: "Download a release and cite it",
        steps: "Download the data (TSV or SBML) and copy the citation for that exact version.",
        href: "/downloads",
        linkLabel: "Downloads",
        question: "Could you load it into your tools, and is it clear which version you have?",
        uc: ["UC-09"],
      },
      {
        id: "api",
        title: "Get the same data from code",
        steps: "Try one call from the API docs, for example the gaps for a pathway.",
        href: "/api-docs",
        linkLabel: "API docs",
        question: "Is the API enough to script what you'd need?",
        uc: ["UC-20"],
      },
    ],
  },
  {
    id: "wetlab",
    label: "Wet-lab researcher",
    who: "You work at the bench on an enzyme, a metabolite or a disease and start from a gene or a hit list.",
    personas: ["P2"],
    tasks: [
      lookUp,
      trust,
      {
        id: "overlay",
        title: "Put your own hit list on the map",
        steps: "Paste 10 to 50 genes or metabolites from a recent experiment and see which pathways light up.",
        href: "/overlay",
        linkLabel: "Overlay",
        question: "Did it recognise your identifiers, and did the result tell you anything?",
        uc: ["UC-10"],
      },
      {
        id: "paper",
        title: "Add evidence from one of your papers",
        steps: "Paste the PubMed ID or DOI of a paper you wrote and tick what it shows.",
        href: "/contribute/paper",
        linkLabel: "Add evidence from a paper",
        question: "Would you do this for ORCID credit? What would stop you?",
        uc: ["UC-06"],
      },
    ],
  },
  {
    id: "curator",
    label: "Biocurator",
    who: "You curate a pathway, reaction or protein resource.",
    personas: ["P3"],
    tasks: [
      report,
      {
        id: "review",
        title: "Work the review queue",
        steps: "Open the review queue and look at what's waiting: contributions, problem reports and summaries.",
        href: "/review",
        linkLabel: "Review queue",
        question: "Is there enough on each item to decide? What would you need to trust a volunteer's submission?",
        uc: ["UC-07", "UC-08"],
      },
      {
        id: "checks",
        title: "Look at the gap-quality checks",
        steps: "Read how gaps are checked and what's left out of the list as model artifacts.",
        href: "/gaps/checks",
        linkLabel: "Gap checks",
        question: "Are these the right rules? What would you add or drop?",
        uc: ["UC-04", "UC-19"],
      },
      {
        id: "credit",
        title: "Judge the credit model",
        steps: "Look at the leaderboard and a contributor's record.",
        href: "/leaderboard",
        linkLabel: "Leaderboard",
        question: "Would this credit be worth something to the people you'd want contributing?",
        uc: ["UC-18"],
      },
    ],
  },
  {
    id: "gaphunter",
    label: "PhD student or postdoc looking for a project",
    who: "You're looking for an open question small enough to answer and big enough to matter.",
    personas: ["P4"],
    tasks: [
      {
        id: "good-gaps",
        title: "Find a gap worth working on",
        steps: "Start from the good first gaps, then filter by an area you care about.",
        href: "/gaps?good=1",
        linkLabel: "Good first gaps",
        question: "Did you find at least one gap you'd actually spend time on? Why or why not?",
        uc: ["UC-11"],
      },
      {
        id: "close-gap",
        title: "Close one gap",
        steps: "Follow the contributor guide for one good first gap and submit the evidence you find.",
        href: "/guide",
        linkLabel: "Contributor guide",
        question: "How long did it take, and where did you get stuck?",
        uc: ["UC-06", "UC-11"],
      },
      {
        id: "record",
        title: "See how your work is credited",
        steps: "Look at the leaderboard and your own contributor page after submitting.",
        href: "/leaderboard",
        linkLabel: "Leaderboard",
        question: "Would you put this record on a CV or share it with your PI?",
        uc: ["UC-18"],
      },
    ],
  },
  {
    id: "clinical",
    label: "Clinician or biochemical geneticist",
    who: "You work with inherited metabolic disorders and look things up one gene or disorder at a time.",
    personas: ["P5"],
    tasks: [
      {
        ...lookUp,
        id: "disorder-gene",
        title: "Look up the gene behind a disorder you know",
        steps: "Search for the gene behind a disorder you know well, for example LDHA, and read its diseases and reactions.",
        href: "/genes/ENSG00000134333",
        linkLabel: "LDHA",
        question: "Is what it says about the disorder right? Could you search by the disorder name instead?",
      },
      {
        id: "route",
        title: "Trace from what's high to what's low",
        steps: "Enter a metabolite that's raised and one that's low in a patient you remember and see which steps sit between them.",
        href: "/route",
        linkLabel: "Routes",
        question: "Does the route match what you'd expect? Is the enzyme you'd suspect on it?",
        uc: ["UC-13"],
      },
      report,
    ],
  },
  {
    id: "student",
    label: "Student or teacher",
    who: "You're learning or teaching metabolism.",
    personas: ["P6"],
    tasks: [
      {
        id: "learn",
        title: "Learn one pathway",
        steps: "Open glycolysis, read the summary and follow the main route on the map.",
        href: "/pathways/glycolysis-gluconeogenesis",
        linkLabel: "Glycolysis",
        question: "Could you follow it without a textbook open? What confused you?",
        uc: ["UC-15"],
      },
      {
        id: "flow",
        title: "See how pathways feed each other",
        steps: "Open the flow map and find where glycolysis leads.",
        href: "/map/flow",
        linkLabel: "Flow map",
        question: "Did the picture help you see how pathways connect?",
        uc: ["UC-14"],
      },
      {
        id: "route-learn",
        title: "Find a route between two molecules",
        steps: "Find the steps from glucose to lactate, then try a pair from your course.",
        href: "/route?from=glucose&to=L-lactate",
        linkLabel: "Glucose to lactate",
        question: "Did the route make sense?",
        uc: ["UC-13"],
      },
    ],
  },
  {
    id: "funder",
    label: "Funder, research office or policy",
    who: "You decide or advise where research money and attention go.",
    personas: ["P8", "P9", "P10"],
    tasks: [
      {
        id: "landscape",
        title: "See where metabolism is least understood",
        steps: "Open the funding view and pick an area.",
        href: "/landscape",
        linkLabel: "Funding view",
        question: "Could you explain the numbers to a colleague? Do you trust them?",
        uc: ["UC-23", "UC-24"],
      },
      {
        id: "brief",
        title: "Read a briefing",
        steps: "Open the briefing for an area and imagine sending it to a non-scientist.",
        href: "/landscape/brief",
        linkLabel: "Briefing",
        question: "Would you share it as is? What's missing?",
        uc: ["UC-27"],
      },
      {
        id: "compare",
        title: "Compare a portfolio with the gaps",
        steps: "Try the portfolio comparison with a few genes or areas you fund.",
        href: "/landscape/compare",
        linkLabel: "Compare",
        question: "Is this a comparison you'd actually make?",
        uc: ["UC-29"],
      },
    ],
  },
];

export const OTHER_TRACK: BetaTrack = {
  id: "other",
  label: "Something else",
  who: "None of these fit. Try the first task and anything else you like.",
  personas: [],
  tasks: [lookUp, trust, report],
};

export const ALL_TRACKS = [...BETA_TRACKS, OTHER_TRACK];

export function findTrack(id: string | null | undefined): BetaTrack | undefined {
  return ALL_TRACKS.find((t) => t.id === id);
}

export const TASK_RESULTS = {
  worked: "Worked",
  partly: "Partly",
  failed: "Didn't work",
  skipped: "Didn't try",
} as const;
export type TaskResult = keyof typeof TASK_RESULTS;

/** The general questions every tester answers. From the "What to ask testers" list in the prospects doc. */
export interface BetaQuestion {
  id: string;
  label: string;
  /** Fixed choices; the free-text note is always offered too. */
  choices?: Record<string, string>;
}

export const BETA_QUESTIONS: BetaQuestion[] = [
  {
    id: "find",
    label: "Could you find a pathway, gene or disorder you know well in under a minute?",
    choices: { yes: "Yes", slow: "Yes, but it took longer", no: "No" },
  },
  {
    id: "gaps",
    label: "Are the gaps shown for things you know real, already solved, or wrong? Which ones?",
    choices: { real: "Mostly real", mixed: "Some real, some not", wrong: "Mostly solved or wrong", unsure: "Didn't look" },
  },
  {
    id: "evidence",
    label: "Is the evidence for a step clear enough to trust or cite?",
    choices: { yes: "Yes", partly: "Partly", no: "No" },
  },
  {
    id: "contribute",
    label: "Would you add or fix something here for ORCID credit? What would stop you?",
    choices: { yes: "Yes", maybe: "Maybe", no: "No" },
  },
  {
    id: "points",
    label: "Would points, badges or a leaderboard help or put you off?",
    choices: { help: "Help", neutral: "No difference", off: "Put me off" },
  },
  { id: "who", label: "Who else should see this? (a person, a group or a mailing list)" },
];

export interface BetaAnswers {
  tasks: Record<string, { result: TaskResult; note?: string }>;
  questions: Record<string, { choice?: string; note?: string }>;
  problem?: string;
  keep?: string;
}

export const RATING_LABELS: Record<number, string> = {
  1: "Very unlikely",
  2: "Unlikely",
  3: "Not sure",
  4: "Likely",
  5: "Very likely",
};

/**
 * Daily limits, to stop a script flooding the table without blocking a room of testers.
 * - perUser: a signed-in tester, counted by account only (so a shared conference network doesn't matter).
 * - perAddress: anonymous responses from one network address. High, because a conference NAT is one address.
 * - anonymousTotal: anonymous responses from everyone together. Signed-in testers are never blocked by it.
 */
export const BETA_LIMITS = { perUser: 10, perAddress: 40, anonymousTotal: 1000 } as const;
