"""RetroRules: candidate reactions built from reaction templates, not copied from the model.

The other gap-filling methods can only offer chemistry the model already contains somewhere —
`reaction_similarity` carries an enzyme across from a similar reaction, `missing_step` borrows a
whole reaction. This one generalises instead. RetroRules (CC BY 4.0) turns known biochemical
reactions into reaction *templates*: a SMARTS pattern for the atoms that change, at a chosen
radius around the reaction centre, with the EC number and the reactions it came from. Applying a
template to a stranded metabolite enumerates what enzymes of that family could do to it.

For a metabolite the model can only make, the question is what could consume it, so forward
templates are applied and the products looked up. For one the model can only use up, retro
templates are applied and the precursors looked up. A candidate is kept only when every molecule
on the other side is one the model already has in that compartment: an invented metabolite is not
a gap fill, it is a bigger gap.

What this costs. The rule set is tens of thousands of templates and applying them is slow, so it
does not run during a data sync: the `Rule candidates refresh` workflow downloads RetroRules,
enumerates, measures itself, and commits a small file of candidates under `data/rule_candidates/`.
`pathways-import rules load` reads that file. Nothing here is a claim; a candidate is a hypothesis
with a template id behind it, and the `prediction` table's usual rules apply.
"""

from __future__ import annotations

import csv
import datetime
import json
import logging
import sys
import tarfile
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger(__name__)

# The preparsed rr02 set (CC BY 4.0). A tar.gz of flat CSVs, one per rule usage. RetroRules'
# own /dl/preparsed/... paths now answer 404; its download page points at Zenodo instead, so we
# fetch the archive from there: https://retrorules.org/download lists this exact record.
RETRORULES_URL = (
    "https://zenodo.org/record/5828017/files/retrorules_rr02_rp2_hs.tar.gz?download=1"
)
ARCHIVE_MEMBER = "retrorules_rr02_rp2_hs/retrorules_rr02_rp2_flat_{usage}.csv"

# Bigger diameter means more of the molecule has to match, so fewer and better-founded hits. The
# small diameters match almost anything and are useless here.
DEFAULT_DIAMETERS = (12, 14, 16)
CANDIDATES_FILE = "candidates.tsv"
BENCHMARK_FILE = "benchmark.tsv"
META_FILE = "meta.json"
DATA_DIR = Path(__file__).resolve().parents[3] / "data" / "rule_candidates"

# A template that fires on hundreds of metabolites is a generic transformation (glucuronidation,
# acyl chain extension) and says nothing about any particular gap.
MAX_HITS_PER_RULE = 40
MAX_CANDIDATES_PER_GAP = 3
# How many molecules a single template may produce for the result to be considered: a template
# that needs three unrecorded partners is not a candidate a curator can judge.
MAX_PARTNERS = 2


@dataclass(frozen=True)
class Rule:
    """One RetroRules template."""

    id: str
    smarts: str
    ec: str
    diameter: int
    score: float
    usage: str
    reaction_id: str  # the reaction the template was derived from (legacy id in rr02)


@dataclass
class Candidate:
    """A reaction a template says could happen, with both ends already in the model."""

    molecule_id: str
    compartment_id: str
    direction: str  # 'consumes' (the stranded metabolite is used up) or 'produces'
    partners: list[str]  # the molecules on the other side, all of them in the model
    rule_id: str
    rule_ec: str
    rule_diameter: int
    rule_score: float
    source_reaction: str
    exact: bool  # the partner matched on the full InChIKey, not only the skeleton


# ------------------------------------------------------------------ the rule set


def _column(header: list[str], *names: str) -> int:
    """Find a column by any of its known spellings. RetroRules has renamed these before."""
    lowered = [h.strip().lstrip("#").strip().lower().replace("_", " ") for h in header]
    for name in names:
        wanted = name.lower().replace("_", " ")
        for i, got in enumerate(lowered):
            if got == wanted:
                return i
    for name in names:
        wanted = name.lower().replace("_", " ")
        for i, got in enumerate(lowered):
            if wanted in got:
                return i
    raise ValueError(f"RetroRules file has no column like {names[0]!r}; header was {header}")


