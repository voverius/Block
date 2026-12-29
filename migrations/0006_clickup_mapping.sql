-- Complete ClickUp mapping: everything the owner sees in ClickUp gets a column or table, so
-- `clickup_raw` is history only. New columns need no sync change (sync reads the live columns);
-- the new tables are listed in `sync::TABLES`.

-- List and folder descriptions, hidden folders (ClickUp's holder of space-level lists).
ALTER TABLE containers ADD COLUMN description TEXT;
ALTER TABLE containers ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));

-- Task attributes. priority: 1 urgent, 2 high, 3 normal, 4 low, NULL none. The has_time flags
-- tell a dated all-day task from a timed block. assignees is a JSON array of usernames.
ALTER TABLE items ADD COLUMN priority INTEGER CHECK (priority IS NULL OR priority BETWEEN 1 AND 4);
ALTER TABLE items ADD COLUMN start_has_time INTEGER NOT NULL DEFAULT 0
    CHECK (start_has_time IN (0, 1));
ALTER TABLE items ADD COLUMN due_has_time INTEGER NOT NULL DEFAULT 0
    CHECK (due_has_time IN (0, 1));
ALTER TABLE items ADD COLUMN points REAL;
ALTER TABLE items ADD COLUMN url TEXT;
ALTER TABLE items ADD COLUMN creator TEXT;
ALTER TABLE items ADD COLUMN assignees TEXT;
ALTER TABLE items ADD COLUMN source_updated_at INTEGER;
ALTER TABLE items ADD COLUMN custom_item_id INTEGER;

-- An entry whose task is gone from ClickUp keeps the task's id and name it was tracked on.
ALTER TABLE time_entries ADD COLUMN source_task_id TEXT;
ALTER TABLE time_entries ADD COLUMN source_task_name TEXT;

-- Status definitions per space, folder or list: colour, type (open, custom, done, closed) and
-- order.
CREATE TABLE statuses (
    id           TEXT PRIMARY KEY,
    container_id TEXT NOT NULL REFERENCES containers (id),
    name         TEXT NOT NULL,
    color        TEXT,
    type         TEXT,
    position     REAL NOT NULL DEFAULT 0,
    clickup_id   TEXT,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    UNIQUE (container_id, name)
);
CREATE INDEX statuses_container ON statuses (container_id);
CREATE INDEX statuses_rev ON statuses (rev);
CREATE TRIGGER statuses_rev_ins AFTER INSERT ON statuses BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE statuses
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER statuses_rev_upd AFTER UPDATE ON statuses WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE statuses
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

-- Task dependencies and links. depends_on: item_id waits for other_item_id. linked: symmetric.
CREATE TABLE item_links (
    item_id       TEXT NOT NULL REFERENCES items (id),
    other_item_id TEXT NOT NULL REFERENCES items (id),
    kind          TEXT NOT NULL CHECK (kind IN ('depends_on', 'linked')),
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    deleted_at    INTEGER,
    rev           INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (item_id, other_item_id, kind)
);
CREATE INDEX item_links_other ON item_links (other_item_id);
CREATE INDEX item_links_rev ON item_links (rev);
CREATE TRIGGER item_links_rev_ins AFTER INSERT ON item_links BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE item_links
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER item_links_rev_upd AFTER UPDATE ON item_links WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE item_links
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

-- Lists (or other containers) a custom field is available on. field_defs.container_id is the
-- container the field is defined on, or the closest container holding all its lists.
CREATE TABLE field_locations (
    field_def_id TEXT NOT NULL REFERENCES field_defs (id),
    container_id TEXT NOT NULL REFERENCES containers (id),
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (field_def_id, container_id)
);
CREATE INDEX field_locations_container ON field_locations (container_id);
CREATE INDEX field_locations_rev ON field_locations (rev);
CREATE TRIGGER field_locations_rev_ins AFTER INSERT ON field_locations BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE field_locations
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER field_locations_rev_upd AFTER UPDATE ON field_locations WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE field_locations
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
