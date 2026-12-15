-- UniProt's one-line description of each disease a gene is involved in (CC BY 4.0), shown on gene and reaction pages.
ALTER TABLE gene_disease ADD COLUMN description text;
