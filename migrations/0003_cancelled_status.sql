-- no-transaction
-- Widens items.status to allow 'cancelled'. SQLite cannot alter a CHECK, so items is rebuilt:
-- same columns and rows (rev included), then its indexes and rev triggers are recreated.
-- Foreign keys are switched off around the swap (impossible inside a transaction, hence the
-- directive above), and the swap is one explicit transaction. Rows are copied
-- unchanged, so no foreign key can break (the test runs foreign_key_check).
PRAGMA foreign_keys = OFF;
BEGIN;

CREATE TABLE items_new (
    id              TEXT PRIMARY KEY,
    container_id    TEXT NOT NULL REFERENCES containers (id),
    parent_item_id  TEXT REFERENCES items (id),
    name            TEXT NOT NULL,
    description     TEXT,
    description_md  TEXT,
    status          TEXT NOT NULL DEFAULT 'todo'
                    CHECK (status IN ('todo', 'in_progress', 'cancelled', 'complete')),
    source_status   TEXT,
    start_at        INTEGER,
    due_at          INTEGER,
    time_estimate_ms INTEGER,
    position        REAL NOT NULL DEFAULT 0,
    archived        INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    closed_at       INTEGER,
    done_at         INTEGER,
    clickup_id      TEXT UNIQUE,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    deleted_at      INTEGER,
    rev             INTEGER NOT NULL DEFAULT 1
);

INSERT INTO items_new (
    id, container_id, parent_item_id, name, description, description_md, status, source_status,
    start_at, due_at, time_estimate_ms, position, archived, closed_at, done_at, clickup_id,
    created_at, updated_at, deleted_at, rev
)
SELECT
    id, container_id, parent_item_id, name, description, description_md, status, source_status,
    start_at, due_at, time_estimate_ms, position, archived, closed_at, done_at, clickup_id,
    created_at, updated_at, deleted_at, rev
FROM items;

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX items_container ON items (container_id);
CREATE INDEX items_parent ON items (parent_item_id);
CREATE INDEX items_start ON items (start_at);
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

-- Rows imported before the importer mapped it keep source_status 'cancelled' but were stored as
-- 'complete'. The update runs after the rev triggers exist, so synced clients pull the change.
UPDATE items
SET status = 'cancelled', updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE lower(trim(source_status)) IN ('cancelled', 'canceled');

COMMIT;
PRAGMA foreign_keys = ON;
