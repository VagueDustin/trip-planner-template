# Trip configuration

A trip is a folder: `trip/` for your own, with two examples in `examples/` (`starter`, the minimum,
and `asia`, which uses every field: read it alongside this page). Three files are required:
`trip.json`, `plan.json` and `tastes.json`, plus at least one file in `research/`
([research-schema.md](research-schema.md)). Everything else is optional. `src/data/trip.ts` and `src/lib/tags.ts` hold the exact types.

## trip.json

| Field | What |
|---|---|
| `name`, `title`, `tagline`, `description` | The app's name ("Trip 2027"), the login page title, the line under the name on laptops, and the page description. |
| `owner` | The username whose trip is the group plan. Must be a key of `travelers`. |
| `home`, `homeTz`, `homeCurrency` | Where home is ("Seattle"), its IANA time zone and its ISO currency code. |
| `countries` | Display names by country code, for places that have several cities: `{ "JP": "Japan" }`. |
| `cities` | See below. The keys are the city ids used everywhere else, including as the prefix of idea ids. |
| `airports` | By IATA code: `name`, `tz` (IANA), and for airports on the trip `city`, `inMin` (minutes from landing until you're free in town) and `outMin` (minutes before take-off to leave for the airport). Home airports have no `city`. Only listed airports can be picked when someone enters a flight. |
| `stays` | Hotels and apartments by id: `city`, `lat`, `lon`, `label` ("Hotel"), `name`, `name_local`, `address_local`, `phone`, `check_in`, `check_out`. The id is also the key of its confirmation code in `server/private.json`. |
| `defaultBases` | Optional, by city: where people sleep when no stay covers it (a friend's place). `lat`, `lon`, `label`, `name`. |
| `daySets` | Named lists of days. A day is `{ "date", "city", "free": ["08:00", "26:00"], "note" }`, where `free` is the window you can explore (times past midnight run on, so `26:00` is 2 AM). A run of full days is `{ "from", "to", "city" }`. |
| `groupDays` | Optional: the day set that says which city the group is in, for people whose flights only say which country. Defaults to the owner's days. |
| `travelers` | See below. |
| `rail` | Optional, by network name: `box` (south, west, north, east) and `pbf` (the Geofabrik extract), for `scripts/build-rail.mjs`. |
| `history` | Optional: `{ "label": "2022" }`, the badge text for an earlier trip loaded from your photos. |
| `fallbackRates` | Exchange rates used until the first live fetch: `{ "date": "2026-10-23", "JPY": 156.8 }`, each per one unit of the home currency. |

### A city

| Field | What |
|---|---|
| `name`, `lat`, `lon` | Display name and centre. |
| `offsetMin` | Minutes from UTC, fixed for the trip. |
| `tz` | IANA zone, used for the assistant's web searches. |
| `country` | Country code. Stays and flights count across a country: on a day trip to the next city you still sleep at the same hotel. |
| `currency`, `callingCode` | ISO currency code when it isn't home's; the phone country code for tap-to-call numbers. |
| `lang`, `langName` | Language of local names and addresses ("ja", "Japanese"). Adds local-name fields to stays and picks the phrasebook. |
| `byCar` | `true` where you drive: legs are timed and routed by road. |
| `lastTrains` | `true` to show a last-trains row on late days. |
| `lastTrainHome` | When you sleep out of town: `{ "at": "22:20", "to": "Pyeongtaek", "km": 40 }`, shown on days that go further than `km` from the stay. |
| `rail` | The name of its rail network (`rail/<name>.json` in the trip folder). Cities can share one. |
| `maps` | `"naver"` where Google Maps has no walking directions (Korea): the app links Naver Map and KakaoMap. |
| `fare` | A rough train fare table. Either `{ "cur", "bands": [[[km, fare], ...], ...] }` (each list tried in order: the city subway, then longer lines) or `{ "cur", "base", "baseKm", "maxKm", "steps": [{ "to", "every", "add" }] }` (a base fare plus distance steps). |
| `dates`, `box`, `wide` | For `npm run validate`: the dates ideas here may fall on, and `[latMin, latMax, lonMin, lonMax]` boxes for ordinary ideas and for ones tagged `day-trip`. |

### A traveller

Keyed by username (what they sign in with).

| Field | What |
|---|---|
| `name` | Display name. |
| `flights` | `id`, `code`, `airline`, `from`, `to`, `depart` and `arrive` (ISO with offset), `note`. A flight with `"code": "TBD"` is a stand-in: it sets which days the trip has, but shows no times. |
| `days` | A `daySets` name. Without it, days are worked out from the flights. |
| `follows` | A `daySets` name: once they enter flights of their own, their days take its cities. |
| `stays` | Ids from `stays`, or `{ "id": "...", "check_out": "..." }` to change a field for this person. |
| `cars` | Rental cars: `id`, `city`, `airport`, `company`, `car`, `pickup`, `dropoff`, `place`, `address`, `phone`, `note`. |
| `end` | The last day when there is no flight home (someone who lives there). |
| `tbd` | A nudge shown until they enter their own details ("Add your flights ..."). |

People can also enter their own flights and stays in the app (Kit > Your trip); those are saved on
the server and layered over what is here.

## plan.json

Everything is optional; an empty object `{}` is a valid plan.

| Field | What |
|---|---|
| `picks` | Ideas locked to a day: `{ "date", "id", "start", "end", "meal", "note" }`. The planner fits the rest of the day around them. `meal` (`breakfast`, `lunch`, `snack`, `dinner`) says which meal slot it replaces. |
| `pace` | By date: `"chill"` or `"packed"`. |
| `leftOut` | Idea ids the planner never picks by itself. They stay in Explore to pin by hand. |
| `rides` | Train rides on a locked day, written as ideas with a `ride`: `{ "lat", "lon", "to", "fare": { "amount", "cur" } }` saying where they arrive. Place them with `picks`. |
| `hotelStops` | Things included at a hotel: `{ "meal", "item" }`, where the item's `stay` is the stay's `name` and its `dates` give the time. |
| `lounges` | `{ "flight", "arrive", "leave", "item" }`, shown on that flight's day. |
| `checkIn` | By flight id: `{ "hours", "where", "url" }`. Adds a timeline row and a push when online check-in opens. |

## tastes.json

| Field | What |
|---|---|
| `tags` | Your tags in the order their filter chips show: `label`, `color`, `weight` (how much the planner values it; unlisted tags count 0.5) and `chip: false` to keep one out of the filter rows. The planner gives meaning to `food`, `breakfast`, `snack`, `day-trip`, `rainy-day` and `free`, so keep those names. |
| `favourite` | Optional: `{ "label", "pattern" }`. Ideas whose title matches the pattern (a regular expression, case-insensitive) score as if starred. |
| `quickFilter` | Optional: one extra filter chip, `{ "label", "tags", "words" }`, matching any of the tags or the words (a regular expression) in the title or summary. |
| `assistant` | Text for the assistant's instructions, each a list of lines: `trip` (how the trip works), `people` (who is who), `about` (what the owner likes; the first line is a paragraph, the rest are bullets) and `notes` (anything else, such as local safety advice). |

## kit/ (optional)

One JSON file per cheat sheet, shown in the Kit tab:

```json
{
  "country": "Portugal", "city": "lisbon", "currency": "EUR",
  "sections": [
    { "id": "emergency", "title": "Emergency", "facts": [
      { "label": "Police, fire, ambulance: 112", "text": "Free from any phone.", "source": "https://...", "checked": "2027-04-30" }
    ] }
  ]
}
```

| Field | What |
|---|---|
| `country`, `city`, `currency` | The sheet's title, the city it is for, and what people pay in there. |
| `cities`, `name` | Optional: other cities that use this sheet, and a name for its tab ("Kyoto/Osaka"). |
| `base` | Optional: the `city` of another sheet. This one then shows that sheet's sections, with its own in place of the ones that share an id. |
| `sections` | `id`, `title` and `facts`. The app knows the ids `emergency`, `money`, `transit`, `last-trains`, `etiquette`, `entry` and `connectivity`, and gives each a jump tile; other ids show as plain sections. |
| A fact | `label`, `text`, `source` (a URL you read) and `checked` (the date). `urgent: true` puts it in the "Before you fly" list; `unconfirmed: true` marks it as not yet confirmed. Phone numbers in the text become tap-to-call. |

`kit/phrases.json` is the phrasebook: `{ "groups": { "basics": "Basics", "emergency": "Emergencies" }, "pt": [{ "group": "basics", "native": "Obrigado.", "roman": "", "en": "Thank you." }] }`, with one list per language code (a city's `lang` picks which opens first). The `emergency` group also shows under the emergency numbers.

## server/private.json

Not in the repo. Copy `server/private.example.json`.

| Field | What |
|---|---|
| `confirmations` | Codes by flight id, stay id or car id. The owner gets all of them. |
| `everyone` | Stay ids whose codes go to everyone signed in (a place the whole group shares). |
| `stays` | Whole stays kept out of the code: a stay plus `trips`, the usernames who see it. |
