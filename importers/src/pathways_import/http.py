"""HTTP for the importers: one place for timeouts, retries and the User-Agent.

Every source we read (UniProt, HPA, Reactome, Europe PMC, Rhea, GitHub) drops connections or
returns 5xx/429 now and then. These helpers retry those, never retry other 4xx answers, and
write downloads through a .part file so a cut-off transfer never leaves a truncated file behind.
"""

from __future__ import annotations

import http.client
import json
import logging
import shutil
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

USER_AGENT = "pathways-importer"


def _retryable(exc: BaseException) -> bool:
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code >= 500 or exc.code == 429
    return isinstance(exc, (OSError, http.client.HTTPException, json.JSONDecodeError))


def _sleep(backoff: float, attempt: int) -> None:
    time.sleep(backoff * attempt)


def get_json(
    url: str,
    *,
    attempts: int = 4,
    timeout: float = 120,
    backoff: float = 10,
    headers: dict[str, str] | None = None,
) -> Any:
    """GET and parse JSON. Retries server errors, 429 and dropped connections with a growing
    pause; raises the last error once attempts run out (other 4xx at once)."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **(headers or {})})
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.load(res)
        except Exception as exc:
            if not _retryable(exc) or attempt == attempts:
                raise
            log.warning("Request to %s failed (%s); retrying (%d/%d)", url.split("?")[0], exc, attempt, attempts - 1)
        _sleep(backoff, attempt)
    raise AssertionError("unreachable")


# Response headers worth keeping beside a download: they say which upstream release it is.
VERSION_HEADERS = ("Last-Modified", "ETag", "X-UniProt-Release", "X-UniProt-Release-Date")


def headers_path(dest: Path) -> Path:
    return dest.with_name(dest.name + ".headers.json")


def saved_headers(dest: Path) -> dict[str, str]:
    """The version headers stored by download() for dest ({} if none were stored)."""
    try:
        return json.loads(headers_path(dest).read_text())
    except (OSError, ValueError):
        return {}


def fetch_headers(
    url: str, *, method: str = "HEAD", attempts: int = 3, timeout: float = 60, backoff: float = 5
) -> dict[str, str]:
    """Response headers of url (HEAD by default), retried like get_json."""
    req = urllib.request.Request(url, method=method, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return {k: v for k, v in res.headers.items()}
        except Exception as exc:
            if not _retryable(exc) or attempt == attempts:
                raise
            log.warning("Request to %s failed (%s); retrying (%d/%d)", url.split("?")[0], exc, attempt, attempts - 1)
        _sleep(backoff, attempt)
    raise AssertionError("unreachable")


def download(
    url: str,
    dest: Path,
    refresh: bool = False,
    *,
    attempts: int = 4,
    timeout: float = 600,
    backoff: float = 10,
) -> Path:
    """Download url to dest via dest.part, retrying like get_json. An existing dest is reused
    unless refresh is set."""
    if dest.exists() and not refresh:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, attempts + 1):
        log.info("Downloading %s (attempt %d)", url, attempt)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res, part.open("wb") as fh:
                shutil.copyfileobj(res, fh, 1 << 20)
                got = getattr(res, "headers", None) or {}
                # Copied in pieces, a transfer the server cut short ends like a finished one.
                expected = got.get("Content-Length")
                if expected and not got.get("Content-Encoding") and fh.tell() != int(expected):
                    raise http.client.IncompleteRead(b"", int(expected) - fh.tell())
                kept = {h: got[h] for h in VERSION_HEADERS if got.get(h)}
            part.replace(dest)
            headers_path(dest).write_text(json.dumps(kept))
            return dest
        except Exception as exc:
            part.unlink(missing_ok=True)
            if not _retryable(exc) or attempt == attempts:
                raise
            log.warning("Download of %s failed (%s); retrying (%d/%d)", url, exc, attempt, attempts - 1)
        _sleep(backoff, attempt)
    raise AssertionError("unreachable")
