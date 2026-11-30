/**
 * Hymn text parser.
 *
 * Input is the parish song sheet as text (transcribed by hand, or by the vision
 * model from a photo of the sheet). Format:
 *
 *   11月份彌撒曲
 *   11月1日
 *   常年期第三十一主日
 *   諸聖節
 *   進：106首
 *   讚頌天主
 *   奉：84首
 *   敬獻給你
 *   ...
 *
 * Output is structural: one record per date, each hymn as { no, title }.
 * The parser never guesses a year — the caller supplies the target month.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Hymns = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LABELS = {
    進: 'entrance',
    奉: 'offertory',
    領: 'communion',
    禮: 'recessional',
    福: 'gospel_acclamation',
  };

  const ZH_NAMES = {
    entrance: '進堂詠',
    offertory: '奉獻詠',
    communion: '領主詠',
    recessional: '禮成詠',
    gospel_acclamation: '福音詠',
  };

  const HEADER_RE = /^(\d{1,2})\s*月份\s*(?:彌撒曲|彌撒聖歌|聖歌|歌詠)?\s*$/;
  const DATE_RE = /^(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:[（(]\s*([一二三四五六日天])\s*[)）])?/;
  const LABEL_RE = /^(進|奉|領|禮|福)(?:堂|獻|主|成|音)?詠?\s*[：:]\s*(?:第\s*)?(\d+)\s*首?\s*(.*)$/;

  const pad2 = n => String(n).padStart(2, '0');

  function normalize(text) {
    return String(text)
      .replace(/\u00a0|\u3000/g, ' ')
      .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/：/g, ':');
  }

  /**
   * @returns {{month:number|null, songs:Array, warnings:string[]}}
   *   songs: [{ day, statedWeekday, occasions:string[], hymns:{entrance?:{no,title}} }]
   */
  function parse(text) {
    const lines = normalize(text)
      .split(/\r?\n/)
      .map(l => l.replace(/\s+$/, '').trim())
      .filter(Boolean);

    const warnings = [];
    const songs = [];
    let month = null;
    let cur = null;
    let curKey = null;

    const flush = () => {
      if (cur) songs.push(cur);
      cur = null;
      curKey = null;
    };

    for (const line of lines) {
      if (!cur) {
        const h = line.match(HEADER_RE);
        if (h) {
          month = Number(h[1]);
          continue;
        }
      }

      const d = line.match(DATE_RE);
      if (d && !LABEL_RE.test(line)) {
        flush();
        cur = { day: Number(d[2]), statedWeekday: d[3] || null, occasions: [], hymns: {} };
        continue;
      }
      if (!cur) {
        warnings.push(`ignored before first date: "${line}"`);
        continue;
      }

      const l = line.match(LABEL_RE);
      if (l) {
        const key = LABELS[l[1]];
        if (cur.hymns[key]) warnings.push(`${cur.day}日 重複標示 ${ZH_NAMES[key]}`);
        cur.hymns[key] = { no: Number(l[2]), title: l[3].trim() || null };
        curKey = key;
        continue;
      }

      if (curKey && !cur.hymns[curKey].title) {
        cur.hymns[curKey].title = line;
        continue;
      }
      if (curKey) {
        // A title wrapped onto a second line ("上主，萬有天主" / "（一）").
        cur.hymns[curKey].title += line;
        continue;
      }

      cur.occasions.push(line);
    }

    flush();

    if (!month) warnings.push('no "N月份彌撒曲" header found');
    for (const s of songs) {
      if (!s.hymns.recessional) warnings.push(`${s.day}日 缺少禮成詠`);
      if (!s.hymns.entrance) warnings.push(`${s.day}日 缺少進堂詠`);
      if (!s.occasions.length) warnings.push(`${s.day}日 缺少節日名稱`);
    }

    return { month, songs, warnings };
  }

  /**
   * Merge parsed songs into roster entries.
   *
   * @param {Array} entries     v2 entries, each with date "YYYY-MM-DD"
   * @param {Array} songs       output of parse()
   * @param {string} yearMonth  the month being written, e.g. "2026-11"
   */
  function merge(entries, songs, yearMonth) {
    const byDate = new Map();
    for (const s of songs) byDate.set(`${yearMonth}-${pad2(s.day)}`, s);

    const problems = [];
    const updated = entries.map(e => {
      const song = byDate.get(e.date);
      if (!song) return e;
      byDate.delete(e.date);

      if (song.statedWeekday) {
        const actual = '日一二三四五六'[new Date(`${e.date}T00:00:00Z`).getUTCDay()];
        const stated = song.statedWeekday === '天' ? '日' : song.statedWeekday;
        if (stated !== actual) {
          problems.push({
            date: e.date,
            type: 'weekday',
            message: `歌詠表寫星期${stated}，但 ${e.date} 是星期${actual}`,
          });
        }
      }

      return Object.assign({}, e, {
        hymns: Object.keys(song.hymns).length ? song.hymns : null,
      });
    });

    const orphanSongs = Array.from(byDate.keys()).map(date => ({
      date,
      type: 'orphan',
      message: `歌詠表有 ${date}，但讀經員時間表沒有這一天`,
    }));

    const withoutHymns = updated
      .filter(e => !e.hymns && e.kind !== 'funeral' && e.kind !== 'yearEnd')
      .map(e => ({ date: e.date, kind: e.kind }));

    return { entries: updated, problems: problems.concat(orphanSongs), withoutHymns };
  }

  return { parse, merge, ZH_NAMES };
});
