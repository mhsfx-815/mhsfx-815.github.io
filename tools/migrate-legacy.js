#!/usr/bin/env node
/**
 * One-off migration: legacy root `YYYYMMReading.json` -> `data/YYYY-MM.json` (schema v2).
 *
 * Usage: node tools/migrate-legacy.js
 *
 * Legacy shape:
 *   { title, month: "2026-11", schedule: [ { date: "11月1日", occasion, priest,
 *     reader, prayer_reporter, hymns: { entrance: "106首 讚頌天主", ... } } ] }
 *
 * v2 shape: see data/2026-11.json. Dates become ISO so weekday/time are derived,
 * never typed; hymns become { no, title }.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data');
const DEFAULT_TIME = '08:15';

// Months whose liturgical year is known but not stated in the legacy occasion text.
const YEAR_OVERRIDES = {
  '2026-11': date => (date >= '2026-11-29' ? '乙' : '甲'),
  '2026-12': () => '乙',
};

const DATE_RE = /^(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*[（(]\s*([一二三四五六日天])\s*[)）])?(?:\s*(\d{1,2}):(\d{2}))?/;
const YEAR_RE = /[（(]\s*([甲乙丙])\s*年\s*[)）]/;

function parseDate(raw, year) {
  const m = String(raw).match(DATE_RE);
  if (!m) return null;
  const [, mm, dd, statedWd, hh, mi] = m;
  const month = Number(mm);
  const day = Number(dd);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const time = hh ? `${String(hh).padStart(2, '0')}:${mi}` : DEFAULT_TIME;
  return { iso, month, day, time, statedWeekday: statedWd || null };
}

function weekdayOf(iso) {
  return '日一二三四五六'[new Date(`${iso}T00:00:00Z`).getUTCDay()];
}

function parseHymnValue(value) {
  if (!value) return null;
  const s = String(value).replace(/\u00a0/g, ' ').trim();
  if (!s) return null;
  const m = s.match(/^(\d+)\s*首\s*(.*)$/);
  if (!m) return { no: null, title: s };
  return { no: Number(m[1]), title: m[2].trim() || null };
}

function parseHymns(hymns) {
  if (!hymns) return null;
  const keys = ['entrance', 'offertory', 'communion', 'recessional', 'gospel_acclamation'];
  const out = {};
  for (const key of keys) {
    const parsed = parseHymnValue(hymns[key]);
    if (parsed) out[key] = parsed;
  }
  return Object.keys(out).length ? out : null;
}

function kindOf(entry, schedule) {
  const occ = entry.occasion || '';
  if (/追思|殯葬|安息/.test(occ)) return 'funeral';
  if (/謝主|歲末|年終/.test(occ)) return 'yearEnd';
  return entry._weekday === '日' ? 'sunday' : 'feast';
}

function convert(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const warnings = [];
  const year = Number(String(raw.month).slice(0, 4));
  const titleYear = (raw.title || '').match(YEAR_RE);
  const yearOverride = YEAR_OVERRIDES[raw.month];

  const entries = (raw.schedule || []).map((item, i) => {
    const d = parseDate(item.date, year);
    if (!d) {
      warnings.push(`${raw.month} #${i}: unparsable date "${item.date}"`);
      return null;
    }
    const derivedWeekday = weekdayOf(d.iso);
    if (d.statedWeekday && d.statedWeekday !== derivedWeekday) {
      warnings.push(
        `${raw.month} ${item.date}: stated 星期${d.statedWeekday} but ${d.iso} is 星期${derivedWeekday}`
      );
    }

    let occasion = String(item.occasion || '').trim();
    let liturgicalYear = null;
    const ym = occasion.match(YEAR_RE);
    if (ym) {
      liturgicalYear = ym[1];
      occasion = occasion.replace(YEAR_RE, '').trim();
    } else if (yearOverride) {
      liturgicalYear = yearOverride(d.iso);
    } else if (titleYear) {
      liturgicalYear = titleYear[1];
    }

    const entry = {
      date: d.iso,
      time: d.time,
      kind: kindOf({ ...item, occasion, _weekday: derivedWeekday }, raw.schedule),
      occasion,
      liturgicalYear,
      priest: item.priest ? String(item.priest).trim() : null,
      priestSource: item.priest ? 'legacy' : 'todo',
      reader: item.reader ? String(item.reader).trim() : null,
      prayer_reporter: item.prayer_reporter ? String(item.prayer_reporter).trim() : null,
      hymns: parseHymns(item.hymns),
    };
    if (raw.month === '2026-12' && entry.priest) entry.priestSource = 'rotation';
    return entry;
  }).filter(Boolean);

  entries.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

  const out = {
    schemaVersion: 2,
    month: raw.month,
    title: (raw.title || '').replace(YEAR_RE, '').trim() || `${Number(raw.month.slice(5))}月份8:15彌撒安排`,
    entries,
  };
  return { out, warnings };
}

fs.mkdirSync(OUT, { recursive: true });
const files = fs.readdirSync(ROOT).filter(f => /^\d{6}Reading\.json$/.test(f));
if (!files.length) {
  console.error('No legacy YYYYMMReading.json files found in the repo root — nothing to migrate.');
  console.error('This script is one-off. Use tools/validate.js for ongoing checks.');
  process.exit(1);
}
const months = [];
let warnings = 0;

for (const f of files.sort()) {
  const { out, warnings: w } = convert(path.join(ROOT, f));
  fs.writeFileSync(path.join(OUT, `${out.month}.json`), JSON.stringify(out, null, 2) + '\n');
  months.push(out.month);
  for (const line of w) {
    warnings++;
    console.log('WARN ' + line);
  }
  console.log(`ok   ${out.month}  ${String(out.entries.length).padStart(2)} entries  <- ${f}`);
}

fs.writeFileSync(
  path.join(OUT, 'index.json'),
  JSON.stringify({ updated: new Date().toISOString().slice(0, 10), months }, null, 2) + '\n'
);

console.log(`\n${months.length} months migrated, ${warnings} warnings`);
