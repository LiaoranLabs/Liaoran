-- clarify_* → agent_* review-state cutover. New agent_* columns are the
-- only ones code reads/writes from here on; the clarify_* columns from
-- 0000_init are deliberately abandoned in place (SQLite ADD COLUMN has
-- no IF NOT EXISTS, and 0000_init stays untouched so freshly
-- provisioned DBs walk the same chain and end up with the same shape).
-- Pending review flags at cutover time are intentionally not copied.
ALTER TABLE tasks ADD COLUMN agent_last_run_id TEXT;
ALTER TABLE tasks ADD COLUMN agent_last_touched_at TEXT;
ALTER TABLE tasks ADD COLUMN agent_reviewed_at TEXT;
