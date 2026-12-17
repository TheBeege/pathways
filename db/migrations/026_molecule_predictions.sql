-- Predictions about molecules seen in humans that aren't in the model.
--
-- Those molecules have no row in `molecule` (that is the point: nothing in the model makes or
-- uses them), so a prediction about one is keyed by its ChEBI id instead. No foreign key: the
-- `seen` step rebuilds human_molecule from scratch each sync, and a prediction whose molecule has
-- gone is simply dropped by the join. Predictions still carry no weight: nothing here closes a
-- gap or reaches the trust ladder.

ALTER TABLE human_molecule ADD COLUMN smiles text;
ALTER TABLE human_molecule ADD COLUMN rhea_ecs text[] NOT NULL DEFAULT '{}';

ALTER TABLE prediction ADD COLUMN chebi_id text;
CREATE INDEX prediction_chebi_idx ON prediction (chebi_id);

ALTER TABLE prediction DROP CONSTRAINT prediction_check;
ALTER TABLE prediction ADD CONSTRAINT prediction_target_check
    CHECK (reaction_id IS NOT NULL OR molecule_id IS NOT NULL OR chebi_id IS NOT NULL);

-- The old unique key got a generated name; find it rather than guess.
DO $$
DECLARE name text;
BEGIN
    SELECT conname INTO name FROM pg_constraint
    WHERE conrelid = 'prediction'::regclass AND contype = 'u';
    IF name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE prediction DROP CONSTRAINT %I', name);
    END IF;
END $$;

ALTER TABLE prediction ADD CONSTRAINT prediction_one_per_target
    UNIQUE NULLS NOT DISTINCT (method, gap_type, reaction_id, molecule_id, compartment_id, chebi_id, value);
