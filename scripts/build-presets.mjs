#!/usr/bin/env node
// Generates data/presets.json: a slim copy of the iD editor's preset list, so
// the search box can turn plain words ("street lamp") into tags
// (highway=street_lamp). Adapted from XofY's scripts/build-presets.mjs.
//
// Source: @openstreetmap/id-tagging-schema (ISC licence), fetched from
// jsDelivr at a pinned version. Names and search terms live in the English
// translation file, so both files are downloaded.
//
// Kept: every preset with tags and an English name, whatever its geometry
// (this site counts nodes too). Presets iD marks `searchable: false` stay:
// iD hides them to steer new mapping, but this site looks at data that
// already exists. A preset's `tags` are used, not `addTags`: `tags` is what
// identifies it in the data; `addTags` are extras iD writes on new objects.
//
// Each record gets a `count` from taginfo, for ranking. A preset with several
// tags gets its rarest tag's count, marked `approx`, since the combination
// can only be rarer.
//
// No dependencies: npm run build-presets
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Pinned: bump deliberately, then re-run this script.
const SCHEMA_VERSION = '7.4.0';
const CDN_BASE = `https://cdn.jsdelivr.net/npm/@openstreetmap/id-tagging-schema@${SCHEMA_VERSION}/dist`;
// taginfo's tags/list takes many tags at once; `key=*` returns the key's total.
const TAGINFO_URL = 'https://taginfo.openstreetmap.org/api/4/tags/list';
const TAGINFO_BATCH_SIZE = 50;
const TAGINFO_PAUSE_MS = 1000;
const USER_AGENT = 'combination-platter-preset-builder/1.0 (+https://github.com/watmildon/combination-platter-osm)';
const OUTPUT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../data/presets.json');

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
  return res.json();
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchTagCounts(tags) {
  const counts = new Map();
  for (let i = 0; i < tags.length; i += TAGINFO_BATCH_SIZE) {
    if (i) await pause(TAGINFO_PAUSE_MS);
    const url = new URL(TAGINFO_URL);
    url.searchParams.set('tags', tags.slice(i, i + TAGINFO_BATCH_SIZE).join(','));
    for (const row of (await fetchJson(url)).data ?? []) {
      counts.set(`${row.key}=${row.value === null ? '*' : row.value}`, row.count_all || 0);
    }
    process.stdout.write(`\r  taginfo: ${Math.min(i + TAGINFO_BATCH_SIZE, tags.length)}/${tags.length} tags`);
  }
  process.stdout.write('\n');
  return counts;
}

function normalizeTerms(terms, name) {
  const list = Array.isArray(terms) ? terms : String(terms ?? '').split(',');
  return [...new Set(list.map((t) => String(t).trim()).filter((t) => t && t.toLowerCase() !== name.toLowerCase()))];
}

function buildRecords(presets, translations) {
  const strings = translations?.en?.presets?.presets ?? {};
  const records = [];
  for (const [id, preset] of Object.entries(presets)) {
    if (id.startsWith('@')) continue; // shared fragments, not presets
    const tags = preset.tags ?? {};
    // Key patterns like addr:* aren't keys this site can look up.
    if (!Object.keys(tags).length || Object.keys(tags).some((k) => k.includes('*'))) continue;
    const name = String(strings[id]?.name ?? '').trim();
    if (!name) continue;
    const record = { name, tags };
    const terms = normalizeTerms(strings[id]?.terms, name);
    if (terms.length) record.terms = terms;
    records.push({ id, record });
  }
  // Sorted by id for stable diffs; the id itself isn't shipped.
  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return records.map((r) => r.record);
}

// Several presets can share name and tags across geometries (iD splits some
// by point/area); keep one.
function dedupe(records) {
  const seen = new Set();
  return records.filter((r) => {
    const id = `${r.name}\u0000${JSON.stringify(r.tags)}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

async function main() {
  console.log(`Fetching id-tagging-schema ${SCHEMA_VERSION}...`);
  const [presets, translations] = await Promise.all([
    fetchJson(`${CDN_BASE}/presets.min.json`),
    fetchJson(`${CDN_BASE}/translations/en.min.json`),
  ]);
  const records = dedupe(buildRecords(presets, translations));
  if (!records.length) throw new Error('No presets survived filtering; the schema layout may have changed');

  const tags = [...new Set(records.flatMap((r) => Object.entries(r.tags).map(([k, v]) => `${k}=${v}`)))].sort();
  const counts = await fetchTagCounts(tags);
  for (const r of records) {
    const entries = Object.entries(r.tags);
    r.count = Math.min(...entries.map(([k, v]) => counts.get(`${k}=${v}`) || 0));
    if (entries.length > 1) r.approx = true;
  }

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(records)}\n`);
  console.log(`Wrote ${records.length} presets (${records.filter((r) => !r.count).length} unused) to data/presets.json`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
