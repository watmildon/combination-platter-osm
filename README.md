# Combination Platter

What do mappers usually tag alongside a given OpenStreetMap key or tag?

Type a key (`mascot`) or a tag (`mimics=chimney`) and get the keys and tags most often used on
the same objects, with counts and percentages, similar to taginfo's **Combinations** tab.

- **taginfo first.** Fast, and it includes "% of other" (how specific the pairing is). taginfo only
  keeps combinations for common keys and tags, though.
- **QLever fallback.** When taginfo has nothing (for example, `mimics=chimney`), the site builds the
  SPARQL query for you, runs it against QLever's `osm-planet` endpoint, and shows the query in case
  you want to edit it.

You can also force a source, filter by element type (nodes, ways or relations), and paste a
taginfo or OSM wiki URL instead of typing the tag.

It is a static site with no build step and no runtime dependencies. Both APIs allow cross-origin
requests, so the browser calls them directly.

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

The tests use a fake `fetch`, so they make no network calls.

## Layout

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page and styles |
| `src/app.js` | DOM wiring, URL state (`?q=…&type=…&source=…`) and rendering |
| `src/lookup.js` | Source selection: taginfo, falling back to QLever |
| `src/taginfo.js` | taginfo API v4 client and normalisation |
| `src/qlever.js` | SPARQL builder, QLever client and normalisation |
| `src/parse.js` | Parses user input (key, key=value, taginfo or wiki URLs) |
| `src/table.js` | Filtering, sorting and number formatting |
| `src/http.js` | `fetch` wrapper with timeouts and errors |

## Known limits

- taginfo returns at most 999 rows per request. The site fetches one page.
- QLever's key=value list is capped at 1,000 rows. Its key list is complete.
- QLever can't cheaply compute "% of other", so that column is hidden for QLever results.
- Keys with spaces or other characters that aren't allowed in an IRI are percent-encoded when
  building the SPARQL query. This hasn't been checked against how osm2rdf encodes such keys.
