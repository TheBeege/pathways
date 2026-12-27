import io
import urllib.error

import pytest

from pathways_import import http

from .test_literature import conn  # noqa: F401  (database fixture)


@pytest.fixture
def no_sleep(monkeypatch):
    monkeypatch.setattr(http.time, "sleep", lambda s: None)


def _error(url, code):
    return urllib.error.HTTPError(url, code, "error", {}, None)


def test_get_json_retries_server_errors_and_429(monkeypatch, no_sleep):
    answers = [500, 429, 503]
    calls = []

    def fake(req, timeout):
        calls.append(req)
        if answers:
            raise _error(req.full_url, answers.pop(0))
        return io.BytesIO(b'{"ok": true}')

    monkeypatch.setattr(http.urllib.request, "urlopen", fake)
    assert http.get_json("https://example.org/x", attempts=4) == {"ok": True}
    assert len(calls) == 4
    assert calls[0].get_header("User-agent") == http.USER_AGENT


def test_get_json_does_not_retry_client_errors(monkeypatch, no_sleep):
    calls = []

    def fake(req, timeout):
        calls.append(req)
        raise _error(req.full_url, 404)

    monkeypatch.setattr(http.urllib.request, "urlopen", fake)
    with pytest.raises(urllib.error.HTTPError):
        http.get_json("https://example.org/x")
    assert len(calls) == 1


def test_get_json_gives_up_after_attempts(monkeypatch, no_sleep):
    def fake(req, timeout):
        raise ConnectionResetError("dropped")

    monkeypatch.setattr(http.urllib.request, "urlopen", fake)
    with pytest.raises(ConnectionResetError):
        http.get_json("https://example.org/x", attempts=2)


def test_download_never_leaves_a_truncated_file(monkeypatch, tmp_path, no_sleep):
    class Cut(io.BytesIO):
        def read(self, *a):
            raise ConnectionResetError("cut off")

    tries = []

    def fake(req, timeout):
        tries.append(1)
        return Cut(b"") if len(tries) == 1 else io.BytesIO(b"whole file")

    monkeypatch.setattr(http.urllib.request, "urlopen", fake)
    dest = tmp_path / "data.tsv"
    assert http.download("https://example.org/data.tsv", dest) == dest
    assert dest.read_bytes() == b"whole file"
    assert not (tmp_path / "data.tsv.part").exists()
    # A cached file is reused unless refresh is asked for.
    assert http.download("https://example.org/data.tsv", dest) == dest
    assert len(tries) == 2


def test_download_retries_when_fewer_bytes_arrive_than_announced(monkeypatch, tmp_path, no_sleep):
    # The server closes the connection early without an error: seen on Rhea and ChEBI files.
    class Answer(io.BytesIO):
        headers = {"Content-Length": "10"}

    answers = [Answer(b"whole"), Answer(b"whole file")]
    monkeypatch.setattr(http.urllib.request, "urlopen", lambda req, timeout: answers.pop(0))
    dest = http.download("https://example.org/data.tsv.gz", tmp_path / "data.tsv.gz")
    assert dest.read_bytes() == b"whole file"


def test_download_raises_after_attempts_and_cleans_up(monkeypatch, tmp_path, no_sleep):
    monkeypatch.setattr(http.urllib.request, "urlopen", lambda req, timeout: (_ for _ in ()).throw(TimeoutError()))
    dest = tmp_path / "data.tsv"
    with pytest.raises(TimeoutError):
        http.download("https://example.org/data.tsv", dest, attempts=2)
    assert not dest.exists() and not (tmp_path / "data.tsv.part").exists()


def test_download_takes_refresh_positionally(monkeypatch, tmp_path, no_sleep):
    # enrich passes refresh as the third positional argument; a keyword-only signature broke Sync.
    monkeypatch.setattr(http.urllib.request, "urlopen", lambda req, timeout: io.BytesIO(b"new"))
    dest = tmp_path / "x.txt"
    dest.write_bytes(b"old")
    assert http.download("https://example.org/x.txt", dest, True).read_bytes() == b"new"



def test_enrich_sources_call_download_correctly(conn, monkeypatch, tmp_path, caplog, no_sleep):  # noqa: F811
    """Every download-based enrichment source reaches the network with a valid call (a keyword-only
    refresh argument once broke all four on a real Sync run). Downloads 404 here, so each source
    fails, but with an HTTP error, not a TypeError."""
    from pathways_import import enrich

    urls = []

    def not_found(req, timeout):
        urls.append(req.full_url)
        raise _error(req.full_url, 404)

    monkeypatch.setattr(http.urllib.request, "urlopen", not_found)
    with pytest.raises(SystemExit, match="uniprot, hpa, reactome, publications"):
        enrich.run_all(conn, tmp_path, only={"uniprot", "hpa", "reactome", "publications"})
    assert "TypeError" not in caplog.text
    assert len(urls) == 4
