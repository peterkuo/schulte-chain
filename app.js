'use strict';

const el = id => document.getElementById(id);
const DATA_KEY = 'schulte-chain.data';
const LANG_KEY = 'schulte-chain.language';
const SCHEMA_VERSION = 1;
const MAX_HISTORY = 50;
const CHAIN_DURATION_MS = 60000;
const CHAIN_SIZE = 4;
const REFILL_DEBOUNCE_MS = 90;
const RESULT_COOLDOWN_MS = 500;
const SEED_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CANONICAL_URL = 'https://peterkuo.github.io/schulte-chain/';

// Language setup (follows webapp-kit priority order: ?lang -> saved -> primary browser -> en)
const languageSelect = el('language');
const helpDialog = document.querySelector('dialog');
let langChoice = matchLanguage(new URLSearchParams(location.search).get('lang'));
try {
  langChoice ||= matchLanguage(localStorage.getItem(LANG_KEY));
} catch {}

if (el('version')) el('version').textContent = typeof RELEASE === 'string' ? RELEASE : 'v001';
languageSelect.add(new Option('', 'auto'));
for (const [code, text] of Object.entries(messages)) {
  languageSelect.add(new Option(text.name, code));
}

function activeLang() {
  return langChoice || detectLanguage(navigator.languages, navigator.language);
}

function dict() {
  return messages[activeLang()] || messages.en;
}

function fmt(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, k) =>
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : '{' + k + '}'
  );
}

// Persistent state with schemaVersion and corruption recovery
function defaultData() {
  return {
    schemaVersion: SCHEMA_VERSION,
    mode: 'classic',
    size: 5,
    prefs: {
      dimDone: true,
      sound: false,
      vibrate: true
    },
    records: {
      'classic-3': [],
      'classic-4': [],
      'classic-5': [],
      'chain-4': []
    }
  };
}

function sanitizeRecords(raw) {
  const clean = { 'classic-3': [], 'classic-4': [], 'classic-5': [], 'chain-4': [] };
  if (!raw || typeof raw !== 'object') return clean;
  for (const key of Object.keys(clean)) {
    const arr = raw[key];
    if (!Array.isArray(arr)) continue;
    clean[key] = arr
      .filter(r => r && typeof r === 'object' && Number.isFinite(r.value) && r.value > 0 && r.value < 3600000)
      .map(r => ({
        value: Math.round(r.value),
        errors: Number.isInteger(r.errors) && r.errors >= 0 && r.errors < 10000 ? r.errors : 0,
        ts: Number.isFinite(r.ts) && r.ts > 0 ? Math.round(r.ts) : 0
      }))
      .slice(-MAX_HISTORY);
  }
  return clean;
}

function loadData() {
  const base = defaultData();
  try {
    const text = localStorage.getItem(DATA_KEY);
    if (!text) return base;
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return base;
    if (parsed.mode === 'classic' || parsed.mode === 'chain') base.mode = parsed.mode;
    if (parsed.size === 3 || parsed.size === 4 || parsed.size === 5) base.size = parsed.size;
    if (parsed.prefs && typeof parsed.prefs === 'object') {
      base.prefs.dimDone = parsed.prefs.dimDone !== false;
      base.prefs.sound = parsed.prefs.sound === true;
      base.prefs.vibrate = parsed.prefs.vibrate !== false;
    }
    base.records = sanitizeRecords(parsed.records);
    return base;
  } catch {
    return base;
  }
}

function saveData() {
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
  } catch {}
}

let data = loadData();
let mode = data.mode;
let size = data.size;
let pendingSeed = null;

function normalizeSeed(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return cleaned.length >= 2 ? cleaned : null;
}

