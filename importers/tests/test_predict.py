from pathlib import Path

from pathways_import import chemistry, predict
from pathways_import.enrich import Activity
from pathways_import.predict import Enzyme, ReactionFacts

from .test_literature import conn  # noqa: F401  (database fixture)

HK1 = Enzyme("ENSG00000156515", "HK1", "P19367")
# UniProt's directional ids resolve to the master id 17824; the model may carry any of the four.
GLUCOSE_RHEA = "RHEA:17826"


def facts(**kw) -> ReactionFacts:
    base = dict(id="MAR04394", name="hexokinase", rhea_id=GLUCOSE_RHEA, ec_codes=["2.7.1.1"], enzymes=[HK1])
    return ReactionFacts(**{**base, **kw})


def test_citation_hint_prefers_the_rhea_match_and_explains_itself():
    activities = {
        "P19367": [
            Activity(rhea="RHEA:17824", ec="2.7.1.1", pmids=["111"], experimental=True),
            Activity(rhea="RHEA:99999", ec="2.7.1.1", pmids=["222"], experimental=False),
        ]
    }
    hints = predict.citation_hints([facts()], activities)
    assert [h.value for h in hints] == ["111", "222"]
    rhea_hint, ec_hint = hints
    assert rhea_hint.score > ec_hint.score
    assert rhea_hint.detail["basis"] == "rhea" and ec_hint.detail["basis"] == "ec"
    assert "RHEA:17824" in rhea_hint.why and "HK1" in rhea_hint.why
    assert "EC number (2.7.1.1)" in ec_hint.why
    assert all(h.suggests == "citation" and h.gap_type == "unsupported_reaction" for h in hints)


def test_citation_hint_ignores_unrelated_chemistry_and_unknown_proteins():
    activities = {"P19367": [Activity(rhea="RHEA:99999", ec="9.9.9.9", pmids=["333"], experimental=True)]}
    assert predict.citation_hints([facts()], activities) == []
    assert predict.citation_hints([facts(enzymes=[Enzyme("g", "X", None)])], activities) == []
    assert predict.citation_hints([facts(rhea_id=None, ec_codes=[])], activities) == []


def test_citation_hint_caps_suggestions_per_reaction_keeping_the_best():
    activities = {
        "P19367": [
            Activity(rhea="RHEA:17824", ec=None, pmids=["1", "2", "3", "4"], experimental=True),
            Activity(rhea=None, ec="2.7.1.1", pmids=["5"], experimental=False),
        ]
    }
    hints = predict.citation_hints([facts()], activities)
    assert len(hints) == predict.MAX_CITATIONS_PER_REACTION
    assert all(h.detail["basis"] == "rhea" for h in hints)


def test_benchmark_scores_the_method_against_recorded_papers():
    cases = [
        facts(id="A", known_pmids={"111"}),
        facts(id="B", known_pmids={"999"}),
        facts(id="C", rhea_id=None, ec_codes=[], known_pmids={"111"}),  # nothing to match on
    ]
    activities = {"P19367": [Activity(rhea="RHEA:17824", ec="2.7.1.1", pmids=["111"], experimental=True)]}
    metrics = {m.metric: m for m in predict.evaluate_citations(cases, activities)}
    assert metrics["coverage"].value == 2 / 3 and metrics["coverage"].sample == 3
    assert metrics["hit_rate"].value == 0.5 and metrics["hit_rate"].sample == 2
    assert metrics["top_hit_rate"].value == 0.5
    assert metrics["precision"].value == 0.5 and metrics["precision"].sample == 2


def test_evaluate_without_held_out_answers_reports_nothing():
    assert predict.evaluate_citations([facts()], {}) == []


