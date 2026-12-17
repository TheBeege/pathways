"""Thermodynamics: how much energy each reaction costs, and which guesses that rules out.

eQuilibrator estimates the Gibbs energy of a biochemical reaction from its component groups
(component contribution), trained on the measured equilibrium constants in NIST's TECRDB. Two
things in Pathways use it:

- **Reactions the model already has** get a ΔrG'° with its uncertainty, shown on the reaction page.
  A reaction the model writes in one direction but whose energy says it runs the other way is
  worth a curator's attention, and the agreement between the two is this method's honest test:
  Human-GEM's own irreversible reactions are the answers we hold out.
- **Reactions the model does not have** — the steps `missing_step` and `flux_consistency` propose —
  get screened. A step that would have to climb tens of kilojoules per mole is chemistry that fits
  a hole on paper and cannot happen in a cell at sensible concentrations, so it is marked, scored
  down, and the number goes in the sentence a curator reads.

Why two files rather than one. For reactions the model has, eQuilibrator computes the reaction
energy directly, which keeps the covariance between the groups and is the number to trust. For
reactions nobody has recorded there is nothing to pass it, so those are added up from per-compound
formation energies (ΔfG'°), which is coarser — eQuilibrator says so itself — and good enough to
tell "uphill" from "downhill" but not to quote. Both files say which they are.

The cache behind all of this is 1.5 GB and lives on Zenodo, which a data sync has no business
downloading every time. So this module does not run inside the sync: the `Thermodynamics refresh`
workflow computes the two files, commits them under `data/thermodynamics/`, and everything else
reads them. If the files are missing, every function here returns nothing and the site simply
shows no energies.

Settings are human physiology rather than the textbook standard state: pH 7.4, ionic strength
0.15 M, pMg 3, 310.15 K (37 °C).
"""

from __future__ import annotations

import csv
import datetime
import json
import logging
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger(__name__)

P_H = 7.4
IONIC_STRENGTH_M = 0.15
P_MG = 3.0
TEMPERATURE_K = 310.15

# Above this (kJ/mol, at 1 mM) a proposed step is uphill enough that a cell would need a
# concentration ratio it cannot hold, so the proposal is marked against. Reactions in the model
# are not judged by it: they have papers behind them, and we would be arguing with the evidence.
UPHILL = 30.0
# Below this the step is comfortably downhill in the direction proposed.
DOWNHILL = -5.0
# An estimate this uncertain says nothing either way (kJ/mol, one standard error).
MAX_UNCERTAINTY = 40.0

COMPOUNDS_FILE = "compounds.tsv"
REACTIONS_FILE = "reactions.tsv"
META_FILE = "meta.json"
DATA_DIR = Path(__file__).resolve().parents[3] / "data" / "thermodynamics"


@dataclass
class CompoundEnergy:
    """The transformed formation energy of one metabolite, in kJ/mol."""

    molecule_id: str
    dgf_prime: float
    uncertainty: float
    accession: str  # the identifier eQuilibrator was asked about


@dataclass
class ReactionEnergy:
    """The transformed reaction energy of one reaction of the model, in kJ/mol."""

    reaction_id: str
    dg_prime: float
    uncertainty: float
    dg_physiological: float  # ΔG'm: every aqueous reactant at 1 mM, which is the useful one
    mapped: int  # metabolites eQuilibrator knew
    total: int


@dataclass
class Score:
    metric: str
    value: float
    sample: int
    detail: str


# ------------------------------------------------------------------ identifiers


def accessions(metanetx_id: str | None, chebi_id: str | None) -> list[str]:
    """What to ask eQuilibrator about this metabolite, best identifier first.

    KEGG ids are deliberately left out even where the model carries one: KEGG needs a licence, so
    nothing here is allowed to depend on it. MetaNetX and ChEBI cover most of the model and are
    both open.
    """
    out = []
    if metanetx_id:
        out.append(f"metanetx.chemical:{metanetx_id}")
    if chebi_id:
        chebi = chebi_id if chebi_id.upper().startswith("CHEBI:") else f"CHEBI:{chebi_id}"
        out.append(f"chebi:{chebi}")
    return out


# ------------------------------------------------------------------ files


def read_compounds(directory: Path = DATA_DIR) -> dict[str, CompoundEnergy]:
    path = directory / COMPOUNDS_FILE
    if not path.is_file():
        return {}
    out = {}
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh, delimiter="\t"):
            out[row["molecule_id"]] = CompoundEnergy(
                row["molecule_id"],
                float(row["dgf_prime"]),
                float(row["uncertainty"]),
                row["accession"],
            )
    return out


