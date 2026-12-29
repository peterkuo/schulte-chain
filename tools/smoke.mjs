// Lightweight project-specific headless smoke test using Node 22+ WebSocket & Chrome CDP.
// Run via: node tools/smoke.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const EXPECTED_RELEASE = (readFileSync(join(root, 'version.js'), 'utf8').match(/const RELEASE = '(v\d+)';/) || [])[1] || 'v001';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

// CI installs its own Chromium. Keep local Chrome discovery and explicit overrides.
const ciChrome = process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true'
  ? (await import('playwright')).chromium.executablePath() : null;

function findBrowser() {
  if (process.env.WEBAPP_BROWSER) return process.env.WEBAPP_BROWSER;
  if (ciChrome) return ciChrome;
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
      ]
    : [
        '/usr/bin/google-chrome',
        '/usr/bin/chromium'
      ];
  return candidates.find(p => existsSync(p)) || null;
}

function startServer() {
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = (pathname.endsWith('/') ? pathname + 'index.html' : pathname).replace(/^\/+/, '');
    const full = resolve(root, rel);
    const check = relative(root, full);
    if (!check || check.startsWith('..') || check.includes('..' + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (!statSync(full).isFile()) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(readFileSync(full));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise(res => server.listen(0, '127.0.0.1', () => {
    res({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(r => server.close(r)) });
  }));
}

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.events = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', e => {
      const m = JSON.parse(String(e.data));
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(Error(m.error.message)) : res(m.result);
      } else if (m.method) {
        this.events.push(m);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error('JS error: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function waitForEndpoint(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) {
        const tabs = await r.json();
        const page = tabs.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw Error('CDP endpoint timed out');
}

async function run() {
  const browser = findBrowser();
  if (!browser) throw Error('No headless Chrome found');
  const srv = await startServer();
  const profile = mkdtempSync(join(tmpdir(), 'schulte-smoke-'));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(browser, [
    '--headless=new', ...(ciChrome ? ['--no-sandbox'] : []), '--disable-gpu', '--disable-dev-shm-usage',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore' });
  const failures = [];
  let cdp;
  try {
    const wsUrl = await waitForEndpoint(port);
    cdp = new CDP(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    const checkErrors = (stage) => {
      for (const ev of cdp.events) {
        if (ev.method === 'Runtime.exceptionThrown') {
          failures.push(`[${stage}] pageerror: ${ev.params?.exceptionDetails?.text || 'exception'}`);
        } else if (ev.method === 'Runtime.consoleAPICalled' && ev.params?.type === 'error') {
          failures.push(`[${stage}] console.error: ${(ev.params?.args || []).map(a => a.value ?? a.description).join(' ')}`);
        }
      }
      cdp.events.length = 0;
    };

    const navigate = async (url, width = 1280, height = 800) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
      await cdp.send('Page.navigate', { url });
      await new Promise(r => setTimeout(r, 450));
    };

    // 1. Desktop 1280x800: initial state, Classic 3x3 complete run, PB persistence across reload
    await navigate(srv.url, 1280, 800);
    const deskCheck = await cdp.eval(`(() => ({
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      tiles: document.querySelectorAll('#board .tile').length,
      version: document.getElementById('version').textContent,
      meta: document.querySelector('.meta-line').textContent.trim(),
      feedbackHref: document.getElementById('feedback').getAttribute('href'),
      otherAppsHref: document.getElementById('otherApps').getAttribute('href'),
      helpMinH: document.getElementById('help').getBoundingClientRect().height
    }))()`);
    if (deskCheck.overflow) failures.push('[desktop] horizontal overflow');
    if (deskCheck.tiles !== 25) failures.push(`[desktop] expected 25 tiles initially, got ${deskCheck.tiles}`);
    if (deskCheck.version !== EXPECTED_RELEASE || !deskCheck.meta.includes('Beta') || !deskCheck.meta.includes('by TaiOne')) {
      failures.push(`[desktop] unexpected meta-line: ${deskCheck.meta} (expected ${EXPECTED_RELEASE})`);
    }
    if (deskCheck.helpMinH < 44) failures.push(`[desktop] #help height < 44: ${deskCheck.helpMinH}`);
    if (!deskCheck.feedbackHref.includes('app=schulte-chain')) failures.push('[desktop] feedback href missing app=schulte-chain');
    if (deskCheck.otherAppsHref !== 'https://peterkuo.github.io/webApps/') failures.push('[desktop] otherApps href mismatch');

    // Switch to 3x3 and play 1..9 cleanly
    await cdp.eval(`document.getElementById('size3').click()`);
    await new Promise(r => setTimeout(r, 80));
    const runResult = await cdp.eval(`(async () => {
      for (let n = 1; n <= 9; n++) {
        const btn = document.querySelector('#board .tile[data-num="' + n + '"]');
        if (!btn) return { ok: false, reason: 'missing tile ' + n };
        btn.click();
        await new Promise(r => setTimeout(r, 20));
      }
      return {
        ok: true,
        sheetVisible: !document.getElementById('resultSheet').hidden,
        pbVisible: !document.getElementById('resultPbBadge').hidden,
        restartHidden: document.getElementById('restart').hidden,
        coolingLocked: document.getElementById('playAgain').disabled && document.getElementById('shareResult').disabled,
        count: document.getElementById('statsCount').textContent,
        hasSvgLineOrCircle: document.querySelectorAll('#trendChart circle').length === 1,
        bestText: document.getElementById('hudBest').textContent,
        statBest: document.getElementById('statBest').textContent,
        statAvg5: document.getElementById('statAvg5').textContent,
        statLast: document.getElementById('statLast').textContent
      };
    })()`);
    const msRe = /^\d{2,}\.\d{3}s$/;
    if (!runResult.ok || !runResult.sheetVisible || !runResult.pbVisible || runResult.count !== '1' || !runResult.hasSvgLineOrCircle) {
      failures.push('[classic-3x3] run failed: ' + JSON.stringify(runResult));
    }
    if (!runResult.restartHidden) failures.push('[classic-3x3] #restart should be hidden while resultSheet is open');
    if (!runResult.coolingLocked) failures.push('[classic-3x3] resultSheet buttons should be locked during 500ms cooldown');
    if (!msRe.test(runResult.bestText) || !msRe.test(runResult.statBest) || !msRe.test(runResult.statAvg5) || !msRe.test(runResult.statLast)) {
      failures.push('[classic-3x3] millisecond 3-decimal format mismatch: ' + JSON.stringify(runResult));
    }

    // Verify 500ms cooldown unlocks playAgain/shareResult
    await new Promise(r => setTimeout(r, 560));
    const afterCooldown = await cdp.eval(`({
      playDisabled: document.getElementById('playAgain').disabled,
      shareDisabled: document.getElementById('shareResult').disabled
    })`);
    if (afterCooldown.playDisabled || afterCooldown.shareDisabled) {
      failures.push('[classic-3x3] resultSheet cooldown did not unlock after 500ms');
    }

    // Verify Clear -> Undo hidden when switching size/mode, and >30 records PB marker accuracy
    const edgeCheck = await cdp.eval(`(() => {
      // Seed 35 records where index 0 is fastest PB (1000ms) and last 30 are slower (2000ms+)
      const recs = [{ value: 1000, errors: 0, ts: 1 }];
      for (let i = 1; i < 35; i++) recs.push({ value: 2500 + (i % 5) * 100, errors: i % 2, ts: i + 1 });
      const raw = JSON.parse(localStorage.getItem('schulte-chain.data'));
      raw.records['classic-3'] = recs;
      localStorage.setItem('schulte-chain.data', JSON.stringify(raw));
      return true;
    })()`);
    if (edgeCheck) {
      await navigate(srv.url, 1280, 800);
      const chartCheck = await cdp.eval(`(() => {
        const circles = [...document.querySelectorAll('#trendChart circle')];
        const pbCircles = circles.filter(c => c.getAttribute('data-pb') === '1');
        // Test clear -> undo -> switch size hides undo
        document.getElementById('clearHistory').click();
        document.getElementById('clearHistory').click();
        const undoShown = !document.getElementById('undoClear').hidden;
        document.getElementById('size4').click();
        const undoHiddenAfterSwitch = document.getElementById('undoClear').hidden;
        // Restore classic-3 with 1 record for subsequent persistence check
        document.getElementById('size3').click();
        return { count: circles.length, pbCount: pbCircles.length, undoShown, undoHiddenAfterSwitch };
      })()`);
      if (chartCheck.count !== 30 || chartCheck.pbCount !== 0) {
        failures.push('[chart-30+] false PB marker when true PB is outside last 30: ' + JSON.stringify(chartCheck));
      }
      if (!chartCheck.undoShown || !chartCheck.undoHiddenAfterSwitch) {
        failures.push('[undo-switch] undo button did not clear on size switch: ' + JSON.stringify(chartCheck));
      }
      // Re-seed 1 record for persistence check below
      await cdp.eval(`(() => {
        const raw = JSON.parse(localStorage.getItem('schulte-chain.data'));
        raw.size = 3;
        raw.records['classic-3'] = [{ value: 3456, errors: 0, ts: Date.now() }];
        localStorage.setItem('schulte-chain.data', JSON.stringify(raw));
      })()`);
    }

    // Verify deterministic seed deep link (#mode=classic&size=3&seed=A7K2)
    await navigate(srv.url + '#mode=classic&size=3&seed=A7K2', 1280, 800);
    const seedBoard1 = await cdp.eval(`[...document.querySelectorAll('#board .tile')].map(b => b.dataset.num).join(',')`);
    await navigate(srv.url + '#mode=classic&size=3&seed=A7K2', 1280, 800);
    const seedBoard2 = await cdp.eval(`[...document.querySelectorAll('#board .tile')].map(b => b.dataset.num).join(',')`);
    if (!seedBoard1 || seedBoard1 !== seedBoard2) {
      failures.push(`[seed] deterministic board mismatch: ${seedBoard1} vs ${seedBoard2}`);
    }

    // Reload and confirm localStorage persistence
    await navigate(srv.url, 1280, 800);
    const persisted = await cdp.eval(`({
      size3Pressed: document.getElementById('size3').getAttribute('aria-pressed'),
      count: document.getElementById('statsCount').textContent,
      bestText: document.getElementById('hudBest').textContent
    })`);
    if (persisted.size3Pressed !== 'true' || persisted.count !== '1' || persisted.bestText === '—') {
      failures.push('[persistence] reload did not restore 3x3 PB: ' + JSON.stringify(persisted));
    }

    // 2. Endless Chain 4x4: verify 1->17, 2->18 immediate in-place refill
    await cdp.eval(`document.getElementById('modeChain').click()`);
    await new Promise(r => setTimeout(r, 80));
    const chainCheck = await cdp.eval(`(async () => {
      const b1 = document.querySelector('#board .tile[data-num="1"]');
      const idx1 = b1.dataset.index;
      b1.click();
      const replaced1 = document.querySelector('#board .tile[data-index="' + idx1 + '"]').dataset.num;
      const b2 = document.querySelector('#board .tile[data-num="2"]');
      const idx2 = b2.dataset.index;
      b2.click();
      const replaced2 = document.querySelector('#board .tile[data-index="' + idx2 + '"]').dataset.num;
      return {
        tiles: document.querySelectorAll('#board .tile').length,
        replaced1,
        replaced2,
        next: document.getElementById('hudNext').textContent,
        specVisible: !document.getElementById('chainSpec').hidden
      };
    })()`);
    if (chainCheck.tiles !== 16 || chainCheck.replaced1 !== '17' || chainCheck.replaced2 !== '18' || chainCheck.next !== '3' || !chainCheck.specVisible) {
      failures.push('[chain] refill failed: ' + JSON.stringify(chainCheck));
    }
    checkErrors('desktop');

    // 3. Mobile 390x844: RWD overflow + Help dialog + zh-TW / de / ar RTL
    await navigate(srv.url + '?lang=zh-TW', 390, 844);
    const mobCheck = await cdp.eval(`(() => {
      const board = document.getElementById('board').getBoundingClientRect();
      const tile = document.querySelector('#board .tile').getBoundingClientRect();
      const segBtns = [...document.querySelectorAll('.segmented button')].filter(b => b.offsetParent !== null);
      const minSegH = Math.min(...segBtns.map(b => Math.round(b.getBoundingClientRect().height)));
      const minSegW = Math.min(...segBtns.map(b => Math.round(b.getBoundingClientRect().width)));
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        boardBottom: Math.round(board.bottom),
        tileW: Math.round(tile.width),
        tileH: Math.round(tile.height),
        minSegH,
        minSegW,
        lang: document.documentElement.lang,
        title: document.title
      };
    })()`);
    if (mobCheck.overflow) failures.push('[mobile] horizontal overflow');
    if (mobCheck.boardBottom > 844) failures.push(`[mobile] board extends past fold: ${mobCheck.boardBottom}`);
    if (mobCheck.tileW < 44 || mobCheck.tileH < 44) failures.push(`[mobile] tile < 44px: ${mobCheck.tileW}x${mobCheck.tileH}`);
    if (mobCheck.minSegH < 44 || mobCheck.minSegW < 44) failures.push(`[mobile] segmented button < 44px: ${mobCheck.minSegW}x${mobCheck.minSegH}`);
    if (mobCheck.lang !== 'zh-TW') failures.push(`[mobile] expected zh-TW, got ${mobCheck.lang}`);

    for (const loc of ['de', 'ar']) {
      await cdp.eval(`(() => {
        const sel = document.getElementById('language');
        sel.value = '${loc}';
        sel.dispatchEvent(new Event('change'));
      })()`);
      await new Promise(r => setTimeout(r, 80));
      const lc = await cdp.eval(`({
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        dir: document.documentElement.dir
      })`);
      if (lc.overflow) failures.push(`[mobile:${loc}] horizontal overflow`);
      if (loc === 'ar' && lc.dir !== 'rtl') failures.push('[mobile:ar] dir !== rtl');
    }

    // Help dialog open & preferences toggle & close
    await cdp.eval(`document.getElementById('help').click()`);
    const helpOpen = await cdp.eval(`document.querySelector('dialog').open`);
    if (!helpOpen) failures.push('[mobile] help dialog failed to open');
    await cdp.eval(`document.getElementById('close').click()`);
    checkErrors('mobile');

    // 4. Corrupt localStorage self-heal
    await cdp.eval(`localStorage.setItem('schulte-chain.data', '{corrupt json!!!'); localStorage.setItem('schulte-chain.language', 'invalid');`);
    await navigate(srv.url, 390, 844);
    const healed = await cdp.eval(`document.querySelectorAll('#board .tile').length > 0 && document.getElementById('errorBanner').hidden`);
    if (!healed) failures.push('[self-heal] corrupt storage broke app');
    checkErrors('self-heal');

    // 5. Offline HTML via file://
    const offlineUrl = pathToFileURL(join(root, 'offline.html')).href;
    await navigate(offlineUrl, 390, 844);
    const offOk = await cdp.eval(`document.querySelectorAll('#board .tile').length === 25 && document.getElementById('errorBanner').hidden`);
    if (!offOk) failures.push('[offline] file:// offline.html failed to render');
    checkErrors('offline');

    if (failures.length) {
      console.error('FAIL schulte-chain smoke:');
      for (const f of failures) console.error('  -', f);
      process.exitCode = 1;
    } else {
      console.log(`PASS schulte-chain smoke: desktop 1280x800, Classic 3x3 + PB persist, Chain 1->17/2->18, mobile 390x844 (tile ${mobCheck.tileW}x${mobCheck.tileH}, bottom ${mobCheck.boardBottom}px), zh-TW/de/ar RTL, self-heal, file:// offline, 0 errors`);
    }
  } finally {
    if (cdp) cdp.close();
    try { proc.kill('SIGTERM'); } catch {}
    await srv.close();
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

run().catch(err => { console.error(err.message); process.exit(1); });
