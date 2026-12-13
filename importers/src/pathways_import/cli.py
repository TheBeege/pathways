import argparse
import logging
from pathlib import Path

from pathways_import import db, human_gem

DEFAULT_CACHE = Path(__file__).resolve().parents[2] / ".cache"


def main() -> None:
    parser = argparse.ArgumentParser(prog="pathways-import", description="Load open metabolism data into Pathways.")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("migrate", help="Apply database migrations")

    hg = sub.add_parser("human-gem", help="Import Human-GEM (runs migrations first)")
    hg.add_argument("--ref", default="main", help="Git ref of Human-GEM to download (default: main)")
    hg.add_argument("--model-dir", type=Path, help="Use already-downloaded model files instead of downloading")
    hg.add_argument("--cache", type=Path, default=DEFAULT_CACHE, help="Download directory")

    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    with db.connect() as conn:
        applied = db.migrate(conn)
        for name in applied:
            logging.info("Applied migration %s", name)
        if args.command == "human-gem":
            model_dir = args.model_dir or human_gem.download(args.cache / f"human-gem-{args.ref}", args.ref)
            human_gem.load(conn, human_gem.parse(model_dir))


if __name__ == "__main__":
    main()
