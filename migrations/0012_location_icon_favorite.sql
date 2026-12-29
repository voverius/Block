-- Folders sidebar (area B): a location's chosen icon (a name from the app's icon set, NULL for
-- the default list or folder icon) and whether it is in Favorites. Both sync with the row.
ALTER TABLE containers ADD COLUMN icon TEXT;
ALTER TABLE containers ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
