#!/usr/bin/env node
/**
 * Validates every month file in data/ against the v2 schema.
 * Run by CI on every push, and by `npm run check` locally.
 *
 * Exits non-zero when there is an error. Warnings never fail the build.
 */

const fs = require('fs');
const path = require('path');
const Rotation = require('../assets/rotation.js');

const DATA = path.join(__dirname, '..', 'data');
const KINDS = new Set(['sunday', 'feast', 'funeral', 'yearEnd']);
const SOURCES = new Set(['roster', 'rotation', 'todo', 'legacy']);
const HYMN_KEYS = new Set(['entrance', 'offertory', 'communion', 'recessional', 'gospel_acclamation']);
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const errors = [];
const warnings = [];

const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warnings.push(`${where}: ${msg}`);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function weekday(iso) {
  return '日一二三四五六'[new Date(`${iso}T00:00:00Z`).getUTCDay()];
}

const manifest = readJson(path.join(DATA, 'index.json'));
const rotation = readJson(path.join(DATA, 'rotation.json'));
const people = readJson(path.join(DATA, 'people.json'));
const knownNames = new Set([...people.priests, ...people.readers]);
const aliases = people.aliases || {};

if (!Array.isArray(manifest.months) || !manifest.months.length) {
  err('data/index.json', 'months must be a non-empty array');
}

const sorted = [...new Set(manifest.months)].sort();
if (sorted.join() !== manifest.months.join()) {
  err('data/index.json', 'months must be unique and sorted ascending');
}

const files = fs.readdirSync(DATA).filter(f => /^\d{4}-\d{2}\.json$/.test(f));
const fileMonths = new Set(files.map(f => f.replace('.json', '')));

for (const month of sorted) {
  if (!fileMonths.has(month)) err('data/index.json', `lists ${month} but data/${month}.json is missing`);
}
for (const month of fileMonths) {
  if (!sorted.includes(month)) err(`data/${month}.json`, 'exists but is missing from data/index.json');
}

for (const file of files.sort()) {
  const where = `data/${file}`;
  const data = readJson(path.join(DATA, file));
  const month = file.replace('.json', '');

  if (data.schemaVersion !== 2) err(where, `schemaVersion should be 2, got ${data.schemaVersion}`);
  if (data.month !== month) err(where, `month field "${data.month}" does not match filename`);
  if (!data.title) err(where, 'title is required');
  if (!Array.isArray(data.entries) || !data.entries.length) {
    err(where, 'entries must be a non-empty array');
    continue;
  }

  const seen = new Set();
  let prev = '';

  for (const [i, e] of data.entries.entries()) {
    const at = `${where} entries[${i}]${e.date ? ` (${e.date})` : ''}`;

    if (!ISO_RE.test(e.date || '')) err(at, `date must be YYYY-MM-DD, got "${e.date}"`);
    else {
      if (!e.date.startsWith(month)) err(at, `date ${e.date} is outside month ${month}`);
      if (Number.isNaN(new Date(`${e.date}T00:00:00Z`).getTime())) err(at, `invalid date ${e.date}`);
    }

    if (!TIME_RE.test(e.time || '')) err(at, `time must be HH:MM, got "${e.time}"`);
    if (!KINDS.has(e.kind)) err(at, `kind must be one of ${[...KINDS].join('|')}, got "${e.kind}"`);
    if (!e.occasion) err(at, 'occasion is required');

    const sortKey = `${e.date}T${e.time}`;
    if (sortKey < prev) err(at, 'entries must be sorted by date then time');
    prev = sortKey;

    if (seen.has(sortKey)) err(at, `duplicate entry for ${e.date} ${e.time}`);
    seen.add(sortKey);

    if (e.priest != null && typeof e.priest !== 'string') err(at, 'priest must be a string or null');
    if (!SOURCES.has(e.priestSource)) {
      err(at, `priestSource must be one of ${[...SOURCES].join('|')}, got "${e.priestSource}"`);
    }
    if (!e.priest && e.priestSource !== 'todo') err(at, 'missing priest requires priestSource "todo"');
    if (e.priest && e.priestSource === 'todo') err(at, 'priest is set but priestSource is "todo"');

    if (e.priestSource === 'rotation' && e.priest) {
      const derived = Rotation.priestFor(e.date, rotation);
      if (derived && derived !== e.priest) {
        err(at, `priestSource "rotation" but rotation gives ${derived}, file says ${e.priest}`);
      }
    }
    if (e.priestSource === 'rotation' && [rotation.never || []].flat().includes(e.kind)) {
      err(at, `kind ${e.kind} must never come from rotation`);
    }

    for (const [key, value] of Object.entries({ priest: e.priest, reader: e.reader, prayer_reporter: e.prayer_reporter })) {
      if (!value) continue;
      const base = String(value).replace(/[（(].*$/, '').trim();
      if (aliases[base]) warn(at, `${key} uses variant "${base}", canonical is "${aliases[base]}"`);
      else if (!knownNames.has(base)) warn(at, `${key} "${base}" is not in data/people.json`);
    }

    if (e.hymns != null) {
      if (typeof e.hymns !== 'object' || Array.isArray(e.hymns)) err(at, 'hymns must be an object or null');
      else {
        for (const key of Object.keys(e.hymns)) {
          if (!HYMN_KEYS.has(key)) err(at, `unknown hymn slot "${key}"`);
        }
        const slots = Object.entries(e.hymns);
        if (!slots.length) warn(at, 'hymns object is empty; use null instead');
        for (const [key, hymn] of slots) {
          if (typeof hymn !== 'object' || hymn === null) err(at, `hymns.${key} must be an object`);
          else {
            if (hymn.no != null && (!Number.isInteger(hymn.no) || hymn.no < 1 || hymn.no > 999)) {
              err(at, `hymns.${key}.no must be a hymn number, got ${hymn.no}`);
            }
            if (!hymn.no && !hymn.title) err(at, `hymns.${key} needs at least a number or a title`);
          }
        }
        if (!e.hymns.entrance) warn(at, 'no 進堂詠');
      }
    }

    if (e.kind === 'sunday' && e.time !== '08:15') {
      warn(at, `sunday entry at ${e.time}; weekday masses are usually "feast"`);
    }
    if (e.kind === 'funeral' && e.hymns) {
      warn(at, 'funeral with hymns; confirm this is intentional');
    }
  }

  const count = data.entries.length;
  if (count < 3 || count > 12) warn(where, `${count} entries — unusual for a month`);
  const sundays = data.entries.filter(e => weekday(e.date) === '日' && e.kind === 'sunday');
  if (sundays.length && sundays.length < 4) warn(where, `only ${sundays.length} Sunday Masses`);
}

for (const line of warnings) console.log('WARN  ' + line);
for (const line of errors) console.log('ERROR ' + line);
console.log(
  `\n${files.length} month files, ${errors.length} errors, ${warnings.length} warnings`
);

process.exit(errors.length ? 1 : 0);
