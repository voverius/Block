-- Books can no longer be snoozed.
ALTER TABLE title_marks
DROP COLUMN snoozed_at;
