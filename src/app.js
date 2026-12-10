import { parseQuery, formatInput, formatTerm, equalsInValue, InputError } from './parse.js';
import { lookup, LargeLookupError, QLEVER_WARN_AT } from './lookup.js';
import { QLEVER_TIMEOUT_S, fetchKeyTotals, fetchTagTotals, withOtherTotals, tagRowsByCount, rowId, OTHER_TAG_LIMIT } from './qlever.js';
import { createCache } from './cache.js';
import { selectRows, formatCount, formatPercent, wikiUrl } from './table.js';
import { attachAutocomplete } from './autocomplete.js';
import { specialsFor } from './specials.js';
import { DISHES } from './dishes.js';
import { attachRegionPicker } from './region-picker.js';
import { regionParam, parseRegionParam, regionLabel, regionIri } from './region.js';

const $ = (id) => document.getElementById(id);
const form = $('search');
const els = {
  q: $('q'), region: $('region'), type: $('type'), source: $('source'),
  status: $('status'), results: $('results'), summary: $('summary'),
  filter: $('filter'), rowCount: $('row-count'), table: $('table'),
  tbody: document.querySelector('#table tbody'),
  heads: document.querySelectorAll('#table th[data-sort]'),
  sparql: $('sparql'), sparqlBody: $('sparql-body'),
};

const view = { show: 'keys', text: '', sortBy: 'count', sortDir: 'desc' };
let preferredShow = 'keys'; // the user's pick, restored after a keys-only result
let current = null;   // last successful result
let inFlight = null;  // AbortController for the running lookup
let otherInFlight = null; // AbortController for "% of other" counts on the shown result
// Finished results for this visit, keyed by query + settings. Entries keep any
// "% of other" counts fetched so far, so returning to a search costs nothing.
const results = createCache(20);
let ticker = null;

// Small DOM builder. Text always goes through textContent: OSM values are user data.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// region: null for the whole planet.
function appHref(q, region) {
  const params = new URLSearchParams({ q });
  if (region) {
    params.set('region', regionParam(region));
    if (region.name) params.set('region_name', region.name);
  }
  if (els.type.value !== 'all') params.set('type', els.type.value);
  // taginfo can't do multi-term queries, so links that add a term drop that choice.
  const multi = q.includes(' + ');
  if (els.source.value !== 'auto' && !(multi && els.source.value === 'taginfo')) params.set('source', els.source.value);
  return `?${params}`;
}

// ---------- URL state ----------

function readUrl() {
  const p = new URLSearchParams(location.search);
  els.q.value = p.get('q') ?? '';
  regionPicker.set(parseRegionParam(p.get('region'), p.get('region_name')));
  els.type.value = ['nodes', 'ways', 'relations'].includes(p.get('type')) ? p.get('type') : 'all';
  els.source.value = ['taginfo', 'qlever'].includes(p.get('source')) ? p.get('source') : 'auto';
}

function writeUrl() {
  const href = appHref(els.q.value.trim(), regionPicker.value() ?? null);
  if (href !== location.search) history.pushState(null, '', href);
}

// ---------- settings menu ----------

const settings = { toggle: $('settings-toggle'), panel: $('settings-panel'), dot: $('settings-dot') };

function setSettingsOpen(open) {
  settings.panel.hidden = !open;
  settings.toggle.setAttribute('aria-expanded', String(open));
  if (open) els.type.focus();
}

// A dot on the gear (and a fuller tooltip) when either setting isn't the default.
function updateSettingsBadge() {
  const changed = [];
  if (els.type.value !== 'all') changed.push(els.type.selectedOptions[0].text);
  if (els.source.value !== 'auto') changed.push(els.source.selectedOptions[0].text);
  settings.dot.hidden = changed.length === 0;
  settings.toggle.title = changed.length ? `Search settings (${changed.join(', ')})` : 'Search settings';
}

// ---------- status ----------

// icon: a class from style.css (e.g. 'i-tray'), shown before the message.
// actions: buttons shown after it.
function setStatus(message, { busy = false, error = false, warn = false, icon = null, actions = [] } = {}) {
  clearInterval(ticker);
  els.status.hidden = !message;
  els.status.className = `status${busy ? ' busy' : ''}${error ? ' error' : ''}${warn ? ' warn' : ''}`;
  const text = h('span', {}, message ?? '');
  els.status.replaceChildren(icon ? h('span', { class: `icon ${icon}`, 'aria-hidden': 'true' }) : '',
    actions.length ? h('div', { class: 'status-body' }, text, h('div', { class: 'status-actions' }, actions)) : text);
  if (busy) {
    const started = Date.now();
    ticker = setInterval(() => {
      const secs = Math.round((Date.now() - started) / 1000);
      if (secs >= 3) text.textContent = `${message} (${secs}s)`;
    }, 1000);
  }
}

