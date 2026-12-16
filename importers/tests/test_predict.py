from pathways_import import predict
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
