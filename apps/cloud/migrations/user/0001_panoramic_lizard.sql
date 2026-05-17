ALTER TABLE `projects` ADD `order_num` integer;--> statement-breakpoint
-- Seed order_num for existing rows based on current alphabetical order
-- (the client-side default that's been in place pre-feature). Multiplies
-- the rank by 65536 (POSITION_GAP) so subsequent drag-to-reorder calls
-- to getPositionBetween have integer headroom between neighbors without
-- needing to renumber.
UPDATE `projects` SET `order_num` = (
  SELECT COUNT(*) * 65536
  FROM `projects` p2
  WHERE
    LOWER(p2.name) < LOWER(`projects`.name)
    OR (LOWER(p2.name) = LOWER(`projects`.name) AND p2.id < `projects`.id)
)
WHERE `deleted_at` IS NULL;