// ---------- search ----------

// The user can wave off either warning, so later steps skip them:
// asTyped: a value with '=' in it is meant (see warnEquals).
// allowLarge: skip the "this is too big for QLever" check.
async function run({ asTyped = false, allowLarge = false } = {}) {
  inFlight?.abort();
  otherInFlight?.abort();
  let terms;
  try {
    terms = parseQuery(els.q.value);
  } catch (err) {
    if (err instanceof InputError) return setStatus(err.message, { error: true });
    throw err;
  }

  // A place name nobody has picked from the list yet: search for it first.
  const region = regionPicker.value();
  if (region === undefined) return regionPicker.search();

  updateSettingsBadge();
  const controller = new AbortController();
  inFlight = controller;
  els.results.hidden = true;
  const label = region ? `${formatInput(terms)} in ${regionLabel(region)}` : formatInput(terms);
  document.title = `${label} — Combination Platter`;

  const cacheKey = JSON.stringify([formatInput(terms), regionParam(region), els.type.value, els.source.value]);
  const cached = results.get(cacheKey);
  if (cached) return show(cached);

  const equals = asTyped ? null : equalsInValue(els.q.value);
  if (equals) return warnEquals(equals);

  try {
    const result = await lookup(terms, {
      source: els.source.value,
      filter: els.type.value,
      region,
      signal: controller.signal,
      warnAbove: allowLarge ? null : QLEVER_WARN_AT,
      onProgress: (src) => setStatus(
        src === 'taginfo'
          ? `Asking taginfo about ${label}…`
          : `Asking QLever about ${label}… ${region
            ? 'QLever checks where every match is, so this can take a while.'
            : 'QLever counts the whole planet, so this can take a while.'}`,
        { busy: true, icon: src === 'taginfo' ? 'i-tray' : 'i-pot' },
      ),
    });
    if (controller.signal.aborted) return;
    const entry = { ...result, other: initOther(result) };
    results.set(cacheKey, entry);
    show(entry);
  } catch (err) {
    if (controller.signal.aborted) return;
    if (err instanceof LargeLookupError) return warnLarge(terms, err);
    setStatus(err.message || 'Something went wrong.', { error: true });
    console.error(err);
  }
}

// The input is on too many objects for QLever to answer in time: say so, and
// let the user go ahead anyway or (for one term) take taginfo's numbers.
function warnLarge(terms, { term, count }) {
  const typeWord = els.type.value === 'all' ? 'objects' : els.type.value;
  const size = `about ${formatCount(count)} ${typeWord}`;
  const what = terms.length === 1
    ? `${formatInput(terms)} is on ${size}.`
    : `${formatTerm(term)}, the rarest of these, is on ${size}, so this combination could be that big too.`;
  const actions = [h('button', { type: 'button', onclick: () => run({ asTyped: true, allowLarge: true }) }, 'Ask QLever anyway')];
  if (terms.length === 1) {
    actions.push(h('button', {
      type: 'button', class: 'secondary',
      onclick: () => { els.source.value = 'taginfo'; writeUrl(); run({ asTyped: true }); },
    }, "Show taginfo's numbers"));
  }
  setStatus(`${what} QLever usually gives up after ${QLEVER_TIMEOUT_S.results} seconds on lookups that big.`,
    { warn: true, icon: 'i-pot', actions });
}

// A value has an '=' in it, which usually means a missing '+' between two
// tags. Offer the split (when there's an obvious one) or the input as typed.
function warnEquals({ value, suggestion }) {
  const actions = [];
  if (suggestion) {
    actions.push(h('button', {
      type: 'button',
      onclick: () => { els.q.value = suggestion; writeUrl(); run(); },
    }, `Look up ${suggestion}`));
  }
  actions.push(h('button', { type: 'button', class: suggestion ? 'secondary' : null, onclick: () => run({ asTyped: true }) },
    'Look up as typed'));
  setStatus(`The value “${value}” has an = in it. To look up objects with several tags, join them with +. `
    + 'If the = belongs in the value, put the value in "quotes".', { warn: true, actions });
}

function show(entry) {
  current = entry;
  view.text = '';
  els.filter.value = '';
  setStatus(null);
  otherInFlight = new AbortController();
  render();
  resumeOther();
}

