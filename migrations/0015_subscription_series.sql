-- Monthly subscription series (budget r6, points 17-18). An occurrence of a series is an expense
-- row with `series_id` and `period` (YYYY-MM, its billing month); its id is derived from both,
-- so two devices generating the same month write the same row. Deleting an occurrence soft
-- deletes the row and keeps series_id and period: that row is the suppression record.
-- `state` is NULL (counts), 'skipped' (kept amount, counts zero) or 'superseded' (an annual
-- total replaced by monthly payments: evidence only, never counted). `paid_on` is the day a
-- payment was made, NULL when unknown; `date` stays the due date. `provenance` says where a row
-- came from ('annual_split' = reconstructed from an annual total, 'extra' = a one-off charge).
-- The series itself (name, category, default amount, anchor, stop date) is a budget_settings
-- row with id 'sub:<series_id>'.
ALTER TABLE expenses ADD COLUMN series_id TEXT;
ALTER TABLE expenses ADD COLUMN period TEXT
    CHECK (period IS NULL OR period GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]');
ALTER TABLE expenses ADD COLUMN state TEXT
    CHECK (state IS NULL OR state IN ('skipped', 'superseded'));
ALTER TABLE expenses ADD COLUMN paid_on TEXT
    CHECK (paid_on IS NULL OR paid_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE expenses ADD COLUMN provenance TEXT;
CREATE INDEX expenses_series ON expenses (series_id);
