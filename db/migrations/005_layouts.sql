-- Hand-arranged pathway maps. Positions are keyed by map node id: 'r:<reaction>' or
-- 'm:<molecule>@<compartment>'. Nodes without a saved position are placed next to their neighbours.
CREATE TABLE pathway_layout (
    pathway_id text PRIMARY KEY REFERENCES pathway(id) ON DELETE CASCADE,
    positions jsonb NOT NULL,
    updated_by text REFERENCES app_user(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
