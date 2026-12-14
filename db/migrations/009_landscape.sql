-- The funding and policy view (docs/use-cases.md UC-23..UC-29): how well each part of
-- metabolism is understood, signals of how much it matters, who has published nearby, and
-- how the picture changes between data versions.

-- Research attention: how many PubMed papers NCBI links to each gene (gene2pubmed).
ALTER TABLE gene ADD COLUMN publications int;

-- Diseases UniProt says a gene is involved in (UniProt "Involvement in disease", CC BY 4.0).
CREATE TABLE gene_disease (
    gene_id text NOT NULL REFERENCES gene(id) ON DELETE CASCADE,
    disease text NOT NULL,
    mim_id text,
    PRIMARY KEY (gene_id, disease)
);

-- Bibliographic records for cited papers (Europe PMC), so we can say who works on what.
CREATE TABLE paper (
    pmid text PRIMARY KEY,
    doi text,
    title text,
    year int,
    journal text,
    authors jsonb NOT NULL DEFAULT '[]'   -- [{"name", "orcid", "affiliation"}]
);
CREATE INDEX paper_doi_idx ON paper (lower(doi));

-- How well each metabolic reaction is understood, in three plain levels:
--   documented       an enzyme is known (or the reaction is spontaneous) and a paper is cited
--   no_paper         an enzyme is known (or none is needed), but no paper is attached
--   no_enzyme        no human gene or enzyme is known
CREATE VIEW reaction_knowledge AS
SELECT r.id AS reaction_id,
       CASE
           WHEN NOT r.spontaneous AND NOT EXISTS (
               SELECT 1 FROM claim c
               WHERE c.reaction_id = r.id AND c.predicate = 'catalyzed_by' AND c.status = 'accepted')
               THEN 'no_enzyme'
           WHEN EXISTS (
               SELECT 1 FROM claim c JOIN evidence e ON e.claim_id = c.id
               WHERE c.reaction_id = r.id AND c.status = 'accepted')
               THEN 'documented'
           ELSE 'no_paper'
       END AS level
FROM reaction r
JOIN reaction_kind rk ON rk.reaction_id = r.id AND rk.kind = 'metabolic';

-- One row per metabolic pathway per day, so the landscape can show change over time.
CREATE TABLE landscape_snapshot (
    taken_on date NOT NULL,
    data_version text,
    pathway_id text NOT NULL,
    pathway_name text NOT NULL,
    reactions int NOT NULL,
    documented int NOT NULL,
    no_paper int NOT NULL,
    no_enzyme int NOT NULL,
    PRIMARY KEY (taken_on, pathway_id)
);

CREATE FUNCTION record_landscape_snapshot() RETURNS void LANGUAGE sql AS $$
    INSERT INTO landscape_snapshot
        (taken_on, data_version, pathway_id, pathway_name, reactions, documented, no_paper, no_enzyme)
    SELECT current_date,
           (SELECT version FROM source WHERE id = 'human-gem'),
           p.id, p.name,
           count(*)::int,
           count(*) FILTER (WHERE k.level = 'documented')::int,
           count(*) FILTER (WHERE k.level = 'no_paper')::int,
           count(*) FILTER (WHERE k.level = 'no_enzyme')::int
    FROM pathway p
    JOIN pathway_reaction pr ON pr.pathway_id = p.id
    JOIN reaction_knowledge k ON k.reaction_id = pr.reaction_id
    WHERE p.kind = 'metabolic'
    GROUP BY p.id, p.name
    ON CONFLICT (taken_on, pathway_id) DO UPDATE SET
        data_version = EXCLUDED.data_version,
        pathway_name = EXCLUDED.pathway_name,
        reactions = EXCLUDED.reactions,
        documented = EXCLUDED.documented,
        no_paper = EXCLUDED.no_paper,
        no_enzyme = EXCLUDED.no_enzyme;
$$;

-- A first baseline.
SELECT record_landscape_snapshot();
