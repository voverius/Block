-- Routines v1 (round 7): weekly progress over durable check-ins, attached to recurring tasks.
-- A routine's id IS the id of its recurrence series, so two devices that enable the same series
-- write the same row, and the series keeps its routine when the task is reopened or recreated.
-- `pauses` is a JSON array of {from, to} days (inclusive, `to` null while paused); past
-- check-ins are never rewritten by a pause. `started_on` is the first tracked day.
-- A weekly goal is a version: `routine_targets` holds one row per (routine, effective Monday),
-- so a change takes effect next Monday and earlier weeks keep the goal they had. `weekdays` is a
-- Monday-first bit mask (bit 0 Monday) of the required days in `scheduled` mode.
-- A check-in is the explicit outcome of one day, unique per routine and date; only 'done' earns
-- credit. Undoing one soft deletes the row. Missed, pending and off are derived, never stored.
CREATE TABLE routines (
    id         TEXT PRIMARY KEY,
    position   REAL NOT NULL DEFAULT 0,
    started_on TEXT NOT NULL CHECK (started_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    pauses     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pauses)),
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX routines_rev ON routines (rev);
CREATE TRIGGER routines_rev_ins AFTER INSERT ON routines BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routines
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER routines_rev_upd AFTER UPDATE ON routines WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routines
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE TABLE routine_targets (
    routine_id     TEXT NOT NULL REFERENCES routines (id),
    effective_from TEXT NOT NULL
                   CHECK (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    mode           TEXT NOT NULL CHECK (mode IN ('scheduled', 'weekly')),
    per_week       INTEGER CHECK (per_week IS NULL OR per_week BETWEEN 1 AND 7),
    weekdays       INTEGER NOT NULL DEFAULT 0 CHECK (weekdays BETWEEN 0 AND 127),
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    deleted_at     INTEGER,
    rev            INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (routine_id, effective_from)
);
CREATE INDEX routine_targets_rev ON routine_targets (rev);
CREATE TRIGGER routine_targets_rev_ins AFTER INSERT ON routine_targets BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routine_targets
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER routine_targets_rev_upd AFTER UPDATE ON routine_targets
WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routine_targets
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE TABLE routine_checkins (
    routine_id TEXT NOT NULL REFERENCES routines (id),
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    state      TEXT NOT NULL CHECK (state IN ('done', 'skipped', 'cancelled')),
    item_id    TEXT,
    source     TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('task', 'manual', 'import')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (routine_id, date)
);
CREATE INDEX routine_checkins_rev ON routine_checkins (rev);
CREATE TRIGGER routine_checkins_rev_ins AFTER INSERT ON routine_checkins BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routine_checkins
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER routine_checkins_rev_upd AFTER UPDATE ON routine_checkins
WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routine_checkins
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