def test_load_replaces_only_its_own_method_and_records_metrics(conn):  # noqa: F811
    reactions = predict.reactions_needing_citations(conn)
    assert "MAR04394" in [r.id for r in reactions]  # the fixture's citations were dropped
    hexokinase = next(r for r in reactions if r.id == "MAR04394")
    assert [e.symbol for e in hexokinase.enzymes]

    first = predict.Prediction(
        method=predict.CITATION_HINT,
        gap_type="unsupported_reaction",
        suggests="citation",
        value="111",
        label="PubMed 111",
        why="because",
        score=0.9,
        reaction_id="MAR04394",
    )
    other = predict.Prediction(**{**first.__dict__, "method": "other_method", "value": "222"})
    predict.load_predictions(conn, "other_method", [other], None)
    predict.load_predictions(conn, predict.CITATION_HINT, [first], "v2.2.0")
    predict.load_predictions(conn, predict.CITATION_HINT, [first], "v2.2.0")  # rerun: no duplicates

    rows = conn.execute("SELECT method, value, source_version FROM prediction ORDER BY method").fetchall()
    assert rows == [(predict.CITATION_HINT, "111", "v2.2.0"), ("other_method", "222", None)]

    predict.load_metrics(conn, [predict.Metric(predict.CITATION_HINT, "hit_rate", 0.5, 4, "note")])
    predict.load_metrics(conn, [predict.Metric(predict.CITATION_HINT, "hit_rate", 0.75, 8, "newer")])
    assert conn.execute("SELECT value, sample, detail FROM prediction_benchmark").fetchall() == [(0.75, 8, "newer")]


def test_held_out_set_carries_the_papers_the_model_records(conn):  # noqa: F811
    other = conn.execute(
        "SELECT id, reaction_id FROM claim WHERE reaction_id <> 'MAR04394' AND status = 'accepted' LIMIT 1"
    ).fetchone()
    conn.execute("INSERT INTO evidence (claim_id, kind, ref) VALUES (%s, 'pmid', '424242')", (other[0],))
    conn.commit()

    held = {r.id: r for r in predict.reactions_with_citations(conn)}
    assert held[other[1]].known_pmids == {"424242"}
    assert all(r.known_pmids for r in held.values())
    assert "MAR04394" not in held  # its citations were dropped, so it is a gap, not a held-out case


# ------------------------------------------------------------------ enzymes from similar chemistry

from .test_chemistry import ADP, ATP, F6P, FRUCTOSE, G6P, GLUCOSE  # noqa: E402


def chem(id: str, subs: list[str], prods: list[str], enzymes: list[Enzyme] | None = None, ec: list[str] | None = None):
    return predict.ReactionChemistry(
        id=id, name=f"{id} reaction", substrates=subs, products=prods, ec_codes=ec or [], enzymes=enzymes or []
    )


HEXOKINASE = chem("MAR04394", [ATP, GLUCOSE], [ADP, G6P], [HK1], ["2.7.1.1"])
FRUCTOKINASE = chem("MAR0F", [ATP, FRUCTOSE], [ADP, F6P], [Enzyme("ensg-khk", "KHK", "P35557")], ["2.7.1.3"])


def test_similarity_carries_the_enzyme_of_the_most_similar_reaction():
    query = chem("MAR0Q", [ATP, GLUCOSE], [ADP, G6P])
    [hint] = predict.enzymes_by_similarity([query], [HEXOKINASE])
    assert hint.value == "HK1" and hint.suggests == "enzyme" and hint.gap_type == "orphan_reaction"
    assert hint.score == 0.9  # identical chemistry is capped, never certainty
    assert "the same as" in hint.why and "MAR04394" in hint.why
    assert "says nothing about compartment" in hint.why
    assert hint.detail["similarity"] == 1.0 and hint.detail["like_reaction"] == "MAR04394"


def test_similarity_explains_a_partial_match_with_its_percentage():
    [hint] = predict.enzymes_by_similarity([chem("MAR0Q", [ATP, FRUCTOSE], [ADP, F6P])], [HEXOKINASE])
    assert hint.value == "HK1"
    assert 0.35 <= hint.score < 0.9
    assert "% like" in hint.why


