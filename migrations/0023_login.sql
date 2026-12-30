-- Signed-in browsers (Google sign-in). Never synced: only the hash of each session token is kept,
-- and the rows stay on the server.
CREATE TABLE login_sessions (
    token_hash BLOB PRIMARY KEY,
    email      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
