/**
 * Month-file validation, shared by tools/validate.js (CI) and admin.html.
 *
 * Returns { errors, warnings } — both arrays of { at, message }.
 * An error blocks publishing; a warning is shown but does not.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./rotation.js'));
  } else {
    root.Schema = factory(root.Rotation);
  }
})(typeof self !== 'undefined' ? self : this, function (Rotation) {
  'use strict';

  const KINDS = ['sunday', 'feast', 'funeral', 'yearEnd'];
  const SOURCES = ['roster', 'rotation', 'todo', 'legacy'];
  const HYMN_KEYS = ['entrance', 'offertory', 'communion', 'recessional', 'gospel_acclamation'];
  const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  function weekdayOf(iso) {
    return '日一二三四五六'[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  }

  function validateMonth(data, options) {
    const opts = options || {};
    const rotation = opts.rotation || (Rotation && Rotation.DEFAULT_CONFIG);
    const people = opts.people || { priests: [], readers: [], aliases: {} };
    const known = new Set([...(people.priests || []), ...(people.readers || [])]);
    const aliases = people.aliases || {};

    const errors = [];
    const warnings = [];
    const err = (at, message) => errors.push({ at, message });
    const warn = (at, message) => warnings.push({ at, message });

    const where = `data/${opts.month || data.month}.json`;

    if (!data || typeof data !== 'object') {
      err(where, '檔案內容不是物件');
      return { errors, warnings };
    }
    if (data.schemaVersion !== 2) err(where, `schemaVersion 應為 2，目前是 ${data.schemaVersion}`);
    if (!data.month || !/^\d{4}-\d{2}$/.test(data.month)) err(where, 'month 必須是 YYYY-MM');
    if (opts.month && data.month !== opts.month) {
      err(where, `檔案內 month 是 "${data.month}"，與選擇的月份 "${opts.month}" 不符`);
    }
    if (!data.title) err(where, 'title 不能空白');
    if (!Array.isArray(data.entries) || !data.entries.length) {
      err(where, 'entries 至少需要一筆');
      return { errors, warnings };
    }

    const seen = new Set();
    let prev = '';

    data.entries.forEach((e, i) => {
      const at = `第 ${i + 1} 列${e && e.date ? `（${e.date}）` : ''}`;
      if (!e || typeof e !== 'object') {
        err(at, '資料格式錯誤');
        return;
      }

      if (!ISO_RE.test(e.date || '')) err(at, `日期必須是 YYYY-MM-DD，目前是 "${e.date}"`);
      else {
        if (data.month && !e.date.startsWith(data.month)) err(at, `日期 ${e.date} 不在 ${data.month} 之內`);
        if (Number.isNaN(new Date(`${e.date}T00:00:00Z`).getTime())) err(at, `日期 ${e.date} 無效`);
      }

      if (!TIME_RE.test(e.time || '')) err(at, `時間必須是 HH:MM，目前是 "${e.time}"`);
      if (KINDS.indexOf(e.kind) === -1) err(at, `kind 必須是 ${KINDS.join(' / ')}，目前是 "${e.kind}"`);
      if (!e.occasion) err(at, '節日／主日名稱不能空白');

      const key = `${e.date}T${e.time}`;
      if (key < prev) err(at, '必須按日期時間排序');
      prev = key;
      if (seen.has(key)) err(at, `同一天同一時間重複：${e.date} ${e.time}`);
      seen.add(key);

      if (e.priestSource && SOURCES.indexOf(e.priestSource) === -1) {
        err(at, `priestSource 必須是 ${SOURCES.join(' / ')}，目前是 "${e.priestSource}"`);
      }
      if (!e.priest && e.priestSource !== 'todo') err(at, '未填主禮神父時 priestSource 必須是 todo');
      if (e.priest && e.priestSource === 'todo') err(at, '已填主禮神父但 priestSource 仍是 todo');

      if (e.priestSource === 'rotation' && e.priest && rotation) {
        const derived = Rotation.priestFor(e.date, rotation);
        if (derived && derived !== e.priest) {
          warn(at, `輪值目前已改為 ${derived}，此列保留已發佈的 ${e.priest}`);
        }
        if ((rotation.never || []).indexOf(e.kind) !== -1) {
          err(at, `kind ${e.kind} 不應由輪值產生`);
        }
      }

      [
        ['priest', e.priest],
        ['reader', e.reader],
        ['prayer_reporter', e.prayer_reporter],
      ].forEach(([field, value]) => {
        if (!value) return;
        const base = String(value).replace(/[（(].*$/, '').trim();
        if (aliases[base]) warn(at, `${field} 用了異體字「${base}」，建議改為「${aliases[base]}」`);
        else if (known.size && !known.has(base)) warn(at, `${field}「${base}」不在 data/people.json 名單內`);
      });

      if (e.hymns != null) {
        if (typeof e.hymns !== 'object' || Array.isArray(e.hymns)) {
          err(at, 'hymns 必須是物件或 null');
        } else {
          const slots = Object.entries(e.hymns);
          if (!slots.length) warn(at, 'hymns 是空物件，應改為 null');
          slots.forEach(([slot, hymn]) => {
            if (HYMN_KEYS.indexOf(slot) === -1) err(at, `未知的聖歌欄位「${slot}」`);
            if (!hymn || typeof hymn !== 'object') {
              err(at, `hymns.${slot} 格式錯誤`);
              return;
            }
            if (hymn.no != null && (!Number.isInteger(hymn.no) || hymn.no < 1 || hymn.no > 999)) {
              err(at, `hymns.${slot}.no 必須是 1–999 的整數`);
            }
            if (!hymn.no && !hymn.title) err(at, `hymns.${slot} 至少要有編號或歌名`);
          });
          if (!e.hymns.entrance) warn(at, '沒有進堂詠');
        }
      } else if (e.kind !== 'funeral' && e.kind !== 'yearEnd') {
        warn(at, '尚未填聖歌，網頁會顯示「聖歌待補」');
      }

      if (e.kind === 'sunday' && e.time !== '08:15') warn(at, `主日時間是 ${e.time}，平日彌撒應使用 feast`);
      if (e.kind === 'funeral' && e.hymns) warn(at, '追思彌撒填了聖歌，請確認是否正確');
      if (e.kind === 'sunday' && weekdayOf(e.date) !== '日') err(at, `${e.date} 不是主日`);
      if ((e.kind === 'feast' || e.kind === 'funeral') && weekdayOf(e.date) === '日') {
        warn(at, `${e.date} 是主日，但 kind 是 ${e.kind}`);
      }
    });

    const count = data.entries.length;
    if (count < 3 || count > 12) warn(where, `共 ${count} 列，數量不太尋常`);
    const sundays = data.entries.filter(e => e.kind === 'sunday');
    if (sundays.length && sundays.length < 4) warn(where, `只有 ${sundays.length} 個主日`);

    return { errors, warnings };
  }

  /** Sundays in a "YYYY-MM" month, as ISO dates. */
  function sundaysOf(month) {
    const [year, mon] = month.split('-').map(Number);
    const out = [];
    const d = new Date(Date.UTC(year, mon - 1, 1));
    while (d.getUTCMonth() === mon - 1) {
      if (d.getUTCDay() === 0) out.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  }

  return { validateMonth, sundaysOf, weekdayOf, KINDS, SOURCES, HYMN_KEYS };
});
