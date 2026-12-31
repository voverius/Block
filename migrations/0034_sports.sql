-- Sports, step 1: exercises, plans, templates and logged workouts. All tables sync like the rest,
-- keyed by the person and then the id, except the exercises: those are common to everyone, and
-- what one person thinks of one is in exercise_marks. What is shipped is src/catalogue.sql. The
-- plans in it are given to each person. A workout hangs on a task and its time entry, which is the
-- only clock.

CREATE TABLE exercises (
    id            TEXT NOT NULL PRIMARY KEY,
    movement      TEXT NOT NULL,
    name          TEXT NOT NULL,
    variant       TEXT NOT NULL,
    measure       TEXT NOT NULL,
    rest_seconds  INTEGER NOT NULL,
    weight_step   REAL NOT NULL,
    start_weight  REAL,
    image         TEXT,
    guide_url     TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1
);

-- hidden: this person deleted it from their list. The others keep it.
CREATE TABLE exercise_marks (
    person_id   TEXT NOT NULL REFERENCES people (id),
    exercise_id TEXT NOT NULL REFERENCES exercises (id),
    hidden      INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, exercise_id)
);

CREATE TABLE workout_plans (
    person_id TEXT NOT NULL REFERENCES people (id),
    id       TEXT NOT NULL,
    name     TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);

CREATE TABLE workout_templates (
    person_id TEXT NOT NULL REFERENCES people (id),
    id       TEXT NOT NULL,
    plan_id  TEXT NOT NULL,
    type     TEXT NOT NULL,
    name     TEXT NOT NULL,
    muscles  TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, plan_id) REFERENCES workout_plans (person_id, id)
);

CREATE TABLE template_exercises (
    person_id   TEXT NOT NULL REFERENCES people (id),
    id          TEXT NOT NULL,
    template_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    position    INTEGER NOT NULL,
    sets        INTEGER NOT NULL,
    reps_min    INTEGER NOT NULL,
    reps_max    INTEGER NOT NULL,
    weight      REAL,
    auto_raise  INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, template_id) REFERENCES workout_templates (person_id, id),
    FOREIGN KEY (exercise_id) REFERENCES exercises (id)
);

CREATE TABLE workouts (
    person_id     TEXT NOT NULL REFERENCES people (id),
    id            TEXT NOT NULL,
    task_id       TEXT NOT NULL,
    time_entry_id TEXT,
    template_id   TEXT,
    type          TEXT NOT NULL,
    note          TEXT,
    created_task  INTEGER NOT NULL DEFAULT 0,
    variants      TEXT,
    settings      TEXT,
    energy        INTEGER,
    tired         INTEGER,
    finished_at   INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, template_id) REFERENCES workout_templates (person_id, id)
);

CREATE TABLE workout_sets (
    person_id   TEXT NOT NULL REFERENCES people (id),
    id          TEXT NOT NULL,
    workout_id  TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    position    INTEGER NOT NULL,
    set_no      INTEGER NOT NULL,
    weight      REAL,
    reps        INTEGER,
    seconds     INTEGER,
    target      INTEGER,
    done_at     INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id),
    FOREIGN KEY (person_id, workout_id) REFERENCES workouts (person_id, id),
    FOREIGN KEY (exercise_id) REFERENCES exercises (id)
);

CREATE INDEX exercise_marks_rev ON exercise_marks (person_id, rev);
CREATE TRIGGER exercise_marks_rev_ins AFTER INSERT ON exercise_marks BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE exercise_marks
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER exercise_marks_rev_upd AFTER UPDATE ON exercise_marks WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE exercise_marks
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX exercises_rev ON exercises (rev);
CREATE TRIGGER exercises_rev_ins AFTER INSERT ON exercises BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE exercises
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER exercises_rev_upd AFTER UPDATE ON exercises WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE exercises
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX workout_plans_rev ON workout_plans (person_id, rev);
CREATE TRIGGER workout_plans_rev_ins AFTER INSERT ON workout_plans BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workout_plans
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER workout_plans_rev_upd AFTER UPDATE ON workout_plans WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workout_plans
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX workout_templates_rev ON workout_templates (person_id, rev);
CREATE TRIGGER workout_templates_rev_ins AFTER INSERT ON workout_templates BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workout_templates
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER workout_templates_rev_upd AFTER UPDATE ON workout_templates WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workout_templates
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX template_exercises_rev ON template_exercises (person_id, rev);
CREATE TRIGGER template_exercises_rev_ins AFTER INSERT ON template_exercises
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE template_exercises
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER template_exercises_rev_upd AFTER UPDATE ON template_exercises WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE template_exercises
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX workouts_rev ON workouts (person_id, rev);
CREATE TRIGGER workouts_rev_ins AFTER INSERT ON workouts BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workouts
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER workouts_rev_upd AFTER UPDATE ON workouts WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workouts
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;

CREATE INDEX workout_sets_rev ON workout_sets (person_id, rev);
CREATE TRIGGER workout_sets_rev_ins AFTER INSERT ON workout_sets BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workout_sets
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER workout_sets_rev_upd AFTER UPDATE ON workout_sets WHEN NEW.rev = OLD.rev
BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE workout_sets
    SET rev = (SELECT value FROM rev_counter)
    WHERE rowid = NEW.rowid;
END;
