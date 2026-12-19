-- ClickUp views (list, board, calendar) per team, space, folder or list. `settings` is the
-- normalised JSON built by the importer: grouping, sorting, filters, columns and view options,
-- with custom fields as "cf:<field_defs.id>". location_id is NULL for the whole workspace.
CREATE TABLE views (
    id            TEXT PRIMARY KEY,
    clickup_id    TEXT UNIQUE,
    location_kind TEXT NOT NULL CHECK (location_kind IN ('team', 'space', 'folder', 'list')),
    location_id   TEXT REFERENCES containers (id),
    name          TEXT NOT NULL,
    type          TEXT NOT NULL CHECK (type IN ('list', 'board', 'calendar', 'other')),
    position      REAL NOT NULL DEFAULT 0,
    settings      TEXT NOT NULL DEFAULT '{}',
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    deleted_at    INTEGER,
    rev           INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX views_location ON views (location_kind, location_id);
CREATE INDEX views_rev ON views (rev);
CREATE TRIGGER views_rev_ins AFTER INSERT ON views BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE views
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER views_rev_upd AFTER UPDATE ON views WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE views
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
