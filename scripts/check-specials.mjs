// Check that every "Today's specials" entry parses and finds objects.
//   npm run check-specials
// Single keys/tags are counted with taginfo (and we note whether taginfo has
// combination data, or the site will fall back to QLever). Multi-term
// platters are counted with QLever. Requests run one at a time to go easy on
// both public services.
import { COURSES } from '../src/specials.js';
import { DISHES } from '../src/dishes.js';
import { parseQuery, formatInput } from '../src/parse.js';
import { fetchJson } from '../src/http.js';
import { statsUrl, totalFromStats, combinationsUrl } from '../src/taginfo.js';
import { buildQueries, parseTotal, QLEVER_API, QLEVER_TIMEOUT_S } from '../src/qlever.js';

const SLOW_MS = 15000;

async function check(q) {
  const terms = parseQuery(q);
  const started = Date.now();
  if (terms.length === 1) {
    const [stats, combos] = await Promise.all([
      fetchJson('taginfo', statsUrl(terms[0])),
      fetchJson('taginfo', combinationsUrl(terms[0]).replace('rp=999', 'rp=1')),
    ]);
    return { total: totalFromStats(stats), source: combos.total > 0 ? 'taginfo' : 'QLever (fallback)', ms: Date.now() - started };
  }
  const json = await fetchJson('QLever', QLEVER_API, {
    timeoutMs: QLEVER_TIMEOUT_S.results * 1000 + 5000,
    init: {
      method: 'POST',
      headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query: buildQueries(terms).total, timeout: `${QLEVER_TIMEOUT_S.results}s` }).toString(),
    },
  });
  return { total: parseTotal(json), source: 'QLever', ms: Date.now() - started };
}

let problems = 0;
const groups = [...COURSES, { name: 'Conveyor belt dishes', items: DISHES.map((d) => [d.q, d.name]) }];
for (const course of groups) {
  console.log(`\n${course.name} (${course.items.length} items${typeof course.picks === 'number' ? `, ${course.picks} a day` : ''})`);
  const seen = new Set();
  for (const [q, note] of course.items) {
    let line;
    try {
      const id = formatInput(parseQuery(q));
      if (seen.has(id)) throw new Error('duplicate in this course');
      seen.add(id);
      if (!note) throw new Error('missing note');
      const { total, source, ms } = await check(q);
      const flags = [];
      if (!total) { flags.push('NO OBJECTS'); problems++; }
      if (ms > SLOW_MS) flags.push(`slow (${Math.round(ms / 1000)}s)`);
      line = `  ${flags.length ? '✖' : '✔'} ${q.padEnd(44)} ${String(total ?? '?').padStart(10)}  ${source}${flags.length ? '  ' + flags.join(', ') : ''}`;
    } catch (err) {
      problems++;
      line = `  ✖ ${q.padEnd(44)} ERROR ${err.message}`;
    }
    console.log(line);
  }
}
console.log(problems ? `\n${problems} problem(s).` : '\nAll specials are on the menu.');
process.exitCode = problems ? 1 : 0;
