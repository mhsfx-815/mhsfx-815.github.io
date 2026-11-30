#!/usr/bin/env node
/**
 * Tests for assets/hymns.js and assets/rotation.js.
 * No dependencies: node tools/test.js
 */

const assert = require('assert');
const Hymns = require('../assets/hymns.js');
const Rotation = require('../assets/rotation.js');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push({ name, err });
  }
}

function hymn(no, title) {
  return { no, title };
}

const SAMPLE = `11月份彌撒曲
11月1日
常年期第三十一主日 
諸聖節
進：106首
讚頌天主
奉：84首
敬獻給你
領：282首
奇妙救恩
禮：107首
眾心的太陽

11月8日
常年期第三十二主日
進：78首
我們同聚共樂歡然
奉：86首
仁慈的聖父
領：103首
耶穌當我一想念你
禮：105首
請你們稱謝上主
`;

test('parses the real November sheet', () => {
  const { month, songs, warnings } = Hymns.parse(SAMPLE);
  assert.strictEqual(month, 11);
  assert.strictEqual(songs.length, 2);
  assert.deepStrictEqual(warnings, []);
  assert.deepStrictEqual(songs[0].occasions, ['常年期第三十一主日', '諸聖節']);
  assert.deepStrictEqual(songs[0].hymns.entrance, hymn(106, '讚頌天主'));
  assert.deepStrictEqual(songs[1].hymns.recessional, hymn(105, '請你們稱謝上主'));
});

test('accepts full-width digits and colon', () => {
  const { month, songs } = Hymns.parse(`１１月份彌撒曲
１１月２日
追思
進：１０６首
讚頌天主
奉：８４首
敬獻給你
領：２８２首
奇妙救恩
禮：１０７首
眾心的太陽`);
  assert.strictEqual(month, 11);
  assert.strictEqual(songs[0].day, 2);
  assert.strictEqual(songs[0].hymns.entrance.no, 106);
});

test('accepts long labels (進堂詠/奉獻詠/領主詠/禮成詠) and 福音詠', () => {
  const { songs } = Hymns.parse(`3月份彌撒聖歌
3月1日
四旬期第二主日
進堂詠：第106首
讚頌天主
奉獻詠：84首
敬獻給你
領主詠：282首
奇妙救恩
禮成詠：107首
眾心的太陽
福音詠：33首
阿肋路亞`);
  assert.deepStrictEqual(Object.keys(songs[0].hymns), [
    'entrance',
    'offertory',
    'communion',
    'recessional',
    'gospel_acclamation',
  ]);
  assert.strictEqual(songs[0].hymns.gospel_acclamation.no, 33);
});

test('joins a title wrapped over two lines', () => {
  const { songs } = Hymns.parse(`12月份彌撒曲
12月7日
將臨期第二主日
進：114首
爾眾萬邦
奉：81首
上主，萬有天主
（一）
領：96首
天上神聖食糧
禮：240首
吁！瑪利亞`);
  assert.strictEqual(songs[0].hymns.offertory.title, '上主，萬有天主（一）');
});

test('keeps the number when the title is missing', () => {
  const { songs } = Hymns.parse(`1月份彌撒曲
1月4日
主顯節
進：150首
奉：151首
領：152首
禮：153首`);
  assert.strictEqual(songs[0].hymns.entrance.no, 150);
  assert.strictEqual(songs[0].hymns.entrance.title, null);
});

test('warns about missing 禮成詠 and missing occasion', () => {
  const { warnings } = Hymns.parse(`2月份彌撒曲
2月1日
進：1首
甲
奉：2首
乙
領：3首
丙`);
  assert.ok(warnings.some(w => w.includes('缺少禮成詠')), warnings.join('; '));
  assert.ok(warnings.some(w => w.includes('缺少節日名稱')), warnings.join('; '));
});

