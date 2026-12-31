-- A password beside the Google account of a person: either signs in to the same data. Only its
-- Argon2id hash is kept. Sign-in is on once the owner has one, also where Google is not set up.
ALTER TABLE people ADD COLUMN password_hash TEXT;

-- A session began with a Google account and ends when that is nobody's any more, or with a
-- password, and then belongs to the person.
CREATE TABLE new_login_sessions (
    token_hash BLOB PRIMARY KEY,
    email      TEXT,
    person_id  TEXT REFERENCES people (id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    CHECK ((email IS NULL) <> (person_id IS NULL))
);
INSERT INTO new_login_sessions (token_hash, email, created_at, expires_at)
SELECT token_hash, email, created_at, expires_at FROM login_sessions;
DROP TABLE login_sessions;
ALTER TABLE new_login_sessions RENAME TO login_sessions;
