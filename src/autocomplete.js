// Accessible combobox over the search input, fed by taginfo and the iD
// presets (see suggest.js).
import { fetchJson } from './http.js';
import {
  activeSegment, suggestionPlan, suggestionUrl, normalizeSuggestions, presetSuggestions, applySuggestion,
  SUGGEST_ROWS, GROUP_ROWS,
} from './suggest.js';
import { loadPresets } from './presets.js';
import { formatInput } from './parse.js';
import { formatCount } from './table.js';

const DEBOUNCE_MS = 180;

export function attachAutocomplete(input, { getFilter = () => 'all', fetchFn } = {}) {
  const list = document.createElement('ul');
  list.id = `${input.id}-suggestions`;
  list.className = 'suggestions';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  input.insertAdjacentElement('afterend', list);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  const cache = new Map();
  let items = [];
  let active = -1;
  let segment = null;
  let timer = null;
  let controller = null;
  let requestId = 0;

  function close() {
    clearTimeout(timer);
    controller?.abort();
    requestId++;
    items = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function schedule(delay = DEBOUNCE_MS) {
    clearTimeout(timer);
    timer = setTimeout(update, delay);
  }

  // Features (presets) and taginfo rows arrive separately. Features come
  // first in the list, so taginfo's rows landing later don't move them.
  async function update() {
    segment = activeSegment(input.value, input.selectionStart ?? input.value.length);
    const plan = segment ? suggestionPlan(segment) : { taginfo: null, words: null };
    if (!plan.taginfo && !plan.words) return close();
    const id = ++requestId;
    let features = [];
    let tagRows = [];
    const paint = () => {
      if (id !== requestId || document.activeElement !== input) return;
      const was = items[active];
      items = [...features, ...(features.length ? tagRows.slice(0, GROUP_ROWS) : tagRows)];
      active = items.indexOf(was); // keep the highlight on a feature row
      render();
    };
    await Promise.all([
      plan.words && loadPresets().then((presets) => {
        features = presetSuggestions(presets ?? [], plan.words, plan.taginfo ? GROUP_ROWS : SUGGEST_ROWS);
        paint();
      }),
      plan.taginfo && taginfoRows(plan.taginfo).then((rows) => {
        tagRows = rows;
        paint();
      }),
    ]);
  }

  async function taginfoRows(req) {
    const filter = getFilter();
    const url = suggestionUrl(req, filter);
    let json = cache.get(url);
    if (!json) {
      controller?.abort();
      controller = new AbortController();
      try {
        json = await fetchJson('taginfo', url, { fetchFn, signal: controller.signal, timeoutMs: 8000 });
        cache.set(url, json);
      } catch {
        return [];
      }
    }
    return normalizeSuggestions(req, json, filter);
  }

  function render() {
    if (items.length === 0) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    // Headings only when both kinds are listed.
    const grouped = items.some((s) => s.kind === 'preset') && items.some((s) => s.kind !== 'preset');
    const heading = (text) => {
      const li = document.createElement('li');
      li.className = 's-group';
      li.setAttribute('role', 'presentation');
      li.textContent = text;
      return li;
    };
    list.replaceChildren(...items.flatMap((s, i) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      li.dataset.index = String(i);

      const main = document.createElement('span');
      main.className = 's-label';
      if (s.kind === 'preset') {
        main.className = 's-label s-name';
        main.textContent = s.name;
      } else if (s.kind === 'value') {
        const k = document.createElement('span');
        k.className = 's-key';
        k.textContent = `${s.key}=`;
        main.append(k, document.createTextNode(s.value));
      } else {
        main.textContent = s.key;
      }
      const count = document.createElement('span');
      count.className = 's-count';
      // A preset's count is its rarest tag's, so only an upper bound.
      count.textContent = `${s.approx ? '≤ ' : ''}${formatCount(s.count)}`;
      li.append(main, count);

      const desc = s.kind === 'preset' ? formatInput(s.terms) : s.description;
      if (desc) {
        const d = document.createElement('span');
        d.className = s.kind === 'preset' ? 's-desc s-tags' : 's-desc';
        d.textContent = desc;
        li.append(d);
      }
      if (!grouped || (i > 0 && items[i - 1].kind === s.kind)) return [li];
      return [heading(s.kind === 'preset' ? 'Features' : 'Keys'), li];
    }));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `${list.id}-${active}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function move(delta) {
    if (!items.length) return;
    // Positions run -1 (back in the input) .. items.length - 1, wrapping at both ends.
    const slots = items.length + 1;
    active = ((active + 1 + delta) % slots + slots) % slots - 1;
    render();
    document.getElementById(`${list.id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }

  function pick(i) {
    const s = items[i];
    if (!s || !segment) return;
    const { text, caret } = applySuggestion(input.value, segment, s);
    input.value = text;
    input.setSelectionRange(caret, caret);
    close();
    if (s.kind === 'key') schedule(0); // go straight on to that key's values
  }

  input.addEventListener('input', () => schedule());
  // Fetch the feature list early, so the first word typed finds it.
  input.addEventListener('focus', () => loadPresets(), { once: true });
  input.addEventListener('keydown', (e) => {
    const open = !list.hidden;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (open) move(1); else schedule(0);
    } else if (e.key === 'ArrowUp' && open) {
      e.preventDefault();
      move(-1);
    } else if ((e.key === 'Enter' || e.key === 'Tab') && open && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      close();
    }
  });
  input.addEventListener('blur', close);
  // mousedown would blur the input (and close the list) before click lands.
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-index]');
    if (li) pick(Number(li.dataset.index));
  });
  input.form?.addEventListener('submit', close);

  return { close };
}
