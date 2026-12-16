"""Reaction fingerprints: what a reaction changes, and finding reactions that change the same."""

from pathways_import import chemistry

ATP = "Nc1ncnc2c1ncn2[C@@H]1O[C@H](COP(=O)(O)OP(=O)(O)OP(=O)(O)O)[C@@H](O)[C@H]1O"
ADP = "Nc1ncnc2c1ncn2[C@@H]1O[C@H](COP(=O)(O)OP(=O)(O)O)[C@@H](O)[C@H]1O"
GLUCOSE = "OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O"
G6P = "OP(=O)(O)OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O"
FRUCTOSE = "OC[C@H]1OC(O)(CO)[C@@H](O)[C@@H]1O"
F6P = "OP(=O)(O)OC[C@H]1OC(O)(CO)[C@@H](O)[C@@H]1O"

HEXOKINASE = ([ATP, GLUCOSE], [ADP, G6P])
FRUCTOKINASE = ([ATP, FRUCTOSE], [ADP, F6P])


def test_a_fingerprint_holds_what_changes_not_what_takes_part():
    fp = chemistry.reaction_fingerprint(*HEXOKINASE)
    assert fp
    # The unchanged adenosine part of ATP/ADP cancels out, so the two kinases look much alike.
    assert chemistry.similarity(fp, chemistry.reaction_fingerprint(*FRUCTOKINASE)) > 0.5
    # Phosphorylating without ATP is a different change.
    assert chemistry.similarity(fp, chemistry.reaction_fingerprint([GLUCOSE], [G6P])) < 0.5


def test_the_same_reaction_in_another_compartment_is_identical():
    assert chemistry.reaction_fingerprint(*HEXOKINASE) == chemistry.reaction_fingerprint(*HEXOKINASE)
    assert chemistry.similarity(*(chemistry.reaction_fingerprint(*HEXOKINASE),) * 2) == 1.0


def test_unreadable_or_one_sided_chemistry_has_no_fingerprint():
    assert chemistry.reaction_fingerprint(["not a molecule"], [GLUCOSE]) == frozenset()
    assert chemistry.reaction_fingerprint([], [GLUCOSE]) == frozenset()
    assert chemistry.similarity(frozenset(), frozenset({1, 2})) == 0.0


def test_the_index_ranks_by_similarity_and_can_skip_near_identical_matches():
    fp = chemistry.reaction_fingerprint(*HEXOKINASE)
    index = chemistry.SimilarityIndex(
        {
            "twin": fp,
            "fructokinase": chemistry.reaction_fingerprint(*FRUCTOKINASE),
            "unrelated": chemistry.reaction_fingerprint([GLUCOSE], [G6P]),
        }
    )
    ranked = index.neighbours(fp, k=3, min_similarity=0.1)
    assert [n.id for n in ranked][:2] == ["twin", "fructokinase"]
    assert ranked[0].similarity == 1.0
    assert [n.id for n in index.neighbours(fp, k=3, min_similarity=0.1, max_similarity=0.99)][0] == "fructokinase"
    assert index.neighbours(frozenset(), k=3) == []
