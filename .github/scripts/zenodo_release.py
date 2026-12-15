"""Archive a monthly data release on Zenodo, so it gets a permanent DOI.

Used by the Data release workflow. Zenodo's own GitHub integration only archives the repository's
source code, not the data files attached to a release, so this uploads the files themselves.

Needs ZENODO_TOKEN (a Zenodo personal access token with deposit:write and deposit:actions scopes).
Each run publishes a new version of one Zenodo record series ("Pathways data"), so the concept DOI
always points to the newest release. Running it twice for the same tag reuses the version already
published. Set ZENODO_URL=https://sandbox.zenodo.org to try it without minting real DOIs.

Prints `doi=...` and `concept_doi=...` lines (also appended to $GITHUB_OUTPUT when set).
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

SERIES_TITLE = "Pathways data"
HUMAN2_DOI = "10.1073/pnas.2516511123"
HUMAN1_DOI = "10.1126/scisignal.aaz1482"


class Zenodo:
    def __init__(self, base: str, token: str):
        self.base = base.rstrip("/")
        self.token = token

    def request(self, method: str, url: str, body: Any = None, raw: bytes | None = None) -> Any:
        if not url.startswith("http"):
            url = f"{self.base}{url}"
        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
        data = None
        if raw is not None:
            data, headers["Content-Type"] = raw, "application/octet-stream"
        elif body is not None:
            data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=600) as res:
                text = res.read()
        except urllib.error.HTTPError as exc:
            raise SystemExit(f"Zenodo {method} {url} failed: {exc.code} {exc.read().decode(errors='replace')[:2000]}")
        return json.loads(text) if text else None


def find_series(api: Zenodo) -> list[dict]:
    """This account's depositions in the "Pathways data" series, newest first."""
    deps = api.request("GET", "/api/deposit/depositions?size=200&sort=mostrecent") or []
    return [d for d in deps if (d.get("title") or d.get("metadata", {}).get("title", "")).startswith(SERIES_TITLE)]


def metadata(tag: str, site: str, repo_url: str, label: str, citation: str) -> dict:
    date = tag.removeprefix("data-")
    return {
        "title": f"{SERIES_TITLE} {date}",
        "upload_type": "dataset",
        "publication_date": date,
        "version": tag,
        "creators": [{"name": "Pathways contributors"}],
        "license": "cc-by-4.0",
        "access_right": "open",
        "description": (
            f"<p>Every download from <a href=\"{site}/downloads\">Pathways</a>, an open, community-curated map of human "
            f"metabolism, as it was on {date}. Data version: {label}.</p>"
            "<p><code>pathways-release.json</code> lists each file's SHA-256 checksum (of the uncompressed file).</p>"
            f"<p><strong>Cite as:</strong> {citation}</p>"
            f"<p>Please also cite Human-GEM, which the network comes from, and any other source you used: "
            f"<a href=\"{site}/cite\">{site}/cite</a>.</p>"
        ),
        "keywords": ["metabolism", "metabolic network", "Human-GEM", "genome-scale metabolic model", "biocuration"],
        "related_identifiers": [
            {"identifier": f"{repo_url}/releases/tag/{tag}", "relation": "isIdenticalTo", "resource_type": "dataset"},
            {"identifier": site, "relation": "isSupplementTo"},
            {"identifier": HUMAN2_DOI, "relation": "isDerivedFrom", "scheme": "doi", "resource_type": "publication-article"},
            {"identifier": HUMAN1_DOI, "relation": "isDerivedFrom", "scheme": "doi", "resource_type": "publication-article"},
        ],
    }


def archive(api: Zenodo, files: list[Path], meta: dict) -> tuple[str, str]:
    tag = meta["version"]
    series = find_series(api)
    for d in series:
        if d.get("submitted") and d.get("metadata", {}).get("version") == tag:
            print(f"{tag} is already on Zenodo; reusing it.", file=sys.stderr)
            return d["doi"], d.get("conceptdoi") or d["metadata"].get("conceptdoi", "")

    draft = next((d for d in series if not d.get("submitted")), None)
    if draft is None:
        published = [d for d in series if d.get("submitted")]
        if published:
            latest = max(published, key=lambda d: d["id"])
            res = api.request("POST", f"/api/deposit/depositions/{latest['id']}/actions/newversion")
            draft = api.request("GET", res["links"]["latest_draft"])
        else:
            draft = api.request("POST", "/api/deposit/depositions", {})
    draft_url = draft["links"]["self"]

    # A new version starts with the previous version's files.
    for f in draft.get("files") or []:
        api.request("DELETE", f"{draft_url}/files/{f['id']}")
    for path in files:
        api.request("PUT", f"{draft['links']['bucket']}/{path.name}", raw=path.read_bytes())
    api.request("PUT", draft_url, {"metadata": meta})
    done = api.request("POST", f"{draft_url}/actions/publish")
    return done["doi"], done.get("conceptdoi", "")


def main() -> None:
    token = os.environ.get("ZENODO_TOKEN", "")
    if not token:
        print("ZENODO_TOKEN not set; skipping Zenodo.", file=sys.stderr)
        return
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "out")
    tag, site = os.environ["TAG"], os.environ["SITE"]
    repo_url = f"https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'TheBeege/pathways')}"
    manifest = json.loads((out / "pathways-release.json").read_text())
    citation = re.sub(r"downloaded \d{4}-\d{2}-\d{2}", f"data release {tag}", manifest["citation"])
    api = Zenodo(os.environ.get("ZENODO_URL") or "https://zenodo.org", token)
    doi, concept = archive(api, sorted(p for p in out.iterdir() if p.is_file()), metadata(tag, site, repo_url, manifest["version"]["label"], citation))
    lines = f"doi={doi}\nconcept_doi={concept}\n"
    print(lines, end="")
    if gh := os.environ.get("GITHUB_OUTPUT"):
        with open(gh, "a") as fh:
            fh.write(lines)


if __name__ == "__main__":
    main()
