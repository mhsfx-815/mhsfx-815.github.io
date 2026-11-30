/**
 * Shared renderer for all three views.
 * The page supplies <body data-view="cards|tables|carousel">.
 */
(function () {
  'use strict';

  const DEFAULT_TIME = '08:15';
  const WEEKDAYS = '日一二三四五六';

  const HYMN_SLOTS = [
    ['entrance', '進堂詠'],
    ['offertory', '奉獻詠'],
    ['communion', '領主詠'],
    ['recessional', '禮成詠'],
    ['gospel_acclamation', '福音詠'],
  ];

  const view = document.body.dataset.view || 'cards';
  const VISIBLE_MONTHS = 3;
  const scheduleEl = document.getElementById('schedule');
  const selectEl = document.getElementById('month-select');
  const titleEl = document.getElementById('page-title');
  const mainTitleEl = document.getElementById('main-title');

  let manifest = { months: [] };
  let monthData = null;

  /* ---------- helpers ---------- */

  const esc = value =>
    String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));

  function localISO(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function utcDate(iso) {
    return new Date(`${iso}T00:00:00Z`);
  }

  function isSundayMass(entry) {
    return entry.time === DEFAULT_TIME && utcDate(entry.date).getUTCDay() === 0;
  }

  function dateLabel(entry) {
    const d = utcDate(entry.date);
    const base = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
    if (isSundayMass(entry)) return base;
    const time = entry.time === DEFAULT_TIME ? DEFAULT_TIME.replace(/^0/, '') : entry.time;
    return `${base}（${WEEKDAYS[d.getUTCDay()]}）${time}`;
  }

  function occasionText(entry) {
    const base = entry.occasion || '';
    // The 甲/乙/丙 year belongs to the Sunday cycle; feasts don't carry it.
    return entry.kind === 'sunday' && entry.liturgicalYear ? `${base}（${entry.liturgicalYear}年）` : base;
  }

  function hymnText(hymn) {
    if (!hymn) return null;
    if (hymn.no && hymn.title) return `${hymn.no}首 ${hymn.title}`;
    if (hymn.no) return `${hymn.no}首`;
    return hymn.title || null;
  }

  function priestText(entry) {
    return entry.priest || '<span class="pending">待定</span>';
  }

  function nextOpenIndex(entries) {
    const today = localISO(new Date());
    const idx = entries.findIndex(e => e.date >= today);
    return idx === -1 ? Math.max(entries.length - 1, 0) : idx;
  }

  /* ---------- data ---------- */

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  function pickDefaultMonth(months) {
    const requested = new URLSearchParams(location.search).get('month');
    if (requested && months.includes(requested)) return requested;
    const today = localISO(new Date()).slice(0, 7);
    const upcoming = months.find(m => m >= today);
    return upcoming || months[months.length - 1];
  }

  function monthOptionLabel(month) {
    const [year, mon] = month.split('-');
    return `${year}年${Number(mon)}月`;
  }

  /**
   * The dropdown only lists the newest few months; `required` keeps a
   * deep-linked month (e.g. ?month=2025-08) selectable without widening
   * the list for everyone.
   */
  function fillMonthSelect(months, required) {
    const visible = months.slice(-VISIBLE_MONTHS);
    const extra = required && !visible.includes(required) ? [required] : [];
    const options = Array.from(new Set(visible.concat(extra))).sort();

    selectEl.innerHTML = options
      .map(m => `<option value="${m}">${monthOptionLabel(m)}</option>`)
      .join('');
  }

  /* ---------- states ---------- */

  function showState(message, kind) {
    scheduleEl.innerHTML = `<p class="state${kind === 'error' ? ' state--error' : ''}">${esc(message)}</p>`;
  }

  /* ---------- renderers ---------- */

  function fieldHtml(label, value, modifier) {
    return `<div class="field${modifier ? ` field--${modifier}` : ''}">
      <div class="field__label">${esc(label)}</div>
      <div class="field__value">${value}</div>
    </div>`;
  }

  function servicePanel(entry) {
    const fields = [fieldHtml('主禮神父', priestText(entry), 'priest')];
    if (entry.reader) fields.push(fieldHtml('讀經一／信友禱文', esc(entry.reader)));
    if (entry.prayer_reporter) fields.push(fieldHtml('早禱／讀經二／堂區報告', esc(entry.prayer_reporter)));
    return `<section class="panel">
      <h3 class="panel__title">🙏 服務人員</h3>
      ${fields.join('')}
    </section>`;
  }

  function hymnPanel(entry) {
    if (!entry.hymns) {
      return `<section class="panel">
        <h3 class="panel__title">🎵 彌撒聖歌</h3>
        <p class="muted">聖歌待補</p>
      </section>`;
    }
    const rows = HYMN_SLOTS
      .filter(([key]) => entry.hymns[key])
      .map(([key, label]) => fieldHtml(label, esc(hymnText(entry.hymns[key]))))
      .join('');
    return `<section class="panel">
      <h3 class="panel__title">🎵 彌撒聖歌</h3>
      ${rows}
    </section>`;
  }

  function cardHtml(entry, open) {
    return `<details class="mass-card"${open ? ' open' : ''}>
      <summary class="mass-card__summary">
        <span class="mass-card__heading">
          <span class="mass-card__date">${esc(dateLabel(entry))}</span>
          <span class="mass-card__occasion">${esc(occasionText(entry))}</span>
        </span>
      </summary>
      <div class="mass-card__body">
        <div class="grid-2">
          ${servicePanel(entry)}
          ${hymnPanel(entry)}
        </div>
      </div>
    </details>`;
  }

  function renderCards(entries) {
    const open = nextOpenIndex(entries);
    scheduleEl.innerHTML = `<div class="cards">${entries
      .map((e, i) => cardHtml(e, i === open))
      .join('')}</div>`;
  }

  function renderTables(entries) {
    const rows = entries
      .map(
        e => `<tr>
          <td class="col-date">${esc(dateLabel(e))}</td>
          <td class="col-occasion">${esc(occasionText(e))}</td>
          <td>${esc(e.reader || '—')}</td>
          <td>${esc(e.prayer_reporter || '—')}</td>
          <td class="col-priest">${priestText(e)}</td>
        </tr>`
      )
      .join('');

    const hymnRows = entries
      .map(e => {
        const cells = ['entrance', 'offertory', 'communion', 'recessional']
          .map(key => `<td>${esc(hymnText(e.hymns && e.hymns[key]) || '—')}</td>`)
          .join('');
        return `<tr>
          <td class="col-date">${esc(dateLabel(e))}</td>
          <td class="col-occasion">${esc(occasionText(e))}</td>
          ${cells}
        </tr>`;
      })
      .join('');

    scheduleEl.innerHTML = `
      <div class="tabs" role="tablist">
        <button class="tab" id="tab-btn-services" role="tab" aria-controls="tab-services" aria-selected="true" data-tab="services">🙏 服務人員</button>
        <button class="tab" id="tab-btn-hymns" role="tab" aria-controls="tab-hymns" aria-selected="false" data-tab="hymns">🎵 彌撒聖歌</button>
      </div>
      <div class="tabpanel" id="tab-services" role="tabpanel" aria-labelledby="tab-btn-services">
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>日期</th><th>節日／主日</th><th>讀經一／信友禱文</th><th>早禱／讀經二／堂區報告</th><th>主禮神父</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
      <div class="tabpanel" id="tab-hymns" role="tabpanel" aria-labelledby="tab-btn-hymns" hidden>
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>日期</th><th>節日／主日</th><th>進堂詠</th><th>奉獻詠</th><th>領主詠</th><th>禮成詠</th>
            </tr></thead>
            <tbody>${hymnRows}</tbody>
          </table>
        </div>
      </div>`;

    setupTabs();
  }

  function setupTabs() {
    const buttons = Array.from(scheduleEl.querySelectorAll('.tab'));
    const show = name => {
      buttons.forEach(btn => {
        const active = btn.dataset.tab === name;
        btn.setAttribute('aria-selected', String(active));
        btn.classList.toggle('is-active', active);
        scheduleEl.querySelector(`#tab-${btn.dataset.tab}`).hidden = !active;
      });
    };
    buttons.forEach(btn =>
      btn.addEventListener('click', () => {
        show(btn.dataset.tab);
        history.replaceState(null, '', `#${btn.dataset.tab}`);
      })
    );
    const hash = location.hash.replace('#', '');
    show(hash === 'hymns' ? 'hymns' : 'services');
  }

  function renderCarousel(entries) {
    const slides = entries
      .map(
        e => `<article class="slide">
          <header class="slide__header">
            <div class="slide__date">${esc(dateLabel(e))}</div>
            <div class="slide__occasion">${esc(occasionText(e))}</div>
          </header>
          <div class="grid-1">
            ${servicePanel(e)}
            ${hymnPanel(e)}
          </div>
        </article>`
      )
      .join('');

    scheduleEl.innerHTML = `
      <div class="carousel" id="carousel">${slides}</div>
      <div class="dots" id="dots">${entries
        .map((_, i) => `<span class="dot${i === 0 ? ' is-active' : ''}" data-index="${i}"></span>`)
        .join('')}</div>`;

    const track = document.getElementById('carousel');
    const dots = Array.from(document.querySelectorAll('.dot'));

    const sync = () => {
      const slide = track.querySelector('.slide');
      if (!slide) return;
      const gap = parseFloat(getComputedStyle(track).columnGap || '0') || 0;
      const step = slide.offsetWidth + gap;
      const index = Math.min(entries.length - 1, Math.max(0, Math.round(track.scrollLeft / step)));
      dots.forEach((dot, i) => dot.classList.toggle('is-active', i === index));
    };

    track.addEventListener('scroll', sync, { passive: true });
    dots.forEach(dot =>
      dot.addEventListener('click', () => {
        const slide = track.querySelectorAll('.slide')[Number(dot.dataset.index)];
        if (slide) track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: 'smooth' });
      })
    );
  }

  /* ---------- flow ---------- */

  async function loadMonth(value) {
    if (!value) return;
    showState('正在載入彌撒安排…');
    try {
      const data = await fetchJson(`data/${value}.json`);
      monthData = data;

      if (titleEl) titleEl.textContent = data.title || '彌撒安排表';
      if (mainTitleEl) mainTitleEl.textContent = `📿 ${data.title || '彌撒安排表'} 📿`;

      const entries = Array.isArray(data.entries) ? data.entries : [];
      if (!entries.length) {
        showState('這個月份還沒有安排。');
        return;
      }

      if (view === 'tables') renderTables(entries);
      else if (view === 'carousel') renderCarousel(entries);
      else renderCards(entries);
    } catch (err) {
      console.error(err);
      showState('載入彌撒安排時發生錯誤，請稍後再試。', 'error');
    }
  }

  async function init() {
    try {
      manifest = await fetchJson('data/index.json');
      const months = (manifest.months || []).slice().sort();
      if (!months.length) {
        selectEl.innerHTML = '<option value="">沒有可用的月份資料</option>';
        showState('沒有可用的月份資料。', 'error');
        return;
      }
      const initial = pickDefaultMonth(months);
      fillMonthSelect(months, initial);
      selectEl.value = initial;
      selectEl.disabled = false;
      selectEl.addEventListener('change', () => {
        history.replaceState(null, '', `?month=${encodeURIComponent(selectEl.value)}`);
        loadMonth(selectEl.value);
      });
      await loadMonth(initial);
    } catch (err) {
      console.error(err);
      showState('載入月份資料時發生錯誤。', 'error');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
