-- What a finished title's rating must not change: a JSON list of "author" and "genre:<name>".
-- The owner sets it when they disliked a book but not its subject.
ALTER TABLE title_marks
ADD COLUMN taste_off TEXT CHECK (taste_off IS NULL OR json_valid(taste_off));
