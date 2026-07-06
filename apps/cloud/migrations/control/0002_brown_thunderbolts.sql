CREATE TABLE `sandboxes` (
	`sandbox_key` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text,
	`status` text DEFAULT 'ready' NOT NULL,
	`backup_json` text,
	`created_at` integer NOT NULL,
	`last_used_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sandboxes_last_used_idx` ON `sandboxes` (`last_used_at`);