def test_similarity_says_nothing_without_structures_or_without_a_match():
    assert predict.enzymes_by_similarity([chem("MAR0Q", [], [])], [HEXOKINASE]) == []
    assert (
        predict.enzymes_by_similarity([chem("MAR0Q", [ATP, GLUCOSE], [ADP, G6P])], [chem("MAR0R", [ATP], [ADP])]) == []
    )
    # A reaction nobody has an enzyme for can't lend one.
    assert (
        predict.enzymes_by_similarity(
            [chem("MAR0Q", [ATP, GLUCOSE], [ADP, G6P])], [chem("MAR0R", [ATP, GLUCOSE], [ADP, G6P])]
        )
        == []
    )


def test_similarity_benchmark_reports_the_hard_case_separately():
    twin = chem("MAR0T", [ATP, GLUCOSE], [ADP, G6P], [HK1], ["2.7.1.1"])
    metrics = {
        m.metric: m for m in predict.evaluate_similarity([HEXOKINASE, twin, FRUCTOKINASE], sample=3, min_cases=3)
    }
    assert set(metrics) == {"coverage", "hit_rate", "top_hit_rate", "hit_rate_without_twins", "ec_class_match"}
    # Held out one at a time, hexokinase and its twin find each other; the fructose kinase is close
    # enough to be suggested too, so the easy number beats the hard one.
    assert metrics["hit_rate"].value >= metrics["hit_rate_without_twins"].value
    assert metrics["coverage"].sample == 3


def test_similarity_benchmark_needs_enough_known_answers():
    assert predict.evaluate_similarity([HEXOKINASE]) == []


# ------------------------------------------------------------------ missing steps at dead ends


def part(reaction: str, molecule: str, compartment: str, produce: bool, consume: bool) -> predict.Participation:
    return predict.Participation(reaction, molecule, compartment, produce, consume)


def met(id: str, name: str, smiles: str, formula: str) -> predict.Metabolite:
    return predict.Metabolite(id, name, smiles, formula)


GLC = met("MAM_GLC", "glucose", GLUCOSE, "C6H12O6")
G6PM = met("MAM_G6P", "glucose-6-phosphate", G6P, "C6H13O9P")
FRU = met("MAM_FRU", "fructose", FRUCTOSE, "C6H12O6")
MOLECULES = {m.id: m for m in (GLC, G6PM, FRU)}


def test_dead_ends_are_the_metabolites_that_can_only_flow_one_way():
    flow = [
        part("R1", "MAM_GLC", "c", True, False),  # only made
        part("R2", "MAM_G6P", "c", True, True),  # reversible: fine
    ]
    assert predict.dead_ends_from(flow) == [predict.DeadEnd("MAM_GLC", "c", "consumer")]
    # Taking a reaction away strands what it was the only producer of...
    chain = flow + [part("R3", "MAM_G6P", "c", False, True)]
    assert {d.molecule_id for d in predict.dead_ends_from(chain, frozenset({"R2"}))} == {"MAM_GLC", "MAM_G6P"}
    # ...but a metabolite left with no reactions at all is simply gone from the model, not stranded.
    assert {d.molecule_id for d in predict.dead_ends_from(flow, frozenset({"R2"}))} == {"MAM_GLC"}


def test_a_missing_step_joins_two_stranded_metabolites_with_borrowed_chemistry():
    # Somewhere else in the model, something already phosphorylates a sugar like this.
    index = chemistry.SimilarityIndex({"MAR04394": chemistry.reaction_fingerprint([GLUCOSE], [G6P])})
    dead = [predict.DeadEnd("MAM_GLC", "c", "consumer"), predict.DeadEnd("MAM_G6P", "c", "producer")]
    rows = predict.missing_steps(dead, MOLECULES, index, {"MAR04394": "hexokinase"}, {"MAR04394": ["HK1"]})
    assert {r.molecule_id for r in rows} == {"MAM_GLC", "MAM_G6P"}  # one step, both gaps
    row = next(r for r in rows if r.molecule_id == "MAM_GLC")
    assert row.suggests == "reaction" and row.gap_type == "dead_end_metabolite"
    assert row.detail["from"] == "MAM_GLC" and row.detail["to"] == "MAM_G6P"
    assert row.detail["partner_stranded"] is True
    assert "hexokinase" in row.why and "HK1" in row.why
    assert "how gap-filling guesses go wrong" in row.why


