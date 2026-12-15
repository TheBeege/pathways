"""The gap rules in db/migrations/017_gap_cleanup.sql, on small hand-made reactions."""

from .test_literature import conn  # noqa: F401  (database fixture)


def _setup(c):
    c.execute(
        "INSERT INTO compartment (id, name) VALUES ('c', 'Cytosol'), ('r', 'ER'), ('m', 'Mito') ON CONFLICT DO NOTHING"
    )
    c.execute(
        "INSERT INTO pathway (id, name, kind, source_id) VALUES "
        "('t-drug', 'Drug metabolism (test)', 'metabolic', 'human-gem'), "
        "('t-pseudo', 'Protein degradation', 'other', 'human-gem')"
    )
    c.execute(
        "INSERT INTO molecule (id, name, formula, source_id) VALUES "
        "('TDRUG', 'testdrug', 'C10H10', 'human-gem'), ('TDRUGOH', 'testdrug-OH', 'C10H10O', 'human-gem'), "
        "('TPROT', '[protein]-L-test', 'C3H5R', 'human-gem'), ('TPOOL', 'test lipid pool', 'C3H5R', 'human-gem'), "
        "('TLONE', 'lonely', 'C2H2', 'human-gem'), ('MAM01371', 'ATP', 'C10H12N5O13P3', 'human-gem'), "
        "('MAM01285', 'ADP', 'C10H12N5O10P2', 'human-gem'), ('MAM02751', 'Pi', 'HO4P', 'human-gem'), "
        "('MAM02040', 'H2O', 'H2O', 'human-gem') ON CONFLICT DO NOTHING"
    )
    c.execute(
        "INSERT INTO transport_driver (molecule_id, note) VALUES ('MAM01371', 'ATP'), ('MAM01285', 'ADP'), "
        "('MAM02751', 'Pi'), ('MAM02040', 'H2O') ON CONFLICT DO NOTHING"
    )
    reactions = {
        # moves the drug, filed under a metabolic subsystem
        "TX1": ("t-drug", True, [("TDRUG", "c", -1), ("TDRUG", "r", 1)]),
        # ATP-driven export: still transport
        "TX2": (
            "t-drug",
            False,
            [
                ("TDRUG", "c", -1),
                ("MAM01371", "c", -1),
                ("MAM02040", "c", -1),
                ("TDRUG", "r", 1),
                ("MAM01285", "c", 1),
                ("MAM02751", "c", 1),
            ],
        ),
        # real chemistry with no enzyme: a gap
        "TCHEM": ("t-drug", False, [("TDRUG", "r", -1), ("TDRUGOH", "r", 1)]),
        # same chemistry in the mitochondria, with an enzyme
        "TCHEM2": ("t-drug", False, [("TDRUG", "m", -1), ("TDRUGOH", "m", 1)]),
        # same chemistry again in the cytosol, no enzyme: enzyme known elsewhere
        "TCHEM3": ("t-drug", False, [("TDRUG", "c", -1), ("TDRUGOH", "c", 1)]),
        # lumped protein breakdown
        "TPSEUDO": ("t-pseudo", False, [("TPROT", "c", -1), ("TDRUG", "c", 1)]),
        # touches a pool and a lonely molecule, both only here
        "TREV": ("t-drug", True, [("TPOOL", "c", -1), ("TLONE", "c", 1)]),
    }
    for rid, (pathway, reversible, parts) in reactions.items():
        c.execute(
            "INSERT INTO reaction (id, name, reversible, source_id) VALUES (%s, %s, %s, 'human-gem')",
            (rid, rid, reversible),
        )
        c.execute("INSERT INTO pathway_reaction (pathway_id, reaction_id) VALUES (%s, %s)", (pathway, rid))
        for mol, comp, st in parts:
            c.execute(
                "INSERT INTO reaction_participant (reaction_id, molecule_id, compartment_id, stoichiometry) "
                "VALUES (%s, %s, %s, %s)",
                (rid, mol, comp, st),
            )
    gene = c.execute("SELECT id FROM gene LIMIT 1").fetchone()[0]
    c.execute(
        "INSERT INTO claim (predicate, reaction_id, gene_id, source_id) "
        "VALUES ('catalyzed_by', 'TCHEM2', %s, 'human-gem')",
        (gene,),
    )
    c.execute("REFRESH MATERIALIZED VIEW gap")
    c.execute("REFRESH MATERIALIZED VIEW gap_left_out")


KEY = "coalesce(reaction_id, molecule_id || '@' || compartment_id)"


def test_gap_rules_leave_out_artifacts(conn):  # noqa: F811
    _setup(conn)
    gaps = set(conn.execute(f"SELECT gap_type, {KEY} FROM gap").fetchall())
    left = {
        (r, t, k): d
        for r, t, k, d in conn.execute(f"SELECT reason, gap_type, {KEY}, detail FROM gap_left_out").fetchall()
    }

    # Transport, plain or ATP-driven, is not a missing enzyme even under "Drug metabolism".
    assert ("orphan_reaction", "TX1") not in gaps
    assert ("orphan_reaction", "TX2") not in gaps
    assert ("transport", "orphan_reaction", "TX1") in left
    assert ("transport", "unmapped_reaction", "TX2") in left
    kinds = dict(conn.execute("SELECT reaction_id, kind FROM reaction_kind WHERE reaction_id LIKE 'T%'").fetchall())
    assert kinds["TX1"] == kinds["TX2"] == "transport"
    assert kinds["TCHEM"] == "metabolic"

    # Real chemistry with no enzyme anywhere is a gap; with an enzyme elsewhere it isn't.
    assert ("orphan_reaction", "TCHEM") not in gaps  # TCHEM2 (mitochondria) has an enzyme
    assert ("enzyme_elsewhere", "orphan_reaction", "TCHEM") in left
    assert left[("enzyme_elsewhere", "orphan_reaction", "TCHEM3")] == "TCHEM2"
    assert ("unsupported_reaction", "TCHEM") in gaps  # still needs a paper

    # Lumped protein reactions aren't gaps.
    assert not any(k == "TPSEUDO" for _, k in gaps)

    # A molecule in one reversible reaction is a dead end; a pool placeholder isn't listed.
    assert ("dead_end_metabolite", "TLONE@c") in gaps
    assert ("dead_end_metabolite", "TPOOL@c") not in gaps
    assert ("placeholder", "dead_end_metabolite", "TPOOL@c") in left
    assert ("dead_end_metabolite", "TPROT@c") not in gaps
