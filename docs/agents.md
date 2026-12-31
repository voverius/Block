# Block for agents

How an agent, such as the daily reading run, reads and writes Block. A running Block answers with
this page at `GET /api/agent`.

- **Address**: the one Block is opened at, written as `$BLOCK` below.
- **Token**: when the server has `BLOCK_AGENT_TOKEN` set, every request under `/api/agent` needs
  `Authorization: Bearer <token>`; without it the answer is 401. The token also works where Block
  asks to sign in. Without one set, these routes are only as open as the rest of the API: sign-in
  applies, and someone who is not the owner gets 403 `owner`.
- **Whose rows**: the owner's.
- **Errors**: any status of 400 or above, with the reason in the body. Nothing was written.
- **Who writes what**: agents write titles and their facts. The queue, marks and settings belong to
  the owner. Agents can read them, and no route here changes them.

## A daily run

1. `GET /api/agent/library`: whether a search for new titles is wanted, what is missing, and what
   the owner decided since the last run.
2. Collect the catalogue as before.
3. `PUT` the whole files. Block works out what changed and writes only that, so sending the same
   file twice changes nothing.
4. `PATCH` the facts you looked up for titles listed as missing some, and
   when and how the owner read a finished book.
5. If something failed on the way, `POST` an alert instead. The owner sees it in the app.

```sh
auth="Authorization: Bearer $BLOCK_AGENT_TOKEN"
curl -sS --fail-with-body -H "$auth" "$BLOCK/api/agent/library"
curl -sS --fail-with-body -H "$auth" -X PUT --json @books.json "$BLOCK/api/agent/library/books"
curl -sS --fail-with-body -H "$auth" -X PUT --json @films.json "$BLOCK/api/agent/library/films"
curl -sS --fail-with-body -H "$auth" --json '{"message": "Goodreads is signed out"}' \
  "$BLOCK/api/agent/library/alert"
```

## Read

### `GET /api/agent/library`

| Field | Meaning |
|---|---|
| `run` | When books and films last arrived and the last search ended (ms), and the open alert |
| `discovery.requested` | `true` when the owner asked for new titles after the last search |
| `discovery.min_rating`, `min_votes`, `count` | What the search should look for |
| `titles` | How many titles each kind has in each state |
| `missing_facts` | How many unfinished titles lack `about`, `year`, `pages` or `hours` |
| `decided_since_last_run` | Titles marked `got` or `not_for_me` since books last arrived |
| `queue` | The reading queue in the owner's order |

### `GET /api/agent/library/titles`

Answers `{"total", "titles"}`. Unknown values are left out of a title. All parameters are optional:

| Parameter | Meaning |
|---|---|
| `kind` | `book`, `movie` or `show` |
| `state` | `owned`, `reading`, `want`, `unavailable`, `found`, `finished` or `dropped` |
| `missing` | Only titles that lack `about`, `year`, `pages` or `hours` |
| `q` | Words to find in the name and creators |
| `fields` | Comma separated names to return, for a short answer; `id` always comes along |
| `limit`, `offset` | 50 titles from the first by default, at most 500 |

`?kind=book&missing=about&fields=name,creators&limit=20` is a small work list.

## Write

### `PUT /api/agent/library/books` and `/films`

The complete `books.json` or `films.json`. A title that is no longer in the file leaves the library;
the owner's marks on it stay. The answer counts `received`, `added`, `changed`, `removed` and
`unchanged`. A file with under 90% of the stored titles is refused as incomplete.

- `?dry_run=true` only counts.
- `?allow_shrink=true` accepts a file that is rightly much smaller.

`books.json` is `{"catalogue": {"<shard>": {"books": [...]}}, "status": {...}}`. Only `id`, `t` and
`st` are required. In `status`, `discoveredAt` (ISO time) marks a finished search and `alert` is
shown to the owner.