function generateSeed() {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += SEED_ALPHABET[Math.floor(Math.random() * SEED_ALPHABET.length)];
  }
  return out;
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Apply one-time deep link fragment (#mode=chain&size=4&seed=A7K2) without overwriting saved preferences
function applyHashParams() {
  const raw = location.hash ? location.hash.slice(1) : '';
  if (!raw) return;
  const params = new URLSearchParams(raw);
  const hashMode = params.get('mode');
  const hashSize = Number(params.get('size'));
  const hashSeed = normalizeSeed(params.get('seed'));
  if (hashMode === 'classic' || hashMode === 'chain') mode = hashMode;
  if (hashSize === 3 || hashSize === 4 || hashSize === 5) size = hashSize;
  if (hashSeed) pendingSeed = hashSeed;
}
applyHashParams();

// Runtime state
let phase = 'idle'; // 'idle' | 'running' | 'finished'
let boardValues = [];
let tileButtons = [];
let target = 1;
let errors = 0;
let startTime = 0;
let elapsedMs = 0;
let rafId = 0;
let lastRefillIdx = -1;
let lastRefillAt = 0;
let tileTimers = new Map();
let toastTimer = 0;
let clearArmedTimer = 0;
let clearArmed = false;
let lastCleared = null;
let undoTimer = 0;
let lastResult = null;
let currentSeed = '';
let resultCooldownUntil = 0;
let resultCooldownTimer = 0;
let audioCtx = null;

function isRunActive() {
  return phase === 'running';
}

function currentKey() {
  return mode === 'chain' ? 'chain-4' : 'classic-' + size;
}

function currentGridSize() {
  return mode === 'chain' ? CHAIN_SIZE : size;
}

function formatMs(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(clamped / 1000);
  const rem = clamped % 1000;
  return String(totalSec).padStart(2, '0') + '.' + String(rem).padStart(3, '0');
}

function formatSecondsMs(ms) {
  return formatMs(ms) + 's';
}

function shuffleNumbers(n, seedStr) {
  const arr = Array.from({ length: n }, (_, i) => i + 1);
  const rng = seedStr ? mulberry32(hashSeed(seedStr)) : Math.random;
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// Gentle on-demand audio feedback (strictly gesture-triggered, zero keep-alive per R020)
function playTone(kind) {
  if (!data.prefs.sound) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (kind === 'hit') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.045);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.065);
    } else if (kind === 'error') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.09);
      gain.gain.setValueAtTime(0.065, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
      osc.start(now);
      osc.stop(now + 0.11);
    } else if (kind === 'finish') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.07);
      osc.frequency.setValueAtTime(783.99, now + 0.14);
      gain.gain.setValueAtTime(0.065, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.start(now);
      osc.stop(now + 0.36);
    }
  } catch {}
}

function suspendAudio() {
  if (audioCtx && audioCtx.state === 'running') {
    audioCtx.suspend().catch(() => {});
  }
}

function pulseVibrate(pattern) {
  if (!data.prefs.vibrate) return;
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch {}
}

// Toast (Top Layer via popover, non-shifting, ~1.8s)
function showToast(text, duration = 1800) {
  const node = el('toast');
  if (!node) return;
  clearTimeout(toastTimer);
  node.textContent = text;
  node.hidden = false;
  try {
    if (typeof node.showPopover === 'function') {
      if (node.matches(':popover-open')) node.hidePopover();
      node.showPopover();
    }
  } catch {}
  toastTimer = setTimeout(() => {
    try {
      if (typeof node.hidePopover === 'function' && node.matches(':popover-open')) {
        node.hidePopover();
      }
    } catch {}
    node.hidden = true;
  }, duration);
}

// Safe **bold** inline parser (no innerHTML)
function renderRichParagraph(node, text) {
  if (!node) return;
  node.textContent = '';
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      node.append(strong);
    } else if (part) {
      node.append(part);
    }
  }
}

// Timers cleanup
function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function clearTileEffects() {
  for (const timer of tileTimers.values()) clearTimeout(timer);
  tileTimers.clear();
}

function flashTile(idx, className, ms = 160) {
  const btn = tileButtons[idx];
  if (!btn) return;
  const key = idx + ':' + className;
  if (tileTimers.has(key)) clearTimeout(tileTimers.get(key));
  btn.classList.remove('is-error', 'is-hit', 'is-refill');
  btn.classList.add(className);
  const timer = setTimeout(() => {
    btn.classList.remove(className);
    tileTimers.delete(key);
  }, ms);
  tileTimers.set(key, timer);
}