// ---------- "% of other" for QLever results ----------
// taginfo results include it. For QLever it takes extra queries, so:
//   - key totals: one cheap query, fetched as soon as the result shows;
//   - tag totals: expensive, fetched only in the Tags view, OTHER_TAG_LIMIT
//     rows at a time (most common first), with "load more" for the rest.
// Not offered with an element filter (see buildOtherQueries).

function initOther(r) {
  if (r.source !== 'qlever') return null;
  const ranked = tagRowsByCount(r.rows);
  return {
    available: r.otherAvailable,
    keys: r.rows.some((x) => x.value === null) ? 'idle' : 'done', // idle | loading | done | error
    tags: 'idle',            // idle | loading | error
    tagsCounted: 0,          // the top this-many tag rows have totals
    batchEnd: 0,             // while loading: rows tagsCounted..batchEnd are in flight
    tagTotal: ranked.length,
    tagRank: new Map(ranked.map((row, i) => [rowId(row), i])),
    error: null,
  };
}

// Start whatever the current view needs and hasn't been fetched yet.
function resumeOther() {
  const o = current.other;
  if (!o?.available) return;
  if (o.keys === 'idle') loadKeyTotals();
  if (view.show === 'tags' && o.tags === 'idle' && o.tagsCounted === 0 && o.tagTotal > 0) loadTagBatch();
}

async function loadKeyTotals() {
  const result = current;
  const o = result.other;
  const signal = otherInFlight.signal;
  o.keys = 'loading';
  renderTable();
  try {
    const totals = await fetchKeyTotals(result.rows, { signal });
    result.rows = withOtherTotals(result.rows, totals, null);
    o.keys = 'done';
  } catch (err) {
    if (signal.aborted) { o.keys = 'idle'; return; } // left this result; resume on return
    console.error(err);
    o.keys = 'error';
    o.error = err.message;
  }
  if (current === result) renderTable();
}

async function loadTagBatch() {
  const result = current;
  const o = result.other;
  const signal = otherInFlight.signal;
  const batch = tagRowsByCount(result.rows).slice(o.tagsCounted, o.tagsCounted + OTHER_TAG_LIMIT);
  if (!batch.length) return;
  o.tags = 'loading';
  o.batchEnd = o.tagsCounted + batch.length;
  renderTable();
  try {
    const totals = await fetchTagTotals(batch, { signal });
    result.rows = withOtherTotals(result.rows, null, totals);
    o.tagsCounted = o.batchEnd;
    o.tags = 'idle';
  } catch (err) {
    if (signal.aborted) { o.tags = 'idle'; return; }
    console.error(err);
    o.tags = 'error';
    o.error = err.message;
  }
  if (current === result) renderTable();
}

// What goes in a row's "% of other" cell.
function otherCell(r) {
  const o = current.other;
  if (!o) return formatPercent(r.ofOther); // taginfo
  const pot = () => h('span', { class: 'icon i-pot cooking', role: 'img', 'aria-label': 'Loading' });
  if (r.value === null) return o.keys === 'loading' ? pot() : formatPercent(r.ofOther);
  const rank = o.tagRank.get(rowId(r));
  if (rank < o.tagsCounted) return formatPercent(r.ofOther);
  if (o.tags === 'loading' && rank < o.batchEnd) return pot();
  return ''; // not counted yet; see "load more"
}

// Below the table: "load more" for tag totals, or a retry after an error.
function renderOtherMore() {
  const box = $('other-more');
  const o = current.other;
  const parts = [];
  if (o?.available) {
    const failed = o.keys === 'error' || (view.show === 'tags' && o.tags === 'error');
    const remaining = o.tagTotal - o.tagsCounted;
    if (failed) {
      parts.push(
        h('span', { class: 'error-text' }, `Couldn't load “% of other” (${o.error}).`),
        h('button', { type: 'button', class: 'secondary', onclick: () => {
          if (o.keys === 'error') loadKeyTotals();
          if (o.tags === 'error') loadTagBatch();
        } }, 'Try again'));
    } else if (view.show === 'tags' && o.tags === 'idle' && remaining > 0 && o.tagsCounted > 0) {
      parts.push(
        h('button', { type: 'button', class: 'secondary', onclick: loadTagBatch },
          `Load “% of other” for ${formatCount(Math.min(OTHER_TAG_LIMIT, remaining))} more tags`),
        h('span', { class: 'muted' }, `${formatCount(o.tagsCounted)} of ${formatCount(o.tagTotal)} counted`));
    }
  }
  box.replaceChildren(...parts);
  box.hidden = parts.length === 0;
}

// ---------- rendering ----------

function render() {
  renderSummary();
  renderTable();
  renderSparql();
  els.results.hidden = false;
}

