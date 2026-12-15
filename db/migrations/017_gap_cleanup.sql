-- Gap cleanup: keep model artifacts out of the gap list, and catch dead ends the first rule missed.
--
-- Audit of the Human-GEM 2.1.1 gap list (2026-12-15) found these systematic false positives:
--
--   * Transport steps filed under metabolic subsystems. Human-GEM puts most drug transport
--     (e.g. "rosuvastatin[c] <=> rosuvastatin[r]") under "Drug metabolism", so they were listed as
--     "no known enzyme" and "chemistry not mapped". Reactions that only move molecules between
--     compartments (optionally driven by ATP, H+ or Na+) now count as transport wherever they are
--     filed, the same as the "Transport reactions" subsystem, whose gaps were already left out.
--   * Lumped pseudo-reactions: "Protein assembly" (tRNAs to a whole protein), "Protein degradation"
--     (a whole protein to amino acids) and "Dietary fiber binding" (bile acids sticking to fibre
--     in the gut). No single enzyme does these. Their subsystems are now kind 'other'.
--   * Orphans whose exact chemistry has a known enzyme in another compartment. The enzyme is
--     known; at most its location is uncertain.
--   * Dead ends on placeholders: lipid "pools", generic macromolecules ([protein], DNA, tRNA, ACP,
--     receptors) and molecules with an undefined formula ("X"). The model doesn't follow these
--     further on purpose.
--
-- And one systematic false negative: a metabolite that only one reaction touches can't carry flux
-- even when that reaction is reversible. These are now dead ends too.
--
-- What's left out, and why, stays visible in gap_left_out (shown on /gaps/checks).

-- ------------------------------------------------------------------ pseudo-reaction subsystems

UPDATE pathway SET kind = 'other'
WHERE source_id = 'human-gem' AND name IN ('Protein assembly', 'Protein degradation', 'Dietary fiber binding');

-- ------------------------------------------------------------------ transport by chemistry

-- Molecules that only drive a transporter (energy and counter-ions), never its cargo.
CREATE TABLE transport_driver (
    molecule_id text PRIMARY KEY,
    note text NOT NULL
);
INSERT INTO transport_driver (molecule_id, note)
SELECT m.id, m.name FROM molecule m
WHERE m.id IN ('MAM01371', 'MAM01285', 'MAM01334', 'MAM02751', 'MAM02759', 'MAM02040', 'MAM02039',
               'MAM02519', 'MAM02200', 'MAM02034', 'MAM01948', 'MAM02046')
ON CONFLICT DO NOTHING;

-- A reaction that moves at least one non-ion molecule across a membrane and does no other
-- chemistry than spending ATP/GTP or moving ions.
CREATE VIEW transport_like_reaction AS
WITH moved AS (
    SELECT DISTINCT a.reaction_id, a.molecule_id
    FROM reaction_participant a
    JOIN reaction_participant b
      ON b.reaction_id = a.reaction_id AND b.molecule_id = a.molecule_id
     AND b.compartment_id <> a.compartment_id AND sign(b.stoichiometry) <> sign(a.stoichiometry)
)
SELECT DISTINCT m.reaction_id
FROM moved m
WHERE m.molecule_id NOT IN ('MAM02039', 'MAM02519', 'MAM02200')   -- H+, Na+, K+ alone: a pump, not cargo
  AND NOT EXISTS (
      SELECT 1 FROM reaction_participant rp
      WHERE rp.reaction_id = m.reaction_id
        AND NOT EXISTS (SELECT 1 FROM moved m2 WHERE m2.reaction_id = rp.reaction_id AND m2.molecule_id = rp.molecule_id)
        AND NOT EXISTS (SELECT 1 FROM transport_driver d WHERE d.molecule_id = rp.molecule_id));

CREATE OR REPLACE VIEW reaction_kind AS
SELECT k.reaction_id,
       CASE WHEN k.kind = 'metabolic' AND t.reaction_id IS NOT NULL THEN 'transport' ELSE k.kind END AS kind
