-- Garmin figures, written by the server only: devices receive them
-- through pull and their pushes are refused. Days are local days (YYYY-MM-DD); an empty figure is
-- NULL, never 0.

-- The key of each person's own Garmin account. A secret: it never syncs and is never answered.
-- `through` is the last day fetched with it. `error` is why the last run brought nothing.
CREATE TABLE garmin_accounts (
    person_id TEXT NOT NULL PRIMARY KEY REFERENCES people (id),
    api_key   TEXT NOT NULL,
    added_at  INTEGER NOT NULL,
    synced_at INTEGER,
    through   TEXT,
    error     TEXT
);

CREATE TABLE garmin_days (
    person_id   TEXT NOT NULL REFERENCES people (id),
    id          TEXT NOT NULL,
    date        TEXT NOT NULL,
    steps       INTEGER,
    resting_kcal REAL,
    active_kcal REAL,
    total_kcal  REAL,
    weight_kg   REAL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    rev         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);

CREATE TABLE garmin_activities (
    person_id   TEXT NOT NULL REFERENCES people (id),
    id          TEXT NOT NULL,
    date        TEXT NOT NULL,
    type        TEXT,
    start       TEXT NOT NULL,
    seconds     REAL,
    kcal        REAL,
    distance_m  REAL,
    avg_hr      REAL,
    max_hr      REAL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    rev         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);

CREATE INDEX garmin_days_rev ON garmin_days (person_id, rev);
CREATE TRIGGER garmin_days_rev_ins AFTER INSERT ON garmin_days BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE garmin_days SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER garmin_days_rev_upd AFTER UPDATE ON garmin_days WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE garmin_days SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;

CREATE INDEX garmin_activities_rev ON garmin_activities (person_id, rev);
CREATE TRIGGER garmin_activities_rev_ins AFTER INSERT ON garmin_activities BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE garmin_activities SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER garmin_activities_rev_upd AFTER UPDATE ON garmin_activities WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE garmin_activities SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
