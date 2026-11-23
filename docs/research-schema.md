# Trip research data format

One JSON file per topic in the trip folder's `research/` (`trip/research/` for your own trip), each a JSON array of items in the shape below. The
site merges every file in that folder, so keep to this shape exactly. `npm run validate` checks
every file against this page.

This page doubles as the brief for whoever researches the ideas, a person or an AI agent: fill in
the two sections below for your own trip and hand over the whole page. What follows is the brief
used for the example trip.

## The trip (2027, times local)

| Dates | Where | Notes |
|---|---|---|
| Wed Oct 27 10:37 - Fri Oct 29 11:30 | Honolulu (HST, UTC-10) | Solo, with a rental car: a photography road trip around Oahu |
| Sat Oct 30 15:30 - Tue Nov 9 | Tokyo (JST, UTC+9) | Lands at Narita. Four friends together. Day trips OK |
| Tue Nov 9 - Sat Nov 13 17:00 | Kyoto and Osaka (JST, UTC+9) | Shinkansen from Tokyo on Nov 9, four nights in one Kyoto apartment. City `kyoto` on Nov 9, 10 and the morning of Nov 13; city `osaka` on Nov 11 and 12, by train from Kyoto. Leaves from Kansai airport on Nov 13 |
| Sat Nov 13 19:10 - Sat Nov 20 21:00 | Seoul (KST, UTC+9) | Two of the group, staying with a friend in Pyeongtaek, about 60 km south of Seoul, with a car. City `seoul` covers all of Korea |

## The traveller

No fixed plans, happy to wander. Interests, strongest first in no strict order: anime, games
(video, arcade, retro, board), photography, nature, hiking, culture exchange (talking with locals,
language exchange), themed and concept bars and cafes. Speaks very little Japanese or Korean.
Not interested in swimming or water sports: beaches are for photos. Alcohol isn't a focus: no bars
on solo days.

Food: a big fan of ramen and sushi, and wants to eat at local restaurants every day. Skip big
chains, unless the chain is a local staple found only there. Nightlife should be varied: one or
two nights at a given kind of concept bar is plenty.

Write summaries and tips to the reader as "you". Don't skip famous places because the traveller
may have seen them before; the site marks repeats automatically.

## Item shape

```json
{
  "id": "tokyo-ghibli-museum",
  "kind": "place",
  "title": "Ghibli Museum",
  "title_local": "三鷹の森ジブリ美術館",
  "city": "tokyo",
  "area": "Mitaka",
  "lat": 35.696238,
  "lon": 139.570431,
  "tags": ["anime", "culture"],
  "summary": "One or two sentences on why this fits you.",
  "tips": "Practical tips: booking, best time, what to skip, English support.",
  "price": "¥1,000 adults",
  "url": "https://www.ghibli-museum.jp/en/",
  "booking_url": "https://l-tike.com/st1/ghibli-en/sitetop",
  "hours": "10:00-18:00, closed Tuesdays",
  "duration_min": 150,
  "best_time": "morning",
  "booking": "required",
  "dates": [],
  "sources": ["https://www.ghibli-museum.jp/en/"],
  "confidence": "verified",
  "checked": "2026-10-23"
}
```

Field rules:

- `id`: unique, kebab-case, prefixed by its city id (`tokyo-`, `kyoto-`, ... in the example). Never rename one once the app is in use: saved pins and stars find their idea by id.
- `kind`: `"event"` (happens on specific dates/times) or `"place"` (go any open day).
- `city`: a key of `cities` in `trip.json` (the example has `"tokyo"`, `"kyoto"`, `"osaka"`, `"seoul"` and `"honolulu"`). Day trips use the city they leave from and set `area` (Nara and Uji from `"kyoto"`, Kobe and Himeji from `"osaka"`).
- `lat`/`lon`: decimal degrees of the venue or trailhead, 5+ decimals. Take them from the official
  site, Wikipedia/Wikidata or OpenStreetMap. Never guess; if you cannot find them use `null`.
