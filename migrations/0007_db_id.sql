-- Identity of this database file. Clients remember it and resync from scratch when it changes,
-- as it does when the database is replaced, whatever its rev counter says.

CREATE TABLE db_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT INTO db_meta (key, value) VALUES ('db_id', lower(hex(randomblob(16))));