test('flags a date that the roster does not have', () => {
  const entries = [
    { date: '2026-11-01', kind: 'sunday', hymns: null },
    { date: '2026-11-08', kind: 'sunday', hymns: null },
  ];
  const { songs } = Hymns.parse(SAMPLE);
  const extra = Object.assign({}, songs[0], { day: 15 });
  const result = Hymns.merge(entries, songs.concat(extra), '2026-11');
  assert.strictEqual(result.entries[0].hymns.entrance.no, 106);
  assert.strictEqual(result.problems.length, 1);
  assert.strictEqual(result.problems[0].type, 'orphan');
  assert.strictEqual(result.problems[0].date, '2026-11-15');
});

test('flags a stated weekday that contradicts the ISO date', () => {
  const entries = [{ date: '2026-12-08', kind: 'feast', hymns: null }];
  const { songs } = Hymns.parse(`12月份彌撒曲
12月8日（一）
聖母無原罪節
進：1首
甲
奉：2首
乙
領：3首
丙
禮：4首
丁`);
  const result = Hymns.merge(entries, songs, '2026-12');
  assert.strictEqual(result.problems.length, 1);
  assert.strictEqual(result.problems[0].type, 'weekday');
  assert.ok(result.problems[0].message.includes('星期二'), result.problems[0].message);
});

test('does not report funerals as missing hymns', () => {
  const entries = [
    { date: '2026-11-13', kind: 'funeral', hymns: null },
    { date: '2026-11-15', kind: 'sunday', hymns: null },
  ];
  const result = Hymns.merge(entries, [], '2026-11');
  assert.deepStrictEqual(result.withoutHymns.map(e => e.date), ['2026-11-15']);
});

/* ---------- rotation ---------- */

const CONFIG = { sequence: ['鍾神父', '羅神父'], anchorDate: '2026-11-01', anchorIndex: 0 };

test('alternates weekly from the anchor', () => {
  assert.strictEqual(Rotation.priestFor('2026-11-01', CONFIG), '鍾神父');
  assert.strictEqual(Rotation.priestFor('2026-11-08', CONFIG), '羅神父');
  assert.strictEqual(Rotation.priestFor('2026-11-15', CONFIG), '鍾神父');
  assert.strictEqual(Rotation.priestFor('2026-12-06', CONFIG), '羅神父');
  assert.strictEqual(Rotation.priestFor('2026-12-13', CONFIG), '鍾神父');
  assert.strictEqual(Rotation.priestFor('2026-12-27', CONFIG), '鍾神父');
});

test('weekday feasts take the rotation of their week', () => {
  assert.strictEqual(Rotation.priestFor('2026-12-08', CONFIG), '羅神父');
  assert.strictEqual(Rotation.priestFor('2026-12-25', CONFIG), '羅神父');
});

test('works backwards before the anchor', () => {
  assert.strictEqual(Rotation.priestFor('2026-10-25', CONFIG), '羅神父');
  assert.strictEqual(Rotation.priestFor('2026-10-18', CONFIG), '鍾神父');
});

test('fills sundays and feasts but never funerals', () => {
  const entries = [
    { date: '2026-11-01', kind: 'sunday', priest: '鍾神父', priestSource: 'roster' },
    { date: '2026-11-08', kind: 'sunday', priest: null },
    { date: '2026-11-13', kind: 'funeral', priest: null },
    { date: '2026-11-22', kind: 'sunday', priest: '白神父' },
    { date: '2026-12-31', kind: 'yearEnd', priest: null },
  ];
  const { entries: out, report } = Rotation.apply(entries, CONFIG);
  assert.strictEqual(out[0].priest, '鍾神父');
  assert.strictEqual(out[0].priestSource, 'roster');
  assert.strictEqual(out[1].priest, '羅神父');
  assert.strictEqual(out[1].priestSource, 'rotation');
  assert.strictEqual(out[2].priest, null);
  assert.strictEqual(out[2].priestSource, 'todo');
  assert.strictEqual(out[3].priest, '白神父');
  assert.strictEqual(out[4].priest, null);
  assert.strictEqual(report.derived.length, 1);
  assert.strictEqual(report.overridden.length, 2);
  assert.strictEqual(report.pending.length, 2);
});

/* ---------- report ---------- */

for (const f of failures) {
  console.error(`FAIL  ${f.name}\n      ${f.err.message}`);
}
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
