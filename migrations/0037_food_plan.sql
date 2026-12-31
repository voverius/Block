-- The diet plan, suggestions and cooking.

-- The resting part of an activity's calories (Garmin `bmrCalories`).
ALTER TABLE garmin_activities ADD COLUMN bmr_kcal REAL;
-- A protein add-on to a day, not a meal of its own.
ALTER TABLE recipes ADD COLUMN addon INTEGER NOT NULL DEFAULT 0;