def read_reactions(directory: Path = DATA_DIR) -> dict[str, ReactionEnergy]:
    path = directory / REACTIONS_FILE
    if not path.is_file():
        return {}
    out = {}
    with path.open(newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh, delimiter="\t"):
            out[row["reaction_id"]] = ReactionEnergy(
                row["reaction_id"],
                float(row["dg_prime"]),
                float(row["uncertainty"]),
                float(row["dg_physiological"]),
                int(row["mapped"]),
                int(row["total"]),
            )
    return out


def read_meta(directory: Path = DATA_DIR) -> dict:
    path = directory / META_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def write_compounds(rows: list[CompoundEnergy], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / COMPOUNDS_FILE).open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(["molecule_id", "dgf_prime", "uncertainty", "accession"])
        for row in sorted(rows, key=lambda r: r.molecule_id):
            writer.writerow([row.molecule_id, f"{row.dgf_prime:.3f}", f"{row.uncertainty:.3f}", row.accession])


def write_reactions(rows: list[ReactionEnergy], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / REACTIONS_FILE).open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(["reaction_id", "dg_prime", "uncertainty", "dg_physiological", "mapped", "total"])
        for row in sorted(rows, key=lambda r: r.reaction_id):
            writer.writerow(
                [
                    row.reaction_id,
                    f"{row.dg_prime:.2f}",
                    f"{row.uncertainty:.2f}",
                    f"{row.dg_physiological:.2f}",
                    row.mapped,
                    row.total,
                ]
            )


# ------------------------------------------------------------------ judging a proposed step


def step_energy(
    substrates: list[str],
    products: list[str],
    compounds: dict[str, CompoundEnergy],
) -> tuple[float, float] | None:
    """ΔrG'° of a reaction nobody has recorded, added up from formation energies.

    None when any metabolite is missing from the cache: a half-counted reaction energy is worse
    than none at all. The uncertainty is the quadrature sum, which assumes the per-compound errors
    are independent — they are not, so treat it as the optimistic end.
    """
    needed = substrates + products
    if not needed or any(mol not in compounds for mol in needed):
        return None
    energy = sum(compounds[m].dgf_prime for m in products) - sum(compounds[m].dgf_prime for m in substrates)
    uncertainty = sum(compounds[m].uncertainty ** 2 for m in needed) ** 0.5
    return energy, uncertainty


def verdict(energy: float, uncertainty: float) -> str:
    """One word for what the energy says about a proposed step, or that it says nothing."""
    if uncertainty > MAX_UNCERTAINTY:
        return "unknown"
    if energy > UPHILL:
        return "uphill"
    if energy < DOWNHILL:
        return "downhill"
    return "near equilibrium"


def sentence(energy: float, uncertainty: float) -> str:
    """How the energy is explained to a curator, in the suggestion itself."""
    call = verdict(energy, uncertainty)
    number = f"{energy:+.0f} ± {uncertainty:.0f} kJ/mol"
    if call == "unknown":
        return (
            f"Thermodynamics says nothing here: eQuilibrator's estimate for this step ({number}) is too "
            "uncertain to argue either way."
        )
    if call == "uphill":
        return (
            f"Against it: as written the step is uphill ({number} at 1 mM, eQuilibrator), which a cell can only "
            "drive with a concentration ratio it is unlikely to hold, so either the direction is wrong or "
            "something couples it to an energy source."
        )
    if call == "downhill":
        return f"The step is downhill as written ({number} at 1 mM, eQuilibrator), so nothing stands in its way."
    return (
        f"The step sits near equilibrium ({number} at 1 mM, eQuilibrator): it can run either way, depending on "
        "concentrations."
    )


# ------------------------------------------------------------------ computing (Actions only)


def _molecules(conn) -> dict[str, tuple[str | None, str | None]]:
    with conn.cursor() as cur:
        cur.execute("SELECT id, metanetx_id, chebi_id FROM molecule ORDER BY id")
        out = {mol: (mnx, chebi) for mol, mnx, chebi in cur.fetchall()}
    conn.commit()
    return out


def _single_compartment_reactions(conn) -> dict[str, dict[str, float]]:
    """Metabolic reactions that happen in one compartment, as molecule → coefficient.

    Transport and exchange reactions are left out: their energy is dominated by membrane
    potentials and concentration gradients, which this says nothing about, and eQuilibrator has a
    separate multi-compartment calculation for them that needs parameters we don't have.
    """
    with conn.cursor() as cur:
        cur.execute(
            """SELECT p.reaction_id, p.molecule_id, p.compartment_id, p.stoichiometry
               FROM reaction_participant p
               JOIN reaction_kind k ON k.reaction_id = p.reaction_id AND k.kind = 'metabolic'"""
        )
        rows: dict[str, dict[str, float]] = {}
        places: dict[str, set[str]] = {}
        for rid, molecule, compartment, coefficient in cur.fetchall():
            rows.setdefault(rid, {})[molecule] = rows.get(rid, {}).get(molecule, 0.0) + float(coefficient)
            places.setdefault(rid, set()).add(compartment)
    conn.commit()
    return {rid: s for rid, s in rows.items() if len(places[rid]) == 1 and s}


