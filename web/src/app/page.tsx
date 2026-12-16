import Link from "next/link";
import { getStats, listGaps, listPathways } from "@/lib/data";
import { DEFAULT_STATUS } from "@/lib/gap-filters";
import { GAP_ORDER, GAP_TYPES, type GapType } from "@/lib/domain";
import { SearchBox } from "@/components/search-box";
import { TourStart } from "@/components/tour";
import { Completeness, Container, GapIcon, Stat } from "@/components/ui";

const FEATURED = [
  "glycolysis-gluconeogenesis",
  "tricarboxylic-acid-cycle-and-glyoxylate-dicarboxylate-metabolism",
  "pentose-phosphate-pathway",
  "oxidative-phosphorylation",
  "cholesterol-biosynthesis-1-bloch-pathway",
  "purine-metabolism",
];

export default async function Home() {
  const [stats, pathways, board] = await Promise.all([
    getStats(),
    listPathways(),
    // The counts the gap board opens with (model artifacts and gaps fixed upstream left out),
    // so a first-time visitor sees the same numbers on both pages.
    listGaps({ selected: { status: DEFAULT_STATUS } }, { pageSize: 1 }),
  ]);
  const openGaps = board.total;
  const gapCounts = Object.fromEntries(
    (board.options.find((f) => f.id === "type")?.values ?? []).map((v) => [v.id, v.count]),
  ) as Partial<Record<GapType, number>>;
  const featured = FEATURED.map((id) => pathways.find((p) => p.id === id)).filter((p) => !!p);

  return (
    <>
      <section className="border-b border-line bg-gradient-to-b from-surface to-white">
        <Container className="relative py-16 sm:py-24">
          <HeroArt />
          <div className="relative max-w-3xl">
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">The open map of human metabolism</h1>
            <p className="mt-4 text-lg text-muted">
              Every reaction, metabolite and enzyme we know of, linked to the evidence behind it. And, just as clearly,
              what nobody knows yet.
            </p>
            <div className="mt-8">
              <SearchBox large />
            </div>
            <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <Link className="link" href="/map">
                Explore the whole map
              </Link>
              <Link className="link" href="/overlay">
                Overlay your own gene or metabolite list
              </Link>
            </p>
            <TourStart invite className="mt-6" />
          </div>
          <div className="relative mt-12 grid max-w-3xl grid-cols-2 gap-6 sm:grid-cols-4">
            <Stat value={stats.reactions} label="reactions" />
            <Stat value={stats.molecules} label="metabolites" />
            <Stat value={stats.genes} label="enzyme genes" />
            <Stat value={openGaps} label="open gaps" />
          </div>
        </Container>
      </section>

      <Container className="py-14">
        <div className="mb-6 flex items-baseline justify-between">
          <h2 className="text-2xl font-semibold tracking-tight">Start with a pathway</h2>
          <Link href="/pathways" className="link text-sm">
            All {stats.pathways} pathways
          </Link>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map((p) => (
            <li key={p.id}>
              <Link
                href={`/pathways/${p.id}`}
                className="group flex h-full flex-col justify-between gap-4 rounded-xl border border-line p-5 transition hover:border-accent hover:shadow-sm"
              >
                <div>
                  <div className="text-xs font-medium uppercase tracking-wide text-faint">{p.category.name}</div>
                  <div className="mt-1 font-semibold group-hover:text-accent">{p.name}</div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
                  <span>{p.reactions} reactions</span>
                  <Completeness total={p.reactions} gaps={p.gapReactions} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </Container>

      <section className="border-y border-line bg-surface">
        <Container className="py-14">
          <div className="grid gap-10 lg:grid-cols-[1fr_2fr]">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">Help close the gaps</h2>
              <p className="mt-3 text-muted">
                Our map is computed from the evidence, so it can show where the evidence runs out. Each gap is a small,
                concrete research question. Answer one with a citation, get it reviewed, and it&apos;s credited to your
                ORCID.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  href="/gaps?good=1"
                  className="inline-flex rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:bg-accent-strong"
                >
                  Start with a good first gap
                </Link>
                <Link
                  href="/contribute/paper"
                  className="inline-flex rounded-lg border border-line bg-white px-4 py-2.5 font-medium hover:border-accent"
                >
                  Add evidence from a paper
                </Link>
                <Link className="link text-sm" href="/guide">
                  Read the 5-minute guide
                </Link>
              </div>
            </div>
            <ul className="grid gap-4 sm:grid-cols-2">
              {GAP_ORDER.map((t) => (
                <li key={t}>
                  <Link
                    href={`/gaps?type=${t}`}
                    className="flex h-full flex-col gap-2 rounded-xl border border-line bg-white p-5 hover:border-gap"
                  >
                    <span className="flex items-center gap-2 font-semibold text-gap-strong">
                      <GapIcon className="h-4 w-4" />
                      {GAP_TYPES[t].label}
                    </span>
                    <span className="text-3xl font-semibold tabular-nums">
                      {(gapCounts[t] ?? 0).toLocaleString("en-US")}
                    </span>
                    <span className="text-sm text-muted">{GAP_TYPES[t].description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </section>

      <Container className="py-14">
        <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
        <ol className="mt-6 grid gap-6 sm:grid-cols-3">
          {[
            ["Built from open data", "We import Human-GEM, the community model of human metabolism, and keep it in sync. No paywalled sources."],
            ["Every fact has a source", "Each enzyme assignment and reaction carries its citations, so you can check the evidence yourself."],
            ["Gaps get filled by people", "Researchers submit evidence for a gap, peers review it, and accepted work updates the map for everyone."],
          ].map(([title, body], i) => (
            <li key={title} className="rounded-xl border border-line p-5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent-strong">
                {i + 1}
              </div>
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-muted">{body}</p>
            </li>
          ))}
        </ol>
      </Container>
    </>
  );
}

/** A small, decorative network: glycolysis' first steps, with one gap drawn dashed. */
function HeroArt() {
  const nodes = [
    { x: 60, y: 40, label: "glucose" },
    { x: 60, y: 140, label: "glucose-6-P" },
    { x: 60, y: 240, label: "fructose-6-P" },
    { x: 220, y: 240, label: "fructose-1,6-BP" },
    { x: 220, y: 340, label: "GAP" },
    { x: 380, y: 340, label: "DHAP" },
    { x: 220, y: 440, label: "pyruvate" },
    { x: 380, y: 440, label: "methylglyoxal" },
  ];
  const edges: [number, number, string, boolean][] = [
    [0, 1, "HK1", false],
    [1, 2, "GPI", false],
    [2, 3, "PFKM", false],
    [3, 4, "ALDOA", false],
    [4, 5, "TPI1", false],
    [4, 6, "…", false],
    [7, 6, "?", true],
  ];
  return (
    <svg
      className="pointer-events-none absolute right-6 top-10 hidden h-[480px] w-[460px] lg:block"
      viewBox="0 0 460 480"
      aria-hidden="true"
    >
      {edges.map(([a, b, label, gap]) => {
        const s = nodes[a];
        const t = nodes[b];
        const mx = (s.x + t.x) / 2;
        const my = (s.y + t.y) / 2;
        return (
          <g key={`${a}-${b}`}>
            <line
              x1={s.x}
              y1={s.y}
              x2={t.x}
              y2={t.y}
              stroke={gap ? "#b45309" : "#99c9c2"}
              strokeWidth="2"
              strokeDasharray={gap ? "6 5" : undefined}
            />
            <circle cx={mx} cy={my} r="6" fill={gap ? "#fff" : "#0f766e"} stroke={gap ? "#b45309" : "none"} strokeWidth="2" strokeDasharray={gap ? "3 2" : undefined} />
            <text
              x={s.y === t.y ? mx : mx + 12}
              y={s.y === t.y ? my - 12 : my + 4}
              textAnchor={s.y === t.y ? "middle" : "start"}
              fontSize="12"
              fontStyle="italic"
              fill={gap ? "#92400e" : "#115e59"}
            >
              {label}
            </text>
          </g>
        );
      })}
      {nodes.map((n) => (
        <g key={n.label}>
          <rect x={n.x - 52} y={n.y - 15} width="104" height="30" rx="8" fill="#fff" stroke="#0f766e" strokeWidth="1.5" />
          <text x={n.x} y={n.y + 4} fontSize="12" textAnchor="middle" fill="#0f172a">
            {n.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
