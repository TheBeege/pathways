/**
 * Thermodynamics (migration 024): what eQuilibrator estimates a reaction costs.
 *
 * These are estimates, not measurements, and not claims: they close no gap and carry no trust.
 * They come from files under data/thermodynamics/, loaded by `pathways-import thermo load`, so
 * until the "Thermodynamics refresh" workflow has run the tables are empty and every read here
 * returns nothing instead of failing.
 */
import { query, tableExists } from "./db";

export interface ReactionEnergy {
  reaction_id: string;
  /** ΔrG'° in the direction the model writes the reaction, kJ/mol. */
  dg_prime: number;
  /** One standard error, kJ/mol. */
  uncertainty: number;
  /** ΔG'm: the same with every aqueous reactant at 1 mM, which is the number to read. */
  dg_physiological: number;
  mapped: number;
  total: number;
  source_version: string | null;
}

/** Where eQuilibrator's numbers were asked for, so the page can say so. */
export const CONDITIONS = "pH 7.4, ionic strength 0.15 M, pMg 3, 37 °C";

/** Above this (kJ/mol at 1 mM) a reaction as written is uphill enough to be worth questioning. */
export const UPHILL = 30;

export async function energyForReaction(reactionId: string): Promise<ReactionEnergy | null> {
  if (!(await tableExists("reaction_energy"))) return null;
  const rows = await query<ReactionEnergy>(
    `SELECT reaction_id, dg_prime::float8 AS dg_prime, uncertainty::float8 AS uncertainty,
            dg_physiological::float8 AS dg_physiological, mapped, total, source_version
     FROM reaction_energy WHERE reaction_id = $1`,
    [reactionId],
  );
  return rows[0] ?? null;
}

/** "−18 ± 4 kJ/mol", with a real minus sign and a sign in front either way. */
export function asEnergy(value: number, uncertainty?: number): string {
  const number = `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(0)}`;
  return uncertainty === undefined
    ? `${number} kJ/mol`
    : `${number} ± ${uncertainty.toFixed(0)} kJ/mol`;
}

/** What the energy says about the direction the model writes the reaction in. */
export function readsAs(energy: ReactionEnergy, reversible: boolean): string {
  if (energy.uncertainty > 40) {
    return "The estimate is too uncertain to say anything about the direction.";
  }
  if (energy.dg_physiological > UPHILL) {
    return reversible
      ? "As written this is uphill, so in a cell it would mostly run the other way."
      : "The model writes this reaction one way only, but the estimate says that direction is uphill. Either the model's direction is wrong, something couples this reaction to an energy source, or the estimate is off — all three are worth checking.";
  }
  if (energy.dg_physiological < 0) {
    return "The direction the model writes it in is the downhill one.";
  }
  return "It sits near equilibrium: which way it runs depends on concentrations.";
}