def parse_rules(rows, diameters: tuple[int, ...] = DEFAULT_DIAMETERS, limit: int | None = None) -> list[Rule]:
    """Read RetroRules' flat CSV, by header rather than by position."""
    reader = csv.reader(rows)
    header = next(reader, None)
    if not header:
        return []
    ident = _column(header, "Rule ID", "Rule_ID")
    smarts = _column(header, "Rule", "Rule_SMARTS")
    ec = _column(header, "EC number", "Reaction_EC_number")
    diameter = _column(header, "Diameter")
    score = _column(header, "Score")
    usage = _column(header, "Rule usage", "Rule_usage")
    legacy = _column(header, "Legacy ID", "Legacy_ID")
    out: list[Rule] = []
    for row in reader:
        if len(row) <= max(ident, smarts, ec, diameter, score, usage, legacy):
            continue
        try:
            size = int(row[diameter])
        except ValueError:
            continue
        if size not in diameters:
            continue
        try:
            weight = float(row[score])
        except ValueError:
            weight = 0.0
        out.append(
            Rule(
                id=row[ident].strip(),
                smarts=row[smarts].strip(),
                ec=row[ec].strip(),
                diameter=size,
                score=weight,
                usage=row[usage].strip().lower(),
                reaction_id=row[legacy].strip(),
            )
        )
        if limit and len(out) >= limit:
            break
    return out


def download_rules(cache: Path, usage: str = "all", refresh: bool = False) -> list[str]:
    """Fetch RetroRules and return the lines of one flat CSV, without unpacking it to disk."""
    from pathways_import.http import download

    archive = download(RETRORULES_URL, cache / "retrorules_rr02_rp2_hs.tar.gz", refresh)
    member = ARCHIVE_MEMBER.format(usage=usage)
    with tarfile.open(archive) as tar:
        found = next((m for m in tar.getmembers() if m.name.endswith(Path(member).name)), None)
        if found is None:
            raise ValueError(f"{member} is not in the RetroRules archive: {[m.name for m in tar.getmembers()][:5]}")
        handle = tar.extractfile(found)
        if handle is None:
            raise ValueError(f"{member} could not be read from the RetroRules archive")
        return handle.read().decode("utf-8", errors="replace").splitlines()


# ------------------------------------------------------------------ applying templates


def skeleton(inchi_key: str) -> str:
    """The first block of an InChIKey: the molecule without its stereochemistry or charge."""
    return inchi_key.split("-")[0]


