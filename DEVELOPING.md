# Developing Combination Platter

Combination Platter is a static site with no build step and no runtime dependencies: plain
HTML, CSS and ES modules. Both data sources allow cross-origin requests, so the browser calls
them directly and there is no backend.

## Run locally

ES modules don't load from `file://`, so serve the folder:

```sh
python -m http.server 8000      # or: npm run serve
# open http://localhost:8000/?q=mimics=chimney
```

## Tests

```sh
npm test                        # node --test, Node 20+
```

The tests use a fake `fetch`, so they make no network calls. `npm run check-specials` is the
one command that uses the live APIs (see [Today's specials](#todays-specials)).

## How a lookup works

1. **Parse** the input into terms (`src/parse.js`). Terms are joined with `+` or `&`. A value
   containing either character goes in double quotes: `name="A & B"`. A pasted taginfo or OSM
   wiki URL also works. The `+` is required: `highway=motorway lanes=6` is one tag whose value
   is `motorway lanes=6`. Since that's almost always a mistake, an unquoted `=` in a value
   shows a warning before anything is looked up, offering the split
   (`highway=motorway + lanes=6`) or the input as typed. Quoted values don't warn.
2. **taginfo first** (`src/taginfo.js`), for a single key or tag. It's fast and includes
   "% of other", but it only stores combinations for common keys and tags. For a key it lists
   other keys only, not their values.
3. **QLever fallback** (`src/qlever.js`), when taginfo has no combinations, there are several
   terms, or the lookup is limited to a region (see [Regions](#regions)). The site runs two SPARQL queries (keys, key=value tags) against QLever's
   `osm-planet` endpoint. The object count comes from the keys result: every match has every
   input key, so an input key's row counts the matches (but see the split values under
   [Known limits](#known-limits)). "SPARQL used" also shows a standalone count query so people
   can take all three to the QLever UI.

`src/lookup.js` makes that choice. The ⚙ settings can force one source or filter by element
type.

### The QLever queries

For `mimics=chimney`, the two queries are:

```sparql
# Keys used alongside the input
SELECT ?key ?count WHERE {
  {
    SELECT ?key (COUNT(?element) AS ?count) WHERE {
      { SELECT DISTINCT ?element WHERE {
        ?element <https://www.openstreetmap.org/wiki/Key:mimics> "chimney" .
      } }
      ?element ?key ?value .
    }
    GROUP BY ?key
  }
  FILTER(STRSTARTS(STR(?key), "https://www.openstreetmap.org/wiki/Key:"))
}
ORDER BY DESC(?count)
```

```sparql
# Tags (key=value) used alongside the input
SELECT ?key ?value ?count WHERE {
  {
    SELECT ?key ?value (COUNT(?element) AS ?count) WHERE {
      { SELECT DISTINCT ?element WHERE {
        ?element <https://www.openstreetmap.org/wiki/Key:mimics> "chimney" .
      } }
      ?element ?key ?value .
    }
    GROUP BY ?key ?value
  }
  FILTER(STRSTARTS(STR(?key), "https://www.openstreetmap.org/wiki/Key:"))
}
ORDER BY DESC(?count)
LIMIT 1000
```

The input patterns sit in the `SELECT DISTINCT ?element` subquery. Each extra term adds one more
`?element <Key:…> … .` line there. A key on its own (`mimics`) uses a variable for the value
(`?inputValue`) instead of a quoted string. The element type setting adds
`?element a <https://www.openstreetmap.org/node> .` (or `way`, `relation`).

The total is the count on the input key's row in the keys result (463 for `Key:mimics` in
December 2026). With several terms, the smallest input key row is used.

Two choices keep big inputs inside the time limit. Both were measured on qlever.dev in December
2026; the results are the same either way.

- **The key filter runs after grouping.** It drops non-tag predicates (`rdf:type`, geometry,
  metadata) using a string comparison. Run on every joined row, it took 41 of 46 seconds for
  `place` on nodes (94M rows). On the grouped rows (8.5k keys), it takes milliseconds.
- **Matching elements come from a `DISTINCT` subquery.** QLever then often reads only the part
  of its index that holds those elements. For `postal_code`, it read 2.4B rows instead of 33B,
  and the lookup finished in about 15 seconds instead of timing out. It doesn't always help:
  `amenity=bench` (all element types) still read all 33B rows and timed out. Choosing an
  element type reliably gets the faster plan: 4–8M nodes take a few seconds for the keys.

| Input | Element types | Before | After |
|---|---|---|---|
| `mimics=chimney`, `mascot`, `man_made=mast + mimics` | all | under 1s | under 1s |
| `shop=supermarket` (~500k) | all | 10.5s | 10.5s |
| `postal_code` (~1.3M) | all | timed out (90s) | 14.9s |
| `place` (~7.7M) | nodes | keys 46s | 23.6s |

### Regions

The "In" field limits a lookup to the objects inside an OSM area: a boundary relation, a
multipolygon, or a closed way such as a campus. It's kept in the URL as
`region=r2202162&region_name=France` (`w…` for a way). The name is only for display; a URL
without it shows "relation 2202162".

- **Finding the area.** Typing a place name only offers a "Search places" row. Pressing Enter,
  clicking that row, or pressing "Look up" with an unpicked name asks
  [Nominatim](https://nominatim.org/release-docs/latest/api/Search/) (`src/nominatim.js`,
  adapted from XofY). Only relations and ways that aren't streets, railways or rivers are
  offered. An OSM id (`r2202162`), `relation/2202162` or an openstreetmap.org URL works
  without a search.
- **Going easy on Nominatim.** Its usage policy forbids autocomplete, so there's no search per
  keystroke. Requests are at least a second apart, and answers are cached in `localStorage` for
  a week (the 25 most recent).
- **Always QLever.** taginfo only counts the whole planet, so a region skips it. In auto mode the
  lookup goes straight to QLever; with "taginfo only" it's refused. The 1M-object warning is
  skipped too: taginfo's planet-wide counts say little about one region.
- **No "% of other".** Its totals are planet-wide, so the column is hidden, as with an element
  type filter.

The region adds three lines to the element subquery. For `mimics=chimney` in Portugal:

```sparql
{ SELECT DISTINCT ?element WHERE {
  ?element <https://www.openstreetmap.org/wiki/Key:mimics> "chimney" .
  ?element <http://www.opengis.net/ont/geosparql#hasGeometry>/<http://www.opengis.net/ont/geosparql#asWKT> ?elementGeometry .
  <https://www.openstreetmap.org/relation/295480> <http://www.opengis.net/ont/geosparql#hasGeometry>/<http://www.opengis.net/ont/geosparql#asWKT> ?regionGeometry .
  FILTER(<http://www.opengis.net/def/function/geosparql/sfIntersects>(?regionGeometry, ?elementGeometry))
} }
```

`sfIntersects` counts a way or relation that crosses the border, as a regional extract would.
The osm-planet dataset has no precomputed "contains" triples, so QLever tests the geometries at
query time. A region usually makes a lookup faster, because QLever only needs the keys of the
matches inside it. Measured on qlever.dev in December 2026, keys query:

| Input | Region | Objects | Time |
|---|---|---|---|
| `mimics=chimney` (nodes) | Portugal | 377 | 1s |
| `amenity=bench` | Brussels | 7,770 | 1.1s (planet-wide: times out) |
| `highway=street_lamp` | Springfield, Illinois | 21,295 | 1.3s |
| `amenity` | Bronx Zoo (a closed way) | 1,112 | 1.4s |
| `highway=street_lamp` | France | 797,465 | 16s cold, 3s when cached |
| `amenity=bench` | Germany | 859,021 | 43s |

### Going easy on QLever

QLever is a shared public service, so the site keeps its load down:

- **Big inputs get a warning first.** Before asking QLever, the site gets each term's object
  count from taginfo's `/stats` (or reuses the count it already has in auto mode). If even the
  rarest term is on more than 1,000,000 objects (`QLEVER_WARN_AT` in `src/lookup.js`), it shows
  a warning with "Ask QLever anyway" (and "Show taginfo's numbers" for a single term) instead
  of running the queries. The limit was set in December 2026, before the query changes above:
  then ~500k objects took 15 seconds and ~1.3M hit the 90-second limit. Since the changes,
  ~1.3M finishes in about 15 seconds and ~3.5M (`amenity=bench`) still times out, so the limit
  could go up, especially when an element type is chosen. If taginfo can't give the counts,
  the lookup goes ahead.
- **"% of other" is fetched sparingly.** It needs a planet-wide count for every key and tag in
  the results. Key totals are one cheap query, sent when the table appears. Tag totals are
  expensive, so they're fetched only when the Tags view is open, 100 tags at a time (most
  common first), with a "load more" button. They're skipped when filtering by element type,
  because the extra type join is slow for big keys like `building` or `name`.
- **Results are cached** in memory for the visit (`src/cache.js`, the 20 most recent searches,
  including any "% of other" counts so far). Going back to a search doesn't ask again.
- **Every request carries a time limit.** QLever doesn't stop a query when the browser hangs up,
  so each request sends QLever's `timeout` parameter: 90 seconds for the results and 60 for
  "% of other" (`QLEVER_TIMEOUT_S`; qlever.dev accepts up to 300). A timeout comes back as
  HTTP 429 and is shown as "QLever gave up after N seconds".
- QLever's websocket cancel (`Query-Id` header plus `/watch/<id>`) doesn't take effect through
  qlever.dev at the moment, so it isn't used.

## Search box suggestions

The key-or-tag box suggests as you type, for the term under the caret:

- **Features**: plain words ("street lamp", "bench") are matched against the iD editor's
  presets by name and search terms, ranked by how much their tags are used. Picking one puts
  its tags in place of the words; a preset with several tags adds them all, joined with `+`.
  The count shown is the preset's rarest tag (marked `≤` when it has several tags).
- **Keys** and **values** come from taginfo: text before an `=` is matched against keys, text
  after it against that key's values.

A single word like `bench` gets both lists, features first. Text with a space only gets
features; text with `_`, `:` or `=` (it looks like a key or tag) only gets taginfo.

The presets live in `data/presets.json`, adapted from XofY's preset list. Unlike XofY's, it
keeps point-only presets, because this site counts nodes too. It's fetched the first time the
search box gets focus (about 240 kB, 58 kB compressed). To update it, bump `SCHEMA_VERSION` in
`scripts/build-presets.mjs` and run `npm run build-presets`. That downloads the schema from
jsDelivr and asks taginfo for every tag's count, 50 tags a second, which takes about a minute.

## Today's specials

The example links under the search box change every day. They're picked from a hand-curated
pool in `src/specials.js`, split into courses: one starter (everyday features), two mains (food
and drink), one side (rarer tags, often answered by QLever) and one combination platter (a
multi-tag query). The pick depends only on the UTC date, so everyone sees the same specials, and
they change at 00:00 UTC. Each course works through its whole pool before repeating.

The conveyor belt dishes at the top of the page work the same way: each one links to the tag
in `src/dishes.js`.

After editing either list, check that every entry still finds objects. This uses the live
taginfo and QLever APIs, one request at a time:

```sh
npm run check-specials
```

Keep platters to combinations with well under ~50k objects, so they load in a few seconds.

## Layout

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page and styles |
| `src/app.js` | DOM wiring, URL state (`?q=…&region=…&type=…&source=…`) and rendering |
| `src/lookup.js` | Source selection: taginfo, falling back to QLever |
| `src/taginfo.js` | taginfo API v4 client and normalisation |
| `src/qlever.js` | SPARQL builder, QLever client, "% of other" totals, time limits |
| `src/parse.js` | Parses user input (terms joined by `+`/`&`, taginfo or wiki URLs) |
| `src/region.js` | Regions: URL form, typed OSM ids, labels |
| `src/region-picker.js` | The "In" field: place search list and picking a region |
| `src/nominatim.js` | Nominatim place search, rate limit and cache |
| `src/suggest.js` | Autocomplete logic: active term, which sources to ask, inserting the pick |
| `src/autocomplete.js` | Accessible combobox UI for the search box |
| `src/presets.js` | Matches typed words against the iD presets ("street lamp" → `highway=street_lamp`) |
| `data/presets.json` | The iD presets, slimmed, with taginfo counts. Built by `npm run build-presets` |
| `src/table.js` | Filtering, sorting and number formatting |
| `src/cache.js` | Least-recently-used cache for results |
| `src/http.js` | `fetch` wrapper with timeouts and errors |
| `src/specials.js` | The daily specials: the pool and the date-based pick |
| `src/dishes.js` | The conveyor belt dishes and their tags |
| `scripts/check-specials.mjs` | Checks every special and dish against live data |
| `scripts/build-presets.mjs` | Rebuilds `data/presets.json` from id-tagging-schema and taginfo |
| `icons/` | [Pinhead](https://pinhead.ink) icons (CC0), pinned to v16.26.0, plus `gear.svg`. See `icons/README.md` |
| `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` | Site icons (the Pinhead plate on a green tile) |
| `screenshot.png` | Screenshot for the README |

## Known limits

- taginfo returns at most 999 rows per request. The site fetches one page.
- QLever's key=value list is capped at 1,000 rows. Its key list is complete.
- A big region and a common tag can still hit QLever's 90-second limit (`amenity=bench` in
  Germany took 43s). There's no warning beforehand, because there's no cheap regional count.
- Keys with spaces or other characters that aren't allowed in an IRI are percent-encoded when
  building the SPARQL query. This hasn't been checked against how osm2rdf encodes such keys.
- **QLever counts can run high for multi-valued keys.** osm2rdf stores some keys with
  `;`-separated values as one triple per value: `ref=I 35W;US 10` becomes `"I 35W"` and
  `"US 10"`. `ref` is split; `cuisine` isn't. The queries count triples (`COUNT(?element)`), so:
  - a split key's row can count more than the matching objects. For
    `highway=motorway + lanes=6`, `ref` shows 9,431 of 8,323 objects (113% "of input").
  - a lookup on a split key alone (`ref`) gets a total that runs high. With other terms, the
    total comes from the smallest input key row, so it's exact. Before the `DISTINCT`
    subquery, a split input key inflated every row: `highway=motorway + ref` showed a total of
    1,827,179 and `name` 1,152,353. Now they're 1,345,327 and 1,040,710, the true counts.
  - split keys' tag rows list each part (`ref=I 35W`), not the whole value as taginfo does.

  `COUNT(DISTINCT ?element)` instead of `COUNT(?element)` would make every row exact. It
  hasn't been adopted because the differences are small for most lookups. The planet-wide key
  totals for "% of other" count triples too.

## Deploying

Any static host works. With GitHub Pages, serve `main` from the repository root.

Script and stylesheet URLs aren't versioned, and GitHub Pages lets browsers cache files for 10
minutes. For a few minutes after a deploy, a visitor can get a mix of old and new modules, which
breaks the page if an import changed. Adding a version string to the URLs at deploy time would
prevent that.
