-- Hevy is webhook-only (data/README.md): each delivery's workout is stored
-- as Hevy's GET /v1/workouts/{id} answered it, in `json`, beside the
-- columns and hevy_sets rows it already wrote, so every read works the same
-- before and after. A nullable column added in place: no row is rewritten or
-- lost, and the Worker before this deploy never names it. PRIVATE, as the
-- rest of hevy_workouts.
ALTER TABLE hevy_workouts ADD COLUMN json TEXT;
