-- Round 7: list-specific status sets and a way to keep local status edits.
-- `local_edit` = 1 marks a status the owner edited (or this migration set): a ClickUp re-import
-- leaves it alone, so the owner's choices are never silently undone.
ALTER TABLE statuses ADD COLUMN local_edit INTEGER NOT NULL DEFAULT 0;

-- Time Blocking (every list of that name that defines its own statuses): To do, Cancelled,
-- Complete. An active status (In progress) is retired unless a task still sits in it; such a
-- task keeps its status until the owner maps it.
UPDATE statuses
SET deleted_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
    updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
    local_edit = 1
WHERE deleted_at IS NULL
  AND type = 'custom'
  AND container_id IN (SELECT id FROM containers WHERE name = 'Time Blocking')
  AND NOT EXISTS (
      SELECT 1 FROM items i
      WHERE i.container_id = statuses.container_id
        AND i.status = 'in_progress'
        AND i.deleted_at IS NULL
  );

-- A soft-deleted Cancelled row is revived, otherwise one is added (red, between To do and
-- Complete). Only lists that already define statuses get one.
UPDATE statuses
SET deleted_at = NULL, color = '#D21E24', type = 'done', position = 1.5, local_edit = 1,
    updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
WHERE lower(name) = 'cancelled'
  AND deleted_at IS NOT NULL
  AND container_id IN (SELECT id FROM containers WHERE name = 'Time Blocking');

INSERT INTO statuses
    (id, container_id, name, color, type, position, created_at, updated_at, local_edit)
SELECT 'cancelled-' || t.container_id, t.container_id, 'cancelled', '#D21E24', 'done', 1.5,
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), 1
FROM (
    SELECT DISTINCT s.container_id
    FROM statuses s JOIN containers c ON c.id = s.container_id
    WHERE c.name = 'Time Blocking'
) t
WHERE NOT EXISTS (
    SELECT 1 FROM statuses x WHERE x.container_id = t.container_id AND lower(x.name) = 'cancelled'
);

-- ClickUp's verified colours. Work / Time Blocking.
UPDATE statuses SET color = '#6E6E6E', local_edit = 1
WHERE container_id = '01a289c0-d0da-7393-928e-010e5158dc8c' AND lower(name) = 'to do';
UPDATE statuses SET color = '#2C8C5E', local_edit = 1
WHERE container_id = '01a289c0-d0da-7393-928e-010e5158dc8c' AND lower(name) = 'complete';

-- Gym and Life / Recurring: grey, blue, red and green; Migrated keeps its own colour.
UPDATE statuses SET local_edit = 1, color = CASE lower(name)
    WHEN 'to do' THEN '#6E6E6E'
    WHEN 'in progress' THEN '#1276E2'
    WHEN 'cancelled' THEN '#D21E24'
    WHEN 'complete' THEN '#2C8C5E'
    ELSE color END
WHERE container_id IN (
    '01a289c0-f2b3-71e7-99e1-68c5d48d63fc', '01a289c0-f2b3-71e7-99e1-68c79598c1cc'
) AND lower(name) IN ('to do', 'in progress', 'cancelled', 'complete');

-- Life / Events stored only Complete; give it its own set: To do, In progress, Complete.
UPDATE statuses SET color = '#2C8C5E', local_edit = 1
WHERE container_id = '01a289c0-f2b3-71e7-99e1-68c6d2e8940b' AND lower(name) = 'complete';
INSERT INTO statuses
    (id, container_id, name, color, type, position, created_at, updated_at, local_edit)
SELECT 'events-todo-' || c.id, c.id, 'to do', '#6E6E6E', 'open', 0,
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), 1
FROM containers c
WHERE c.id = '01a289c0-f2b3-71e7-99e1-68c6d2e8940b'
  AND NOT EXISTS (SELECT 1 FROM statuses x WHERE x.container_id = c.id AND x.name = 'to do');
INSERT INTO statuses
    (id, container_id, name, color, type, position, created_at, updated_at, local_edit)
SELECT 'events-progress-' || c.id, c.id, 'in progress', '#1276E2', 'custom', 1,
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), 1
FROM containers c
WHERE c.id = '01a289c0-f2b3-71e7-99e1-68c6d2e8940b'
  AND NOT EXISTS (SELECT 1 FROM statuses x WHERE x.container_id = c.id AND x.name = 'in progress');
