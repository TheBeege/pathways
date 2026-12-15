import json
from pathlib import Path

import pytest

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


def test_parse_diseases():
    hk2 = enrich.parse_uniprot(FIX / "uniprot.tsv")[0]
    assert hk2.diseases == [
        ("Hyperinsulinemic hypoglycemia, familial, 9 (HHF9)", "620051", "A form of hypoglycemia."),
        ("Made-up disorder without MIM", None, "text."),
    ]


def test_parse_diseases_strips_evidence_and_notes():
    text = (
        "DISEASE: Glycogen storage disease 11 (GSD11) [MIM:612933]: A metabolic disorder that results in "
        "exertional myoglobinuria. {ECO:0000269|PubMed:2334429}. Note=The disease is caused by variants "
        "affecting the gene represented in this entry."
    )
    assert enrich.parse_diseases(text) == [
        (
            "Glycogen storage disease 11 (GSD11)",
            "612933",
            "A metabolic disorder that results in exertional myoglobinuria.",
        )
    ]


def test_parse_gene2pubmed_and_europepmc():
    assert enrich.parse_gene2pubmed(FIX / "gene2pubmed.tsv") == {"3099": 2, "3101": 1}
    papers = enrich.parse_europepmc(json.loads((FIX / "europepmc.json").read_text()))
    assert len(papers) == 1
    p = papers[0]
    assert (p.pmid, p.year, p.journal) == ("23185017", 2012, "J Test")
    assert p.authors[0] == {"name": "Doe J", "orcid": "0000-0001-2345-6789", "affiliation": "Uni A"}
    assert p.authors[1]["name"] == "Ann Lee" and p.authors[1]["orcid"] is None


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

    assert conn.execute("SELECT disease FROM gene_disease WHERE gene_id = 'ENSG00000159399' ORDER BY 1").fetchall() == [
        ("Hyperinsulinemic hypoglycemia, familial, 9 (HHF9)",),
        ("Made-up disorder without MIM",),
    ]
    assert conn.execute("SELECT count(*) FROM gene_disease").fetchone()[0] == 2
    assert conn.execute(
        "SELECT description FROM gene_disease WHERE mim_id = '620051'"
    ).fetchone() == ("A form of hypoglycemia.",)

    assert enrich.load_publications(conn, enrich.parse_gene2pubmed(FIX / "gene2pubmed.tsv")) >= 2
    assert conn.execute("SELECT publications FROM gene WHERE symbol = 'HK2'").fetchone() == (2,)

    papers = enrich.parse_europepmc(json.loads((FIX / "europepmc.json").read_text()))
    assert enrich.load_papers(conn, papers) == 1
    assert enrich.load_papers(conn, papers) == 1  # upsert, no duplicate
    assert conn.execute("SELECT authors->0->>'orcid' FROM paper WHERE pmid = '23185017'").fetchone() == (
        "0000-0001-2345-6789",
    )

    enrich.record_snapshot(conn)
    row = conn.execute(
        "SELECT reactions, documented + no_paper + no_enzyme FROM landscape_snapshot "
        "WHERE taken_on = current_date AND pathway_id = (SELECT id FROM pathway WHERE kind = 'metabolic' LIMIT 1)"
    ).fetchone()
    assert row[0] == row[1] > 0


def test_parse_europepmc_species_and_reviews():
    payload = {
        "resultList": {
            "result": [
                {
                    "pmid": "1",
                    "pubTypeList": {"pubType": ["Journal Article"]},
                    "meshHeadingList": {"meshHeading": [{"descriptorName": "Humans"}, {"descriptorName": "Rats"}]},
                },
                {"pmid": "2", "pubTypeList": {"pubType": ["Review", "Journal Article"]}},
            ]
        }
    }
    study, review = enrich.parse_europepmc(payload)
    assert study.species == ["human", "rat"] and not study.is_review
    assert review.species == [] and review.is_review


def test_run_all_continues_after_a_failed_source(conn, monkeypatch, tmp_path):  # noqa: F811
    files = {
        "hpa-rna-tissue.tsv.zip": FIX / "rna_tissue_consensus.tsv",
        "Ensembl2Reactome.txt": FIX / "Ensembl2Reactome.txt",
        "ChEBI2Reactome.txt": FIX / "ChEBI2Reactome.txt",
    }

    def fake_download(url, dest, refresh=False):
        if dest.name not in files:
            raise OSError("connection dropped")
        return files[dest.name]

    monkeypatch.setattr(enrich, "download", fake_download)
    with pytest.raises(SystemExit, match="uniprot"):
        enrich.run_all(conn, tmp_path, {"uniprot", "hpa", "reactome"})
    assert conn.execute("SELECT count(*) FROM gene_expression").fetchone()[0] == 3
    assert conn.execute("SELECT count(*) FROM xref_pathway").fetchone()[0] == 2
    assert conn.execute("SELECT count(*) FROM landscape_snapshot WHERE taken_on = current_date").fetchone()[0] > 0


def test_papers_fetch_outside_a_transaction_in_chunks(conn, monkeypatch, tmp_path):  # noqa: F811
    from psycopg.pq import TransactionStatus

    conn.execute(
        "INSERT INTO evidence (claim_id, kind, ref) SELECT id, 'pmid', x FROM claim, "
        "unnest(ARRAY['111', '222', '333']) AS x WHERE claim.id = (SELECT min(id) FROM claim) ON CONFLICT DO NOTHING"
    )
    conn.commit()
    batches = []

    def fake_fetch(pmids):
        # A long fetch must not hold a transaction open (Neon drops idle-in-transaction connections).
        assert conn.info.transaction_status == TransactionStatus.IDLE
        batches.append(list(pmids))
        return [enrich.Paper(p, None, f"Paper {p}", 2000, None, []) for p in pmids]

    monkeypatch.setattr(enrich, "fetch_europepmc", fake_fetch)
    monkeypatch.setattr(enrich, "PAPER_CHUNK", 2)
    enrich.run_all(conn, tmp_path, {"papers"})
    assert len(batches) >= 2 and all(len(b) <= 2 for b in batches)
    assert conn.execute("SELECT count(*) FROM paper WHERE pmid IN ('111', '222', '333')").fetchone() == (3,)


def test_run_all_reconnects_when_the_connection_drops_during_a_download(conn, monkeypatch, tmp_path):  # noqa: F811
    import os

    import psycopg

    url = os.environ["TEST_DATABASE_URL"]
    doomed = psycopg.connect(url)

    def fake_download(url_, dest, refresh=False):
        doomed.close()  # Neon closed it while we were downloading
        return FIX / "rna_tissue_consensus.tsv"

    monkeypatch.setattr(enrich, "download", fake_download)
    conn.execute("DELETE FROM gene_expression")
    conn.commit()
    enrich.run_all(doomed, tmp_path, {"hpa"}, reconnect=lambda: psycopg.connect(url))
    assert conn.execute("SELECT count(*) FROM gene_expression").fetchone()[0] == 3


def test_parse_uniprot_reads_gzip(tmp_path):
    import gzip

    gz = tmp_path / "uniprot.tsv.gz"
    gz.write_bytes(gzip.compress((FIX / "uniprot.tsv").read_bytes()))
    assert [p.symbol for p in enrich.parse_uniprot(gz)] == [p.symbol for p in enrich.parse_uniprot(FIX / "uniprot.tsv")]
