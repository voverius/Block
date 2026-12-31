-- Sports and food, round 3: what the exercise catalogue is filtered by, dish tags and weights
-- typed by hand.

ALTER TABLE exercises ADD COLUMN day TEXT NOT NULL DEFAULT 'Core';
ALTER TABLE exercises ADD COLUMN half TEXT NOT NULL DEFAULT 'Core';
ALTER TABLE exercises ADD COLUMN kit TEXT NOT NULL DEFAULT 'Other';
ALTER TABLE exercises ADD COLUMN level TEXT NOT NULL DEFAULT 'small';
-- 1 to 10 for the lifts shown first, else 0.
ALTER TABLE exercises ADD COLUMN top INTEGER NOT NULL DEFAULT 0;

-- The meal's type, then its main ingredient: a JSON list, empty for an add-on.
-- web/src/lib/mealTypes.ts and `meal_tags` in src/food.rs hold the same rule.
ALTER TABLE recipes ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
-- `imported_at` moves with `updated_at`, or the next import would take this for the owner's edit.
WITH named AS (
    SELECT person_id, id, ' ' || lower(title) || ' ' AS n, kcal, coalesce(slots, '') AS slots FROM recipes
),
read AS (
    SELECT person_id, id, n, kcal, slots,
        CASE
            WHEN n LIKE '%soup%'
            OR n LIKE '%salad%'
                THEN 'Soups & veg'
            WHEN n LIKE '%pasta%'
            OR n LIKE '%spaghetti%'
            OR n LIKE '%ramen%'
            OR n LIKE '%noodle%'
            OR n LIKE '% rice %'
            OR n LIKE '%risotto%'
            OR n LIKE '%sushi%'
            OR n LIKE '%gnocchi%'
            OR n LIKE '%lasagn%'
                THEN 'Pasta & rice'
            WHEN n LIKE '%salmon%'
            OR n LIKE '%tuna%'
            OR n LIKE '%prawn%'
            OR n LIKE '%shrimp%'
            OR n LIKE '%mahi%'
            OR n LIKE '% fish %'
            OR n LIKE '% cod %'
                THEN 'Fish'
            WHEN n LIKE '%chicken%'
            OR n LIKE '%turkey%'
                THEN 'Chicken'
            WHEN n LIKE '%beef%'
            OR n LIKE '%pork%'
            OR n LIKE '%steak%'
            OR n LIKE '% lamb %'
            OR n LIKE '% ham %'
            OR n LIKE '%ragu%'
            OR n LIKE '%kebab%'
            OR n LIKE '%sausage%'
            OR n LIKE '%bacon%'
            OR n LIKE '%chorizo%'
            OR n LIKE '% fuet %'
            OR n LIKE '% meat%'
                THEN 'Meat'
            WHEN n LIKE '%veg%'
            OR n LIKE '%mushroom%'
            OR n LIKE '%potato%'
            OR n LIKE '%cabbage%'
            OR n LIKE '%chickpea%'
            OR n LIKE '%lentil%'
            OR n LIKE '% bean%'
            OR n LIKE '%tofu%'
            OR n LIKE '% peas %'
            OR n LIKE '% peppers %'
            OR n LIKE '%cucumber%'
            OR n LIKE '% dhal %'
                THEN 'Soups & veg'
        END AS main,
        CASE
            WHEN n LIKE '%omelet%'
            OR n LIKE '% egg %'
            OR n LIKE '% eggs %'
            OR n LIKE '%frittata%'
            OR n LIKE '%shakshuka%'
                THEN 'Eggs'
            WHEN n LIKE '% oat%'
            OR n LIKE '%porridge%'
            OR n LIKE '%yoghurt%'
            OR n LIKE '%yogurt%'
            OR n LIKE '%granola%'
            OR n LIKE '%skyr%'
            OR n LIKE '% chia %'
                THEN 'Oats & yoghurt'
            WHEN n LIKE '%pancake%'
            OR n LIKE '%toast%'
            OR n LIKE '% bread %'
            OR n LIKE '%waffle%'
            OR n LIKE '%bagel%'
            OR n LIKE '%crepe%'
                THEN 'Bread & pancakes'
        END AS morning
    FROM named
),
typed AS (
    SELECT person_id, id, main, morning,
        CASE
            WHEN n LIKE '% cake%'
            OR n LIKE '%cheesecake%'
            OR n LIKE '%cupcake%'
            OR n LIKE '%cookie%'
            OR n LIKE '%tiramisu%'
            OR n LIKE '%mousse%'
            OR n LIKE '%jelly%'
            OR n LIKE '%dessert%'
            OR n LIKE '%slushy%'
            OR n LIKE '%brownie%'
            OR n LIKE '%pudding%'
            OR n LIKE '%ice cream%'
                THEN 'Dessert'
            WHEN (slots LIKE '%breakfast%' AND slots NOT LIKE '%lunch%' AND slots NOT LIKE '%dinner%')
            OR n LIKE '%omelet%'
            OR n LIKE '%porridge%'
            OR n LIKE '% oat%'
            OR n LIKE '% breakfast %'
            OR n LIKE '%pancake%'
            OR n LIKE '%granola%'
                THEN 'Breakfast'
            WHEN n LIKE '%soup%'
            OR n LIKE '%salad%'
            OR n LIKE '% wrap%'
            OR n LIKE '%sandwich%'
            OR n LIKE '% bowl %'
                THEN 'Lunch'
            WHEN n LIKE '% snack%'
            OR n LIKE '%hummus%'
            OR n LIKE '% jerky%'
            OR n LIKE '% dip %'
            OR n LIKE '% nuts %'
            OR n LIKE '% bites %'
            OR n LIKE '% bar %'
            OR n LIKE '% bars %'
                THEN 'Snack'
            WHEN n LIKE '% egg %'
            OR n LIKE '% eggs %'
                THEN 'Breakfast'
            WHEN kcal < 400 OR (main = 'Soups & veg' AND kcal < 500)
                THEN 'Lunch'
            ELSE 'Dinner'
        END AS type
    FROM read
),
judged AS (
    SELECT person_id, id, type, CASE type WHEN 'Breakfast' THEN morning ELSE main END AS ingredient
    FROM typed
)
UPDATE recipes
SET tags = CASE
        WHEN addon = 1 THEN '[]'
        WHEN judged.ingredient IS NULL THEN json_array(judged.type)
        ELSE json_array(judged.type, judged.ingredient)
    END,
    imported_at = CASE WHEN imported_at = updated_at THEN imported_at + 1 ELSE imported_at END,
    updated_at = updated_at + 1
FROM judged
WHERE recipes.person_id = judged.person_id AND recipes.id = judged.id;

-- 1 while the figures are still a guess.
ALTER TABLE food_entries ADD COLUMN estimated INTEGER NOT NULL DEFAULT 0;

-- Body weight typed by hand, one a day: the id is the date.
CREATE TABLE weigh_ins (
    person_id  TEXT NOT NULL REFERENCES people (id),
    id         TEXT NOT NULL,
    date       TEXT NOT NULL,
    kg         REAL NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    rev        INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (person_id, id)
);
CREATE INDEX weigh_ins_rev ON weigh_ins (person_id, rev);
CREATE TRIGGER weigh_ins_rev_ins AFTER INSERT ON weigh_ins BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE weigh_ins SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER weigh_ins_rev_upd AFTER UPDATE ON weigh_ins WHEN NEW.rev = OLD.rev BEGIN
    UPDATE rev_counter SET value = value + 1;
    UPDATE weigh_ins SET rev = (SELECT value FROM rev_counter) WHERE rowid = NEW.rowid;
END;
