-- Food: what was eaten, recipes, plans and phases.
-- The food tables sync like the rest; food_requests stays on the server. Foods, recipes and their
-- ingredients are common to everyone, and what one person thinks of a recipe is in recipe_marks.
-- What was eaten and planned is each person's own. Few constraints on
-- purpose: changing one later would rebuild the table. Dates are local days (YYYY-MM-DD).

CREATE TABLE foods (
    id          TEXT NOT NULL PRIMARY KEY,
    name        TEXT NOT NULL,
    aliases     TEXT,
    aisle       TEXT,
    staple      INTEGER NOT NULL DEFAULT 0,
    kcal        REAL,
    protein     REAL,
    carbs       REAL,
    fat         REAL,
    fibre       REAL,
    g_per_piece REAL,
    g_per_ml    REAL,
    imported_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);

-- created_by: who added it, which the server says and nobody changes.
CREATE TABLE recipes (
    id            TEXT NOT NULL PRIMARY KEY,
    created_by    TEXT REFERENCES people (id),
    title         TEXT NOT NULL,
    url           TEXT,
    own           INTEGER NOT NULL DEFAULT 0,
    slots         TEXT,
    phase         TEXT,
    portions      REAL,
    minutes       INTEGER,
    kcal          REAL,
    protein       REAL,
    carbs         REAL,
    fat           REAL,
    fibre         REAL,
    figures_basis TEXT NOT NULL DEFAULT 'unknown',
    suggestable   INTEGER NOT NULL DEFAULT 1,
    imported_at   INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);

-- hidden: this person deleted it from their meals. The others keep it.
CREATE TABLE recipe_marks (
    person_id  TEXT NOT NULL REFERENCES people (id),
    recipe_id  TEXT NOT NULL REFERENCES recipes (id),
    favourite  INTEGER NOT NULL DEFAULT 0,
    hidden     INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, recipe_id)
);

CREATE TABLE recipe_ingredients (
    id        TEXT NOT NULL PRIMARY KEY,
    recipe_id TEXT NOT NULL REFERENCES recipes (id),
    position  INTEGER NOT NULL,
    food_id   TEXT REFERENCES foods (id),
    name      TEXT NOT NULL,
    amount    REAL,
    unit      TEXT,
    grams     REAL,
    aisle     TEXT,
    staple    INTEGER NOT NULL DEFAULT 0,
    optional  INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX recipe_ingredients_recipe ON recipe_ingredients (recipe_id);

CREATE TABLE food_phases (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    kind       TEXT NOT NULL,
    start_date TEXT NOT NULL,
    days       INTEGER NOT NULL,
    kcal       REAL,
    protein    REAL,
    carbs      REAL,
    fat        REAL,
    fibre      REAL,
    rule       TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);

CREATE TABLE food_entries (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    date       TEXT NOT NULL,
    time       TEXT,
    slot       TEXT,
    name       TEXT NOT NULL,
    portions   REAL NOT NULL DEFAULT 1,
    kcal       REAL NOT NULL DEFAULT 0,
    protein    REAL,
    carbs      REAL,
    fat        REAL,
    fibre      REAL,
    alcohol    REAL,
    recipe_id  TEXT,
    source     TEXT NOT NULL DEFAULT 'hand',
    note       TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (recipe_id) REFERENCES recipes (id)
);
CREATE INDEX food_entries_date ON food_entries (person_id, date);

CREATE TABLE food_days (
    person_id TEXT NOT NULL REFERENCES people (id),
    id        TEXT NOT NULL,
    date      TEXT NOT NULL,
    kcal      REAL,
    protein   REAL,
    carbs     REAL,
    fat       REAL,
    fibre     REAL,
    yolo_kcal REAL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);

-- The agent's request ids, so a retried request changes nothing.
CREATE TABLE food_requests (
    person_id  TEXT NOT NULL REFERENCES people (id),
    request_id TEXT NOT NULL,
    entry_id   TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (person_id, request_id)
);

CREATE INDEX foods_rev ON foods (rev);
CREATE TRIGGER foods_rev_ins AFTER INSERT ON foods BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE foods
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER foods_rev_upd AFTER UPDATE ON foods WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE foods
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX recipes_rev ON recipes (rev);
CREATE TRIGGER recipes_rev_ins AFTER INSERT ON recipes BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recipes
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER recipes_rev_upd AFTER UPDATE ON recipes WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recipes
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX recipe_ingredients_rev ON recipe_ingredients (rev);
CREATE TRIGGER recipe_ingredients_rev_ins AFTER INSERT ON recipe_ingredients BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recipe_ingredients
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER recipe_ingredients_rev_upd AFTER UPDATE ON recipe_ingredients WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recipe_ingredients
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX recipe_marks_rev ON recipe_marks (person_id, rev);
CREATE TRIGGER recipe_marks_rev_ins AFTER INSERT ON recipe_marks BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recipe_marks
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER recipe_marks_rev_upd AFTER UPDATE ON recipe_marks WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE recipe_marks
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX food_phases_rev ON food_phases (person_id, rev);
CREATE TRIGGER food_phases_rev_ins AFTER INSERT ON food_phases BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE food_phases
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER food_phases_rev_upd AFTER UPDATE ON food_phases WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE food_phases
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX food_entries_rev ON food_entries (person_id, rev);
CREATE TRIGGER food_entries_rev_ins AFTER INSERT ON food_entries BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE food_entries
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER food_entries_rev_upd AFTER UPDATE ON food_entries WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE food_entries
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX food_days_rev ON food_days (person_id, rev);
CREATE TRIGGER food_days_rev_ins AFTER INSERT ON food_days BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE food_days
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER food_days_rev_upd AFTER UPDATE ON food_days WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE food_days
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
