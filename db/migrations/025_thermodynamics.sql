-- Thermodynamics: what eQuilibrator says a reaction costs, and what each metabolite is worth.
--
-- These are estimates from component contribution (eQuilibrator 3, MIT), not measurements, and
-- they are not claims: nothing here closes a gap, carries a trust level or counts as evidence.
-- They are stored so the site can show a reaction's energy, and so a proposed step can be judged
-- before a curator spends time on it.
--
-- The numbers come from files under data/thermodynamics/, written by the "Thermodynamics refresh"
-- workflow. The compound cache behind them is 1.5 GB, so it is not downloaded during a data sync;
-- both tables simply stay empty until that workflow has run.

CREATE TABLE molecule_energy (
    molecule_id text PRIMARY KEY REFERENCES molecule(id) ON DELETE CASCADE,
    dgf_prime numeric NOT NULL,          -- transformed formation energy, kJ/mol
    uncertainty numeric NOT NULL,        -- one standard error, kJ/mol
    accession text NOT NULL,             -- the identifier eQuilibrator was asked about
    source_version text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reaction_energy (
    reaction_id text PRIMARY KEY REFERENCES reaction(id) ON DELETE CASCADE,
    dg_prime numeric NOT NULL,           -- ΔrG'° in the direction the model writes it, kJ/mol
    uncertainty numeric NOT NULL,        -- one standard error, kJ/mol
    dg_physiological numeric NOT NULL,   -- ΔG'm: every aqueous reactant at 1 mM
    mapped integer NOT NULL,             -- metabolites eQuilibrator knew
    total integer NOT NULL,              -- metabolites the reaction has
    source_version text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX reaction_energy_uphill_idx ON reaction_energy (dg_physiological DESC);
