-- Sports, round 2: what a workout was at Start, cardio added by hand or matched with Garmin, the
-- muscles of an exercise and workouts of one's own.

-- {name, group, next, slots}: an edited or deleted template never changes a past workout.
ALTER TABLE workouts ADD COLUMN snapshot TEXT;
-- Cardio: `type` is its kind, any word. `day` is the local day (YYYY-MM-DD).
ALTER TABLE workouts ADD COLUMN day TEXT;
ALTER TABLE workouts ADD COLUMN minutes REAL;
ALTER TABLE workouts ADD COLUMN distance_m REAL;
ALTER TABLE workouts ADD COLUMN kcal REAL;
ALTER TABLE workouts ADD COLUMN garmin_activity_id TEXT;
-- `manual` or `garmin`; NULL for a workout logged here.
ALTER TABLE workouts ADD COLUMN source TEXT;

-- `type` of a template is its group, any word. Own workouts are outside the rotation.
ALTER TABLE workout_templates ADD COLUMN in_rotation INTEGER NOT NULL DEFAULT 1;

-- A JSON list of plain words, the main muscle first.
ALTER TABLE exercises ADD COLUMN muscles TEXT NOT NULL DEFAULT '[]';