def test_a_missing_step_needs_a_partner_and_chemistry_that_fits():
    index = chemistry.SimilarityIndex({"MAR04394": chemistry.reaction_fingerprint([GLUCOSE], [G6P])})
    only_one = [predict.DeadEnd("MAM_GLC", "c", "consumer")]
    assert predict.missing_steps(only_one, MOLECULES, index, {}, {}) == []
    # Same formula, so no step is needed between them: the filter drops the pair.
    same_formula = [predict.DeadEnd("MAM_GLC", "c", "consumer"), predict.DeadEnd("MAM_FRU", "c", "producer")]
    assert predict.missing_steps(same_formula, MOLECULES, index, {}, {}) == []
    # Stranded in different compartments: a single reaction wouldn't join them.
    apart = [predict.DeadEnd("MAM_GLC", "c", "consumer"), predict.DeadEnd("MAM_G6P", "m", "producer")]
    assert predict.missing_steps(apart, MOLECULES, index, {}, {}) == []


def test_the_missing_step_benchmark_puts_back_a_reaction_it_was_not_shown():
    # A chain where R2 is the only maker of G6P and the only user of glucose: remove it and both strand.
    flow = [
        part("R1", "MAM_GLC", "c", True, False),
        part("R2", "MAM_GLC", "c", False, True),
        part("R2", "MAM_G6P", "c", True, False),
        part("R3", "MAM_G6P", "c", False, True),
    ]
    index = chemistry.SimilarityIndex(
        {
            "R2": chemistry.reaction_fingerprint([GLUCOSE], [G6P]),  # hidden when R2 is the held-out one
            "MAR_FRU": chemistry.reaction_fingerprint([FRUCTOSE], [F6P]),  # the same chemistry on another sugar
        }
    )
    metrics = {
        m.metric: m
        for m in predict.evaluate_missing_steps(
            flow, MOLECULES, index, {"MAR_FRU": "fructokinase"}, {}, min_cases=1
        )
    }
    assert metrics["coverage"].value == 1.0
    # R2 itself is hidden from the index, so the suggestion has to come from the other reaction.
    assert metrics["hit_rate"].value == 1.0
    assert metrics["hit_rate"].sample == 1


# ------------------------------------------------------------------ unassigned human enzymes

FAMILIES = Path(__file__).parent / "fixtures" / "predict" / "uniprot-families.tsv"


def test_human_proteins_are_read_by_column_position():
    proteins = {p.accession: p for p in predict.parse_human_proteins(FAMILIES)}
    hk1 = proteins["P19367"]
    assert hk1.symbol == "HK1" and hk1.ec_codes == ["2.7.1.1"]
    assert hk1.domains == ["IPR001312", "IPR022672"]
    assert hk1.families == "Hexokinase family"
    assert not hk1.uncharacterized
    assert proteins["Q6UWP7"].uncharacterized  # "Uncharacterized acyltransferase"
    assert proteins["Q8NFV4"].ec_codes == []


