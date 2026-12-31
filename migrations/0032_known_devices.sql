-- The browsers in which someone has signed in before. Wrong passwords typed there are counted
-- apart, so a stranger who guesses at a name cannot keep its owner waiting.
CREATE TABLE known_devices (
    token_hash BLOB NOT NULL,
    person_id  TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
    seen_at    INTEGER NOT NULL,
    PRIMARY KEY (token_hash, person_id)
) WITHOUT ROWID;