- `tags`: any of the tags in the trip's `tastes.json`, plus `breakfast` and `snack`. The example's are
  `anime`, `games`, `photography`, `nature`, `hiking`, `culture`, `culture-exchange`, `themed-bar`, `nightlife`,
  `food`, `ramen`, `sushi`, `shopping`, `festival`, `day-trip`, `rainy-day` and `free`.
  The first tag is the item's category (its colour, and how the planner treats it). A restaurant
  starts with `food` (the planner puts `food`-first items in the day's lunch and dinner slots); add
  `ramen` or `sushi` after it when that is what it serves. A breakfast place starts `food`,
  `breakfast` and goes only in the breakfast slot (about 08:30), so its `hours` must cover the morning;
  a quick bite or sweet (taiyaki, dango, melonpan, hotteok, a depachika counter) starts `food`, `snack`
  and goes only in the afternoon snack slot.
- `theme` (optional): a kebab-case word for the concept, shared by items that are the same kind of
  night or visit, so the planner spreads them out (at most two days per theme):
  `maid-cafe`, `butler-cafe`, `game-bar`, `izakaya-alley`, `karaoke`, `jazz-bar`, `live-music`,
  `craft-beer`, `sake-bar`, `cocktail-bar`, `club`, `rooftop-bar`, `standing-bar`, `golden-gai`,
  `vampire`, `ninja` and so on. Reuse an existing theme when one fits. Paid tours with a local guide
  all use `guided-tour`, so the whole trip has at most two.
- `do` (optional): one or two sentences on what you actually do there, concrete enough to act on:
  what to order, what to shoot and from where, what to look for, how to join in. Second person.
  The timeline shows it under the stop's name; `summary` stays what the place is and why it fits you.
- `price`: short human text, in local currency, `"Free"` when free, `null` when unknown.
- `url`: the official page. `booking_url`: where to buy tickets or reserve, or `null`.
- `hours`: short text in 24-hour HH:MM: `"11:00-15:00, 18:00-22:00, closed Mondays"`. Give split
  lunch and dinner hours as two ranges, day-specific ones as `"Mon-Fri 18:00-23:00, Sat-Sun
  12:00-22:00"`, a closing time after midnight as `"18:00-02:00"`, and last orders in brackets
  `"(last order 21:30)"`. `best_time`: one of `sunrise` (be there before sunrise, for photos), `morning`, `afternoon`, `sunset`, `evening`, `night`, `any`.
- `duration_min`: typical visit length in minutes.
- `booking`: `"required"`, `"recommended"`, `"walk-in"`, or `null`.
- `dates` (events, and places with limited seasons or special days): array of
  `{"date": "2027-11-02", "start": "10:00", "end": "16:00", "note": "optional"}`. Use `null` for
  unknown start/end. Multi-day runs: one entry per day only when times differ; otherwise
  `{"date": "2027-10-31", "end_date": "2027-11-07", "start": "11:00", "end": "20:00"}`.
- `only_dates` (optional, places only): `true` when a place is open only on the listed `dates`
  (for example a museum closed for most of the stay). Without it, a place's `dates` are just
  highlights such as a special event night, and the place stays available every open day.
- `closed_dates` (optional): `["2027-11-03", ...]` for one-off closures that a weekly pattern in
  `hours` can't express.
- `advice` (optional): `true` for tips and warnings (scam advice, etiquette notes) that aren't a
  place to go. They show in Explore but are never planned into a day.
- `sources`: URLs you actually read that back the dates, prices and hours.
- `confidence`: `"verified"` (2026 details confirmed on an official or primary source),
  `"likely"` (recurring yearly event, 2026 dates not yet announced but pattern is solid, or
  details from a reliable secondary source), `"unverified"` (anything weaker). Never present a
  guess as verified.
- `checked`: the date you checked, `2026-10-23`.

Quality bar: fewer, accurate items beat many vague ones. Every event must fall inside the
traveler's dates for that city. Prefer things with English-friendly booking or that work without
booking. Note anything that sells out or needs reservations weeks ahead.
