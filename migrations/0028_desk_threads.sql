-- What project threads last reported to the Desk. They report only when something changes, so
-- unlike the rest of the Desk this must outlive a restart. Times are in ms.
CREATE TABLE desk_threads (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL CHECK (json_valid(body)),
    since INTEGER NOT NULL,
    heard INTEGER NOT NULL
);
