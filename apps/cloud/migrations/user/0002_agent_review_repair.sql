-- Repair for dev DBs that applied an intermediate version of 0001
-- (that migration was amended in place while unshipped, but wrangler
-- dev had already applied an earlier cut to local user DBs — tags
-- don't re-fire). Completes the clarify → agent cutover from ANY
-- intermediate state. Runs statement-by-statement in tolerant mode:
-- "duplicate column" / "no such column" failures are expected on DBs
-- where the final 0001 already did the work, and are skipped.
ALTER TABLE agent_tasks RENAME COLUMN clarify_summary TO run_summary;
ALTER TABLE tasks DROP COLUMN clarify_last_run_id;
ALTER TABLE tasks DROP COLUMN clarify_last_touched_at;
ALTER TABLE tasks DROP COLUMN clarify_reviewed_at;
UPDATE notifications SET kind = 'agent_run' WHERE kind = 'clarify';
UPDATE agents SET bot_config = replace(
  replace(bot_config, '"web_fetch"', '"fetch_url"'),
  '"invoke_skills"', '"activate_skill"'
) WHERE bot_config IS NOT NULL;
