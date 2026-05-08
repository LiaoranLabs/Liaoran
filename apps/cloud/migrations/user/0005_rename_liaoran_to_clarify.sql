-- 0005: Rename liaoran_* columns to clarify_* — the run kind those
-- columns belong to is now called a "Clarify" everywhere else in the
-- codebase (the GTD step, not the agent name).
ALTER TABLE `agent_tasks` RENAME COLUMN `liaoran_summary` TO `clarify_summary`;--> statement-breakpoint
ALTER TABLE `tasks` RENAME COLUMN `liaoran_last_run_id` TO `clarify_last_run_id`;--> statement-breakpoint
ALTER TABLE `tasks` RENAME COLUMN `liaoran_last_touched_at` TO `clarify_last_touched_at`;--> statement-breakpoint
ALTER TABLE `tasks` RENAME COLUMN `liaoran_reviewed_at` TO `clarify_reviewed_at`;
