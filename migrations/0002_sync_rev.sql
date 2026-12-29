-- Sync revisions. One global counter; every insert or update of a synced row takes the next
-- value in `rev`, so clients pull "rows with rev > the last one I saw", whatever wrote the row
-- (API, importer or any other statement). Existing rows start at rev 1.

CREATE TABLE rev_counter (
    id    INTEGER PRIMARY KEY CHECK (id = 1),
    value INTEGER NOT NULL
);
INSERT INTO rev_counter (id, value) VALUES (1, 1);

ALTER TABLE item_tags ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE item_tags ADD COLUMN deleted_at INTEGER;
ALTER TABLE time_entry_tags ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE time_entry_tags ADD COLUMN deleted_at INTEGER;
UPDATE item_tags SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER);
UPDATE time_entry_tags
SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER);

ALTER TABLE containers ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX containers_rev ON containers (rev);
CREATE TRIGGER containers_rev_ins AFTER INSERT ON containers BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE containers
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER containers_rev_upd AFTER UPDATE ON containers WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE containers
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE items ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX items_rev ON items (rev);
CREATE TRIGGER items_rev_ins AFTER INSERT ON items BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE items
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER items_rev_upd AFTER UPDATE ON items WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE items
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE time_entries ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX time_entries_rev ON time_entries (rev);
CREATE TRIGGER time_entries_rev_ins AFTER INSERT ON time_entries BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE time_entries
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER time_entries_rev_upd AFTER UPDATE ON time_entries WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE time_entries
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE tags ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX tags_rev ON tags (rev);
CREATE TRIGGER tags_rev_ins AFTER INSERT ON tags BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE tags
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER tags_rev_upd AFTER UPDATE ON tags WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE tags
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE item_tags ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX item_tags_rev ON item_tags (rev);
CREATE TRIGGER item_tags_rev_ins AFTER INSERT ON item_tags BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE item_tags
    SET rev = (SELECT value FROM rev_counter),
        updated_at = CASE WHEN updated_at = 0
            THEN CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            ELSE updated_at END
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER item_tags_rev_upd AFTER UPDATE ON item_tags WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE item_tags
    SET rev = (SELECT value FROM rev_counter),
        updated_at = CASE WHEN updated_at = 0
            THEN CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            ELSE updated_at END
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE time_entry_tags ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX time_entry_tags_rev ON time_entry_tags (rev);
CREATE TRIGGER time_entry_tags_rev_ins AFTER INSERT ON time_entry_tags BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE time_entry_tags
    SET rev = (SELECT value FROM rev_counter),
        updated_at = CASE WHEN updated_at = 0
            THEN CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            ELSE updated_at END
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER time_entry_tags_rev_upd AFTER UPDATE ON time_entry_tags WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE time_entry_tags
    SET rev = (SELECT value FROM rev_counter),
        updated_at = CASE WHEN updated_at = 0
            THEN CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            ELSE updated_at END
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE checklists ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX checklists_rev ON checklists (rev);
CREATE TRIGGER checklists_rev_ins AFTER INSERT ON checklists BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE checklists
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER checklists_rev_upd AFTER UPDATE ON checklists WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE checklists
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE checklist_items ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX checklist_items_rev ON checklist_items (rev);
CREATE TRIGGER checklist_items_rev_ins AFTER INSERT ON checklist_items BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE checklist_items
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER checklist_items_rev_upd AFTER UPDATE ON checklist_items WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE checklist_items
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE field_defs ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX field_defs_rev ON field_defs (rev);
CREATE TRIGGER field_defs_rev_ins AFTER INSERT ON field_defs BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE field_defs
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER field_defs_rev_upd AFTER UPDATE ON field_defs WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE field_defs
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE field_values ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX field_values_rev ON field_values (rev);
CREATE TRIGGER field_values_rev_ins AFTER INSERT ON field_values BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE field_values
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER field_values_rev_upd AFTER UPDATE ON field_values WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE field_values
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE comments ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX comments_rev ON comments (rev);
CREATE TRIGGER comments_rev_ins AFTER INSERT ON comments BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE comments
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER comments_rev_upd AFTER UPDATE ON comments WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE comments
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

ALTER TABLE attachments ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
CREATE INDEX attachments_rev ON attachments (rev);
CREATE TRIGGER attachments_rev_ins AFTER INSERT ON attachments BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE attachments
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER attachments_rev_upd AFTER UPDATE ON attachments WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE attachments
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
