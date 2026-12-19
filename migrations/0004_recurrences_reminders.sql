-- Recurring tasks and reminders. Both sync like every other table: soft deletes, a global `rev`.

-- One row per recurring series. `id` is the series id; `item_id` is the head task that carries
-- the rule now (it changes when a completion creates the next task). Occurrence tasks get
-- deterministic ids derived from the series id and the date, so offline devices never fork.
CREATE TABLE recurrences (
    id         TEXT PRIMARY KEY,
    item_id    TEXT NOT NULL REFERENCES items (id),
    rule       TEXT NOT NULL,
    anchor_at  INTEGER NOT NULL,
    generated  INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX recurrences_item ON recurrences (item_id);
CREATE INDEX recurrences_rev ON recurrences (rev);
CREATE TRIGGER recurrences_rev_ins AFTER INSERT ON recurrences BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recurrences
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER recurrences_rev_upd AFTER UPDATE ON recurrences WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recurrences
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

-- `kind` is `at` (absolute `at_ms`), `before_start` or `before_due` (`offset_ms` before the task
-- date). `fired_at` is set once a device has shown the notification.
CREATE TABLE reminders (
    id         TEXT PRIMARY KEY,
    item_id    TEXT REFERENCES items (id),
    title      TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL CHECK (kind IN ('at', 'before_start', 'before_due')),
    at_ms      INTEGER,
    offset_ms  INTEGER NOT NULL DEFAULT 0,
    fired_at   INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX reminders_item ON reminders (item_id);
CREATE INDEX reminders_rev ON reminders (rev);
CREATE TRIGGER reminders_rev_ins AFTER INSERT ON reminders BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE reminders
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER reminders_rev_upd AFTER UPDATE ON reminders WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE reminders
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
