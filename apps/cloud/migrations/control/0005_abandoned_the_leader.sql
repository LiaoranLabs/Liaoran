CREATE TABLE `push_installation_owners` (
	`device_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`current_token` text NOT NULL,
	`claim_id` text NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `push_installation_owners_user_idx` ON `push_installation_owners` (`owner_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `push_installation_owners_active_token_idx` ON `push_installation_owners` (`current_token`) WHERE "push_installation_owners"."revoked_at" IS NULL;