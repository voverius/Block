-- Where the picture of a person comes from: 'google' follows their Google account, 'own' was chosen
-- or removed by them and stays as it is, and NULL never had one.
ALTER TABLE people ADD COLUMN picture_from TEXT CHECK (picture_from IN ('own', 'google'));
UPDATE people SET picture_from = 'own' WHERE picture IS NOT NULL;
