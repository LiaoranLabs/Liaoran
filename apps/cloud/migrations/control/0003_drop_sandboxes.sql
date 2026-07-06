-- Sandbox registry moved into the per-user DB (user migration
-- 0003_sandboxes). Pre-launch: no production rows to migrate.
DROP TABLE IF EXISTS `sandboxes`;
