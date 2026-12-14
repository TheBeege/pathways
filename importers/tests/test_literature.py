import json
import os
from types import SimpleNamespace

import psycopg
import pytest

from pathways_import import db, human_gem, literature
from pathways_import.literature import ClaudeExtractor, Gap, Paper, Verdict, build_query, parse_europe_pmc

from .test_human_gem import FIXTURE

GLUCOSE = Gap(
    gap_type="unsupported_reaction",
    reaction_id="MAR04394",
    reaction_name="hexokinase",
    equation="ATP + glucose => ADP + glucose-6-phosphate",
    ec_codes=["2.7.1.1"],
    genes=["HK1", "HK2"],
    substrates=["ATP", "glucose"],
    products=["ADP", "H+", "glucose-6-phosphate"],
)


def test_build_query_skips_cofactors_and_requires_human():
    q = build_query(GLUCOSE)
    assert '("HK1" OR "HK2")' in q
    assert '"glucose"' in q and '"glucose-6-phosphate"' in q
    assert '"ATP"' not in q
    assert "Homo sapiens" in q and "HAS_ABSTRACT:y" in q


def test_build_query_orphan_needs_ec_or_two_metabolites():
    orphan = Gap("orphan_reaction", "MAR1", "x", "A => B", [], [], ["H2O", "A"], ["H+"])
    assert build_query(orphan) is None
    orphan.ec_codes = ["1.1.1.1"]
    assert '"EC 1.1.1.1"' in build_query(orphan)


def test_parse_europe_pmc_drops_papers_without_abstracts():
    data = {
        "resultList": {
            "result": [
                {"pmid": "1", "title": "A", "abstractText": "Hexokinase 2 phosphorylates glucose.", "pubYear": "2020"},
                {"pmid": "2", "title": "B"},
            ]
        }
    }
    papers = parse_europe_pmc(data)
    assert [p.pmid for p in papers] == ["1"]


class FakeMessages:
    def __init__(self, payload, stop_reason="end_turn"):
        self.payload = payload
        self.stop_reason = stop_reason
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(
            stop_reason=self.stop_reason,
            content=[SimpleNamespace(type="text", text=json.dumps(self.payload))],
        )


def fake_client(payload, stop_reason="end_turn"):
    messages = FakeMessages(payload, stop_reason)
    return SimpleNamespace(beta=SimpleNamespace(messages=messages)), messages


def test_claude_extractor_uses_structured_output_and_parses_verdict():
    client, messages = fake_client(
        {
            "supports": True,
            "gene_symbol": "HK2",
            "confidence": 1.4,
            "quote": "HK2 phosphorylates glucose.",
            "reason": "Assay.",
        }
    )
    verdict = ClaudeExtractor(client=client).judge(GLUCOSE, Paper("1", None, "T", "HK2 phosphorylates glucose."))
    assert verdict == Verdict(True, 1.0, "HK2", "HK2 phosphorylates glucose.", "Assay.")
    call = messages.calls[0]
    assert call["model"] == literature.DEFAULT_MODEL
    assert call["output_config"]["format"]["schema"] == literature.VERDICT_SCHEMA
    assert call["fallbacks"] == "default"


def test_claude_extractor_returns_none_on_refusal():
    client, _ = fake_client({}, stop_reason="refusal")
    assert ClaudeExtractor(client=client).judge(GLUCOSE, Paper("1", None, "T", "x")) is None


@pytest.fixture
def conn():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    with psycopg.connect(url) as c:
        c.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
        c.commit()
        db.migrate(c)
        human_gem.load(c, human_gem.parse(FIXTURE))
        # Drop hexokinase's citations so it becomes an "unsupported reaction" gap to search for.
        c.execute("DELETE FROM evidence WHERE claim_id IN (SELECT id FROM claim WHERE reaction_id = 'MAR04394')")
        c.execute("REFRESH MATERIALIZED VIEW gap")
        c.commit()
        yield c


class StaticExtractor:
    def __init__(self, verdict):
        self.verdict = verdict

    def judge(self, gap, paper):
        return self.verdict


def test_run_files_one_reviewable_suggestion_per_gap(conn):
    abstract = "Recombinant human HK1 phosphorylates glucose to glucose-6-phosphate."
    search = lambda q, page_size: [Paper("12345", None, "Hexokinase", abstract, "2021")]  # noqa: E731
    verdict = Verdict(True, 0.9, "HK1", "Recombinant human HK1 phosphorylates glucose", "Direct assay.")
    stats = literature.run(conn, StaticExtractor(verdict), search=search, pause=0)
    assert stats.suggestions >= 1
    rows = conn.execute(
        "SELECT user_id, origin, status, citation, evidence_quote FROM submission WHERE origin = 'literature'"
    ).fetchall()
    assert rows and all(r[0] == "bot:literature" and r[2] == "open" and r[3] == "12345" for r in rows)

    # A second run doesn't repeat the same gaps.
    again = literature.run(conn, StaticExtractor(verdict), search=search, pause=0)
    assert again.suggestions == 0


def test_run_ignores_low_confidence_and_made_up_quotes(conn):
    search = lambda q, page_size: [Paper("1", None, "T", "Something else entirely.")]  # noqa: E731
    low = literature.run(conn, StaticExtractor(Verdict(True, 0.5, "HK1", "Something else", "")), search=search, pause=0)
    assert low.suggestions == 0
    conn.execute("DELETE FROM literature_search")
    fake = literature.run(
        conn, StaticExtractor(Verdict(True, 0.95, "HK1", "Not in the abstract", "")), search=search, pause=0
    )
    assert fake.suggestions == 0
