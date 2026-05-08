-- 0004: Replace `notifications` shape (kind+payload+read/dismissed at)
-- and drop the now-redundant `liaoran_run_dismissals` table. The bell
-- and inbox now read from `notifications` directly; liaoran-run state
-- is snapshotted into payload at insert and refreshed on lifecycle
-- transitions, so no joins are needed at list time.
--
-- The legacy notifications rows are unused (no cloud emitter ever
-- wrote to that table), so the data is dropped without migration.
DROP TABLE `liaoran_run_dismissals`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`task_id` text,
	`entity_id` text,
	`actor_id` text,
	`payload` text,
	`read_at` text,
	`dismissed_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `notifications_inbox_idx` ON `notifications` (`dismissed_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_entity_idx` ON `notifications` (`kind`,`entity_id`);
