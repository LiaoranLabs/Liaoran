-- The override blob now also carries an optional "plan" key (admin plan
-- grant), so the "quota_" prefix no longer describes the content.
ALTER TABLE `user_entitlements` RENAME COLUMN `quota_override_json` TO `override_json`;
