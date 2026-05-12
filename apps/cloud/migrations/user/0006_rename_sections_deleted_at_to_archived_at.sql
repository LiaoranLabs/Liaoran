-- 0006: Rename sections.deleted_at to sections.archived_at — the column
-- is the soft-archive marker (not a delete marker), and the user-facing
-- copy + API verbs now say "archive" / "un-archive". Matches the
-- projects.archived_at convention.
ALTER TABLE `sections` RENAME COLUMN `deleted_at` TO `archived_at`;
