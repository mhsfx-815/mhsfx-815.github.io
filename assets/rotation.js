/**
 * Priest rotation.
 *
 * The parish rotates Sunday/feast celebrants on a fixed cycle (鍾 ⇄ 羅).
 * A value on the roster always wins; funerals and year-end Masses are never
 * auto-assigned, because those celebrants are arranged separately.
 *
 * Rotation is applied when a month is written (admin / tools), and the result
 * is stored in the month file together with `priestSource`, so a later change
 * to this config can never silently rewrite an already-published schedule.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rotation = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_CONFIG = {
    sequence: ['鍾神父', '羅神父'],
    anchorDate: '2026-11-01',
    anchorIndex: 0,
    appliesTo: ['sunday', 'feast'],
    never: ['funeral', 'yearEnd'],
  };

  const DAY_MS = 86400000;

  function daysBetween(fromISO, toISO) {
    const a = Date.parse(`${fromISO}T00:00:00Z`);
    const b = Date.parse(`${toISO}T00:00:00Z`);
    return Math.round((b - a) / DAY_MS);
  }

  /** Even weeks from the anchor keep the anchor priest; odd weeks advance. */
  function priestFor(dateISO, config) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, config || {});
    const { sequence, anchorDate, anchorIndex } = cfg;
    if (!sequence || !sequence.length) return null;
    const weeks = Math.floor(daysBetween(anchorDate, dateISO) / 7);
    const idx = (((anchorIndex + weeks) % sequence.length) + sequence.length) % sequence.length;
    return sequence[idx];
  }

  /**
   * Fill missing celebrants. Returns new entries plus a report so the admin UI
   * can show "4 derived, 1 overridden" before anything is committed.
   */
  function apply(entries, config) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, config || {});
    const report = { derived: [], overridden: [], pending: [] };

    const out = entries.map(e => {
      if (e.priest) {
        report.overridden.push({ date: e.date, priest: e.priest });
        return Object.assign({}, e, { priestSource: e.priestSource || 'roster' });
      }
      if (cfg.never.includes(e.kind) || !cfg.appliesTo.includes(e.kind)) {
        report.pending.push({ date: e.date, kind: e.kind });
        return Object.assign({}, e, { priest: null, priestSource: 'todo' });
      }
      const priest = priestFor(e.date, cfg);
      if (!priest) {
        report.pending.push({ date: e.date, kind: e.kind });
        return Object.assign({}, e, { priest: null, priestSource: 'todo' });
      }
      report.derived.push({ date: e.date, priest });
      return Object.assign({}, e, { priest, priestSource: 'rotation' });
    });

    return { entries: out, report };
  }

  return { DEFAULT_CONFIG, priestFor, apply, daysBetween };
});
