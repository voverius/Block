-- Time reporting dashboard cards. They sync like every other table, so phone and desktop share
-- one dashboard. `config` is JSON: grouping levels, date range, planned column and size.
CREATE TABLE report_cards (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL DEFAULT '',
    position   REAL NOT NULL DEFAULT 0,
    config     TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX report_cards_rev ON report_cards (rev);
CREATE TRIGGER report_cards_rev_ins AFTER INSERT ON report_cards BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE report_cards
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER report_cards_rev_upd AFTER UPDATE ON report_cards WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE report_cards
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
