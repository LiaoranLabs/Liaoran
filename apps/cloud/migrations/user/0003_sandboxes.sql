-- Sandbox workbench registry, moved from control D1 (per-user state
-- belongs in the per-user DB; ownership becomes implicit, writes
-- shard per user). Server-only table — never synced to clients.
CREATE TABLE `sandboxes` (
	`sandbox_key` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`backup_json` text,
	`created_at` text NOT NULL,
	`last_used_at` text NOT NULL
);