// HUD and controls rendering
function getBestValue(records) {
  if (!records.length) return null;
  return mode === 'chain'
    ? Math.max(...records.map(r => r.value))
    : Math.min(...records.map(r => r.value));
}

function updateModeControls() {
  const isChain = mode === 'chain';
  el('modeClassic').setAttribute('aria-selected', String(!isChain));
  el('modeChain').setAttribute('aria-selected', String(isChain));
  el('sizeGroup').hidden = isChain;
  el('chainSpec').hidden = !isChain;
  el('size3').setAttribute('aria-pressed', String(size === 3));
  el('size4').setAttribute('aria-pressed', String(size === 4));
  el('size5').setAttribute('aria-pressed', String(size === 5));
}

function updateHud() {
  const t = dict();
  const records = data.records[currentKey()] || [];
  const best = getBestValue(records);
  el('hudNext').textContent = phase === 'finished' && mode === 'classic' ? '—' : String(target);
  el('hudTimeLabel').textContent = mode === 'chain' ? t.left : t.time;
  if (phase === 'idle') {
    el('hudTime').textContent = mode === 'chain' ? formatMs(CHAIN_DURATION_MS) : '00.000';
  } else if (phase === 'finished') {
    el('hudTime').textContent = mode === 'chain' ? '00.000' : formatMs(elapsedMs);
  } else {
    el('hudTime').textContent = mode === 'chain'
      ? formatMs(Math.max(0, CHAIN_DURATION_MS - elapsedMs))
      : formatMs(elapsedMs);
  }
  el('hudBest').textContent = best === null ? '—' : (mode === 'chain' ? String(best) : formatSecondsMs(best));
  el('hudErrors').textContent = String(errors);

  if (phase === 'idle') {
    el('boardHint').textContent = mode === 'chain' ? t.tapStartChain : t.tapStartClassic;
  } else if (phase === 'running') {
    el('boardHint').textContent = fmt(t.findNumber, { n: target });
  } else {
    el('boardHint').textContent = mode === 'chain' ? t.chainDone : t.classicDone;
  }
}

function buildBoard() {
  const board = el('board');
  const n = currentGridSize();
  const total = n * n;
  board.className = 'board board-' + n;
  boardValues = shuffleNumbers(total, currentSeed);
  tileButtons = [];
  board.textContent = '';

  for (let i = 0; i < total; i++) {
    const val = boardValues[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tile';
    btn.dataset.index = String(i);
    btn.dataset.num = String(val);
    btn.textContent = String(val);
    btn.setAttribute('aria-label', String(val));

    let pointerHandledAt = 0;
    btn.addEventListener('pointerdown', e => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pointerHandledAt = performance.now();
      e.preventDefault();
      handleTilePress(i);
    });
    btn.addEventListener('click', e => {
      // Allow keyboard activation (detail === 0) without double-firing pointer presses.
      if (e.detail === 0 || performance.now() - pointerHandledAt > 400) {
        handleTilePress(i);
      }
    });

    board.append(btn);
    tileButtons.push(btn);
  }
}

function clearResultCooldown() {
  clearTimeout(resultCooldownTimer);
  resultCooldownTimer = 0;
  resultCooldownUntil = 0;
  const playBtn = el('playAgain');
  const shareBtn = el('shareResult');
  if (playBtn) playBtn.disabled = false;
  if (shareBtn) shareBtn.disabled = false;
}

function resetRun() {
  stopLoop();
  clearTileEffects();
  clearResultCooldown();
  phase = 'idle';
  target = 1;
  errors = 0;
  startTime = 0;
  elapsedMs = 0;
  lastRefillIdx = -1;
  lastRefillAt = 0;
  lastResult = null;
  currentSeed = pendingSeed || generateSeed();
  pendingSeed = null;
  el('resultSheet').hidden = true;
  el('restart').hidden = false;
  updateModeControls();
  buildBoard();
  updateHud();
  renderStats();
}

