import { parseInput, formatInput, InputError } from './parse.js';
import { lookup } from './lookup.js';
import { selectRows, formatCount, formatPercent, wikiUrl } from './table.js';

const $ = (id) => document.getElementById(id);
const form = $('search');
const els = {
  q: $('q'), type: $('type'), source: $('source'),
  status: $('status'), results: $('results'), summary: $('summary'),
  filter: $('filter'), rowCount: $('row-count'),
  tbody: document.querySelector('#table tbody'),
  heads: document.querySelectorAll('#table th[data-sort]'),
  sparql: $('sparql'), sparqlBody: $('sparql-body'),
};

const view = { show: 'both', text: '', sortBy: 'count', sortDir: 'desc' };
let current = null;   // last successful result
let inFlight = null;  // AbortController for the running lookup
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

function appHref(q) {
  const params = new URLSearchParams({ q });
  if (els.type.value !== 'all') params.set('type', els.type.value);
  if (els.source.value !== 'auto') params.set('source', els.source.value);
  return `?${params}`;
}

// ---------- URL state ----------

function readUrl() {
  const p = new URLSearchParams(location.search);
  els.q.value = p.get('q') ?? '';
  els.type.value = ['nodes', 'ways', 'relations'].includes(p.get('type')) ? p.get('type') : 'all';
  els.source.value = ['taginfo', 'qlever'].includes(p.get('source')) ? p.get('source') : 'auto';
}

function writeUrl() {
  const href = appHref(els.q.value.trim());
  if (href !== location.search) history.pushState(null, '', href);
}

// ---------- status ----------

function setStatus(message, { busy = false, error = false } = {}) {
  clearInterval(ticker);
  els.status.hidden = !message;
  els.status.className = `status${busy ? ' busy' : ''}${error ? ' error' : ''}`;
  els.status.textContent = message ?? '';
  if (busy) {
    const started = Date.now();
    ticker = setInterval(() => {
      const secs = Math.round((Date.now() - started) / 1000);
      if (secs >= 3) els.status.textContent = `${message} (${secs}s)`;
    }, 1000);
  }
}

// ---------- search ----------

async function run() {
  inFlight?.abort();
  let input;
  try {
    input = parseInput(els.q.value);
  } catch (err) {
    if (err instanceof InputError) return setStatus(err.message, { error: true });
    throw err;
  }

  const controller = new AbortController();
  inFlight = controller;
  els.results.hidden = true;
  document.title = `${formatInput(input)} — Combination Platter`;

  try {
    const result = await lookup(input, {
      source: els.source.value,
      filter: els.type.value,
      signal: controller.signal,
      onProgress: (src) => setStatus(
        src === 'taginfo'
          ? `Asking taginfo about ${formatInput(input)}…`
          : `Asking QLever about ${formatInput(input)}… QLever counts the whole planet, so this can take a while.`,
        { busy: true },
      ),
    });
    if (controller.signal.aborted) return;
    current = result;
    view.text = '';
    els.filter.value = '';
    setStatus(null);
    render();
  } catch (err) {
    if (controller.signal.aborted) return;
    setStatus(err.message || 'Something went wrong.', { error: true });
    console.error(err);
  } finally {
    if (inFlight === controller) inFlight = null;
  }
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
  const label = formatInput(r.input);
  const typeWord = r.filter === 'all' ? 'objects' : r.filter;
  const parts = [];

  parts.push(h('p', { class: 'headline' },
    r.total === null ? '' : h('strong', {}, formatCount(r.total)),
    r.total === null ? 'Objects' : ` ${typeWord}`,
    ' have ', h('code', {}, r.input.value === null ? `${label}=*` : label),
    '.',
  ));

  const sourceName = r.source === 'taginfo' ? 'taginfo' : 'QLever';
  const meta = [`Source: ${sourceName}`];
  if (r.dataUntil) meta.push(`data as of ${r.dataUntil.slice(0, 10)}`);
  parts.push(h('p', { class: 'muted' },
    meta.join(', '), '. ',
    r.fallbackReason ? `${r.fallbackReason} Fell back to QLever.` : '',
  ));

  const notes = [];
  if (r.source === 'taginfo') {
    if (r.availableRows > r.rows.length) {
      notes.push(`taginfo has ${formatCount(r.availableRows)} combinations; showing the top ${formatCount(r.rows.length)}.`);
    }
    notes.push(r.keysOnly
      ? 'taginfo only lists other keys for a key, not their values.'
      : 'taginfo only stores the more common combinations for a tag.');
  }
  if (r.source === 'qlever' && r.tagRowsTruncated) {
    notes.push('The key=value list is limited to the top 1,000; key rows are complete.');
  }

  const actions = [];
  if (r.source === 'taginfo') {
    actions.push(h('button', {
      type: 'button', class: 'secondary',
      onclick: () => { els.source.value = 'qlever'; writeUrl(); run(); },
    }, 'Get full detail from QLever'));
  }
  if (r.links.taginfo) actions.push(h('a', { href: r.links.taginfo, target: '_blank', rel: 'noopener' }, 'Open in taginfo'));
  if (r.links.qlever) actions.push(h('a', { href: r.links.qlever, target: '_blank', rel: 'noopener' }, 'Open in QLever'));
  actions.push(h('a', { href: wikiUrl(r.input), target: '_blank', rel: 'noopener' }, 'Wiki'));

  els.summary.replaceChildren(
    ...parts,
    notes.length ? h('p', { class: 'muted' }, notes.join(' ')) : '',
    h('p', { class: 'actions' }, actions),
  );

  // "% of other" means nothing for QLever results; hide that column.
  document.getElementById('table').classList.toggle('no-other', r.source !== 'taginfo');
  // taginfo key lookups have no values; the Keys/Tags toggle would be pointless.
  $('show').hidden = r.keysOnly;
  if (r.keysOnly && view.show !== 'both') {
    view.show = 'both';
    $('show').querySelector('input[value="both"]').checked = true;
  }
}

