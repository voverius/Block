-- One database for everyone. `people` lists them, and every personal table gets a `person_id` that
-- leads its primary key and its foreign keys, so a row can only point at rows of the same person.
-- Everything already here becomes the owner's: a person with a random id and no name yet.
--
-- SQLite cannot change a primary key in place, so each table is rebuilt: copy to a temporary
-- table, drop (children first), create, copy back, and only then make the indexes and triggers,
-- so every row keeps its `rev`. Only the settings, which were one value, become a row each. All of
-- it is one transaction. `clickup_id` stays unique on its own: ClickUp is the owner's alone.
PRAGMA defer_foreign_keys = ON;

-- `email` is the address that may sign in, which only `block people` changes. `color` is what the
-- app draws the person in, unless they have a `picture`: `picture_hash` names it in every answer,
-- so the picture itself, at the end of the row, is read only to be shown.
CREATE TABLE people (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL DEFAULT '',
    email      TEXT UNIQUE COLLATE NOCASE,
    is_owner   INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1)),
    color      TEXT NOT NULL
               CHECK (color IN ('blue', 'violet', 'teal', 'rose', 'orange', 'graphite')),
    created_at INTEGER NOT NULL,
    picture_hash TEXT,
    picture    BLOB,
    CHECK ((picture IS NULL) = (picture_hash IS NULL))
);
CREATE UNIQUE INDEX people_owner ON people (is_owner) WHERE is_owner = 1;
INSERT INTO people (id, is_owner, color, created_at)
VALUES (lower(hex(randomblob(16))), 1, 'blue', CAST(strftime('%s', 'now') AS INTEGER) * 1000);

-- What each person's own database file was marked with, in the versions that had such files.
DELETE FROM db_meta WHERE key = 'person';

-- The rows, set aside.
CREATE TEMP TABLE old_containers AS SELECT * FROM main.containers ORDER BY rowid;
CREATE TEMP TABLE old_items AS SELECT * FROM main.items ORDER BY rowid;
CREATE TEMP TABLE old_time_entries AS SELECT * FROM main.time_entries ORDER BY rowid;
CREATE TEMP TABLE old_tags AS SELECT * FROM main.tags ORDER BY rowid;
CREATE TEMP TABLE old_item_tags AS SELECT * FROM main.item_tags ORDER BY rowid;
CREATE TEMP TABLE old_time_entry_tags AS SELECT * FROM main.time_entry_tags ORDER BY rowid;
CREATE TEMP TABLE old_checklists AS SELECT * FROM main.checklists ORDER BY rowid;
CREATE TEMP TABLE old_checklist_items AS SELECT * FROM main.checklist_items ORDER BY rowid;
CREATE TEMP TABLE old_field_defs AS SELECT * FROM main.field_defs ORDER BY rowid;
CREATE TEMP TABLE old_field_values AS SELECT * FROM main.field_values ORDER BY rowid;
CREATE TEMP TABLE old_comments AS SELECT * FROM main.comments ORDER BY rowid;
CREATE TEMP TABLE old_attachments AS SELECT * FROM main.attachments ORDER BY rowid;
CREATE TEMP TABLE old_recurrences AS SELECT * FROM main.recurrences ORDER BY rowid;
CREATE TEMP TABLE old_reminders AS SELECT * FROM main.reminders ORDER BY rowid;
CREATE TEMP TABLE old_statuses AS SELECT * FROM main.statuses ORDER BY rowid;
CREATE TEMP TABLE old_item_links AS SELECT * FROM main.item_links ORDER BY rowid;
CREATE TEMP TABLE old_field_locations AS SELECT * FROM main.field_locations ORDER BY rowid;
CREATE TEMP TABLE old_views AS SELECT * FROM main.views ORDER BY rowid;
CREATE TEMP TABLE old_report_cards AS SELECT * FROM main.report_cards ORDER BY rowid;
CREATE TEMP TABLE old_builds AS SELECT * FROM main.builds ORDER BY rowid;
CREATE TEMP TABLE old_expenses AS SELECT * FROM main.expenses ORDER BY rowid;
CREATE TEMP TABLE old_budget_settings AS SELECT * FROM main.budget_settings ORDER BY rowid;
CREATE TEMP TABLE old_routines AS SELECT * FROM main.routines ORDER BY rowid;
CREATE TEMP TABLE old_routine_targets AS SELECT * FROM main.routine_targets ORDER BY rowid;
CREATE TEMP TABLE old_routine_checkins AS SELECT * FROM main.routine_checkins ORDER BY rowid;
CREATE TEMP TABLE old_push_subscriptions AS SELECT * FROM main.push_subscriptions ORDER BY rowid;
CREATE TEMP TABLE old_titles AS SELECT * FROM main.titles ORDER BY rowid;
CREATE TEMP TABLE old_title_marks AS SELECT * FROM main.title_marks ORDER BY rowid;
CREATE TEMP TABLE old_library_state AS SELECT * FROM main.library_state ORDER BY rowid;

