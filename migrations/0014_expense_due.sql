-- Budget renewals (area D): a subscription payment is booked on the day it is made and notes
-- the due date it paid, so the next due date stays on the subscription's schedule when a
-- payment is early or late. NULL means the payment's own date is its due date.
ALTER TABLE expenses ADD COLUMN due TEXT
    CHECK (due IS NULL OR due GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
