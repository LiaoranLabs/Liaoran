-- clarify → agent review-state cutover (hard, no data copy).
-- tasks: agent_* replaces clarify_* outright; pending review flags at
-- cutover time intentionally reset. agent_tasks is server-only (never
-- synced to client replicas), so its summary column renames in place
-- and keeps its data. Existing "clarify" notification rows re-kind to
-- "agent_run" so the bell keeps rendering them.
ALTER TABLE tasks ADD COLUMN agent_last_run_id TEXT;
ALTER TABLE tasks ADD COLUMN agent_last_touched_at TEXT;
ALTER TABLE tasks ADD COLUMN agent_reviewed_at TEXT;
ALTER TABLE tasks DROP COLUMN clarify_last_run_id;
ALTER TABLE tasks DROP COLUMN clarify_last_touched_at;
ALTER TABLE tasks DROP COLUMN clarify_reviewed_at;
ALTER TABLE agent_tasks RENAME COLUMN clarify_summary TO run_summary;
UPDATE notifications SET kind = 'agent_run' WHERE kind = 'clarify';
