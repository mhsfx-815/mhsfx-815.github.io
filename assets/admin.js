/**
 * admin.html — manual editor for data/YYYY-MM.json.
 *
 * Deliberately no OCR and no third-party service: the roster photo is only
 * displayed for reference and archived to rosters/YYYY-MM.jpg on publish.
 * The GitHub token is kept in sessionStorage for this tab only.
 */
(function () {
  'use strict';

  const REPO = { owner: 'mhsfx-815', repo: 'mhsfx-815.github.io', branch: 'main' };
  const API = 'https://api.github.com';
  const TOKEN_KEY = 'mhsfx_gh_token';
  const NEVER_DERIVE = ['funeral', 'yearEnd'];

  const KIND_LABELS = {
    sunday: '主日',
    feast: '平日節慶',
    funeral: '追思',
    yearEnd: '謝主禮',
  };
  const HYMN_SLOTS = [
    ['entrance', '進堂詠'],
    ['offertory', '奉獻詠'],
    ['communion', '領主詠'],
    ['recessional', '禮成詠'],
    ['gospel_acclamation', '福音詠'],
  ];

  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const mock = params.has('mock');

  const state = {
    token: sessionStorage.getItem(TOKEN_KEY) || '',
    months: [],
    month: null,
    data: null,
    baseJson: '',
    rotation: null,
    people: null,
    imageFile: null,
    imageUrl: null,
    archivedUrl: null,
    parsed: null,
    validation: { errors: [], warnings: [] },
    busy: false,
  };

  /* ---------------- helpers ---------------- */

  const esc = value =>
    String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));

  const pad2 = n => String(n).padStart(2, '0');

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  const monthOf = iso => (iso || '').slice(0, 7);

  function monthLabel(ym) {
    const [y, m] = ym.split('-');
    return `${y}年${Number(m)}月`;
  }

  function addDays(iso, days) {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function derivedPriest(entry) {
    if (!entry.date || NEVER_DERIVE.includes(entry.kind)) return null;
    if (!state.rotation) return null;
    return Rotation.priestFor(entry.date, state.rotation);
  }

  function hymnSummary(hymns) {
    if (!hymns) return '';
    return ['entrance', 'offertory', 'communion', 'recessional']
      .map(key => (hymns[key] && hymns[key].no ? hymns[key].no : '•'))
      .join(' / ');
  }

  function setStatus(el, message, kind) {
    el.textContent = message;
    el.className = `status-line${kind ? ` status-line--${kind}` : ''}`;
  }

  /* ---------------- GitHub ---------------- */

  async function gh(path, options) {
    const opts = options || {};
    const res = await fetch(API + path, {
      method: opts.method || 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${state.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const reason = data && data.message ? data.message : res.statusText;
      throw new Error(`${res.status} ${reason}`);
    }
    return data;
  }

  async function verifyToken() {
    const repo = await gh(`/repos/${REPO.owner}/${REPO.repo}`);
    const canPush = !repo.permissions || repo.permissions.push !== false;
    if (!canPush) throw new Error('這個 token 沒有本儲存庫的寫入權限');
    return repo.full_name;
  }

  async function commitFiles(files, message) {
    const { owner, repo, branch } = REPO;

    const ref = await gh(`/repos/${owner}/${repo}/git/ref/heads/${branch}`);
    const headSha = ref.object.sha;
    const head = await gh(`/repos/${owner}/${repo}/git/commits/${headSha}`);

    const tree = [];
    for (const file of files) {
      const blob = await gh(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: {
          content: file.content,
          encoding: file.encoding || 'utf-8',
        },
      });
      tree.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    const newTree = await gh(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: { base_tree: head.tree.sha, tree },
    });

    const commit = await gh(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: { message, tree: newTree.sha, parents: [headSha] },
    });

    await gh(`/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
      method: 'PATCH',
      body: { sha: commit.sha },
    });

    return commit;
  }

  async function fileToBase64(file) {
    const buffer = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < buffer.length; i += chunk) {
      binary += String.fromCharCode.apply(null, buffer.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  /* ---------------- data loading ---------------- */

  async function loadJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  async function boot() {
    setStatus($('connect-status'), '正在載入設定…');
    try {
      const [manifest, rotation, people] = await Promise.all([
        loadJson('data/index.json'),
        loadJson('data/rotation.json'),
        loadJson('data/people.json'),
      ]);
      state.months = (manifest.months || []).slice().sort();
      state.rotation = rotation;
      state.people = people;
    } catch (err) {
      setStatus($('connect-status'), `無法載入 data/：${err.message}`, 'error');
      return;
    }

    renderMonthOptions();
    wireEvents();
    refreshConnectionUI();

    const requested = params.get('month');
    const initial = requested || state.months[state.months.length - 1] || monthOf(todayISO());
    await openMonth(initial, { create: !state.months.includes(initial) });
  }

  function renderMonthOptions() {
    const select = $('month-select');
    select.innerHTML = state.months
      .map(m => `<option value="${m}">${monthLabel(m)}</option>`)
      .join('');
    if (state.month) select.value = state.month;
  }

  async function openMonth(month, options) {
    const opts = options || {};
    state.month = month;
    state.parsed = null;
    clearImage();

    try {
      const data = await loadJson(`data/${month}.json`);
      state.data = data;
      state.baseJson = JSON.stringify(data);
    } catch (err) {
      if (!opts.create) {
        setStatus($('commit-status'), `讀取 ${month} 失敗：${err.message}`, 'error');
        return;
      }
      state.data = blankMonth(month);
      state.baseJson = '';
    }

    if (state.data && !state.data.month) state.data.month = month;
    if (!state.data.title) state.data.title = `${Number(month.slice(5))}月份8:15彌撒安排`;
    if (!Array.isArray(state.data.entries)) state.data.entries = [];

    $('month-select').value = month;
    $('month-new').value = '';
    $('title-input').value = state.data.title || '';
    $('commit-message').value = state.baseJson ? `更新 ${month} 安排` : `新增 ${month} 安排`;
    $('hymn-text').value = '';
    $('hymn-result').hidden = true;
    $('btn-apply-hymns').disabled = true;

    renderEditor();
    loadArchivedPhoto(month);
    refresh();
  }

  function blankMonth(month) {
    const sundays = Schema.sundaysOf(month);
    return {
      schemaVersion: 2,
      month,
      title: `${Number(month.slice(5))}月份8:15彌撒安排`,
      entries: sundays.map(date => ({
        date,
        time: '08:15',
        kind: 'sunday',
        occasion: '',
        liturgicalYear: null,
        priest: null,
        priestSource: 'todo',
        reader: null,
        prayer_reporter: null,
        hymns: null,
      })),
    };
  }

  async function loadArchivedPhoto(month) {
    clearArchivedPhoto();
    $('photo-input').value = '';
    setStatus($('photo-status'), '');
    try {
      const res = await fetch(`rosters/${month}.jpg`, { cache: 'no-cache' });
      if (res.ok) {
        const blob = await res.blob();
        state.archivedUrl = URL.createObjectURL(blob);
        $('photo-img').src = state.archivedUrl;
        $('photo-preview').hidden = false;
        setStatus($('photo-status'), '已載入已存檔的照片。');
        $('btn-photo-clear').hidden = true;
      }
    } catch (err) {
      /* no archived photo yet */
    }
  }

  function clearArchivedPhoto() {
    if (state.archivedUrl) URL.revokeObjectURL(state.archivedUrl);
    state.archivedUrl = null;
    $('photo-preview').hidden = true;
    $('btn-photo-clear').hidden = false;
  }

  function clearImage() {
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = null;
    state.imageFile = null;
    clearArchivedPhoto();
  }

  /* ---------------- editor ---------------- */

  function renderEditor() {
    const body = $('editor-body');
    body.innerHTML = state.data.entries.map((entry, i) => rowHtml(entry, i)).join('');
  }

  function rowHtml(entry, i) {
    const derived = derivedPriest(entry);
    const source = entry.priestSource || (entry.priest ? 'roster' : 'todo');
    const isDerived = source === 'rotation';
    const priestValue = entry.priest || '';
    const placeholder = derived ? `輪值：${derived}` : '待定';

    const kindOptions = Object.keys(KIND_LABELS)
      .map(k => `<option value="${k}"${entry.kind === k ? ' selected' : ''}>${KIND_LABELS[k]}</option>`)
      .join('');

    const yearOptions = ['', '甲', '乙', '丙']
      .map(y => `<option value="${y}"${(entry.liturgicalYear || '') === y ? ' selected' : ''}>${y || '—'}</option>`)
      .join('');

    const summary = hymnSummary(entry.hymns);
    const isEmptySunday = !entry.hymns && entry.kind !== 'funeral' && entry.kind !== 'yearEnd';
    const priestClass = isDerived ? 'in--derived' : entry.priest ? 'in--override' : '';

    return `<tr data-i="${i}"${entry.kind === 'sunday' ? ' class="is-sunday"' : ''}>
      <td><input type="date" data-f="date" value="${esc(entry.date)}" aria-label="日期"></td>
      <td><input type="time" data-f="time" value="${esc(entry.time)}" aria-label="時間"></td>
      <td><select data-f="kind" aria-label="類型">${kindOptions}</select></td>
      <td><input type="text" data-f="occasion" value="${esc(entry.occasion)}" aria-label="節日"></td>
      <td><input type="text" data-f="reader" value="${esc(entry.reader || '')}" aria-label="讀經一"></td>
      <td><input type="text" data-f="prayer_reporter" value="${esc(entry.prayer_reporter || '')}" aria-label="早禱及報告"></td>
      <td><input type="text" data-f="priest" value="${esc(priestValue)}"
                 class="${priestClass}"
                 placeholder="${esc(placeholder)}" aria-label="主禮神父"></td>
      <td><select data-f="liturgicalYear" aria-label="禮儀年">${yearOptions}</select></td>
      <td><button type="button" class="btn hymn-cell${isEmptySunday ? ' hymn-cell--empty' : ''}" data-act="hymns">${esc(summary || '待補')}</button></td>
      <td><button type="button" class="btn" data-act="delete" title="刪除這一列">✕</button></td>
    </tr>`;
  }

  function updatePriestCell(tr, entry) {
    const input = tr.querySelector('[data-f="priest"]');
    const derived = derivedPriest(entry);
    const source = entry.priestSource || (entry.priest ? 'roster' : 'todo');
    input.value = entry.priest || '';
    input.placeholder = derived ? `輪值：${derived}` : '待定';
    input.classList.toggle('in--derived', source === 'rotation');
    input.classList.toggle('in--override', source === 'roster' && !!entry.priest);
  }

  function readField(entry, field, rawValue) {
    const value = rawValue == null ? '' : String(rawValue);

    if (field === 'priest') {
      const text = value.trim();
      entry.priest = text || null;
      entry.priestSource = text ? 'roster' : 'todo';
      return;
    }
    if (field === 'liturgicalYear') {
      entry.liturgicalYear = value || null;
      return;
    }
    if (field === 'date' || field === 'time') {
      entry[field] = value;
      return;
    }
    if (field === 'reader' || field === 'prayer_reporter') {
      entry[field] = value.trim() || null;
      return;
    }
    entry[field] = value;
  }

  /* ---------------- draft / validation / diff ---------------- */

  function draftForSave() {
    const entries = state.data.entries.map(e => Object.assign({}, e));

    for (const entry of entries) {
      if (entry.priest) continue;
      const derived = derivedPriest(entry);
      if (derived) {
        entry.priest = derived;
        entry.priestSource = 'rotation';
      } else {
        entry.priest = null;
        entry.priestSource = 'todo';
      }
    }

    for (const entry of entries) {
      if (!entry.occasion) entry.occasion = '';
      if (!entry.hymns) entry.hymns = null;
    }

    entries.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));

    return {
      schemaVersion: 2,
      month: state.month,
      title: $('title-input').value.trim() || `${Number(state.month.slice(5))}月份8:15彌撒安排`,
      entries,
    };
  }

  function jsonOf(draft) {
    return JSON.stringify(draft, null, 2) + '\n';
  }

  function refresh() {
    if (!state.data) return;
    const draft = draftForSave();
    state.validation = Schema.validateMonth(draft, {
      month: state.month,
      rotation: state.rotation,
      people: state.people,
    });
    renderCheck();
    renderDiff(draft);
    updateCommitButton(draft);
  }

  function renderCheck() {
    const { errors, warnings } = state.validation;
    const box = $('check-result');
    if (!errors.length && !warnings.length) {
      box.innerHTML = '<span class="ok">✓ 沒有問題，可以發佈。</span>';
      return;
    }
    const parts = [];
    if (errors.length) {
      parts.push(`<div class="bad">${errors.length} 個錯誤（必須修正）</div>`);
      parts.push(`<ul>${errors.map(e => `<li><b>${esc(e.at)}</b>：${esc(e.message)}</li>`).join('')}</ul>`);
    }
    if (warnings.length) {
      parts.push(`<div class="warn">${warnings.length} 個提醒</div>`);
      parts.push(`<ul>${warnings.map(w => `<li><b>${esc(w.at)}</b>：${esc(w.message)}</li>`).join('')}</ul>`);
    }
    box.innerHTML = parts.join('');
  }

  function diffEntries(before, after) {
    const keyOf = e => `${e.date}T${e.time}`;
    const oldMap = new Map((before || []).map(e => [keyOf(e), e]));
    const changes = [];

    for (const entry of after) {
      const key = keyOf(entry);
      const old = oldMap.get(key);
      if (!old) {
        changes.push({ type: 'added', key, entry });
        continue;
      }
      oldMap.delete(key);
      const fields = [];
      for (const field of ['kind', 'occasion', 'reader', 'prayer_reporter', 'priest', 'liturgicalYear']) {
        const a = old[field] || '';
        const b = entry[field] || '';
        if (String(a) !== String(b)) fields.push({ field, from: a, to: b });
      }
      if (JSON.stringify(old.hymns || null) !== JSON.stringify(entry.hymns || null)) {
        fields.push({ field: 'hymns', from: hymnSummary(old.hymns) || '無', to: hymnSummary(entry.hymns) || '無' });
      }
      if (fields.length) changes.push({ type: 'changed', key, fields });
    }
    for (const [key, entry] of oldMap) changes.push({ type: 'removed', key, entry });

    return changes;
  }

  function renderDiff(draft) {
    const box = $('diff-result');
    if (!state.baseJson) {
      box.innerHTML = state.data.entries.length
        ? `<span class="ok">新月份：將新增 ${state.data.entries.length} 列。</span>`
        : '尚未新增任何列。';
      return;
    }

    const before = JSON.parse(state.baseJson);
    const changes = diffEntries(before.entries, draft.entries);
    const titleChanged = before.title !== draft.title;

    if (!changes.length && !titleChanged) {
      box.innerHTML = '與已發佈的資料相同。';
      return;
    }

    const lines = [];
    if (titleChanged) {
      lines.push(`<li>標題：${esc(before.title || '（無）')} → <b>${esc(draft.title)}</b></li>`);
    }
    for (const change of changes) {
      if (change.type === 'added') {
        lines.push(`<li class="ok">＋ ${esc(change.key)} ${esc(change.entry.occasion || '（未填節日）')}</li>`);
      } else if (change.type === 'removed') {
        lines.push(`<li class="bad">－ ${esc(change.key)} ${esc(change.entry.occasion || '')}</li>`);
      } else {
        const detail = change.fields
          .map(f => `${esc(f.field)}：${esc(f.from || '（空）')} → <b>${esc(f.to || '（空）')}</b>`)
          .join('；');
        lines.push(`<li>✎ ${esc(change.key)}：${detail}</li>`);
      }
    }
    box.innerHTML = `<ul>${lines.join('')}</ul>`;
  }

  function hasChanges(draft) {
    if (state.imageFile) return true;
    if (!state.baseJson) return true;
    return jsonOf(draft) !== jsonOf(JSON.parse(state.baseJson));
  }

  function updateCommitButton(draft) {
    if (!state.data) return;
    const button = $('btn-commit');
    const blocked = state.busy || state.validation.errors.length > 0 || !hasChanges(draft);
    button.disabled = blocked || (!state.token && !mock);
    if (!state.token && !mock) {
      button.title = '請先連接 GitHub token';
    } else if (state.validation.errors.length) {
      button.title = '請先修正檢查頁的錯誤';
    } else if (!hasChanges(draft)) {
      button.title = '沒有變更';
    } else {
      button.title = '';
    }
  }

  /* ---------------- publish ---------------- */

  async function publish() {
    if (state.busy) return;
    const draft = draftForSave();
    refresh();
    if (state.validation.errors.length) {
      setStatus($('commit-status'), '仍有錯誤，未能發佈。', 'error');
      return;
    }

    const message = $('commit-message').value.trim() || `更新 ${state.month} 安排`;
    const files = [{ path: `data/${state.month}.json`, content: jsonOf(draft) }];

    if (!state.months.includes(state.month)) {
      const manifest = await loadJson('data/index.json');
      manifest.months = [...new Set([...(manifest.months || []), state.month])].sort();
      manifest.updated = todayISO();
      files.push({ path: 'data/index.json', content: JSON.stringify(manifest, null, 2) + '\n' });
    }

    if (state.imageFile) {
      files.push({
        path: `rosters/${state.month}.jpg`,
        content: await fileToBase64(state.imageFile),
        encoding: 'base64',
      });
    }

    state.busy = true;
    $('btn-commit').disabled = true;
    $('mode-badge').textContent = '發佈中…';
    $('mode-badge').className = 'badge badge--busy';
    setStatus($('commit-status'), '正在寫入 GitHub…');

    try {
      if (mock) {
        await new Promise(resolve => setTimeout(resolve, 400));
        setStatus($('commit-status'), `模擬發佈完成（未寫入 GitHub）：${files.map(f => f.path).join('、')}`, 'ok');
      } else {
        const commit = await commitFiles(files, message);
        const link = `https://github.com/${REPO.owner}/${REPO.repo}/commit/${commit.sha}`;
        setStatus($('commit-status'), `已發佈 ${commit.sha.slice(0, 7)}。`, 'ok');
        const p = document.createElement('p');
        p.innerHTML = `<a href="${link}" target="_blank" rel="noopener">查看 commit</a>`;
        $('commit-status').appendChild(p);
      }

      state.baseJson = JSON.stringify(draft);
      state.data = draft;
      state.imageFile = null;
      if (state.months.indexOf(state.month) === -1) {
        state.months.push(state.month);
        state.months.sort();
        renderMonthOptions();
        $('month-select').value = state.month;
      }
      $('photo-input').value = '';
      if (state.imageUrl) {
        state.archivedUrl = state.imageUrl;
        state.imageUrl = null;
      }
      setStatus($('photo-status'), '照片已存檔。');
      renderEditor();
      refresh();
    } catch (err) {
      setStatus($('commit-status'), `發佈失敗：${err.message}`, 'error');
    } finally {
      state.busy = false;
      refreshConnectionUI();
      updateCommitButton(draftForSave());
    }
  }

  /* ---------------- connection ---------------- */

  function refreshConnectionUI() {
    const badge = $('mode-badge');
    const connectButton = $('btn-connect');
    const disconnectButton = $('btn-disconnect');

    if (mock) {
      badge.textContent = '模擬模式';
      badge.className = 'badge badge--mock';
      connectButton.disabled = true;
      disconnectButton.hidden = true;
      return;
    }
    if (state.token) {
      badge.textContent = '已連接';
      badge.className = 'badge badge--ok';
      connectButton.textContent = '重新連接';
      disconnectButton.hidden = false;
    } else {
      badge.textContent = '未連接';
      badge.className = 'badge';
      connectButton.textContent = '連接';
      disconnectButton.hidden = true;
    }
    updateCommitButton(draftForSave());
  }

  async function connect() {
    const token = $('token-input').value.trim();
    if (!token) {
      setStatus($('connect-status'), '請先貼上 token。', 'error');
      return;
    }
    state.token = token;
    $('token-input').value = '';
    setStatus($('connect-status'), '正在驗證…');
    try {
      const full = await verifyToken();
      sessionStorage.setItem(TOKEN_KEY, token);
      setStatus($('connect-status'), `已連接 ${full}。`, 'ok');
    } catch (err) {
      state.token = '';
      sessionStorage.removeItem(TOKEN_KEY);
      setStatus($('connect-status'), `連接失敗：${err.message}`, 'error');
    }
    refreshConnectionUI();
  }

  function disconnect() {
    state.token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    setStatus($('connect-status'), '已登出，token 已從此分頁移除。');
    refreshConnectionUI();
  }

  /* ---------------- photo ---------------- */

  function onPhotoPicked(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageFile = file;
    state.imageUrl = URL.createObjectURL(file);
    $('photo-img').src = state.imageUrl;
    $('photo-preview').hidden = false;
    $('btn-photo-clear').hidden = false;
    const kb = Math.round(file.size / 1024);
    setStatus(
      $('photo-status'),
      `${file.name}（${kb} KB）— 發佈時會存為 rosters/${state.month}.jpg${kb > 3000 ? '；檔案偏大，建議先壓縮' : ''}`
    );
    refresh();
  }

  function onPhotoClear() {
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = null;
    state.imageFile = null;
    $('photo-input').value = '';
    if (state.archivedUrl) {
      $('photo-img').src = state.archivedUrl;
      $('photo-preview').hidden = false;
      setStatus($('photo-status'), '已取消新照片，將保留已存檔的照片。');
    } else {
      $('photo-preview').hidden = true;
      setStatus($('photo-status'), '已移除照片。');
    }
    refresh();
  }

  /* ---------------- hymns ---------------- */

  function parseHymns() {
    const text = $('hymn-text').value;
    if (!text.trim()) {
      $('hymn-result').hidden = true;
      $('btn-apply-hymns').disabled = true;
      return;
    }

    const parsed = Hymns.parse(text);
    state.parsed = parsed;
    const expectedMonth = Number(state.month.slice(5));
    const lines = [];
    let blocked = false;

    if (parsed.month && parsed.month !== expectedMonth) {
      lines.push(`<div class="bad">歌詠表是「${parsed.month}月份」，但目前編輯的是 ${state.month}。</div>`);
      blocked = true;
    }
    const merged = Hymns.merge(state.data.entries, parsed.songs, state.month);
    lines.push(`<div class="ok">解析到 ${parsed.songs.length} 天。</div>`);
    if (parsed.warnings.length) {
      lines.push(`<ul>${parsed.warnings.map(w => `<li class="warn">${esc(w)}</li>`).join('')}</ul>`);
    }
    if (merged.problems.length) {
      lines.push(`<ul>${merged.problems.map(p => `<li class="bad">${esc(p.message)}</li>`).join('')}</ul>`);
    }
    if (merged.withoutHymns.length) {
      lines.push(
        `<div class="warn">表上還缺聖歌：${merged.withoutHymns.map(e => esc(e.date)).join('、')}</div>`
      );
    }

    $('hymn-result').innerHTML = lines.join('');
    $('hymn-result').hidden = false;
    $('btn-apply-hymns').disabled = blocked || !parsed.songs.length;
  }

  function applyHymns() {
    if (!state.parsed) return;
    const merged = Hymns.merge(state.data.entries, state.parsed.songs, state.month);
    state.data.entries = merged.entries;
    renderEditor();
    refresh();
    $('btn-apply-hymns').disabled = true;
    $('hymn-result').innerHTML = `<div class="ok">已套用 ${state.parsed.songs.length} 天聖歌。</div>`;
  }

  /* ---------------- hymn dialog ---------------- */

  let hymnIndex = -1;

  function openHymnDialog(index) {
    hymnIndex = index;
    const entry = state.data.entries[index];
    const dialog = $('hymn-dialog');
    $('hymn-dialog-date').textContent = `${entry.date} ${entry.occasion || ''}`;
    $('hymn-dialog-fields').innerHTML = HYMN_SLOTS.map(([key, label]) => {
      const hymn = (entry.hymns && entry.hymns[key]) || {};
      return `<span class="hymn-fields__label">${label}</span>
        <input type="number" min="1" max="999" inputmode="numeric" placeholder="編號"
               data-hymn="${key}" data-part="no" value="${hymn.no == null ? '' : hymn.no}" aria-label="${label}編號">
        <input type="text" placeholder="歌名" data-hymn="${key}" data-part="title"
               value="${esc(hymn.title || '')}" aria-label="${label}歌名">`;
    }).join('');
    dialog.returnValue = '';
    dialog.showModal();
  }

  function saveHymnDialog() {
    if (hymnIndex < 0) return;
    const entry = state.data.entries[hymnIndex];
    const hymns = {};
    HYMN_SLOTS.forEach(([key]) => {
      const no = $('hymn-dialog-fields').querySelector(`[data-hymn="${key}"][data-part="no"]`).value;
      const title = $('hymn-dialog-fields').querySelector(`[data-hymn="${key}"][data-part="title"]`).value.trim();
      if (!no && !title) return;
      hymns[key] = { no: no ? Number(no) : null, title: title || null };
    });
    entry.hymns = Object.keys(hymns).length ? hymns : null;
    hymnIndex = -1;
    renderEditor();
    refresh();
  }

  /* ---------------- structural actions ---------------- */

  function fillSundays() {
    const existing = new Set(state.data.entries.map(e => e.date));
    const missing = Schema.sundaysOf(state.month).filter(date => !existing.has(date));
    if (!missing.length) {
      setStatus($('commit-status'), '本月主日都已存在。');
      return;
    }
    for (const date of missing) {
      state.data.entries.push({
        date,
        time: '08:15',
        kind: 'sunday',
        occasion: '',
        liturgicalYear: null,
        priest: null,
        priestSource: 'todo',
        reader: null,
        prayer_reporter: null,
        hymns: null,
      });
    }
    state.data.entries.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
    renderEditor();
    refresh();
    setStatus($('commit-status'), `已補上 ${missing.length} 個主日。`);
  }

  function deriveAll() {
    if (!window.confirm('會依 data/rotation.json 重新計算所有「非人手指定」的主禮神父。繼續？')) return;
    state.data.entries.forEach(entry => {
      const source = entry.priestSource || (entry.priest ? 'roster' : 'todo');
      // Never touch values that came from a real roster (or old hand-entered data).
      if (source !== 'rotation' && source !== 'todo') return;
      const derived = derivedPriest(entry);
      entry.priest = derived || null;
      entry.priestSource = derived ? 'rotation' : 'todo';
    });
    renderEditor();
    refresh();
    setStatus($('commit-status'), '已依輪值重算主禮神父。');
  }

  function sortEntries() {
    state.data.entries.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
    renderEditor();
    refresh();
  }

  function addRow() {
    const last = state.data.entries[state.data.entries.length - 1];
    const date = last ? addDays(last.date, 7) : `${state.month}-01`;
    state.data.entries.push({
      date,
      time: '08:15',
      kind: 'sunday',
      occasion: '',
      liturgicalYear: null,
      priest: null,
      priestSource: 'todo',
      reader: null,
      prayer_reporter: null,
      hymns: null,
    });
    renderEditor();
    refresh();
    const rows = $('editor-body').querySelectorAll('tr');
    const lastRow = rows[rows.length - 1];
    if (lastRow) lastRow.querySelector('input')?.focus();
  }

  function deleteRow(index) {
    const entry = state.data.entries[index];
    if (!window.confirm(`刪除 ${entry.date} ${entry.occasion || ''}？`)) return;
    state.data.entries.splice(index, 1);
    renderEditor();
    refresh();
  }

  /* ---------------- events ---------------- */

  function wireEvents() {
    $('btn-connect').addEventListener('click', connect);
    $('btn-disconnect').addEventListener('click', disconnect);
    $('token-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') connect();
    });

    $('btn-open-month').addEventListener('click', () => {
      const picked = $('month-new').value || $('month-select').value;
      if (!picked) return;
      openMonth(picked, { create: !state.months.includes(picked) });
    });

    $('title-input').addEventListener('input', () => refresh());

    $('editor-body').addEventListener('input', event => {
      const input = event.target.closest('[data-f]');
      if (!input) return;
      const tr = input.closest('tr');
      const entry = state.data.entries[Number(tr.dataset.i)];
      readField(entry, input.dataset.f, input.value);
      if (input.dataset.f === 'priest' || input.dataset.f === 'date' || input.dataset.f === 'kind') {
        updatePriestCell(tr, entry);
      }
      refresh();
    });

    $('editor-body').addEventListener('change', event => {
      const input = event.target.closest('[data-f]');
      if (!input) return;
      const tr = input.closest('tr');
      const entry = state.data.entries[Number(tr.dataset.i)];
      readField(entry, input.dataset.f, input.value);
      updatePriestCell(tr, entry);
      refresh();
    });

    $('editor-body').addEventListener('click', event => {
      const button = event.target.closest('[data-act]');
      if (!button) return;
      const tr = button.closest('tr');
      const index = Number(tr.dataset.i);
      if (button.dataset.act === 'delete') deleteRow(index);
      if (button.dataset.act === 'hymns') openHymnDialog(index);
    });

    $('btn-add-row').addEventListener('click', addRow);
    $('btn-fill-sundays').addEventListener('click', fillSundays);
    $('btn-derive').addEventListener('click', deriveAll);
    $('btn-sort').addEventListener('click', sortEntries);

    $('photo-input').addEventListener('change', onPhotoPicked);
    $('btn-photo-clear').addEventListener('click', onPhotoClear);

    $('btn-parse-hymns').addEventListener('click', parseHymns);
    $('btn-apply-hymns').addEventListener('click', applyHymns);

    $('btn-commit').addEventListener('click', publish);

    $('hymn-dialog').addEventListener('close', () => {
      if ($('hymn-dialog').returnValue === 'save') saveHymnDialog();
      else hymnIndex = -1;
    });
  }

  /* ---------------- start ---------------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
