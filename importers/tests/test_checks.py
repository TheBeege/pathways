from pathlib import Path

from pathways_import import checks, human_gem
from pathways_import.checks import Check, Orphan

from .test_human_gem import FIXTURE as GEM
from .test_literature import conn  # noqa: F401  (database fixture)

FIX = Path(__file__).parent / "fixtures" / "checks"


def test_parse_macaw_and_balance():
    macaw = checks.parse_macaw(FIX / "macaw_results.tsv")
    assert Check("MAR04394", "dead_end", "MAM01968c") in macaw
    assert Check("MAR09034", "duplicate_direction", "MAR04394") in macaw
    assert not any(c.check_name == "duplicate_redox" for c in macaw)  # N/A is not a flag
    balance = checks.parse_balance(FIX / "balance_results.csv")
    assert Check("MAR04394", "mass_imbalance", "C:1;H:2") in balance
    assert Check("MAR09034", "charge_imbalance", "2") in balance
    assert not any(c.reaction_id == "MAR09034" and c.check_name == "mass_imbalance" for c in balance)


def test_cluster_dead_ends_follows_shared_metabolites_not_hubs():
    dead = [Check(r, "dead_end", m) for r, m in [("R1", "MAM1c"), ("R2", "MAM1c"), ("R3", "MAM9c"), ("R4", "")]]
    participants = [
        ("R1", "MAM1", "c"),
        ("R2", "MAM1", "c"),
        ("R3", "MAM9", "c"),
        ("R3", "WATER", "c"),
        ("R4", "WATER", "c"),
    ]
    # Water is in 20 more reactions, so it's a hub and doesn't link R3 and R4.
    participants += [(f"X{i}", "WATER", "c") for i in range(20)]
    assert checks.cluster_dead_ends(dead, participants) == 3
    by = {c.reaction_id: c.cluster_id for c in dead}
    assert by["R1"] == by["R2"] == 1  # largest cluster first
    assert len({by["R1"], by["R3"], by["R4"]}) == 3


def test_complete_ec():
    assert checks.complete_ec("3.5.2.17")
    assert not checks.complete_ec("5.4.4.-")
    assert not checks.complete_ec("2.7.1.n2")


def test_find_enzymes_hints_and_absences():
    hgnc = checks.parse_hgnc(FIX / "hgnc.tsv")
    proteins = checks.parse_uniprot_mammals(FIX / "uniprot_mammals.tsv")
    assert proteins[0].rheas == ["RHEA:17824", "RHEA:22740"]  # directional ids folded to the master id
    result = checks.find_enzymes(
        [
            Orphan("LDH", None, ["1.1.1.27"]),  # LDHA from UniProt, LDHB from HGNC
            Orphan("HEX", "RHEA:17825", []),  # HK2 by Rhea
            Orphan("CMAH", None, ["1.14.18.2"]),  # mouse Cmah; human CMAHP is a pseudogene
            Orphan("URAH", None, ["3.5.2.17"]),  # HGNC pseudogene URAHP carries the EC
            Orphan("FOO", None, ["9.9.9.9"]),  # only a rat gene, nothing in HGNC
            Orphan("PARTIAL", None, ["5.4.4.-"]),
        ],
        hgnc,
        proteins,
    )
    hints = {(h.reaction_id, h.symbol, h.basis, h.source) for h in result.hints}
    assert hints == {
        ("LDH", "LDHA", "ec", "uniprot"),
        ("LDH", "LDHB", "ec", "hgnc"),
        ("HEX", "HK2", "rhea", "uniprot"),
    }
    absent = {a.reaction_id: a for a in result.absences}
    assert set(absent) == {"CMAH", "URAH", "FOO"}
    assert absent["CMAH"].kind == "pseudogene" and absent["CMAH"].symbol == "CMAHP"
    assert "Mus musculus makes it with Cmah (UniProt Q61419)" in absent["CMAH"].detail
    assert absent["URAH"].kind == "pseudogene" and absent["URAH"].symbol == "URAHP"
    assert absent["FOO"].kind == "no_human_gene" and "Rattus norvegicus" in absent["FOO"].detail


