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
-- Retired tool names in stored botConfig.tools rewrite to their current
-- equivalents (JSON string surgery; the quoted forms only occur as tool
-- allowlist entries). No runtime alias layer exists — this rewrite IS
-- the migration.
UPDATE agents SET bot_config = replace(
  replace(bot_config, '"web_fetch"', '"fetch_url"'),
  '"invoke_skills"', '"activate_skill"'
) WHERE bot_config IS NOT NULL;