function renderSummary() {
  const r = current;
  const single = r.terms.length === 1 ? r.terms[0] : null;
  const typeWord = r.filter === 'all' ? 'objects' : r.filter;
  const inputCode = h('code', {}, single && single.value === null ? `${formatTerm(single)}=*` : formatInput(r.terms));

  const where = r.region
    ? [' in ', h('a', { href: regionIri(r.region), target: '_blank', rel: 'noopener', title: `${r.region.type} ${r.region.id} on openstreetmap.org` }, regionLabel(r.region))]
    : '';
  const headline = h('p', { class: 'headline' },
    r.total === null ? 'Objects' : [h('strong', {}, formatCount(r.total)), ` ${typeWord}`],
    where, single ? ' have ' : ' have all of ', inputCode, '.');

  const actions = [];
  if (r.source === 'taginfo') {
    actions.push(h('button', {
      type: 'button', class: 'secondary',
      onclick: () => { els.source.value = 'qlever'; writeUrl(); run(); },
    }, 'Get full detail from QLever'));
  }
  if (r.links.taginfo) actions.push(h('a', { href: r.links.taginfo, target: '_blank', rel: 'noopener' }, 'Open in taginfo'));
  if (r.links.qlever) actions.push(h('a', { href: r.links.qlever, target: '_blank', rel: 'noopener' }, 'Open in QLever'));
  for (const t of r.terms) {
    actions.push(h('a', { href: wikiUrl(t), target: '_blank', rel: 'noopener' }, single ? 'Wiki' : `Wiki: ${formatTerm(t)}`));
  }

  els.summary.replaceChildren(headline, h('p', { class: 'actions' }, actions));

  els.table.classList.toggle('no-other', r.other ? !r.other.available : false);
  // taginfo key lookups only have key rows, so there is nothing to toggle to.
  $('show').hidden = r.keysOnly;
  setShow(r.keysOnly ? 'keys' : preferredShow);
}

function setShow(show) {
  view.show = show;
  $('show').querySelector(`input[value="${show}"]`).checked = true;
  // Every row in the Keys view would just say "(any)" for its value.
  els.table.classList.toggle('keys-view', show === 'keys');
}