def test_diff_upstream():
    upstream = human_gem.parse(GEM)
    ours = [
        {"id": "MAR04394", "gene_rule": None, "rhea_id": "RHEA:17825", "ec_codes": ["2.7.1.1"]},
        {"id": "MAR09034", "gene_rule": None, "rhea_id": None, "ec_codes": []},
        {"id": "MAR00001", "gene_rule": None, "rhea_id": None, "ec_codes": []},
    ]
    changes = {c.reaction_id: c for c in checks.diff_upstream(ours, upstream)}
    assert changes["MAR04394"].change == "genes_added" and changes["MAR04394"].detail == "HK3, HK2"
    assert "MAR09034" not in changes  # nothing upstream fills it either
    assert changes["MAR00001"].change == "removed"


def test_load(conn):  # noqa: F811
    qc = checks.parse_macaw(FIX / "macaw_results.tsv") + checks.parse_balance(FIX / "balance_results.csv")
    checks.cluster_dead_ends(qc, [("MAR04394", "MAM01968", "c")])
    assert checks.load_checks(conn, qc, "0.0.1-test") == 5  # MAR99999 isn't in our model
    assert conn.execute(
        "SELECT cluster_id, detail FROM model_check WHERE reaction_id = 'MAR04394' AND check_name = 'dead_end'"
    ).fetchone() == (1, "MAM01968c")

    checks.load_upstream(conn, [checks.UpstreamChange("MAR04394", "genes_added", "HK3")], "develop@abc1234")
    assert conn.execute("SELECT upstream_ref FROM upstream_change").fetchone() == ("develop@abc1234",)

    # Make hexokinase an orphan, then hint HK2 for it from Rhea.
    conn.execute("DELETE FROM claim WHERE reaction_id = 'MAR04394' AND predicate = 'catalyzed_by'")
    conn.execute("REFRESH MATERIALIZED VIEW gap")
    conn.commit()
    orphans = checks.orphans(conn)
    assert [o.reaction_id for o in orphans] == ["MAR04394"]
    result = checks.find_enzymes(
        orphans, checks.parse_hgnc(FIX / "hgnc.tsv"), checks.parse_uniprot_mammals(FIX / "uniprot_mammals.tsv")
    )
    assert checks.load_enzymes(conn, result) == (2, 0)  # HK2 by Rhea and by EC
    assert conn.execute("SELECT DISTINCT gene_id FROM enzyme_hint").fetchall() == [("ENSG00000159399",)]

    # A curator's dismissal takes the gap out of the gap view.
    conn.execute("INSERT INTO app_user (id, name, role) VALUES ('orcid:1', 'C', 'curator')")
    conn.execute(
        "INSERT INTO gap_dismissal (gap_type, reaction_id, reason, note, user_id) "
        "VALUES ('orphan_reaction', 'MAR04394', 'not_in_humans', 'test', 'orcid:1')"
    )
    conn.execute("REFRESH MATERIALIZED VIEW gap")
    assert conn.execute("SELECT count(*) FROM gap WHERE gap_type = 'orphan_reaction'").fetchone() == (0,)
    # ...but its hints still get computed, in case the dismissal is reverted.
    assert [o.reaction_id for o in checks.orphans(conn)] == ["MAR04394"]


def test_known_losses_without_uniprot():
    hgnc = checks.parse_hgnc(FIX / "hgnc.tsv")
    result = checks.find_enzymes([Orphan("CMAH", None, ["1.14.18.2"])], hgnc, [])
    assert [(a.kind, a.symbol) for a in result.absences] == [("pseudogene", "CMAHP")]
    assert result.absences[0].detail.startswith("Other mammals make it with Cmah, but in humans CMAHP")
