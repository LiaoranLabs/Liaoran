CREATE TABLE `usage_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`ai_credits_used` integer DEFAULT 0 NOT NULL,
	`ai_input_tokens` integer DEFAULT 0 NOT NULL,
	`ai_output_tokens` integer DEFAULT 0 NOT NULL,
	`ai_cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`ai_cost` real DEFAULT 0 NOT NULL,
	`ai_run_count` integer DEFAULT 0 NOT NULL,
	`workspace_bytes_snapshot` integer DEFAULT 0 NOT NULL,
	`workspace_snapshot_at` text,
	`control_snapshot_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_periods_period_idx` ON `usage_periods` (`period_start`,`period_end`);--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `credits_charged` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `settled_input_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `settled_output_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `settled_cache_read_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `settled_cost` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `usage_settled_at` text;--> statement-breakpoint
ALTER TABLE `agent_tasks` ADD `usage_updated_at` text;
