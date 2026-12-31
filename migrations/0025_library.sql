-- Library: books, movies and shows with the owner's marks, which replace the Recommendations page.
-- 0018 to 0024 belong to the sports and login branches.
-- `titles` holds facts and only the agent's daily run writes it. `title_marks` holds what the owner
-- decided and only the app writes it, so a run can never undo a choice. A mark may outlive its
-- title, which is why it has no foreign key.
-- `id` is the Goodreads book id or the IMDb title id (tt...).
CREATE TABLE titles (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('book', 'movie', 'show')),
    state       TEXT NOT NULL CHECK (state IN
                ('owned', 'reading', 'want', 'unavailable', 'found', 'finished', 'dropped')),
    name        TEXT NOT NULL,
    creators    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(creators)),
    genres      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(genres)),
    year        INTEGER,
    about       TEXT,
    rating      REAL,
    votes       INTEGER NOT NULL DEFAULT 0,
    my_rating   REAL,
    added_on    TEXT,
    finished_on TEXT,
    facts       TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(facts)),
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    rev         INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX titles_rev ON titles (rev);
CREATE TRIGGER titles_rev_ins AFTER INSERT ON titles BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE titles
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER titles_rev_upd AFTER UPDATE ON titles WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE titles
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

-- `queue_pos` orders the reading queue. `snoozed_at` is the number of finished books when the title
-- was snoozed. `my_rating` refines a whole Goodreads star to a half one.
CREATE TABLE title_marks (
    title_id     TEXT PRIMARY KEY,
    queue_pos    REAL,
    snoozed_at   INTEGER,
    dismissed_at INTEGER,
    got_at       INTEGER,
    my_rating    REAL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX title_marks_rev ON title_marks (rev);
CREATE TRIGGER title_marks_rev_ins AFTER INSERT ON title_marks BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE title_marks
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER title_marks_rev_upd AFTER UPDATE ON title_marks WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE title_marks
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

-- One JSON value per key: `settings` is the owner's (ranking and search), `run` is the agent's
-- (when the last run worked and what went wrong since).
CREATE TABLE library_state (
    id         TEXT PRIMARY KEY,
    value      TEXT NOT NULL CHECK (json_valid(value)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX library_state_rev ON library_state (rev);
CREATE TRIGGER library_state_rev_ins AFTER INSERT ON library_state BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE library_state
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER library_state_rev_upd AFTER UPDATE ON library_state WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE library_state
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