def key_index(smiles_by_molecule: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """Look-up tables from structure to molecule id: exact InChIKey, and skeleton."""
    from rdkit import Chem, RDLogger

    RDLogger.DisableLog("rdApp.*")
    exact: dict[str, str] = {}
    rough: dict[str, str] = {}
    for molecule, smiles in smiles_by_molecule.items():
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            continue
        try:
            key = Chem.MolToInchiKey(mol)
        except Exception:  # noqa: BLE001 - InChI refuses some structures; that is not an error here
            continue
        if not key:
            continue
        exact.setdefault(key, molecule)
        rough.setdefault(skeleton(key), molecule)
    return exact, rough


def wants_explicit_hydrogens(smarts: str) -> bool:
    """Does this template name hydrogen atoms in their own right?

    The rr02 RP2 set we use is the *explicit hydrogen* one: many of its templates match a
    hydrogen as an atom of the pattern. RDKit's SMILES parser leaves hydrogens implicit, so such
    a template matches nothing at all unless the substrate is passed through AddHs first — which
    is what RetroPath2 itself does. Templates without a hydrogen atom are run on the plain
    molecule, because adding hydrogens there only multiplies equivalent matches.
    """
    reactants = smarts.split(">>")[0]
    return "#1" in reactants or "[H" in reactants


def _as_keys(products, chem) -> list[str] | None:
    """InChIKeys for one set of molecules a template produced, or None if any is unusable.

    A fragment with no heavy atom — a lone hydrogen, which the explicit-hydrogen templates hand
    back as a product in its own right — is left out: the model balances protons separately and
    has no metabolite for a hydrogen radical.
    """
    keys = []
    for mol in products:
        if mol.GetNumHeavyAtoms() == 0:
            continue
        try:
            chem.SanitizeMol(mol)
            key = chem.MolToInchiKey(mol)
        except Exception:  # noqa: BLE001 - templates do produce nonsense now and then
            return None
        if not key:
            return None
        keys.append(key)
    return keys


def apply_rules(
    rules: list[Rule],
    gaps: list[tuple[str, str, str]],
    smiles_by_molecule: dict[str, str],
    present: dict[str, set[str]],
    time_budget: float | None = None,
    report_every: int = 2000,
    index: tuple[dict[str, str], dict[str, str]] | None = None,
) -> tuple[list[Candidate], Counter[str]]:
    """Run every template over every stranded metabolite and keep what lands on known molecules.

    gaps are (molecule, compartment, need), where need is 'producer' (the metabolite can only be
    made, so what is missing consumes it) or 'consumer'. `present` says which molecules each
    compartment already has, because a candidate whose other end is not there is not a candidate.
    """
    from rdkit import Chem, RDLogger
    from rdkit.Chem import AllChem

    RDLogger.DisableLog("rdApp.*")
    exact_keys, rough_keys = index if index is not None else key_index(smiles_by_molecule)
    started = time.monotonic()
    tally: Counter[str] = Counter()
    out: list[Candidate] = []

    targets = []
    for molecule, compartment, need in gaps:
        smiles = smiles_by_molecule.get(molecule)
        mol = Chem.MolFromSmiles(smiles) if smiles else None
        if mol is None:
            tally["no_structure"] += 1
            continue
        try:
            with_hydrogens = Chem.AddHs(mol)
        except Exception:  # noqa: BLE001 - a structure RDKit cannot hydrogenate is simply skipped
            with_hydrogens = mol
        targets.append((molecule, compartment, need, mol, with_hydrogens))

    for i, rule in enumerate(rules, start=1):
        if time_budget and time.monotonic() - started > time_budget:
            tally["rules_skipped_out_of_time"] += len(rules) - i + 1
            log.warning("out of time after %d of %d templates", i - 1, len(rules))
            break
        try:
            reaction = AllChem.ReactionFromSmarts(rule.smarts)
        except Exception:  # noqa: BLE001
            tally["unreadable_rule"] += 1
            continue
        if reaction is None or reaction.GetNumReactantTemplates() != 1:
            tally["rule_needs_several_reactants"] += 1
            continue
        hits = 0
        explicit_hydrogens = wants_explicit_hydrogens(rule.smarts)
        if explicit_hydrogens:
            tally["rule_wants_explicit_hydrogens"] += 1
        for molecule, compartment, need, mol, with_hydrogens in targets:
            # A forward template consumes the metabolite; a retro one makes it.
            if need == "producer" and rule.usage == "retro":
                continue
            if need == "consumer" and rule.usage == "forward":
                continue
            substrate = with_hydrogens if explicit_hydrogens else mol
            try:
                outcomes = reaction.RunReactants((substrate,))
            except Exception:  # noqa: BLE001
                continue
            if outcomes:
                tally["template_fired"] += 1
            seen: set[tuple[str, ...]] = set()
            for products in outcomes:
                if not products:
                    continue
                keys = _as_keys(products, Chem)
                if keys is None:
                    tally["product_unreadable"] += 1
                    continue
                # Counted after the hydrogen fragments are dropped, not before.
                if not keys or len(keys) > MAX_PARTNERS:
                    continue
                partners = []
                is_exact = True
                for key in keys:
                    found = exact_keys.get(key)
                    if found is None:
                        found = rough_keys.get(skeleton(key))
                        is_exact = False
                    if found is None:
                        tally["product_not_in_the_model"] += 1
                        partners = []
                        break
                    if found not in present.get(compartment, set()):
                        tally["partner_not_in_this_compartment"] += 1
                        partners = []
                        break
                    partners.append(found)
                if not partners or molecule in partners:
                    continue
                fingerprint = tuple(sorted(partners))
                if fingerprint in seen:
                    continue
                seen.add(fingerprint)
                hits += 1
                out.append(
                    Candidate(
                        molecule_id=molecule,
                        compartment_id=compartment,
                        direction="consumes" if need == "producer" else "produces",
                        partners=sorted(partners),
                        rule_id=rule.id,
                        rule_ec=rule.ec,
                        rule_diameter=rule.diameter,
                        rule_score=rule.score,
                        source_reaction=rule.reaction_id,
                        exact=is_exact,
                    )
                )
                if hits >= MAX_HITS_PER_RULE:
                    break
            if hits >= MAX_HITS_PER_RULE:
                tally["generic_rule_capped"] += 1
                break
        if i % report_every == 0:
            log.info("templates: %d of %d, %d candidates so far", i, len(rules), len(out))
    tally["candidates"] = len(out)
    return out, tally


def best_per_gap(candidates: list[Candidate], per_gap: int = MAX_CANDIDATES_PER_GAP) -> list[Candidate]:
    """Keep the few best candidates for each stranded metabolite: specific templates first."""
    by_gap: dict[tuple[str, str], list[Candidate]] = {}
    for candidate in candidates:
        by_gap.setdefault((candidate.molecule_id, candidate.compartment_id), []).append(candidate)
    out: list[Candidate] = []
    for rows in by_gap.values():
        rows.sort(key=lambda c: (-c.rule_diameter, not c.exact, -c.rule_score, c.rule_id))
        kept: list[Candidate] = []
        seen: set[tuple[str, ...]] = set()
        for row in rows:
            fingerprint = tuple(row.partners)
            if fingerprint in seen:
                continue
            seen.add(fingerprint)
            kept.append(row)
            if len(kept) >= per_gap:
                break
        out.extend(kept)
    out.sort(key=lambda c: (c.molecule_id, c.compartment_id, -c.rule_diameter, c.rule_id))
    return out


# ------------------------------------------------------------------ files


FIELDS = [
    "molecule_id",
    "compartment_id",
    "direction",
    "partners",
    "rule_id",
    "rule_ec",
    "rule_diameter",
    "rule_score",
    "source_reaction",
    "exact",
]


def write_candidates(candidates: list[Candidate], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / CANDIDATES_FILE).open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(FIELDS)
        for c in candidates:
            writer.writerow(
                [
                    c.molecule_id,
                    c.compartment_id,
                    c.direction,
                    ";".join(c.partners),
                    c.rule_id,
                    c.rule_ec,
                    c.rule_diameter,
                    f"{c.rule_score:.4f}",
                    c.source_reaction,
                    "1" if c.exact else "0",
                ]
            )


def read_candidates(directory: Path = DATA_DIR) -> list[Candidate]:
    path = directory / CANDIDATES_FILE
    if not path.is_file():
        return []
    out = []
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh, delimiter="\t"):
            out.append(
                Candidate(
                    molecule_id=row["molecule_id"],
                    compartment_id=row["compartment_id"],
                    direction=row["direction"],
                    partners=[p for p in row["partners"].split(";") if p],
                    rule_id=row["rule_id"],
                    rule_ec=row["rule_ec"],
                    rule_diameter=int(row["rule_diameter"]),
                    rule_score=float(row["rule_score"]),
                    source_reaction=row["source_reaction"],
                    exact=row["exact"] == "1",
                )
            )
    return out