def test_an_unassigned_protein_in_the_same_family_is_offered_for_an_orphan():
    twin = predict.HumanProtein("Q00000", "HKDC1", "Hexokinase HKDC1", ["2.7.1.1"], ["IPR001312", "IPR022672"])
    proteins = predict.parse_human_proteins(FAMILIES) + [twin]
    orphan = chem("MAR0Q", [ATP, FRUCTOSE], [ADP, F6P], ec=["2.7.1.1"])
    rows = predict.unassigned_enzymes([orphan], [HEXOKINASE], proteins, assigned={"P19367"})
    assert [r.value for r in rows] == ["HKDC1"]
    row = rows[0]
    assert row.detail["uniprot_id"] == "Q00000"
    assert row.detail["shared_domains"] == ["IPR001312", "IPR022672"]
    assert "HK1" in row.why and "MAR04394" in row.why
    assert "family resemblance, not a job description" in row.why
    assert 0.35 <= row.score <= 0.6


def test_proteins_with_a_reaction_already_or_no_shared_domain_are_left_out():
    proteins = predict.parse_human_proteins(FAMILIES)
    orphan = chem("MAR0Q", [ATP, FRUCTOSE], [ADP, F6P], ec=["2.7.1.1"])
    # Everything in the fixture either has HK1's job or shares none of its domains.
    assert predict.unassigned_enzymes([orphan], [HEXOKINASE], proteins, assigned={"P19367"}) == []
    # And a reaction whose own enzyme UniProt doesn't describe can't lend a family.
    unknown = chem("MAR0U", [ATP, GLUCOSE], [ADP, G6P], [Enzyme("g", "XX", "Q99999")])
    assert predict.unassigned_enzymes([orphan], [unknown], proteins, assigned=set()) == []


def test_the_unassigned_benchmark_only_counts_enzymes_with_nothing_else_to_do():
    proteins = predict.parse_human_proteins(FAMILIES)
    # HK1 catalyzes two reactions here, so hiding one leaves it assigned: not a fair case.
    busy = {"P19367": 2}
    assert predict.evaluate_unassigned([HEXOKINASE], proteins, busy, min_cases=1) == []
    metrics = predict.evaluate_unassigned([HEXOKINASE, FRUCTOKINASE], proteins, {"P19367": 1}, min_cases=1)
    assert {m.metric for m in metrics} == {"coverage", "hit_rate"}


# ------------------------------------------------------------------ tissue support


def test_tissue_support_speaks_only_when_the_data_covers_both_sides():
    tissues = {"ensg-hk1": {"liver", "kidney"}}
    pathway = {"MAR0Q": {"liver", "kidney", "heart muscle"}}
    assert predict.tissue_support("ensg-hk1", "MAR0Q", tissues, pathway).shared == 2
    assert predict.tissue_support("ensg-hk1", "MAR0X", tissues, pathway) is None  # pathway unknown
    assert predict.tissue_support("ensg-other", "MAR0Q", tissues, pathway) is None  # gene unmeasured


def test_tissue_support_lifts_agreement_and_marks_disagreement():
    def candidate(gene: str, score: float) -> predict.Prediction:
        return predict.Prediction(
            method=predict.REACTION_SIMILARITY,
            gap_type="orphan_reaction",
            suggests="enzyme",
            value=gene,
            label=gene,
            why="Chemistry says so.",
            score=score,
            reaction_id="MAR0Q",
            gene_id=gene,
        )

    rows = predict.add_tissue_support(
        [candidate("agrees", 0.5), candidate("disagrees", 0.55), candidate("unmeasured", 0.52)],
        {"agrees": {"liver", "kidney"}, "disagrees": {"skin"}},
        {"MAR0Q": {"liver", "kidney"}},
    )
    by_gene = {r.value: r for r in rows}
    assert by_gene["agrees"].score == 0.55 and "switched on in 2 of the 2 tissues" in by_gene["agrees"].why
    assert by_gene["disagrees"].score == 0.5 and "Against it" in by_gene["disagrees"].why
    assert by_gene["unmeasured"].score == 0.52 and by_gene["unmeasured"].why == "Chemistry says so."
    # Agreement now outranks the candidate chemistry preferred.
    assert [r.value for r in rows][0] == "agrees"
