"""Evidence types and per-reaction trust levels (db/migrations/012_evidence_type.sql)."""

import os

import psycopg
import pytest

from pathways_import import db, human_gem

from .test_literature import FIXTURE


@pytest.fixture
def fresh():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    with psycopg.connect(url) as c:
        c.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
        c.commit()
        db.migrate(c)
        human_gem.load(c, human_gem.parse(FIXTURE))
        c.commit()
        yield c


def paper(conn, pmid, species=(), review=False, fetched=True):
    conn.execute(
        "INSERT INTO paper (pmid, species, is_review, details_at) VALUES (%s, %s, %s, CASE WHEN %s THEN now() END)",
        (pmid, list(species), review, fetched),
    )


def trust(conn, rid):
    return conn.execute(
        "SELECT level, human, other_species, review, unknown, inferred FROM reaction_trust WHERE reaction_id = %s",
        (rid,),
    ).fetchone()


def types(conn, rid):
    return dict(conn.execute("SELECT ref, evidence_type FROM evidence_typed WHERE reaction_id = %s", (rid,)).fetchall())


def test_unfetched_papers_are_cited_and_no_paper_is_inferred(fresh):
    # MAR04394 cites PMIDs 123 and 456 in the fixture; we know nothing about them yet.
    assert trust(fresh, "MAR04394") == ("cited", 0, 0, 0, 2, 0)
    assert trust(fresh, "MAR09034") == ("inferred", 0, 0, 0, 0, 0)


def test_human_study_makes_it_strong(fresh):
    paper(fresh, "123", species=["human", "rat"])
    paper(fresh, "456", species=["rat"])
    assert types(fresh, "MAR04394") == {"123": "human", "456": "other_species"}
    assert trust(fresh, "MAR04394") == ("strong", 1, 1, 0, 0, 0)


def test_other_species_only_is_moderate_and_reviews_dont_count_as_studies(fresh):
    paper(fresh, "123", species=["mouse"])
    paper(fresh, "456", species=["human"], review=True)
    assert types(fresh, "MAR04394") == {"123": "other_species", "456": "review"}
    assert trust(fresh, "MAR04394") == ("moderate", 0, 1, 1, 0, 0)


def test_papers_without_species_tags_stay_unclassified(fresh):
    paper(fresh, "123", species=[])
    paper(fresh, "456", fetched=False)
    assert trust(fresh, "MAR04394") == ("cited", 0, 0, 0, 2, 0)


def test_a_type_set_by_hand_wins(fresh):
    paper(fresh, "123", species=["human"])
    fresh.execute("UPDATE evidence SET evidence_type = 'inferred' WHERE ref IN ('123', '456')")
    assert trust(fresh, "MAR04394") == ("inferred", 0, 0, 0, 0, 2)
    eco = fresh.execute("SELECT eco_id FROM evidence_type WHERE id = 'human'").fetchone()
    assert eco == ("ECO:0000269",)


def test_a_paper_cited_twice_counts_once(fresh):
    claim = fresh.execute(
        "SELECT id FROM claim WHERE reaction_id = 'MAR04394' AND predicate = 'catalyzed_by' LIMIT 1"
    ).fetchone()[0]
    fresh.execute("INSERT INTO evidence (claim_id, kind, ref) VALUES (%s, 'pmid', '123')", (claim,))
    paper(fresh, "123", species=["human"])
    assert trust(fresh, "MAR04394")[:2] == ("strong", 1)


def test_reimport_keeps_community_evidence_on_human_gem_claims(fresh):
    # A contributor cites a paper for an enzyme link Human-GEM already has (web: applySubmission).
    cid = fresh.execute(
        "SELECT id FROM claim WHERE source_id = 'human-gem' AND predicate = 'catalyzed_by' "
        "AND reaction_id = 'MAR04394' AND gene_id = 'ENSG00000156515'"
    ).fetchone()[0]
    fresh.execute("INSERT INTO evidence (claim_id, kind, ref) VALUES (%s, 'pmid', '999999')", (cid,))
    fresh.commit()

    human_gem.load(fresh, human_gem.parse(FIXTURE))
    fresh.commit()

    rows = fresh.execute(
        "SELECT c.reaction_id, c.gene_id, c.source_id FROM evidence e JOIN claim c ON c.id = e.claim_id "
        "WHERE e.ref = '999999'"
    ).fetchall()
    assert rows == [("MAR04394", "ENSG00000156515", "human-gem")]
    # The model's own references are not duplicated.
    assert fresh.execute("SELECT count(*) FROM evidence WHERE ref = '123'").fetchone()[0] == 1