function tick(now) {
  if (phase !== 'running') return;
  elapsedMs = Math.max(0, now - startTime);
  if (mode === 'chain' && elapsedMs >= CHAIN_DURATION_MS) {
    elapsedMs = CHAIN_DURATION_MS;
    finishRun();
    return;
  }
  el('hudTime').textContent = mode === 'chain'
    ? formatMs(Math.max(0, CHAIN_DURATION_MS - elapsedMs))
    : formatMs(elapsedMs);
  rafId = requestAnimationFrame(tick);
}

function handleTilePress(idx) {
  if (phase === 'finished') return;
  const now = performance.now();
  const val = boardValues[idx];

  // Ignore accidental touch bounce on a freshly refilled tile in Endless Chain
  if (mode === 'chain' && idx === lastRefillIdx && now - lastRefillAt < REFILL_DEBOUNCE_MS) {
    return;
  }

  if (val === target) {
    if (phase === 'idle') {
      phase = 'running';
      startTime = now;
      elapsedMs = 0;
      rafId = requestAnimationFrame(tick);
    }

    if (mode === 'classic') {
      const total = size * size;
      const btn = tileButtons[idx];
      if (data.prefs.dimDone) {
        btn.classList.add('is-done');
      } else {
        flashTile(idx, 'is-hit', 140);
      }
      if (target >= total) {
        elapsedMs = Math.max(1, Math.round(now - startTime));
        playTone('finish');
        pulseVibrate([15, 35, 25]);
        finishRun();
        return;
      }
      target += 1;
      playTone('hit');
      pulseVibrate(10);
      updateHud();
    } else {
      // Endless Chain: immediate in-place refill (1 -> 17, 2 -> 18, ...)
      const nextVal = target + CHAIN_SIZE * CHAIN_SIZE;
      boardValues[idx] = nextVal;
      const btn = tileButtons[idx];
      btn.textContent = String(nextVal);
      btn.dataset.num = String(nextVal);
      btn.setAttribute('aria-label', String(nextVal));
      flashTile(idx, 'is-refill', 150);
      lastRefillIdx = idx;
      lastRefillAt = now;
      target += 1;
      playTone('hit');
      pulseVibrate(10);
      updateHud();
    }
  } else if (phase === 'running' || (phase === 'idle' && target === 1)) {
    // Only count wrong taps once a round is active; before tapping 1, still give subtle feedback.
    if (phase === 'running') {
      errors += 1;
      updateHud();
    }
    flashTile(idx, 'is-error', 180);
    playTone('error');
    pulseVibrate([20, 25, 20]);
  }
}

function finishRun() {
  stopLoop();
  phase = 'finished';
  const key = currentKey();
  const list = data.records[key] || (data.records[key] = []);
  const prevBest = getBestValue(list);
  const value = mode === 'chain' ? Math.max(0, target - 1) : Math.max(1, Math.round(elapsedMs));
  const isNewPb = value > 0 && (prevBest === null || (mode === 'chain' ? value > prevBest : value < prevBest));

  if (mode === 'classic' || value > 0) {
    list.push({ value, errors, ts: Date.now() });
    if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY);
    saveData();
  }

  lastResult = { mode, size, value, prevBest, errors, isNewPb, seed: currentSeed };
  updateHud();
  renderResultSheet(true);
  renderStats();
  if (mode === 'chain') {
    playTone('finish');
    pulseVibrate([15, 35, 25]);
  }
}