function renderTable() {
  const rows = selectRows(current.rows, view);
  const max = 1000; // keep the DOM snappy; filtering narrows it down
  if (rows.length === 0) {
    const msg = current.rows.length === 0
      ? `No combinations found for ${formatInput(current.terms)}. Check the spelling, or try the other source.`
      : view.text.trim() ? 'No rows match the filter.'
        : `No ${view.show === 'keys' ? 'keys' : 'key=value tags'} found alongside ${formatInput(current.terms)}.`;
    els.tbody.replaceChildren(h('tr', {}, h('td', { colspan: '6', class: 'empty' },
      h('span', { class: 'icon i-plate', 'aria-hidden': 'true' }), msg)));
  } else {
    els.tbody.replaceChildren(...rows.slice(0, max).map(rowEl));
  }
  els.rowCount.textContent = rows.length > max
    ? `${formatCount(max)} of ${formatCount(rows.length)} rows shown`
    : `${formatCount(rows.length)} rows`;
  renderOtherMore();
  for (const th of els.heads) {
    th.setAttribute('aria-sort', th.dataset.sort === view.sortBy ? (view.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
  }
}

// Let long keys like communication:mobile_phone:ran_sharing wrap at the colons.
function breakable(text) {
  return text.split(':').flatMap((part, i) => (i === 0 ? [part] : [':', h('wbr'), part]));
}

// The current terms plus this row; a key can hold one value, so the row
// replaces any term with the same key.
function withRow(r) {
  return formatInput([...current.terms.filter((t) => t.key !== r.key), { key: r.key, value: r.value }]);
}

function rowEl(r) {
  const term = { key: r.key, value: r.value };
  const tag = formatTerm(term);
  const pct = r.ofInput ?? 0;
  // While QLever counts planet-wide totals, the cell shows the pot on the stove.
  const other = otherCell(r);
  return h('tr', { class: `${r.value === null ? 'key-row' : 'tag-row'}${r.inputKey ? ' input-key' : ''}` },
    h('td', { class: 'key' }, h('a', { href: appHref(formatTerm({ key: r.key, value: null }), current.region), title: `Look up ${r.key}` }, breakable(r.key))),
    h('td', { class: 'value' }, r.value === null
      ? h('span', { class: 'muted' }, '(any)')
      : h('a', { href: appHref(tag, current.region), title: `Look up ${tag}` }, r.value)),
    h('td', { class: 'num' }, formatCount(r.count)),
    h('td', { class: 'num pct' }, h('div', { class: 'pct-cell' },
      h('span', { class: 'track', 'aria-hidden': 'true' },
        h('span', { class: 'bar', style: `--w:${Math.min(100, pct * 100).toFixed(2)}%` })),
      h('span', { class: 'pct-text' }, formatPercent(r.ofInput)))),
    h('td', { class: 'num other' }, other),
    h('td', { class: 'links' },
      h('a', { href: appHref(withRow(r), current.region), title: `Narrow down: objects that also have ${tag}` }, '+ add'),
      ' ',
      h('a', { class: 'wiki', href: wikiUrl(term), target: '_blank', rel: 'noopener', title: `OSM wiki: ${tag}` }, 'wiki')),
  );
}

function renderSparql() {
  const q = current.queries;
  els.sparql.hidden = !q;
  if (!q) return;
  const block = (title, text) => h('div', {},
    h('h3', {}, title),
    h('pre', {}, h('code', {}, text)));
  els.sparqlBody.replaceChildren(
    h('p', { class: 'muted' }, 'Prefix-free so you can paste these straight into the QLever UI.'),
    block('Objects with the input', q.total),
    block('Keys used alongside', q.keys),
    block('Tags (key=value) used alongside', q.tags),
  );
}

// ---------- events ----------

attachAutocomplete(els.q, { getFilter: () => els.type.value });
const regionPicker = attachRegionPicker(els.region, {
  // Like the settings, a picked region applies straight away.
  onPick: () => {
    if (!els.q.value.trim()) return els.q.focus();
    writeUrl();
    run();
  },
  onSubmit: () => form.requestSubmit(),
});

// The conveyor belt. The second set is only there to make the loop seamless,
// so it's hidden from screen readers and skipped by Tab.
const dishSet = (copy) => h('div', { class: 'belt-set', 'aria-hidden': copy ? 'true' : null },
  DISHES.map((d, i) => h('a', {
    class: 'dish',
    href: `?${new URLSearchParams({ q: d.q })}`,
    style: `--i:${i}`,
    title: `${d.name}: ${d.q}`,
    'aria-label': copy ? null : `${d.name}: look up ${d.q}`,
    tabindex: copy ? '-1' : null,
  }, h('span', { class: `icon i-${d.icon}`, 'aria-hidden': 'true' }))));
$('belt').replaceChildren(dishSet(false), dishSet(true));

// Today's specials: the same for everyone, new each UTC day.
$('specials-list').replaceChildren(...specialsFor().flatMap(({ q, note, course }, i) => [
  i ? ' ' : '',
  h('a', { href: `?${new URLSearchParams({ q })}`, title: `${course}: ${note}` }, q),
]));
setShow(view.show);

form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (regionPicker.value() === undefined) return regionPicker.search();
  writeUrl();
  run();
});

settings.toggle.addEventListener('click', () => setSettingsOpen(settings.panel.hidden));
// Close on a click anywhere else, or Escape (returning focus to the gear).
document.addEventListener('mousedown', (e) => {
  if (!settings.panel.hidden && !e.target.closest('.settings')) setSettingsOpen(false);
});
settings.panel.parentElement.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !settings.panel.hidden) {
    e.preventDefault();
    setSettingsOpen(false);
    settings.toggle.focus();
  }
});
// The settings are tucked away, so apply a change straight away rather than
// waiting for another "Look up".
for (const select of [els.type, els.source]) {
  select.addEventListener('change', () => {
    updateSettingsBadge();
    if (els.q.value.trim()) {
      writeUrl();
      run();
    }
  });
}

window.addEventListener('popstate', () => {
  readUrl();
  if (els.q.value) run();
});

// In-app links (examples, pivot links in the table) navigate without a reload.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="?"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  history.pushState(null, '', a.getAttribute('href'));
  readUrl();
  run();
  window.scrollTo({ top: 0 });
});

$('show').addEventListener('change', (e) => {
  preferredShow = e.target.value;
  setShow(preferredShow);
  renderTable();
  resumeOther(); // the Tags view is what triggers tag totals
});

els.filter.addEventListener('input', () => {
  view.text = els.filter.value;
  renderTable();
});

for (const th of els.heads) {
  th.tabIndex = 0;
  const sort = () => {
    const col = th.dataset.sort;
    if (view.sortBy === col) view.sortDir = view.sortDir === 'asc' ? 'desc' : 'asc';
    else { view.sortBy = col; view.sortDir = col === 'key' || col === 'value' ? 'asc' : 'desc'; }
    renderTable();
  };
  th.addEventListener('click', sort);
  th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sort(); } });
}

readUrl();
updateSettingsBadge();
if (els.q.value) run();
else els.q.focus();
