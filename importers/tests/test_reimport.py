"""Re-importing the same Human-GEM release must not touch community work."""

from pathways_import import human_gem

from .test_human_gem import FIXTURE
from .test_literature import conn  # noqa: F401  (database fixture)


def _community_state(conn):  # noqa: F811
    return {
        "submissions": conn.execute("SELECT id, status, reaction_id, gene_id FROM submission ORDER BY id").fetchall(),
        "votes": conn.execute("SELECT submission_id, user_id, value FROM vote ORDER BY 1, 2").fetchall(),
        "flags": conn.execute("SELECT submission_id, user_id, status FROM flag ORDER BY 1, 2").fetchall(),
        "community_claims": conn.execute(
            "SELECT c.predicate, c.reaction_id, c.gene_id, c.submission_id, e.kind, e.ref "
            "FROM claim c LEFT JOIN evidence e ON e.claim_id = c.id WHERE c.source_id = 'community' ORDER BY 1, 2"
        ).fetchall(),
        "dismissals": conn.execute("SELECT gap_type, reaction_id, reason FROM gap_dismissal").fetchall(),
    }


def test_reimport_keeps_submissions_votes_and_community_claims(conn):  # noqa: F811
    conn.execute("INSERT INTO app_user (id, name) VALUES ('u1', 'Author'), ('u2', 'Reviewer'), ('u3', 'Flagger')")
    accepted = conn.execute(
        "INSERT INTO submission (kind, gap_type, reaction_id, gene_id, citation_kind, citation, user_id, status) "
        "VALUES ('enzyme', 'orphan_reaction', 'MAR04394', 'ENSG00000156515', 'pmid', '999', 'u1', 'accepted') "
        "RETURNING id"
    ).fetchone()[0]
    open_ = conn.execute(
        "INSERT INTO submission (kind, gap_type, reaction_id, note, user_id) "
        "VALUES ('citation', 'unsupported_reaction', 'MAR09034', 'see review', 'u1') RETURNING id"
    ).fetchone()[0]
    conn.execute(
        "INSERT INTO vote (submission_id, user_id, value) VALUES (%s, 'u2', 1), (%s, 'u2', -1)", (accepted, open_)
    )
    conn.execute("INSERT INTO flag (submission_id, user_id, reason) VALUES (%s, 'u3', 'wrong isoform')", (accepted,))
    claim = conn.execute(
        "INSERT INTO claim (predicate, reaction_id, gene_id, status, source_id, submission_id) "
        "VALUES ('catalyzed_by', 'MAR04394', 'ENSG00000156515', 'accepted', 'community', %s) RETURNING id",
        (accepted,),
    ).fetchone()[0]
    conn.execute("INSERT INTO evidence (claim_id, kind, ref) VALUES (%s, 'pmid', '999')", (claim,))
    conn.execute(
        "INSERT INTO gap_dismissal (gap_type, reaction_id, reason, note, user_id) "
        "VALUES ('unmapped_reaction', 'MAR09034', 'model_artifact', 'transport', 'u1')"
    )
    conn.commit()
    before = _community_state(conn)

    human_gem.load(conn, human_gem.parse(FIXTURE))
    human_gem.load(conn, human_gem.parse(FIXTURE))

    assert _community_state(conn) == before
    assert len(before["submissions"]) == 2 and before["community_claims"]
    # The Human-GEM data itself was rebuilt, not duplicated.
    n = conn.execute("SELECT count(*) FROM claim WHERE source_id = 'human-gem' AND predicate = 'occurs'").fetchone()[0]
    assert n == conn.execute("SELECT count(*) FROM reaction WHERE source_id = 'human-gem'").fetchone()[0]


def test_reimport_keeps_the_gap_view_consistent(conn):  # noqa: F811
    def gaps():
        return conn.execute(
            "SELECT gap_type, reaction_id, molecule_id, compartment_id FROM gap ORDER BY 1, 2, 3, 4"
        ).fetchall()

    human_gem.load(conn, human_gem.parse(FIXTURE))
    first = gaps()
    human_gem.load(conn, human_gem.parse(FIXTURE))
    assert gaps() == first
