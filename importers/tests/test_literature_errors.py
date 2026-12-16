"""The literature crawler's error paths: Europe PMC and the model failing, and dry runs."""

import json
from types import SimpleNamespace

import pytest

from pathways_import import literature
from pathways_import.literature import ClaudeExtractor, Paper, Verdict

from .test_literature import GLUCOSE, StaticExtractor, conn  # noqa: F401  (database fixture)

ABSTRACT = "Recombinant human HK1 phosphorylates glucose to glucose-6-phosphate."
GOOD = Verdict(True, 0.9, "HK1", "Recombinant human HK1 phosphorylates glucose", "Direct assay.")


def papers(n=1):
    return lambda q, page_size: [Paper(str(1000 + i), None, "Hexokinase", ABSTRACT, "2021") for i in range(n)]


def searched(conn):  # noqa: F811
    return conn.execute("SELECT count(*) FROM literature_search").fetchone()[0]


def suggestions(conn):  # noqa: F811
    return conn.execute("SELECT count(*) FROM submission WHERE origin = 'literature'").fetchone()[0]


class FlakyExtractor:
    """Raises for the first `fail` calls, then answers `verdict`."""

    def __init__(self, fail, verdict=GOOD, error=RuntimeError("overloaded")):
        self.fail, self.verdict, self.error, self.calls = fail, verdict, error, 0

    def judge(self, gap, paper):
        self.calls += 1
        if self.calls <= self.fail:
            raise self.error
        return self.verdict


def test_europe_pmc_failure_skips_the_gap_and_leaves_it_for_next_time(conn):  # noqa: F811
    def down(q, page_size):
        raise OSError("HTTP Error 500")

    stats = literature.run(conn, StaticExtractor(GOOD), search=down, pause=0)
    assert stats.gaps >= 1 and stats.suggestions == 0 and stats.papers == 0
    assert searched(conn) == 0  # not marked as searched, so it's retried
    # Next run, with Europe PMC back, finds it.
    assert literature.run(conn, StaticExtractor(GOOD), search=papers(), pause=0).suggestions >= 1


def test_one_failed_judgment_moves_on_to_the_next_paper(conn):  # noqa: F811
    stats = literature.run(conn, FlakyExtractor(fail=1), search=papers(3), pause=0)
    assert stats.errors == 1
    assert stats.suggestions >= 1
    assert suggestions(conn) >= 1


def test_a_gap_whose_papers_all_failed_is_searched_again(conn):  # noqa: F811
    stats = literature.run(conn, FlakyExtractor(fail=2), search=papers(2), gaps=1, pause=0)
    assert stats.errors == 2 and stats.suggestions == 0
    assert searched(conn) == 0
    assert literature.run(conn, StaticExtractor(GOOD), search=papers(2), gaps=1, pause=0).suggestions == 1


def test_repeated_model_failures_stop_the_run_but_keep_earlier_work(conn):  # noqa: F811
    with pytest.raises(RuntimeError, match="in a row"):
        literature.run(conn, FlakyExtractor(fail=99), search=papers(5), pause=0)
    conn.rollback()
    assert searched(conn) == 0 and suggestions(conn) == 0


def test_malformed_model_output_counts_as_an_error(conn):  # noqa: F811
    bad = SimpleNamespace(
        beta=SimpleNamespace(
            messages=SimpleNamespace(
                create=lambda **kw: SimpleNamespace(
                    stop_reason="end_turn", content=[SimpleNamespace(type="text", text="{not json")]
                )
            )
        )
    )
    with pytest.raises(json.JSONDecodeError):
        ClaudeExtractor(client=bad).judge(GLUCOSE, Paper("1", None, "T", ABSTRACT))
    stats = literature.run(conn, ClaudeExtractor(client=bad), search=papers(2), gaps=1, pause=0)
    assert stats.errors == 2 and stats.suggestions == 0


def test_missing_text_block_is_no_verdict():
    empty = SimpleNamespace(
        beta=SimpleNamespace(
            messages=SimpleNamespace(create=lambda **kw: SimpleNamespace(stop_reason="max_tokens", content=[]))
        )
    )
    assert ClaudeExtractor(client=empty).judge(GLUCOSE, Paper("1", None, "T", ABSTRACT)) is None


def test_dry_run_writes_nothing(conn):  # noqa: F811
    stats = literature.run(conn, StaticExtractor(GOOD), search=papers(), dry_run=True, pause=0)
    assert stats.suggestions >= 1
    assert searched(conn) == 0 and suggestions(conn) == 0


def test_search_europe_pmc_parses_a_response(monkeypatch):
    body = json.dumps(
        {"resultList": {"result": [{"pmid": "7", "title": "T", "abstractText": "HK1 phosphorylates glucose."}]}}
    ).encode()

    class Res:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self, *a):
            return body

    seen = {}

    def fake_urlopen(req, timeout):
        seen["url"], seen["timeout"] = req.full_url, timeout
        return Res()

    monkeypatch.setattr(literature.urllib.request, "urlopen", fake_urlopen)
    out = literature.search_europe_pmc('"glucose"', page_size=3)
    assert [p.pmid for p in out] == ["7"]
    assert "pageSize=3" in seen["url"] and seen["timeout"] == 30
