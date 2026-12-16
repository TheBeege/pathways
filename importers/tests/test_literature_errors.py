"""More literature crawler error paths (test_literature.py covers failed judgments and reconnects)."""

from types import SimpleNamespace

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


def claude_answering(response):
    return SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **kw: response)))


def test_europe_pmc_failure_leaves_the_gap_for_next_time(conn):  # noqa: F811
    def down(q, page_size):
        raise OSError("HTTP Error 500")

    stats = literature.run(conn, StaticExtractor(GOOD), search=down, pause=0)
    assert stats.gaps >= 1 and stats.suggestions == 0 and stats.papers == 0 and stats.failed
    assert searched(conn) == 0
    # Next run, with Europe PMC back, finds it.
    assert literature.run(conn, StaticExtractor(GOOD), search=papers(), pause=0).suggestions >= 1
    assert searched(conn) >= 1


def test_malformed_model_output_is_a_failed_paper_not_a_crash(conn):  # noqa: F811
    bad = claude_answering(
        SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="{not json")])
    )
    stats = literature.run(conn, ClaudeExtractor(client=bad), search=papers(2), gaps=1, pause=0)
    assert stats.suggestions == 0 and len(stats.failed) == 2
    assert searched(conn) == 0 and suggestions(conn) == 0


def test_a_reply_without_text_is_no_verdict():
    empty = claude_answering(SimpleNamespace(stop_reason="max_tokens", content=[]))
    assert ClaudeExtractor(client=empty).judge(GLUCOSE, Paper("1", None, "T", ABSTRACT)) is None


def test_dry_run_writes_nothing(conn):  # noqa: F811
    stats = literature.run(conn, StaticExtractor(GOOD), search=papers(), dry_run=True, pause=0)
    assert stats.suggestions >= 1
    assert searched(conn) == 0 and suggestions(conn) == 0


def test_search_europe_pmc_builds_the_query_and_parses(monkeypatch):
    seen = {}

    def fake_get_json(url, timeout):
        seen["url"], seen["timeout"] = url, timeout
        return {"resultList": {"result": [{"pmid": "7", "title": "T", "abstractText": "HK1 phosphorylates glucose."}]}}

    monkeypatch.setattr(literature, "_get_json", fake_get_json)
    out = literature.search_europe_pmc('"glucose"', page_size=3)
    assert [p.pmid for p in out] == ["7"]
    assert "pageSize=3" in seen["url"] and "format=json" in seen["url"] and seen["timeout"] == 30