function renderResultSheet(startCooldown = false) {
  const sheet = el('resultSheet');
  if (!lastResult) {
    sheet.hidden = true;
    el('restart').hidden = false;
    return;
  }
  const t = dict();
  const isChain = lastResult.mode === 'chain';
  el('resultTitle').textContent = isChain ? t.timeUp : t.complete;
  el('resultPbBadge').hidden = !lastResult.isNewPb;
  el('resultPbBadge').textContent = t.newPb;
  el('resultPrimary').textContent = isChain
    ? String(lastResult.value)
    : formatSecondsMs(lastResult.value);

  const deltaNode = el('resultDelta');
  deltaNode.classList.remove('is-better');
  if (lastResult.prevBest === null) {
    deltaNode.textContent = lastResult.value > 0 ? t.firstRecord : '';
  } else if (isChain) {
    const diff = lastResult.value - lastResult.prevBest;
    if (diff > 0) {
      deltaNode.textContent = '+' + diff + ' ' + t.vsBest;
      deltaNode.classList.add('is-better');
    } else if (diff < 0) {
      deltaNode.textContent = diff + ' ' + t.vsBest;
    } else {
      deltaNode.textContent = t.tiedBest;
    }
  } else {
    const diff = lastResult.value - lastResult.prevBest;
    if (diff < 0) {
      deltaNode.textContent = '-' + formatSecondsMs(Math.abs(diff));
      deltaNode.classList.add('is-better');
    } else if (diff > 0) {
      deltaNode.textContent = '+' + formatSecondsMs(diff);
    } else {
      deltaNode.textContent = t.tiedBest;
    }
  }

  if (isChain) {
    const pace = lastResult.value > 0 ? Math.round(CHAIN_DURATION_MS / lastResult.value) + 'ms' : '—';
    el('resultSecondary').textContent = fmt(t.chainMeta, { pace, err: lastResult.errors });
  } else {
    el('resultSecondary').textContent = fmt(t.errorCount, { n: lastResult.errors });
  }

  sheet.hidden = false;
  el('restart').hidden = true;

  if (startCooldown) {
    clearTimeout(resultCooldownTimer);
    resultCooldownUntil = performance.now() + RESULT_COOLDOWN_MS;
    el('playAgain').disabled = true;
    el('shareResult').disabled = true;
    resultCooldownTimer = setTimeout(() => {
      resultCooldownUntil = 0;
      resultCooldownTimer = 0;
      if (phase === 'finished') {
        el('playAgain').disabled = false;
        el('shareResult').disabled = false;
        el('playAgain').focus({ preventScroll: true });
      }
    }, RESULT_COOLDOWN_MS);
  } else if (performance.now() >= resultCooldownUntil) {
    el('playAgain').disabled = false;
    el('shareResult').disabled = false;
  }
}

