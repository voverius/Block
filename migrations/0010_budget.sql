-- Budget. `expenses` holds hardware, software and other costs plus labour history: an imported
-- ClickUp labour month is kind 'labour_recorded', a user override of a month is 'labour_adjust'
-- (both dated the first of the month, `hours` optional). Amounts are integer cents. `parent_id`
-- groups the parts of a build. `budget_settings` is a keyed JSON store (id is the setting key):
-- 'labour_rate' (rates with valid_from) and 'labour_scope' (container ids whose time counts).
-- The ClickUp payload of an imported row stays in clickup_raw (kind 'task', same clickup_id).
CREATE TABLE expenses (
    id         TEXT PRIMARY KEY,
    clickup_id TEXT UNIQUE,
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    amount     INTEGER NOT NULL DEFAULT 0,
    currency   TEXT NOT NULL DEFAULT 'EUR',
    category   TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('planned', 'paid')),
    parent_id  TEXT REFERENCES expenses (id),
    notes      TEXT,
    repeat     TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'monthly', 'yearly')),
    kind       TEXT NOT NULL DEFAULT 'expense'
               CHECK (kind IN ('expense', 'labour_recorded', 'labour_adjust')),
    hours      REAL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX expenses_date ON expenses (date);
CREATE INDEX expenses_parent ON expenses (parent_id);
CREATE INDEX expenses_rev ON expenses (rev);
CREATE TRIGGER expenses_rev_ins AFTER INSERT ON expenses BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE expenses
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER expenses_rev_upd AFTER UPDATE ON expenses WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE expenses
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE TABLE budget_settings (
    id         TEXT PRIMARY KEY,
    value      TEXT NOT NULL DEFAULT 'null' CHECK (json_valid(value)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX budget_settings_rev ON budget_settings (rev);
CREATE TRIGGER budget_settings_rev_ins AFTER INSERT ON budget_settings BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE budget_settings
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER budget_settings_rev_upd AFTER UPDATE ON budget_settings WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE budget_settings
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
