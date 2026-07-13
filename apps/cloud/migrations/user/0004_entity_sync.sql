-- Breaking replacement of the raw-SQL oplog. The synchronized business
-- tables are deliberately preserved; Pull lazily publishes their identity refs
-- into sync_ops in bounded batches before a client can finish its baseline.
DROP TABLE IF EXISTS `user_oplog`;
DROP TABLE IF EXISTS `sync_meta`;
DROP TABLE IF EXISTS `sync_ops`;

CREATE TABLE `sync_meta` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `sync_meta` (`key`, `value`) VALUES ('schema_version', '6');
--> statement-breakpoint
INSERT INTO `sync_meta` (`key`, `value`)
VALUES ('sync_generation', lower(hex(randomblob(16))));
--> statement-breakpoint
CREATE TABLE `sync_ops` (
	`seq` integer PRIMARY KEY AUTOINCREMENT,
	`sync_key` text NOT NULL UNIQUE,
	`payload_json` text NOT NULL,
	`recorded_at` text NOT NULL
);
