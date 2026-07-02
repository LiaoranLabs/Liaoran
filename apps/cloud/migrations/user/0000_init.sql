CREATE TABLE "agent_tasks" (
  `id` text PRIMARY KEY NOT NULL,
  `agent_id` text NOT NULL,
  `task_id` text,
  `kind` text DEFAULT 'execution' NOT NULL,
  `trigger_comment_id` text,
  `status` text DEFAULT 'pending' NOT NULL,
  `summary` text,
  `clarify_summary` text,
  `error` text,
  `logs` text,
  `started_at` text,
  `completed_at` text,
  `total_input_tokens` integer DEFAULT 0,
  `total_output_tokens` integer DEFAULT 0,
  `total_cache_read_tokens` integer DEFAULT 0,
  `total_cost` real DEFAULT 0,
  `turn_count` integer DEFAULT 0,
  `model_id` text,
  `context_window` integer,
  `resume_from_task_id` text,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  `credits_charged` real DEFAULT 0 NOT NULL,
  `settled_input_tokens` integer DEFAULT 0 NOT NULL,
  `settled_output_tokens` integer DEFAULT 0 NOT NULL,
  `settled_cache_read_tokens` integer DEFAULT 0 NOT NULL,
  `settled_cost` real DEFAULT 0 NOT NULL,
  `usage_settled_at` text,
  `usage_updated_at` text
);
--> statement-breakpoint
CREATE TABLE `agents` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`avatar_url` text,
	`bot_config` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comments" (
  `id` text PRIMARY KEY NOT NULL,
  `task_id` text NOT NULL,
  `user_id` text NOT NULL,
  `agent_task_id` text,
  `text` text NOT NULL,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  `updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `device_push_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`platform` text NOT NULL,
	`device_id` text,
	`app_version` text,
	`last_seen_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`revoked_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "labels" (
  `name` text PRIMARY KEY NOT NULL,
  `kind` text DEFAULT 'label' NOT NULL,
  `color` text,
  `order_num` integer,
  `rev` integer,
  `rev_by` text,
  `deleted_at` text,
  `purged_at` text,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  `updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
  `id` text PRIMARY KEY NOT NULL,
  `kind` text NOT NULL,
  `task_id` text,
  `entity_id` text,
  `actor_id` text,
  `payload` text,
  `read_at` text,
  `dismissed_at` text,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_agents" (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text NOT NULL,
  `agent_id` text NOT NULL,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_workspaces" (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text NOT NULL,
  `name` text NOT NULL,
  `path` text NOT NULL,
  `is_default` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`background_url` text,
	`pm_agent_id` text,
	`archived_at` text,
	`status` text DEFAULT 'active' NOT NULL,
	`support_notes` text,
	`is_sequential` integer,
	`is_focused` integer,
	`order_num` integer,
	`rev` integer,
	`rev_by` text,
	`deleted_at` text,
	`purged_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sections" (
  `id` text PRIMARY KEY NOT NULL,
  `project_id` text NOT NULL,
  `title` text NOT NULL,
  `description` text,
  `order_num` integer,
  `is_collapsed` integer,
  `rev` integer,
  `rev_by` text,
  `archived_at` text,
  `purged_at` text,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  `updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_labels" (
  `task_id` text NOT NULL,
  `label_name` text NOT NULL,
  PRIMARY KEY(`task_id`, `label_name`)
);
--> statement-breakpoint
CREATE TABLE "task_members" (
  `task_id` text NOT NULL,
  `user_id` text NOT NULL,
  PRIMARY KEY(`task_id`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
  `id` text PRIMARY KEY NOT NULL,
  `title` text NOT NULL,
  `status` text DEFAULT 'inbox' NOT NULL,
  `kind` text DEFAULT 'user' NOT NULL,
  `description` text,
  `priority` text,
  `energy_level` text,
  `time_estimate` text,
  `is_focused_today` integer,
  `due_date` text,
  `start_date` text,
  `review_at` text,
  `completed_at` text,
  `recurrence` text,
  `attachments` text,
  `checklist` text,
  `project_id` text,
  `section_id` text,
  `parent_task_id` text,
  `assignee_id` text,
  `blocker_reason` text,
  `blocked_by` text,
  `blocks` text,
  `order_nums` text,
  `clarify_last_run_id` text,
  `clarify_last_touched_at` text,
  `clarify_reviewed_at` text,
  `rev` integer,
  `rev_by` text,
  `archived_at` text,
  `deleted_at` text,
  `purged_at` text,
  `created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  `updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `usage_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`ai_credits_used` real DEFAULT 0 NOT NULL,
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
CREATE TABLE `user_preferences` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `device_push_tokens_active_idx` ON `device_push_tokens` (`revoked_at`,`last_seen_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_push_tokens_token_idx` ON `device_push_tokens` (`token`);
--> statement-breakpoint
CREATE INDEX `notifications_entity_idx` ON `notifications` (`kind`,`entity_id`);
--> statement-breakpoint
CREATE INDEX `notifications_inbox_idx` ON `notifications` (`dismissed_at`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_task_reminder_entity_unique_idx` ON `notifications` (`entity_id`) WHERE "notifications"."kind" = 'task_reminder' AND "notifications"."entity_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `project_agents_project_agent_idx` ON `project_agents` (`project_id`,`agent_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_periods_period_idx` ON `usage_periods` (`period_start`,`period_end`);