FROM (
    SELECT r.id AS reaction_id,
           CASE
               WHEN bool_or(p.kind = 'metabolic') THEN 'metabolic'
               WHEN bool_or(p.kind = 'transport') THEN 'transport'
               WHEN bool_or(p.kind = 'exchange') THEN 'exchange'
               ELSE 'other'
           END AS kind
    FROM reaction r
    LEFT JOIN pathway_reaction pr ON pr.reaction_id = r.id
    LEFT JOIN pathway p ON p.id = pr.pathway_id
    GROUP BY r.id
) k
LEFT JOIN transport_like_reaction t ON t.reaction_id = k.reaction_id;

-- ------------------------------------------------------------------ same chemistry elsewhere

-- Each reaction's chemistry with compartments ignored, e.g. 'MAM01:-1,MAM02:1'.
CREATE VIEW reaction_signature AS
SELECT reaction_id, string_agg(molecule_id || ':' || st::text, ',' ORDER BY molecule_id) AS sig
FROM (SELECT reaction_id, molecule_id, sum(stoichiometry) AS st
      FROM reaction_participant GROUP BY reaction_id, molecule_id) x
WHERE st <> 0
GROUP BY reaction_id;

-- Reactions with no enzyme of their own whose chemistry has a known enzyme in another compartment.
CREATE VIEW enzyme_elsewhere AS
WITH s AS (
    SELECT rs.reaction_id, rs.sig,
           EXISTS (SELECT 1 FROM claim c
                   WHERE c.reaction_id = rs.reaction_id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted') AS has_enzyme
    FROM reaction_signature rs
), known AS (
    SELECT sig, min(reaction_id) AS other_reaction_id FROM s WHERE has_enzyme GROUP BY sig
)
SELECT s.reaction_id, k.other_reaction_id
FROM s JOIN known k ON k.sig = s.sig
WHERE NOT s.has_enzyme;

-- ------------------------------------------------------------------ placeholder molecules

-- Lipid pools, generic macromolecules and molecules with an undefined formula. Name-based, so a
-- curator can still dismiss or restore individual cases.
CREATE VIEW placeholder_molecule AS
SELECT m.id AS molecule_id,
       CASE
           WHEN m.name ~* '\mpool\M' THEN 'pool'
           WHEN m.formula ~ 'X(?![a-z])' THEN 'undefined_formula'
           ELSE 'macromolecule'
       END AS kind
FROM molecule m
WHERE m.name ~* '\mpool\M'
   OR m.formula ~ 'X(?![a-z])'
   OR m.name ~ '\[(protein|ACP|.*receptor.*)\]'
   OR m.name ~* '(^|[^a-z])(protein|DNA|RNA|mRNA|tRNA|rRNA|ACP|lipoprotein|ferredoxin|peptide)([^a-z]|$)'
   OR m.name ~* '^(mito)?apo-?\['
   OR m.name ~* 'tRNA\(';

-- ------------------------------------------------------------------ the gap view

DROP MATERIALIZED VIEW gap;
CREATE MATERIALIZED VIEW gap AS
SELECT g.* FROM (
    -- No known enzyme or gene, here or for the same chemistry elsewhere
    SELECT 'orphan_reaction'::text AS gap_type,
           r.id AS reaction_id,
           NULL::text AS molecule_id,
           NULL::text AS compartment_id
    FROM reaction r
    JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
    WHERE NOT r.spontaneous
      AND NOT EXISTS (
          SELECT 1 FROM claim c
          WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted')
      AND NOT EXISTS (SELECT 1 FROM enzyme_elsewhere e WHERE e.reaction_id = r.id)
    UNION ALL
    -- No literature behind the reaction
    SELECT 'unsupported_reaction', r.id, NULL, NULL
    FROM reaction r
    JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
    WHERE NOT EXISTS (
        SELECT 1 FROM claim c JOIN evidence e ON e.claim_id = c.id
        WHERE c.reaction_id = r.id AND c.status = 'accepted')
    UNION ALL
    -- Chemistry not pinned to Rhea or an EC number
    SELECT 'unmapped_reaction', r.id, NULL, NULL
    FROM reaction r
    JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic'
    WHERE r.rhea_id IS NULL AND cardinality(r.ec_codes) = 0
    UNION ALL
    -- Can't carry flux: never produced, never consumed, or touched by a single reaction only
    SELECT 'dead_end_metabolite', NULL, f.molecule_id, f.compartment_id
    FROM participant_flow f
    WHERE NOT EXISTS (SELECT 1 FROM placeholder_molecule pm WHERE pm.molecule_id = f.molecule_id)
    GROUP BY f.molecule_id, f.compartment_id
    HAVING count(DISTINCT f.reaction_id) < 2 OR NOT (bool_or(f.can_produce) AND bool_or(f.can_consume))
) g
WHERE NOT EXISTS (
    SELECT 1 FROM gap_dismissal d
    WHERE d.gap_type = g.gap_type
      AND d.reaction_id IS NOT DISTINCT FROM g.reaction_id
      AND d.molecule_id IS NOT DISTINCT FROM g.molecule_id
      AND d.compartment_id IS NOT DISTINCT FROM g.compartment_id);

CREATE INDEX gap_type_idx ON gap (gap_type);
CREATE INDEX gap_reaction_idx ON gap (reaction_id);
CREATE INDEX gap_molecule_idx ON gap (molecule_id, compartment_id);

-- ------------------------------------------------------------------ what's left out, and why

-- Gaps the rules above keep off the list, one row per gap, so the choice can be checked.
--   transport      moves molecules only, though filed under a metabolic subsystem
--   pseudo         lumped protein assembly/degradation or fibre binding
--   enzyme_elsewhere  same chemistry has a known enzyme in another compartment (detail: that reaction)
--   placeholder    dead end on a pool, macromolecule or undefined molecule (detail: which kind)
CREATE MATERIALIZED VIEW gap_left_out AS
WITH filed AS (
    SELECT pr.reaction_id,
           bool_or(p.kind = 'metabolic') AS metabolic,
           bool_or(p.kind = 'other' AND p.name IN ('Protein assembly', 'Protein degradation', 'Dietary fiber binding')) AS pseudo
    FROM pathway_reaction pr JOIN pathway p ON p.id = pr.pathway_id
    GROUP BY pr.reaction_id
), reaction_gaps AS (
    -- what the three reaction rules would say without the cleanup
    SELECT r.id AS reaction_id, x.gap_type
    FROM reaction r
    CROSS JOIN LATERAL (VALUES
        ('orphan_reaction', NOT r.spontaneous AND NOT EXISTS (
            SELECT 1 FROM claim c WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted')),
        ('unsupported_reaction', NOT EXISTS (
            SELECT 1 FROM claim c JOIN evidence e ON e.claim_id = c.id WHERE c.reaction_id = r.id AND c.status = 'accepted')),
        ('unmapped_reaction', r.rhea_id IS NULL AND cardinality(r.ec_codes) = 0)
    ) AS x(gap_type, applies)
    WHERE x.applies
)
SELECT 'transport'::text AS reason, rg.gap_type, rg.reaction_id, NULL::text AS molecule_id, NULL::text AS compartment_id, ''::text AS detail
FROM reaction_gaps rg
JOIN filed f ON f.reaction_id = rg.reaction_id AND f.metabolic
JOIN transport_like_reaction t ON t.reaction_id = rg.reaction_id
UNION ALL
SELECT 'pseudo', rg.gap_type, rg.reaction_id, NULL, NULL, ''
FROM reaction_gaps rg
JOIN filed f ON f.reaction_id = rg.reaction_id AND f.pseudo AND NOT f.metabolic
UNION ALL
SELECT 'enzyme_elsewhere', 'orphan_reaction', e.reaction_id, NULL, NULL, e.other_reaction_id
FROM enzyme_elsewhere e
JOIN reaction r ON r.id = e.reaction_id AND NOT r.spontaneous
JOIN reaction_kind rk ON rk.reaction_id = e.reaction_id AND rk.kind = 'metabolic'
UNION ALL
SELECT 'placeholder', 'dead_end_metabolite', NULL, f.molecule_id, f.compartment_id, min(pm.kind)
FROM participant_flow f
JOIN placeholder_molecule pm ON pm.molecule_id = f.molecule_id
GROUP BY f.molecule_id, f.compartment_id
HAVING count(DISTINCT f.reaction_id) < 2 OR NOT (bool_or(f.can_produce) AND bool_or(f.can_consume));

CREATE INDEX gap_left_out_reason_idx ON gap_left_out (reason, gap_type);
