#!/usr/bin/env node
/**
 * Monthly reminder: is next month scheduled yet?
 * Used by .github/workflows/remind.yml on the 20th; also safe to run by hand.
 *
 * Exit 0 = nothing to do, exit 1 = something needs attention.
 */

const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');

function nextMonth(now, offset) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const now = new Date();
const targets = [nextMonth(now, 1), nextMonth(now, 2)];
const problems = [];

for (const month of targets) {
  const file = path.join(DATA, `${month}.json`);
  if (!fs.existsSync(file)) {
    problems.push(`${month} 尚未建立 (data/${month}.json)`);
    continue;
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const pending = (data.entries || []).filter(e => !e.priest || e.priestSource === 'todo');
  if (pending.length) {
    problems.push(`${month} 有 ${pending.length} 個主禮神父待定：${pending.map(e => e.date).join(', ')}`);
  }
  const noHymns = (data.entries || []).filter(e => !e.hymns && e.kind !== 'funeral' && e.kind !== 'yearEnd');
  if (noHymns.length) {
    problems.push(`${month} 有 ${noHymns.length} 個主日未填聖歌：${noHymns.map(e => e.date).join(', ')}`);
  }
}

if (!problems.length) {
  console.log(`${targets.join(', ')} 已齊備。`);
  process.exit(0);
}

console.log(problems.join('\n'));
fs.writeFileSync(path.join(__dirname, '..', 'reminder-body.txt'), problems.join('\n') + '\n');
process.exit(1);
