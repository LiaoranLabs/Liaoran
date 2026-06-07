CREATE TABLE `user_entitlements` (
	`user_id` text PRIMARY KEY NOT NULL,
	`plan` text DEFAULT 'free' NOT NULL,
	`current_period_start` integer NOT NULL,
	`current_period_end` integer NOT NULL,
	`quota_override_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user_usage_snapshots` (
	`user_id` text NOT NULL,
	`period_start` integer NOT NULL,
	`period_end` integer NOT NULL,
	`plan` text NOT NULL,
	`ai_credits_used` integer DEFAULT 0 NOT NULL,
	`ai_input_tokens` integer DEFAULT 0 NOT NULL,
	`ai_output_tokens` integer DEFAULT 0 NOT NULL,
	`ai_cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`ai_cost` real DEFAULT 0 NOT NULL,
	`ai_run_count` integer DEFAULT 0 NOT NULL,
	`workspace_bytes_snapshot` integer DEFAULT 0 NOT NULL,
	`workspace_snapshot_at` integer,
	`synced_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `period_start`, `period_end`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_usage_snapshots_period_idx` ON `user_usage_snapshots` (`period_start`,`period_end`);--> statement-breakpoint
CREATE INDEX `user_usage_snapshots_plan_idx` ON `user_usage_snapshots` (`plan`);
