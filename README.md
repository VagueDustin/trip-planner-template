<div align="center">

# Trip Planner

**A self-hosted trip app your AI agent builds around your trip.**

A live day-by-day timeline, a map, a planner that fills each day from researched ideas,
shared plans for the people you travel with, and a Claude concierge that knows the itinerary.

[![CI](https://github.com/VagueDustin/trip-planner-template/actions/workflows/ci.yml/badge.svg)](https://github.com/VagueDustin/trip-planner-template/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node 26+](https://img.shields.io/badge/node-26%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Preact](https://img.shields.io/badge/Preact-10-673AB8?logo=preact&logoColor=white)](https://preactjs.com/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![PWA](https://img.shields.io/badge/PWA-installable%2C%20offline-5A0FC8?logo=pwa&logoColor=white)](#install-it-on-a-phone)
[![Agent ready](https://img.shields.io/badge/AGENTS.md-agent%20ready-FFD60A)](AGENTS.md)
[![Self-hosted](https://img.shields.io/badge/self--hosted-Docker-2496ED?logo=docker&logoColor=white)](#host-it)
[![Use this template](https://img.shields.io/badge/use%20this-template-2ea44f?logo=github)](https://github.com/VagueDustin/trip-planner-template/generate)
[![Maintenance: as is](https://img.shields.io/badge/maintenance-as%20is-lightgrey.svg)](#make-it-yours)

[Set it up with an agent](#set-it-up-with-an-agent) ·
[What's in the app](#whats-in-the-app) ·
[Try it](#try-it-first) ·
[What a trip is made of](#what-a-trip-is-made-of) ·
[Host it](#host-it) ·
[How it works](#how-it-works) ·
[Make it yours](#make-it-yours)

![The Today tab on a laptop: a live day in Tokyo with the timeline and the day's route along real rail lines](docs/img/today-laptop.png)

</div>

## Why this exists

Trip apps want you to type everything in. Spreadsheets and shared notes go stale the moment the
plan changes. This is a third option: the whole trip is a folder of JSON files, and the repo
ships with a playbook written for AI agents. You tell Claude Code (or any coding agent) about
your trip. It interviews you, researches places with sources, writes the files, proves they are
valid, and starts the app. You get a private site for your group that works offline on a phone.

Nothing about a trip lives in the app's code. The same build runs a five-day city break for one
person or a month across four countries for a group.

## Set it up with an agent

1. Click **Use this template** on GitHub (or fork or clone) to get a copy of your own, private if
   you like, and open it in your agent (Claude Code, or anything that reads `AGENTS.md`).
2. Say what you want. For example:

   > Set this up for my trip. Read AGENTS.md first. Five days in Lisbon, May 15 to 19, 2027, two
   > of us, flying from New York. We like food, viewpoints and live music, and we don't want to
   > rush. Ask me for anything you need.

3. Answer its questions: flights, where you're staying, what's already booked, what you like.
4. It creates `trip/`, researches ideas, runs the checks and starts the app. Look through a few
   days and tell it what to change.
5. When you're happy, have it help you host the app so your friends can sign in.

[AGENTS.md](AGENTS.md) is the playbook: what to ask you, how each file is written, the mistakes
that most often go wrong, and the one command that proves a trip is valid. Its rules matter as
much as its steps:

- **No invented facts.** Hours, prices and coordinates come from pages the agent actually read,
  listed as sources. Every idea carries a confidence level the app shows you.
- **No secrets in the repo.** Booking codes go in a gitignored file; you type passwords and API
  keys yourself.
- **Other people's privacy.** A friend's home is a neighbourhood, not an address.

It works for a person too, if you would rather write the files yourself.

## What's in the app

<table>
  <tr>
    <td width="25%"><img src="docs/img/today-phone.png" alt="Today on a phone: what's next, with a countdown and quick tools"></td>
    <td width="25%"><img src="docs/img/explore-phone.png" alt="Explore on a phone: search, city and tag filters over hundreds of ideas"></td>
    <td width="25%"><img src="docs/img/ask-phone.png" alt="Ask on a phone: the Claude assistant with suggested questions and a model picker"></td>
    <td width="25%"><img src="docs/img/kit-phone.png" alt="Kit on a phone: emergency numbers with tap-to-call"></td>
  </tr>
  <tr>
    <td align="center"><b>Today</b></td>
    <td align="center"><b>Explore</b></td>
    <td align="center"><b>Ask</b></td>
    <td align="center"><b>Kit</b></td>
  </tr>
</table>

| Tab | What it does |
|---|---|
| **Today** | The day's plan as a timeline with a live "now" line, a next-up countdown, sunrise and sunset, the forecast, flights, check-in reminders and a last-trains marker. Each stop says what you'll do there and why it was picked; between stops a line says how you get to the next one (walk, train or car, the time, a rough fare). **Swap** offers other options that really fit that time, **Skip** drops a stop, and Chill / Normal / Packed sets how full the day is. |
| **Explore** | Every idea, with search and filters by city, tag, neighbourhood, open now and events. **Near me now** lists what's open within a walk and **Surprise me** picks one. |
| **Ask** | A trip concierge on Claude (optional, your own API key). It knows who is asking, links ideas as cards, searches the web for anything current, and proposes changes you confirm with a tap. |
| **Map** | Every idea as a pin, today's route along real rail lines and roads, and optionally the trail of an earlier trip from your photos' GPS. **Save area** keeps the visible map for offline use. |
| **Chat** | A group chat for the trip, with location pins. |
| **Kit** | Per-country cheat sheets (entry, transit, money, emergency numbers, each fact with its source), a phrasebook with full-screen "show to staff" cards, an offline currency converter, bookings, the journal, notifications and your own flights and stays. |

Every place opens a sheet with map links, directions, the official site, hours, price, tips and
how confident the data is. Star things to push them up the plan, mark them done, add them to a
calendar (.ics), or pin them to a day.

![The Map tab on a laptop: every idea in Tokyo as a pin coloured by type, with tag filters and a list of what is in view](docs/img/map-laptop.png)

### Before you go

Until the first flight the Today tab is a countdown with your boarding passes, a "before you fly"
checklist drawn from the cheat sheets, and the bookings tracker.

<table>
  <tr>
    <td width="33%"><img src="docs/img/pretrip-phone-light.png" alt="Before the trip, in the light theme: a countdown, the cities and the flights"></td>
    <td width="33%"><img src="docs/img/starter-phone.png" alt="The starter trip: a day in Lisbon built from four sample ideas"></td>
    <td valign="top">
      <b>Left:</b> three days out, in the light theme.<br><br>
      <b>Right:</b> the same app built around the starter trip, a few days in Lisbon with four
      sample ideas and none of the optional files. The app hides what a trip does not have.
    </td>
  </tr>
</table>

### Planning together

Everyone signs in on the app's own login page.

- The **owner** changes the group plan, which every phone sees.
- **Viewers** (friends on the trip) see it and keep a plan of their own layered on top, for when
  the group splits up. They can add ideas to the group plan, send suggestions, tap "I'm in" and
  use the chat.
- Each person can enter their own flights and stays, so their days start when they land and end
  when they leave.
- Edits made offline upload when the connection comes back. A journal entry saved on two devices
  at once is merged, never dropped.
- Push notifications cover plan changes, suggestions, chat and flight check-in. The server sends
  them itself (Web Push); there is no third-party service.

### How the day gets planned

The planner is deterministic code, not a model, so the same trip always gives the same plan and it
works offline. For each day it:

1. Places what is fixed: your picks, booked stops, hotel extras, lounges and train rides.
2. Scores every other idea by your tag weights, stars, dated events, the weather, how far it is
   from where you already are, and whether you have done that kind of thing recently.
3. Fills breakfast, morning, lunch, afternoon, snack, sunset, dinner, evening and night with ideas
   that are open then and that you can get back from before the day ends.
4. Works out each leg (walk, train along real lines, or car), its time and a rough fare.

Each stop on the timeline says why it was picked.

## Try it first

Requires Node 26 or later.

```bash
git clone https://github.com/VagueDustin/trip-planner-template.git
cd trip-planner-template
npm install
npm run dev        # http://localhost:5173, no login, everything kept in the browser
```

With no `trip/` folder yet, the app runs the full example in `examples/asia`: Honolulu,
Tokyo, Kyoto, Osaka and Seoul in autumn 2027, with about 620 researched places. The trip itself is made up:
its travellers, dates, flights and stays are invented. The places are real; the four dated events
are made up and labelled as such, since real events have real dates. That trip is in the past, so open it at a moment during the trip with `?now=`,
local to that day's city:

```
http://localhost:5173/?now=2027-11-01T20:05
```

## What a trip is made of

A trip is a folder. Yours is `trip/`. [docs/trip-config.md](docs/trip-config.md) describes every
field.

| File | Required | What |
|---|:---:|---|
| `trip.json` | yes | The trip itself: its name, the cities (time offset, country, language, fares), airports, who is travelling, their flights, days and stays. |
| `plan.json` | yes | What is already decided: ideas locked to a day and time, train rides, hotel extras, airport lounges, flight check-in details, ideas to leave out. `{}` is valid. |
| `tastes.json` | yes | What you like: your tags with a weight each, a favourite that always gets a boost, a quick filter, and what the assistant should know about you and the group. |
| `research/*.json` | yes | The ideas: places and events, one file per topic. Format in [docs/research-schema.md](docs/research-schema.md), which doubles as the brief for whoever researches them. |
| `kit/*.json` | | Cheat sheets per country, and `phrases.json`. |
| `rail/*.json` | | Rail networks for routing trains on the map, built from OpenStreetMap by `scripts/build-rail.mjs`. Without one, train legs are straight lines. |
| `gmaps.json` | | An idea's Google Maps place page or search name, by idea id. |
| `visited.json`, `points.json` | | An earlier trip from your photos (below). |

Outside the folder, `server/private.json` holds booking confirmation codes and stays only some
people should see. It is never committed: copy `server/private.example.json`. The server sends
each code only to the people it belongs to.

Two examples ship with the repo:

- [`examples/starter`](examples/starter) is the smallest valid trip, and the one to copy.
- [`examples/asia`](examples/asia) uses every feature. The test suite runs against it.

### Check a trip

```bash
npm run check-trip                      # validate trip/, run the trip-wide checks, build the site
npm run check-trip -- examples/starter  # or any other trip folder
```

It checks every research file against the schema (required fields, coordinates inside the city's
box, dates inside the stay, duplicate ids), then that every traveller has days, every flight uses
a known airport, every pick names an idea that exists and every day plans, then builds the site.
`TRIP_DIR=<folder>` builds or runs the app around a different trip folder.

### An earlier trip from your photos

If you've been before, the app can mark the places you already saw and draw each day's trail.
The scripts read GPS and capture time from a folder of photos and videos (read-only), cluster them
into places per day, label them from OpenStreetMap and make small thumbnails with the metadata
stripped. They write into `trip/`:

```bash
python -m venv .venv && .venv/bin/python -m pip install exifread reverse_geocoder pillow pillow-heif
.venv/bin/python scripts/extract_gps.py trip/gps.csv /path/to/photos
.venv/bin/python scripts/cluster_places.py trip/gps.csv
.venv/bin/python scripts/osm_labels.py
.venv/bin/python scripts/make_thumbs.py
```

Then set `"history": { "label": "2022" }` in `trip/trip.json` for the badge text. These files hold
exact locations of where you were, so think before committing them to a public repository.

## Host it

`server/server.mjs` (Node, no framework) serves the build and the login, and keeps users, sessions,
the shared plan and its hourly backups as JSON files in its `DATA` folder. There is no database.
Everything except the login page needs a session.

```bash
docker compose up -d --build                          # port 8088, data in the trip-data volume
docker compose exec trip node server/users.mjs add alex owner
docker compose exec trip node server/users.mjs add sam viewer
```

Each command asks for that person's password without showing it. Usernames must match the keys
under `travelers` in `trip.json` for people to get their own trip; anyone else who signs in sees
the group's. Other commands: `passwd <name>`, `remove <name>`, `list`.

Put it behind HTTPS (a reverse proxy or a tunnel): the service worker, install to the home screen,
geolocation and push notifications all need it.

| Variable | Default | What |
|---|---|---|
| `PORT` | `8080` | Where the server listens |
| `DATA` | `/data` | Users, sessions, the shared plan, backups, push keys, the assistant key and its spend record |
| `PRIVATE` | `/data/private.json` | Booking codes (see `server/private.example.json`) |
| `PUSH_SUBJECT` | a placeholder | A contact URL or `mailto:` address the push services see. Set your own |

### Install it on a phone

Open the site in Safari or Chrome and choose **Add to Home Screen**. It opens full screen and
works offline: the app and all trip data are cached on first load, and map tiles you have looked
at stay cached. Before you fly, zoom the map to the areas you care about and tap **Save area**.
When a new version is deployed the app shows an **Update** button instead of reloading under you.
On iPhone, notifications need the app added to the Home Screen first.

### The assistant

Optional. Set a Claude API key on the server (it is never logged or sent to a browser):

```bash
docker compose exec trip node server/users.mjs assistant-key
```

or set `ANTHROPIC_API_KEY`. Each chat runs on Quick, Standard or Best (Haiku, Sonnet or Opus).
The assistant reads the plan, the ideas and who is asking, can search the web, and proposes
changes that you confirm. It cannot book or pay for anything. Spend is capped by environment
variables, checked before every call:

| Variable | Default | What |
|---|---|---|
| `ASSISTANT_TOTAL_USD` | `180` | Spend cap for the whole trip, everyone together. `0` turns the assistant off |
| `ASSISTANT_OWNER_DAY_USD` | `15` | Per owner per day |
| `ASSISTANT_VIEWER_DAY_USD` | `3` | Per friend per day |
| `ASSISTANT_TIER` | `standard` | The model new chats start on: `quick`, `standard` or `best` |
| `ASSISTANT_VIEWER_TIERS` | all three | Which models friends may pick, comma-separated |
| `ASSISTANT_EFFORT` | `low` | `low`, `medium`, `high`, `xhigh` or `max` |

The server also writes a short weather brief per city with the Quick model after each forecast
fetch; it counts toward the total cap and is skipped when the assistant is off.

## How it works

```
trip/  (or examples/...)          the trip: JSON only
   |  @trip alias, picked by trip-dir.mjs
   v
src/data/      loads and types the trip           src/lib/     planner, hours, rail routing, sync
src/views/     the tabs                           src/components/
   |  vite build                                     |  bundled into the server too
   v                                                 v
dist/          static PWA  <---- served by ---- server/server.mjs   login, shared plan, push,
                                                                    weather, assistant
```

- **Front end:** Preact, TypeScript and Vite, with MapLibre GL for maps. About 200 KB of app code
  before the map library and your trip's data. A service worker precaches everything, so it runs offline.
- **Server:** plain Node with no framework and one dependency (the Claude SDK). State is JSON
  files with hourly backups. It imports the same planner and trip data as the app, so both agree
  on what a day looks like.
- **Data sources at run time:** OpenFreeMap tiles, Open-Meteo forecasts, Frankfurter exchange
  rates, and public OSRM servers for walking and driving routes. All free and keyless.
- **Tests:** unit tests next to the code, Playwright tests against the built site on the real
  server, and a smoke test every trip folder must pass.

| Command | What |
|---|---|
| `npm run dev` | Dev server, no login, state kept in the browser |
| `npm test` | Unit tests (against the example) |
| `npm run e2e` | Browser tests against the built site and the real server |
| `npm run check-trip [-- <folder>]` | Validate, check and build a trip folder |
| `npm run validate` | Check the research files only |
| `npm run check-links` | Report dead links in the research (slow) |
| `npm run build` | Static site in `dist/` |
| `npm run serve` | The real server with login on port 8080, data in `.data/` |

## Known limits

- Temperatures are shown in °F and times in 12-hour form.
- A city has one fixed UTC offset for the whole trip (no daylight saving change mid-trip).
- Price conversion and the rough train fares are estimates, labelled as such in the app.
- The interface is English only.
- One trip per deployment.

## Make it yours

This repo is a starting point, not a product. It is published as is and is not actively
maintained: issues are turned off and pull requests are unlikely to be looked at. The intended
way to use it is to take a copy and build on it for your own trips.

- **Use this template** (or fork, or clone) and keep your copy private if your trip is.
- Change anything. The code is MIT licensed; you don't need to ask.
- If you build something others could use, publish your own copy and say what you changed.

If you do change the app, one rule keeps it a template you can reuse for the next trip: nothing
in `src/` or `server/` should name a city, a person or a date from a specific trip. Trip data
comes in through the `@trip` alias only. A feature has to work when its data is absent, so
`examples/starter` must keep building, and new behaviour gets a unit test next to the code.

```bash
npm test && npm run check-trip -- examples/starter && npm run e2e
```

## Security

The app is meant to be private to a group: everything sits behind its own login, responses are
marked private, and sign-in is rate limited. Passwords are hashed with scrypt. Booking codes and
the assistant's API key stay on the server and are only sent to the people they belong to.

It comes with no warranty and no security support. You run your own copy, so review it to the
standard your trip needs before you put it on the internet, and keep its dependencies up to date.
See [SECURITY.md](SECURITY.md).

## Credits and licence

Code: MIT, see [LICENSE](LICENSE).

- Maps: [MapLibre GL](https://maplibre.org/) with [OpenFreeMap](https://openfreemap.org/) tiles.
- The example's rail networks are derived from OpenStreetMap data, © OpenStreetMap contributors,
  under the ODbL.
- Weather: [Open-Meteo](https://open-meteo.com/). Exchange rates: [Frankfurter](https://frankfurter.dev/)
  (ECB reference rates).
- The places in `examples/asia/research/` and the facts in its cheat sheets were researched in
  October and November 2026 and are not kept up to date. Check anything before you rely on it.