@dataclass
class Score:
    metric: str
    value: float
    sample: int
    detail: str


def write_benchmark(scores: list[Score], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / BENCHMARK_FILE).open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(["metric", "value", "sample", "detail"])
        for s in scores:
            writer.writerow([s.metric, f"{s.value:.4f}", s.sample, s.detail])


def read_benchmark(directory: Path = DATA_DIR) -> list[Score]:
    path = directory / BENCHMARK_FILE
    if not path.is_file():
        return []
    with path.open(newline="", encoding="utf-8") as fh:
        return [
            Score(row["metric"], float(row["value"]), int(row["sample"]), row["detail"])
            for row in csv.DictReader(fh, delimiter="\t")
        ]


def read_meta(directory: Path = DATA_DIR) -> dict:
    path = directory / META_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


# ------------------------------------------------------------------ measuring


def evaluate(
    rules: list[Rule],
    reactions: list[tuple[str, list[str], list[str]]],
    smiles_by_molecule: dict[str, str],
    sample: int = 60,
    time_budget: float | None = None,
) -> list[Score]:
    """Hide a reaction the model has, and ask the templates to propose it back.

    Each case is a simple one-substrate, one-product reaction. The substrate is treated as a
    metabolite that needs a consumer, every molecule in the model is allowed as a partner, and the
    templates are scored on whether the real product comes back — in the top few suggestions, and
    as the first one.

    This is kinder to the method than production is, because here the partner may be any molecule
    in the model rather than one that happens to be in the same compartment. It is still the only
    question worth asking: does a template set built from other organisms' reactions reconstruct
    human chemistry it was not shown?
    """
    cases = [
        (rid, subs[0], prods[0])
        for rid, subs, prods in reactions
        if len(subs) == 1 and len(prods) == 1 and subs[0] in smiles_by_molecule and prods[0] in smiles_by_molecule
    ]
    if not cases:
        return []
    step = max(1, len(cases) // sample)
    cases = cases[::step][:sample]
    everything = {"all": set(smiles_by_molecule)}
    index = key_index(smiles_by_molecule)  # built once: it is the expensive part
    forward = [r for r in rules if r.usage in ("forward", "both")]
    answered = hits = top_hits = proposals = correct = 0
    for rid, substrate, product in cases:
        found, _ = apply_rules(
            forward,
            [(substrate, "all", "producer")],
            smiles_by_molecule,
            everything,
            time_budget=time_budget,
            index=index,
        )
        ranked = best_per_gap(found, per_gap=3)
        if not ranked:
            continue
        answered += 1
        proposals += len(ranked)
        matching = [c for c in ranked if product in c.partners]
        correct += len(matching)
        if matching:
            hits += 1
        if product in ranked[0].partners:
            top_hits += 1
    return [
        Score(
            "coverage",
            answered / len(cases),
            len(cases),
            f"{answered} of {len(cases)} held-out one-to-one reactions had a template that fired on the "
            "substrate and landed on a molecule the model has.",
        ),
        Score(
            "hit_rate",
            (hits / answered) if answered else 0.0,
            answered,
            f"{hits} of those {answered} proposed the reaction's real product among the top three.",
        ),
        Score(
            "top_hit_rate",
            (top_hits / answered) if answered else 0.0,
            answered,
            f"{top_hits} had it as the first suggestion.",
        ),
        Score(
            "precision",
            (correct / proposals) if proposals else 0.0,
            proposals,
            f"{correct} of {proposals} suggestions are the product the hidden reaction actually makes. The rest "
            "are chemistry the template set thinks possible, which is what this method is for and also why its "
            "suggestions need reading rather than trusting.",
        ),
    ]


# ------------------------------------------------------------------ the refresh run


def refresh(
    conn,
    out: Path,
    cache: Path,
    diameters: tuple[int, ...] = DEFAULT_DIAMETERS,
    rule_limit: int | None = None,
    time_budget: float | None = None,
    benchmark_cases: int = 60,
) -> dict:
    """Download the templates, enumerate candidates for every stranded metabolite, measure, write."""
    lines = download_rules(cache)
    rules = parse_rules(lines, diameters=diameters, limit=rule_limit)
    log.info("RetroRules: %d templates at diameters %s", len(rules), ",".join(str(d) for d in diameters))
    if not rules:
        raise ValueError("No RetroRules templates were read; the file format may have changed.")

    # Everything the database is asked for is read up front: the enumeration below runs for hours,
    # and Neon drops a connection left idle that long (the same trap as the thermodynamics run).
    smiles = molecule_smiles(conn)
    gaps = stranded(conn)
    present = molecules_present(conn)
    held_out = simple_reactions(conn)

    # Most specific first, so a run that reaches its time limit has spent it on the templates worth
    # trusting rather than on whichever ones the file happens to list early.
    rules.sort(key=lambda r: (-r.diameter, -r.score, r.id))
    candidates, tally = apply_rules(rules, gaps, smiles, present, time_budget=time_budget)
    log.info("rule candidates: %s", ", ".join(f"{k}={v}" for k, v in sorted(tally.items())))
    kept = best_per_gap(candidates)
    write_candidates(kept, out)

    # The measurement gets a slice of the budget of its own, so the two together stay inside the
    # workflow's timeout.
    measure_budget = time_budget / 4 if time_budget else None
    scores = evaluate(rules, held_out, smiles, sample=benchmark_cases, time_budget=measure_budget)
    write_benchmark(scores, out)

    meta = {
        "computed_at": datetime.datetime.now(datetime.UTC).isoformat(timespec="seconds"),
        "source": RETRORULES_URL,
        "licence": "CC BY 4.0",
        "diameters": list(diameters),
        "templates": len(rules),
        "templates_tried": len(rules) - tally.get("rules_skipped_out_of_time", 0),
        "stranded_metabolites": len(gaps),
        "candidates_found": len(candidates),
        "candidates_kept": len(kept),
        "gaps_answered": len({(c.molecule_id, c.compartment_id) for c in kept}),
        "tally": dict(tally),
        "python": sys.version.split()[0],
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / META_FILE).write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    log.info("rule candidates: %s", json.dumps(meta))
    return meta


# ------------------------------------------------------------------ database


def molecule_smiles(conn) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute("SELECT id, smiles FROM molecule WHERE smiles IS NOT NULL AND smiles <> ''")
        out = dict(cur.fetchall())
    conn.commit()
    return out


def stranded(conn) -> list[tuple[str, str, str]]:
    """Dead-end metabolite gaps, with what each one is missing."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT g.molecule_id, g.compartment_id,
                      CASE WHEN bool_or(f.can_produce) THEN 'consumer' ELSE 'producer' END
               FROM gap g
               JOIN participant_flow f
                 ON f.molecule_id = g.molecule_id AND f.compartment_id = g.compartment_id
               WHERE g.gap_type = 'dead_end_metabolite'
               GROUP BY g.molecule_id, g.compartment_id
               ORDER BY g.molecule_id, g.compartment_id"""
        )
        out = [(mol, comp, need) for mol, comp, need in cur.fetchall()]
    conn.commit()
    return out


def molecules_present(conn) -> dict[str, set[str]]:
    with conn.cursor() as cur:
        cur.execute("SELECT DISTINCT compartment_id, molecule_id FROM reaction_participant")
        out: dict[str, set[str]] = {}
        for compartment, molecule in cur.fetchall():
            out.setdefault(compartment, set()).add(molecule)
    conn.commit()
    return out


def simple_reactions(conn) -> list[tuple[str, list[str], list[str]]]:
    """Metabolic reactions with one substrate and one product, for the held-out test."""
    with conn.cursor() as cur:
        cur.execute(
            """SELECT p.reaction_id, p.molecule_id, p.stoichiometry < 0
               FROM reaction_participant p
               JOIN reaction_kind k ON k.reaction_id = p.reaction_id AND k.kind = 'metabolic'
               ORDER BY p.reaction_id"""
        )
        sides: dict[str, tuple[list[str], list[str]]] = {}
        for rid, molecule, is_substrate in cur.fetchall():
            subs, prods = sides.setdefault(rid, ([], []))
            (subs if is_substrate else prods).append(molecule)
    conn.commit()
    return [(rid, subs, prods) for rid, (subs, prods) in sides.items() if len(subs) == 1 and len(prods) == 1]