| Book | Meaning | Book | Meaning |
|---|---|---|---|
| `id` | Goodreads id | `s` | Shelf number |
| `t`, `a` | Title, author | `au`, `e` | Audiobook, ebook at hand |
| `st` | The state, see below | `sr`, `sp` | Series, position |
| `g` | Genres | `sx` | Later books of it: `n`, `gr`, `lo` |
| `gr`, `n` | Rating, votes | `src` | Why it was found |
| `my` | Own stars, 1 to 5 | `ab`, `yr` | About, year |
| `ad`, `dr` | Added, read (`YYYYMMDD`) | `pg`, `hl` | Pages, hours |

`st` is `owned`, `reading`, `want`, `unavailable`, `found`, `read` or `dnf` (did not finish).

`films.json` is a list. Only `id`, `t` and `ty` are required.

| Film | Meaning | Film | Meaning |
|---|---|---|---|
| `id` | IMDb id (`tt...`) | `ad`, `dr`, `rd` | Added, rated, released (`YYYYMMDD`) |
| `t`, `ab` | Title, about | `nw` | Day new episodes arrived |
| `ty` | `m` movie, `s` show | `yr`, `yr2`, `rt` | Year, last year, minutes |
| `g`, `d` | Genres, directors | `ss` | Episodes on the drive by season |
| `gr`, `n` | Rating, votes | `sn`, `eps` | Seasons, episodes in all |
| `my` | Own rating, 1 to 10 | `sim` | Rated titles it resembles |
| `own`, `wl` | On the drive, on the watchlist | `ts` | Taste shift |
| `q` | Video quality | | |

### `PATCH /api/agent/library/facts`

`{"facts": [{"id": "1", "about": "...", "year": 1999, "pages": 320, "hours": 11.5}]}`. Only the
facts sent are changed. They last: a later file without them does not clear them. `unknown` in the
answer lists ids Block does not have.

`started_on` (`YYYY-MM-DD`) and `read_as` (`audio` or `book`) say when the owner started a book and
whether they listened to it or read it, and `price` is the price in euros from their note. Block
keeps ratings, dates and prices of the owner's notes, never their text.

### `POST /api/agent/library/alert`

`{"message": "..."}` is shown in the app until the next `books.json` arrives. The titles stay
as they are.

## Food

The routes under `/api/food` follow the same rules: the token, the owner's rows and the errors.

### `POST /api/food/log`

Logs one thing eaten or drunk. Only `request_id`, `date`, `name` and `kcal` are required, and an
unknown field is refused.

| Field | Meaning |
|---|---|
| `request_id` | A text of your own for this meal. Sent again, it logs nothing twice |
| `date`, `time` | `YYYY-MM-DD` and `HH:MM`, in the owner's time zone |
| `slot` | `breakfast`, `lunch` or `dinner`; leave it out for anything else |
| `name`, `note` | What it was, and up to 2000 characters more |
| `kcal`, `protein`, `carbs`, `fat`, `fibre`, `alcohol` | Totals eaten, grams except `kcal` |
| `portions` | How many portions the totals are, 1 by default |
| `recipe_id` | The recipe it was, an id from the day's `recipes` |

Leave out a figure you do not know; 0 says there is none. The answer is `{"created", "entry"}`, with
`created` false for a `request_id` that was logged before. Beer, wine and spirits get the app's own
name and size, but their figures are the ones you send, so take them from `drinks`.

```sh
curl -sS --fail-with-body -H "$auth" "$BLOCK/api/food/log" --json \
  '{"request_id": "note-1", "date": "2026-12-31", "slot": "lunch", "name": "Soup", "kcal": 300}'
```

### `GET /api/food/day?date=YYYY-MM-DD`

| Field | Meaning |
|---|---|
| `targets` | The day's goals for calories, protein, carbs, fat and fibre |
| `budget` | Calories for the day: `base`, `sport` that a workout added, and their `total` |
| `logged`, `unknown` | Sums so far, and the figures that some entries came without |
| `total_kcal`, `yolo_kcal` | Calories that count, and the ones of a day marked as Yolo |
| `entries` | What was logged that day |
| `drinks` | One serving of each drink, with the figures to log |
| `recipes` | `id` and `title` of the owner's recipes |
| `phase` | The diet stretch the day is in: `kind`, `day` and `days` |
