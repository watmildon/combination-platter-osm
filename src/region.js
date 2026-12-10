// The area a lookup is limited to: { type: 'relation' | 'way', id, name }.
// Any OSM area works (a boundary relation, a multipolygon, a closed way like a
// campus). name is only for display; QLever matches on the id.
//
// In the page URL it's region=r2202162 (or w123) plus region_name=France.

const TYPE_LETTER = { relation: 'r', way: 'w' };
const LETTER_TYPE = { r: 'relation', w: 'way' };

export function regionParam(region) {
  return region ? `${TYPE_LETTER[region.type]}${region.id}` : null;
}

// From the URL's region and region_name. null when absent or malformed.
export function parseRegionParam(param, name = null) {
  const m = String(param ?? '').trim().match(/^([rw])(\d+)$/i);
  if (!m || Number(m[2]) <= 0) return null;
  return { type: LETTER_TYPE[m[1].toLowerCase()], id: Number(m[2]), name: name?.trim() || null };
}

// A region typed as an OSM id instead of a place name: r2202162,
// relation/2202162, relation 2202162 or an openstreetmap.org URL.
// null for anything else (a place name to search for).
export function parseRegionText(text) {
  const t = String(text ?? '').trim();
  const short = t.match(/^([rw])(\d+)$/i);
  if (short) return parseRegionParam(t);
  const m = t.match(/^(?:(?:https?:\/\/)?(?:www\.)?openstreetmap\.org\/)?(relation|way)[/ ](\d+)\/?(?:[?#].*)?$/i);
  return m ? parseRegionParam(`${m[1][0]}${m[2]}`) : null;
}

export function regionIri(region) {
  return `https://www.openstreetmap.org/${region.type}/${region.id}`;
}

export function regionLabel(region) {
  return region.name || `${region.type} ${region.id}`;
}

export function sameRegion(a, b) {
  return (a?.type ?? null) === (b?.type ?? null) && (a?.id ?? null) === (b?.id ?? null);
}
