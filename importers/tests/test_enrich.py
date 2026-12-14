from pathlib import Path

from pathways_import import enrich

from .test_literature import conn  # noqa: F401  (database fixture)

FIX = Path(__file__).parent / "fixtures" / "enrich"


def test_rhea_master_id():
    assert enrich.rhea_master("RHEA:17825") == "RHEA:17824"
    assert enrich.rhea_master("RHEA:17824") == "RHEA:17824"


def test_parse_uniprot():
    proteins = enrich.parse_uniprot(FIX / "uniprot.tsv")
    hk2 = proteins[0]
    assert hk2.symbol == "HK2"
    assert hk2.name == "Hexokinase-2"
    assert hk2.function.startswith("Catalyzes the phosphorylation of hexose")
    assert "ECO:" not in hk2.function and "PubMed" not in hk2.function
    assert [a.rhea for a in hk2.activities] == ["RHEA:17824", "RHEA:22740"]
    assert hk2.activities[0].pmids == ["23185017", "26985301"]
    assert hk2.activities[0].experimental and not hk2.activities[1].experimental


def test_parse_hpa_and_reactome():
    assert ("ENSG00000159399", "skeletal muscle", 150.2) in enrich.parse_hpa(FIX / "rna_tissue_consensus.tsv")
    genes = enrich.parse_reactome(FIX / "Ensembl2Reactome.txt", r"ENSG\d+")
    assert genes == [
        ("ENSG00000159399", "R-HSA-70171", "Glycolysis", "https://reactome.org/PathwayBrowser/#/R-HSA-70171")
    ]


def test_load_all(conn):  # noqa: F811
    # Make hexokinase an orphan so UniProt's catalytic activity can fill it.
    conn.execute("DELETE FROM claim WHERE reaction_id = 'MAR04394' AND predicate = 'catalyzed_by'")
    conn.execute("REFRESH MATERIALIZED VIEW gap")
    conn.commit()

    assert enrich.load_uniprot(conn, enrich.parse_uniprot(FIX / "uniprot.tsv")) == 1
    name, fn = conn.execute("SELECT protein_name, function FROM gene WHERE symbol = 'HK2'").fetchone()
    assert name == "Hexokinase-2" and fn.startswith("Catalyzes")
    sub = conn.execute(
        "SELECT kind, gene_id, citation, user_id, origin, status FROM submission WHERE reaction_id = 'MAR04394'"
    ).fetchone()
    assert sub == ("enzyme", "ENSG00000159399", "23185017", "bot:databases", "database", "open")
    # Running again doesn't duplicate the suggestion.
    assert enrich.load_uniprot(conn, enrich.parse_uniprot(FIX / "uniprot.tsv")) == 0

    assert enrich.load_hpa(conn, enrich.parse_hpa(FIX / "rna_tissue_consensus.tsv")) == 3
    genes = enrich.parse_reactome(FIX / "Ensembl2Reactome.txt", r"ENSG\d+")
    chebi = enrich.parse_reactome(FIX / "ChEBI2Reactome.txt", r"\d+")
    assert enrich.load_reactome(conn, genes, chebi) == 2
