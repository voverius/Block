-- Builds (area D). A hardware build is its own record (name, date, notes) with no amount; its
-- parts are expenses whose build_id points at it, and its total is the sum of its parts.
-- `expenses.parent_id` is no longer used. Existing builds (expenses with parts) become builds
-- with the same id and ClickUp id; a former parent with an amount of its own stays as a part of
-- its build, one without is soft-deleted, so every cent is still counted exactly once.
CREATE TABLE builds (
    id         TEXT PRIMARY KEY,
    clickup_id TEXT UNIQUE,
    name       TEXT NOT NULL DEFAULT '',
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    notes      TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX builds_rev ON builds (rev);
CREATE TRIGGER builds_rev_ins AFTER INSERT ON builds BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE builds
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER builds_rev_upd AFTER UPDATE ON builds WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE builds
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE expenses ADD COLUMN build_id TEXT REFERENCES builds (id);
CREATE INDEX expenses_build ON expenses (build_id);

-- convert existing builds (idempotent: tests/builds.rs runs this part again)
INSERT OR IGNORE INTO builds (id, clickup_id, name, date, notes, created_at, updated_at,
                              deleted_at)
SELECT p.id, p.clickup_id, p.name, p.date, p.notes, p.created_at,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000, p.deleted_at
FROM expenses p
WHERE p.kind = 'expense' AND p.parent_id IS NULL
  AND EXISTS (SELECT 1 FROM expenses k WHERE k.parent_id = p.id);
UPDATE expenses
SET build_id = parent_id, parent_id = NULL,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE parent_id IN (SELECT id FROM builds);
UPDATE expenses
SET build_id = id, updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id IN (SELECT id FROM builds) AND amount <> 0 AND build_id IS NULL;
UPDATE expenses
SET deleted_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id IN (SELECT id FROM builds) AND amount = 0 AND deleted_at IS NULL;