// Pure inline SVG PB history curve
function renderStats() {
  const t = dict();
  const key = currentKey();
  const records = data.records[key] || [];
  const isChain = mode === 'chain';
  el('statsScope').textContent = isChain ? '4×4 · 60s' : size + '×' + size;
  el('statsCount').textContent = String(records.length);

  const best = getBestValue(records);
  const last = records.length ? records[records.length - 1].value : null;
  const recent5 = records.slice(-5);
  const avg5 = recent5.length
    ? recent5.reduce((sum, r) => sum + r.value, 0) / recent5.length
    : null;

  const formatMetric = v => {
    if (v === null) return '—';
    return isChain ? String(Math.round(v * 10) / 10) : formatSecondsMs(v);
  };

  el('statBest').textContent = best === null ? '—' : (isChain ? String(best) : formatSecondsMs(best));
  el('statAvg5').textContent = formatMetric(avg5);
  el('statLast').textContent = last === null ? '—' : (isChain ? String(last) : formatSecondsMs(last));

  const clearBtn = el('clearHistory');
  clearBtn.disabled = records.length === 0;
  clearBtn.textContent = clearArmed ? t.confirmClear : t.clearHistory;
  clearBtn.classList.toggle('is-armed', clearArmed);

  const svg = el('trendChart');
  const empty = el('chartEmpty');
  const axis = el('chartAxis');
  svg.textContent = '';

  if (!records.length) {
    empty.hidden = false;
    axis.hidden = true;
    return;
  }

  empty.hidden = true;
  axis.hidden = false;

  const sliceStart = Math.max(0, records.length - 30);
  const prior = records.slice(0, sliceStart);
  const slice = records.slice(sliceStart);
  const values = slice.map(r => r.value);
  const minV = Math.min(...values, best);
  const maxV = Math.max(...values, best);
  const span = Math.max(1, maxV - minV);
  const W = 360;
  const H = 128;
  const padX = 14;
  const padY = 16;
  const usableW = W - padX * 2;
  const usableH = H - padY * 2;

  const ns = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  // Subtle horizontal guide lines
  for (const frac of [0, 0.5, 1]) {
    const y = padY + usableH * frac;
    svg.append(make('line', {
      x1: padX, y1: y.toFixed(1), x2: W - padX, y2: y.toFixed(1),
      stroke: '#e6e5dc', 'stroke-width': 1
    }));
  }

  // Higher on chart = better? Show actual metric honestly:
  // Endless Chain: max at top (higher ↑). Classic: min (faster) at bottom (faster ↓) to match raw seconds.
  const yOf = val => {
    if (minV === maxV) return padY + usableH * 0.5;
    const norm = (val - minV) / span;
    return padY + (1 - norm) * usableH;
  };
  const xOf = i => slice.length === 1 ? W / 2 : padX + (i / (slice.length - 1)) * usableW;

  // Dashed PB reference line
  const pbY = yOf(best);
  if (best >= minV && best <= maxV) {
    svg.append(make('line', {
      x1: padX, y1: pbY.toFixed(1), x2: W - padX, y2: pbY.toFixed(1),
      stroke: '#8f6c2b', 'stroke-width': 1.25, 'stroke-dasharray': '4 4', opacity: 0.72
    }));
  }

  // Polyline trend
  if (slice.length > 1) {
    const pts = slice.map((r, i) => xOf(i).toFixed(1) + ',' + yOf(r.value).toFixed(1)).join(' ');
    svg.append(make('polyline', {
      points: pts,
      fill: 'none',
      stroke: '#345747',
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));
  }

  // Run markers (solid = 0-error clean run, hollow = run with errors; gold = true historical PB)
  let runningBest = prior.length ? getBestValue(prior) : (isChain ? -Infinity : Infinity);
  slice.forEach((r, i) => {
    const isPb = isChain ? r.value > runningBest : r.value < runningBest;
    if (isPb) runningBest = r.value;
    const isLatest = i === slice.length - 1;
    const isClean = (r.errors || 0) === 0;
    const strokeColor = isPb ? '#8f6c2b' : '#345747';
    const fillColor = isClean ? strokeColor : '#fffef9';
    svg.append(make('circle', {
      cx: xOf(i).toFixed(1),
      cy: yOf(r.value).toFixed(1),
      r: isLatest ? 4.5 : (isPb ? 3.5 : 2.5),
      fill: fillColor,
      stroke: strokeColor,
      'stroke-width': isLatest ? 2 : 1.5,
      'data-pb': isPb ? '1' : '0',
      'data-clean': isClean ? '1' : '0'
    }));
  });

  el('axisTop').textContent = isChain ? String(maxV) : formatSecondsMs(maxV);
  el('axisDir').textContent = isChain ? t.higherBetter : t.fasterLower;
  el('axisBottom').textContent = isChain ? String(minV) : formatSecondsMs(minV);
}

// Share helpers (R053: tool share in Help top + score share on Result sheet)
function toolShareUrl(options) {
  const lang = activeLang();
  const params = new URLSearchParams({ lang });
  const hash = new URLSearchParams();
  const shareMode = options && options.mode ? options.mode : mode;
  const shareSize = options && options.size ? options.size : size;
  hash.set('mode', shareMode);
  if (shareMode === 'classic') hash.set('size', String(shareSize));
  if (options && options.seed) hash.set('seed', options.seed);
  return CANONICAL_URL + '?' + params.toString() + '#' + hash.toString();
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function sharePayload(payload) {
  const t = dict();
  try {
    if (typeof navigator.share === 'function') {
      await navigator.share(payload);
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }
  const text = payload.text ? payload.text + '\n' + payload.url : payload.url;
  const copied = await copyText(text);
  showToast(copied ? t.copied : payload.url, 1800);
}

function handleShareTool() {
  const t = dict();
  return sharePayload({ title: t.appName, text: t.shareToolText, url: toolShareUrl() });
}

function handleShareResult() {
  if (performance.now() < resultCooldownUntil) return;
  if (!lastResult) return handleShareTool();
  const t = dict();
  const scope = lastResult.mode === 'chain' ? '4×4 · 60s' : lastResult.size + '×' + lastResult.size;
  const score = lastResult.mode === 'chain'
    ? String(lastResult.value)
    : formatSecondsMs(lastResult.value);
  const pbTag = lastResult.isNewPb ? ' (' + t.newPb + ')' : '';
  const summary = fmt(t.shareResultText, {
    app: t.appName,
    scope,
    score: score + pbTag,
    err: lastResult.errors
  });
  return sharePayload({
    title: t.appName,
    text: summary,
    url: toolShareUrl({ mode: lastResult.mode, size: lastResult.size, seed: lastResult.seed })
  });
}

// Clear history with two-step arm + Undo
function disarmClear() {
  clearArmed = false;
  clearTimeout(clearArmedTimer);
  const t = dict();
  el('clearHistory').textContent = t.clearHistory;
  el('clearHistory').classList.remove('is-armed');
}

function handleClearHistory() {
  const key = currentKey();
  const list = data.records[key] || [];
  if (!list.length) return;
  if (!clearArmed) {
    clearArmed = true;
    el('clearHistory').textContent = dict().confirmClear;
    el('clearHistory').classList.add('is-armed');
    clearTimeout(clearArmedTimer);
    clearArmedTimer = setTimeout(disarmClear, 3500);
    return;
  }
  disarmClear();
  lastCleared = { key, records: list.slice() };
  data.records[key] = [];
  saveData();
  el('undoClear').hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    lastCleared = null;
    el('undoClear').hidden = true;
  }, 6000);
  updateHud();
  renderStats();
  showToast(dict().historyCleared);
}

function clearUndoState() {
  lastCleared = null;
  clearTimeout(undoTimer);
  const btn = el('undoClear');
  if (btn) btn.hidden = true;
}

function handleUndoClear() {
  if (!lastCleared) return;
  data.records[lastCleared.key] = lastCleared.records.slice();
  clearUndoState();
  saveData();
  updateHud();
  renderStats();
}

// Mode & Size switching
function switchMode(nextMode) {
  if (mode === nextMode) return;
  disarmClear();
  clearUndoState();
  mode = nextMode;
  data.mode = nextMode;
  saveData();
  resetRun();
}

function switchSize(nextSize) {
  if (mode !== 'classic' || size === nextSize) return;
  disarmClear();
  clearUndoState();
  size = nextSize;
  data.size = nextSize;
  saveData();
  resetRun();
}

// Translation
function translate() {
  const code = activeLang();
  const t = messages[code] || messages.en;
  document.documentElement.lang = code;
  document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
  document.title = t.appName;
  languageSelect.options[0].textContent = t.auto;
  languageSelect.value = langChoice || 'auto';
  el('language').setAttribute('aria-label', t.language);
  el('help').setAttribute('aria-label', t.help);
  el('close').setAttribute('aria-label', t.close);
  el('board').setAttribute('aria-label', t.gridLabel);
  el('trendChart').setAttribute('aria-label', t.chartLabel);
  el('otherApps').setAttribute('aria-label', t.otherAppsAria);
  el('feedback').setAttribute('aria-label', t.feedbackAria);

  for (const node of document.querySelectorAll('[data-text]')) {
    const key = node.dataset.text;
    if (t[key]) node.textContent = t[key];
  }

  renderRichParagraph(el('helpClassicText'), t.helpClassic);
  renderRichParagraph(el('helpChainText'), t.helpChain);
  renderRichParagraph(el('helpTipsText'), t.helpTips);
  renderRichParagraph(el('helpPrivacyText'), t.helpPrivacy);

  const fb = el('feedback');
  if (fb) {
    const ver = typeof RELEASE === 'string' ? RELEASE : 'v001';
    const params = new URLSearchParams({ app: 'schulte-chain', v: ver, lang: code });
    fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
  }

  updateHud();
  if (lastResult) renderResultSheet();
  renderStats();
}

// Bind controls
languageSelect.onchange = () => {
  langChoice = matchLanguage(languageSelect.value);
  try {
    if (langChoice) localStorage.setItem(LANG_KEY, langChoice);
    else localStorage.removeItem(LANG_KEY);
  } catch {}
  if (location.protocol !== 'file:') {
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    history.replaceState(null, '', url);
  }
  translate();
};
window.addEventListener('languagechange', () => {
  if (!langChoice) translate();
});

el('modeClassic').onclick = () => switchMode('classic');
el('modeChain').onclick = () => switchMode('chain');
el('size3').onclick = () => switchSize(3);
el('size4').onclick = () => switchSize(4);
el('size5').onclick = () => switchSize(5);
el('restart').onclick = resetRun;
el('playAgain').onclick = () => {
  if (performance.now() < resultCooldownUntil) return;
  resetRun();
};
el('shareResult').onclick = handleShareResult;
el('shareTool').onclick = handleShareTool;
el('clearHistory').onclick = handleClearHistory;
el('undoClear').onclick = handleUndoClear;
el('help').onclick = () => helpDialog.showModal();
el('close').onclick = () => helpDialog.close();
helpDialog.addEventListener('click', e => {
  if (e.target === helpDialog) helpDialog.close();
});

// Preferences inside Help
el('prefDim').checked = data.prefs.dimDone;
el('prefSound').checked = data.prefs.sound;
el('prefVibrate').checked = data.prefs.vibrate;

el('prefDim').onchange = () => {
  data.prefs.dimDone = el('prefDim').checked;
  saveData();
  if (mode === 'classic' && phase === 'running') {
    tileButtons.forEach((btn, i) => {
      if (boardValues[i] < target) btn.classList.toggle('is-done', data.prefs.dimDone);
    });
  }
};
el('prefSound').onchange = () => {
  data.prefs.sound = el('prefSound').checked;
  saveData();
  if (data.prefs.sound) playTone('hit');
  else suspendAudio();
};
el('prefVibrate').onchange = () => {
  data.prefs.vibrate = el('prefVibrate').checked;
  saveData();
  if (data.prefs.vibrate) pulseVibrate(10);
};

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
  if (e.key === '?' && !helpDialog.open) {
    e.preventDefault();
    helpDialog.showModal();
  } else if (e.key === 'Escape' && helpDialog.open) {
    e.preventDefault();
    helpDialog.close();
  } else if (!helpDialog.open && (e.key === 'r' || e.key === 'R')) {
    e.preventDefault();
    resetRun();
  } else if (!helpDialog.open && phase === 'finished' && (e.key === 'Enter' || e.key === ' ')) {
    if (performance.now() < resultCooldownUntil) {
      e.preventDefault();
      return;
    }
    if (tag !== 'button' && tag !== 'a') {
      e.preventDefault();
      resetRun();
    }
  }
});

// Suspend audio cleanly when tab hides and catch up countdown if Endless expires in background
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    suspendAudio();
  } else if (phase === 'running') {
    tick(performance.now());
  }
});

// Global error recovery banner
function showErrorBanner() {
  const banner = el('errorBanner');
  if (banner) banner.hidden = false;
}
window.addEventListener('error', showErrorBanner);
window.addEventListener('unhandledrejection', showErrorBanner);
el('errorReload').onclick = () => {
  try {
    const loc = window.location;
    loc.replace(loc.href);
  } catch {
    resetRun();
    el('errorBanner').hidden = true;
  }
};
el('errorReset').onclick = () => {
  try {
    localStorage.removeItem(DATA_KEY);
    localStorage.removeItem(LANG_KEY);
  } catch {}
  data = defaultData();
  mode = data.mode;
  size = data.size;
  langChoice = null;
  el('prefDim').checked = data.prefs.dimDone;
  el('prefSound').checked = data.prefs.sound;
  el('prefVibrate').checked = data.prefs.vibrate;
  el('errorBanner').hidden = true;
  translate();
  resetRun();
};

// Initial render
translate();
resetRun();
