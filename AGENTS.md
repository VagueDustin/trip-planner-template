# Instructions for AI agents

You are working in a template for a self-hosted trip planner: an installable web app built around
one trip. Your job, when a person asks you to "set this up for my trip", is to turn their trip
into a folder of JSON files, check it, and help them run it. You should not need to change the
app's code to do that.

Read this file first, then [docs/trip-config.md](docs/trip-config.md) (every config field) and
[docs/research-schema.md](docs/research-schema.md) (the format of an idea).

## How the repo is laid out

| Path | What |
|---|---|
| `trip/` | **The person's trip. You create and edit this.** It does not exist until you make it. |
| `examples/starter/` | A minimal valid trip (one city, one traveller, four sample ideas). Copy it to start. |
| `examples/asia/` | A complete worked example with every feature in use. Read it to see how things are written. Do not edit it: the test suite runs against it. |
| `src/`, `server/` | The app and its server. Trip-agnostic. |
| `scripts/` | Checks and data builders (below). |
| `server/private.json` | Booking codes. Never committed. See `server/private.example.json`. |

The app is built around whichever trip folder `trip-dir.mjs` picks: the `TRIP_DIR` environment
variable if set, else `trip/` if it has a `trip.json`, else the example.

## Ground rules

1. **Ask, don't assume.** Flights, dates, who is going and what is booked come from the person.
   If you don't know something, ask or leave it out. A missing field is fine; a made-up one is not.
2. **Never invent facts about places.** Opening hours, prices, addresses and coordinates must come
   from a source you actually read, listed in the idea's `sources`. Set `confidence` honestly:
   `verified` only when an official source confirms it for the trip's dates, `likely` when a
   reliable source says so, `unverified` otherwise. Coordinates must be looked up, not guessed:
   the planner measures every leg from them.
3. **Secrets stay out of the repo and out of chat.** Booking confirmation codes go in
   `server/private.json` (gitignored), entered by the person or with their say-so. The assistant's
   API key and all passwords are typed by the person into the commands below, never by you, and
   never written to a file you commit.
4. **Other people's details.** A friend's home address, phone number or exact home location does
   not belong in a repo that may be public. Use a nearby station or a neighbourhood centre for a
   stay at someone's home, and a first name or a nickname for travellers.
5. **Keep the example and the tests intact.** `npm test` must stay green. If a trip needs something
   the config cannot express, tell the person what and why before changing code.
6. **Run the checks before you say it works.** `npm run check-trip` is the bar.

## Step 1: learn the trip

Ask for what you don't have. A good first message covers:

- Where and when: each city or region, and the dates in each.
- Who: the travellers, who owns the plan, and whether everyone is together the whole time.
- Flights: number, airports, and departure and arrival date and time for each, per person.
- Stays: name, address and nights for each hotel or apartment. Which are shared.
- How they get around in each place: trains and walking, or a car.
- What is already booked or decided: tickets, tours, restaurants, with dates and times.
- What they like and don't: interests, food, pace, things to avoid, mobility or dietary needs.
- Home: city, time zone and currency (for "at home it's..." and price conversions).
- Whether they've been before and want that shown (needs their photos, see "Optional extras").
- How they want to run it: just on their own computer, or hosted so friends can sign in.

## Step 2: create the trip folder

```bash
cp -r examples/starter trip
```

Then edit `trip/trip.json`. The things that most often go wrong:

- **City ids** are short lowercase keys (`lisbon`). Every idea's id must start with its city id.
  One city id can stand for a whole region or country when the stay is in one place.
- **`offsetMin`** is the city's offset from UTC in minutes *on the trip's dates* (mind daylight
  saving). It is fixed for the whole trip.
- **Flights** use ISO times with the airport's own offset: `2027-05-14T22:00:00-04:00`. Every
  airport used must be listed in `airports`; airports on the trip need `city`, `inMin` and `outMin`.
- **Days** are worked out from each traveller's flights: no need to write them. Write a `daySets`
  list only when the days don't follow from flights (a train between cities, a late start, a day
  note). A day's `free` window is when they can explore; times past midnight run on (`26:00`).
- **Stays** need real coordinates. The planner starts and ends each day there.
- **`owner`** must be a key of `travelers`, and those keys are the usernames people sign in with.
- Cities in one country share stays: put two cities in the same `country` when people sleep in
  one and day-trip to the other.

Set `dates`, `box` and `wide` on each city so the validator can catch ideas with wrong dates or
coordinates in the wrong place.

## Step 3: tastes

Edit `trip/tastes.json`: the tags ideas will use, each with a `weight` (roughly 0 to 3: how much
this person cares), in the order the filter chips should show. Keep the tag names `food`,
`breakfast`, `snack`, `day-trip`, `rainy-day` and `free` if you use those concepts: the planner
gives them meaning. Fill in `assistant.about` (what the person likes, in plain sentences),
`assistant.trip` (how the trip works) and `assistant.people` (who is who). The in-app assistant
reads these on every question.