function renderTable() {
  const rows = selectRows(current.rows, view);
  const max = 1000; // keep the DOM snappy; filtering narrows it down
  if (rows.length === 0) {
    const msg = current.rows.length === 0
      ? `No combinations found for ${formatInput(current.input)}. Check the spelling, or try the other source.`
      : 'No rows match the filter.';
    els.tbody.replaceChildren(h('tr', {}, h('td', { colspan: '6', class: 'empty' }, msg)));
  } else {
    els.tbody.replaceChildren(...rows.slice(0, max).map(rowEl));
  }
  els.rowCount.textContent = rows.length > max
    ? `${formatCount(max)} of ${formatCount(rows.length)} rows shown`
    : `${formatCount(rows.length)} rows`;
  for (const th of els.heads) {
    th.setAttribute('aria-sort', th.dataset.sort === view.sortBy ? (view.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
  }
}

// Let long keys like communication:mobile_phone:ran_sharing wrap at the colons.
function breakable(text) {
  return text.split(':').flatMap((part, i) => (i === 0 ? [part] : [':', h('wbr'), part]));
}

function rowEl(r) {
  const tag = r.value === null ? r.key : `${r.key}=${r.value}`;
  const pct = r.ofInput ?? 0;
  return h('tr', { class: r.value === null ? 'key-row' : 'tag-row' },
    h('td', { class: 'key' }, h('a', { href: appHref(r.key), title: `Look up ${r.key}` }, breakable(r.key))),
    h('td', { class: 'value' }, r.value === null
      ? h('span', { class: 'muted' }, '(any)')
      : h('a', { href: appHref(tag), title: `Look up ${tag}` }, r.value)),
    h('td', { class: 'num' }, formatCount(r.count)),
    h('td', { class: 'num pct' }, h('div', { class: 'pct-cell' },
      h('span', { class: 'track', 'aria-hidden': 'true' },
        h('span', { class: 'bar', style: `--w:${Math.min(100, pct * 100).toFixed(2)}%` })),
      h('span', { class: 'pct-text' }, formatPercent(r.ofInput)))),
    h('td', { class: 'num other' }, formatPercent(r.ofOther)),
    h('td', { class: 'links' }, h('a', { href: wikiUrl(r), target: '_blank', rel: 'noopener', title: `OSM wiki: ${tag}` }, 'wiki')),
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

form.addEventListener('submit', (e) => {
  e.preventDefault();
  writeUrl();
  run();
});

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
  view.show = e.target.value;
  renderTable();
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
if (els.q.value) run();
else els.q.focus();
