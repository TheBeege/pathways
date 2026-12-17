"""Reaction chemistry: fingerprints of what a reaction changes, and nearest-neighbour search.

The idea is the one behind BridgIT and DRFP: describe a reaction not by its metabolites but by
the substructures that appear or disappear across the arrow, and call two reactions similar when
those changes are similar. An orphan reaction whose change looks like a reaction some enzyme is
known to catalyze is a candidate for that enzyme, or at least for its family.

A fingerprint here is a set of integers: the Morgan (circular) substructure identifiers that are
present on one side of the equation and not the other. Similarity is the Jaccard index of two such
sets. Nothing in this module touches the database, and RDKit is imported lazily so that importers
that don't do chemistry don't need it installed.
"""

from __future__ import annotations

import logging
from collections import Counter
from dataclasses import dataclass, field
from functools import lru_cache

log = logging.getLogger(__name__)

RADIUS = 2
# Identifiers this common say nothing about which reaction is which (water, a carbon chain), and
# their posting lists dominate the search, so they are left out of the candidate shortlist.
COMMON_SHARE = 0.2
# ...but a small index (a test, or a narrow set of reactions) has no such hubs, so never drop an
# identifier that is in fewer reactions than this.
MIN_POSTINGS = 50
# Below this Jaccard index two reactions have little in common; above ~0.8 they are near-identical.
MIN_SIMILARITY = 0.35


@dataclass(frozen=True)
class Side:
    """One side of an equation: the SMILES of its metabolites, repeated per unit of stoichiometry."""

    smiles: tuple[str, ...]


@lru_cache(maxsize=20000)
def _substructures(smiles: str) -> frozenset[int]:
    """Morgan substructure identifiers for one molecule, or nothing if RDKit can't read it."""
    from rdkit import Chem, RDLogger
    from rdkit.Chem import rdFingerprintGenerator

    RDLogger.DisableLog("rdApp.*")  # unparseable SMILES are data, not a problem to shout about
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return frozenset()
    gen = rdFingerprintGenerator.GetMorganGenerator(radius=RADIUS)
    return frozenset(gen.GetSparseCountFingerprint(mol).GetNonzeroElements())


@lru_cache(maxsize=20000)
def _substructure_counts(smiles: str) -> tuple[tuple[int, int], ...]:
    """Morgan substructure identifiers with how many times each occurs."""
    from rdkit import Chem, RDLogger
    from rdkit.Chem import rdFingerprintGenerator

    RDLogger.DisableLog("rdApp.*")
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return ()
    gen = rdFingerprintGenerator.GetMorganGenerator(radius=RADIUS)
    return tuple(sorted(gen.GetSparseCountFingerprint(mol).GetNonzeroElements().items()))


def molecule_counts(smiles: str | None) -> dict[int, int]:
    """How many of each substructure a molecule has. Empty when RDKit can't read it."""
    return dict(_substructure_counts(smiles)) if smiles else {}


def count_similarity(a: dict[int, int], b: dict[int, int]) -> float:
    """MinMax (count-aware Tanimoto): how alike two molecules are, chain length included.

    The plain set version calls heptanoate and behenic acid identical, because a long chain
    repeats the same substructures; counting them keeps the two apart.
    """
    if not a or not b:
        return 0.0
    keys = a.keys() | b.keys()
    low = sum(min(a.get(k, 0), b.get(k, 0)) for k in keys)
    high = sum(max(a.get(k, 0), b.get(k, 0)) for k in keys)
    return low / high if high else 0.0


def molecule_fingerprint(smiles: str | None) -> frozenset[int]:
    """What one molecule is made of: its Morgan substructure identifiers.

    Two molecules are called alike when these sets overlap (the Jaccard index, which on sets like
    these is the Tanimoto similarity). Empty when RDKit can't read the structure.
    """
    return _substructures(smiles) if smiles else frozenset()


def reaction_fingerprint(substrates: list[str], products: list[str]) -> frozenset[int]:
    """What the reaction changes: substructures on one side and not the other.

    Empty when neither side can be read, which is how reactions with no structures are skipped.
    """
    left: set[int] = set()
    right: set[int] = set()
    for smiles in substrates:
        left |= _substructures(smiles)
    for smiles in products:
        right |= _substructures(smiles)
    if not left or not right:
        return frozenset()
    return frozenset(left ^ right)


def similarity(a: frozenset[int], b: frozenset[int]) -> float:
    if not a or not b:
        return 0.0
    shared = len(a & b)
    return shared / (len(a) + len(b) - shared)


@dataclass
class Neighbour:
    id: str
    similarity: float


@dataclass
class SimilarityIndex:
    """Find the reactions whose chemistry is most like a given one.

    An inverted index over substructure identifiers gives a shortlist of reactions that share
    anything at all; the shortlist is then scored exactly. Without it, every query would have to
    be compared with every reference reaction.
    """

    fingerprints: dict[str, frozenset[int]]
    postings: dict[int, list[str]] = field(default_factory=dict, init=False)

    def __post_init__(self) -> None:
        counts: dict[int, list[str]] = {}
        for rid, fp in self.fingerprints.items():
            for ident in fp:
                counts.setdefault(ident, []).append(rid)
        cap = max(MIN_POSTINGS, int(len(self.fingerprints) * COMMON_SHARE))
        self.postings = {ident: ids for ident, ids in counts.items() if len(ids) <= cap}

    def neighbours(
        self,
        fp: frozenset[int],
        k: int = 3,
        min_similarity: float = MIN_SIMILARITY,
        shortlist: int = 200,
        max_similarity: float | None = None,
        exclude: frozenset[str] = frozenset(),
    ) -> list[Neighbour]:
        """The k most chemically similar reactions. max_similarity leaves out reactions that do
        the same chemistry (the same reaction in another compartment), for the harder question of
        whether similarity alone carries an enzyme across."""
        if not fp:
            return []
        shared: Counter[str] = Counter()
        for ident in fp:
            for rid in self.postings.get(ident, ()):
                shared[rid] += 1
        out = []
        for rid, _ in shared.most_common(shortlist):
            if rid in exclude:
                continue
            score = similarity(fp, self.fingerprints[rid])
            if max_similarity is not None and score >= max_similarity:
                continue
            if score >= min_similarity:
                out.append(Neighbour(rid, score))
        out.sort(key=lambda n: (-n.similarity, n.id))
        return out[:k]
