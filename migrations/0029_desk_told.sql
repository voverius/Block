-- The Desk's questions that a notification went out for, so that a restart does not repeat them.
CREATE TABLE desk_told (
    id TEXT PRIMARY KEY,
    since TEXT NOT NULL
);
