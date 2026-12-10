// The "In" field: limits a lookup to a region. Typing a place name only offers
// a "Search places" row; Nominatim is asked when the user picks that row or
// presses Enter (its usage policy forbids autocomplete). An OSM id like
// r2202162 or a relation URL works without a search.
import { searchPlaces } from './nominatim.js';
import { parseRegionText, regionLabel } from './region.js';

// onPick(region): a place was chosen from the list.
// onSubmit(): Enter in the field when the region needs no search.
export function attachRegionPicker(input, { onPick = () => {}, onSubmit = () => {}, fetchFn } = {}) {
  const list = document.createElement('ul');
  list.id = `${input.id}-suggestions`;
  list.className = 'suggestions places';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  input.insertAdjacentElement('afterend', list);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  let committed = null; // the region last picked or set
  let items = [];       // { kind: 'action' | 'place' | 'status', ... }
  let active = -1;
  let controller = null;

  // The region the field stands for: null (empty, the whole planet), a
  // region, or undefined when the text is a place name still to search for.
  function value() {
    const text = input.value.trim();
    if (!text) return null;
    if (committed && text === regionLabel(committed)) return committed;
    return parseRegionText(text) ?? undefined;
  }

  function set(region) {
    committed = region;
    input.value = region ? regionLabel(region) : '';
    close();
  }

  function close() {
    controller?.abort();
    controller = null;
    items = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  const selectable = (i) => items[i] && items[i].kind !== 'status';

  function render() {
    if (!items.length) return close();
    list.replaceChildren(...items.map((item, i) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      li.className = `s-${item.kind}`;
      if (selectable(i)) li.dataset.index = String(i);
      else li.setAttribute('aria-disabled', 'true');
      const main = document.createElement('span');
      main.className = 's-text';
      main.textContent = item.text;
      li.append(main);
      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 's-count';
        hint.textContent = item.hint;
        li.append(hint);
      }
      return li;
    }));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `${list.id}-${active}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function show(newItems, newActive = -1) {
    items = newItems;
    active = newActive;
    render();
  }

  // While typing a name: one row offering the search.
  function offerSearch() {
    controller?.abort();
    controller = null;
    const text = input.value.trim();
    if (value() !== undefined) return close();
    show([{ kind: 'action', text: `Search places for “${text}”` }]);
  }

  async function search() {
    const text = input.value.trim();
    if (value() !== undefined) return;
    controller?.abort();
    const ctl = new AbortController();
    controller = ctl;
    show([{ kind: 'status', text: 'Searching for places…' }]);
    try {
      const { places, total } = await searchPlaces(text, { fetchFn, signal: ctl.signal });
      if (controller !== ctl) return;
      if (places.length) {
        show(places.map((p) => ({ kind: 'place', text: p.name, hint: p.hint, region: { type: p.type, id: p.id, name: p.name } })), 0);
      } else {
        show([{ kind: 'status', text: total ? 'None of those places is an area. Try a town, region or park.' : 'No places found.' }]);
      }
    } catch (err) {
      if (ctl.signal.aborted) return;
      console.error(err);
      show([{ kind: 'status', text: err.status === 429 ? 'Too many place searches. Wait a moment and try again.' : 'Place search failed. Try again.' }]);
    }
  }

  function pick(i) {
    const item = items[i];
    if (!item) return;
    if (item.kind === 'action') return search();
    if (item.kind !== 'place') return;
    set(item.region);
    onPick(item.region);
  }

  function move(delta) {
    const slots = items.map((_, i) => i).filter(selectable);
    if (!slots.length) return;
    const at = slots.indexOf(active);
    active = slots[((at === -1 ? (delta > 0 ? -1 : 0) : at) + delta + slots.length) % slots.length];
    render();
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('input', offerSearch);
  input.addEventListener('keydown', (e) => {
    const open = !list.hidden;
    if (e.key === 'ArrowDown' && open) {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp' && open) {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      // Never let Enter submit a place name the lookup can't use yet.
      e.preventDefault();
      if (open && selectable(active)) pick(active);
      else if (value() === undefined) search();
      else onSubmit();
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

  // search(): for the page to call when a lookup is asked for while the field
  // holds a place name nobody has picked yet.
  return { value, set, search: () => { input.focus(); return search(); }, close };
}