-- Children before parents.
DROP TABLE main.titles;
DROP TABLE main.title_marks;
DROP TABLE main.library_state;
DROP TABLE main.push_subscriptions;
DROP TABLE main.routine_checkins;
DROP TABLE main.routine_targets;
DROP TABLE main.routines;
DROP TABLE main.budget_settings;
DROP TABLE main.expenses;
DROP TABLE main.builds;
DROP TABLE main.report_cards;
DROP TABLE main.views;
DROP TABLE main.field_locations;
DROP TABLE main.item_links;
DROP TABLE main.statuses;
DROP TABLE main.reminders;
DROP TABLE main.recurrences;
DROP TABLE main.attachments;
DROP TABLE main.comments;
DROP TABLE main.field_values;
DROP TABLE main.field_defs;
DROP TABLE main.checklist_items;
DROP TABLE main.checklists;
DROP TABLE main.time_entry_tags;
DROP TABLE main.item_tags;
DROP TABLE main.tags;
DROP TABLE main.time_entries;
DROP TABLE main.items;
DROP TABLE main.containers;

-- The new tables, parents before children.
-- Spaces, folders and lists.
CREATE TABLE containers (
    person_id   TEXT NOT NULL REFERENCES people (id),
    id          TEXT NOT NULL,
    parent_id   TEXT,
    name        TEXT NOT NULL,
    description TEXT,
    color       TEXT,
    icon        TEXT,
    favorite    INTEGER NOT NULL DEFAULT 0,
    position    REAL NOT NULL DEFAULT 0,
    archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    hidden      INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
    source_kind TEXT CHECK (source_kind IN ('space', 'folder', 'list')),
    clickup_id  TEXT UNIQUE,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    rev         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, parent_id) REFERENCES containers (person_id, id)
);
-- Tasks.
CREATE TABLE items (
    person_id         TEXT NOT NULL REFERENCES people (id),
    id                TEXT NOT NULL,
    container_id      TEXT NOT NULL,
    parent_item_id    TEXT,
    name              TEXT NOT NULL,
    description       TEXT,
    description_md    TEXT,
    status            TEXT NOT NULL DEFAULT 'todo'
                      CHECK (status IN ('todo', 'in_progress', 'cancelled', 'complete')),
    source_status     TEXT,
    priority          INTEGER CHECK (priority IS NULL OR priority BETWEEN 1 AND 4),
    start_at          INTEGER,
    start_has_time    INTEGER NOT NULL DEFAULT 0 CHECK (start_has_time IN (0, 1)),
    due_at            INTEGER,
    due_has_time      INTEGER NOT NULL DEFAULT 0 CHECK (due_has_time IN (0, 1)),
    time_estimate_ms  INTEGER,
    points            REAL,
    position          REAL NOT NULL DEFAULT 0,
    archived          INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    closed_at         INTEGER,
    done_at           INTEGER,
    url               TEXT,
    creator           TEXT,
    assignees         TEXT,
    source_updated_at INTEGER,
    custom_item_id    INTEGER,
    clickup_id        TEXT UNIQUE,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL,
    deleted_at        INTEGER,
    rev               INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, container_id) REFERENCES containers (person_id, id),
    FOREIGN KEY (person_id, parent_item_id) REFERENCES items (person_id, id)
);
CREATE TABLE time_entries (
    person_id        TEXT NOT NULL REFERENCES people (id),
    id               TEXT NOT NULL,
    item_id          TEXT,
    start_at         INTEGER NOT NULL,
    end_at           INTEGER,
    duration_ms      INTEGER,
    description      TEXT,
    billable         INTEGER NOT NULL DEFAULT 0 CHECK (billable IN (0, 1)),
    source           TEXT,
    source_task_id   TEXT,
    source_task_name TEXT,
    clickup_id       TEXT UNIQUE,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL,
    deleted_at       INTEGER,
    rev              INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id)
);
CREATE TABLE tags (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    name       TEXT NOT NULL,
    color_fg   TEXT,
    color_bg   TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    UNIQUE (person_id, name)
);
CREATE TABLE item_tags (
    person_id  TEXT NOT NULL REFERENCES people (id),
    item_id    TEXT NOT NULL,
    tag_id     TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, item_id, tag_id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id),
    FOREIGN KEY (person_id, tag_id) REFERENCES tags (person_id, id)
);
CREATE TABLE time_entry_tags (
    person_id     TEXT NOT NULL REFERENCES people (id),
    time_entry_id TEXT NOT NULL,
    tag_id        TEXT NOT NULL,
    updated_at    INTEGER NOT NULL DEFAULT 0,
    deleted_at    INTEGER,
    rev           INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, time_entry_id, tag_id),
    FOREIGN KEY (person_id, time_entry_id) REFERENCES time_entries (person_id, id),
    FOREIGN KEY (person_id, tag_id) REFERENCES tags (person_id, id)
);
CREATE TABLE checklists (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    item_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    position   REAL NOT NULL DEFAULT 0,
    clickup_id TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id)
);
CREATE TABLE checklist_items (
    person_id    TEXT NOT NULL REFERENCES people (id),
    id           TEXT NOT NULL,
    checklist_id TEXT NOT NULL,
    parent_id    TEXT,
    name         TEXT NOT NULL,
    resolved     INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
    position     REAL NOT NULL DEFAULT 0,
    clickup_id   TEXT UNIQUE,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, checklist_id) REFERENCES checklists (person_id, id),
    FOREIGN KEY (person_id, parent_id) REFERENCES checklist_items (person_id, id)
);
CREATE TABLE field_defs (
    person_id    TEXT NOT NULL REFERENCES people (id),
    id           TEXT NOT NULL,
    container_id TEXT,
    name         TEXT NOT NULL,
    type         TEXT NOT NULL,
    config       TEXT CHECK (config IS NULL OR json_valid(config)),
    clickup_id   TEXT UNIQUE,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, container_id) REFERENCES containers (person_id, id)
);
CREATE TABLE field_values (
    person_id    TEXT NOT NULL REFERENCES people (id),
    item_id      TEXT NOT NULL,
    field_def_id TEXT NOT NULL,
    value        TEXT CHECK (value IS NULL OR json_valid(value)),
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, item_id, field_def_id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id),
    FOREIGN KEY (person_id, field_def_id) REFERENCES field_defs (person_id, id)
);
CREATE TABLE comments (
    person_id         TEXT NOT NULL REFERENCES people (id),
    id                TEXT NOT NULL,
    item_id           TEXT NOT NULL,
    parent_comment_id TEXT,
    author            TEXT,
    text              TEXT NOT NULL DEFAULT '',
    rich              TEXT CHECK (rich IS NULL OR json_valid(rich)),
    resolved          INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
    clickup_id        TEXT UNIQUE,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL,
    deleted_at        INTEGER,
    rev               INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id),
    FOREIGN KEY (person_id, parent_comment_id) REFERENCES comments (person_id, id)
);
CREATE TABLE attachments (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    item_id    TEXT NOT NULL,
    title      TEXT,
    mime       TEXT,
    size       INTEGER,
    url        TEXT,
    clickup_id TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id)
);
CREATE TABLE recurrences (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    item_id    TEXT NOT NULL,
    rule       TEXT NOT NULL,
    anchor_at  INTEGER NOT NULL,
    generated  INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id)
);
CREATE TABLE reminders (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    item_id    TEXT,
    title      TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL CHECK (kind IN ('at', 'before_start', 'before_due')),
    at_ms      INTEGER,
    offset_ms  INTEGER NOT NULL DEFAULT 0,
    fired_at   INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id)
);
-- `clickup_id` is not unique here: lists that inherit a set repeat its ids.
CREATE TABLE statuses (
    person_id    TEXT NOT NULL REFERENCES people (id),
    id           TEXT NOT NULL,
    container_id TEXT NOT NULL,
    name         TEXT NOT NULL,
    color        TEXT,
    type         TEXT,
    position     REAL NOT NULL DEFAULT 0,
    local_edit   INTEGER NOT NULL DEFAULT 0,
    clickup_id   TEXT,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    UNIQUE (person_id, container_id, name),
    FOREIGN KEY (person_id, container_id) REFERENCES containers (person_id, id)
);
CREATE TABLE item_links (
    person_id     TEXT NOT NULL REFERENCES people (id),
    item_id       TEXT NOT NULL,
    other_item_id TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('depends_on', 'linked')),
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    deleted_at    INTEGER,
    rev           INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, item_id, other_item_id, kind),
    FOREIGN KEY (person_id, item_id) REFERENCES items (person_id, id),
    FOREIGN KEY (person_id, other_item_id) REFERENCES items (person_id, id)
);
CREATE TABLE field_locations (
    person_id    TEXT NOT NULL REFERENCES people (id),
    field_def_id TEXT NOT NULL,
    container_id TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, field_def_id, container_id),
    FOREIGN KEY (person_id, field_def_id) REFERENCES field_defs (person_id, id),
    FOREIGN KEY (person_id, container_id) REFERENCES containers (person_id, id)
);
CREATE TABLE views (
    person_id     TEXT NOT NULL REFERENCES people (id),
    id            TEXT NOT NULL,
    location_kind TEXT NOT NULL
                  CHECK (location_kind IN ('team', 'space', 'folder', 'list')),
    location_id   TEXT,
    name          TEXT NOT NULL,
    type          TEXT NOT NULL CHECK (type IN ('list', 'board', 'calendar', 'other')),
    position      REAL NOT NULL DEFAULT 0,
    settings      TEXT NOT NULL DEFAULT '{}',
    clickup_id    TEXT UNIQUE,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    deleted_at    INTEGER,
    rev           INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, location_id) REFERENCES containers (person_id, id)
);
CREATE TABLE report_cards (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    title      TEXT NOT NULL DEFAULT '',
    position   REAL NOT NULL DEFAULT 0,
    config     TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
CREATE TABLE builds (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    notes      TEXT,
    clickup_id TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
CREATE TABLE expenses (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    build_id   TEXT,
    parent_id  TEXT,
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    amount     INTEGER NOT NULL DEFAULT 0,
    currency   TEXT NOT NULL DEFAULT 'EUR',
    category   TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('planned', 'paid')),
    notes      TEXT,
    repeat     TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'monthly', 'yearly')),
    kind       TEXT NOT NULL DEFAULT 'expense'
               CHECK (kind IN ('expense', 'labour_recorded', 'labour_adjust')),
    hours      REAL,
    due        TEXT
               CHECK (due IS NULL OR due GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    series_id  TEXT,
    period     TEXT
               CHECK (period IS NULL OR period GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
    state      TEXT CHECK (state IS NULL OR state IN ('skipped', 'superseded')),
    paid_on    TEXT
               CHECK (paid_on IS NULL
                      OR paid_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    provenance TEXT,
    clickup_id TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, build_id) REFERENCES builds (person_id, id),
    FOREIGN KEY (person_id, parent_id) REFERENCES expenses (person_id, id)
);
CREATE TABLE budget_settings (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    value      TEXT NOT NULL DEFAULT 'null' CHECK (json_valid(value)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
-- What a person chose in the app, one row for each choice. A row that is not there means the
-- app's own default.
CREATE TABLE settings (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    value      TEXT NOT NULL CHECK (json_valid(value)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
CREATE TABLE routines (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    position   REAL NOT NULL DEFAULT 0,
    started_on TEXT NOT NULL
               CHECK (started_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    pauses     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pauses)),
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
CREATE TABLE routine_targets (
    person_id      TEXT NOT NULL REFERENCES people (id),
    routine_id     TEXT NOT NULL,
    effective_from TEXT NOT NULL
                   CHECK (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    mode           TEXT NOT NULL CHECK (mode IN ('scheduled', 'weekly')),
    per_week       INTEGER CHECK (per_week IS NULL OR per_week BETWEEN 1 AND 7),
    weekdays       INTEGER NOT NULL DEFAULT 0 CHECK (weekdays BETWEEN 0 AND 127),
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    deleted_at     INTEGER,
    rev            INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, routine_id, effective_from),
    FOREIGN KEY (person_id, routine_id) REFERENCES routines (person_id, id)
);
CREATE TABLE routine_checkins (
    person_id  TEXT NOT NULL REFERENCES people (id),
    routine_id TEXT NOT NULL,
    date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    state      TEXT NOT NULL CHECK (state IN ('done', 'skipped', 'cancelled')),
    item_id    TEXT,
    source     TEXT NOT NULL DEFAULT 'manual'
               CHECK (source IN ('task', 'manual', 'import')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, routine_id, date),
    FOREIGN KEY (person_id, routine_id) REFERENCES routines (person_id, id)
);
-- One browser belongs to one person at a time, so the endpoint stays the key on its own.
CREATE TABLE push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    person_id  TEXT NOT NULL REFERENCES people (id),
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
-- A mark may outlive its title, so it has no foreign key to one.
CREATE TABLE titles (
    person_id   TEXT NOT NULL REFERENCES people (id),
    id          TEXT NOT NULL,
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
    rev         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
CREATE TABLE title_marks (
    person_id    TEXT NOT NULL REFERENCES people (id),
    title_id     TEXT NOT NULL,
    queue_pos    REAL,
    dismissed_at INTEGER,
    got_at       INTEGER,
    my_rating    REAL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER,
    rev          INTEGER NOT NULL DEFAULT 1,
    taste_off    TEXT CHECK (taste_off IS NULL OR json_valid(taste_off)),
    PRIMARY KEY (person_id, title_id)
);
CREATE TABLE library_state (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    value      TEXT NOT NULL CHECK (json_valid(value)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);

-- The rows, back in their old order.
INSERT INTO containers (
    person_id, id, parent_id, name, description, color, icon, favorite, position, archived,
    hidden, source_kind, clickup_id, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.parent_id, o.name, o.description, o.color, o.icon, o.favorite, o.position,
    o.archived, o.hidden, o.source_kind, o.clickup_id, o.created_at, o.updated_at, o.deleted_at,
    o.rev
FROM temp.old_containers o, people p ORDER BY o.rowid;
INSERT INTO items (
    person_id, id, container_id, parent_item_id, name, description, description_md, status,
    source_status, priority, start_at, start_has_time, due_at, due_has_time, time_estimate_ms,
    points, position, archived, closed_at, done_at, url, creator, assignees, source_updated_at,
    custom_item_id, clickup_id, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.container_id, o.parent_item_id, o.name, o.description, o.description_md,
    o.status, o.source_status, o.priority, o.start_at, o.start_has_time, o.due_at,
    o.due_has_time, o.time_estimate_ms, o.points, o.position, o.archived, o.closed_at,
    o.done_at, o.url, o.creator, o.assignees, o.source_updated_at, o.custom_item_id,
    o.clickup_id, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_items o, people p ORDER BY o.rowid;
INSERT INTO time_entries (
    person_id, id, item_id, start_at, end_at, duration_ms, description, billable, source,
    source_task_id, source_task_name, clickup_id, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.item_id, o.start_at, o.end_at, o.duration_ms, o.description, o.billable,
    o.source, o.source_task_id, o.source_task_name, o.clickup_id, o.created_at, o.updated_at,
    o.deleted_at, o.rev
FROM temp.old_time_entries o, people p ORDER BY o.rowid;
INSERT INTO tags (
    person_id, id, name, color_fg, color_bg, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.name, o.color_fg, o.color_bg, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_tags o, people p ORDER BY o.rowid;
INSERT INTO item_tags (
    person_id, item_id, tag_id, updated_at, deleted_at, rev
)
SELECT
    p.id, o.item_id, o.tag_id, o.updated_at, o.deleted_at, o.rev
FROM temp.old_item_tags o, people p ORDER BY o.rowid;
INSERT INTO time_entry_tags (
    person_id, time_entry_id, tag_id, updated_at, deleted_at, rev
)
SELECT
    p.id, o.time_entry_id, o.tag_id, o.updated_at, o.deleted_at, o.rev
FROM temp.old_time_entry_tags o, people p ORDER BY o.rowid;
INSERT INTO checklists (
    person_id, id, item_id, name, position, clickup_id, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.item_id, o.name, o.position, o.clickup_id, o.created_at, o.updated_at,
    o.deleted_at, o.rev
FROM temp.old_checklists o, people p ORDER BY o.rowid;
INSERT INTO checklist_items (
    person_id, id, checklist_id, parent_id, name, resolved, position, clickup_id, created_at,
    updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.checklist_id, o.parent_id, o.name, o.resolved, o.position, o.clickup_id,
    o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_checklist_items o, people p ORDER BY o.rowid;
INSERT INTO field_defs (
    person_id, id, container_id, name, type, config, clickup_id, created_at, updated_at,
    deleted_at, rev
)
SELECT
    p.id, o.id, o.container_id, o.name, o.type, o.config, o.clickup_id, o.created_at,
    o.updated_at, o.deleted_at, o.rev
FROM temp.old_field_defs o, people p ORDER BY o.rowid;
INSERT INTO field_values (
    person_id, item_id, field_def_id, value, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.item_id, o.field_def_id, o.value, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_field_values o, people p ORDER BY o.rowid;
INSERT INTO comments (
    person_id, id, item_id, parent_comment_id, author, text, rich, resolved, clickup_id,
    created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.item_id, o.parent_comment_id, o.author, o.text, o.rich, o.resolved,
    o.clickup_id, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_comments o, people p ORDER BY o.rowid;
INSERT INTO attachments (
    person_id, id, item_id, title, mime, size, url, clickup_id, created_at, updated_at,
    deleted_at, rev
)
SELECT
    p.id, o.id, o.item_id, o.title, o.mime, o.size, o.url, o.clickup_id, o.created_at,
    o.updated_at, o.deleted_at, o.rev
FROM temp.old_attachments o, people p ORDER BY o.rowid;
INSERT INTO recurrences (
    person_id, id, item_id, rule, anchor_at, generated, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.item_id, o.rule, o.anchor_at, o.generated, o.created_at, o.updated_at,
    o.deleted_at, o.rev
FROM temp.old_recurrences o, people p ORDER BY o.rowid;
INSERT INTO reminders (
    person_id, id, item_id, title, kind, at_ms, offset_ms, fired_at, created_at, updated_at,
    deleted_at, rev
)
SELECT
    p.id, o.id, o.item_id, o.title, o.kind, o.at_ms, o.offset_ms, o.fired_at, o.created_at,
    o.updated_at, o.deleted_at, o.rev
FROM temp.old_reminders o, people p ORDER BY o.rowid;
INSERT INTO statuses (
    person_id, id, container_id, name, color, type, position, local_edit, clickup_id,
    created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.container_id, o.name, o.color, o.type, o.position, o.local_edit, o.clickup_id,
    o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_statuses o, people p ORDER BY o.rowid;
INSERT INTO item_links (
    person_id, item_id, other_item_id, kind, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.item_id, o.other_item_id, o.kind, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_item_links o, people p ORDER BY o.rowid;
INSERT INTO field_locations (
    person_id, field_def_id, container_id, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.field_def_id, o.container_id, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_field_locations o, people p ORDER BY o.rowid;
INSERT INTO views (
    person_id, id, location_kind, location_id, name, type, position, settings, clickup_id,
    created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.location_kind, o.location_id, o.name, o.type, o.position, o.settings,
    o.clickup_id, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_views o, people p ORDER BY o.rowid;
INSERT INTO report_cards (
    person_id, id, title, position, config, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.title, o.position, o.config, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_report_cards o, people p ORDER BY o.rowid;
INSERT INTO builds (
    person_id, id, name, date, notes, clickup_id, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.name, o.date, o.notes, o.clickup_id, o.created_at, o.updated_at, o.deleted_at,
    o.rev
FROM temp.old_builds o, people p ORDER BY o.rowid;
INSERT INTO expenses (
    person_id, id, build_id, parent_id, date, amount, currency, category, name, status, notes,
    repeat, kind, hours, due, series_id, period, state, paid_on, provenance, clickup_id,
    created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.build_id, o.parent_id, o.date, o.amount, o.currency, o.category, o.name,
    o.status, o.notes, o.repeat, o.kind, o.hours, o.due, o.series_id, o.period, o.state,
    o.paid_on, o.provenance, o.clickup_id, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_expenses o, people p ORDER BY o.rowid;
INSERT INTO budget_settings (
    person_id, id, value, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.value, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_budget_settings o, people p WHERE o.id NOT IN ('app', 'year_list') ORDER BY o.rowid;

-- The settings were one value, `app`, which two devices overwrote for each other. Each of its
-- fields becomes a row, also one this version does not know; the two ends of the working day only
-- make sense together. All keep the time of the edit, so one still waiting on a device wins or
-- loses as it would have. The app splits a device's own copy the same way (web/src/data/db.ts).
INSERT INTO settings (person_id, id, value, created_at, updated_at, rev)
SELECT p.id, j.key, o.value -> j.fullkey, o.created_at, o.updated_at, o.rev
FROM temp.old_budget_settings o, people p, json_each(o.value) j
WHERE o.id = 'app' AND j.key NOT IN ('workStart', 'workEnd');
INSERT INTO settings (person_id, id, value, created_at, updated_at, rev)
SELECT
    p.id, 'workHours',
    json_object(
        'start', coalesce(o.value ->> '$.workStart', 420),
        'end', coalesce(o.value ->> '$.workEnd', 1080)
    ),
    o.created_at, o.updated_at, o.rev
FROM temp.old_budget_settings o, people p
WHERE o.id = 'app' AND coalesce(o.value ->> '$.workStart', o.value ->> '$.workEnd') IS NOT NULL;
INSERT INTO settings (person_id, id, value, created_at, updated_at, rev)
SELECT p.id, 'yearList', o.value, o.created_at, o.updated_at, o.rev
FROM temp.old_budget_settings o, people p
WHERE o.id = 'year_list' AND json_type(o.value) = 'text';

-- Earlier versions had these built in. An owner who already uses Block keeps them as choices of
-- their own, dated before any edit that is still waiting on a device.
INSERT INTO settings (person_id, id, value, created_at, updated_at, rev)
SELECT p.id, d.column1, d.column2, 0, 0, (SELECT value FROM rev_counter)
FROM people p, (
    VALUES ('timeZone', '"Europe/Madrid"'), ('holidays', '"malaga"'), ('yearList', '"gym"')
) d
WHERE EXISTS (SELECT 1 FROM containers)
    AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.id = d.column1);
INSERT OR REPLACE INTO budget_settings (person_id, id, value, created_at, updated_at, rev)
SELECT p.id, d.id, d.value, 0, 0, (SELECT value FROM rev_counter)
FROM people p, (
    SELECT 'labour_rate' AS id, '[{"valid_from":"2020-01-01","rate":5000}]' AS value
    UNION ALL SELECT 'budget_categories', '["Software","Hardware"]'
    UNION ALL
    SELECT 'labour_scope', json_object('container_ids', json_group_array(c.id))
    FROM containers c WHERE c.parent_id IS NULL AND c.name = 'Sabbath' AND c.deleted_at IS NULL
    HAVING COUNT(*) > 0
) d
WHERE EXISTS (SELECT 1 FROM containers)
    AND NOT EXISTS (
        SELECT 1 FROM budget_settings b WHERE b.id = d.id AND b.deleted_at IS NULL
    );
INSERT INTO routines (
    person_id, id, position, started_on, pauses, archived, created_at, updated_at, deleted_at,
    rev
)
SELECT
    p.id, o.id, o.position, o.started_on, o.pauses, o.archived, o.created_at, o.updated_at,
    o.deleted_at, o.rev
FROM temp.old_routines o, people p ORDER BY o.rowid;
INSERT INTO routine_targets (
    person_id, routine_id, effective_from, mode, per_week, weekdays, created_at, updated_at,
    deleted_at, rev
)
SELECT
    p.id, o.routine_id, o.effective_from, o.mode, o.per_week, o.weekdays, o.created_at,
    o.updated_at, o.deleted_at, o.rev
FROM temp.old_routine_targets o, people p ORDER BY o.rowid;
INSERT INTO routine_checkins (
    person_id, routine_id, date, state, item_id, source, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.routine_id, o.date, o.state, o.item_id, o.source, o.created_at, o.updated_at,
    o.deleted_at, o.rev
FROM temp.old_routine_checkins o, people p ORDER BY o.rowid;
INSERT INTO push_subscriptions (
    person_id, endpoint, p256dh, auth, created_at
)
SELECT
    p.id, o.endpoint, o.p256dh, o.auth, o.created_at
FROM temp.old_push_subscriptions o, people p ORDER BY o.rowid;
INSERT INTO titles (
    person_id, id, kind, state, name, creators, genres, year, about, rating, votes, my_rating,
    added_on, finished_on, facts, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.kind, o.state, o.name, o.creators, o.genres, o.year, o.about, o.rating, o.votes,
    o.my_rating, o.added_on, o.finished_on, o.facts, o.created_at, o.updated_at, o.deleted_at,
    o.rev
FROM temp.old_titles o, people p ORDER BY o.rowid;
INSERT INTO title_marks (
    person_id, title_id, queue_pos, dismissed_at, got_at, my_rating, created_at, updated_at,
    deleted_at, rev, taste_off
)
SELECT
    p.id, o.title_id, o.queue_pos, o.dismissed_at, o.got_at, o.my_rating, o.created_at,
    o.updated_at, o.deleted_at, o.rev, o.taste_off
FROM temp.old_title_marks o, people p ORDER BY o.rowid;
INSERT INTO library_state (
    person_id, id, value, created_at, updated_at, deleted_at, rev
)
SELECT
    p.id, o.id, o.value, o.created_at, o.updated_at, o.deleted_at, o.rev
FROM temp.old_library_state o, people p ORDER BY o.rowid;

DROP TABLE temp.old_containers;
DROP TABLE temp.old_items;
DROP TABLE temp.old_time_entries;
DROP TABLE temp.old_tags;
DROP TABLE temp.old_item_tags;
DROP TABLE temp.old_time_entry_tags;
DROP TABLE temp.old_checklists;
DROP TABLE temp.old_checklist_items;
DROP TABLE temp.old_field_defs;
DROP TABLE temp.old_field_values;
DROP TABLE temp.old_comments;
DROP TABLE temp.old_attachments;
DROP TABLE temp.old_recurrences;
DROP TABLE temp.old_reminders;
DROP TABLE temp.old_statuses;
DROP TABLE temp.old_item_links;
DROP TABLE temp.old_field_locations;
DROP TABLE temp.old_views;
DROP TABLE temp.old_report_cards;
DROP TABLE temp.old_builds;
DROP TABLE temp.old_expenses;
DROP TABLE temp.old_budget_settings;
DROP TABLE temp.old_routines;
DROP TABLE temp.old_routine_targets;
DROP TABLE temp.old_routine_checkins;
DROP TABLE temp.old_push_subscriptions;
DROP TABLE temp.old_titles;
DROP TABLE temp.old_title_marks;
DROP TABLE temp.old_library_state;

-- Indexes lead with the person, because every query names one.
CREATE INDEX containers_parent ON containers (person_id, parent_id);
CREATE INDEX containers_rev ON containers (person_id, rev);
CREATE INDEX items_container ON items (person_id, container_id);
CREATE INDEX items_parent ON items (person_id, parent_item_id);
CREATE INDEX items_start ON items (person_id, start_at);
CREATE INDEX items_rev ON items (person_id, rev);
CREATE INDEX time_entries_item ON time_entries (person_id, item_id);
CREATE INDEX time_entries_start ON time_entries (person_id, start_at);
CREATE INDEX time_entries_rev ON time_entries (person_id, rev);
CREATE INDEX tags_rev ON tags (person_id, rev);
CREATE INDEX item_tags_rev ON item_tags (person_id, rev);
CREATE INDEX time_entry_tags_rev ON time_entry_tags (person_id, rev);
CREATE INDEX checklists_item ON checklists (person_id, item_id);
CREATE INDEX checklists_rev ON checklists (person_id, rev);
CREATE INDEX checklist_items_checklist ON checklist_items (person_id, checklist_id);
CREATE INDEX checklist_items_rev ON checklist_items (person_id, rev);
CREATE INDEX field_defs_rev ON field_defs (person_id, rev);
CREATE INDEX field_values_rev ON field_values (person_id, rev);
CREATE INDEX comments_item ON comments (person_id, item_id);
CREATE INDEX comments_rev ON comments (person_id, rev);
CREATE INDEX attachments_item ON attachments (person_id, item_id);
CREATE INDEX attachments_rev ON attachments (person_id, rev);
CREATE INDEX recurrences_item ON recurrences (person_id, item_id);
CREATE INDEX recurrences_rev ON recurrences (person_id, rev);
CREATE INDEX reminders_item ON reminders (person_id, item_id);
CREATE INDEX reminders_rev ON reminders (person_id, rev);
CREATE INDEX statuses_container ON statuses (person_id, container_id);
CREATE INDEX statuses_rev ON statuses (person_id, rev);
CREATE INDEX item_links_other ON item_links (person_id, other_item_id);
CREATE INDEX item_links_rev ON item_links (person_id, rev);
CREATE INDEX field_locations_container ON field_locations (person_id, container_id);
CREATE INDEX field_locations_rev ON field_locations (person_id, rev);
CREATE INDEX views_location ON views (person_id, location_kind, location_id);
CREATE INDEX views_rev ON views (person_id, rev);
CREATE INDEX report_cards_rev ON report_cards (person_id, rev);
CREATE INDEX builds_rev ON builds (person_id, rev);
CREATE INDEX expenses_date ON expenses (person_id, date);
CREATE INDEX expenses_parent ON expenses (person_id, parent_id);
CREATE INDEX expenses_build ON expenses (person_id, build_id);
CREATE INDEX expenses_series ON expenses (person_id, series_id);
CREATE INDEX expenses_rev ON expenses (person_id, rev);
CREATE INDEX budget_settings_rev ON budget_settings (person_id, rev);
CREATE INDEX settings_rev ON settings (person_id, rev);
CREATE INDEX routines_rev ON routines (person_id, rev);
CREATE INDEX routine_targets_rev ON routine_targets (person_id, rev);
CREATE INDEX routine_checkins_rev ON routine_checkins (person_id, rev);
CREATE INDEX push_subscriptions_person ON push_subscriptions (person_id);
CREATE INDEX titles_rev ON titles (person_id, rev);
CREATE INDEX title_marks_rev ON title_marks (person_id, rev);
CREATE INDEX library_state_rev ON library_state (person_id, rev);

-- `rev` as before: one counter for the whole database, taken by every insert and update.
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
CREATE TRIGGER settings_rev_ins AFTER INSERT ON settings BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE settings SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER settings_rev_upd AFTER UPDATE ON settings WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE settings SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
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
CREATE TRIGGER routine_targets_rev_ins AFTER INSERT ON routine_targets BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routine_targets
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER routine_targets_rev_upd AFTER UPDATE ON routine_targets WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE routine_targets
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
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
