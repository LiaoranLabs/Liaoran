-- Destructive payload-format cutover. Relational business rows are preserved
-- and lazily republished as complete canonical Put values through Pull(0).
-- Recreating the metadata rotates generation, so every existing replica
-- replaces its projection and old-generation Delete tombstones can disappear.
DROP TABLE IF EXISTS `sync_ops`;
DROP TABLE IF EXISTS `sync_meta`;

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
