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
3. **QLever fallback** (`src/qlever.js`), when taginfo has no combinations or there are several
   terms. The site runs two SPARQL queries (keys, key=value tags) against QLever's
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
| `src/app.js` | DOM wiring, URL state (`?q=…&type=…&source=…`) and rendering |
| `src/lookup.js` | Source selection: taginfo, falling back to QLever |
| `src/taginfo.js` | taginfo API v4 client and normalisation |
| `src/qlever.js` | SPARQL builder, QLever client, "% of other" totals, time limits |
| `src/parse.js` | Parses user input (terms joined by `+`/`&`, taginfo or wiki URLs) |
| `src/suggest.js` | Autocomplete logic: active term, taginfo request, inserting the pick |
| `src/autocomplete.js` | Accessible combobox UI for the search box |
| `src/table.js` | Filtering, sorting and number formatting |
| `src/cache.js` | Least-recently-used cache for results |
| `src/http.js` | `fetch` wrapper with timeouts and errors |
| `src/specials.js` | The daily specials: the pool and the date-based pick |
| `src/dishes.js` | The conveyor belt dishes and their tags |
| `scripts/check-specials.mjs` | Checks every special and dish against live data |
| `icons/` | [Pinhead](https://pinhead.ink) icons (CC0), pinned to v16.26.0, plus `gear.svg`. See `icons/README.md` |
| `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` | Site icons (the Pinhead plate on a green tile) |
| `screenshot.png` | Screenshot for the README |

## Known limits

- taginfo returns at most 999 rows per request. The site fetches one page.
- QLever's key=value list is capped at 1,000 rows. Its key list is complete.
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
