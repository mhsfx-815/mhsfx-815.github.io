#!/usr/bin/env node
/**
 * Validates data/index.json and every month file, using the same rules the
 * admin page enforces (assets/schema.js).
 *   node tools/validate.js
 */

const fs = require('fs');
const path = require('path');
const Schema = require('../assets/schema.js');

const DATA = path.join(__dirname, '..', 'data');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

const manifest = readJson(path.join(DATA, 'index.json'));
const rotation = readJson(path.join(DATA, 'rotation.json'));
const people = readJson(path.join(DATA, 'people.json'));

const errors = [];
const warnings = [];

const err = (at, message) => errors.push({ at, message });
const warn = (at, message) => warnings.push({ at, message });

const months = Array.isArray(manifest.months) ? manifest.months : [];
if (!months.length) err('data/index.json', 'months 不能是空陣列');
if (new Set(months).size !== months.length) err('data/index.json', 'months 有重複月份');
if ([...months].sort().join() !== months.join()) err('data/index.json', 'months 必須由舊到新排序');

const files = fs.readdirSync(DATA).filter(f => /^\d{4}-\d{2}\.json$/.test(f));
const fileMonths = files.map(f => f.replace('.json', '')).sort();

months.forEach(m => {
  if (!fileMonths.includes(m)) err('data/index.json', `列出 ${m}，但 data/${m}.json 不存在`);
});
fileMonths.forEach(m => {
  if (!months.includes(m)) err(`data/${m}.json`, '存在但未列入 data/index.json');
});

for (const month of fileMonths) {
  const data = readJson(path.join(DATA, `${month}.json`));
  const result = Schema.validateMonth(data, { month, rotation, people });
  result.errors.forEach(e => err(`${month} ${e.at}`, e.message));
  result.warnings.forEach(w => warn(`${month} ${w.at}`, w.message));
}

warnings.forEach(w => console.log(`WARN  ${w.at}: ${w.message}`));
errors.forEach(e => console.log(`ERROR ${e.at}: ${e.message}`));
console.log(`\n${fileMonths.length} month files, ${errors.length} errors, ${warnings.length} warnings`);

process.exit(errors.length ? 1 : 0);