## Step 4: research the ideas

This is most of the work and most of the value. Write JSON files into `trip/research/`, one per
topic (`lisbon-food.json`, `lisbon-sights.json`, `sintra-day-trip.json`), each an array of items
in the shape in [docs/research-schema.md](docs/research-schema.md). That page is written as a
brief: fill in its two opening sections for this trip and follow it, or hand it to research
subagents, one topic each.

- Aim for breadth the planner can choose from: for each city, sights, food for every meal
  (tag breakfast and snack places as such), evenings, rainy-day options, and events that fall on
  the trip's dates. Twenty to forty good ideas per city-day is plenty; five well-researched ones
  beat fifty thin ones.
- Dated events get their `dates`; a place open only on listed dates sets `only_dates`.
- Write `summary`, `do` and `tips` to the reader as "you", concretely: what to order, where to
  stand, when to arrive.
- Delete the starter's `sample.json` once you have real ideas.

Run `npm run validate` as you go. It checks every file against the schema, the city boxes and the
dates, and flags duplicate ids.

## Step 5: what is already decided

Put bookings and fixed plans in `trip/plan.json`: `picks` lock an idea to a day and time, and the
planner fills the day around them. `leftOut` keeps ideas out of the automatic plan. `checkIn` adds
a reminder when online check-in opens for a flight. An empty `{}` is valid.

## Step 6: check it

```bash
npm install
npm run check-trip          # validates the research, checks trip-wide rules, builds the site
npm run dev                 # http://localhost:5173
```

Open the app at a moment during the trip with `?now=`, local to that day's city, and look at a
few days: `http://localhost:5173/?now=2027-05-16T14:00`. Check that each day starts and ends at
the right stay, flights and free windows are right, and the picks look like something the person
would want. `node scripts/shots.mjs "/?now=2027-05-16T14:00"` saves screenshots you can read.

Then ask the person to look, and adjust weights, picks and `leftOut` from what they say.

## Optional extras

All of these can be skipped; the app hides what a trip does not have.

- **Cheat sheets** (`trip/kit/<name>.json`): entry rules, transit, money, emergency numbers, each
  fact with its `source` and the date you `checked` it. Format in docs/trip-config.md. Facts
  marked `urgent` show in a "Before you fly" list.
- **Phrasebook** (`trip/kit/phrases.json`): phrases by language code and group, shown full screen
  to staff.
- **Rail routing** (`trip/rail/`): add a `rail` entry to `trip.json` and run
  `node scripts/build-rail.mjs`. Without it, train legs are drawn as straight lines.
- **Fares**: a `fare` table per city gives rough train fares between stops.
- **Google Maps pages** (`trip/gmaps.json`): a place id or search name per idea.
- **An earlier trip** from the person's photos: see the README. It stores exact locations of where
  they were, so ask before committing those files.
- **Booking codes**: `server/private.json`, shown only to the people each code belongs to.

## Step 7: host it for the group

On the person's own machine `npm run dev` is enough. To share it with friends:

```bash
docker compose up -d --build
docker compose exec trip node server/users.mjs add <username> owner    # the person types the password
docker compose exec trip node server/users.mjs add <username> viewer
```

It needs HTTPS in front (a reverse proxy or a tunnel) for install, offline use, location and
notifications. The Claude assistant is optional: the person runs
`docker compose exec trip node server/users.mjs assistant-key` and pastes their own key. Spend
caps are environment variables in `docker-compose.yml`; mention them, because the key is billed
to the person. Details in the README.

## During the trip

People change the plan in the app; that state lives on the server, not in the repo. Edit the trip
folder only for things the app cannot do: new researched ideas, a changed flight, a new stay.
Then run `npm run check-trip`, rebuild and redeploy. Idea ids are how saved pins, stars and
bookings find their idea, so never rename or reuse an id once the app is in use.

## Commands

| Command | What |
|---|---|
| `npm run check-trip [-- <folder>]` | Validate, run the trip-wide checks and build, for `trip/` or the folder given |
| `npm run validate` | Check the research files only |
| `npm run check-links` | Report dead links in the research (slow) |
| `npm run dev` | Dev server, no login, state kept in the browser |
| `npm test` | The unit tests (against the example) |
| `npm run e2e` | Browser tests against the built site and real server (against the example) |
| `npm run serve` | The real server with login on port 8080 |

## Changing the app itself

Preact, TypeScript and Vite; the server is plain Node with no framework. Trip data is imported
through the `@trip` alias only (`src/data/trip.ts`, `src/data/load.ts`, `src/lib/tags.ts` and a
few others); nothing else may name a city, a person or a date from a specific trip. New behaviour
gets a unit test next to the code. `src/trip.smoke.test.ts` holds the checks every trip must
pass; `examples/starter` must keep building, so a feature has to work when its data is absent.
