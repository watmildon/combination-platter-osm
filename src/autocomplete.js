// Accessible combobox over the search input, fed by taginfo (see suggest.js).
import { fetchJson } from './http.js';
import { activeSegment, suggestionRequest, suggestionUrl, normalizeSuggestions, applySuggestion } from './suggest.js';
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

  async function update() {
    segment = activeSegment(input.value, input.selectionStart ?? input.value.length);
    const req = segment && suggestionRequest(segment);
    if (!req) return close();
    const filter = getFilter();
    const url = suggestionUrl(req, filter);
    const id = ++requestId;

    let json = cache.get(url);
    if (!json) {
      controller?.abort();
      controller = new AbortController();
      try {
        json = await fetchJson('taginfo', url, { fetchFn, signal: controller.signal, timeoutMs: 8000 });
        cache.set(url, json);
      } catch {
        if (id === requestId) close();
        return;
      }
    }
    if (id !== requestId || document.activeElement !== input) return;
    items = normalizeSuggestions(req, json, filter);
    active = -1;
    render();
  }

  function render() {
    if (items.length === 0) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    list.replaceChildren(...items.map((s, i) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      li.dataset.index = String(i);

      const main = document.createElement('span');
      main.className = 's-label';
      if (s.kind === 'value') {
        const k = document.createElement('span');
        k.className = 's-key';
        k.textContent = `${s.key}=`;
        main.append(k, document.createTextNode(s.value));
      } else {
        main.textContent = s.key;
      }
      const count = document.createElement('span');
      count.className = 's-count';
      count.textContent = formatCount(s.count);
      li.append(main, count);

      if (s.description) {
        const d = document.createElement('span');
        d.className = 's-desc';
        d.textContent = s.description;
        li.append(d);
      }
      return li;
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
    list.children[active]?.scrollIntoView({ block: 'nearest' });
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
