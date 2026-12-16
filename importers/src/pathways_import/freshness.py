"""Which release of each source we loaded, and which release upstream offers now (/data page).

Versions are whatever each source publishes:
- Human-GEM: the release tag (GitHub's latest release).
- UniProt: its release name (e.g. 2026_05) from the X-UniProt-Release response header.
- Reactome: its database version number.
- Human Protein Atlas and NCBI gene2pubmed: the date of the download file (Last-Modified).
- Europe PMC is a live service with no releases: always current when fetched.

`loaded_version` turns the headers saved beside a download into the same form, so the two can be
compared. `run` asks upstream and stores the answer in source.latest_version.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Callable
from email.utils import parsedate_to_datetime
from pathlib import Path

import psycopg

from pathways_import import http

log = logging.getLogger(__name__)

HUMAN_GEM_LATEST = "https://api.github.com/repos/SysBioChalmers/Human-GEM/releases/latest"
UNIPROT_PROBE = "https://rest.uniprot.org/uniprotkb/search?query=accession:P00338&fields=accession&size=1"
REACTOME_VERSION = "https://reactome.org/ContentService/data/database/version"


def file_date(headers: dict) -> str | None:
    """'Tue, 02 Dec 2026 10:00:00 GMT' -> '2026-12-02'."""
    value = {k.lower(): v for k, v in headers.items()}.get("last-modified")
    if not value:
        return None
    try:
        return parsedate_to_datetime(value).date().isoformat()
    except (TypeError, ValueError):
        return None


def uniprot_release(headers: dict) -> str | None:
    h = {k.lower(): v for k, v in headers.items()}
    return h.get("x-uniprot-release") or file_date(headers)


def loaded_version(source_id: str, download: Path) -> str | None:
    """Version of a downloaded file, from the headers http.download saved beside it."""
    headers = http.saved_headers(download)
    if source_id == "uniprot":
        return uniprot_release(headers)
    return file_date(headers)


def reactome_version() -> str:
    return str(http.get_json(REACTOME_VERSION, attempts=3, backoff=5))


def human_gem_latest() -> str:
    token = os.environ.get("GITHUB_TOKEN")
    headers = {"Accept": "application/vnd.github+json", **({"Authorization": f"Bearer {token}"} if token else {})}
    return str(http.get_json(HUMAN_GEM_LATEST, attempts=3, backoff=5, headers=headers)["tag_name"])


def _checks() -> dict[str, Callable[[], str | None]]:
    from pathways_import import enrich

    return {
        "human-gem": human_gem_latest,
        "uniprot": lambda: uniprot_release(http.fetch_headers(UNIPROT_PROBE, method="GET")),
        "reactome": reactome_version,
        "hpa": lambda: file_date(http.fetch_headers(enrich.HPA_URL)),
        "ncbi-gene": lambda: file_date(http.fetch_headers(enrich.GENE2PUBMED_URL)),
    }


def run(conn: psycopg.Connection, checks: dict[str, Callable[[], str | None]] | None = None) -> dict[str, str | None]:
    """Ask each source for its current release and store it. A source that doesn't answer keeps
    its last answer, with the error noted. Returns {source: latest or None}."""
    out: dict[str, str | None] = {}
    for source_id, check in (checks or _checks()).items():
        try:
            latest, error = check(), None
        except Exception as exc:  # one source being down shouldn't hide the others
            log.warning("Freshness check for %s failed: %s", source_id, exc)
            latest, error = None, str(exc)[:300]
        out[source_id] = latest
        with conn.transaction():
            conn.execute(
                "UPDATE source SET latest_version = coalesce(%s, latest_version), latest_checked_at = now(), "
                "latest_error = %s WHERE id = %s",
                (latest, error, source_id),
            )
        log.info("%s: upstream %s", source_id, latest or f"unknown ({error})")
    return out
