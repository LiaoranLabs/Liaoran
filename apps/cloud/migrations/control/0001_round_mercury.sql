ALTER TABLE `user` ADD `do_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `user_do_id_idx` ON `user` (`do_id`);