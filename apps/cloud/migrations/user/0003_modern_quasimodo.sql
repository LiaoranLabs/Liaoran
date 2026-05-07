PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`data` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_actions`("id", "task_id", "user_id", "type", "data", "created_at") SELECT "id", "task_id", "user_id", "type", "data", "created_at" FROM `actions`;--> statement-breakpoint
DROP TABLE `actions`;--> statement-breakpoint
ALTER TABLE `__new_actions` RENAME TO `actions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_agent_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`task_id` text,
	`kind` text DEFAULT 'execution' NOT NULL,
	`trigger_comment_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`summary` text,
	`liaoran_summary` text,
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
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_agent_tasks`("id", "agent_id", "task_id", "kind", "trigger_comment_id", "status", "summary", "liaoran_summary", "error", "logs", "started_at", "completed_at", "total_input_tokens", "total_output_tokens", "total_cache_read_tokens", "total_cost", "turn_count", "model_id", "context_window", "resume_from_task_id", "created_at") SELECT "id", "agent_id", "task_id", "kind", "trigger_comment_id", "status", "summary", "liaoran_summary", "error", "logs", "started_at", "completed_at", "total_input_tokens", "total_output_tokens", "total_cache_read_tokens", "total_cost", "turn_count", "model_id", "context_window", "resume_from_task_id", "created_at" FROM `agent_tasks`;--> statement-breakpoint
DROP TABLE `agent_tasks`;--> statement-breakpoint
ALTER TABLE `__new_agent_tasks` RENAME TO `agent_tasks`;--> statement-breakpoint
CREATE TABLE `__new_agents` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`avatar_url` text,
	`bot_config` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_agents`("id", "name", "email", "avatar_url", "bot_config", "created_at", "updated_at") SELECT "id", "name", "email", "avatar_url", "bot_config", "created_at", "updated_at" FROM `agents`;--> statement-breakpoint
DROP TABLE `agents`;--> statement-breakpoint
ALTER TABLE `__new_agents` RENAME TO `agents`;--> statement-breakpoint
CREATE TABLE `__new_areas` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text,
	`icon` text,
	`order_num` integer,
	`rev` integer,
	`rev_by` text,
	`deleted_at` text,
	`purged_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_areas`("id", "name", "color", "icon", "order_num", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at") SELECT "id", "name", "color", "icon", "order_num", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at" FROM `areas`;--> statement-breakpoint
DROP TABLE `areas`;--> statement-breakpoint
ALTER TABLE `__new_areas` RENAME TO `areas`;--> statement-breakpoint
CREATE TABLE `__new_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`user_id` text NOT NULL,
	`agent_task_id` text,
	`text` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_comments`("id", "task_id", "user_id", "agent_task_id", "text", "created_at", "updated_at") SELECT "id", "task_id", "user_id", "agent_task_id", "text", "created_at", "updated_at" FROM `comments`;--> statement-breakpoint
DROP TABLE `comments`;--> statement-breakpoint
ALTER TABLE `__new_comments` RENAME TO `comments`;--> statement-breakpoint
CREATE TABLE `__new_labels` (
	`name` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`kind` text DEFAULT 'label' NOT NULL,
	`color` text,
	`order_num` integer,
	`rev` integer,
	`rev_by` text,
	`deleted_at` text,
	`purged_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_labels`("name", "project_id", "kind", "color", "order_num", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at") SELECT "name", "project_id", "kind", "color", "order_num", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at" FROM `labels`;--> statement-breakpoint
DROP TABLE `labels`;--> statement-breakpoint
ALTER TABLE `__new_labels` RENAME TO `labels`;--> statement-breakpoint
CREATE TABLE `__new_liaoran_run_dismissals` (
	`user_id` text NOT NULL,
	`run_id` text NOT NULL,
	`dismissed_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`user_id`, `run_id`),
	FOREIGN KEY (`run_id`) REFERENCES `agent_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_liaoran_run_dismissals`("user_id", "run_id", "dismissed_at") SELECT "user_id", "run_id", "dismissed_at" FROM `liaoran_run_dismissals`;--> statement-breakpoint
