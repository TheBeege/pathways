import argparse
import logging
import os
import sys
from pathlib import Path

from pathways_import import (
    baseline,
    checks,
    db,
    enrich,
    freshness,
    human_gem,
    literature,
    predict,
    predict_molecules,
    rules,
    seen,
    thermo,
)

DEFAULT_CACHE = Path(__file__).resolve().parents[2] / ".cache"


def main() -> None:
    parser = argparse.ArgumentParser(prog="pathways-import", description="Load open metabolism data into Pathways.")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("migrate", help="Apply database migrations")

    hg = sub.add_parser("human-gem", help="Import Human-GEM (runs migrations first)")
    hg.add_argument(
        "--ref",
        default=human_gem.RELEASE,
        help=f"Human-GEM release tag (or other git ref) to download (default: {human_gem.RELEASE})",
    )
    hg.add_argument("--model-dir", type=Path, help="Use already-downloaded model files instead of downloading")
    hg.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")
    hg.add_argument(
        "--allow-deleting-community-data",
        action="store_true",
        help="Load even if the model drops entities with community submissions, layouts, summaries or route edits",
    )
    hg.add_argument(
        "--dry-run",
        action="store_true",
        help="Report what this release would remove and which community work that touches, then stop",
    )

    en = sub.add_parser("enrich", help="Add UniProt, Human Protein Atlas and Reactome data (after human-gem)")
    en.add_argument("--only", help="Comma-separated subset: uniprot,hpa,reactome,summaries,publications,papers")
    en.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")
    en.add_argument("--refresh", action="store_true", help="Download again even if cached")

    ck = sub.add_parser(
        "checks",
        help="Gap quality: Human-GEM QC (MACAW, balance), fixes upstream, enzyme hints, enzymes humans lack",
    )
    ck.add_argument(
        "--ref",
        help="Human-GEM ref whose QC results to import (default: the release in the database)",
    )
    ck.add_argument("--upstream-ref", default="develop", help="Human-GEM ref to compare with for upstream fixes")
    ck.add_argument("--only", help="Comma-separated subset: qc,upstream,enzymes")
    ck.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")
    ck.add_argument("--refresh", action="store_true", help="Download again even if cached")

    pr = sub.add_parser(
        "predict",
        help="Suggest what might fill a gap (never a claim), and measure each method against known answers",
    )
    pr.add_argument("--only", help=f"Comma-separated subset: {','.join(predict.METHODS)}")
    pr.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")
    pr.add_argument("--refresh", action="store_true", help="Download again even if cached")
    pr.add_argument("--no-benchmark", action="store_true", help="Skip measuring the methods against known answers")

    se = sub.add_parser(
        "seen",
        help="Molecules seen in humans (ChEBI) and reactions human enzymes run (Rhea, UniProt) that the model lacks",
    )
    se.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")
    se.add_argument("--refresh", action="store_true", help="Download again even if cached")
    se.add_argument(
        "--only", help=f"Comma-separated subset of the prediction methods: {','.join(predict_molecules.METHODS)}"
    )
    se.add_argument("--no-benchmark", action="store_true", help="Skip measuring the prediction methods")

    th = sub.add_parser(
        "thermo",
        help="Reaction energies from eQuilibrator: compute the data files, or load them into the database",
    )
    th_sub = th.add_subparsers(dest="thermo_command", required=True)
    th_compute = th_sub.add_parser(
        "compute",
        help="Ask eQuilibrator for every energy it can give (downloads a 1.5 GB cache; for CI, not a sync)",
    )
    th_compute.add_argument("--out", type=Path, default=thermo.DATA_DIR, help="Directory to write the files to")
    th_load = th_sub.add_parser("load", help="Load the computed files into the database")
    th_load.add_argument("--dir", type=Path, default=thermo.DATA_DIR, help="Directory holding the files")

    ru = sub.add_parser(
        "rules",
        help="Candidate reactions from RetroRules templates: enumerate them, or load the enumeration",
    )
    ru_sub = ru.add_subparsers(dest="rules_command", required=True)
    ru_refresh = ru_sub.add_parser(
        "refresh", help="Download RetroRules and enumerate candidates (hours; for CI, not a sync)"
    )
    ru_refresh.add_argument("--out", type=Path, default=rules.DATA_DIR, help="Directory to write the files to")
    ru_refresh.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")
    ru_refresh.add_argument(
        "--diameters",
        default=",".join(str(d) for d in rules.DEFAULT_DIAMETERS),
        help="Template diameters to use, comma-separated (bigger is more specific)",
    )
    ru_refresh.add_argument("--rule-limit", type=int, help="Stop after this many templates (for a trial run)")
    ru_refresh.add_argument(
        "--minutes",
        type=float,
        default=240.0,
        help="Time budget for the enumeration; the measurement gets a quarter of it again",
    )
    ru_refresh.add_argument("--benchmark-cases", type=int, default=60)
    ru_load = ru_sub.add_parser("load", help="Not needed on its own: `predict` reads the files")
    ru_load.add_argument("--dir", type=Path, default=rules.DATA_DIR)

    lit = sub.add_parser(
        "literature", help="Search Europe PMC for evidence that closes gaps (needs an Anthropic API key)"
    )
    lit.add_argument("--gaps", type=int, default=25, help="How many gaps to search this run")
    lit.add_argument("--papers-per-gap", type=int, default=6)
    lit.add_argument("--max-suggestions", type=int, default=20, help="Stop after filing this many suggestions")
    lit.add_argument("--min-confidence", type=float, default=0.75)
    lit.add_argument("--types", default=",".join(literature.SEARCHABLE), help="Comma-separated gap types")
    lit.add_argument("--model", help=f"Claude model (default: $PATHWAYS_LLM_MODEL or {literature.DEFAULT_MODEL})")
    lit.add_argument("--dry-run", action="store_true", help="Log what would be suggested without writing anything")

    sub.add_parser(
        "freshness", help="Ask each upstream source for its current release and store it, for the /data page"
    )

    bl = sub.add_parser("baseline", help="Record the gap analysis (read-only), or compare two records")
    bl_sub = bl.add_subparsers(dest="baseline_command", required=True)
    bl_snap = bl_sub.add_parser("snapshot", help="Write counts and gap lists to a directory")
    bl_snap.add_argument("out", type=Path)
    bl_cmp = bl_sub.add_parser("compare", help="Before/after table from two snapshot directories (no database)")
    bl_cmp.add_argument("before", type=Path)
    bl_cmp.add_argument("after", type=Path)
    bl_cmp.add_argument("--out", type=Path, help="Write the table here instead of printing it")

    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    if args.command == "baseline" and args.baseline_command == "compare":
        text = baseline.compare(args.before, args.after)
        if args.out:
            args.out.write_text(text)
        else:
            print(text)
        return

    model = None
    if args.command == "human-gem":
        # Download and parse (minutes) before connecting, so Neon can't drop an idle connection meanwhile.
        model_dir = args.model_dir or human_gem.download(args.cache / f"human-gem-{args.ref}", args.ref)
        model = human_gem.parse(model_dir)

    with db.connect() as conn:
        if args.command == "baseline":
            # Read-only: no migrations, so the record shows the database exactly as it is.
            baseline.write_snapshot(conn, args.out)
            logging.info("Wrote gap baseline to %s", args.out)
            return
        if args.command == "human-gem" and args.dry_run:
            # Read-only, like baseline: shows what an upgrade would remove before anyone runs it.
            print(human_gem.report_removals(conn, model))
            return
        applied = db.migrate(conn)
        for name in applied:
            logging.info("Applied migration %s", name)
        if args.command == "human-gem":
            try:
                human_gem.load(conn, model, allow_community_loss=args.allow_deleting_community_data)
            except human_gem.CommunityDataError as exc:
                # Keep the release already loaded and let the rest of Sync run; curators decide each
                # removal in the conflicts queue, and the next Sync picks up what they accepted.
                n = human_gem.file_removal_conflicts(conn, model)
                logging.error("%s", exc)
                logging.error("Human-GEM %s held back: %d removals wait for a curator", model.version, n)
                _summary(
                    f"Human-GEM {model.version} was held back: {n} removals touch community work. "
                    "See /review?tab=conflicts."
                )
                sys.exit(3)
            enrich.record_snapshot(conn)
        elif args.command == "freshness":
            freshness.run(conn)
        elif args.command == "enrich":
            only = {x.strip() for x in args.only.split(",")} if args.only else None
            enrich.run_all(conn, args.cache / "enrich", only, args.refresh, reconnect=db.connect)
        elif args.command == "checks":
            only = {x.strip() for x in args.only.split(",")} if args.only else None
            ref = args.ref or human_gem.loaded_ref(conn)
            checks.run_all(
                conn, args.cache / "checks", ref, args.upstream_ref, only, args.refresh, reconnect=db.connect
            )
        elif args.command == "predict":
            only = {x.strip() for x in args.only.split(",")} if args.only else None
            predict.run_all(
                conn,
                args.cache / "predict",
                only,
                args.refresh,
                benchmark=not args.no_benchmark,
                reconnect=db.connect,
            )
        elif args.command == "seen":
            only = {x.strip() for x in args.only.split(",")} if args.only else None
            seen.run(conn, args.cache / "seen", args.cache / "enrich", args.refresh, reconnect=db.connect)
            # These predict about molecules seen.run just listed, so they run right after it.
            predict_molecules.run_all(
                conn,
                args.cache / "predict",
                only,
                args.refresh,
                benchmark=not args.no_benchmark,
                reconnect=db.connect,
            )
        elif args.command == "thermo":
            if args.thermo_command == "compute":
                thermo.compute(conn, args.out, release=human_gem.RELEASE)
            else:
                compounds = thermo.read_compounds(args.dir)
                reactions = thermo.read_reactions(args.dir)
                if not compounds and not reactions:
                    logging.getLogger(__name__).warning(
                        "No thermodynamics files in %s; run `thermo compute` first.", args.dir
                    )
                else:
                    meta = thermo.read_meta(args.dir)
                    thermo.load(conn, compounds, reactions, meta.get("computed_at", "unknown"))
                    predict.load_metrics(
                        conn,
                        [
                            predict.Metric("thermodynamics", score.metric, score.value, score.sample, score.detail)
                            for score in thermo.direction_scores(reactions, thermo.reversibility(conn))
                        ],
                    )
        elif args.command == "rules":
            if args.rules_command == "refresh":
                rules.refresh(
                    conn,
                    args.out,
                    args.cache / "rules",
                    diameters=tuple(int(d) for d in args.diameters.split(",") if d.strip()),
                    rule_limit=args.rule_limit,
                    time_budget=args.minutes * 60,
                    benchmark_cases=args.benchmark_cases,
                )
            else:
                predict.load_predictions(
                    conn, predict.RULE_STEP, predict.rule_predictions(conn, directory=args.dir), None
                )
                predict.load_metrics(conn, predict.rule_metrics(args.dir))
        elif args.command == "literature":
            types = tuple(t.strip() for t in args.types.split(",") if t.strip() in literature.SEARCHABLE)
            literature.run(
                conn,
                literature.default_extractor(args.model),
                gaps=args.gaps,
                papers_per_gap=args.papers_per_gap,
                max_suggestions=args.max_suggestions,
                min_confidence=args.min_confidence,
                types=types or literature.SEARCHABLE,
                dry_run=args.dry_run,
                reconnect=db.connect,
            )


def _summary(text: str) -> None:
    """Add a line to the GitHub Actions run summary, when running there."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a") as fh:
            fh.write(text + "\n")


if __name__ == "__main__":
    main()