def compute(conn, out: Path, release: str | None = None, report_every: int = 500) -> dict:
    """Ask eQuilibrator for every energy we can get, and write the two files.

    Runs nowhere but the `Thermodynamics refresh` workflow: the first call downloads a 1.5 GB
    compound cache from Zenodo. Everything is wrapped loosely — a compound eQuilibrator cannot
    handle is counted and skipped, never fatal — because a partial table is useful and a crashed
    run is not.
    """
    # Everything the database holds is read first. Building the cache downloads over a gigabyte
    # and takes ten minutes or more, and Neon closes a connection left idle that long (the same
    # trap the enrichment steps hit), so by the time eQuilibrator is ready the connection is gone.
    # Nothing after this point needs the database: the results go to files.
    molecules = _molecules(conn)
    reactions = _single_compartment_reactions(conn)
    log.info("thermodynamics: %d metabolites, %d single-compartment reactions to price", len(molecules), len(reactions))

    from equilibrator_api import Q_, ComponentContribution, Reaction

    cc = ComponentContribution()
    cc.p_h = Q_(P_H)
    cc.ionic_strength = Q_(f"{IONIC_STRENGTH_M}M")
    cc.p_mg = Q_(P_MG)
    cc.temperature = Q_(f"{TEMPERATURE_K}K")

    def measure(reaction) -> tuple[float, float] | None:
        try:
            value = cc.standard_dg_prime(reaction)
            return float(value.value.m_as("kJ/mol")), float(value.error.m_as("kJ/mol"))
        except Exception as error:  # noqa: BLE001 - one unusable compound must not stop the run
            log.debug("energy failed: %s", error)
            return None

    compounds: dict[str, object] = {}
    compound_rows: list[CompoundEnergy] = []
    unresolved = 0
    for i, (molecule, (metanetx_id, chebi_id)) in enumerate(molecules.items(), start=1):
        found = None
        used = ""
        for accession in accessions(metanetx_id, chebi_id):
            try:
                found = cc.get_compound(accession)
            except Exception as error:  # noqa: BLE001
                log.debug("lookup failed for %s: %s", accession, error)
                found = None
            if found is not None:
                used = accession
                break
        if found is None:
            unresolved += 1
            continue
        compounds[molecule] = found
        formation = measure(Reaction({found: 1}))
        if formation is not None:
            compound_rows.append(CompoundEnergy(molecule, formation[0], formation[1], used))
        if i % report_every == 0:
            log.info("compounds: %d of %d, %d with an energy", i, len(molecules), len(compound_rows))

    reaction_rows: list[ReactionEnergy] = []
    for i, (rid, stoichiometry) in enumerate(reactions.items(), start=1):
        known = {compounds[m]: c for m, c in stoichiometry.items() if m in compounds}
        if len(known) != len(stoichiometry):
            continue  # a reaction energy from some of the metabolites is not a reaction energy
        reaction = Reaction(known, rid=rid)
        standard = measure(reaction)
        if standard is None:
            continue
        try:
            physiological = float(cc.physiological_dg_prime(reaction).value.m_as("kJ/mol"))
        except Exception:  # noqa: BLE001
            physiological = standard[0]
        reaction_rows.append(
            ReactionEnergy(rid, standard[0], standard[1], physiological, len(known), len(stoichiometry))
        )
        if i % report_every == 0:
            log.info("reactions: %d of %d, %d with an energy", i, len(reactions), len(reaction_rows))

    write_compounds(compound_rows, out)
    write_reactions(reaction_rows, out)
    meta = {
        "computed_at": datetime.datetime.now(datetime.UTC).isoformat(timespec="seconds"),
        "settings": {"p_h": P_H, "ionic_strength_M": IONIC_STRENGTH_M, "p_mg": P_MG, "temperature_K": TEMPERATURE_K},
        "human_gem_release": release,
        "molecules": len(molecules),
        "molecules_unresolved": unresolved,
        "compound_energies": len(compound_rows),
        "reactions_considered": len(reactions),
        "reaction_energies": len(reaction_rows),
        "source": "eQuilibrator component contribution (MIT), compound cache from Zenodo",
    }
    out.mkdir(parents=True, exist_ok=True)
    (out / META_FILE).write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    log.info("thermodynamics: %s", json.dumps(meta))
    return meta


