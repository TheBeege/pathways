-- Molecules seen in people, and reactions human enzymes run, that the model doesn't have yet.
--
-- Human-GEM only holds molecules some reaction makes or uses. Mass spectrometry and the
-- literature report many more in human samples. These two tables list those from open sources
-- (ChEBI and Rhea, both CC BY 4.0; UniProt for which enzymes are human), rebuilt on every sync
-- by `pathways-import seen`. They are leads, kept apart from the gap view on purpose: they would
-- swamp it, and they aren't model entities yet, so they can't be claimed or closed the usual way.

-- One row per ChEBI entry reported in humans (ChEBI's species/origin records, or its
-- "human metabolite" role).
CREATE TABLE human_molecule (
    chebi_id text PRIMARY KEY,               -- 'CHEBI:16651'
    name text NOT NULL,
    formula text,
    evidence text NOT NULL CHECK (evidence IN ('detected', 'reported')),
                                             -- detected: a MetaboLights study measured it in human samples
                                             -- reported: a paper or database ChEBI cites, or ChEBI's role annotation
    study_count integer NOT NULL DEFAULT 0,  -- distinct MetaboLights studies
    components text[] NOT NULL DEFAULT '{}', -- e.g. {'blood serum','urine'}
    origins jsonb NOT NULL DEFAULT '[]',     -- [{source, accession, component}], first 12
    exogenous boolean NOT NULL DEFAULT false,-- a drug, food or environmental compound, per ChEBI roles
    family_id text,                          -- the ChEBI class it is grouped under on the page
    family_name text,
    molecule_id text REFERENCES molecule(id) ON DELETE SET NULL,  -- the model molecule, if any
    matched_by text CHECK (matched_by IN ('chebi', 'charge_form', 'name')),
    rhea_status text NOT NULL CHECK (rhea_status IN ('human_enzyme', 'class_reaction', 'other_enzyme', 'no_enzyme', 'none')),
                                             -- human_enzyme: a Rhea reaction a human enzyme runs uses it
                                             -- class_reaction: only its chemical class (e.g. 'a fatty acid')
                                             --   appears in a human enzyme's Rhea reaction
                                             -- other_enzyme: Rhea knows enzymes, none of them human
                                             -- no_enzyme: Rhea has the chemistry but no enzyme for it
                                             -- none: no Rhea reaction uses it at all
    rhea_ids text[] NOT NULL DEFAULT '{}',   -- up to 8, human-enzyme reactions first
    genes text[] NOT NULL DEFAULT '{}'       -- human gene symbols behind those reactions, up to 8
);
CREATE INDEX human_molecule_gap_idx ON human_molecule (rhea_status, evidence) WHERE molecule_id IS NULL;
CREATE INDEX human_molecule_family_idx ON human_molecule (family_id);
CREATE INDEX human_molecule_name_idx ON human_molecule (lower(name));

-- Rhea reactions a reviewed human protein catalyses (UniProt) that the model lacks.
CREATE TABLE missing_reaction (
    rhea_id text PRIMARY KEY,                -- master id
    equation text NOT NULL,
    ec_codes text[] NOT NULL DEFAULT '{}',
    chebi_ids text[] NOT NULL DEFAULT '{}',
    enzymes jsonb NOT NULL DEFAULT '[]',     -- [{accession, symbol, experimental, pmids}]
    experimental boolean NOT NULL DEFAULT false, -- any enzyme with experimental evidence (ECO:0000269)
    kind text NOT NULL CHECK (kind IN ('small_molecule', 'macromolecule', 'transport')),
                                             -- macromolecule: proteins, RNA, DNA or polymers take part
                                             -- transport: moves a molecule across a membrane
    participants integer NOT NULL,
    in_model integer NOT NULL,               -- participants the model already has
    new_molecules jsonb NOT NULL DEFAULT '[]' -- [{chebi_id, name}] participants the model lacks
);
CREATE INDEX missing_reaction_kind_idx ON missing_reaction (kind, experimental);