DROP TABLE `liaoran_run_dismissals`;--> statement-breakpoint
ALTER TABLE `__new_liaoran_run_dismissals` RENAME TO `liaoran_run_dismissals`;--> statement-breakpoint
CREATE TABLE `__new_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`task_id` text,
	`action_type` text NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "task_id", "action_type", "is_read", "created_at") SELECT "id", "user_id", "task_id", "action_type", "is_read", "created_at" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
CREATE TABLE `__new_project_agents` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_project_agents`("id", "project_id", "agent_id", "created_at") SELECT "id", "project_id", "agent_id", "created_at" FROM `project_agents`;--> statement-breakpoint
DROP TABLE `project_agents`;--> statement-breakpoint
ALTER TABLE `__new_project_agents` RENAME TO `project_agents`;--> statement-breakpoint
CREATE UNIQUE INDEX `project_agents_project_agent_idx` ON `project_agents` (`project_id`,`agent_id`);--> statement-breakpoint
CREATE TABLE `__new_project_workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`path` text NOT NULL,
	`is_default` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_project_workspaces`("id", "project_id", "name", "path", "is_default", "created_at") SELECT "id", "project_id", "name", "path", "is_default", "created_at" FROM `project_workspaces`;--> statement-breakpoint
DROP TABLE `project_workspaces`;--> statement-breakpoint
ALTER TABLE `__new_project_workspaces` RENAME TO `project_workspaces`;--> statement-breakpoint
CREATE TABLE `__new_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`background_url` text,
	`pm_agent_id` text,
	`archived_at` text,
	`status` text DEFAULT 'active' NOT NULL,
	`area_id` text,
	`support_notes` text,
	`is_sequential` integer,
	`is_focused` integer,
	`rev` integer,
	`rev_by` text,
	`deleted_at` text,
	`purged_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`area_id`) REFERENCES `areas`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_projects`("id", "name", "description", "background_url", "pm_agent_id", "archived_at", "status", "area_id", "support_notes", "is_sequential", "is_focused", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at") SELECT "id", "name", "description", "background_url", "pm_agent_id", "archived_at", "status", "area_id", "support_notes", "is_sequential", "is_focused", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at" FROM `projects`;--> statement-breakpoint
DROP TABLE `projects`;--> statement-breakpoint
ALTER TABLE `__new_projects` RENAME TO `projects`;--> statement-breakpoint
CREATE TABLE `__new_sections` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`order_num` integer,
	`is_collapsed` integer,
	`rev` integer,
	`rev_by` text,
	`deleted_at` text,
	`purged_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_sections`("id", "project_id", "title", "description", "order_num", "is_collapsed", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at") SELECT "id", "project_id", "title", "description", "order_num", "is_collapsed", "rev", "rev_by", "deleted_at", "purged_at", "created_at", "updated_at" FROM `sections`;--> statement-breakpoint
DROP TABLE `sections`;--> statement-breakpoint
ALTER TABLE `__new_sections` RENAME TO `sections`;--> statement-breakpoint
CREATE TABLE `__new_tasks` (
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
	`contexts` text,
	`recurrence` text,
	`attachments` text,
	`checklist` text,
	`project_id` text,
	`section_id` text,
	`area_id` text,
	`parent_task_id` text,
	`assignee_id` text,
	`blocker_reason` text,
	`blocked_by` text,
	`blocks` text,
	`order_num` integer,
	`liaoran_last_run_id` text,
	`liaoran_last_touched_at` text,
	`liaoran_reviewed_at` text,
	`rev` integer,
	`rev_by` text,
	`archived_at` text,
	`deleted_at` text,
	`purged_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`area_id`) REFERENCES `areas`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_tasks`("id", "title", "status", "kind", "description", "priority", "energy_level", "time_estimate", "is_focused_today", "due_date", "start_date", "review_at", "completed_at", "contexts", "recurrence", "attachments", "checklist", "project_id", "section_id", "area_id", "parent_task_id", "assignee_id", "blocker_reason", "blocked_by", "blocks", "order_num", "liaoran_last_run_id", "liaoran_last_touched_at", "liaoran_reviewed_at", "rev", "rev_by", "archived_at", "deleted_at", "purged_at", "created_at", "updated_at") SELECT "id", "title", "status", "kind", "description", "priority", "energy_level", "time_estimate", "is_focused_today", "due_date", "start_date", "review_at", "completed_at", "contexts", "recurrence", "attachments", "checklist", "project_id", "section_id", "area_id", "parent_task_id", "assignee_id", "blocker_reason", "blocked_by", "blocks", "order_num", "liaoran_last_run_id", "liaoran_last_touched_at", "liaoran_reviewed_at", "rev", "rev_by", "archived_at", "deleted_at", "purged_at", "created_at", "updated_at" FROM `tasks`;--> statement-breakpoint
DROP TABLE `tasks`;--> statement-breakpoint
ALTER TABLE `__new_tasks` RENAME TO `tasks`;--> statement-breakpoint
CREATE TABLE `__new_user_preferences` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_user_preferences`("key", "value", "updated_at") SELECT "key", "value", "updated_at" FROM `user_preferences`;--> statement-breakpoint
DROP TABLE `user_preferences`;--> statement-breakpoint
ALTER TABLE `__new_user_preferences` RENAME TO `user_preferences`;