# ------------------------------------------------------------------ database


def load(conn, compounds: dict[str, CompoundEnergy], reactions: dict[str, ReactionEnergy], version: str) -> int:
    """Replace the stored energies. Rows for entities the model has dropped are left behind."""
    with conn.transaction(), conn.cursor() as cur:
        cur.execute("DELETE FROM molecule_energy")
        cur.execute("DELETE FROM reaction_energy")
        cur.execute("SELECT id FROM molecule")
        known_molecules = {mol for (mol,) in cur.fetchall()}
        cur.execute("SELECT id FROM reaction")
        known_reactions = {rid for (rid,) in cur.fetchall()}
        with cur.copy(
            "COPY molecule_energy (molecule_id, dgf_prime, uncertainty, accession, source_version) FROM STDIN"
        ) as copy:
            for row in compounds.values():
                if row.molecule_id in known_molecules:
                    copy.write_row((row.molecule_id, row.dgf_prime, row.uncertainty, row.accession, version))
        with cur.copy(
            """COPY reaction_energy (reaction_id, dg_prime, uncertainty, dg_physiological, mapped, total,
                                     source_version) FROM STDIN"""
        ) as copy:
            for row in reactions.values():
                if row.reaction_id in known_reactions:
                    copy.write_row(
                        (
                            row.reaction_id,
                            row.dg_prime,
                            row.uncertainty,
                            row.dg_physiological,
                            row.mapped,
                            row.total,
                            version,
                        )
                    )
        cur.execute("SELECT count(*) FROM molecule_energy")
        stored_molecules = cur.fetchone()[0]
        cur.execute("SELECT count(*) FROM reaction_energy")
        stored_reactions = cur.fetchone()[0]
    conn.commit()
    log.info("thermodynamics: %d metabolites and %d reactions have an energy", stored_molecules, stored_reactions)
    return stored_reactions


def reversibility(conn) -> dict[str, bool]:
    with conn.cursor() as cur:
        cur.execute("SELECT id, reversible FROM reaction")
        out = {rid: bool(rev) for rid, rev in cur.fetchall()}
    conn.commit()
    return out


# ------------------------------------------------------------------ measuring


def direction_scores(
    reactions: dict[str, ReactionEnergy],
    reversible: dict[str, bool],
    min_cases: int = 10,
) -> list[Score]:
    """Does the energy agree with the direction the model writes the reaction in?

    The held-out answers are Human-GEM's own curated directions. A reaction the model marks
    irreversible is a claim that it runs one way; eQuilibrator, which has never seen that
    annotation, should put its physiological energy below zero. How often it does is the only
    honest measure of whether these estimates mean anything for this model — and the mismatches
    are worth a look either way, since one of the two is wrong.

    Reversible reactions are reported separately rather than counted as wrong: a reaction near
    equilibrium is exactly what "reversible" means, so the number to watch there is how many sit
    in the middle.
    """
    judged = [
        (rid, energy)
        for rid, energy in reactions.items()
        if energy.uncertainty <= MAX_UNCERTAINTY and rid in reversible
    ]
    one_way = [(rid, e) for rid, e in judged if not reversible[rid]]
    both_ways = [(rid, e) for rid, e in judged if reversible[rid]]
    if len(one_way) < min_cases:
        return []
    agree = [rid for rid, e in one_way if e.dg_physiological < 0]
    strongly_against = [rid for rid, e in one_way if e.dg_physiological > UPHILL]
    middle = [rid for rid, e in both_ways if abs(e.dg_physiological) <= UPHILL]
    return [
        Score(
            "direction_agreement",
            len(agree) / len(one_way),
            len(one_way),
            f"{len(agree)} of the {len(one_way)} reactions Human-GEM marks irreversible have a negative "
            "physiological energy in the direction the model writes them, which is the direction eQuilibrator "
            "would also pick. eQuilibrator never sees the annotation.",
        ),
        Score(
            "direction_conflict",
            len(strongly_against) / len(one_way),
            len(one_way),
            f"{len(strongly_against)} of them are estimated at more than {UPHILL:.0f} kJ/mol uphill as written. "
            "Either the direction in the model is wrong, the reaction is coupled to something that pays for it, "
            "or the estimate is off — all three are worth a curator's eye.",
        ),
        Score(
            "reversible_near_equilibrium",
            (len(middle) / len(both_ways)) if both_ways else 0.0,
            len(both_ways),
            f"{len(middle)} of the {len(both_ways)} reactions the model marks reversible are within "
            f"{UPHILL:.0f} kJ/mol of equilibrium, which is what reversible should mean.",
        ),
    ]
