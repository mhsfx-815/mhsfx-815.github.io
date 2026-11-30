#!/usr/bin/env node
/**
 * End-to-end smoke test for admin.html.
 *
 * Starts the local preview server, drives the real page in Chrome via the
 * DevTools Protocol in `?mock=1` mode (no GitHub calls), and checks the whole
 * edit → validate → diff → publish → hymn flow.
 *
 *   node tools/e2e-admin.js
 *
 * Skips itself (exit 0) when Chrome/Edge cannot be found.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_PORT || 8099);
const CDP_PORT = Number(process.env.E2E_CDP_PORT || 9222);

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const chromePath = CANDIDATES.find(p => fs.existsSync(p));
if (!chromePath) {
  console.log('SKIP 找不到 Chrome／Edge，略過端對端測試。');
  process.exit(0);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];

function check(name, actual, expected) {
  const ok = typeof expected === 'function' ? expected(actual) : actual === expected;
  results.push({ name, ok, actual });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` (got ${JSON.stringify(actual)})`}`);
}

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/data/index.json`);
      if (res.ok) return;
    } catch (e) {}
    await sleep(150);
  }
  throw new Error('preview server did not start');
}

async function waitForTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`);
      const list = await res.json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(200);
  }
  throw new Error('devtools endpoint not ready');
}

function client(ws) {
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    }
  });
  return (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
}

(async () => {
  const profile = path.join(ROOT, '.e2e-profile');
  const server = spawn(process.execPath, [path.join(ROOT, 'tools', 'serve.js'), String(PORT)], {
    stdio: 'ignore',
  });
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profile}`,
      `http://127.0.0.1:${PORT}/admin.html?mock=1&month=2026-12`,
    ],
    { stdio: 'ignore' }
  );

  let ws;
  try {
    await waitForServer();
    ws = new WebSocket(await waitForTarget());
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', reject);
    });
    const send = client(ws);
    await send('Runtime.enable');

    const evaluate = async expression => {
      const res = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.text);
      return res.result.value;
    };

    for (let i = 0; i < 40; i++) {
      if (await evaluate(`!!document.querySelector('#editor-body tr')`)) break;
      await sleep(250);
    }

    check('載入 2026-12', await evaluate(`document.getElementById('month-select').value`), '2026-12');
    check('6 列', await evaluate(`document.querySelectorAll('#editor-body tr').length`), 6);
    check('未修改時不可發佈', await evaluate(`document.getElementById('btn-commit').disabled`), true);
    check('預設無錯誤', await evaluate(`document.querySelectorAll('#check-result .bad').length`), 0);

    await evaluate(`(() => {
      const input = document.querySelector('#editor-body tr[data-i="0"] [data-f="reader"]');
      input.value = '測試讀經員';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);
    check('顯示 1 項變更', await evaluate(`document.querySelectorAll('#diff-result li').length`), 1);
    check('修改後可發佈', await evaluate(`document.getElementById('btn-commit').disabled`), false);

    await evaluate(`document.getElementById('btn-commit').click()`);
    await sleep(900);
    check(
      '模擬發佈',
      await evaluate(`document.getElementById('commit-status').textContent`),
      s => /模擬發佈完成/.test(s)
    );

    await evaluate(`(() => {
      document.getElementById('hymn-text').value = [
        '12月份彌撒曲','12月6日','將臨期第二主日',
        '進：114首','爾眾萬邦','奉：88首','至尊無對的天主',
        '領：97首','上主是牧者','禮：177首','人類救主請速降臨',
        '12月13日','將臨期第三主日',
        '進：123首','萬民，請讚美上主','奉：83首','上主，萬有天主（二）',
        '領：94首','弟兄們，齊奉聖言','禮：176首','來啊！至聖默西亞'
      ].join('\\n');
    })()`);
    await evaluate(`document.getElementById('btn-parse-hymns').click()`);
    await sleep(150);
    check('解析 2 天', await evaluate(`document.getElementById('hymn-result').textContent.includes('2 天')`), true);
    await evaluate(`document.getElementById('btn-apply-hymns').click()`);
    await sleep(150);
    check(
      '套用至第一列',
      await evaluate(`document.querySelector('#editor-body tr[data-i="0"] .hymn-cell').textContent.trim()`),
      '114 / 88 / 97 / 177'
    );
    check(
      '未涵蓋的列保持待補',
      await evaluate(`document.querySelector('#editor-body tr[data-i="1"] .hymn-cell').textContent.trim()`),
      '待補'
    );

    await evaluate(`(() => {
      document.getElementById('month-new').value = '2027-01';
      document.getElementById('btn-open-month').click();
    })()`);
    await sleep(700);
    check('新月份標題', await evaluate(`document.getElementById('title-input').value`), '1月份8:15彌撒安排');
    check('新月份自動產生主日', await evaluate(`document.querySelectorAll('#editor-body tr').length`), n => n >= 4 && n <= 5);
    check(
      '新月份提示',
      await evaluate(`document.getElementById('diff-result').textContent`),
      s => s.includes('新月份')
    );
    check('節日空白時不可發佈', await evaluate(`document.getElementById('btn-commit').disabled`), true);
  } finally {
    if (ws) ws.close();
    chrome.kill();
    server.kill();
    await sleep(400);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch (e) {}
  }

  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch(err => {
  console.error('E2E ERROR', err.message);
  process.exit(2);
});
