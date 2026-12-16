-- Seed transport_driver by id. Migration 017 copied these from the molecule table, so a database
-- migrated before Human-GEM was loaded (a rebuild, CI, a fresh Neon branch) got an empty table and
-- counted every ATP-driven transporter as metabolic. The ids are Human-GEM metabolite ids (stable
-- across releases, checked in v2.1.1 and v2.2.0); transport_driver has no foreign key, so this works
-- before or after the import.

INSERT INTO transport_driver (molecule_id, note) VALUES
    ('MAM01371', 'ATP'),
    ('MAM01285', 'ADP'),
    ('MAM01334', 'AMP'),
    ('MAM02751', 'Pi'),
    ('MAM02759', 'PPi'),
    ('MAM02040', 'H2O'),
    ('MAM02039', 'H+'),
    ('MAM02519', 'Na+'),
    ('MAM02200', 'K+'),
    ('MAM02034', 'GTP'),
    ('MAM01948', 'GDP'),
    ('MAM02046', 'HCO3-')
ON CONFLICT (molecule_id) DO NOTHING;

-- The gap views read transport_driver through transport_like_reaction; refresh them so a database
-- seeded late sees the corrected list now rather than at the next import.
REFRESH MATERIALIZED VIEW gap;
REFRESH MATERIALIZED VIEW gap_left_out;
