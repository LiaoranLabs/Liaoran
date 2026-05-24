ALTER TABLE `tasks` ADD `order_nums` text;--> statement-breakpoint
UPDATE `tasks`
SET `order_nums` =
  '{' ||
    '"status:' || `status` || '":' || `order_num` ||
    CASE
      WHEN `project_id` IS NOT NULL THEN
        ',"project:' || `project_id` || ':list":' || `order_num` ||
        ',"project:' || `project_id` || ':kanban:' ||
          COALESCE(`section_id`, 'unsorted') || '":' || `order_num`
      ELSE ''
    END ||
    CASE
      WHEN `due_date` IS NOT NULL THEN
        ',"calendar:day:' || substr(`due_date`, 1, 10) || '":' || `order_num`
      ELSE ''
    END ||
  '}'
WHERE `order_num` IS NOT NULL
  AND `order_nums` IS NULL;
