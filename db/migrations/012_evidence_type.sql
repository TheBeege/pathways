-- Evidence type and a trust level per reaction: a one-glance answer to "how sure are we?".
--
-- Each cited paper gets a type, worked out from what Europe PMC says about it (migration 010:
-- MeSH species headings and publication types). A curator can set the type by hand on a
-- citation, which wins over the automatic guess. Types map to Evidence & Conclusion Ontology
-- (ECO) terms, the same vocabulary UniProt uses for its evidence labels.

CREATE TABLE evidence_type (
    id text PRIMARY KEY,
    label text NOT NULL,           -- plain words for the site
    eco_id text,                   -- closest ECO term, null when there's no honest match
    eco_label text,
    rank smallint NOT NULL         -- lower is stronger
);

INSERT INTO evidence_type (id, label, eco_id, eco_label, rank) VALUES
    ('human',         'Studied in humans',          'ECO:0000269', 'experimental evidence used in manual assertion', 1),
    ('other_species', 'Studied in another species', 'ECO:0000250', 'sequence similarity evidence used in manual assertion', 2),
    ('review',        'Review article',             'ECO:0000304', 'author statement supported by traceable reference used in manual assertion', 3),
    ('unknown',       'Paper, not yet classified',  NULL, NULL, 4),
    ('inferred',      'Inferred (similarity or model only)', 'ECO:0000305', 'curator inference used in manual assertion', 5);

-- Set by hand when the automatic guess is wrong (for example, a paper tagged "Humans" that only
-- used a rat enzyme). Null means "work it out from the paper".
ALTER TABLE evidence ADD COLUMN evidence_type text REFERENCES evidence_type(id);

-- Every accepted citation with its type.
--   review          PubMed lists it as a review (even if it also has species tags)
--   human           MeSH says it studied humans
--   other_species   MeSH names only other species
--   unknown         not a PubMed paper, details not fetched yet, or no species tags
CREATE VIEW evidence_typed AS
SELECT e.id AS evidence_id,
       e.claim_id,
       c.reaction_id,
       c.source_id,
       e.kind,
       e.ref,
       COALESCE(e.evidence_type,
           CASE
               WHEN p.details_at IS NULL THEN 'unknown'
               WHEN p.is_review THEN 'review'
               WHEN 'human' = ANY (p.species) THEN 'human'
               WHEN cardinality(p.species) > 0 THEN 'other_species'
               ELSE 'unknown'
           END) AS evidence_type,
       e.evidence_type IS NOT NULL AS set_by_hand
FROM evidence e
JOIN claim c ON c.id = e.claim_id AND c.status = 'accepted'
LEFT JOIN paper p ON e.kind = 'pmid' AND p.pmid = e.ref;

-- Trust level per reaction, counting distinct papers (the same paper can back the reaction and
-- its enzyme). A paper with several citations takes its strongest type.
--   strong     at least one study in humans
--   moderate   studies in other species only
--   cited      papers, but only reviews or ones we can't classify yet
--   inferred   no paper: the reaction comes from the model (or only inferred evidence)
CREATE VIEW reaction_trust AS
SELECT r.id AS reaction_id,
       CASE
           WHEN c.human > 0 THEN 'strong'
           WHEN c.other_species > 0 THEN 'moderate'
           WHEN c.review + c.unknown > 0 THEN 'cited'
           ELSE 'inferred'
       END AS level,
       c.human, c.other_species, c.review, c.unknown, c.inferred
FROM reaction r
-- Lateral so a lookup for a few reactions only reads their citations.
CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE pt.rank = 1)::int AS human,
           count(*) FILTER (WHERE pt.rank = 2)::int AS other_species,
           count(*) FILTER (WHERE pt.rank = 3)::int AS review,
           count(*) FILTER (WHERE pt.rank = 4)::int AS unknown,
           count(*) FILTER (WHERE pt.rank = 5)::int AS inferred
    FROM (
        SELECT min(et.rank) AS rank
        FROM evidence_typed t
        JOIN evidence_type et ON et.id = t.evidence_type
        WHERE t.reaction_id = r.id
        GROUP BY t.kind, t.ref
    ) pt
) c;
