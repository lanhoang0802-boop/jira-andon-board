/**
 * Jira Live Andon Board — Bright Glass Cockpit Frontend
 * Supports:
 *   - Local mode (API_BASE = '' -> talks to local server.py /api/...)
 *   - GitHub Pages mode later (set window.ANDON_API_BASE = 'https://...')
 *   - Overview Interface (ONLY the Metric Cards with Avg + 3 mini counters)
 *   - Details Interface + Case Dossier Bottom-Sheet / Modal
 *   - Daily (default), Week, Month, and Custom Oslo date timeframes
 *   - Live 1-second browser timers + 20-second background API polling
 */

const IS_LOCAL_HOST = /^(localhost|127\.0\.0\.1|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|10\.|169\.254\.)/.test(window.location.hostname || '');
const GAS_URL = (!IS_LOCAL_HOST && window.ANDON_GAS_URL) ? String(window.ANDON_GAS_URL).trim() : '';
const API_BASE = window.ANDON_API_BASE || '';
const APP_BUILD = '20261223-cloud41';

const STATE = {
  mode: 'daily',         // daily | week | month | custom
  customStart: '',
  customEnd: '',
  view: 'overview',      // overview | details
  activeMetric: 'client_reply',
  activeBucket: 'all',   // all | over | warning | within | ongoing | no_action
  breakdownFilter: 'all',
  devTab: 'all',         // all | t0 | t1 | t2 | t3 | t5 | t6 | cases
  devInspectScope: 'deviations', // deviations | main_dev | sub_dev | no_action | all
  expandedCases: new Set(), // Details rows are COLLAPSED by default for single-line high-density overview
  peekCardId: null,         // Card currently expanded via 3-second hold peek
  focusCaseKey: null,       // Direct deep-link target (e.g. IPG-70100 or IN-523930)
  pendingScrollKey: null,   // Scroll & highlight once loaded from deep link
  dossierCaseId: null,
  dossierTab: 'qs',      // qs | comments | history
  payload: null,
  fetchedAtMs: Date.now(),
  loading: false,
};

const REPORT_TEAMS = ['Earth', 'Fire', 'Light', 'Metal', 'Sky', 'Stone', 'Water', 'Wind', 'Wood', 'PM'];
const EXCLUDED_DEV_LABELS = new Set(['communication', 'amendment', 'borderline', 'gnpa', 'styleassessment', 'style assessment']);

const METRIC_CFG = {
  client_reply:      { dataset: 'cases',         bKey: 'reply_bucket',      fKey: 'reply_fmt',           rKey: 'reply_no_action_reason',      nKey: 'reply_no_action_note',      aKey: 'reply_no_action_at_vn',      pbKey: 'reply_prev_bucket',      pfKey: 'reply_prev_fmt',      origKey: '_orig_reply',      label: 'Client Reply SLA',       preferSubtask: false },
  qs_assessment:     { dataset: 'cases',         bKey: 'qs_bucket',         fKey: 'qs_fmt',              rKey: 'qs_no_action_reason',         nKey: 'qs_no_action_note',         aKey: 'qs_no_action_at_vn',         pbKey: 'qs_prev_bucket',         pfKey: 'qs_prev_fmt',         origKey: '_orig_qs',         label: 'QS Assessment SLA',      preferSubtask: false },
  fixing_speed:      { dataset: 'cases',         bKey: 'fix_bucket',        fKey: 'fix_speed_fmt',       rKey: 'fix_no_action_reason',        nKey: 'fix_no_action_note',        aKey: 'fix_no_action_at_vn',        pbKey: 'fix_prev_bucket',        pfKey: 'fix_prev_fmt',        origKey: '_orig_fix',        label: 'Fixing Speed SLA',       preferSubtask: true },
  qc2_handover:      { dataset: 'subtask_cases', bKey: 'qc2_dl_bucket',     fKey: 'qc2_dl_fmt',          rKey: 'qc2_dl_no_action_reason',     nKey: 'qc2_dl_no_action_note',     aKey: 'qc2_dl_no_action_at_vn',     pbKey: 'qc2_dl_prev_bucket',     pfKey: 'qc2_dl_prev_fmt',     origKey: '_orig_qc2_dl',     label: 'QC2 Handover SOP',       preferSubtask: true },
  qc2_controller:    { dataset: 'subtask_cases', bKey: 'qc2_ctrl_bucket',   fKey: 'qc2_ctrl_fmt',        rKey: 'qc2_ctrl_no_action_reason',   nKey: 'qc2_ctrl_no_action_note',   aKey: 'qc2_ctrl_no_action_at_vn',   pbKey: 'qc2_ctrl_prev_bucket',   pfKey: 'qc2_ctrl_prev_fmt',   origKey: '_orig_qc2_ctrl',   label: 'Quality Controller SOP', preferSubtask: true },
  quality_deviation: { dataset: 'deviation_all', bKey: 'client_dev_bucket', fKey: 'client_dev_prev_fmt', rKey: 'client_dev_no_action_reason', nKey: 'client_dev_no_action_note', aKey: 'client_dev_no_action_at_vn', pbKey: 'client_dev_prev_bucket', pfKey: 'client_dev_prev_fmt', origKey: '_orig_qdev',       label: 'Company Deviation',      preferSubtask: false },
  team_dev:          { dataset: 'subtask_cases', bKey: 'team_dev_bucket',   fKey: 'team_dev_prev_fmt',   rKey: 'team_dev_no_action_reason',   nKey: 'team_dev_no_action_note',   aKey: 'team_dev_no_action_at_vn',   pbKey: 'team_dev_prev_bucket',   pfKey: 'team_dev_prev_fmt',   origKey: '_orig_team_dev',   label: 'Team Deviation',         preferSubtask: true },
  qs_dev:            { dataset: 'subtask_cases', bKey: 'qs_dev_bucket',     fKey: 'qs_dev_prev_fmt',     rKey: 'qs_dev_no_action_reason',     nKey: 'qs_dev_no_action_note',     aKey: 'qs_dev_no_action_at_vn',     pbKey: 'qs_dev_prev_bucket',     pfKey: 'qs_dev_prev_fmt',     origKey: '_orig_qs_dev',     label: 'QS Deviation',           preferSubtask: true },
  client_dev:        { dataset: 'main_cases',    bKey: 'client_dev_bucket', fKey: 'client_dev_prev_fmt', rKey: 'client_dev_no_action_reason', nKey: 'client_dev_no_action_note', aKey: 'client_dev_no_action_at_vn', pbKey: 'client_dev_prev_bucket', pfKey: 'client_dev_prev_fmt', origKey: '_orig_client_dev', label: 'Client Deviation',       preferSubtask: false },
  dev_labels:        { dataset: 'main_cases',    bKey: 'label_dev_bucket',  fKey: 'label_dev_prev_fmt',  rKey: 'label_dev_no_action_reason',  nKey: 'label_dev_no_action_note',  aKey: 'label_dev_no_action_at_vn',  pbKey: 'label_dev_prev_bucket',  pfKey: 'label_dev_prev_fmt',  origKey: '_orig_label_dev',  label: 'Deviation Labels',       preferSubtask: false },
};

function caseJiraUrl(c) {
  return (c && c.jira_url) ? c.jira_url : `${JIRA_BASE_URL}/browse/${(c && c.task_id) || ''}`;
}
function caseSubUrl(c) {
  if (!c) return '';
  if (c.subtask_url) return c.subtask_url;
  return (c.subtask_id && c.subtask_id !== '—') ? `${JIRA_BASE_URL}/browse/${c.subtask_id}` : '';
}

function getMetricDataset(metricId) {
  const m = metricId || STATE.activeMetric;
  if (m === 'quality_deviation') {
    const mc = (STATE.payload && Array.isArray(STATE.payload.main_cases)) ? STATE.payload.main_cases : [];
    const sc = (STATE.payload && Array.isArray(STATE.payload.subtask_cases)) ? STATE.payload.subtask_cases : [];
    return [...mc, ...sc];
  }
  const cfg = METRIC_CFG[m];
  const dsKey = cfg ? cfg.dataset : 'cases';
  return (STATE.payload && Array.isArray(STATE.payload[dsKey])) ? STATE.payload[dsKey] : [];
}

function findCaseById(caseId, metricId = null) {
  const p = STATE.payload || {};
  if (metricId && metricId !== 'quality_deviation') {
    const mHit = getMetricDataset(metricId).find(x => x.case_id === caseId);
    if (mHit) return mHit;
  }
  return (p.cases || []).find(x => x.case_id === caseId)
      || (p.main_cases || []).find(x => x.case_id === caseId)
      || (p.subtask_cases || []).find(x => x.case_id === caseId)
      || null;
}

function resolveCaseCfg(c, metricId) {
  if (metricId === 'quality_deviation') {
    const isSub = c && c.team_dev_bucket !== undefined && c.client_dev_bucket === undefined;
    return isSub ? METRIC_CFG.team_dev : METRIC_CFG.client_dev;
  }
  return METRIC_CFG[metricId] || METRIC_CFG.client_reply;
}

// ---------------------------------------------------------------------------
// Formatting Helpers
// ---------------------------------------------------------------------------
function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtSec(sec) {
  if (sec == null || Number.isNaN(sec)) return '—';
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return `${m}m ${String(r).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h ${String(rm).padStart(2, '0')}m`;
}

function getTickDeltaSec() {
  return Math.max(0, (Date.now() - STATE.fetchedAtMs) / 1000);
}

function normNoActionBucket(b) {
  return (b === 'no_reply_closed' || b === 'no_need_assessment') ? 'no_action' : b;
}

function liveCaseSeconds(c) {
  const dt = getTickDeltaSec();
  const rb = normNoActionBucket(c.reply_bucket);
  const qb = normNoActionBucket(c.qs_bucket);
  const fb = normNoActionBucket(c.fix_bucket);
  const isReplyLive = !c.c_reply_done && rb !== 'none' && rb !== 'no_action';
  const isQsLive = !c.qs_done && qb !== 'none' && qb !== 'no_action';
  const isFixLive = !c.fix_done && fb !== 'none' && fb !== 'no_action';
  const replySec = isReplyLive && c.reply_sec != null ? c.reply_sec + dt : c.reply_sec;
  const qsSec = isQsLive && c.qs_sec != null ? c.qs_sec + dt : c.qs_sec;
  const fixSec = isFixLive && c.fix_sec != null ? c.fix_sec + dt : c.fix_sec;
  let fixSpeedSec = c.fix_speed_sec;
  if (isFixLive && fixSec != null && c.total_output > 0) {
    fixSpeedSec = fixSec / c.total_output;
  }
  const qc2CtrlSec = (c.is_in_qc2_now && c.qc2_ctrl_sec != null && c.qc2_ctrl_bucket !== 'no_action')
    ? c.qc2_ctrl_sec + dt
    : c.qc2_ctrl_sec;
  const qc2DlRemSec = (!c.qc2_dl_done && c.qc2_dl_rem_sec != null && c.qc2_dl_bucket !== 'no_action')
    ? c.qc2_dl_rem_sec - dt
    : c.qc2_dl_rem_sec;
  return { replySec, qsSec, fixSec, fixSpeedSec, qc2CtrlSec, qc2DlRemSec };
}

/**
 * Continuous Matte Print-Ink Palette (Bright Caro Paper-Matte theme):
 * Red (<80%) -> Amber Ochre (80%) -> Mustard Yellow (85%) -> Leaf/Botanical Green (90-100%).
 * Returns flat matte fill, darker matte border, soft paper tint, and high-contrast ink foreground.
 */
const GRADIENT_STOPS = [
  { p: 0,   r: 198, g: 52,  b: 52  }, // Deep Matte Crimson
  { p: 65,  r: 214, g: 72,  b: 64  }, // Matte Vermilion Red
  { p: 80,  r: 224, g: 146, b: 44  }, // Matte Amber Ochre
  { p: 85,  r: 226, g: 184, b: 56  }, // Matte Mustard Yellow
  { p: 90,  r: 78,  g: 168, b: 92  }, // Matte Leaf Green
  { p: 100, r: 47,  g: 158, b: 84  }, // Matte Botanical Green
];

function pctToGradientColor(rawPct) {
  const pct = Math.max(0, Math.min(100, Number(rawPct ?? 100)));
  let lo = GRADIENT_STOPS[0];
  let hi = GRADIENT_STOPS[GRADIENT_STOPS.length - 1];
  for (let i = 0; i < GRADIENT_STOPS.length - 1; i++) {
    if (pct >= GRADIENT_STOPS[i].p && pct <= GRADIENT_STOPS[i + 1].p) {
      lo = GRADIENT_STOPS[i];
      hi = GRADIENT_STOPS[i + 1];
      break;
    }
  }
  const span = Math.max(1, hi.p - lo.p);
  const t = (pct - lo.p) / span;
  const r = Math.round(lo.r + (hi.r - lo.r) * t);
  const g = Math.round(lo.g + (hi.g - lo.g) * t);
  const b = Math.round(lo.b + (hi.b - lo.b) * t);

  const bdR = Math.round(r * 0.76), bdG = Math.round(g * 0.76), bdB = Math.round(b * 0.76);
  const tintR = Math.round(252 - (255 - r) * 0.14);
  const tintG = Math.round(251 - (255 - g) * 0.14);
  const tintB = Math.round(248 - (255 - b) * 0.14);
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const isDarkFg = luma > 154;

  return {
    main: `rgb(${r}, ${g}, ${b})`,
    border: `rgb(${bdR}, ${bdG}, ${bdB})`,
    paperTint: `rgb(${tintR}, ${tintG}, ${tintB})`,
    fg: isDarkFg ? '#1c1917' : '#ffffff',
    fgClass: isDarkFg ? 'is-dark-fg' : 'is-light-fg',
    soft: `rgba(${r}, ${g}, ${b}, 0.18)`,
    glow: `rgba(${r}, ${g}, ${b}, 0.30)`,
  };
}

function vnTodayStr() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

// ---------------------------------------------------------------------------
// API Fetching, Client-Side SWR Cache & Instant Period Switching
// ---------------------------------------------------------------------------
const CLIENT_CACHE = new Map();      // key -> { data, ts }
const INFLIGHT_FETCHES = new Map();  // key -> Promise<data>
const CLIENT_FRESH_MS = 25000;       // 25s fresh window before silent background refresh
const SESSION_TTL_MS  = 5 * 60000;   // 5m sessionStorage warm boot on browser refresh
const SESSION_KEY_PREFIX = `andon_${APP_BUILD}_`;
let _fetchSeq = 0;

// Purge legacy/previous-build sessionStorage caches immediately so new layouts/schemas load cleanly on first switch
try {
  for (let i = sessionStorage.length - 1; i >= 0; i--) {
    const k = sessionStorage.key(i);
    if (k && (k.startsWith('andon_v1_') || (k.startsWith('andon_') && !k.startsWith(SESSION_KEY_PREFIX)))) {
      sessionStorage.removeItem(k);
    }
  }
} catch (_) {}

function periodCacheKey(mode = STATE.mode, start = STATE.customStart, end = STATE.customEnd) {
  return mode === 'custom'
    ? `custom:${start || ''}:${end || vnTodayStr()}`
    : mode;
}

function buildQueryParams(mode = STATE.mode, start = STATE.customStart, end = STATE.customEnd) {
  const p = new URLSearchParams();
  p.set('mode', mode);
  p.set('_b', APP_BUILD);
  if (mode === 'custom' && start) {
    p.set('start', start);
    p.set('end', end || vnTodayStr());
  }
  return p.toString();
}

function readCachedPeriod(key) {
  const mem = CLIENT_CACHE.get(key);
  if (mem) return mem;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.data && (Date.now() - Number(parsed.ts || 0)) < SESSION_TTL_MS) {
      CLIENT_CACHE.set(key, parsed);
      return parsed;
    }
  } catch (_) {}
  return null;
}

function writeCachedPeriod(key, data) {
  const entry = { data, ts: Date.now() };
  CLIENT_CACHE.set(key, entry);
  try {
    sessionStorage.setItem(SESSION_KEY_PREFIX + key, JSON.stringify(entry));
  } catch (_) {
    // Ignore storage quota errors (in-memory CLIENT_CACHE still serves instant switches)
  }
  return entry;
}

function clearClientPeriodCache() {
  CLIENT_CACHE.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('andon_')) sessionStorage.removeItem(k);
    }
  } catch (_) {}
}

const INFLIGHT_PROGRESS = new Map(); // cacheKey -> Set<fn(stage, receivedBytes, totalBytes)>

// Global live sync/quota state so switching to cached Week/Month/Custom never downgrades live health to stale cached timestamps
const LIVE_META = {
  sync: null,
  quota: null,
  fetchedAtMs: 0,
  lastSyncMs: 0,
};

function recordLatestLiveMeta(payload, fetchedAtMs = Date.now()) {
  if (!payload) return;
  const s = payload.sync;
  const q = payload.quota;
  const sMs = s && s.last_sync_utc ? Date.parse(s.last_sync_utc) : 0;
  if (s && (!LIVE_META.sync || (sMs && sMs >= LIVE_META.lastSyncMs) || (!sMs && fetchedAtMs >= LIVE_META.fetchedAtMs))) {
    LIVE_META.sync = s;
    LIVE_META.fetchedAtMs = fetchedAtMs;
    if (sMs) LIVE_META.lastSyncMs = sMs;
  }
  if (q && (!LIVE_META.quota || (q.runs_today || 0) >= (LIVE_META.quota.runs_today || 0) || (q.date_vn || '') > (LIVE_META.quota.date_vn || ''))) {
    LIVE_META.quota = q;
  }
}

function getEffectiveLiveSync() {
  const pSync = STATE.payload?.sync || null;
  const pMs = pSync && pSync.last_sync_utc ? Date.parse(pSync.last_sync_utc) : 0;
  const useGlobal = LIVE_META.sync && (!pSync || LIVE_META.lastSyncMs > pMs);
  const sync = useGlobal ? LIVE_META.sync : (pSync || {});
  const baseAtMs = useGlobal ? LIVE_META.fetchedAtMs : STATE.fetchedAtMs;
  let age = null;
  if (sync.sync_age_sec != null && baseAtMs) {
    age = sync.sync_age_sec + Math.max(0, Math.floor((Date.now() - baseAtMs) / 1000));
  } else if (sync.last_sync_utc) {
    const t = Date.parse(sync.last_sync_utc);
    if (!isNaN(t)) age = Math.max(0, Math.floor((Date.now() - t) / 1000));
  }
  const pQuota = STATE.payload?.quota || null;
  const quota = (LIVE_META.quota && (!pQuota || (LIVE_META.quota.runs_today || 0) >= (pQuota.runs_today || 0)))
    ? LIVE_META.quota
    : pQuota;
  return { sync, quota, age };
}

function emitFetchProgress(key, stage, rec = 0, tot = 0) {
  const subs = INFLIGHT_PROGRESS.get(key);
  if (!subs) return;
  subs.forEach(fn => { try { fn(stage, rec, tot); } catch (_) {} });
}

function fetchPeriodData(mode, start, end, bustCache = false, onProgress = null) {
  const key = periodCacheKey(mode, start, end);
  if (onProgress) {
    if (!INFLIGHT_PROGRESS.has(key)) INFLIGHT_PROGRESS.set(key, new Set());
    INFLIGHT_PROGRESS.get(key).add(onProgress);
  }
  if (!bustCache && INFLIGHT_FETCHES.has(key)) return INFLIGHT_FETCHES.get(key);

  const prom = (async () => {
    if (!IS_LOCAL_HOST && !GAS_URL && !API_BASE) {
      throw new Error('Google Apps Script Web App URL is not set yet in docs/config.js');
    }
    const qs = buildQueryParams(mode, start, end);
    const bust = bustCache ? `&_t=${Date.now()}` : '';
    const url = GAS_URL
      ? `${GAS_URL}?action=andon&${qs}${bust}`
      : `${API_BASE}/api/andon?${qs}${bust}`;
    emitFetchProgress(key, 'waiting', 0, 0);
    const res = await fetch(url, GAS_URL ? {} : { cache: 'no-store' });

    let data;
    if (res.body && typeof res.body.getReader === 'function') {
      const totalBytes = parseInt(res.headers.get('content-length') || '0', 10) || 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let received = 0;
      let text = '';
      emitFetchProgress(key, 'download', 0, totalBytes);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        text += decoder.decode(value, { stream: true });
        emitFetchProgress(key, 'download', received, totalBytes);
      }
      text += decoder.decode();
      emitFetchProgress(key, 'parsing', received, totalBytes);
      data = JSON.parse(text);
    } else {
      data = await res.json();
    }

    if (!data.ok) throw new Error(data.error || 'Failed to load Andon data');
    writeCachedPeriod(key, data);
    return data;
  })().finally(() => {
    if (INFLIGHT_FETCHES.get(key) === prom) INFLIGHT_FETCHES.delete(key);
    INFLIGHT_PROGRESS.delete(key);
  });

  INFLIGHT_FETCHES.set(key, prom);
  return prom;
}

function prefetchPeriod(mode) {
  if (!mode || mode === 'custom') return;
  const key = periodCacheKey(mode);
  const cached = readCachedPeriod(key);
  if (cached && (Date.now() - cached.ts) < CLIENT_FRESH_MS) return;
  if (INFLIGHT_FETCHES.has(key)) return;
  // Quietly warm cache on hover intent so clicking Week/Month feels instant
  fetchPeriodData(mode).catch(() => {});
}

let _loadingToastTimer = null;

// Centered Progress Loading Modal Controller (Monthly & Custom ranges)
const PERIOD_LOADER = {
  active: false,
  seq: 0,
  startMs: 0,
  pct: 0,
  estMs: 8000,
  stage: 'connect',
  timer: null,
  closeTimer: null,
};

function fmtBytesCompact(n) {
  if (!n || n <= 0) return '';
  if (n >= 1048576) return `${(n / 1048576).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function estimateRangeLoadMs(mode, start, end) {
  if (mode === 'month') return 6500;
  if (mode === 'custom' && start && end) {
    const s = new Date(start + 'T00:00:00');
    const e = new Date(end + 'T00:00:00');
    const days = Math.max(1, Math.round((e - s) / 86400000) + 1);
    if (days > 45) return 26000;
    if (days > 14) return 16500;
    return 10000;
  }
  return 14000;
}

function renderPeriodLoaderDom(pct, stageText, subText) {
  const pctInt = Math.min(100, Math.max(0, Math.round(pct)));
  const elPct = document.getElementById('plPct');
  const elFill = document.getElementById('plFill');
  const elStage = document.getElementById('plStage');
  const elSub = document.getElementById('plSub');
  const elElapsed = document.getElementById('plElapsed');
  if (elPct) elPct.textContent = `${pctInt}%`;
  if (elFill) elFill.style.width = `${pctInt}%`;
  if (stageText && elStage) elStage.textContent = stageText;
  if (subText && elSub) elSub.textContent = subText;
  if (elElapsed && PERIOD_LOADER.startMs) {
    elElapsed.textContent = `${((Date.now() - PERIOD_LOADER.startMs) / 1000).toFixed(1)}s`;
  }
}

function startPeriodLoader(seq, mode, start, end) {
  if (PERIOD_LOADER.timer) { clearInterval(PERIOD_LOADER.timer); PERIOD_LOADER.timer = null; }
  if (PERIOD_LOADER.closeTimer) { clearTimeout(PERIOD_LOADER.closeTimer); PERIOD_LOADER.closeTimer = null; }

  const bd = document.getElementById('periodLoaderBackdrop');
  const card = document.getElementById('periodLoaderCard');
  const titleEl = document.getElementById('plTitle');
  if (!bd || !card) return;

  PERIOD_LOADER.active = true;
  PERIOD_LOADER.seq = seq;
  PERIOD_LOADER.startMs = Date.now();
  PERIOD_LOADER.pct = 4;
  PERIOD_LOADER.estMs = estimateRangeLoadMs(mode, start, end);
  PERIOD_LOADER.stage = 'connect';

  const label = mode === 'custom' && start && end
    ? `Loading Custom (${start} → ${end})`
    : 'Loading Monthly Data…';
  if (titleEl) titleEl.textContent = label;
  card.classList.remove('is-done');
  bd.classList.remove('is-closing');
  bd.style.display = 'flex';
  renderPeriodLoaderDom(4, 'Connecting to Cloud Sheet…', 'Reading monthly data & computing SLA');

  PERIOD_LOADER.timer = setInterval(() => {
    if (!PERIOD_LOADER.active || PERIOD_LOADER.seq !== seq) return;
    const elapsed = Date.now() - PERIOD_LOADER.startMs;
    if (PERIOD_LOADER.stage === 'connect' || PERIOD_LOADER.stage === 'waiting') {
      // Smooth asymptotic curve: 4% -> 14% fast connect, then smoothly toward 84% while Sheet crunches rows
      let target;
      let stg = 'Connecting to Cloud Sheet…';
      if (elapsed < 700) {
        target = 4 + (elapsed / 700) * 10;
      } else {
        const tNorm = (elapsed - 700) / PERIOD_LOADER.estMs;
        target = 14 + 70 * (1 - Math.exp(-1.55 * tNorm));
        stg = elapsed < 3500
          ? 'Opening Sheet & scanning tasks…'
          : (elapsed < 10000 ? 'Calculating SLA & matching subtasks…' : 'Processing large archive range…');
      }
      PERIOD_LOADER.pct = Math.max(PERIOD_LOADER.pct, Math.min(84, target));
      renderPeriodLoaderDom(PERIOD_LOADER.pct, stg, null);
    } else {
      // Still tick elapsed timer smoothly during download/parse
      renderPeriodLoaderDom(PERIOD_LOADER.pct, null, null);
    }
  }, 100);
}

function updatePeriodLoaderDownload(seq, stage, received, total) {
  if (!PERIOD_LOADER.active || PERIOD_LOADER.seq !== seq) return;
  PERIOD_LOADER.stage = stage;
  if (stage === 'download') {
    let pct;
    if (total > 0) {
      pct = 72 + Math.min(22, (received / total) * 22);
    } else {
      // Unknown Content-Length (chunked GAS transfer): advance smoothly based on received bytes up to 94%
      pct = Math.max(PERIOD_LOADER.pct, 72 + 22 * (1 - Math.exp(-received / 900000)));
    }
    PERIOD_LOADER.pct = Math.max(PERIOD_LOADER.pct, Math.min(94, pct));
    const sizeStr = received > 0 ? ` (${fmtBytesCompact(received)})` : '';
    renderPeriodLoaderDom(PERIOD_LOADER.pct, `Downloading payload${sizeStr}…`, 'Streaming cases from Google Apps Script');
  } else if (stage === 'parsing') {
    PERIOD_LOADER.pct = Math.max(PERIOD_LOADER.pct, 96);
    renderPeriodLoaderDom(96, 'Rendering board & cases…', 'Applying SLA rules and formatting view');
  }
}

function finishPeriodLoader(seq, ok, caseCount = 0) {
  if (!PERIOD_LOADER.active || PERIOD_LOADER.seq !== seq) return;
  if (PERIOD_LOADER.timer) { clearInterval(PERIOD_LOADER.timer); PERIOD_LOADER.timer = null; }
  PERIOD_LOADER.active = false;

  const bd = document.getElementById('periodLoaderBackdrop');
  const card = document.getElementById('periodLoaderCard');
  if (!bd || !card) return;

  if (ok) {
    card.classList.add('is-done');
    renderPeriodLoaderDom(100, `✓ Loaded ${caseCount} cases`, 'Ready!');
    PERIOD_LOADER.closeTimer = setTimeout(() => {
      bd.classList.add('is-closing');
      PERIOD_LOADER.closeTimer = setTimeout(() => {
        bd.style.display = 'none';
        bd.classList.remove('is-closing');
        card.classList.remove('is-done');
      }, 200);
    }, 240);
  } else {
    bd.style.display = 'none';
    bd.classList.remove('is-closing');
    card.classList.remove('is-done');
  }
}

async function fetchAndon(showLoadingNotice = false, forceNetwork = false) {
  const mode = STATE.mode;
  const start = STATE.customStart;
  const end = STATE.customEnd;
  const key = periodCacheKey(mode, start, end);
  const seq = ++_fetchSeq;

  // Cancel any prior loader modal if user switched period
  if (PERIOD_LOADER.active) finishPeriodLoader(PERIOD_LOADER.seq, false);

  // 1. Stale-While-Revalidate: show cached view IMMEDIATELY if same build & valid
  const cached = forceNetwork ? null : readCachedPeriod(key);
  let wasExplicitSwitch = showLoadingNotice;
  if (cached) {
    STATE.payload = cached.data;
    STATE.fetchedAtMs = cached.ts;
    if (_loadingToastTimer) { clearTimeout(_loadingToastTimer); _loadingToastTimer = null; }
    hideNotice();
    renderAll();
    updateTopbarDetailsSwap();
    // If still fresh (<25s), skip redundant network call completely!
    if ((Date.now() - cached.ts) < CLIENT_FRESH_MS) {
      return;
    }
    showLoadingNotice = false; // Refresh silently in background without center popup
    if (wasExplicitSwitch) showNotice(`↻ Refreshing ${mode.toUpperCase()}…`, 'info');
  }

  STATE.loading = true;
  if (_loadingToastTimer) clearTimeout(_loadingToastTimer);
  const useCenterModal = showLoadingNotice && (mode === 'month' || mode === 'custom');
  if (useCenterModal) {
    startPeriodLoader(seq, mode, start, end);
  } else if (showLoadingNotice) {
    // Immediate feedback on Daily/Week switches so layout transition feels explicit and responsive
    showNotice(`↻ Loading ${mode.toUpperCase()} data...`, 'info');
  }
  try {
    const progressCb = useCenterModal
      ? (stg, rec, tot) => updatePeriodLoaderDownload(seq, stg, rec, tot)
      : null;
    const data = await fetchPeriodData(mode, start, end, forceNetwork, progressCb);
    if (seq !== _fetchSeq) return; // Ignore stale response if user already switched tabs
    STATE.payload = data;
    STATE.fetchedAtMs = Date.now();
    recordLatestLiveMeta(data, STATE.fetchedAtMs);
    _consecutivePollErrs = 0;
    if (_loadingToastTimer) { clearTimeout(_loadingToastTimer); _loadingToastTimer = null; }
    hideNotice();
    renderAll();
    updateTopbarDetailsSwap();
    if (useCenterModal) finishPeriodLoader(seq, true, (data.cases || []).length);
    else if (wasExplicitSwitch) {
      showNotice(`✓ ${data.period?.label || mode.toUpperCase()} loaded`, 'ok');
      setTimeout(() => { if (_fetchSeq === seq) hideNotice(); }, 1400);
    }
    if (STATE.pendingScrollKey) applyPendingDeepLinkScroll();
  } catch (err) {
    if (seq !== _fetchSeq) return;
    _consecutivePollErrs = Math.min(4, _consecutivePollErrs + 1);
    if (_loadingToastTimer) { clearTimeout(_loadingToastTimer); _loadingToastTimer = null; }
    if (useCenterModal) finishPeriodLoader(seq, false);
    if (showLoadingNotice || !STATE.payload || _consecutivePollErrs >= 2) {
      showNotice(`Sync connection issue: ${err.message}`, 'err');
    }
  } finally {
    if (seq === _fetchSeq) STATE.loading = false;
  }
}

async function triggerFetchMerge() {
  const btn = document.getElementById('btnSyncNow');
  if (btn) btn.classList.add('spinning');
  showNotice(`Running Fetch & Merge for ${STATE.mode.toUpperCase()} (skipping unchanged old tasks)...`, 'info');
  try {
    if (!IS_LOCAL_HOST && !GAS_URL && !API_BASE) {
      throw new Error('Google Apps Script Web App URL is not set yet in docs/config.js');
    }
    const res = GAS_URL
      ? await fetch(`${GAS_URL}?action=merge&${buildQueryParams()}`)
      : await fetch(`${API_BASE}/api/sync?${buildQueryParams()}&action=merge`, { method: 'POST' });
    const data = await res.json();
    const sr = data.sync_result || {};
    if (sr.locked) {
      showNotice(`⏳ ${sr.error || 'Another user is currently syncing. Please wait a moment.'}`, 'err');
      return;
    }
    clearClientPeriodCache();
    await fetchAndon(false, true);
    if (sr.cooldown) {
      showNotice(`✓ ${sr.message || 'Already synced moments ago — refreshed latest data.'}`, 'ok');
      setTimeout(() => hideNotice(), 3200);
    } else if (sr.ok) {
      showNotice(
        `✓ Merged (${sr.elapsed_sec}s): ${sr.fetched_main} main + ${sr.fetched_sub} sub · ${sr.skipped_total} skipped`,
        'ok'
      );
      setTimeout(() => hideNotice(), 4500);
    }
  } catch (err) {
    showNotice(`Fetch & Merge failed: ${err.message}`, 'err');
  } finally {
    if (btn) btn.classList.remove('spinning');
  }
}

async function triggerManualSync() {
  return triggerFetchMerge();
}

function cleanTextForCsv(raw) {
  if (!raw) return '';
  let s = String(raw);
  // Turn [Title](URL) into "Title (URL)" and [Attached Image: file|id] into "[Image: file]"
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
  s = s.replace(/\[Attached Image:\s*([^\]]+)\]/g, (_, list) => {
    const names = String(list).split(',').map(x => x.split('|')[0].trim()).filter(Boolean);
    return `[Image: ${names.join(', ')}]`;
  });
  // Clean markdown table borders, HTML pipe entities, and <br> tags into neat readable lines for Excel cells
  s = s.replace(/&#124;/g, '|').replace(/<br\s*\/?>/gi, '; ');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/^\s*\|\s*(?:---+\s*\|)+\s*$/gm, '');
  s = s.replace(/^\s*\|\s*/gm, '').replace(/\s*\|\s*$/gm, '').replace(/\s*\|\s*/g, ' | ');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  // Prevent Excel from interpreting @mentions or bullet "- " / "+ " / "= " as formulas (#NAME? error)
  if (/^[=+\-@]/.test(s)) s = ' ' + s;
  return s;
}

function fmtBucketForCsv(bucket, kind) {
  const nb = normNoActionBucket(bucket);
  if (nb === 'no_action') return 'No Action';
  if (kind === 'reply') {
    if (nb === 'over') return 'OVER (>30m)';
    if (nb === 'warning') return 'AT RISK (21-30m)';
    if (nb === 'within') return 'OK (<=30m)';
    if (nb === 'ongoing') return 'WIP (<21m)';
    return 'N/A';
  }
  if (kind === 'qs') {
    if (nb === 'over') return 'OVER (>10m)';
    if (nb === 'warning') return 'AT RISK (7-10m)';
    if (nb === 'within') return 'OK (<=10m)';
    if (nb === 'ongoing') return 'Waiting (<7m)';
    return 'N/A';
  }
  if (kind === 'fix') {
    if (nb === 'over') return 'OVER (>7m/o)';
    if (nb === 'warning') return 'AT RISK (5-7m/o)';
    if (nb === 'within') return 'OK (<=7m/o)';
    if (nb === 'ongoing') return 'Editing (<5m/o)';
    return 'N/A';
  }
  return bucket || '';
}

function secToMinNum(sec) {
  if (sec == null || Number.isNaN(Number(sec))) return '';
  return (Math.max(0, Number(sec)) / 60).toFixed(2);
}

function exportCsv() {
  if (!GAS_URL) {
    window.open(`${API_BASE}/api/export.csv?${buildQueryParams()}`, '_blank');
    return;
  }
  const isFilteredDetails = STATE.view === 'details';
  const metric = STATE.activeMetric;
  const isNewMetric = isFilteredDetails && ['qc2_handover', 'qc2_controller', 'quality_deviation', 'team_dev', 'qs_dev', 'client_dev', 'dev_labels'].includes(metric);
  const cases = isFilteredDetails ? getFilteredCases() : (STATE.payload?.cases || []);
  if (!cases.length) {
    showNotice('No cases in current view to export.', 'info');
    setTimeout(() => hideNotice(), 2500);
    return;
  }

  const csvEsc = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const basePageUrl = `${window.location.origin}${window.location.pathname}`;
  const periodInfo = STATE.payload?.period || {};

  if (isNewMetric) {
    const isMainM = (metric === 'client_dev' || metric === 'dev_labels');
    const isUnifiedDev = (metric === 'quality_deviation');
    const headers = isUnifiedDev
      ? ['#', 'Scope', 'Created (VN)', 'Task ID', 'Sub-task ID', 'Team', 'Operator', 'Quality Controller', 'Client', 'Status', 'Assessment / CPP', 'Labels', 'Bucket', 'No Action Archive Info', 'Jira URL', 'Andon Direct Link']
      : (isMainM
        ? ['#', 'Created (VN)', 'Task ID', 'Linked Subtask', 'Client', 'Status', 'Assessment Points', 'Labels', 'Team', 'Operator', 'Quality Controller', 'Bucket', 'No Action Archive Info', 'Main Jira URL', 'Andon Direct Link']
        : ['#', 'Created (VN)', 'Sub-task ID', 'Task ID', 'Team', 'Operator', 'Quality Controller', 'Client', 'Status', 'Deadline (VN)', 'First QC2 (VN)', 'Handover Gap', 'QC2 Total', 'QC2 Active', 'QC2 Wait', 'Photos', 'Sec/Photo', 'Skipped <12s', 'CPP', 'Rejects', 'Labels', 'Bucket', 'No Action Archive Info', 'Sub-task Jira URL', 'Andon Direct Link']);
    const lines = [headers.map(csvEsc).join(',')];
    cases.forEach((c, idx) => {
      const b = getMetricBucketForCase(c, metric);
      const cfg = resolveCaseCfg(c, metric);
      const noActInfo = b === 'no_action' ? `${c[cfg.rKey] || 'manual'}${c[cfg.nKey] ? ' (' + c[cfg.nKey] + ')' : ''}` : '';
      const deepHash = buildDeepLinkHash({ view: 'details', metric, bucket: STATE.activeBucket, focusKey: c.case_id || c.task_id });
      if (isUnifiedDev) {
        const isSub = c.team_dev_bucket !== undefined && c.client_dev_bucket === undefined;
        lines.push([
          idx + 1, isSub ? 'Sub-task (IN)' : 'Main Task (Assignment)', c.created_vn || c.created_date_vn || '',
          c.task_id || '', c.subtask_id && c.subtask_id !== '—' ? c.subtask_id : '',
          c.team || '', c.operator || '', c.quality_controller || '', c.client_tag || '', c.status || '',
          isSub ? (c.cpp != null ? `CPP ${c.cpp}` : '—') : (c.assessment_points || ''), c.labels || '', b, cleanTextForCsv(noActInfo),
          isSub ? (caseSubUrl(c) || caseJiraUrl(c)) : caseJiraUrl(c), `${basePageUrl}${deepHash}`
        ].map(csvEsc).join(','));
      } else if (isMainM) {
        lines.push([
          idx + 1, c.created_vn || c.created_date_vn || '', c.task_id || '', c.subtask_id && c.subtask_id !== '—' ? c.subtask_id : '',
          c.client_tag || '', c.status || '', c.assessment_points || '', c.labels || '',
          c.team || '', c.operator || '', c.quality_controller || '', b, cleanTextForCsv(noActInfo),
          c.jira_url || caseJiraUrl(c), `${basePageUrl}${deepHash}`
        ].map(csvEsc).join(','));
      } else {
        lines.push([
          idx + 1, c.created_vn || c.created_date_vn || '', c.subtask_id || '', c.task_id || '',
          c.team || '', c.operator || '', c.quality_controller || '', c.client_tag || '', c.status || '',
          c.deadline_vn || '', c.first_qc2_vn || '', c.qc2_dl_fmt || '', c.qc2_ctrl_fmt || '',
          c.qc2_active_fmt || '', c.qc2_wait_fmt || '', c.photos_total ?? '',
          c.qc2_sec_per_photo != null ? c.qc2_sec_per_photo : '', c.qc2_skipped_12s ? 'YES' : '',
          c.cpp != null ? c.cpp : '', c.reject_count ?? 0, c.labels || '', b, cleanTextForCsv(noActInfo),
          c.subtask_url || caseSubUrl(c) || caseJiraUrl(c), `${basePageUrl}${deepHash}`
        ].map(csvEsc).join(','));
      }
    });
    const datePart = (periodInfo.start && periodInfo.end && periodInfo.start !== periodInfo.end) ? `${periodInfo.start}_to_${periodInfo.end}` : (periodInfo.start || vnTodayStr());
    const fileName = `andon_${metric}_${STATE.activeBucket}_${datePart}.csv`;
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showNotice(`✓ Exported ${cases.length} case${cases.length === 1 ? '' : 's'} -> ${fileName}`, 'ok');
    setTimeout(() => hideNotice(), 3200);
    return;
  }

  const headers = [
    // 1. Case Identity & Scope
    '#', 'Date (VN)', 'Task ID', 'Sub-task ID', 'Client', 'Task Summary',
    'Main Status', 'Subtask Status', 'Assessment Points', 'Labels',
    // 2. KPI 1 — Client Comment Reply (<30m)
    'Reply SLA Status', 'Reply Time', 'Reply Min (Num)',
    'Client Comment Time (VN)', 'Client Comment Time (Oslo)', 'Client Comment Author', 'Client Comment (Full)',
    'APC Reply Time (VN)', 'APC Reply Time (Oslo)', 'APC Reply Author', 'APC Reply (Full)',
    // 3. KPI 2 — QS Assessment Table (<10m)
    'QS SLA Status', 'QS Table Time', 'QS Table Min (Num)', 'QS Wall Wait',
    'QS Time (VN)', 'QS Author', 'QS Rejection Type', 'QS Quantity', 'QS ET',
    'QS Action / Communication', 'QS Assessment (Full)',
    // 4. KPI 3 — Fixing Speed (<7m/output)
    'Fix SLA Status', 'Photo Output', 'Output Source', 'Edit Time',
    'Fix Speed / Out', 'Fix Speed Min/Out (Num)', 'Subtask Close Time (VN)',
    // 5. Direct Reference Links & Archive Audit
    'No Action Archive Info',
    'Main Task Jira URL', 'Sub-task Jira URL', 'Andon Direct Link'
  ];

  const lines = [headers.map(csvEsc).join(',')];

  cases.forEach((c, idx) => {
    const lv = liveCaseSeconds(c);
    const qt = c.qs_table || {};
    const rb = normNoActionBucket(c.reply_bucket);
    const qb = normNoActionBucket(c.qs_bucket);
    const fb = normNoActionBucket(c.fix_bucket);
    const fullClientText = (c.client_comments || []).length
      ? c.client_comments.map((cc, ci) =>
          (c.client_comments.length > 1 ? `[#${ci + 1} ${cc.created_vn} · ${cc.author}]\n` : '') + cleanTextForCsv(cc.body)
        ).join('\n---\n')
      : cleanTextForCsv(c.client_comment_snippet || '');

    const replyTimeFmt = rb === 'none'
      ? ''
      : (rb === 'no_action'
          ? (c.reply_no_action_reason === 'manual' ? 'No Action (Manual)' : (c.no_reply_reason === 'no_subtask_20m' ? 'No Action (No Subtask >20m)' : 'No Action (Closed w/o Reply)'))
          : (lv.replySec != null ? fmtSec(lv.replySec) + (!c.c_reply_done ? ' (live)' : '') : ''));
    const hasQs = c.qs_done || (qb !== 'none' && qb !== 'no_action');
    const qsTimeFmt = (qb === 'none' || qb === 'no_action')
      ? (qb === 'no_action' ? 'No Action' : '')
      : (lv.qsSec != null ? fmtSec(lv.qsSec) + (!c.qs_done ? ' (live)' : '') : '');
    const qsWallVal = hasQs ? (c.qs_wall_fmt || '') : '';
    const qsAuthorVal = c.qs_done
      ? (c.qs_author || '')
      : (qb === 'no_action' ? 'No Action' : (qb !== 'none' ? 'Pending QS' : ''));
    const fixTimeFmt = fb === 'none'
      ? ''
      : (fb === 'no_action' ? 'No Action' : (lv.fixSec != null ? fmtSec(lv.fixSec) + (!c.fix_done ? ' (live)' : '') : ''));
    const fixSpeedFmt = fb === 'none'
      ? ''
      : (fb === 'no_action' ? 'No Action' : (lv.fixSpeedSec != null ? fmtSec(lv.fixSpeedSec) + '/o' + (!c.fix_done ? ' (live)' : '') : ''));

    const outSrcLabel = c.output_source === 'jira_fields' ? 'Jira Photo Fields'
                      : (c.output_source === 'qs_est' ? 'QS Table Estimate' : '');
    const linkMetric = isFilteredDetails
      ? STATE.activeMetric
      : (rb !== 'none' ? 'client_reply' : (fb !== 'none' ? 'fixing_speed' : 'qs_assessment'));
    const linkBucket = isFilteredDetails
      ? STATE.activeBucket
      : (getMetricBucketForCase(c, linkMetric) === 'no_action' ? 'no_action' : 'all');
    const deepHash = buildDeepLinkHash({
      view: 'details',
      metric: linkMetric,
      bucket: linkBucket,
      focusKey: c.case_id || c.task_id
    });

    const noActionAudit = [];
    if (rb === 'no_action') {
      noActionAudit.push(`Reply: ${c.reply_no_action_reason || c.no_reply_reason || 'no_action'}${c.reply_no_action_note ? ' (' + c.reply_no_action_note + ')' : ''}`);
    }
    if (qb === 'no_action') {
      noActionAudit.push(`QS: ${c.qs_no_action_reason || 'coo_replied_direct'}${c.qs_no_action_note ? ' (' + c.qs_no_action_note + ')' : ''}`);
    }
    if (fb === 'no_action') {
      noActionAudit.push(`Fix: ${c.fix_no_action_reason || 'manual'}${c.fix_no_action_note ? ' (' + c.fix_no_action_note + ')' : ''}`);
    }

    lines.push([
      idx + 1,
      c.client_comment_date_vn || '',
      c.task_id || '',
      c.subtask_id && c.subtask_id !== '—' ? c.subtask_id : '',
      c.client_tag && c.client_tag !== '—' ? c.client_tag : '',
      cleanTextForCsv(c.summary || ''),
      c.status || '',
      c.subtask_status && c.subtask_status !== '—' ? c.subtask_status : '',
      c.assessment_points || '',
      c.labels || '',

      fmtBucketForCsv(rb, 'reply'),
      replyTimeFmt,
      (rb === 'none' || rb === 'no_action') ? '' : secToMinNum(lv.replySec),
      c.client_comment_vn || '',
      c.client_comment_oslo || '',
      c.client_comment_author || '',
      fullClientText,
      c.c_reply_vn || '',
      c.c_reply_oslo || '',
      c.c_reply_author || '',
      cleanTextForCsv(c.c_reply_body || ''),

      fmtBucketForCsv(qb, 'qs'),
      qsTimeFmt,
      (qb === 'none' || qb === 'no_action') ? '' : secToMinNum(lv.qsSec),
      qsWallVal,
      c.qs_vn || '',
      qsAuthorVal,
      cleanTextForCsv(qt.rejection_type || ''),
      cleanTextForCsv(qt.quantity_raw || ''),
      cleanTextForCsv(qt.et || ''),
      cleanTextForCsv(qt.action || ''),
      cleanTextForCsv(c.qs_raw_body || ''),

      fmtBucketForCsv(fb, 'fix'),
      c.total_output ?? '',
      outSrcLabel,
      fixTimeFmt,
      fixSpeedFmt,
      (fb === 'none' || fb === 'no_action') ? '' : secToMinNum(lv.fixSpeedSec),
      c.subtask_resolved_vn || '',

      cleanTextForCsv(noActionAudit.join(' | ')),
      c.jira_url || '',
      c.subtask_url || '',
      `${basePageUrl}${deepHash}`
    ].map(csvEsc).join(','));
  });

  const datePart = (periodInfo.start && periodInfo.end && periodInfo.start !== periodInfo.end)
    ? `${periodInfo.start}_to_${periodInfo.end}`
    : (periodInfo.start || vnTodayStr());
  const scopePart = isFilteredDetails ? `_${STATE.activeMetric}_${STATE.activeBucket}` : '';
  const fileName = `andon_review_${STATE.mode}${scopePart}_${datePart}.csv`;

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  showNotice(`✓ Exported ${cases.length} case${cases.length === 1 ? '' : 's'} -> ${fileName}`, 'ok');
  setTimeout(() => hideNotice(), 3200);
}

function setPeriodMode(mode, skipHash = false) {
  STATE.mode = mode;
  document.querySelectorAll('.p-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  const cbar = document.getElementById('customBar');
  if (mode === 'custom') {
    cbar.style.display = 'block';
    const today = vnTodayStr();
    if (!document.getElementById('customStart').value) {
      document.getElementById('customStart').value = today;
      document.getElementById('customEnd').value = today;
    }
    updateTopbarHeightVar();
    return;
  }
  cbar.style.display = 'none';
  updateTopbarHeightVar();
  if (!skipHash) syncUrlHash();
  fetchAndon(true);
}

function applyCustomRange() {
  const s = document.getElementById('customStart').value;
  const e = document.getElementById('customEnd').value || vnTodayStr();
  if (!s) return;
  STATE.mode = 'custom';
  STATE.customStart = s;
  STATE.customEnd = e;
  syncUrlHash();
  fetchAndon(true);
}

function showNotice(msg, kind = 'info') {
  const el = document.getElementById('noticeBar');
  const cd = document.getElementById('refreshCountdown');
  if (el) {
    el.textContent = msg;
    const cls = kind === true || kind === 'err' ? ' err' : (kind === 'ok' ? ' ok' : '');
    el.className = 'notice-bar' + cls;
    el.style.display = 'inline-flex';
  }
  if (cd) cd.style.display = 'none';
}
function hideNotice() {
  const el = document.getElementById('noticeBar');
  const cd = document.getElementById('refreshCountdown');
  if (el) el.style.display = 'none';
  if (cd) cd.style.display = 'inline-flex';
}

function updateRefreshCountdown() {
  const cd = document.getElementById('refreshCountdown');
  if (!cd) return;
  if (STATE.loading) {
    cd.textContent = '↻ Refreshing...';
    return;
  }
  if (document.hidden) {
    cd.textContent = '⏸ Auto-refresh paused';
    return;
  }
  if (!_nextPollAtMs) {
    cd.textContent = '↻ Connecting...';
    return;
  }
  const rem = Math.max(0, Math.ceil((_nextPollAtMs - Date.now()) / 1000));
  cd.innerHTML = `↻ <span class="q-long">Refresh in </span>${rem}s`;
}

// ---------------------------------------------------------------------------
// Navigation: Overview <-> Details <-> Case Dossier
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Direct Deep-Link URL Hash Routing (#week/client_reply/all/IPG-70100)
// ---------------------------------------------------------------------------
function buildDeepLinkHash(opts = {}) {
  const mode = opts.mode || STATE.mode || 'daily';
  const periodPart = (mode === 'custom' && (opts.start || STATE.customStart))
    ? `custom/${opts.start || STATE.customStart}/${opts.end || STATE.customEnd || vnTodayStr()}`
    : mode;
  const view = opts.view !== undefined ? opts.view : STATE.view;
  if (view !== 'details') return `#${periodPart}`;
  const metric = opts.metric || STATE.activeMetric || 'client_reply';
  const bucket = opts.bucket || STATE.activeBucket || 'all';
  const focusKey = opts.focusKey !== undefined ? opts.focusKey : STATE.focusCaseKey;
  return focusKey
    ? `#${periodPart}/${metric}/${bucket}/${encodeURIComponent(focusKey)}`
    : `#${periodPart}/${metric}/${bucket}`;
}

function syncUrlHash(push = false) {
  const nextHash = buildDeepLinkHash();
  if (window.location.hash === nextHash) return;
  try {
    if (push) history.pushState(null, '', nextHash);
    else history.replaceState(null, '', nextHash);
  } catch (_) {
    window.location.hash = nextHash;
  }
}

function parseRouteHash(rawHash = window.location.hash) {
  const clean = String(rawHash || '').replace(/^#\/?/, '').trim();
  if (!clean) return null;
  const parts = clean.split('/').map(s => decodeURIComponent(s));
  let idx = 0;
  let mode = 'daily';
  let customStart = '';
  let customEnd = '';
  if (parts[0] === 'custom' && parts.length >= 3) {
    mode = 'custom';
    customStart = parts[1];
    customEnd = parts[2];
    idx = 3;
  } else if (['daily', 'week', 'month'].includes(parts[0])) {
    mode = parts[0];
    idx = 1;
  } else {
    return null;
  }
  const metric = parts[idx] || null;
  const bucket = parts[idx + 1] || 'all';
  const focusKey = parts[idx + 2] || null;
  return { mode, customStart, customEnd, metric, bucket, focusKey };
}

function applyRouteFromHash(isInitial = false) {
  const r = parseRouteHash();
  if (!r) return false;
  STATE.mode = r.mode;
  if (r.mode === 'custom') {
    STATE.customStart = r.customStart;
    STATE.customEnd = r.customEnd;
    const cs = document.getElementById('customStart');
    const ce = document.getElementById('customEnd');
    if (cs) cs.value = r.customStart;
    if (ce) ce.value = r.customEnd;
    document.getElementById('customBar').style.display = 'block';
  } else {
    document.getElementById('customBar').style.display = 'none';
  }
  document.querySelectorAll('.p-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === r.mode));
  updateTopbarHeightVar();

  if (r.metric && METRIC_CFG[r.metric]) {
    STATE.view = 'details';
    STATE.activeMetric = ['team_dev', 'qs_dev', 'client_dev', 'dev_labels'].includes(r.metric) ? 'quality_deviation' : r.metric;
    STATE.activeBucket = normNoActionBucket(r.bucket || 'all');
    STATE.breakdownFilter = 'all';
    STATE.focusCaseKey = r.focusKey || null;
    STATE.pendingScrollKey = r.focusKey || null;
    document.getElementById('viewOverview').style.display = 'none';
    document.getElementById('viewDetails').style.display = 'block';
  } else {
    STATE.view = 'overview';
    STATE.focusCaseKey = null;
    STATE.pendingScrollKey = null;
    document.getElementById('viewOverview').style.display = 'block';
    document.getElementById('viewDetails').style.display = 'none';
  }
  if (!isInitial) fetchAndon(true);
  return true;
}

function applyPendingDeepLinkScroll() {
  const key = STATE.pendingScrollKey;
  if (!key || !STATE.payload) return;
  const cases = getMetricDataset(STATE.activeMetric);
  const kLow = key.toLowerCase();
  const match = cases.find(c =>
    String(c.case_id || '').toLowerCase() === kLow ||
    String(c.subtask_id || '').toLowerCase() === kLow ||
    String(c.task_id || '').toLowerCase() === kLow
  );
  STATE.pendingScrollKey = null;
  if (!match) return;
  // Ensure bucket includes the target case (fall back to 'all' or its exact bucket if needed)
  const b = getMetricBucketForCase(match, STATE.activeMetric);
  if (b && b !== 'none' && STATE.activeBucket !== 'all' && STATE.activeBucket !== b) {
    STATE.activeBucket = b;
  } else if (b === 'no_action') {
    STATE.activeBucket = b;
  }
  STATE.expandedCases.add(match.case_id);
  renderDetails();
  requestAnimationFrame(() => {
    const el = document.querySelector(`.case-dossier-card[data-cid="${CSS.escape(match.case_id)}"]`);
    if (el) {
      const topH = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h'), 10) || 68;
      const y = el.getBoundingClientRect().top + window.scrollY - topH - 10;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      el.classList.add('is-deep-target');
      setTimeout(() => el.classList.remove('is-deep-target'), 2000);
    }
  });
}

function copyCaseLink(ev, caseId, displayKey) {
  if (ev) ev.stopPropagation();
  const hash = buildDeepLinkHash({ view: 'details', focusKey: displayKey || caseId });
  const fullUrl = `${window.location.origin}${window.location.pathname}${hash}`;
  STATE.focusCaseKey = displayKey || caseId;
  syncUrlHash(false);
  const done = () => {
    showNotice(`🔗 Copied direct link: ${displayKey || caseId}`, 'ok');
    setTimeout(() => hideNotice(), 2400);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(fullUrl).then(done).catch(() => {
      window.prompt('Copy direct link:', fullUrl);
    });
  } else {
    window.prompt('Copy direct link:', fullUrl);
  }
}

function showOverview() {
  STATE.view = 'overview';
  STATE.focusCaseKey = null;
  STATE.breakdownFilter = 'all';
  document.getElementById('viewOverview').style.display = 'block';
  document.getElementById('viewDetails').style.display = 'none';
  updateTopbarDetailsSwap();
  syncUrlHash(true);
}

function openMetricDetails(metricId, bucket = 'all', breakdownKey = 'all') {
  closeCardPeek();
  STATE.view = 'details';
  STATE.activeMetric = metricId;
  STATE.activeBucket = bucket;
  STATE.breakdownFilter = breakdownKey || 'all';
  if (metricId === 'quality_deviation') {
    if (bucket === 'over') { STATE.devTab = 'cases'; STATE.devInspectScope = 'main_dev'; }
    else if (bucket === 'warning') { STATE.devTab = 'cases'; STATE.devInspectScope = 'main_bord'; }
    else if (bucket === 'within') { STATE.devTab = 'cases'; STATE.devInspectScope = 'main_clean'; }
    else if (bucket === 'no_action') { STATE.devTab = 'cases'; STATE.devInspectScope = 'no_action'; }
    else { STATE.devTab = 'all'; STATE.devInspectScope = 'deviations'; }
  }
  STATE.focusCaseKey = null;
  STATE.expandedCases.clear(); // Always open Details in clean Collapse All single-line overview
  document.getElementById('viewOverview').style.display = 'none';
  document.getElementById('viewDetails').style.display = 'block';
  syncUrlHash(true);
  renderDetails();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  updateTopbarDetailsSwap();
}

// ---------------------------------------------------------------------------
// Rendering: Header + Overview Cards (ONLY THE CARDS!)
// ---------------------------------------------------------------------------
function renderAll() {
  if (!STATE.payload) return;
  renderHeader();
  renderOverviewCards();
  if (STATE.view === 'details') {
    renderDetails();
  }
  if (STATE.dossierCaseId) {
    renderDossier();
  }
}

function renderHeader() {
  const p = STATE.payload;
  recordLatestLiveMeta(p, STATE.fetchedAtMs || Date.now());
  const { sync, quota: effQuota, age } = getEffectiveLiveSync();
  const badge = document.getElementById('syncBadge');
  if (sync.error) {
    badge.innerHTML = `<i class="sync-dot err"></i> Sync warning`;
  } else if (age != null) {
    badge.innerHTML = `<i class="sync-dot"></i> Live · ${age}s ago`;
  } else {
    badge.innerHTML = `<i class="sync-dot"></i> Live`;
  }

  // Master Andon light color = smooth gradient of the lowest (worst) compliance %
  const pcts = (p.cards || []).map(c => Number(c.compliance_pct ?? 100));
  const worstPct = pcts.length ? Math.min(...pcts) : 100;
  const worstCol = pctToGradientColor(worstPct);
  const ml = document.getElementById('masterLight');
  ml.className = 'master-light' + (worstPct < 80 ? ' red' : '');
  ml.style.background = worstCol.main;
  ml.style.boxShadow = `0 0 0 4px ${worstCol.soft}, 0 0 14px ${worstCol.glow}`;

  document.getElementById('periodLabel').textContent = p.period?.label || 'Today';
  const totalCases = (p.cases || []).length;
  document.getElementById('periodSummary').textContent =
    `${totalCases} tracked case${totalCases === 1 ? '' : 's'} · Click any card or counter for details`;

  // Update bottom-right Sheet Sync Usage pill (shows actual time used today — NO arbitrary upper cap).
  // Turns SOLID RED ONLY when Google returns a quota error OR auto-sync actually stops (>15m stale / no sync)!
  const qEl = document.getElementById('quotaPill');
  if (qEl) {
    const q = effQuota;
    if (q) {
      const usedMin = Number(q.used_min || 0);
      const runsToday = Number(q.runs_today || 0);
      const errTxt = String(sync.error || '').toLowerCase();
      const hasQuotaErr = /computer time|quota|too many times|limit|exceeded/.test(errTxt);
      const isStaleTrigger = (age == null || age > 900); // No sync recorded OR >15 min since last sync (3 missed 5m cycles)
      const isStopped = hasQuotaErr || isStaleTrigger;

      if (isStopped) {
        qEl.className = 'quota-pill q-critical';
        const reason = hasQuotaErr
          ? 'Google Quota Reached'
          : (age == null ? 'Auto-Sync Offline' : `Auto-Sync Stopped (${Math.floor(age / 60)}m ago)`);
        qEl.textContent = `⛔ ${reason} · Used ${usedMin}m`;
      } else {
        qEl.className = 'quota-pill';
        const lastRunPart = q.last_run_sec != null ? ` · last ${q.last_run_sec}s` : '';
        qEl.innerHTML = `⏱ <span class="q-long">Sync Used: </span>${usedMin}m<span class="q-runs"> (${runsToday} runs${lastRunPart})</span>`;
      }

      qEl.style.display = 'inline-flex';
      const extra = [];
      if (q.urlfetch_calls != null) extra.push(`Jira calls: ${q.urlfetch_calls}`);
      if (q.web_hits != null) extra.push(`Web hits: ${q.web_hits} (${q.ram_cache_rate ?? 100}% RAM)`);
      if (q.max_run_sec != null) extra.push(`Max run: ${q.max_run_sec}s`);
      if (q.lock_busy) extra.push(`Lock busy: ${q.lock_busy}`);
      if (q.errors_count) extra.push(`Errors: ${q.errors_count}`);
      qEl.title = `${q.schedule_label || 'Auto-sync'} · Used ${usedMin}m (${q.used_sec || 0}s) today (${q.date_vn || ''}) · ${runsToday} runs · Last run: ${q.last_run_sec != null ? q.last_run_sec + 's' : '—'} at ${q.last_run_vn || '—'} VN` +
        (extra.length ? ` · ${extra.join(' · ')}` : '') +
        ` · Full logs in Andon_Quota_Log & Andon_Event_Log`;
    } else {
      qEl.style.display = 'none';
    }
  }
}

function buildSingleOverviewCardHtml(card, idx) {
  const isDev = card.group === 'deviation';
  const healthPct = isDev ? Math.max(0, Math.min(100, Number(card.health_score ?? 100))) : Math.max(0, Math.min(100, Number(card.compliance_pct ?? 100)));
  const col = pctToGradientColor(healthPct);
  const isAlarm = isDev ? (Number(card.dev_pct || 0) > 3.0) : (healthPct < 80);
  const isWarnCard = isDev ? (Number(card.dev_pct || 0) > 1.75 && Number(card.dev_pct || 0) <= 3.0) : (healthPct >= 80 && healthPct < 90);
  const slotNum = String(idx + 1).padStart(2, '0');

  let fxStyle = '';
  if (isAlarm) {
    const sev = Math.max(0, Math.min(1, (80 - healthPct) / 60));
    const dur = (2.3 - sev * 1.88).toFixed(2);
    const deg = (0.7 + sev * 1.9).toFixed(2);
    const px  = (0.5 + sev * 1.7).toFixed(2);
    const glowDur = (1.45 - sev * 0.83).toFixed(2);
    const glowBlur = Math.round(18 + sev * 10);
    const glowSpread = Math.round(4 + sev * 5);
    fxStyle = `--wig-dur:${dur}s;--wig-deg:${deg}deg;--wig-x:${px}px;--glow-dur:${glowDur}s;--glow-blur:${glowBlur}px;--glow-spread:${glowSpread}px;`;
  } else if (isWarnCard) {
    const wSev = Math.max(0, Math.min(1, (90 - healthPct) / 10));
    const glowDur = (2.6 - wSev * 0.75).toFixed(2);
    fxStyle = `--glow-dur:${glowDur}s;`;
  }

  const cardStyle = `--c-matte:${col.main};--c-border:${col.border};--c-paper-tint:${col.paperTint};--c-fg:${col.fg};${fxStyle}`;
  const stateCls = `${isAlarm ? 'is-alarm' : (isWarnCard ? 'is-warn-card' : '')} ${isDev ? 'is-dev-card' : ''}`.trim();

  const warnCount = card.warning_count ?? 0;
  const compactSq = s => String(s || '').replace(/\s*([<>≤≥])\s*/g, '$1').trim();
  const shortTarget = String(card.target_label || '')
    .replace(/\s*min\s*\/\s*out/i, 'm/o')
    .replace(/\s*min\b/i, 'm')
    .replace(/\s*before\s*DL/i, ' pre-DL')
    .replace(/\s+/g, ' ').trim();
  const shortSub = String(card.subtitle || '')
    .replace(/^Avg of\s+/i, '')
    .replace(/\s+comments$/i, '')
    .replace(/\s+assessment tables$/i, '')
    .replace(/^Avg per output\s*\(([^)]+)\)/i, '$1')
    .replace(/\s+subtasks$/i, '')
    .trim();
  const isPeekLocked = STATE.peekCardId === card.id;
  const peekCls = isPeekLocked ? 'is-peek-full is-peek-locked' : '';
  const mainPctDisplay = isDev ? `${Number(card.dev_pct || 0).toFixed(1)}%` : `${healthPct}%`;
  const mainPctTip = isDev ? `Company Main Deviation rate: ${card.dev_pct}% (Target < 1.75%)` : `On-time SLA rate: ${healthPct}%`;
  const wipSqLabel = isDev ? 'Open' : 'WIP';
  const hideOngoing = Boolean(card.hide_ongoing || card.id === 'quality_deviation');
  const warnSqLabel = (card.id === 'quality_deviation') ? 'Bord' : ((card.id === 'qs_dev') ? 'Skip' : 'Risk');
  const wipSqHtml = hideOngoing ? '' : `
          <div class="tri-sq sq-wip ${card.ongoing_count === 0 ? 'is-zero' : ''}"
               title="${esc(card.ongoing_label)}: ${card.ongoing_count} case${card.ongoing_count === 1 ? '' : 's'}"
               onclick="event.stopPropagation(); openMetricDetails('${esc(card.id)}', 'ongoing')">
            <b>${card.ongoing_count}</b>
            <span class="sq-lbl">${esc(wipSqLabel)}</span>
          </div>`;

  return `
    <article class="metric-card ${col.fgClass} ${stateCls} ${peekCls}" data-card-id="${esc(card.id)}" style="${cardStyle}" oncontextmenu="return false;">
      <button class="mc-peek-close" type="button" title="Collapse full preview" onclick="event.stopPropagation(); closeCardPeek();">✕</button>
      <div class="kc-left">
        <h2 class="mc-title"><span class="mc-slot">${slotNum}</span> ${esc(card.title)}</h2>
        <div class="kc-pct-row">
          <span class="mc-pct-val" title="${esc(mainPctTip)}">${esc(mainPctDisplay)}</span>
          <span class="mc-target" title="Target ${esc(card.target_label)}">${esc(shortTarget)}</span>
        </div>
      </div>

      <div class="kc-right">
        <div class="kc-avg-row">
          <div class="mc-avg-val" title="${esc(card.subtitle)}">${esc(card.avg_fmt)}</div>
          <div class="mc-avg-sub" title="${esc(card.subtitle)}">${esc(shortSub)}</div>
        </div>

        <div class="tri-tray ${hideOngoing ? 'no-ongoing' : ''}" title="Click any keycap to filter Details view">
          <div class="tri-sq sq-over ${card.over_count === 0 ? 'is-zero' : ''}"
               title="${esc(card.over_label)}: ${card.over_count} case${card.over_count === 1 ? '' : 's'}"
               onclick="event.stopPropagation(); openMetricDetails('${esc(card.id)}', 'over')">
            <b>${card.over_count}</b>
            <span class="sq-lbl">${esc(compactSq(card.over_label))}</span>
          </div>
          <div class="tri-sq sq-warn ${warnCount > 0 ? 'has-active' : 'is-zero'}"
               title="${esc(card.warning_label || 'At Risk')}: ${warnCount} case${warnCount === 1 ? '' : 's'}"
               onclick="event.stopPropagation(); openMetricDetails('${esc(card.id)}', 'warning')">
            <b>${warnCount}</b>
            <span class="sq-lbl">${esc(warnSqLabel)}</span>
          </div>
          <div class="tri-sq sq-ok ${card.within_count === 0 ? 'is-zero' : ''}"
               title="${esc(card.within_label)}: ${card.within_count} case${card.within_count === 1 ? '' : 's'}"
               onclick="event.stopPropagation(); openMetricDetails('${esc(card.id)}', 'within')">
            <b>${card.within_count}</b>
            <span class="sq-lbl">${esc(compactSq(card.within_label))}</span>
          </div>
          ${wipSqHtml}
        </div>
      </div>
    </article>
  `;
}

function chooseBalancedGridLayout(nCards, containerWidth) {
  const n = Math.max(1, Number(nCards || 0));
  const vw = window.innerWidth || containerWidth || 1280;
  if (vw < 768) return { cols: 1, standbyCount: 0 };

  const w = Math.max(480, Number(containerWidth || (Math.min(1440, vw) - 48)));
  const gap = w <= 1240 ? 10 : 12;
  const maxAllowedByCount = (n >= 15 && w >= 1340) ? 5 : 4;
  const minCardW = (n >= 15 && w >= 1340) ? 260 : 275;
  const fitCols = Math.max(2, Math.min(maxAllowedByCount, Math.floor((w + gap) / (minCardW + gap)), n));
  const minTry = Math.max(2, (fitCols >= 4 && n >= 9) ? 3 : fitCols - 1);

  for (let c = fitCols; c >= minTry; c--) {
    if (n % c === 0) return { cols: c, standbyCount: 0 };
  }

  let chosen = fitCols;
  let bestStandby = Infinity;
  for (let c = fitCols; c >= minTry; c--) {
    const need = (c - (n % c)) % c;
    if (need < bestStandby) {
      bestStandby = need;
      chosen = c;
    }
  }
  return { cols: chosen, standbyCount: bestStandby };
}

function buildStandbyCardHtml(slotIdx) {
  const slotNum = String(slotIdx).padStart(2, '0');
  return `
    <article class="metric-card is-standby" title="Reserved slot to keep every row aligned">
      <div class="kc-left">
        <h2 class="mc-title"><span class="mc-slot">${slotNum}</span> Next KPI Slot</h2>
        <div class="kc-pct-row">
          <span class="mc-pct-val">—</span>
          <span class="mc-target">Standby</span>
        </div>
      </div>
      <div class="kc-right">
        <div class="kc-avg-row">
          <div class="mc-avg-val">—</div>
          <div class="mc-avg-sub">Ready</div>
        </div>
        <div class="tri-tray is-standby-tray">
          <div class="tri-sq is-off-sq"><b>—</b></div>
          <div class="tri-sq is-off-sq"><b>—</b></div>
          <div class="tri-sq is-off-sq"><b>—</b></div>
          <div class="tri-sq is-off-sq"><b>—</b></div>
        </div>
      </div>
    </article>`;
}

function normalizePayloadCards(payload) {
  if (!payload || !Array.isArray(payload.cards)) return [];

  // Heal missing/legacy 'Other' client labels on Main Tasks from linked cases/subtasks + normalize hyphenation
  if (Array.isArray(payload.main_cases)) {
    const taskClientFallback = {};
    const canonClient = {};
    const registerCli = (rawCli) => {
      const s = String(rawCli || '').trim();
      if (!s || /^(other|none|nan|null|—|-|unassigned client)$/i.test(s)) return;
      const nk = s.toLowerCase().replace(/[\s\-_]+/g, '');
      if (!canonClient[nk] || s.includes('-')) canonClient[nk] = s;
    };
    payload.main_cases.forEach(m => registerCli(m.client_tag));
    [...(payload.cases || []), ...(payload.subtask_cases || [])].forEach(c => {
      const s = String(c?.client_tag || '').trim();
      if (s && !/^(other|none|nan|null|—|-|unassigned client)$/i.test(s) && c.task_id) {
        if (!taskClientFallback[c.task_id]) taskClientFallback[c.task_id] = s;
      }
    });
    payload.main_cases.forEach(m => {
      const cur = String(m.client_tag || '').trim();
      if (!cur || /^(other|none|nan|null|—|-)$/i.test(cur)) {
        const fb = taskClientFallback[m.task_id];
        if (fb) {
          const nk = fb.toLowerCase().replace(/[\s\-_]+/g, '');
          m.client_tag = canonClient[nk] || (fb.includes(' ') ? fb.replace(/\s+/g, '-') : fb);
        } else {
          m.client_tag = 'Unassigned Client';
        }
      }
    });
  }

  const raw = payload.cards;
  const nonDev = raw.filter(c => !['team_dev', 'qs_dev', 'client_dev', 'dev_labels'].includes(c.id));
  const hasMerged = nonDev.some(c => c.id === 'quality_deviation');
  if (!hasMerged && raw.some(c => c.id === 'client_dev' || c.id === 'team_dev')) {
    const cli = raw.find(c => c.id === 'client_dev') || {};
    nonDev.push({
      id: 'quality_deviation', group: 'deviation', title: 'Company Deviation', target_label: '< 1.75%',
      target_pct: 1.75, dev_pct: cli.dev_pct || 0, health_score: cli.health_score ?? 100,
      compliance_pct: cli.dev_pct || 0, light: cli.light || 'green',
      avg_fmt: cli.avg_fmt || '0/0',
      no_action_count: cli.no_action_count || 0, ongoing_breach: 0
    });
  }

  // Enforce Main Task Assignment counts on Company Deviation card (Red=Dev, Yellow=Borderline, Green=Clean, NO Blue)
  const devCard = nonDev.find(c => c.id === 'quality_deviation');
  if (devCard) {
    if (Array.isArray(payload.main_cases)) {
      let mOver = 0, mWarn = 0, mClean = 0, mNoAct = 0;
      payload.main_cases.forEach(m => {
        const b = normNoActionBucket(m.client_dev_bucket);
        if (b === 'no_action') { mNoAct++; return; }
        if (b === 'over') mOver++;
        else if (b === 'warning') mWarn++;
        else mClean++;
      });
      const mTot = mOver + mWarn + mClean;
      const mPct = mTot > 0 ? Math.round((mOver / mTot) * 1000) / 10 : 0;
      devCard.dev_pct = mPct;
      devCard.compliance_pct = mPct;
      devCard.health_score = devPctToHealth(mPct);
      devCard.light = mPct <= 1.75 ? 'green' : (mPct <= 3.0 ? 'amber' : 'red');
      devCard.avg_fmt = `${mOver}/${mTot}`;
      devCard.over_count = mOver;
      devCard.warning_count = mWarn;
      devCard.within_count = mClean;
      devCard.total_count = mTot;
      devCard.no_action_count = mNoAct;
    }
    devCard.over_label = 'Deviation';
    devCard.warning_label = 'Borderline';
    devCard.within_label = 'Clean';
    devCard.ongoing_label = '';
    devCard.ongoing_count = 0;
    devCard.hide_ongoing = true;
    devCard.subtitle = devCard.warning_count > 0
      ? `Main Assignment · ${devCard.warning_count} borderline`
      : `Main Assignment · ${devCard.total_count || 0} tasks`;
  }

  // Format Card 04 (Send QC2 avg before deadline) & Card 05 (Average QC2 duration) consistently
  const dlCard = nonDev.find(c => c.id === 'qc2_handover');
  if (dlCard) {
    if (dlCard.avg_sec == null && Array.isArray(payload.subtask_cases)) {
      const gaps = payload.subtask_cases
        .filter(x => x.qc2_dl_done && ['over', 'within'].includes(normNoActionBucket(x.qc2_dl_bucket)) && typeof x.qc2_dl_gap_sec === 'number' && !isNaN(x.qc2_dl_gap_sec))
        .map(x => x.qc2_dl_gap_sec);
      if (gaps.length) {
        dlCard.avg_sec = Math.round((gaps.reduce((a, b) => a + b, 0) / gaps.length) * 10) / 10;
      }
    }
    if (dlCard.avg_sec != null) {
      const leadTxt = dlCard.avg_sec >= 0 ? `${fmtSec(dlCard.avg_sec)} before DL` : `Late ${fmtSec(Math.abs(dlCard.avg_sec))}`;
      dlCard.avg_fmt = leadTxt;
      dlCard.subtitle = `Send QC2 average ${leadTxt}`;
    }
  }
  const ctCard = nonDev.find(c => c.id === 'qc2_controller');
  if (ctCard && ctCard.avg_sec != null) {
    const cntTxt = String(ctCard.subtitle || '').replace(/^Average QC2 duration\s*·\s*/i, '');
    ctCard.subtitle = `Average QC2 duration · ${cntTxt}`;
  }
  payload.cards = nonDev;
  return nonDev;
}

function renderOverviewCards() {
  const cards = normalizePayloadCards(STATE.payload);
  const grid = document.getElementById('cardsGrid');
  grid.classList.remove('has-sections');

  const chassisW = grid.parentElement ? (grid.parentElement.clientWidth - 28) : (grid.clientWidth || 1200);
  const layout = chooseBalancedGridLayout(cards.length, chassisW);
  STATE._lastGridSig = `${cards.length}:${layout.cols}:${layout.standbyCount}`;
  grid.style.setProperty('--grid-cols', String(layout.cols));
  grid.classList.toggle('has-9', cards.length >= 7);

  const cardsHtml = cards.map((c, i) => buildSingleOverviewCardHtml(c, i)).join('');
  let standbyHtml = '';
  for (let s = 0; s < layout.standbyCount; s++) {
    standbyHtml += buildStandbyCardHtml(cards.length + s + 1);
  }
  grid.innerHTML = cardsHtml + standbyHtml;

  bindOverviewCardPeekHandlers();
  requestAnimationFrame(fitOverviewAvgTexts);
}

/**
 * Dynamically scales each card's black `.mc-avg-val` text to the largest clean size
 * (up to 19px, down to 9.5px) that fits its exact card width without ANY cropping/ellipsis.
 */
function fitOverviewAvgTexts() {
  const rows = document.querySelectorAll('#cardsGrid .kc-avg-row');
  rows.forEach(row => {
    const valEl = row.querySelector('.mc-avg-val');
    if (!valEl) return;
    const rowW = row.clientWidth;
    if (!rowW || rowW < 20) return; // Hidden on collapsed mobile portrait
    const availW = Math.max(24, rowW - 2);

    const maxPx = row.closest('.is-peek-full') ? 20 : 19;
    const minPx = 9.5;
    valEl.style.fontSize = `${maxPx}px`;
    valEl.style.letterSpacing = '-0.6px';

    let curW = valEl.scrollWidth;
    if (curW > availW) {
      let sz = Math.max(minPx, Math.floor((maxPx * (availW / curW)) * 10) / 10);
      valEl.style.fontSize = `${sz}px`;
      if (sz <= 13) valEl.style.letterSpacing = '-0.4px';
      let guard = 0;
      while (valEl.scrollWidth > availW && sz > minPx && guard < 12) {
        sz = Math.max(minPx, Math.round((sz - 0.5) * 10) / 10);
        valEl.style.fontSize = `${sz}px`;
        guard++;
      }
    }
  });
}

function closeCardPeek() {
  STATE.peekCardId = null;
  document.querySelectorAll('.metric-card.is-peek-full, .metric-card.is-filling').forEach(el => {
    if (el._peekTimer) { clearTimeout(el._peekTimer); el._peekTimer = null; }
    el.classList.remove('is-filling', 'is-peek-full', 'is-peek-locked');
  });
}

let _docPeekOutsideBound = false;
function bindOverviewCardPeekHandlers() {
  const FILL_MS = 1500;
  const HOLD_SUPPRESS_MS = 280;

  if (!_docPeekOutsideBound) {
    _docPeekOutsideBound = true;
    document.addEventListener('pointerdown', (e) => {
      if (!STATE.peekCardId) return;
      const insideCard = e.target.closest('.metric-card[data-card-id]');
      if (!insideCard || insideCard.dataset.cardId !== STATE.peekCardId) {
        closeCardPeek();
      }
    });
  }

  document.querySelectorAll('.metric-card[data-card-id]').forEach(cardEl => {
    const cardId = cardEl.dataset.cardId;
    let downAt = 0;
    let downX = 0;
    let downY = 0;
    let isHolding = false;
    let suppressClickUntil = 0;

    const clearTimer = () => {
      if (cardEl._peekTimer) {
        clearTimeout(cardEl._peekTimer);
        cardEl._peekTimer = null;
      }
    };

    const startFill = (lockOnComplete) => {
      clearTimer();
      if (cardEl.classList.contains('is-peek-full')) return;
      cardEl.classList.remove('is-filling');
      void cardEl.offsetWidth; // Restart 3s linear sweep cleanly
      cardEl.classList.add('is-filling');
      cardEl._peekTimer = setTimeout(() => {
        cardEl._peekTimer = null;
        cardEl.classList.remove('is-filling');
        cardEl.classList.add('is-peek-full');
        requestAnimationFrame(fitOverviewAvgTexts);
        if (lockOnComplete) {
          STATE.peekCardId = cardId;
          cardEl.classList.add('is-peek-locked');
          suppressClickUntil = Date.now() + 700;
        }
      }, FILL_MS);
    };

    const cancelFill = (collapseUnlocked) => {
      clearTimer();
      cardEl.classList.remove('is-filling');
      if (collapseUnlocked && !cardEl.classList.contains('is-peek-locked')) {
        cardEl.classList.remove('is-peek-full');
      }
    };

    const hasHiddenCardInfo = () => window.matchMedia('(max-width: 599px)').matches;

    // Hover fill ONLY when card has hidden info (compact mobile/narrow view)
    cardEl.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse' || !hasHiddenCardInfo()) return;
      startFill(false);
    });
    cardEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      isHolding = false;
      cancelFill(true);
    });

    // Touch hold OR Mouse hold: 3s fill ONLY when card has hidden info (compact view)
    cardEl.addEventListener('pointerdown', (e) => {
      if (!hasHiddenCardInfo()) return;
      if (e.target.closest('.tri-sq') || e.target.closest('.mc-peek-close')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      isHolding = true;
      downAt = Date.now();
      downX = e.clientX;
      downY = e.clientY;
      // Close any other locked peek card first
      if (STATE.peekCardId && STATE.peekCardId !== cardId) closeCardPeek();
      startFill(true);
    });

    cardEl.addEventListener('pointermove', (e) => {
      if (!isHolding) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 14) {
        isHolding = false;
        suppressClickUntil = Date.now() + 400;
        cancelFill(true);
      }
    });

    const onRelease = () => {
      if (!isHolding) return;
      isHolding = false;
      const heldMs = Date.now() - downAt;
      if (heldMs >= HOLD_SUPPRESS_MS || cardEl.classList.contains('is-peek-locked')) {
        // Hold-and-release MUST NOT navigate into Details tab
        suppressClickUntil = Date.now() + 500;
      }
      if (!cardEl.classList.contains('is-peek-locked')) {
        cancelFill(true);
      }
    };
    cardEl.addEventListener('pointerup', onRelease);
    cardEl.addEventListener('pointercancel', () => {
      isHolding = false;
      cancelFill(true);
    });

    cardEl.addEventListener('click', (e) => {
      if (e.target.closest('.tri-sq') || e.target.closest('.mc-peek-close')) return;
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (cardEl.classList.contains('is-peek-locked')) {
        // Already peeking full card -> tapping card body collapses cleanly instead of leaving
        closeCardPeek();
        return;
      }
      openMetricDetails(cardId, 'all');
    });
  });
}

// ---------------------------------------------------------------------------
// Rendering: Details Interface
// ---------------------------------------------------------------------------
function getMetricBucketForCase(c, metricId) {
  if (metricId === 'quality_deviation') {
    const isSub = c && c.team_dev_bucket !== undefined && c.client_dev_bucket === undefined;
    return normNoActionBucket(isSub ? c.qs_dev_bucket : c.client_dev_bucket);
  }
  const cfg = METRIC_CFG[metricId];
  return cfg ? normNoActionBucket(c[cfg.bKey]) : 'none';
}

function getCardNoActionCount(card) {
  if (!card) return 0;
  if (card.no_action_count != null) return card.no_action_count;
  if (card.no_reply_count != null) return card.no_reply_count;
  if (card.no_need_assessment_count != null) return card.no_need_assessment_count;
  return 0;
}

function renderDetailsBreakdown(card) {
  const box = document.getElementById('detailsBreakdown');
  if (!box) return;
  if (card && card.id === 'qc2_controller') {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  const rows = Array.isArray(card.breakdown) ? card.breakdown : [];
  if (!rows.length) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  const bdType = card.breakdown_type || 'group';
  const titleMap = { team: 'Teams (VN):', qs: 'Quality Controllers (VN):', client: 'Clients (VN):', label: 'Deviation Labels (VN):' };
  const topRows = rows.slice(0, 24);
  const pillsHtml = topRows.map(r => {
    const isAct = STATE.breakdownFilter === r.key;
    let badgeTxt = '';
    let cls = '';
    if (bdType === 'team' && card.group === 'deviation') {
      badgeTxt = `${r.label} ${r.dev}/${r.total} (${r.rate}%)`;
      cls = r.rate > 3.0 ? 'is-bad' : (r.rate > 1.75 ? 'is-warn' : '');
    } else if (bdType === 'qs' && card.group === 'deviation') {
      badgeTxt = `${r.label} (${r.team || '?'}) · ${r.dev}/${r.total} (${r.rate}%)${r.skipped ? ' · ' + r.skipped + ' skip' : ''}`;
      cls = r.rate > 3.0 ? 'is-bad' : (r.rate > 1.75 || r.skipped > 0 ? 'is-warn' : '');
    } else if (card.id === 'qc2_handover') {
      badgeTxt = `${r.label} · ${r.bad} late/${r.total}`;
      cls = r.bad > 0 ? 'is-bad' : (r.warn > 0 ? 'is-warn' : '');
    } else if (card.id === 'qc2_controller') {
      badgeTxt = `${r.label} · ${r.avg_fmt} (${r.total})${r.bad ? ' · ' + r.bad + ' >30m' : ''}${r.skipped ? ' · ' + r.skipped + ' skip' : ''}`;
      cls = r.bad > 0 ? 'is-bad' : (r.skipped > 0 ? 'is-warn' : '');
    } else if (bdType === 'client') {
      badgeTxt = `${r.label} ${r.dev}/${r.total} (${r.rate}%)`;
      cls = r.dev > 0 ? 'is-bad' : '';
    } else {
      badgeTxt = `${r.label} (${r.dev})`;
      cls = r.dev > 0 ? 'is-bad' : '';
    }
    return `<button class="bd-pill ${cls} ${isAct ? 'active' : ''}" type="button" data-bd="${esc(r.key)}" onclick="STATE.breakdownFilter=(STATE.breakdownFilter===this.dataset.bd?'all':this.dataset.bd); renderDetails();">${esc(badgeTxt)}</button>`;
  }).join('');

  box.style.display = 'flex';
  box.innerHTML = `
    <span class="bd-title">${esc(titleMap[bdType] || 'Breakdown:')}</span>
    <button class="bd-pill ${STATE.breakdownFilter === 'all' ? 'active' : ''}" type="button" onclick="STATE.breakdownFilter='all'; renderDetails();">All (${rows.length})</button>
    ${pillsHtml}
  `;
}

// ===========================================================================
// AI56 QUALITY DEVIATION MULTI-TABLE ENGINE (CARD 06 · UNIFIED VN TIME)
// ===========================================================================
function vnDayBoundsToOsloJql(startVn, endVn) {
  const fmtOslo = (isoStr) => {
    try {
      const dt = new Date(isoStr);
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Oslo',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(dt);
      const m = {};
      parts.forEach(p => { m[p.type] = p.value; });
      const hh = m.hour === '24' ? '00' : m.hour;
      return `${m.year}-${m.month}-${m.day} ${hh}:${m.minute}`;
    } catch (e) {
      return `${isoStr.slice(0, 10)} 00:00`;
    }
  };
  return {
    sStr: fmtOslo(`${startVn}T00:00:00+07:00`),
    eStr: fmtOslo(`${endVn}T23:59:59+07:00`)
  };
}

function buildMainJqlUrl(sVn, eVn, opts = {}) {
  if (Array.isArray(opts.keys) && opts.keys.length) {
    const kList = opts.keys.slice(0, 80).map(k => `"${String(k).replace(/"/g, '')}"`).join(', ');
    return `${JIRA_BASE_URL}/issues/?jql=${encodeURIComponent(`key in (${kList})`)}`;
  }
  const { sStr, eStr } = vnDayBoundsToOsloJql(sVn, eVn);
  let jql = `created >= "${sStr}" and created <= "${eStr}" and type = Assignment`;
  if (opts.devOnly !== false) jql += ' and "Assessment point[Checkboxes]" in ("Deviation")';
  if (opts.label) {
    jql += ` and labels in ("${String(opts.label).replace(/"/g, '')}")`;
  } else if (opts.client) {
    const clean = String(opts.client).trim().replace(/"/g, '');
    const hy = clean.replace(/ /g, '-');
    const sp = clean.replace(/-/g, ' ');
    const lSet = Array.from(new Set([clean, hy, sp])).map(x => `"${x}"`).join(', ');
    jql += ` and ("Client TAG[Short text]" ~ "${clean}" or "Client[Labels]" in (${lSet}))`;
  }
  return `${JIRA_BASE_URL}/issues/?jql=${encodeURIComponent(jql)}`;
}

/**
 * Groups [name, count] entries into distinct descending frequency tiers so
 * ALL tied items at the same count are displayed together (up to maxTiers ranks).
 */
function groupTopTies(countMap, maxTiers = 5) {
  const entries = Object.entries(countMap || {}).filter(([, n]) => n > 0);
  entries.sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  const tiers = [];
  for (const [name, cnt] of entries) {
    const last = tiers[tiers.length - 1];
    if (last && last.count === cnt) {
      last.items.push(name);
    } else {
      if (tiers.length >= maxTiers) break;
      tiers.push({ count: cnt, items: [name] });
    }
  }
  return tiers;
}

function buildSubtaskJqlUrl(sVn, eVn, opts = {}) {
  const { sStr, eStr } = vnDayBoundsToOsloJql(sVn, eVn);
  const roster = STATE.payload?.dev_roster || { teams: {}, qss: {} };
  const cppClause = opts.isCppOnly ? ' and "CPP[Dropdown]" in (-1, -2, -3, -4)' : '';
  const members = (opts.team && opts.team !== 'Total') ? (roster.teams?.[opts.team] || []) : [];
  const qcs = (opts.qs && opts.qs !== 'Total') ? (roster.qss?.[opts.qs] || [opts.qs]) : [];

  let jql = '';
  if (qcs.length) {
    const qcList = qcs.map(q => `"${String(q).replace(/"/g, '\"')}"`).join(', ');
    const opClause = members.length
      ? ` and "Responsible Operator ..  [User Picker (single user)]" in (${members.map(m => `"${String(m).replace(/"/g, '\"')}"`).join(', ')})`
      : '';
    jql = `created >= "${sStr}" and created <= "${eStr}" and project = "Internal Production" and "Quality Controller[User Picker (single user)]" in (${qcList})${cppClause}${opClause}`;
  } else if (members.length) {
    const mList = members.map(m => `"${String(m).replace(/"/g, '\"')}"`).join(', ');
    jql = `created >= "${sStr}" and created <= "${eStr}" and project = "Internal Production" and "Quality Controller[User Picker (single user)]" IS NOT EMPTY${cppClause} and "Responsible Operator ..  [User Picker (single user)]" in (${mList})`;
  } else {
    jql = `created >= "${sStr}" and created <= "${eStr}" and project = "Internal Production" and "Quality Controller[User Picker (single user)]" IS NOT EMPTY and "Responsible Operator ..  [User Picker (single user)]" IS NOT EMPTY${cppClause}`;
  }
  return `${JIRA_BASE_URL}/issues/?jql=${encodeURIComponent(jql)}`;
}

function addDaysVnStr(ymd, delta) {
  const p = ymd.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + delta));
  return d.toISOString().slice(0, 10);
}

function fmtDdMm(ymd) {
  return `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
}

function computeDevPeriodSlices(period) {
  const s = period?.start || vnTodayStr();
  const e = period?.end || s;
  if (s === e) {
    return [{ key: 'p0', label: `Day (${fmtDdMm(s)} VN)`, start: s, end: e, isTotal: true }];
  }
  const days = Math.round((new Date(e + 'T00:00:00Z') - new Date(s + 'T00:00:00Z')) / 86400000) + 1;
  const cols = [];
  if (days <= 7) {
    let cur = s;
    let idx = 1;
    while (cur <= e && idx <= 7) {
      cols.push({ key: 'd' + idx, label: fmtDdMm(cur), start: cur, end: cur });
      cur = addDaysVnStr(cur, 1);
      idx++;
    }
    cols.push({ key: 'tot', label: `Total (${fmtDdMm(s)}-${fmtDdMm(e)})`, start: s, end: e, isTotal: true });
    return cols;
  }
  // Week-bucket columns (W1..Wn + Total) like AI56
  let cur = s;
  let wIdx = 1;
  while (cur <= e && wIdx <= 6) {
    let wEnd = addDaysVnStr(cur, 6);
    if (wEnd > e) wEnd = e;
    cols.push({ key: 'w' + wIdx, label: `W${wIdx} (${fmtDdMm(cur)}-${fmtDdMm(wEnd)})`, start: cur, end: wEnd });
    cur = addDaysVnStr(wEnd, 1);
    wIdx++;
  }
  cols.push({ key: 'tot', label: `Total (${fmtDdMm(s)}-${fmtDdMm(e)})`, start: s, end: e, isTotal: true });
  return cols;
}

function renderQualityDeviationView(card) {
  const shell = document.getElementById('devTablesShell');
  const mainCases = (STATE.payload?.main_cases || []).filter(c => normNoActionBucket(c.client_dev_bucket) !== 'no_action');
  const subCases = (STATE.payload?.subtask_cases || []).filter(c =>
    normNoActionBucket(c.qs_dev_bucket) !== 'none' && normNoActionBucket(c.qs_dev_bucket) !== 'no_action'
  );
  const subTeamAll = (STATE.payload?.subtask_cases || []).filter(c =>
    normNoActionBucket(c.team_dev_bucket) !== 'none' && normNoActionBucket(c.team_dev_bucket) !== 'no_action'
  );
  const subForMatrices = subCases.length ? subCases : subTeamAll;

  const period = STATE.payload?.period || { start: vnTodayStr(), end: vnTodayStr() };
  const slices = computeDevPeriodSlices(period);

  const mainDevTot = mainCases.filter(c => c.client_dev_bucket === 'over').length;
  const mainTot = mainCases.length;
  const mainRate = mainTot > 0 ? (mainDevTot / mainTot * 100) : 0;
  const mainPassed = mainRate <= 1.75;

  const subDevTot = subForMatrices.filter(c => c.is_cpp_dev).length;
  const subTot = subForMatrices.length;
  const subRate = subTot > 0 ? (subDevTot / subTot * 100) : 0;
  const noActCnt = (STATE.payload?.main_cases || []).filter(c => normNoActionBucket(c.client_dev_bucket) === 'no_action').length
                 + (STATE.payload?.subtask_cases || []).filter(c => normNoActionBucket(c.team_dev_bucket) === 'no_action' || normNoActionBucket(c.qs_dev_bucket) === 'no_action').length;

  const activeTab = STATE.devTab || 'all';
  const showSec = (key) => activeTab === 'all' || activeTab === key;

  // --- TABLE 0: Main Task Deviation Rate ---
  let t0Html = '';
  if (showSec('t0')) {
    const heads = slices.map(s => `<th>${esc(s.label)}</th>`).join('');
    const rowRateCells = slices.map(sl => {
      const subM = mainCases.filter(c => c.created_date_vn >= sl.start && c.created_date_vn <= sl.end);
      const tot = subM.length;
      const dev = subM.filter(c => c.client_dev_bucket === 'over').length;
      if (!tot) return `<td class="td-center">-</td>`;
      const r = (dev / tot) * 100;
      const urlDev = buildMainJqlUrl(sl.start, sl.end, { devOnly: true });
      const urlTot = buildMainJqlUrl(sl.start, sl.end, { devOnly: false });
      return `<td class="td-center ${r > 1.75 ? 'cell-high-dev' : ''}">
        <a href="${esc(urlDev)}" target="_blank" rel="noopener" class="jira-cell-link" title="Open ${dev} Deviation tasks in Jira">${r.toFixed(1)}% (${dev}</a>/<a href="${esc(urlTot)}" target="_blank" rel="noopener" class="jira-cell-link" title="Open all ${tot} Main tasks in Jira">${tot})</a>
      </td>`;
    }).join('');
    const rowTargetCells = slices.map(sl => {
      const subM = mainCases.filter(c => c.created_date_vn >= sl.start && c.created_date_vn <= sl.end);
      const tot = subM.length;
      const dev = subM.filter(c => c.client_dev_bucket === 'over').length;
      if (!tot) return `<td class="td-center">-</td>`;
      const ok = ((dev / tot) * 100) <= 1.75;
      return `<td class="td-center"><span class="${ok ? 'badge-pass' : 'badge-fail'}">${ok ? 'Passed' : 'Failed'}</span></td>`;
    }).join('');
    t0Html = `
      <div class="dev-tbl-card">
        <div class="dev-tbl-head">
          <h3 class="dev-tbl-title">Table 0: Main Task Deviation Rate (% Deviation Rate)</h3>
          <span class="dev-tbl-desc">Dataset: Main Task (<code>type = Assignment</code>, VN Created) · Click numbers to view tasks in Jira</span>
        </div>
        <div class="dev-tbl-scroll">
          <table class="dev-tbl">
            <thead><tr><th class="th-left">Metric</th>${heads}</tr></thead>
            <tbody>
              <tr><td class="td-left"><b>Deviation Rate (%)</b></td>${rowRateCells}</tr>
              <tr><td class="td-left"><b>Compare with Target (&lt; 1.75%)</b></td>${rowTargetCells}</tr>
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // --- TABLE 1: Top Main Task Deviations by Label (all ties listed per rank) ---
  let t1Html = '';
  if (showSec('t1')) {
    const topsBySlice = slices.map(sl => {
      const devs = mainCases.filter(c => c.created_date_vn >= sl.start && c.created_date_vn <= sl.end && c.client_dev_bucket === 'over');
      const cnt = {};
      devs.forEach(c => {
        (c.labels_arr || []).forEach(l => {
          const cl = String(l || '').trim();
          if (cl && !EXCLUDED_DEV_LABELS.has(cl.toLowerCase())) cnt[cl] = (cnt[cl] || 0) + 1;
        });
      });
      return groupTopTies(cnt, 5);
    });
    const maxR = Math.max(3, ...topsBySlice.map(a => a.length));
    let rowsHtml = '';
    for (let r = 0; r < maxR; r++) {
      const cells = slices.map((sl, si) => {
        const tier = topsBySlice[si][r];
        if (!tier) return `<td class="td-center">-</td>`;
        const links = tier.items.map(lbl => {
          const url = buildMainJqlUrl(sl.start, sl.end, { devOnly: true, label: lbl });
          return `<a href="${esc(url)}" target="_blank" rel="noopener" class="jira-cell-link" title="Open ${lbl} (${tier.count}) in Jira">${esc(lbl)} (${tier.count})</a>`;
        }).join('');
        return `<td class="td-center"><div class="dev-cell-list">${links}</div></td>`;
      }).join('');
      rowsHtml += `<tr><td class="td-left"><b>#${r + 1}</b></td>${cells}</tr>`;
    }
    t1Html = `
      <div class="dev-tbl-card">
        <div class="dev-tbl-head">
          <h3 class="dev-tbl-title">Table 1: Top Main Task Quality Deviations by Label</h3>
          <span class="dev-tbl-desc">Dataset: Main Task (<code>type = Assignment</code>, Deviation · excludes operational tags · ties listed together)</span>
        </div>
        <div class="dev-tbl-scroll">
          <table class="dev-tbl">
            <thead><tr><th class="th-left">Rank</th>${slices.map(s => `<th>${esc(s.label)}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>`;
  }

  // --- TABLE 2: Top Main Task Deviations by Client (all ties listed per rank) ---
  let t2Html = '';
  if (showSec('t2')) {
    const topsBySlice = slices.map(sl => {
      const devs = mainCases.filter(c => c.created_date_vn >= sl.start && c.created_date_vn <= sl.end && c.client_dev_bucket === 'over');
      const cnt = {};
      const keysByCli = {};
      devs.forEach(c => {
        const cli = c.client_tag || 'Unassigned Client';
        cnt[cli] = (cnt[cli] || 0) + 1;
        if (!keysByCli[cli]) keysByCli[cli] = [];
        keysByCli[cli].push(c.task_id);
      });
      return { tiers: groupTopTies(cnt, 5), keysByCli };
    });
    const maxR = Math.max(3, ...topsBySlice.map(a => a.tiers.length));
    let rowsHtml = '';
    for (let r = 0; r < maxR; r++) {
      const cells = slices.map((sl, si) => {
        const pack = topsBySlice[si];
        const tier = pack.tiers[r];
        if (!tier) return `<td class="td-center">-</td>`;
        const links = tier.items.map(cli => {
          const isUn = cli === 'Unassigned Client';
          const cliKeys = pack.keysByCli[cli] || [];
          const url = isUn
            ? buildMainJqlUrl(sl.start, sl.end, { keys: cliKeys })
            : buildMainJqlUrl(sl.start, sl.end, { devOnly: true, client: cli });
          const tip = isUn
            ? `No Client TAG on ${cliKeys.join(', ')} — click to open in Jira`
            : `Open ${cli} (${tier.count}) in Jira`;
          return `<a href="${esc(url)}" target="_blank" rel="noopener" class="jira-cell-link" title="${esc(tip)}">${esc(cli)} (${tier.count})</a>`;
        }).join('');
        return `<td class="td-center"><div class="dev-cell-list">${links}</div></td>`;
      }).join('');
      rowsHtml += `<tr><td class="td-left"><b>#${r + 1}</b></td>${cells}</tr>`;
    }
    t2Html = `
      <div class="dev-tbl-card">
        <div class="dev-tbl-head">
          <h3 class="dev-tbl-title">Table 2: Top Main Task Quality Deviations by Client</h3>
          <span class="dev-tbl-desc">Dataset: Main Task (<code>type = Assignment</code>, Client TAG / Client Label · ties listed together)</span>
        </div>
        <div class="dev-tbl-scroll">
          <table class="dev-tbl">
            <thead><tr><th class="th-left">Rank</th>${slices.map(s => `<th>${esc(s.label)}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>`;
  }

  // Team list (AI56 REPORT_TEAMS + Other if non-zero)
  const teamsList = [...REPORT_TEAMS];
  if (subForMatrices.some(c => (c.team || 'Other') === 'Other')) teamsList.push('Other');

  // --- TABLE 3: Sub-task Team Quality Matrix (% Deviation Rate per Team) ---
  let t3Html = '';
  if (showSec('t3')) {
    const rowsHtml = teamsList.map(tm => {
      const cells = slices.map(sl => {
        const grp = subForMatrices.filter(c => (c.team || 'Other') === tm && c.created_date_vn >= sl.start && c.created_date_vn <= sl.end);
        if (!grp.length) return `<td class="td-center">-</td>`;
        const devs = grp.filter(c => c.is_cpp_dev).length;
        const rate = (devs / grp.length) * 100;
        const url = buildSubtaskJqlUrl(sl.start, sl.end, { team: tm, isCppOnly: true });
        return `<td class="td-center ${rate > 1.5 ? 'cell-high-dev' : ''}">
          <a href="${esc(url)}" target="_blank" rel="noopener" class="jira-cell-link" title="${tm}: ${devs}/${grp.length} CPP<0 in Jira">${rate.toFixed(1)}%</a>
        </td>`;
      }).join('');
      return `<tr><td class="td-left"><b>${esc(tm)}</b></td>${cells}</tr>`;
    }).join('');
    t3Html = `
      <div class="dev-tbl-card">
        <div class="dev-tbl-head">
          <h3 class="dev-tbl-title">Table 3: Sub-task Team Quality Matrix (% Deviation Rate per Team)</h3>
          <span class="dev-tbl-desc">Dataset: Sub-task (<code>project = "Internal Production"</code>, QC &amp; Operator present, <code>CPP &lt; 0</code>) · Red &gt; 1.5%</span>
        </div>
        <div class="dev-tbl-scroll">
          <table class="dev-tbl">
            <thead><tr><th class="th-left">Team</th>${slices.map(s => `<th>${esc(s.label)}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>`;
  }

  // --- TABLE 5: Sub-task Team Performance Matrix (CPP <0 & Tasks) ---
  let t5Html = '';
  if (showSec('t5')) {
    const thCols = slices.map(s => `<th>${esc(s.label)} CPP (&lt;0)</th><th>${esc(s.label)} Tasks</th>`).join('');
    const rowsHtml = teamsList.map(tm => {
      const cells = slices.map(sl => {
        const grp = subForMatrices.filter(c => (c.team || 'Other') === tm && c.created_date_vn >= sl.start && c.created_date_vn <= sl.end);
        const devs = grp.filter(c => c.is_cpp_dev).length;
        const urlCpp = buildSubtaskJqlUrl(sl.start, sl.end, { team: tm, isCppOnly: true });
        const urlAll = buildSubtaskJqlUrl(sl.start, sl.end, { team: tm, isCppOnly: false });
        return `
          <td class="td-center ${devs > 0 ? 'cell-high-dev' : ''}"><a href="${esc(urlCpp)}" target="_blank" rel="noopener" class="jira-cell-link">${devs}</a></td>
          <td class="td-center"><a href="${esc(urlAll)}" target="_blank" rel="noopener" class="jira-cell-link">${grp.length}</a></td>`;
      }).join('');
      return `<tr><td class="td-left"><b>${esc(tm)}</b></td>${cells}</tr>`;
    }).join('');
    const totCells = slices.map(sl => {
      const grp = subForMatrices.filter(c => c.created_date_vn >= sl.start && c.created_date_vn <= sl.end);
      const devs = grp.filter(c => c.is_cpp_dev).length;
      const urlCpp = buildSubtaskJqlUrl(sl.start, sl.end, { team: 'Total', isCppOnly: true });
      const urlAll = buildSubtaskJqlUrl(sl.start, sl.end, { team: 'Total', isCppOnly: false });
      return `
        <td class="td-center"><a href="${esc(urlCpp)}" target="_blank" rel="noopener" class="jira-cell-link">${devs}</a></td>
        <td class="td-center"><a href="${esc(urlAll)}" target="_blank" rel="noopener" class="jira-cell-link">${grp.length}</a></td>`;
    }).join('');
    t5Html = `
      <div class="dev-tbl-card">
        <div class="dev-tbl-head">
          <h3 class="dev-tbl-title">Table 5: Sub-task Team Performance Matrix (CPP Deviations &amp; Task Counts)</h3>
          <span class="dev-tbl-desc">Dataset: Sub-task (<code>project = IN</code>, <code>CPP &lt; 0</code> &amp; Total Tasks per Team)</span>
        </div>
        <div class="dev-tbl-scroll">
          <table class="dev-tbl">
            <thead><tr><th class="th-left">Team</th>${thCols}</tr></thead>
            <tbody>${rowsHtml}<tr class="row-total"><td class="td-left">Total</td>${totCells}</tr></tbody>
          </table>
        </div>
      </div>`;
  }

  // --- TABLE 6: QS Performance Matrix (Team + Quality Controller) ---
  let t6Html = '';
  if (showSec('t6')) {
    const qsTeams = REPORT_TEAMS.filter(t => t !== 'PM');
    const thCols = slices.map(s => `<th>${esc(s.label)} CPP</th><th>${esc(s.label)} Tasks</th><th>${esc(s.label)} Dev %</th>`).join('') + `<th>Skip (&lt;12s)</th>`;
    const qsPairsMap = {};
    subCases.forEach(c => {
      const tm = c.team || 'Other';
      const qs = c.quality_controller || 'Unassigned';
      if (qs === 'Unassigned' || tm === 'PM') return;
      const pk = `${tm}::${qs}`;
      if (!qsPairsMap[pk]) qsPairsMap[pk] = { team: tm, qs, total: 0, dev: 0, skipped: 0 };
      qsPairsMap[pk].total++;
      if (c.is_cpp_dev) qsPairsMap[pk].dev++;
      if (c.qc2_skipped_12s) qsPairsMap[pk].skipped++;
    });
    const qsRows = Object.values(qsPairsMap).sort((a, b) => {
      const ia = qsTeams.indexOf(a.team); const ib = qsTeams.indexOf(b.team);
      const tCmp = (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return tCmp || (b.dev - a.dev) || (b.total - a.total) || a.qs.localeCompare(b.qs);
    });
    const bodyRows = qsRows.map(r => {
      const cells = slices.map(sl => {
        const grp = subCases.filter(c => (c.team || 'Other') === r.team && (c.quality_controller || 'Unassigned') === r.qs && c.created_date_vn >= sl.start && c.created_date_vn <= sl.end);
        const devs = grp.filter(c => c.is_cpp_dev).length;
        const rate = grp.length > 0 ? (devs / grp.length * 100) : null;
        const urlCpp = buildSubtaskJqlUrl(sl.start, sl.end, { team: r.team, qs: r.qs, isCppOnly: true });
        const urlAll = buildSubtaskJqlUrl(sl.start, sl.end, { team: r.team, qs: r.qs, isCppOnly: false });
        return `
          <td class="td-center"><a href="${esc(urlCpp)}" target="_blank" rel="noopener" class="jira-cell-link">${devs}</a></td>
          <td class="td-center"><a href="${esc(urlAll)}" target="_blank" rel="noopener" class="jira-cell-link">${grp.length}</a></td>
          <td class="td-center ${rate !== null && rate > 1.5 ? 'cell-high-dev' : ''}">${rate !== null ? rate.toFixed(1) + '%' : '0.0%'}</td>`;
      }).join('');
      return `<tr><td class="td-left"><b>${esc(r.team)}</b></td><td class="td-left">${esc(r.qs)}</td>${cells}<td class="td-center">${r.skipped || 0}</td></tr>`;
    }).join('');
    t6Html = `
      <div class="dev-tbl-card">
        <div class="dev-tbl-head">
          <h3 class="dev-tbl-title">Table 6: QS Performance (Sub-task Quality Control Breakdown by Team)</h3>
          <span class="dev-tbl-desc">Dataset: Sub-task (<code>project = IN</code>, by Team &amp; Quality Controller) · Red &gt; 1.5%</span>
        </div>
        <div class="dev-tbl-scroll">
          <table class="dev-tbl">
            <thead><tr><th class="th-left">Team</th><th class="th-left">QS</th>${thCols}</tr></thead>
            <tbody>${bodyRows || '<tr><td colspan="20" class="td-center">No QS records in this period.</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
  }

  // --- Compute Live Tied #1 Top Deviation Drivers across current period ---
  const pStart = period.start || vnTodayStr();
  const pEnd = period.end || pStart;
  const mainDevsPeriod = mainCases.filter(c => c.client_dev_bucket === 'over');
  const mainBordTot = mainCases.filter(c => c.client_dev_bucket === 'warning').length;

  const lblCntMap = {};
  const cliCntMap = {};
  const cliKeysMap = {};
  mainDevsPeriod.forEach(c => {
    (c.labels_arr || []).forEach(l => {
      const cl = String(l || '').trim();
      if (cl && !EXCLUDED_DEV_LABELS.has(cl.toLowerCase())) lblCntMap[cl] = (lblCntMap[cl] || 0) + 1;
    });
    const cli = c.client_tag || 'Unassigned Client';
    cliCntMap[cli] = (cliCntMap[cli] || 0) + 1;
    if (!cliKeysMap[cli]) cliKeysMap[cli] = [];
    cliKeysMap[cli].push(c.task_id);
  });

  const topLblTier = groupTopTies(lblCntMap, 1)[0];
  const topLabelHtml = topLblTier
    ? topLblTier.items.map(lbl => `<a href="${esc(buildMainJqlUrl(pStart, pEnd, { devOnly: true, label: lbl }))}" target="_blank" rel="noopener" class="jira-cell-link">${esc(lbl)} (${topLblTier.count})</a>`).join(', ')
    : 'None (0)';

  const topCliTier = groupTopTies(cliCntMap, 1)[0];
  const topClientHtml = topCliTier
    ? topCliTier.items.map(cli => {
        const isUn = cli === 'Unassigned Client';
        const url = isUn
          ? buildMainJqlUrl(pStart, pEnd, { keys: cliKeysMap[cli] || [] })
          : buildMainJqlUrl(pStart, pEnd, { devOnly: true, client: cli });
        return `<a href="${esc(url)}" target="_blank" rel="noopener" class="jira-cell-link" title="${isUn ? 'No Client TAG on ' + (cliKeysMap[cli] || []).join(', ') : esc(cli)}">${esc(cli)} (${topCliTier.count})</a>`;
      }).join(', ')
    : 'None (0)';

  const teamStats = {};
  subForMatrices.forEach(c => {
    const tm = c.team || 'Other';
    if (!teamStats[tm]) teamStats[tm] = { team: tm, dev: 0, total: 0 };
    teamStats[tm].total++;
    if (c.is_cpp_dev) teamStats[tm].dev++;
  });
  const devTeamsList = Object.values(teamStats).filter(t => t.dev > 0).map(t => ({
    ...t,
    rate: t.total > 0 ? Math.round((t.dev / t.total) * 1000) / 10 : 0
  })).sort((a, b) => (b.rate - a.rate) || (b.dev - a.dev));
  const maxTeamRate = devTeamsList.length ? devTeamsList[0].rate : 0;
  const topTeams = devTeamsList.filter(t => t.rate === maxTeamRate);
  const topTeamHtml = topTeams.length
    ? topTeams.map(t => `<a href="${esc(buildSubtaskJqlUrl(pStart, pEnd, { team: t.team, isCppOnly: true }))}" target="_blank" rel="noopener" class="jira-cell-link">${esc(t.team)} (${t.rate.toFixed(1)}% · ${t.dev}/${t.total})</a>`).join(', ')
    : 'None (0%)';

  const qsStatsMap = {};
  subCases.forEach(c => {
    const tm = c.team || 'Other';
    const qs = c.quality_controller || 'Unassigned';
    if (qs === 'Unassigned' || tm === 'PM') return;
    const pk = `${tm}::${qs}`;
    if (!qsStatsMap[pk]) qsStatsMap[pk] = { team: tm, qs, dev: 0, total: 0 };
    qsStatsMap[pk].total++;
    if (c.is_cpp_dev) qsStatsMap[pk].dev++;
  });
  const devQssList = Object.values(qsStatsMap).filter(q => q.dev > 0).map(q => ({
    ...q,
    rate: q.total > 0 ? Math.round((q.dev / q.total) * 1000) / 10 : 0
  })).sort((a, b) => (b.dev - a.dev) || (b.rate - a.rate));
  const maxQsDev = devQssList.length ? devQssList[0].dev : 0;
  const topQss = devQssList.filter(q => q.dev === maxQsDev);
  const topQsHtml = topQss.length
    ? topQss.map(q => `<a href="${esc(buildSubtaskJqlUrl(pStart, pEnd, { team: q.team, qs: q.qs, isCppOnly: true }))}" target="_blank" rel="noopener" class="jira-cell-link">${esc(q.qs)} [${esc(q.team)}] (${q.dev}/${q.total} · ${q.rate.toFixed(1)}%)</a>`).join(', ')
    : 'None (0)';

  const tabs = [
    ['all', '📊 All Tables'],
    ['t0', 'T0: Main Rate'],
    ['t1', 'T1: Top Labels'],
    ['t2', 'T2: Top Clients'],
    ['t3', 'T3: Team %'],
    ['t5', 'T5: Team Matrix'],
    ['t6', 'T6: QS Performance'],
    ['cases', `🔍 Case Inspector (${mainDevTot + subDevTot})`],
  ];
  const inspScopes = [
    ['deviations', `All Deviations (${mainDevTot + subDevTot})`],
    ['main_dev', `Main Task Dev (${mainDevTot})`],
    ['main_bord', `Main Borderline (${mainBordTot})`],
    ['main_clean', `Main Clean (${Math.max(0, mainTot - mainDevTot - mainBordTot)})`],
    ['sub_dev', `Subtask CPP<0 (${subDevTot})`],
    ['no_action', `No Action (${noActCnt})`],
    ['all', `All Tracked (${mainTot + subTot})`],
  ];

  shell.style.display = 'flex';
  shell.innerHTML = `
    <div class="dev-kpi-strip">
      <div class="dev-kpi-box ${mainPassed ? 'is-green' : (mainRate <= 3.0 ? 'is-amber' : 'is-red')}">
        <div class="dev-kpi-lbl">Company Main Task Deviation (Target &lt; 1.75%)</div>
        <div class="dev-kpi-val">${mainRate.toFixed(1)}% <span class="${mainPassed ? 'badge-pass' : 'badge-fail'}">${mainPassed ? 'Passed' : 'Failed'}</span></div>
        <div class="dev-kpi-sub">${mainDevTot} Deviation · ${mainBordTot} Borderline · ${Math.max(0, mainTot - mainDevTot - mainBordTot)} Clean (${mainTot} Assignment)</div>
      </div>
      <div class="dev-kpi-box ${subRate <= 1.75 ? 'is-green' : (subRate <= 3.0 ? 'is-amber' : 'is-red')}">
        <div class="dev-kpi-lbl">Sub-task CPP &lt; 0 Rate (Internal Production)</div>
        <div class="dev-kpi-val">${subRate.toFixed(1)}%</div>
        <div class="dev-kpi-sub">${subDevTot} CPP&lt;0 / ${subTot} QC&apos;d Subtasks (VN)</div>
      </div>
      <div class="dev-kpi-box is-drivers">
        <div class="dev-kpi-lbl">Top Deviation Drivers (${esc(period.label || 'VN')} · All #1 Ties Shown)</div>
        <div class="dev-drv-grid">
          <div class="dev-drv-row"><span class="dev-drv-lbl">Top Label:</span> <span>${topLabelHtml}</span></div>
          <div class="dev-drv-row"><span class="dev-drv-lbl">Top Deviation Team:</span> <span>${topTeamHtml}</span></div>
          <div class="dev-drv-row"><span class="dev-drv-lbl">Top Deviation Quality Controller:</span> <span>${topQsHtml}</span></div>
          <div class="dev-drv-row"><span class="dev-drv-lbl">Top Deviation Client:</span> <span>${topClientHtml}</span></div>
        </div>
      </div>
    </div>

    <div class="dev-nav-tabs">
      ${tabs.map(([k, lbl]) => `<button class="dev-tab-btn ${activeTab === k ? 'active' : ''}" type="button" onclick="STATE.devTab='${k}'; renderDetails();">${esc(lbl)}</button>`).join('')}
    </div>

    ${t0Html}${t1Html}${t2Html}${t3Html}${t5Html}${t6Html}

    <div class="dev-inspector-bar" id="devInspectorAnchor">
      <span class="dev-inspector-title">Case Inspector &amp; Right-Click &ldquo;No Action&rdquo; Archive:</span>
      <div style="display:flex;flex-wrap:wrap;gap:5px;">
        ${inspScopes.map(([k, lbl]) => `<button class="dev-tab-btn ${STATE.devInspectScope === k ? 'active' : ''}" type="button" onclick="STATE.devInspectScope='${k}'; renderDetails();">${esc(lbl)}</button>`).join('')}
      </div>
    </div>
  `;
}

function renderDetails() {
  const cards = normalizePayloadCards(STATE.payload);
  const card = cards.find(x => x.id === STATE.activeMetric) || cards[0];
  if (!card) return;
  STATE.activeBucket = normNoActionBucket(STATE.activeBucket || 'all');

  const isDev = card.group === 'deviation';
  document.getElementById('detailsTitle').textContent = card.title;
  let subHdrTxt = '';
  if (card.id === 'qc2_handover') {
    subHdrTxt = `Target ${card.target_label} · Send QC2 average ${card.avg_fmt} · ${STATE.payload.period?.label || ''} · Right-click any case for No Action`;
  } else if (card.id === 'qc2_controller') {
    subHdrTxt = `Target ${card.target_label} · Average QC2 duration ${card.avg_fmt} · ${STATE.payload.period?.label || ''} · Right-click any case for No Action`;
  } else if (isDev) {
    subHdrTxt = `Company Target ${card.target_label} · Main Deviation: ${Number(card.dev_pct || 0).toFixed(1)}% (${card.avg_fmt}) · ${STATE.payload.period?.label || ''} · Click any number to open in Jira`;
  } else {
    subHdrTxt = `Target ${card.target_label} · Average: ${card.avg_fmt} · ${STATE.payload.period?.label || ''} · Right-click any case for No Action`;
  }
  document.getElementById('detailsSub').textContent = subHdrTxt;

  const ct = document.getElementById('crumbTitle');
  const ca = document.getElementById('crumbAvg');
  if (ct) ct.textContent = card.title;
  if (ca) ca.textContent = isDev ? `${Number(card.dev_pct || 0).toFixed(1)}% (${card.avg_fmt})` : card.avg_fmt;

  const toolbar = document.querySelector('.details-toolbar');
  const devShell = document.getElementById('devTablesShell');
  const bdBox = document.getElementById('detailsBreakdown');

  if (card.id === 'quality_deviation') {
    if (bdBox) bdBox.style.display = 'none';
    if (toolbar) {
      document.getElementById('bucketPills').innerHTML = '';
    }
    if (devShell) renderQualityDeviationView(card);
    renderDetailsList();
    return;
  }

  if (devShell) { devShell.style.display = 'none'; devShell.innerHTML = ''; }
  const compactLbl = s => String(s || '').replace(/\s*([<>≤≥])\s*/g, '$1').trim();
  const pills = [
    { key: 'all', label: `All (${card.total_count})`, title: `All tracked cases (${card.total_count})`, cls: '' },
    { key: 'over', label: `${compactLbl(card.over_label)} (${card.over_count})`, title: `${card.over_label}`, cls: 'b-over' },
    { key: 'warning', label: `⚠️ ${card.id === 'qs_dev' ? 'Skip/Rej' : 'Risk'} (${card.warning_count || 0})`, title: `${card.warning_label || 'At Risk'}`, cls: 'b-warn' + ((card.warning_count || 0) > 0 ? ' has-risk' : '') },
    { key: 'within', label: `${compactLbl(card.within_label)} (${card.within_count})`, title: `${card.within_label}`, cls: 'b-within' },
    { key: 'ongoing', label: `${isDev ? 'Open' : 'WIP'} (${card.ongoing_count})`, title: `${card.ongoing_label || 'On-going'}`, cls: 'b-ongoing' },
    {
      key: 'no_action',
      label: `No Action (${getCardNoActionCount(card)})`,
      title: `Archived / excluded edge cases (saved in Andon_No_Action DB). Right-click any case to move or restore.`,
      cls: 'b-muted',
    },
  ];
  document.getElementById('bucketPills').innerHTML = pills.map(p => `
    <button class="b-pill ${p.cls} ${STATE.activeBucket === p.key ? 'active' : ''}"
            title="${esc(p.title)}"
            onclick="STATE.activeBucket='${p.key}'; STATE.focusCaseKey=null; syncUrlHash(); renderDetails();">
      ${esc(p.label)}
    </button>
  `).join('');

  renderDetailsBreakdown(card);
  renderDetailsList();
}

const IMG_PREVIEW_CACHE = new Map(); // cacheKey -> { data_uri, content_url, thumb_url }
const JIRA_BASE_URL = 'https://kolbiss.jira.com';
let _imgHideTimer = null;

function openImgPreview(pillEl, asModal = false) {
  if (!pillEl) return;
  if (_imgHideTimer) { clearTimeout(_imgHideTimer); _imgHideTimer = null; }
  const pop = document.getElementById('imgPreviewPop');
  const bg = document.getElementById('imgPreviewBackdrop');
  if (!pop) return;

  const issue = pillEl.dataset.issue || '';
  const file = pillEl.dataset.file || 'image';
  const attId = pillEl.dataset.attId || '';
  const directContent = attId ? `${JIRA_BASE_URL}/rest/api/3/attachment/content/${attId}` : `${JIRA_BASE_URL}/browse/${issue}`;
  const directThumb = attId ? `${JIRA_BASE_URL}/rest/api/3/attachment/thumbnail/${attId}` : '';

  pop.className = 'img-preview-pop' + (asModal ? ' is-modal' : '');
  pop.style.display = 'flex';
  if (bg) bg.style.display = asModal ? 'block' : 'none';

  if (!asModal) {
    const r = pillEl.getBoundingClientRect();
    const popW = Math.min(460, window.innerWidth - 24);
    let left = r.left;
    if (left + popW > window.innerWidth - 12) left = Math.max(12, window.innerWidth - popW - 12);
    let top = r.bottom + 8;
    if (top + 280 > window.innerHeight - 44 && r.top > 240) {
      top = Math.max(12, r.top - 300);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  const renderPopHtml = (imgSrc, openUrl, statusMsg) => {
    const mediaHtml = imgSrc
      ? `<img src="${esc(imgSrc)}" alt="${esc(file)}" referrerpolicy="no-referrer" onerror="window._onHotlinkImgErr && window._onHotlinkImgErr(this)">`
      : `<div class="img-prev-status">${statusMsg || '↻ Loading Jira image preview...'}</div>`;
    pop.innerHTML = `
      <div class="img-prev-head">
        <span class="img-prev-name" title="${esc(file)}">🖼 ${esc(file)}</span>
        <div class="img-prev-actions">
          <a class="img-prev-open" href="${esc(openUrl || directContent)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Jira ↗</a>
          ${asModal ? `<button class="img-prev-close" type="button" onclick="closeImgPreview()">✕</button>` : ''}
        </div>
      </div>
      <div class="img-prev-body">${mediaHtml}</div>
    `;
  };

  const cacheKey = attId ? `id:${attId}` : `if:${issue}|${file.toLowerCase()}`;
  const cached = IMG_PREVIEW_CACHE.get(cacheKey);
  if (cached && cached.data_uri) {
    renderPopHtml(cached.data_uri, cached.content_url || directContent);
    return;
  }

  const loadViaGas = async () => {
    if (!GAS_URL) {
      renderPopHtml(null, directContent, `Direct preview requires Jira login.<br>Click <b>Jira ↗</b> above to view.`);
      return;
    }
    try {
      const q = new URLSearchParams({ action: 'img' });
      if (attId) q.set('id', attId);
      if (issue) q.set('issue', issue);
      if (file) q.set('file', file);
      const res = await fetch(`${GAS_URL}?${q.toString()}`);
      const d = await res.json();
      if (d && d.ok && d.data_uri) {
        IMG_PREVIEW_CACHE.set(cacheKey, d);
        if (pop.style.display !== 'none') renderPopHtml(d.data_uri, d.content_url || directContent);
      } else {
        const u = (d && d.content_url) || directContent;
        if (pop.style.display !== 'none') {
          renderPopHtml(null, u, `${d && d.too_large ? 'Image is large (>900KB).' : 'Preview unavailable.'}<br>Click <b>Jira ↗</b> above to open full resolution.`);
        }
      }
    } catch (_) {
      if (pop.style.display !== 'none') {
        renderPopHtml(null, directContent, `Could not load preview.<br>Click <b>Jira ↗</b> above to open.`);
      }
    }
  };

  // Try direct Jira hotlink FIRST if we have the attachment id; seamlessly fall back to GAS RAM thumbnail if blocked by Jira login/cookies
  if (directThumb) {
    window._onHotlinkImgErr = (imgEl) => {
      if (imgEl.dataset.fallbackTried) return;
      imgEl.dataset.fallbackTried = '1';
      renderPopHtml(null, directContent, '↻ Loading Jira preview...');
      loadViaGas();
    };
    renderPopHtml(directThumb, directContent);
  } else {
    renderPopHtml(null, directContent, '↻ Loading Jira preview...');
    loadViaGas();
  }
}

function closeImgPreview() {
  if (_imgHideTimer) { clearTimeout(_imgHideTimer); _imgHideTimer = null; }
  const pop = document.getElementById('imgPreviewPop');
  const bg = document.getElementById('imgPreviewBackdrop');
  if (pop) pop.style.display = 'none';
  if (bg) bg.style.display = 'none';
}

function bindImageAttachmentPreviewEvents() {
  let activeHoldTimer = null;
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const pill = e.target.closest('.img-att-pill');
    if (pill) {
      openImgPreview(pill, false);
    } else if (e.target.closest('#imgPreviewPop')) {
      if (_imgHideTimer) { clearTimeout(_imgHideTimer); _imgHideTimer = null; }
    }
  });
  document.addEventListener('pointerout', (e) => {
    if (e.pointerType !== 'mouse') return;
    const pop = document.getElementById('imgPreviewPop');
    if (!pop || pop.style.display === 'none' || pop.classList.contains('is-modal')) return;
    const fromPill = e.target.closest('.img-att-pill');
    const fromPop = e.target.closest('#imgPreviewPop');
    if (fromPill || fromPop) {
      const rel = e.relatedTarget;
      if (rel && (rel.closest('.img-att-pill') || rel.closest('#imgPreviewPop'))) return;
      _imgHideTimer = setTimeout(() => closeImgPreview(), 180);
    }
  });
  document.addEventListener('pointerdown', (e) => {
    const pill = e.target.closest('.img-att-pill');
    if (!pill || e.pointerType === 'mouse') return;
    if (activeHoldTimer) clearTimeout(activeHoldTimer);
    activeHoldTimer = setTimeout(() => {
      activeHoldTimer = null;
      openImgPreview(pill, true);
    }, 260);
  });
  document.addEventListener('pointerup', () => {
    if (activeHoldTimer) { clearTimeout(activeHoldTimer); activeHoldTimer = null; }
  });
  document.addEventListener('pointercancel', () => {
    if (activeHoldTimer) { clearTimeout(activeHoldTimer); activeHoldTimer = null; }
  });
  document.addEventListener('click', (e) => {
    const pill = e.target.closest('.img-att-pill');
    if (!pill) return;
    e.preventDefault();
    e.stopPropagation();
    openImgPreview(pill, true);
  });
}

/**
 * Exact Jira Rich Comment Formatter (matches report_generator.py + Jira visual structure):
 *   - Converts Markdown tables (| ... |) into styled .comment-assessment-table HTML tables
 *   - Converts [Title](URL) & bare URLs into Dropbox / Jira / Web link pills
 *   - Preserves **bold**, <br> inside table cells, @mentions as purple chips, and interactive [Attached Image: ...] hover/hold previews
 */
function formatRichJiraBody(body, issueKey = '') {
  if (!body) return '';
  const holders = [];
  const hold = (htmlStr) => {
    const idx = holders.length;
    holders.push(htmlStr);
    return `___PH_${idx}___`;
  };

  const makeLinkPill = (url, title) => {
    const uLow = url.toLowerCase();
    const isDb = uLow.includes('dropbox.com');
    const isJira = uLow.includes('jira');
    const cls = isDb ? 'dropbox-pill' : (isJira ? 'jira-pill' : 'web-pill');
    const ico = isDb ? '📦' : (isJira ? '🎫' : '🔗');
    const lbl = title || (isDb ? 'Dropbox Link' : (isJira ? 'Jira Link' : (url.length > 36 ? url.slice(0, 36) + '…' : url)));
    return hold(`<a href="${esc(url)}" target="_blank" rel="noopener" class="comment-link-pill ${cls}" onclick="event.stopPropagation()">${ico} ${esc(lbl)} ↗</a>`);
  };

  // 1. Markdown links [Title](URL)
  let text = String(body).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => makeLinkPill(u.trim(), t.trim()));

  // 2. [Attached Image: filename|id] (or comma-separated list of images) -> interactive hover/hold preview chips
  text = text.replace(/\[Attached Image:\s*([^\]]+)\]/g, (_, rawList) => {
    const items = String(rawList).split(',').map(s => s.trim()).filter(Boolean);
    const chips = items.map(item => {
      const parts = item.split('|');
      const fname = (parts[0] || 'image').trim();
      const attId = (parts[1] || '').trim();
      return `<span class="img-att-pill" data-issue="${esc(issueKey)}" data-file="${esc(fname)}" data-att-id="${esc(attId)}" title="Hover or hold/tap to preview ${esc(fname)}">🖼 ${esc(fname)}</span>`;
    }).join(' ');
    return hold(chips);
  });

  // 3. Remaining bare URLs
  text = text.replace(/(https?:\/\/[^\s<>"')]+)/g, (u) => makeLinkPill(u.trim(), ''));

  // 4. Markdown tables (including Jira Assessment Steps tables & any other ADF table)
  text = text.replace(/(?:^[ \t]*\|[^\n]+\|[ \t]*(?:\r?\n|$)){2,}/gm, (rawTbl) => {
    const lines = rawTbl.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return rawTbl;
    const splitRow = (ln) => ln.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    const headers = splitRow(lines[0]);
    const isSep = /^\|[\s\-:|]+\|$/.test(lines[1]);
    const dataLines = isSep ? lines.slice(2) : lines.slice(1);

    const fmtCell = (rawCell) => {
      // Allow <br> inside table cells (emitted by parse_adf) while safely escaping everything else
      let c = rawCell.replace(/<br\s*\/?>/gi, '\n').replace(/&#124;/g, '|');
      c = esc(c);
      c = c.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      c = c.replace(/\n/g, '<br>');
      return c;
    };

    const headHtml = headers.map(h => `<th>${fmtCell(h)}</th>`).join('');
    const bodyHtml = dataLines.map(ln => {
      const cells = splitRow(ln);
      while (cells.length < headers.length) cells.push('');
      return '<tr>' + cells.slice(0, headers.length).map(c => `<td>${fmtCell(c)}</td>`).join('') + '</tr>';
    }).join('');

    return hold(`<div class="comment-table-wrapper"><table class="comment-assessment-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`);
  });

  // 5. Escape all remaining plain text safely
  text = esc(text);

  // 6. Render **bold** marks from Jira ADF
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // 7. Highlight @mentions (e.g. @Wa- ... or @C - ...) as clean readable chips
  text = text.replace(/(@[A-Za-z0-9][A-Za-z0-9._\-\s()/*]{1,42}?)(?=\s{2,}|<br>|\n|,|$)/g, '<span class="mention-chip">$1</span>');

  // 8. Bold common Jira structured labels at start of lines (My assessment:, Deviation:, ET:, Labels:, Action:)
  text = text.replace(/(^|\n)(\s*(?:My assessment|Assessment|Deviation|Borderline|Amendment|Action|Communication|Quantity|Estimated fixing time|ET|Labels?|Comment|Client’s comment|Client's comment|Note to COO|Dear\b[^:\n]*):)/gi, '$1<strong>$2</strong>');

  // 9. Line breaks
  text = text.replace(/\n/g, '<br>');

  // 10. Restore placeholders (2 passes so link pills inside table cells resolve too)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < holders.length; i++) {
      text = text.split(`___PH_${i}___`).join(holders[i]);
    }
  }
  return `<div class="jira-rich-body">${text}</div>`;
}

function toggleDetailRow(caseId, displayKey = '') {
  if (STATE.expandedCases.has(caseId)) {
    STATE.expandedCases.delete(caseId);
    if (STATE.focusCaseKey === displayKey || STATE.focusCaseKey === caseId) {
      STATE.focusCaseKey = null;
      syncUrlHash(false);
    }
  } else {
    STATE.expandedCases.add(caseId);
    STATE.focusCaseKey = displayKey || caseId;
    syncUrlHash(false);
  }
  renderDetailsList();
}

function expandAllDetailRows() {
  getFilteredCases().forEach(c => STATE.expandedCases.add(c.case_id));
  renderDetailsList();
}

function collapseAllDetailRows() {
  STATE.expandedCases.clear();
  renderDetailsList();
}

function shortVnStamp(ts) {
  // '2026-12-12 14:38:22' -> '12-12 14:38'
  if (!ts) return '—';
  const s = String(ts).trim();
  return s.length >= 16 ? s.slice(5, 16) : s;
}

function getFilteredCases() {
  const metric = STATE.activeMetric;
  const cases = getMetricDataset(metric);
  const q = (document.getElementById('detailSearch')?.value || '').trim().toLowerCase();
  const bucket = STATE.activeBucket;
  const bd = STATE.breakdownFilter || 'all';

  if (metric === 'quality_deviation') {
    const sc = STATE.devInspectScope || 'deviations';
    const filtered = cases.filter(c => {
      const isSub = c && c.team_dev_bucket !== undefined && c.client_dev_bucket === undefined;
      const b = normNoActionBucket(isSub ? c.qs_dev_bucket : c.client_dev_bucket);
      if (b === 'none') return false;
      if (sc === 'no_action') { if (b !== 'no_action') return false; }
      else if (b === 'no_action') return false;
      else if (sc === 'main_dev') { if (isSub || b !== 'over') return false; }
      else if (sc === 'main_bord') { if (isSub || b !== 'warning') return false; }
      else if (sc === 'main_clean') { if (isSub || b === 'over' || b === 'warning') return false; }
      else if (sc === 'sub_dev') { if (!isSub || !c.is_cpp_dev) return false; }
      else if (sc === 'deviations') { if (!((!isSub && b === 'over') || (isSub && c.is_cpp_dev))) return false; }
      if (q) {
        const hay = `${c.task_id} ${c.subtask_id || ''} ${c.client_tag || ''} ${c.summary || ''} ${c.team || ''} ${c.operator || ''} ${c.quality_controller || ''} ${c.labels || ''} ${c.assessment_points || ''} ${c.client_comment_snippet || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => String(b.created_vn || b.created_date_vn || '').localeCompare(String(a.created_vn || a.created_date_vn || '')));
    return filtered;
  }

  const cfg = METRIC_CFG[metric];
  const filtered = cases.filter(c => {
    const b = getMetricBucketForCase(c, metric);
    if (b === 'none') return false;
    if (bucket === 'all' && b === 'no_action') return false;
    if (bucket !== 'all' && b !== bucket) return false;

    if (bd !== 'all') {
      if (metric === 'qc2_handover' || metric === 'team_dev') {
        if ((c.team || 'Other') !== bd) return false;
      } else if (metric === 'qc2_controller' || metric === 'qs_dev') {
        if ((c.quality_controller || 'Unassigned') !== bd) return false;
      } else if (metric === 'client_dev') {
        if ((c.client_tag || 'Other') !== bd) return false;
      } else if (metric === 'dev_labels') {
        const lbls = (c.labels_arr && c.labels_arr.length) ? c.labels_arr : ['(No Label)'];
        if (!lbls.includes(bd)) return false;
      }
    }

    if (q) {
      const noteTxt = cfg ? (c[cfg.nKey] || '') : '';
      const hay = `${c.task_id} ${c.subtask_id} ${c.client_tag} ${c.summary || ''} ${c.team || ''} ${c.operator || ''} ${c.quality_controller || ''} ${c.labels || ''} ${c.assessment_points || ''} ${c.client_comment_snippet || ''} ${c.qs_author || ''} ${noteTxt}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const ba = getMetricBucketForCase(a, metric);
    const bb = getMetricBucketForCase(b, metric);
    const isDevSort = ['team_dev', 'qs_dev', 'client_dev', 'dev_labels'].includes(metric);
    const rank = isDevSort
      ? { over: 0, warning: 1, ongoing: 2, within: 3, no_action: 4 }
      : { warning: 0, ongoing: 1, over: 2, within: 3, no_action: 4 };
    if ((rank[ba] ?? 9) !== (rank[bb] ?? 9)) return (rank[ba] ?? 9) - (rank[bb] ?? 9);
    const tA = a.client_comment_utc || a.created_vn || '';
    const tB = b.client_comment_utc || b.created_vn || '';
    return String(tB).localeCompare(String(tA));
  });
  return filtered;
}

function buildNoActionBannerHtml(c, metricId, defaultTitle, defaultDesc) {
  const cfg = resolveCaseCfg(c, metricId);
  const noteField = cfg ? c[cfg.nKey] : '';
  const atField = cfg ? c[cfg.aKey] : '';
  const reasonField = metricId === 'client_reply' ? (c.reply_no_action_reason || c.no_reply_reason) : (cfg ? c[cfg.rKey] : '');
  const prevFmt = cfg ? c[cfg.pbKey] ? (c[cfg.pfKey] || '') : '' : '';
  const isManual = reasonField === 'manual';
  const title = isManual ? '🚫 Moved to No Action (Human Edge-Case Archive)' : defaultTitle;
  const noteHtml = noteField ? `<div><span class="noact-note-tag">📝 Note: <b>${esc(noteField)}</b></span></div>` : '';
  const metaBits = [];
  if (prevFmt) metaBits.push(`Before archive: <b>${esc(prevFmt)}</b>`);
  if (atField) metaBits.push(`Marked: <b>VN ${esc(atField)}</b>`);
  const restoreBtn = isManual
    ? `<button class="noact-restore-btn" type="button" onclick="event.stopPropagation(); submitCaseNoAction('${esc(c.case_id)}', '${metricId}', 'restore')">↩️ Restore to Active SLA</button>`
    : '';
  return `
    <div class="apc-reply-card" style="margin-top:0;background:#f5f3ec;border-color:#d5d0c5;border-left-color:#78716c;">
      <strong style="color:#44403c;font-size:13.5px;">${title}</strong>
      <div style="font-size:12.5px;color:var(--text-2);margin-top:6px;">
        ${defaultDesc}
        ${metaBits.length ? `<div style="margin-top:4px;font-size:11.5px;color:var(--muted);">${metaBits.join(' · ')}</div>` : ''}
      </div>
      ${noteHtml}
      ${restoreBtn}
    </div>`;
}

function renderClientReplyCard(c, lv, isCollapsed, idx) {
  const rb = normNoActionBucket(c.reply_bucket);
  const isNoAction = rb === 'no_action';
  const reason = c.reply_no_action_reason || c.no_reply_reason || '';
  const isLive = !c.c_reply_done && !isNoAction && rb !== 'none';
  const rLag = isNoAction ? 'lag-gray'
             : rb === 'over' ? 'lag-red'
             : rb === 'warning' ? 'lag-amber'
             : rb === 'ongoing' ? 'lag-blue' : 'lag-green';
  const sev = isNoAction ? 'sev-gray'
            : rb === 'over' ? 'sev-red'
            : rb === 'warning' ? 'sev-amber'
            : rb === 'ongoing' ? 'sev-blue' : 'sev-green';
  const badgePrefix = rb === 'warning' ? '⚠️ Risk'
                    : (rb === 'over' ? (isLive ? '🔴 &gt;30m' : '&gt;30m')
                    : (rb === 'ongoing' ? 'WIP' : '≤30m'));

  const clientHtml = (c.client_comments || []).length
    ? c.client_comments.map((cc, idx) => `
        <div class="client-msg-card">
          <div class="author-banner">
            <span class="author-name">👤 ${esc(cc.author)}${c.client_comments.length > 1 ? ` · #${idx + 1}` : ''}</span>
            <span class="author-time">Norway ${esc(cc.created_oslo)} · VN ${esc(cc.created_vn)}</span>
          </div>
          ${formatRichJiraBody(cc.body, c.task_id)}
        </div>`).join('')
    : `<div class="client-msg-card">${formatRichJiraBody(c.client_comment_snippet || '—', c.task_id)}</div>`;

  const autoNoActTitle = reason === 'no_subtask_20m'
    ? '📋 No Action — No Assessment Subtask Within 20m (Excluded from SLA)'
    : '📋 No Action — Closed Without COO Reply (Excluded from SLA)';
  const autoNoActDesc = reason === 'manual'
    ? `Saved in <b>Andon_No_Action</b> for future standardization (excluded from Reply SLA &amp; Avg).` +
      (c.c_reply_done ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #d5d0c5;">${formatRichJiraBody(c.c_reply_body, c.task_id)}</div>` : '')
    : (reason === 'no_subtask_20m'
        ? `Task Status: <b>${esc(c.status)}</b> · Client Comment: <b>VN ${esc(c.client_comment_vn)}</b><br>` +
          (c.no_reply_rechecked
            ? '✓ Re-checked after 90 minutes — no reply or assessment subtask created; stays in No Action.'
            : '⏳ Scheduled for 1× automatic Jira re-check after 90 minutes to ensure nothing was missed.')
        : `Task Status: <b>${esc(c.status)}</b> · Client Comment: <b>VN ${esc(c.client_comment_vn)}</b><br>Recorded here for future review and standardization.`);

  const replyHtml = isNoAction
    ? buildNoActionBannerHtml(c, 'client_reply', autoNoActTitle, autoNoActDesc)
    : c.c_reply_done
      ? `<div class="apc-reply-card" style="margin-top:0;">
           <div class="author-banner" style="border-bottom-color:#bbf7d0;">
             <span class="author-name" style="color:var(--green);">✉️ ${esc(c.c_reply_author)}</span>
             <span class="author-time">Norway ${esc(c.c_reply_oslo)} · VN ${esc(c.c_reply_vn)}</span>
           </div>
           ${formatRichJiraBody(c.c_reply_body, c.task_id)}
         </div>`
      : `<div class="apc-reply-card waiting" style="margin-top:0;">
         <strong style="color:var(--amber);font-size:13.5px;">⏳ Waiting for APC Reply to Client</strong>
         <div style="font-size:12.5px;color:var(--text-2);margin-top:6px;">
           Client Comment Time: <b>Norway ${esc(c.client_comment_oslo)} · VN ${esc(c.client_comment_vn)}</b><br>
           Live Elapsed: <b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="reply">${fmtSec(lv.replySec)}</b> (SOP Target &lt; 30m)
         </div>
       </div>`;

  const noActPillLbl = reason === 'manual' ? 'No Action · Manual' : (reason === 'no_subtask_20m' ? 'No Action (&gt;20m)' : 'No Action');
  const rightPillHtml = isNoAction
    ? `<span class="lag-pill lag-gray" title="${esc(c.reply_no_action_note || 'Excluded from SLA')}">${noActPillLbl}</span>`
    : `<span class="lag-pill ${rLag}">${badgePrefix}: <b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="reply">${fmtSec(lv.replySec)}</b>${isLive ? ' ⏱' : ''}</span>`;

  return `
    <article class="case-dossier-card ${sev} ${isCollapsed ? 'is-collapsed' : 'is-expanded'}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(c.task_id)}')">
        <div class="cdc-head-left">
          <span class="cdc-idx-badge">#${idx}</span>
          <a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open Main Task ${esc(c.task_id)} in Jira">📋 ${esc(c.task_id)} ↗</a>
          <span class="cdc-client-name" title="${esc(c.client_tag)}">${esc(c.client_tag)}</span>
          <span class="cdc-inline-time" title="Client Comment (VN): ${esc(c.client_comment_vn || '—')}${c.c_reply_done ? ' → Reply (VN): ' + esc(c.c_reply_vn) : ''}">VN ${esc(shortVnStamp(c.client_comment_vn))}${c.c_reply_done ? ` → ${esc(shortVnStamp(c.c_reply_vn))}` : (isNoAction ? ` · ${esc(c.status)}` : ' → waiting')}</span>
          <span class="cdc-inline-snip" title="${esc(c.client_comment_snippet || '')}">${esc(c.client_comment_snippet || '')}</span>
        </div>
        <div class="cdc-head-right">
          ${rightPillHtml}
          <button class="row-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(c.task_id)}')" title="Copy direct link to ${esc(c.task_id)}">🔗</button>
          <button class="row-btn" onclick="event.stopPropagation(); openDossier('${esc(c.case_id)}')" title="View all comments">💬 ${c.all_comments_count != null ? c.all_comments_count : (c.all_comments || []).length}</button>
          <button class="row-btn" onclick="event.stopPropagation(); toggleDetailRow('${esc(c.case_id)}', '${esc(c.task_id)}')">${isCollapsed ? '▼' : '▲'}</button>
        </div>
      </div>

      ${isCollapsed ? '' : `
      <div class="cdc-body">
        <div class="cdc-grid cdc-grid-even">
          <div class="cdc-pane">
            <div class="cdc-pane-bar client-bar">
              <div class="cdc-pane-title">
                <span>👤 Client Comment</span>
                <a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(c.task_id)} ↗</a>
              </div>
              <span class="author-time">Norway ${esc(c.client_comment_oslo || '—')}</span>
            </div>
            <div class="cdc-pane-content">${clientHtml}</div>
          </div>

          <div class="cdc-pane">
            <div class="cdc-pane-bar qs-bar">
              <div class="cdc-pane-title"><span>✉️ APC Reply to Client</span></div>
              <span class="author-time">${c.c_reply_done ? 'Norway ' + esc(c.c_reply_oslo) : (isNoAction ? 'No Action' : 'Waiting...')}</span>
            </div>
            <div class="cdc-pane-content">${replyHtml}</div>
          </div>
        </div>
      </div>`}
    </article>
  `;
}

function renderQsAssessmentCard(c, lv, isCollapsed, idx) {
  const qb = normNoActionBucket(c.qs_bucket);
  const isNoAction = qb === 'no_action';
  const qReason = c.qs_no_action_reason || 'coo_replied_direct';
  const isLive = !c.qs_done && !isNoAction && qb !== 'none';
  const qLag = isNoAction ? 'lag-gray'
             : qb === 'over' ? 'lag-red'
             : qb === 'warning' ? 'lag-amber'
             : qb === 'ongoing' ? 'lag-blue' : 'lag-green';
  const sev = isNoAction ? 'sev-gray'
            : qb === 'over' ? 'sev-red'
            : qb === 'warning' ? 'sev-amber'
            : qb === 'ongoing' ? 'sev-blue' : 'sev-green';
  const badgePrefix = qb === 'warning' ? '⚠️ Risk'
                    : (qb === 'over' ? (isLive ? '🔴 &gt;10m' : '&gt;10m')
                    : (qb === 'ongoing' ? 'Wait' : '≤10m'));

  const subLink = c.subtask_url
    ? `<a class="sub-pill-link" href="${esc(caseSubUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open Sub-task ${esc(c.subtask_id)} in Jira">↳ ${esc(c.subtask_id)} ↗</a>`
    : `<span class="lag-pill lag-gray">Main Task</span>`;

  const qsFocusKey = c.subtask_id && c.subtask_id !== '—' ? c.subtask_id : c.task_id;
  const clientHtml = (c.client_comments || []).length
    ? c.client_comments.map((cc, idx) => `
        <div class="client-msg-card">
          <div class="author-banner">
            <span class="author-name">👤 ${esc(cc.author)}${c.client_comments.length > 1 ? ` · #${idx + 1}` : ''}</span>
            <span class="author-time">Norway ${esc(cc.created_oslo)} · VN ${esc(cc.created_vn)}</span>
          </div>
          ${formatRichJiraBody(cc.body, c.task_id)}
        </div>`).join('')
    : `<div class="client-msg-card">${formatRichJiraBody(c.client_comment_snippet || '—', c.task_id)}</div>`;

  const qt = c.qs_table;
  const autoQsDesc = qReason === 'manual'
    ? `Saved in <b>Andon_No_Action</b> for future review &amp; standardization (excluded from QS SLA).` +
      (c.qs_raw_body ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #d5d0c5;">${formatRichJiraBody(c.qs_raw_body, qsFocusKey)}</div>` : '')
    : `Replied by <b>${esc(c.c_reply_author || 'COO')}</b> at <b>VN ${esc(c.c_reply_vn || '—')}</b> (${esc(c.reply_fmt || '')}) without QS Assessment Table — excluded from QS SLA.` +
      (c.c_reply_body ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #d5d0c5;">${formatRichJiraBody(c.c_reply_body, c.task_id)}</div>` : '');

  const qsBodyHtml = isNoAction
    ? buildNoActionBannerHtml(c, 'qs_assessment', '📋 No Action (COO Replied Directly — No QS Needed)', autoQsDesc)
    : c.qs_raw_body
      ? `<div class="author-banner">
           <span class="author-name">🛡️ ${esc(c.qs_author || 'QS Operator')}</span>
           <span class="author-time">Norway ${esc(c.qs_oslo)} · VN ${esc(c.qs_vn)}</span>
         </div>
         ${formatRichJiraBody(c.qs_raw_body, qsFocusKey)}`
      : `<div class="qs-pending-banner">
           ⏳ Waiting for QS Assessment in ${esc(c.subtask_id !== '—' ? c.subtask_id : c.task_id)} — Live: <span class="live-timer" data-cid="${esc(c.case_id)}" data-kind="qs">${fmtSec(lv.qsSec)}</span> (SOP Target &lt; 10m)
         </div>`;

  const qsRightPill = isNoAction
    ? `<span class="lag-pill lag-gray" title="${esc(c.qs_no_action_note || 'Excluded from QS SLA')}">${qReason === 'manual' ? 'No Action · Manual' : 'No Action'}</span>`
    : `<span class="lag-pill ${qLag}">${badgePrefix}: <b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="qs">${fmtSec(lv.qsSec)}</b>${isLive ? ' ⏱' : ''}</span>`;

  return `
    <article class="case-dossier-card ${sev} ${isCollapsed ? 'is-collapsed' : 'is-expanded'}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(qsFocusKey)}')">
        <div class="cdc-head-left">
          <span class="cdc-idx-badge">#${idx}</span>
          <a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open Main Task in Jira">📋 ${esc(c.task_id)} ↗</a>
          ${subLink}
          <span class="cdc-client-name" title="${esc(c.client_tag)}">${esc(c.client_tag)}</span>
          <span class="cdc-inline-time" title="Comment (VN): ${esc(c.client_comment_vn || '—')}${c.qs_done ? ' → QS (VN): ' + esc(c.qs_vn) : (isNoAction ? ' → COO Reply (VN): ' + esc(c.c_reply_vn || '—') : '')}">VN ${esc(shortVnStamp(c.client_comment_vn))}${c.qs_done ? ` → ${esc(shortVnStamp(c.qs_vn))}` : (isNoAction ? ` → ${esc(shortVnStamp(c.c_reply_vn) || c.status)}` : ' → waiting')}</span>
          <span class="cdc-inline-snip" title="${esc(isNoAction ? (c.qs_no_action_note || c.c_reply_author || 'No Action') : (c.qs_author || ''))}">${esc(isNoAction ? (c.qs_no_action_note ? ('Note: ' + c.qs_no_action_note) : (qReason === 'manual' ? 'Manual · No Action' : 'COO replied · No QS needed')) : (c.qs_author || ''))}</span>
        </div>
        <div class="cdc-head-right">
          ${qsRightPill}
          <button class="row-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(qsFocusKey)}')" title="Copy direct link to ${esc(qsFocusKey)}">🔗</button>
          <button class="row-btn" onclick="event.stopPropagation(); toggleDetailRow('${esc(c.case_id)}', '${esc(qsFocusKey)}')">${isCollapsed ? '▼' : '▲'}</button>
        </div>
      </div>

      ${isCollapsed ? '' : `
      <div class="cdc-body">
        <div class="cdc-grid">
          <div class="cdc-pane">
            <div class="cdc-pane-bar client-bar">
              <div class="cdc-pane-title">
                <span>👤 Client Comment (Start)</span>
                <a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(c.task_id)} ↗</a>
              </div>
              <span class="author-time">Norway ${esc(c.client_comment_oslo || '—')}</span>
            </div>
            <div class="cdc-pane-content">${clientHtml}</div>
          </div>

          <div class="cdc-pane">
            <div class="cdc-pane-bar qs-bar">
              <div class="cdc-pane-title">
                <span>🛡️ QS Assessment Table</span>
                ${subLink}
                ${qt && qt.has_time ? `<span class="lag-pill ${qLag}">Total Time-spent: ${esc(qt.total_log_fmt)}</span>` : ''}
              </div>
              <span class="author-time">${c.qs_done ? 'Norway ' + esc(c.qs_oslo) : (isNoAction ? 'No Action' : 'Waiting...')}</span>
            </div>
            <div class="cdc-pane-content">${qsBodyHtml}</div>
          </div>
        </div>
      </div>`}
    </article>
  `;
}

function renderFixingSpeedCard(c, lv, isCollapsed, idx) {
  const fb = normNoActionBucket(c.fix_bucket);
  const isNoAction = fb === 'no_action';
  const isLive = !c.fix_done && !isNoAction && fb !== 'none';
  const fLag = isNoAction ? 'lag-gray'
             : fb === 'over' ? 'lag-red'
             : fb === 'warning' ? 'lag-amber'
             : fb === 'ongoing' ? 'lag-blue' : 'lag-green';
  const sev = isNoAction ? 'sev-gray'
            : fb === 'over' ? 'sev-red'
            : fb === 'warning' ? 'sev-amber'
            : fb === 'ongoing' ? 'sev-blue' : 'sev-green';
  const outLabel = c.total_output != null ? `${c.total_output}${c.output_source === 'qs_est' ? ' (QS est)' : ''}` : '—';
  const badgePrefix = fb === 'warning' ? '⚠️ Risk'
                    : (fb === 'over' ? (isLive ? '🔴 &gt;7m/o' : '&gt;7m/o')
                    : (fb === 'ongoing' ? 'WIP' : '≤7m/o'));

  const subLink = c.subtask_url
    ? `<a class="sub-pill-link" href="${esc(caseSubUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open Sub-task ${esc(c.subtask_id)} in Jira">↳ ${esc(c.subtask_id)} ↗</a>`
    : `<span class="lag-pill lag-gray">${esc(c.subtask_id)}</span>`;

  const qt = c.qs_table;
  const fixFocusKey = c.subtask_id && c.subtask_id !== '—' ? c.subtask_id : c.task_id;
  const qsRefHtml = c.qs_raw_body
    ? `<div class="cdc-pane" style="margin-top:12px;">
         <div class="cdc-pane-bar qs-bar">
           <div class="cdc-pane-title">
             <span>🛡️ QS Assessment Table (Quantity / ET / Scope)</span>
             ${subLink}
             ${qt && qt.et ? `<span class="lag-pill lag-blue">ET: ${esc(qt.et)}</span>` : ''}
           </div>
           <span class="author-time">${esc(c.qs_author || '')} · Norway ${esc(c.qs_oslo || '—')}</span>
         </div>
         <div class="cdc-pane-content">${formatRichJiraBody(c.qs_raw_body, fixFocusKey)}</div>
       </div>`
    : '';
  const noActBanner = isNoAction
    ? `<div style="margin-bottom:10px;">${buildNoActionBannerHtml(c, 'fixing_speed', '📋 No Action (Excluded from Fixing Speed SLA)', 'Saved in <b>Andon_No_Action</b> for future standardization (excluded from Fixing Speed SLA &amp; Avg).')}</div>`
    : '';
  const fixRightPill = isNoAction
    ? `<span class="lag-pill lag-gray" title="${esc(c.fix_no_action_note || 'Excluded from Fixing Speed SLA')}">No Action${c.fix_no_action_reason === 'manual' ? ' · Manual' : ''}</span>`
    : `<span class="lag-pill ${fLag}">${badgePrefix}: <b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="fix">${lv.fixSpeedSec != null ? fmtSec(lv.fixSpeedSec) + '/o' : (isLive ? fmtSec(lv.fixSec) : '—')}</b>${isLive ? ' ⏱' : ''}</span>`;

  return `
    <article class="case-dossier-card ${sev} ${isCollapsed ? 'is-collapsed' : 'is-expanded'}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(fixFocusKey)}')">
        <div class="cdc-head-left">
          <span class="cdc-idx-badge">#${idx}</span>
          ${subLink}
          <a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Open Main Task in Jira">📋 ${esc(c.task_id)} ↗</a>
          <span class="cdc-client-name" title="${esc(c.client_tag)}">${esc(c.client_tag)}</span>
          <span class="lag-pill lag-gray">${esc(c.subtask_status)}</span>
          <span class="cdc-inline-time" title="QS (VN): ${esc(c.qs_vn || '—')} → Close (VN): ${esc(c.subtask_resolved_vn || 'Editing')}">VN ${esc(shortVnStamp(c.qs_vn))} → ${c.fix_done ? esc(shortVnStamp(c.subtask_resolved_vn)) : 'editing'}</span>
          <span class="cdc-inline-meta">${isNoAction && c.fix_no_action_note ? `Note: <b>${esc(c.fix_no_action_note)}</b>` : `Out: <b>${esc(outLabel)}</b> · Edit: <b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="fix_raw">${fmtSec(lv.fixSec)}</b>`}</span>
        </div>
        <div class="cdc-head-right">
          ${fixRightPill}
          <button class="row-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(fixFocusKey)}')" title="Copy direct link to ${esc(fixFocusKey)}">🔗</button>
          <button class="row-btn" onclick="event.stopPropagation(); toggleDetailRow('${esc(c.case_id)}', '${esc(fixFocusKey)}')">${isCollapsed ? '▼' : '▲'}</button>
        </div>
      </div>

      ${isCollapsed ? '' : `
      <div class="cdc-body">
        ${noActBanner}
        <div class="cdc-speed-bar" style="margin-top:0;padding-top:0;border-top:none;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));">
          <div class="ci-metric"><small>QS Complete Time (VN)</small><b style="font-size:12px">${esc(c.qs_vn || '—')}</b></div>
          <div class="ci-metric"><small>Sub-task Close Time (VN)</small><b style="font-size:12px">${c.fix_done ? esc(c.subtask_resolved_vn || c.subtask_resolved_oslo) : 'Editing now...'}</b></div>
          <div class="ci-metric"><small>Total Editing Time</small><b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="fix_raw">${fmtSec(lv.fixSec)}</b></div>
          <div class="ci-metric"><small>${c.output_source === 'qs_est' ? 'Est. Photo Output (QS)' : 'Photo Output (Jira)'}</small><b>${esc(outLabel)}</b></div>
          <div class="ci-metric"><small>Speed / Output (&lt;7m)</small><b class="live-timer" data-cid="${esc(c.case_id)}" data-kind="fix" style="color:${isNoAction?'var(--muted)':(fb==='over'?'var(--red)':(fb==='warning'?'var(--amber)':'var(--green)'))}">${isNoAction ? 'No Action' : (lv.fixSpeedSec != null ? fmtSec(lv.fixSpeedSec) + '/o' : '—')}</b></div>
        </div>
        ${qsRefHtml}
      </div>`}
    </article>
  `;
}

function bucketMetaChip(b, labelTxt, isLive = false, cid = '', kind = '') {
  const cls = b === 'over' ? 'lag-red' : (b === 'warning' ? 'lag-amber' : (b === 'within' ? 'lag-green' : (b === 'no_action' ? 'lag-muted' : 'lag-blue')));
  const liveAttrs = isLive ? `data-cid="${esc(cid)}" data-kind="${esc(kind)}"` : '';
  return `<span class="lag-pill ${cls}${isLive ? ' live-timer' : ''}" ${liveAttrs}>${esc(labelTxt)}</span>`;
}

function renderQc2HandoverCard(c, lv, isCollapsed, idx) {
  const b = normNoActionBucket(c.qc2_dl_bucket);
  const isLive = !c.qc2_dl_done && b !== 'no_action' && c.deadline_utc;
  let badgeTxt = c.qc2_dl_fmt || '—';
  if (isLive && lv.qc2DlRemSec != null) {
    badgeTxt = lv.qc2DlRemSec >= 0 ? `${fmtSec(lv.qc2DlRemSec)} to DL` : `Late ${fmtSec(Math.abs(lv.qc2DlRemSec))}`;
  }
  const pillHtml = bucketMetaChip(b, `${b === 'within' ? '≥30m' : (b === 'no_action' ? 'No Action' : 'Handover')}: ${badgeTxt}`, !!isLive, c.case_id, 'qc2_dl');
  const bodyHtml = b === 'no_action'
    ? `<div class="cdc-body">${buildNoActionBannerHtml(c, 'qc2_handover', '🚫 No Action', 'Subtask excluded from QC2 Handover SOP metrics.')}</div>`
    : `<div class="cdc-body">
         <div class="ai56-kv-grid">
           <div class="ai56-kv"><div class="ai56-k">Team · Operator</div><div class="ai56-v">${esc(c.team || 'Other')} · ${esc(c.operator || 'Unassigned')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Deadline (VN)</div><div class="ai56-v">${esc(c.deadline_vn || '—')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">First QC2 Entry (VN)</div><div class="ai56-v">${esc(c.first_qc2_vn || 'Not in QC2 yet')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Lead Time vs Target (≥30m)</div><div class="ai56-v">${esc(badgeTxt)}</div></div>
         </div>
         <div style="padding:2px 10px 8px;font-size:12px;color:var(--text-2);">${esc(c.summary || '')}</div>
       </div>`;

  return `
    <div class="case-dossier-card state-${b} ${isCollapsed ? 'is-collapsed' : ''}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(c.subtask_id)}')">
        <div class="cdc-head-main">
          <div class="cdc-head-top">
            <span class="case-num">#${idx}</span>
            <a class="sub-pill-link" href="${esc(caseSubUrl(c) || caseJiraUrl(c))}" target="_blank" onclick="event.stopPropagation()">↳ ${esc(c.subtask_id)} ↗</a>
            ${c.task_id && c.task_id !== c.subtask_id ? `<a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" onclick="event.stopPropagation()">${esc(c.task_id)} ↗</a>` : ''}
            <span class="ai56-chip">${esc(c.team || 'Other')}</span>
            <strong class="cdc-client">${esc(c.operator || 'Unassigned')}</strong>
          </div>
          <div class="cdc-head-sub">VN ${esc(shortVnStamp(c.deadline_vn))} DL → ${c.first_qc2_vn ? esc(shortVnStamp(c.first_qc2_vn)) + ' QC2' : esc(c.status || 'Open')} <span class="cdc-head-snip">${esc(c.summary || '')}</span></div>
        </div>
        <div class="cdc-head-badges">
          ${pillHtml}
          <button class="row-link-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(c.subtask_id)}')" title="Copy direct case link">🔗</button>
          <button class="cdc-dossier-btn" onclick="event.stopPropagation(); openDossier('${esc(c.case_id)}')" title="View Dossier">💬</button>
          <span class="row-chevron" aria-hidden="true">${isCollapsed ? '▼' : '▲'}</span>
        </div>
      </div>
      ${isCollapsed ? '' : bodyHtml}
    </div>`;
}

function renderQc2ControllerCard(c, lv, isCollapsed, idx) {
  const b = normNoActionBucket(c.qc2_ctrl_bucket);
  const isLive = c.is_in_qc2_now && b !== 'no_action';
  const curSec = lv.qc2CtrlSec != null ? lv.qc2CtrlSec : c.qc2_ctrl_sec;
  const durFmt = b === 'no_action' ? 'No Action' : (curSec > 0 ? fmtSec(curSec) : '0s');
  const skipBadge = c.qc2_skipped_12s ? `<span class="ai56-chip is-amber">Skipped ${esc(c.qc2_sec_per_photo ?? 0)}s/img</span>` : '';
  const tempQcChip = c.qc_is_temp ? `<span class="ai56-chip" title="Open task — using current Jira Assignee as temporary Quality Controller until closed">Temp QC</span>` : '';
  const roundsHtml = (c.qc2_rounds || []).map(r => `
    <div class="ai56-round-row">
      <b>Round ${r.n} (${esc(r.to)})</b>
      <span>VN ${esc(shortVnStamp(r.start_vn))} → ${esc(shortVnStamp(r.end_vn))}</span>
      <span>Total: <b>${esc(fmtSec(r.dur_sec))}</b></span>
      <span>Active QC: <b>${esc(fmtSec(r.active_sec))}</b> · Wait: ${esc(fmtSec(r.wait_sec))}</span>
      <span>By: ${esc(r.inspector || '—')}</span>
    </div>`).join('');

  const bodyHtml = b === 'no_action'
    ? `<div class="cdc-body">${buildNoActionBannerHtml(c, 'qc2_controller', '🚫 No Action', 'Subtask excluded from Quality Controller SOP metrics.')}</div>`
    : `<div class="cdc-body">
         <div class="ai56-kv-grid">
           <div class="ai56-kv"><div class="ai56-k">Quality Controller${c.qc_is_temp ? ' (Temp Assignee)' : ''}</div><div class="ai56-v">${esc(c.quality_controller || 'Unassigned')} (${esc(c.team || 'Other')})</div></div>
           <div class="ai56-kv"><div class="ai56-k">Total QC2 Time (&lt;30m)</div><div class="ai56-v">${esc(durFmt)} (${c.qc2_rounds_count || 0} rounds)</div></div>
           <div class="ai56-kv"><div class="ai56-k">Active QC · Queue Wait</div><div class="ai56-v">${esc(c.qc2_active_fmt || '0s')} active · ${esc(c.qc2_wait_fmt || '0s')} wait</div></div>
           <div class="ai56-kv"><div class="ai56-k">Photos · Speed · Rejects</div><div class="ai56-v">${c.photos_total ?? 0} imgs · ${c.qc2_sec_per_photo != null ? esc(c.qc2_sec_per_photo + 's/img') : '—'} · ${c.reject_count ?? 0} rej</div></div>
         </div>
         ${roundsHtml ? `<div class="ai56-rounds">${roundsHtml}</div>` : ''}
       </div>`;

  return `
    <div class="case-dossier-card state-${b} ${isCollapsed ? 'is-collapsed' : ''}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(c.subtask_id)}')">
        <div class="cdc-head-main">
          <div class="cdc-head-top">
            <span class="case-num">#${idx}</span>
            <a class="sub-pill-link" href="${esc(caseSubUrl(c) || caseJiraUrl(c))}" target="_blank" onclick="event.stopPropagation()">↳ ${esc(c.subtask_id)} ↗</a>
            <span class="ai56-chip">${esc(c.team || 'Other')}</span>
            <strong class="cdc-client">${esc(c.quality_controller || 'Unassigned')}</strong>
            ${tempQcChip}${skipBadge}
          </div>
          <div class="cdc-head-sub">VN ${esc(shortVnStamp(c.last_qc2_vn || c.created_vn))} · Op: ${esc(c.operator || '—')} · ${c.photos_total ?? 0} imgs <span class="cdc-head-snip">${esc(c.summary || '')}</span></div>
        </div>
        <div class="cdc-head-badges">
          ${bucketMetaChip(b, `${b === 'no_action' ? 'No Action' : (b === 'over' ? '>30m' : (b === 'within' ? '≤30m' : 'QC2'))}: ${durFmt}`, !!isLive, c.case_id, 'qc2_ctrl')}
          <button class="row-link-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(c.subtask_id)}')" title="Copy direct case link">🔗</button>
          <button class="cdc-dossier-btn" onclick="event.stopPropagation(); openDossier('${esc(c.case_id)}')" title="View Dossier">💬</button>
          <span class="row-chevron" aria-hidden="true">${isCollapsed ? '▼' : '▲'}</span>
        </div>
      </div>
      ${isCollapsed ? '' : bodyHtml}
    </div>`;
}

function buildDevClientCommentHtml(c) {
  const cmts = Array.isArray(c.client_comments) ? c.client_comments : [];
  if (cmts.length) {
    return cmts.map((cc, ci) => `
      <div class="dev-rej-box">
        <div class="dev-rej-head">
          <span>💬 Client Rejection / Comment${cmts.length > 1 ? ` · #${ci + 1}` : ''} (${esc(cc.author || 'Client')})</span>
          <span style="color:var(--muted);font-weight:600;">${cc.created_vn ? 'VN ' + esc(cc.created_vn) : ''}</span>
        </div>
        <div style="font-size:12px;">${formatRichJiraBody(cc.body, c.task_id)}</div>
      </div>`).join('');
  }
  if (c.client_comment_snippet) {
    return `
      <div class="dev-rej-box">
        <div class="dev-rej-head">
          <span>💬 Client Comment / Rejection Context</span>
          <span style="color:var(--muted);font-weight:600;">Click 💬 for full thread</span>
        </div>
        <div style="font-size:12px;">${formatRichJiraBody(c.client_comment_snippet, c.task_id)}</div>
      </div>`;
  }
  return '';
}

function renderSubtaskDevCard(c, metricId, isCollapsed, idx) {
  const b = normNoActionBucket((metricId === 'qs_dev' || metricId === 'quality_deviation') ? c.qs_dev_bucket : c.team_dev_bucket);
  const badgeLabel = b === 'no_action' ? 'No Action' : (c.is_cpp_dev ? `CPP ${c.cpp}` : (b === 'warning' ? (metricId === 'qs_dev' && c.qc2_skipped_12s ? `Skip ${c.qc2_sec_per_photo ?? 0}s/img` : `Rework/Rej (${c.reject_count || 0})`) : (b === 'within' ? 'Clean' : (c.status || 'Open'))));
  const rejBoxHtml = buildDevClientCommentHtml(c);
  const bodyHtml = b === 'no_action'
    ? `<div class="cdc-body">${buildNoActionBannerHtml(c, metricId, '🚫 No Action', 'Subtask excluded from Deviation KPI.')}${rejBoxHtml}</div>`
    : `<div class="cdc-body">
         <div class="ai56-kv-grid">
           <div class="ai56-kv"><div class="ai56-k">Team · Operator</div><div class="ai56-v">${esc(c.team || 'Other')} · ${esc(c.operator || 'Unassigned')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Quality Controller</div><div class="ai56-v">${esc(c.quality_controller || 'Unassigned')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">CPP · Photos · Speed</div><div class="ai56-v">${c.cpp != null ? 'CPP ' + esc(c.cpp) : '—'} · ${c.photos_total ?? 0} imgs · ${c.qc2_sec_per_photo != null ? esc(c.qc2_sec_per_photo + 's/img') : '—'}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Created (VN) · Client</div><div class="ai56-v">${esc(c.created_vn || c.created_date_vn || '—')} · ${esc(c.client_tag || '—')}</div></div>
         </div>
         <div style="padding:2px 10px 8px;font-size:12px;color:var(--text-2);"><b>Labels:</b> ${esc(c.labels || '—')} · <b>Summary:</b> ${esc(c.summary || '')}</div>
         ${rejBoxHtml}
       </div>`;

  return `
    <div class="case-dossier-card state-${b} ${isCollapsed ? 'is-collapsed' : ''}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(c.subtask_id)}')">
        <div class="cdc-head-main">
          <div class="cdc-head-top">
            <span class="case-num">#${idx}</span>
            <a class="sub-pill-link" href="${esc(caseSubUrl(c) || caseJiraUrl(c))}" target="_blank" onclick="event.stopPropagation()">↳ ${esc(c.subtask_id)} ↗</a>
            ${c.task_id && c.task_id !== c.subtask_id ? `<a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" onclick="event.stopPropagation()">${esc(c.task_id)} ↗</a>` : ''}
            <span class="ai56-chip">${esc(c.team || 'Other')}</span>
            <strong class="cdc-client">${esc(metricId === 'qs_dev' ? (c.quality_controller || 'Unassigned') : (c.operator || 'Unassigned'))}</strong>
          </div>
          <div class="cdc-head-sub">VN ${esc(shortVnStamp(c.created_vn || c.created_date_vn))} · ${metricId === 'qs_dev' ? 'Op: ' + esc(c.operator || '—') : 'QS: ' + esc(c.quality_controller || '—')} · ${esc(c.client_tag || '—')} ${c.client_comment_snippet ? `<span class="dev-rej-snip">💬 ${esc(c.client_comment_snippet)}</span>` : `<span class="cdc-head-snip">${esc(c.labels || c.summary || '')}</span>`}</div>
        </div>
        <div class="cdc-head-badges">
          ${bucketMetaChip(b, badgeLabel)}
          <button class="row-link-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(c.subtask_id)}')" title="Copy direct case link">🔗</button>
          <button class="cdc-dossier-btn" onclick="event.stopPropagation(); openDossier('${esc(c.case_id)}')" title="View Dossier">💬</button>
          <span class="row-chevron" aria-hidden="true">${isCollapsed ? '▼' : '▲'}</span>
        </div>
      </div>
      ${isCollapsed ? '' : bodyHtml}
    </div>`;
}

function renderMainDevCard(c, metricId, isCollapsed, idx) {
  const b = normNoActionBucket(metricId === 'dev_labels' ? c.label_dev_bucket : c.client_dev_bucket);
  const lbls = (c.labels_arr && c.labels_arr.length) ? c.labels_arr : [];
  const badgeLabel = b === 'no_action' ? 'No Action' : (c.is_deviation ? (metricId === 'dev_labels' ? (lbls[0] || 'Missing Label!') : 'Deviation') : (b === 'warning' ? 'Borderline' : (b === 'within' ? 'Clean' : (c.status || 'Open'))));
  const lblChips = lbls.map(l => `<span class="ai56-chip ${c.is_deviation ? 'is-red' : ''}">${esc(l)}</span>`).join('') || `<span class="ai56-chip ${c.is_deviation ? 'is-amber' : ''}">No Label</span>`;
  const rejBoxHtml = buildDevClientCommentHtml(c);

  const bodyHtml = b === 'no_action'
    ? `<div class="cdc-body">${buildNoActionBannerHtml(c, metricId, '🚫 No Action', 'Main task excluded from Deviation KPI.')}${rejBoxHtml}</div>`
    : `<div class="cdc-body">
         <div class="ai56-kv-grid">
           <div class="ai56-kv"><div class="ai56-k">Client Tag</div><div class="ai56-v">${esc(c.client_tag || 'Unassigned Client')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Assessment Points</div><div class="ai56-v">${esc(c.assessment_points || 'Unassessed')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Linked Team / QS</div><div class="ai56-v">${esc(c.team || '—')} · Op: ${esc(c.operator || '—')} · QS: ${esc(c.quality_controller || '—')}</div></div>
           <div class="ai56-kv"><div class="ai56-k">Created (VN) · Status</div><div class="ai56-v">${esc(c.created_vn || c.created_date_vn || '—')} · ${esc(c.status || '')}</div></div>
         </div>
         <div class="ai56-lbl-row">${lblChips}</div>
         ${rejBoxHtml}
         <div style="padding:0 10px 8px;font-size:12px;color:var(--text-2);"><b>Summary:</b> ${esc(c.summary || '')}</div>
       </div>`;

  return `
    <div class="case-dossier-card state-${b} ${isCollapsed ? 'is-collapsed' : ''}" data-cid="${esc(c.case_id)}">
      <div class="cdc-header" onclick="toggleDetailRow('${esc(c.case_id)}', '${esc(c.task_id)}')">
        <div class="cdc-head-main">
          <div class="cdc-head-top">
            <span class="case-num">#${idx}</span>
            <a class="task-pill-link" href="${esc(caseJiraUrl(c))}" target="_blank" onclick="event.stopPropagation()">📋 ${esc(c.task_id)} ↗</a>
            ${c.subtask_id && c.subtask_id !== '—' ? `<a class="sub-pill-link" href="${esc(caseSubUrl(c))}" target="_blank" onclick="event.stopPropagation()">↳ ${esc(c.subtask_id)} ↗</a>` : ''}
            <strong class="cdc-client">${esc(c.client_tag || 'Unassigned Client')}</strong>
          </div>
          <div class="cdc-head-sub">VN ${esc(shortVnStamp(c.created_vn || c.created_date_vn))} · ${esc(c.assessment_points || 'Unassessed')} · ${c.team ? esc(c.team) + ' · ' : ''}${lbls.length ? esc(lbls.join(', ')) + ' · ' : ''}${c.client_comment_snippet ? `<span class="dev-rej-snip">💬 ${esc(c.client_comment_snippet)}</span>` : `<span class="cdc-head-snip">${esc(c.summary || '')}</span>`}</div>
        </div>
        <div class="cdc-head-badges">
          ${bucketMetaChip(b, badgeLabel)}
          <button class="row-link-btn" onclick="copyCaseLink(event, '${esc(c.case_id)}', '${esc(c.task_id)}')" title="Copy direct case link">🔗</button>
          <button class="cdc-dossier-btn" onclick="event.stopPropagation(); openDossier('${esc(c.case_id)}')" title="View Dossier">💬</button>
          <span class="row-chevron" aria-hidden="true">${isCollapsed ? '▼' : '▲'}</span>
        </div>
      </div>
      ${isCollapsed ? '' : bodyHtml}
    </div>`;
}

function renderDetailsList() {
  const filtered = getFilteredCases();
  const container = document.getElementById('casesGrid');

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">No matching cases in this bucket for ${esc(STATE.payload?.period?.label || 'this period')}.</div>`;
    return;
  }

  const metric = STATE.activeMetric;
  container.innerHTML = filtered.map((c, i) => {
    const lv = liveCaseSeconds(c);
    const isCollapsed = !STATE.expandedCases.has(c.case_id);
    const idx = i + 1;
    if (metric === 'client_reply') return renderClientReplyCard(c, lv, isCollapsed, idx);
    if (metric === 'qs_assessment') return renderQsAssessmentCard(c, lv, isCollapsed, idx);
    if (metric === 'fixing_speed') return renderFixingSpeedCard(c, lv, isCollapsed, idx);
    if (metric === 'qc2_handover') return renderQc2HandoverCard(c, lv, isCollapsed, idx);
    if (metric === 'qc2_controller') return renderQc2ControllerCard(c, lv, isCollapsed, idx);
    if (metric === 'quality_deviation') {
      const isSub = c && c.team_dev_bucket !== undefined && c.client_dev_bucket === undefined;
      return isSub ? renderSubtaskDevCard(c, 'quality_deviation', isCollapsed, idx) : renderMainDevCard(c, 'quality_deviation', isCollapsed, idx);
    }
    if (metric === 'team_dev' || metric === 'qs_dev') return renderSubtaskDevCard(c, metric, isCollapsed, idx);
    if (metric === 'client_dev' || metric === 'dev_labels') return renderMainDevCard(c, metric, isCollapsed, idx);
    return renderClientReplyCard(c, lv, isCollapsed, idx);
  }).join('');
}

// ---------------------------------------------------------------------------
// Universal Right-Click Context Menu ("No Action" Archive + Persistent DB)
// ---------------------------------------------------------------------------
let _ctxTarget = null; // { caseId, metric }

function closeCaseContextMenu() {
  const menu = document.getElementById('caseCtxMenu');
  if (menu) menu.style.display = 'none';
  _ctxTarget = null;
}

function positionContextMenu(menu, x, y) {
  menu.style.display = 'block';
  menu.style.left = '0px';
  menu.style.top = '0px';
  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function openCaseContextMenu(caseId, metric, clientX, clientY, noteMode = false) {
  const menu = document.getElementById('caseCtxMenu');
  const c = findCaseById(caseId, metric);
  const cfg = resolveCaseCfg(c, metric);
  if (!menu || !c || !cfg) return;
  _ctxTarget = { caseId, metric };

  const curBucket = getMetricBucketForCase(c, metric);
  const isNoAction = curBucket === 'no_action';
  const reason = metric === 'client_reply' ? (c.reply_no_action_reason || c.no_reply_reason) : c[cfg.rKey];
  const curNote = c[cfg.nKey] || '';
  const metricLbl = cfg.label;
  const displayKey = (cfg.preferSubtask && c.subtask_id && c.subtask_id !== '—') ? c.subtask_id : c.task_id;
  const targetUrl = (cfg.preferSubtask && caseSubUrl(c)) ? caseSubUrl(c) : caseJiraUrl(c);

  if (noteMode) {
    const op = isNoAction ? 'note' : 'set';
    menu.innerHTML = `
      <div class="ctx-head">
        <span class="ctx-head-id">${esc(displayKey)}</span>
        <span class="ctx-head-metric">${esc(metricLbl)}</span>
      </div>
      <div class="ctx-note-box">
        <input class="ctx-note-input" id="ctxNoteInput" type="text" maxlength="250"
               placeholder="Why No Action? (saved to DB)" value="${esc(curNote)}">
        <div class="ctx-note-chips">
          <button class="ctx-chip" type="button" data-chip="Internal note">Internal note</button>
          <button class="ctx-chip" type="button" data-chip="Delivery only">Delivery only</button>
          <button class="ctx-chip" type="button" data-chip="No inform needed">No inform needed</button>
          <button class="ctx-chip" type="button" data-chip="Duplicate / Test">Duplicate / Test</button>
        </div>
        <div class="ctx-note-actions">
          <button class="ctx-btn-sm" type="button" id="ctxNoteCancel">Cancel</button>
          <button class="ctx-btn-sm primary" type="button" id="ctxNoteSave">Save to No Action</button>
        </div>
      </div>
    `;
    positionContextMenu(menu, clientX, clientY);
    const inp = document.getElementById('ctxNoteInput');
    if (inp) {
      inp.focus();
      inp.select();
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const val = inp.value.trim();
          closeCaseContextMenu();
          submitCaseNoAction(caseId, metric, op, val);
        } else if (ev.key === 'Escape') {
          closeCaseContextMenu();
        }
      });
    }
    menu.querySelectorAll('.ctx-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (inp) { inp.value = btn.dataset.chip || ''; inp.focus(); }
      });
    });
    document.getElementById('ctxNoteCancel')?.addEventListener('click', closeCaseContextMenu);
    document.getElementById('ctxNoteSave')?.addEventListener('click', () => {
      const val = inp ? inp.value.trim() : '';
      closeCaseContextMenu();
      submitCaseNoAction(caseId, metric, op, val);
    });
    return;
  }

  menu.innerHTML = `
    <div class="ctx-head">
      <span class="ctx-head-id">${esc(displayKey)}</span>
      <span class="ctx-head-metric">${esc(metricLbl)}</span>
    </div>
    ${!isNoAction ? `
      <button class="ctx-item ctx-danger" type="button" id="ctxMoveNoAction">🚫 No Action (Archive &amp; Exclude)</button>
      <button class="ctx-item" type="button" id="ctxMoveWithNote">📝 No Action with Note…</button>
    ` : `
      ${reason === 'manual' ? `<button class="ctx-item ctx-restore" type="button" id="ctxRestoreCase">↩️ Restore to Active SLA</button>` : ''}
      <button class="ctx-item" type="button" id="ctxEditNote">📝 ${curNote ? 'Edit' : 'Add'} Note in DB…</button>
    `}
    <div class="ctx-sep"></div>
    <button class="ctx-item" type="button" id="ctxOpenJira">📋 Open ${esc(displayKey)} in Jira</button>
    <button class="ctx-item" type="button" id="ctxCopyLink">🔗 Copy Direct Case Link</button>
  `;
  positionContextMenu(menu, clientX, clientY);

  document.getElementById('ctxMoveNoAction')?.addEventListener('click', () => {
    closeCaseContextMenu();
    submitCaseNoAction(caseId, metric, 'set', '');
  });
  document.getElementById('ctxMoveWithNote')?.addEventListener('click', () => {
    const r = menu.getBoundingClientRect();
    openCaseContextMenu(caseId, metric, r.left, r.top, true);
  });
  document.getElementById('ctxRestoreCase')?.addEventListener('click', () => {
    closeCaseContextMenu();
    submitCaseNoAction(caseId, metric, 'restore', '');
  });
  document.getElementById('ctxEditNote')?.addEventListener('click', () => {
    const r = menu.getBoundingClientRect();
    openCaseContextMenu(caseId, metric, r.left, r.top, true);
  });
  document.getElementById('ctxOpenJira')?.addEventListener('click', () => {
    closeCaseContextMenu();
    if (targetUrl) window.open(targetUrl, '_blank', 'noopener');
  });
  document.getElementById('ctxCopyLink')?.addEventListener('click', () => {
    closeCaseContextMenu();
    copyCaseLink(null, caseId, displayKey);
  });
}

function devPctToHealth(devPct) {
  if (devPct <= 1.75) return Math.round(90 + (1 - devPct / 1.75) * 10);
  if (devPct <= 3.0) return Math.round(89 - ((devPct - 1.75) / 1.25) * 9);
  return Math.round(75 - Math.min(1, (devPct - 3.0) / 5.0) * 55);
}

function recomputeLocalCards() {
  if (!STATE.payload || !Array.isArray(STATE.payload.cases)) return;
  const cases = STATE.payload.cases;
  const subCases = Array.isArray(STATE.payload.subtask_cases) ? STATE.payload.subtask_cases : [];
  const mainCases = Array.isArray(STATE.payload.main_cases) ? STATE.payload.main_cases : [];
  const countB = (arr, field, b) => arr.filter(x => normNoActionBucket(x[field]) === b).length;
  const avg = vals => vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const calcPL = (withinCnt, overCnt, openBreachCnt) => {
    const comp = withinCnt + overCnt;
    const pct = comp > 0 ? Math.round((100 * withinCnt) / comp) : (openBreachCnt > 0 ? 0 : 100);
    const light = pct >= 90 ? 'green' : (pct >= 80 ? 'amber' : 'red');
    return { pct, light };
  };

  (STATE.payload.cards || []).forEach(card => {
    if (card.id === 'client_reply') {
      const rOver = countB(cases, 'reply_bucket', 'over');
      const rWarn = countB(cases, 'reply_bucket', 'warning');
      const rWithin = countB(cases, 'reply_bucket', 'within');
      const rOngoing = countB(cases, 'reply_bucket', 'ongoing');
      const rNoAct = countB(cases, 'reply_bucket', 'no_action');
      const rDone = cases.filter(c => c.c_reply_done && ['over', 'within'].includes(normNoActionBucket(c.reply_bucket)) && c.reply_sec != null).map(c => c.reply_sec);
      const rAvg = avg(rDone);
      const rOpenBreach = cases.filter(c => normNoActionBucket(c.reply_bucket) === 'over' && !c.c_reply_done).length;
      const pl = calcPL(rWithin, rOver, rOpenBreach);
      Object.assign(card, {
        avg_sec: rAvg != null ? Math.round(rAvg * 10) / 10 : null,
        avg_fmt: rAvg != null ? fmtSec(rAvg) : 'No replies yet',
        compliance_pct: pl.pct, light: pl.light,
        over_count: rOver, warning_count: rWarn, within_count: rWithin, ongoing_count: rOngoing,
        no_action_count: rNoAct, ongoing_breach: rOpenBreach,
        total_count: rOver + rWarn + rWithin + rOngoing,
        subtitle: `Avg of ${rDone.length} replied comments`,
      });
    } else if (card.id === 'qs_assessment') {
      const qOver = countB(cases, 'qs_bucket', 'over');
      const qWarn = countB(cases, 'qs_bucket', 'warning');
      const qWithin = countB(cases, 'qs_bucket', 'within');
      const qOngoing = countB(cases, 'qs_bucket', 'ongoing');
      const qNoAct = countB(cases, 'qs_bucket', 'no_action');
      const qDone = cases.filter(c => c.qs_done && ['over', 'within'].includes(normNoActionBucket(c.qs_bucket)) && c.qs_sec != null).map(c => c.qs_sec);
      const qAvg = avg(qDone);
      const qOpenBreach = cases.filter(c => normNoActionBucket(c.qs_bucket) === 'over' && !c.qs_done).length;
      const pl = calcPL(qWithin, qOver, qOpenBreach);
      Object.assign(card, {
        avg_sec: qAvg != null ? Math.round(qAvg * 10) / 10 : null,
        avg_fmt: qAvg != null ? fmtSec(qAvg) : 'No tables yet',
        compliance_pct: pl.pct, light: pl.light,
        over_count: qOver, warning_count: qWarn, within_count: qWithin, ongoing_count: qOngoing,
        no_action_count: qNoAct, ongoing_breach: qOpenBreach,
        total_count: qOver + qWarn + qWithin + qOngoing,
        subtitle: `Avg of ${qDone.length} logged assessment tables`,
      });
    } else if (card.id === 'fixing_speed') {
      const fCases = cases.filter(c => normNoActionBucket(c.fix_bucket) !== 'none');
      const fOver = countB(fCases, 'fix_bucket', 'over');
      const fWarn = countB(fCases, 'fix_bucket', 'warning');
      const fWithin = countB(fCases, 'fix_bucket', 'within');
      const fOngoing = countB(fCases, 'fix_bucket', 'ongoing');
      const fNoAct = countB(fCases, 'fix_bucket', 'no_action');
      const fDone = fCases.filter(c => c.fix_done && ['over', 'within'].includes(normNoActionBucket(c.fix_bucket)) && c.fix_speed_sec != null).map(c => c.fix_speed_sec);
      const fAvg = avg(fDone);
      const fOpenBreach = fCases.filter(c => normNoActionBucket(c.fix_bucket) === 'over' && !c.fix_done).length;
      const pl = calcPL(fWithin, fOver, fOpenBreach);
      Object.assign(card, {
        avg_sec: fAvg != null ? Math.round(fAvg * 10) / 10 : null,
        avg_fmt: fAvg != null ? `${fmtSec(fAvg)}/o` : 'No closed fix',
        compliance_pct: pl.pct, light: pl.light,
        over_count: fOver, warning_count: fWarn, within_count: fWithin, ongoing_count: fOngoing,
        no_action_count: fNoAct, ongoing_breach: fOpenBreach,
        total_count: fOver + fWarn + fWithin + fOngoing,
        subtitle: `Avg per output (${fDone.length} closed subtasks)`,
      });
    } else if (card.id === 'qc2_handover') {
      const arr = subCases.filter(c => normNoActionBucket(c.qc2_dl_bucket) !== 'none');
      const over = countB(arr, 'qc2_dl_bucket', 'over');
      const warn = countB(arr, 'qc2_dl_bucket', 'warning');
      const within = countB(arr, 'qc2_dl_bucket', 'within');
      const ongoing = countB(arr, 'qc2_dl_bucket', 'ongoing');
      const noAct = countB(arr, 'qc2_dl_bucket', 'no_action');
      const openBreach = arr.filter(c => normNoActionBucket(c.qc2_dl_bucket) === 'over' && !c.qc2_dl_done).length;
      const pl = calcPL(within, over, openBreach);
      const tmMap = {};
      arr.forEach(x => {
        const b = normNoActionBucket(x.qc2_dl_bucket);
        if (b === 'no_action') return;
        const k = x.team || 'Other';
        if (!tmMap[k]) tmMap[k] = { key: k, label: k, total: 0, bad: 0, warn: 0 };
        tmMap[k].total++;
        if (b === 'over') tmMap[k].bad++;
        if (b === 'warning') tmMap[k].warn++;
      });
      Object.assign(card, {
        compliance_pct: pl.pct, light: pl.light,
        over_count: over, warning_count: warn, within_count: within, ongoing_count: ongoing,
        no_action_count: noAct, ongoing_breach: openBreach,
        total_count: over + warn + within + ongoing,
        breakdown: Object.values(tmMap).sort((a, b) => (b.bad - a.bad) || (b.warn - a.warn) || (b.total - a.total)),
      });
    } else if (card.id === 'qc2_controller') {
      const arr = subCases.filter(c => normNoActionBucket(c.qc2_ctrl_bucket) !== 'none');
      const over = countB(arr, 'qc2_ctrl_bucket', 'over');
      const warn = countB(arr, 'qc2_ctrl_bucket', 'warning');
      const within = countB(arr, 'qc2_ctrl_bucket', 'within');
      const ongoing = countB(arr, 'qc2_ctrl_bucket', 'ongoing');
      const noAct = countB(arr, 'qc2_ctrl_bucket', 'no_action');
      const openBreach = arr.filter(c => normNoActionBucket(c.qc2_ctrl_bucket) === 'over' && !c.qc2_ctrl_done).length;
      const pl = calcPL(within, over, openBreach);
      const qsMap = {};
      arr.forEach(x => {
        const b = normNoActionBucket(x.qc2_ctrl_bucket);
        if (b === 'no_action') return;
        const k = x.quality_controller || 'Unassigned';
        if (!qsMap[k]) qsMap[k] = { key: k, label: k, team: x.team, total: 0, bad: 0, skipped: 0, sum_sec: 0, done_cnt: 0 };
        qsMap[k].total++;
        if (b === 'over') qsMap[k].bad++;
        if (x.qc2_skipped_12s) qsMap[k].skipped++;
        if (x.qc2_ctrl_done && x.qc2_ctrl_sec > 0) { qsMap[k].sum_sec += x.qc2_ctrl_sec; qsMap[k].done_cnt++; }
      });
      const bd = Object.values(qsMap).map(x => ({ ...x, avg_fmt: x.done_cnt ? fmtSec(x.sum_sec / x.done_cnt) : '—' }))
        .sort((a, b) => (b.bad - a.bad) || (b.skipped - a.skipped) || (b.total - a.total));
      Object.assign(card, {
        compliance_pct: pl.pct, light: pl.light,
        over_count: over, warning_count: warn, within_count: within, ongoing_count: ongoing,
        no_action_count: noAct, ongoing_breach: openBreach,
        total_count: over + warn + within + ongoing,
        breakdown: bd,
      });
    } else if (card.id === 'team_dev') {
      const arr = subCases.filter(c => normNoActionBucket(c.team_dev_bucket) !== 'none');
      const over = countB(arr, 'team_dev_bucket', 'over');
      const warn = countB(arr, 'team_dev_bucket', 'warning');
      const within = countB(arr, 'team_dev_bucket', 'within');
      const ongoing = countB(arr, 'team_dev_bucket', 'ongoing');
      const noAct = countB(arr, 'team_dev_bucket', 'no_action');
      const tot = over + warn + within + ongoing;
      const pct = tot > 0 ? Math.round((over / tot) * 1000) / 10 : 0;
      const m = {};
      arr.forEach(x => {
        const b = normNoActionBucket(x.team_dev_bucket);
        if (b === 'no_action') return;
        const k = x.team || 'Other';
        if (!m[k]) m[k] = { key: k, label: k, total: 0, dev: 0, warn: 0 };
        m[k].total++;
        if (b === 'over') m[k].dev++;
        if (b === 'warning') m[k].warn++;
      });
      const bd = Object.values(m).map(x => ({ ...x, rate: x.total ? Math.round((x.dev / x.total) * 1000) / 10 : 0 }))
        .sort((a, b) => (b.rate - a.rate) || (b.dev - a.dev) || (b.total - a.total));
      Object.assign(card, {
        dev_pct: pct, health_score: devPctToHealth(pct), compliance_pct: pct,
        light: pct <= 1.75 ? 'green' : (pct <= 3.0 ? 'amber' : 'red'),
        avg_fmt: `${over}/${tot}`,
        over_count: over, warning_count: warn, within_count: within, ongoing_count: ongoing,
        no_action_count: noAct, total_count: tot,
        subtitle: bd.length && bd[0].dev > 0 ? `${bd[0].label}: ${bd[0].rate}%` : '0% Dev',
        breakdown: bd,
      });
    } else if (card.id === 'qs_dev') {
      const arr = subCases.filter(c => normNoActionBucket(c.qs_dev_bucket) !== 'none');
      const over = countB(arr, 'qs_dev_bucket', 'over');
      const warn = countB(arr, 'qs_dev_bucket', 'warning');
      const within = countB(arr, 'qs_dev_bucket', 'within');
      const ongoing = countB(arr, 'qs_dev_bucket', 'ongoing');
      const noAct = countB(arr, 'qs_dev_bucket', 'no_action');
      const tot = over + warn + within + ongoing;
      const pct = tot > 0 ? Math.round((over / tot) * 1000) / 10 : 0;
      const m = {};
      arr.forEach(x => {
        const b = normNoActionBucket(x.qs_dev_bucket);
        if (b === 'no_action') return;
        const k = x.quality_controller || 'Unassigned';
        if (!m[k]) m[k] = { key: k, label: k, team: x.team, total: 0, dev: 0, skipped: 0 };
        m[k].total++;
        if (b === 'over') m[k].dev++;
        if (x.qc2_skipped_12s) m[k].skipped++;
      });
      const bd = Object.values(m).map(x => ({ ...x, rate: x.total ? Math.round((x.dev / x.total) * 1000) / 10 : 0 }))
        .sort((a, b) => (b.dev - a.dev) || (b.rate - a.rate) || (b.skipped - a.skipped) || (b.total - a.total));
      Object.assign(card, {
        dev_pct: pct, health_score: devPctToHealth(pct), compliance_pct: pct,
        light: pct <= 1.75 ? 'green' : (pct <= 3.0 ? 'amber' : 'red'),
        avg_fmt: `${over}/${tot}`,
        over_count: over, warning_count: warn, within_count: within, ongoing_count: ongoing,
        no_action_count: noAct, total_count: tot,
        subtitle: bd.length && bd[0].dev > 0 ? `${bd[0].label}: ${bd[0].dev}/${bd[0].total}` : '0% Dev',
        breakdown: bd,
      });
    } else if (card.id === 'client_dev') {
      const over = countB(mainCases, 'client_dev_bucket', 'over');
      const warn = countB(mainCases, 'client_dev_bucket', 'warning');
      const within = countB(mainCases, 'client_dev_bucket', 'within');
      const ongoing = countB(mainCases, 'client_dev_bucket', 'ongoing');
      const noAct = countB(mainCases, 'client_dev_bucket', 'no_action');
      const tot = over + warn + within + ongoing;
      const pct = tot > 0 ? Math.round((over / tot) * 1000) / 10 : 0;
      const m = {};
      mainCases.forEach(x => {
        const b = normNoActionBucket(x.client_dev_bucket);
        if (b === 'no_action') return;
        const k = x.client_tag || 'Other';
        if (!m[k]) m[k] = { key: k, label: k, total: 0, dev: 0 };
        m[k].total++;
        if (b === 'over') m[k].dev++;
      });
      const bd = Object.values(m).map(x => ({ ...x, rate: x.total ? Math.round((x.dev / x.total) * 1000) / 10 : 0 }))
        .sort((a, b) => (b.dev - a.dev) || (b.rate - a.rate) || (b.total - a.total));
      Object.assign(card, {
        dev_pct: pct, health_score: devPctToHealth(pct), compliance_pct: pct,
        light: pct <= 1.75 ? 'green' : (pct <= 3.0 ? 'amber' : 'red'),
        avg_fmt: `${over}/${tot}`,
        over_count: over, warning_count: warn, within_count: within, ongoing_count: ongoing,
        no_action_count: noAct, total_count: tot,
        subtitle: bd.length && bd[0].dev > 0 ? `${bd[0].label} (${bd[0].dev})` : '0 Dev',
        breakdown: bd,
      });
    } else if (card.id === 'quality_deviation') {
      const mOver = countB(mainCases, 'client_dev_bucket', 'over');
      const mWithin = countB(mainCases, 'client_dev_bucket', 'within');
      const mOngoing = countB(mainCases, 'client_dev_bucket', 'ongoing');
      const mNoAct = countB(mainCases, 'client_dev_bucket', 'no_action');
      const mWarn = countB(mainCases, 'client_dev_bucket', 'warning');
      const mTot = mOver + mWarn + mWithin + mOngoing;
      const mPct = mTot > 0 ? Math.round((mOver / mTot) * 1000) / 10 : 0;

      const sCases = subCases.filter(c => normNoActionBucket(c.qs_dev_bucket) !== 'none');
      const sOver = countB(sCases, 'qs_dev_bucket', 'over');
      const sNoAct = countB(sCases, 'qs_dev_bucket', 'no_action');
      const sTot = sCases.filter(c => normNoActionBucket(c.qs_dev_bucket) !== 'no_action').length;
      const sPct = sTot > 0 ? Math.round((sOver / sTot) * 1000) / 10 : 0;

      Object.assign(card, {
        dev_pct: mPct, health_score: devPctToHealth(mPct), compliance_pct: mPct,
        light: mPct <= 1.75 ? 'green' : (mPct <= 3.0 ? 'amber' : 'red'),
        avg_fmt: `${mOver}/${mTot}`,
        over_count: mOver, warning_count: sOver, within_count: mWithin, ongoing_count: mOngoing,
        no_action_count: mNoAct + sNoAct, total_count: mTot,
        sub_dev_count: sOver, sub_total_count: sTot, sub_dev_pct: sPct,
        subtitle: `Sub CPP<0: ${sOver}/${sTot} (${sPct}%)`,
      });
    } else if (card.id === 'dev_labels') {
      const over = countB(mainCases, 'label_dev_bucket', 'over');
      const warn = countB(mainCases, 'label_dev_bucket', 'warning');
      const within = countB(mainCases, 'label_dev_bucket', 'within');
      const ongoing = countB(mainCases, 'label_dev_bucket', 'ongoing');
      const noAct = countB(mainCases, 'label_dev_bucket', 'no_action');
      const tot = over + warn + within + ongoing;
      const devTot = over + warn;
      const pct = tot > 0 ? Math.round((devTot / tot) * 1000) / 10 : 0;
      const m = {};
      mainCases.forEach(x => {
        const b = normNoActionBucket(x.label_dev_bucket);
        if (b !== 'over' && b !== 'warning') return;
        const lbls = (x.labels_arr && x.labels_arr.length) ? x.labels_arr : [];
        lbls.forEach(l => {
          if (!l || EXCLUDED_DEV_LABELS.has(l.toLowerCase())) return;
          if (!m[l]) m[l] = { key: l, label: l, dev: 0, total: 0 };
          m[l].dev++; m[l].total++;
        });
      });
      const bd = Object.values(m).sort((a, b) => (b.dev - a.dev) || a.label.localeCompare(b.label));
      Object.assign(card, {
        dev_pct: pct, health_score: devPctToHealth(pct), compliance_pct: pct,
        light: pct <= 1.75 ? 'green' : (pct <= 3.0 ? 'amber' : 'red'),
        avg_fmt: `${devTot}/${tot}`,
        over_count: over, warning_count: warn, within_count: within, ongoing_count: ongoing,
        no_action_count: noAct, total_count: tot,
        subtitle: bd.length ? `${bd[0].label} (${bd[0].dev})` : '0 Labels',
        breakdown: bd,
      });
    }
  });
}

async function submitCaseNoAction(caseId, metric, op = 'set', reasonNote = '') {
  const c = findCaseById(caseId, metric);
  const cfg = resolveCaseCfg(c, metric);
  if (!c || !cfg) return;

  const prevBucket = normNoActionBucket(c[cfg.bKey]);
  const prevFmt = c[cfg.fKey] || '';
  const prevSnap = {
    b: c[cfg.bKey], f: c[cfg.fKey], r: c[cfg.rKey], n: c[cfg.nKey], a: c[cfg.aKey], pb: c[cfg.pbKey], pf: c[cfg.pfKey],
    qsB: c.qs_bucket
  };

  const mirrorKey = metric === 'quality_deviation'
    ? (c.team_dev_bucket !== undefined && c.client_dev_bucket === undefined ? 'qs_dev_bucket' : 'label_dev_bucket')
    : null;
  if (op === 'set') {
    if (!c[cfg.origKey]) c[cfg.origKey] = { b: prevBucket, f: prevFmt, r: c[cfg.rKey] || '', qsB: c.qs_bucket, mb: mirrorKey ? c[mirrorKey] : null };
    c[cfg.bKey] = 'no_action';
    if (mirrorKey) c[mirrorKey] = 'no_action';
    c[cfg.fKey] = 'No Action';
    if (prevBucket !== 'no_action') {
      c[cfg.rKey] = 'manual';
      c[cfg.pbKey] = prevBucket;
      c[cfg.pfKey] = prevFmt;
    }
    if (metric === 'client_reply') c.no_reply_reason = c[cfg.rKey];
    c[cfg.nKey] = reasonNote;
    c[cfg.aKey] = vnTodayStr() + ' (saving)';
    if (metric === 'client_reply' && !c.qs_done && ['ongoing', 'warning', 'over'].includes(normNoActionBucket(c.qs_bucket))) {
      c.qs_bucket = 'none';
    }
  } else if (op === 'note') {
    c[cfg.nKey] = reasonNote;
  } else if (op === 'restore') {
    const orig = c[cfg.origKey] || { b: c[cfg.pbKey] || 'within', f: c[cfg.pfKey] || '—', r: '' };
    c[cfg.bKey] = orig.b || 'within';
    c[cfg.fKey] = orig.f || '—';
    c[cfg.rKey] = orig.r || '';
    if (metric === 'client_reply') c.no_reply_reason = '';
    c[cfg.nKey] = '';
    c[cfg.aKey] = '';
    if (metric === 'client_reply' && orig.qsB && c.qs_bucket === 'none') {
      c.qs_bucket = orig.qsB;
    }
    if (mirrorKey && orig.mb) {
      c[mirrorKey] = orig.mb;
    }
  }

  recomputeLocalCards();
  renderAll();
  showNotice(op === 'restore' ? `↩️ Restoring ${c.task_id}...` : `💾 Saving ${c.task_id} to No Action DB...`, 'info');

  if (!GAS_URL) {
    showNotice(`✓ Updated locally (${c.task_id})`, 'ok');
    setTimeout(() => hideNotice(), 2200);
    return;
  }

  try {
    const qs = new URLSearchParams({
      action: 'noaction',
      op,
      metric,
      case_id: caseId,
      task_id: c.task_id || '',
      subtask_id: (c.subtask_id && c.subtask_id !== '—') ? c.subtask_id : '',
      reason: reasonNote,
      client_tag: (c.client_tag && c.client_tag !== '—') ? c.client_tag : '',
      case_date_vn: c.client_comment_date_vn || c.created_date_vn || '',
      prev_bucket: prevBucket !== 'no_action' ? prevBucket : (c[cfg.pbKey] || ''),
      prev_fmt: prevBucket !== 'no_action' ? prevFmt : (c[cfg.pfKey] || ''),
      snippet: String(c.client_comment_snippet || c.summary || '').slice(0, 160),
    });
    const res = await fetch(`${GAS_URL}?${qs.toString()}`).then(r => r.json());
    if (!res || !res.ok) throw new Error(res?.error || 'Failed to save No Action');
    if (res.override && op !== 'restore') {
      c[cfg.aKey] = res.override.marked_at_vn || c[cfg.aKey];
    }
    clearClientPeriodCache();
    writeCachedPeriod(periodCacheKey(), STATE.payload);
    renderDetails();
    showNotice(
      op === 'restore'
        ? `✓ Restored ${c.task_id} back to active SLA`
        : (op === 'note' ? `✓ Updated No Action note in DB (${c.task_id})` : `✓ Moved ${c.task_id} to No Action (saved to Sheet)`),
      'ok'
    );
    setTimeout(() => hideNotice(), 2800);
  } catch (err) {
    c[cfg.bKey] = prevSnap.b;
    c[cfg.fKey] = prevSnap.f;
    c[cfg.rKey] = prevSnap.r;
    c[cfg.nKey] = prevSnap.n;
    c[cfg.aKey] = prevSnap.a;
    c[cfg.pbKey] = prevSnap.pb;
    c[cfg.pfKey] = prevSnap.pf;
    c.qs_bucket = prevSnap.qsB;
    recomputeLocalCards();
    renderAll();
    showNotice(`Error: ${err.message}`, 'err');
    setTimeout(() => hideNotice(), 4000);
  }
}

function bindCaseContextMenuHandlers() {
  const grid = document.getElementById('casesGrid');
  if (grid && !grid._ctxBound) {
    grid._ctxBound = true;
    grid.addEventListener('contextmenu', (e) => {
      const card = e.target.closest('.case-dossier-card[data-cid]');
      if (!card || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      openCaseContextMenu(card.dataset.cid, STATE.activeMetric || 'client_reply', e.clientX, e.clientY, false);
    });
  }
  if (!document._ctxDocBound) {
    document._ctxDocBound = true;
    document.addEventListener('click', (e) => {
      const menu = document.getElementById('caseCtxMenu');
      if (menu && menu.style.display !== 'none' && !e.target.closest('#caseCtxMenu')) {
        closeCaseContextMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeCaseContextMenu();
    });
    window.addEventListener('scroll', closeCaseContextMenu, { passive: true });
  }
}

function updateLiveTimersInDom() {
  if (!STATE.payload) return;
  const map = new Map();
  (STATE.payload.cases || []).forEach(c => map.set(c.case_id, c));
  (STATE.payload.subtask_cases || []).forEach(c => map.set(c.case_id, c));
  document.querySelectorAll('.live-timer').forEach(el => {
    const c = map.get(el.dataset.cid);
    if (!c) return;
    const lv = liveCaseSeconds(c);
    const k = el.dataset.kind;
    if (k === 'reply' && !c.c_reply_done && normNoActionBucket(c.reply_bucket) !== 'none' && normNoActionBucket(c.reply_bucket) !== 'no_action') el.textContent = fmtSec(lv.replySec);
    else if (k === 'qs' && !c.qs_done && normNoActionBucket(c.qs_bucket) !== 'none' && normNoActionBucket(c.qs_bucket) !== 'no_action') el.textContent = fmtSec(lv.qsSec);
    else if (k === 'fix' && !c.fix_done && normNoActionBucket(c.fix_bucket) !== 'none' && normNoActionBucket(c.fix_bucket) !== 'no_action') el.textContent = lv.fixSpeedSec != null ? fmtSec(lv.fixSpeedSec) + '/o' : fmtSec(lv.fixSec);
    else if (k === 'fix_raw' && !c.fix_done && normNoActionBucket(c.fix_bucket) !== 'none' && normNoActionBucket(c.fix_bucket) !== 'no_action') el.textContent = fmtSec(lv.fixSec);
    else if (k === 'qc2_dl' && !c.qc2_dl_done && c.qc2_dl_bucket !== 'no_action' && lv.qc2DlRemSec != null) el.textContent = 'Handover: ' + (lv.qc2DlRemSec >= 0 ? fmtSec(lv.qc2DlRemSec) + ' to DL' : 'Late ' + fmtSec(Math.abs(lv.qc2DlRemSec)));
    else if (k === 'qc2_ctrl' && c.is_in_qc2_now && c.qc2_ctrl_bucket !== 'no_action' && lv.qc2CtrlSec != null) el.textContent = (c.qc2_ctrl_bucket === 'over' ? '>30m: ' : 'QC2: ') + fmtSec(lv.qc2CtrlSec);
  });
}

// ---------------------------------------------------------------------------
// Rendering: Case Dossier Bottom-Sheet / Modal
// ---------------------------------------------------------------------------
function openDossier(caseId) {
  STATE.dossierCaseId = caseId;
  STATE.dossierTab = 'qs';
  document.getElementById('sheetBackdrop').classList.add('open');
  renderDossier();
  const c = findCaseById(caseId, STATE.activeMetric);
  if (c && !Array.isArray(c.all_comments) && !c._dossierLoading && isCloudMode()) {
    c._dossierLoading = true;
    const key = (String(c.case_id || '').endsWith('#sub') || (c.case_id && String(c.case_id).startsWith('IN-'))) ? c.subtask_id : c.task_id;
    const url = `${apiBase()}?action=dossier&key=${encodeURIComponent(key)}&date=${encodeURIComponent(c.client_comment_date_vn || c.created_date_vn || '')}`;
    fetch(url).then(r => r.json()).then(res => {
      c._dossierLoading = false;
      if (res && res.ok) {
        c.all_comments = res.all_comments || [];
        c.history = res.history || [];
        c.all_comments_count = c.all_comments.length;
        c.history_count = c.history.length;
      } else {
        c.all_comments = [];
        c.history = [];
      }
      if (STATE.dossierCaseId === caseId) renderDossier();
    }).catch(() => {
      c._dossierLoading = false;
      if (STATE.dossierCaseId === caseId) renderDossier();
    });
  }
}

function closeDossier() {
  STATE.dossierCaseId = null;
  document.getElementById('sheetBackdrop').classList.remove('open');
}

function copyVal(text, btn) {
  navigator.clipboard?.writeText(text);
  const old = btn.textContent;
  btn.textContent = '✓ Copied';
  setTimeout(() => { btn.textContent = old; }, 1200);
}

function renderDossier() {
  const c = findCaseById(STATE.dossierCaseId, STATE.activeMetric);
  if (!c) return;
  const lv = liveCaseSeconds(c);
  const isAi56Case = (c.reply_bucket === undefined);

  let tabBody = '';
  if (STATE.dossierTab === 'qs' && isAi56Case) {
    const isSub = c.qc2_ctrl_bucket !== undefined;
    tabBody = isSub ? `
      <div class="sh-section">
        <h4>🛡️ Subtask QC2 &amp; Quality Summary (VN Time)</h4>
        <div class="ai56-kv-grid">
          <div class="ai56-kv"><div class="ai56-k">Team · Operator</div><div class="ai56-v">${esc(c.team || 'Other')} · ${esc(c.operator || 'Unassigned')}</div></div>
          <div class="ai56-kv"><div class="ai56-k">Quality Controller</div><div class="ai56-v">${esc(c.quality_controller || 'Unassigned')}</div></div>
          <div class="ai56-kv"><div class="ai56-k">Deadline · First QC2 (VN)</div><div class="ai56-v">${esc(c.deadline_vn || '—')} → ${esc(c.first_qc2_vn || 'None')} (${esc(c.qc2_dl_fmt || '—')})</div></div>
          <div class="ai56-kv"><div class="ai56-k">QC2 Clock · Active · Wait</div><div class="ai56-v">${esc(c.qc2_ctrl_fmt || '0s')} · ${esc(c.qc2_active_fmt || '0s')} active · ${esc(c.qc2_wait_fmt || '0s')} wait</div></div>
          <div class="ai56-kv"><div class="ai56-k">Photos · Sec/Photo · Rejects</div><div class="ai56-v">${c.photos_total ?? 0} imgs · ${c.qc2_sec_per_photo != null ? esc(c.qc2_sec_per_photo + 's/img') : '—'} · ${c.reject_count ?? 0} rej</div></div>
          <div class="ai56-kv"><div class="ai56-k">CPP · Labels</div><div class="ai56-v">${c.cpp != null ? 'CPP ' + esc(c.cpp) : '—'} · ${esc(c.labels || '—')}</div></div>
        </div>
      </div>` : `
      <div class="sh-section">
        <h4>🛡️ Assignment Deviation Summary (VN Time)</h4>
        <div class="ai56-kv-grid">
          <div class="ai56-kv"><div class="ai56-k">Client · Created (VN)</div><div class="ai56-v">${esc(c.client_tag || 'Other')} · ${esc(c.created_vn || '—')}</div></div>
          <div class="ai56-kv"><div class="ai56-k">Assessment Points</div><div class="ai56-v">${esc(c.assessment_points || 'Unassessed')}</div></div>
          <div class="ai56-kv"><div class="ai56-k">Labels</div><div class="ai56-v">${esc(c.labels || 'No Label')}</div></div>
          <div class="ai56-kv"><div class="ai56-k">Linked Team / Operator / QS</div><div class="ai56-v">${esc(c.team || '—')} · ${esc(c.operator || '—')} · ${esc(c.quality_controller || '—')}</div></div>
        </div>
      </div>`;
  } else if (STATE.dossierTab === 'qs') {
    const clientTexts = (c.client_comments || []).map((cc, idx) =>
      `<div class="quote-block" style="margin-bottom:8px;"><b>#${idx + 1} · ${esc(cc.author)}</b> (${esc(cc.created_oslo)} Oslo)<br>${esc(cc.body)}</div>`
    ).join('') || `<div class="quote-block">${esc(c.client_comment_snippet || '—')}</div>`;

    const cReplyHtml = c.c_reply_done
      ? `<div class="quote-block" style="border-left-color:var(--green)"><b>${esc(c.c_reply_author)}</b> (${esc(c.c_reply_oslo)} Oslo)<br>${esc(c.c_reply_body)}</div>`
      : `<div class="quote-block" style="border-left-color:var(--amber);color:#92400e">⏳ Waiting for Coordinator (C-) public reply to client... (${fmtSec(lv.replySec)} elapsed)</div>`;

    const qt = c.qs_table;
    const qsHtml = c.qs_raw_body
      ? `<div class="author-banner">
           <span class="author-name">🛡️ ${esc(c.qs_author)} · Source: ${esc(c.qs_source)}</span>
           <span class="author-time">${qt && qt.has_time ? '⏱️ Self-Log: ' + esc(qt.total_log_fmt) : esc(c.qs_oslo)}</span>
         </div>
         ${formatRichJiraBody(c.qs_raw_body)}`
      : `<div class="qs-pending-banner">⏳ No QS Assessment Table posted yet (${fmtSec(lv.qsSec)} elapsed — Target &lt; 10m).</div>`;

    const pathsHtml = (c.input_path || c.output_path) ? `
      <div class="sh-section">
        <h4>📂 Storage Folders</h4>
        ${c.input_path ? `<div class="path-line"><span>IN: ${esc(c.input_path)}</span><button class="copy-btn" onclick="copyVal(${JSON.stringify(c.input_path)}, this)">Copy</button></div>` : ''}
        ${c.output_path ? `<div class="path-line"><span>OUT: ${esc(c.output_path)}</span><button class="copy-btn" onclick="copyVal(${JSON.stringify(c.output_path)}, this)">Copy</button></div>` : ''}
      </div>` : '';

    tabBody = `
      <div class="sh-section"><h4>👤 Client Comment(s)</h4>${clientTexts}</div>
      <div class="sh-section"><h4>✉️ Coordinator Public Reply to Client</h4>${cReplyHtml}</div>
      <div class="sh-section"><h4>🛡️ QS Assessment Table (${esc(c.qs_source || c.subtask_id)})</h4>${qsHtml}</div>
      <div class="sh-section">
        <h4>🚀 Subtask Fixing Speed</h4>
        <div class="ci-tri">
          <div class="ci-metric"><small>Total Output</small><b>${c.total_output != null ? c.total_output : '—'}</b></div>
          <div class="ci-metric"><small>Editing Time</small><b>${fmtSec(lv.fixSec)}</b></div>
          <div class="ci-metric"><small>Speed / Output</small><b>${lv.fixSpeedSec != null ? fmtSec(lv.fixSpeedSec) + '/o' : '—'}</b></div>
        </div>
      </div>
      ${pathsHtml}
    `;
  } else if (STATE.dossierTab === 'comments') {
    const cmts = c.all_comments;
    tabBody = !Array.isArray(cmts)
      ? `<div class="sh-section"><h4>💬 All Main Task Comments</h4><div style="color:var(--muted);padding:12px 0;">⏳ Loading full comments from Google Sheet...</div></div>`
      : `<div class="sh-section"><h4>💬 All Main Task Comments (${cmts.length})</h4>` + (
          cmts.length ? cmts.map(m => `
            <div class="client-msg-card" style="margin-bottom:10px;">
              <div class="author-banner">
                <span class="author-name">[${esc(m.category_label)}] ${esc(m.author)}</span>
                <span class="author-time">Norway ${esc(m.created_oslo)} · VN ${esc(m.created_vn)}</span>
              </div>
              ${formatRichJiraBody(m.body)}
            </div>`).join('') : '<div style="color:var(--muted)">No comments recorded.</div>'
        ) + `</div>`;
  } else {
    const hist = c.history;
    tabBody = !Array.isArray(hist)
      ? `<div class="sh-section"><h4>📜 Jira Changelog History</h4><div style="color:var(--muted);padding:12px 0;">⏳ Loading full changelog from Google Sheet...</div></div>`
      : `<div class="sh-section"><h4>📜 Jira Changelog History (${hist.length})</h4>` + (
          hist.length ? `<div class="qs-tbl-wrap"><table class="qs-tbl"><thead><tr><th>Time (Norway)</th><th>Author</th><th>Field</th><th>From → To</th></tr></thead><tbody>` +
            hist.map(h => `<tr><td style="font-family:var(--mono);white-space:nowrap">${esc(h.at_oslo)}</td><td>${esc(h.author)}</td><td><b>${esc(h.field)}</b></td><td>${esc(h.from)} → <b>${esc(h.to)}</b></td></tr>`).join('') +
            `</tbody></table></div>` : '<div style="color:var(--muted)">No history rows captured.</div>'
        ) + `</div>`;
  }

  document.getElementById('sheetContent').innerHTML = `
    <div class="sheet-handle"></div>
    <div class="sh-top">
      <div>
        <div class="sh-links">
          <a class="jira-link" href="${esc(caseJiraUrl(c))}" target="_blank" rel="noopener">${esc(c.task_id)} ↗</a>
          ${caseSubUrl(c) ? `<a class="jira-link" style="font-size:14px;color:var(--text-2)" href="${esc(caseSubUrl(c))}" target="_blank" rel="noopener">↳ ${esc(c.subtask_id)} ↗</a>` : ''}
          <span class="ci-badge cb-blue">${esc(c.client_tag)}</span>
          <span class="ci-badge" style="background:var(--gray-soft);color:var(--text-2)">${esc(c.status)}</span>
        </div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px">${esc(c.summary)}</div>
      </div>
      <button class="impala-btn impala-sm" style="width:116px;" onclick="closeDossier()" title="Close dossier">
        <span class="text">Close</span>
        <span class="icon"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M24 20.188l-8.315-8.209 8.2-8.282-3.697-3.697-8.212 8.318-8.31-8.203-3.666 3.666 8.321 8.24-8.206 8.313 3.666 3.666 8.237-8.318 8.285 8.203z"/></svg></span>
      </button>
    </div>

    <div class="milestones">
      <div class="ms-box ok">
        <div class="ms-lbl">1. Client Comment</div>
        <div class="ms-time">Norway ${esc(c.client_comment_oslo || '—')}</div>
        <div class="ms-val" style="color:var(--blue)">Logged ✓</div>
      </div>
      <div class="ms-box ${msCls(c.qs_bucket, lv.qsSec, 600)}">
        <div class="ms-lbl">2. QS Table (&lt;10m)</div>
        <div class="ms-time">${c.qs_done ? 'Norway ' + esc(c.qs_oslo) : (normNoActionBucket(c.qs_bucket) === 'no_action' ? 'No Action' : 'Waiting...')}</div>
        <div class="ms-val">${normNoActionBucket(c.qs_bucket) === 'none' ? '—' : (normNoActionBucket(c.qs_bucket) === 'no_action' ? 'No Action' : fmtSec(lv.qsSec))}</div>
      </div>
      <div class="ms-box ${msCls(c.reply_bucket, lv.replySec, 1800)}">
        <div class="ms-lbl">3. C- Reply (&lt;30m)</div>
        <div class="ms-time">${c.c_reply_done ? 'Norway ' + esc(c.c_reply_oslo) : (normNoActionBucket(c.reply_bucket) === 'no_action' ? 'No Action' : 'Waiting...')}</div>
        <div class="ms-val">${normNoActionBucket(c.reply_bucket) === 'none' ? '—' : (normNoActionBucket(c.reply_bucket) === 'no_action' ? 'No Action' : fmtSec(lv.replySec))}</div>
      </div>
      <div class="ms-box ${msCls(c.fix_bucket, lv.fixSpeedSec, 420)}">
        <div class="ms-lbl">4. Fix (&lt;7m/o)</div>
        <div class="ms-time">${c.fix_done ? 'Closed ' + esc(c.subtask_resolved_oslo) : (normNoActionBucket(c.fix_bucket) === 'no_action' ? 'No Action' : (c.fix_bucket === 'ongoing' ? 'Editing...' : 'Not started'))}</div>
        <div class="ms-val">${normNoActionBucket(c.fix_bucket) === 'no_action' ? 'No Action' : (lv.fixSpeedSec != null ? fmtSec(lv.fixSpeedSec) + '/o' : fmtSec(lv.fixSec))}</div>
      </div>
    </div>

    <div class="sh-tabs">
      <button class="sh-tab ${STATE.dossierTab === 'qs' ? 'active' : ''}" onclick="STATE.dossierTab='qs'; renderDossier();">🛡️ Overview &amp; QS Table</button>
      <button class="sh-tab ${STATE.dossierTab === 'comments' ? 'active' : ''}" onclick="STATE.dossierTab='comments'; renderDossier();">💬 All Comments (${c.all_comments_count != null ? c.all_comments_count : (c.all_comments || []).length})</button>
      <button class="sh-tab ${STATE.dossierTab === 'history' ? 'active' : ''}" onclick="STATE.dossierTab='history'; renderDossier();">📜 Changelog (${c.history_count != null ? c.history_count : (c.history || []).length})</button>
    </div>

    ${tabBody}
  `;
}

// ---------------------------------------------------------------------------
// Clocks, 1-Second Live Tick & 20-Second Auto-Poll
// ---------------------------------------------------------------------------
function updateClocks() {
  const now = new Date();
  const oslo = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now);
  const vn = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now);
  document.getElementById('dualClocks').textContent = `VN ${vn}  |  Norway ${oslo}`;
}

setInterval(() => {
  updateClocks();
  updateRefreshCountdown();
  if (STATE.payload) {
    renderHeader();
    if (STATE.view === 'details') updateLiveTimersInDom();
    if (STATE.dossierCaseId) renderDossier();
  }
}, 1000);

// Smart Auto-Poll (100+ Concurrent User Safe):
// - Cloud/GAS mode: 30s base + 0..8s random jitter (spreads 100 browsers evenly across time)
// - Local mode: 20s
// - Pauses automatically when browser tab is minimized/hidden; refreshes immediately on return!
// - Exponential backoff on consecutive errors (30s -> 60s -> 120s)
let _consecutivePollErrs = 0;
let _pollTimer = null;
let _nextPollAtMs = 0;

function updateTopbarHeightVar() {
  const tb = document.querySelector('.topbar');
  if (tb) {
    document.documentElement.style.setProperty('--topbar-h', `${Math.ceil(tb.getBoundingClientRect().height)}px`);
  }
}

let _topbarSwapped = false;
function updateTopbarDetailsSwap() {
  const brand = document.getElementById('topbarBrand');
  const crumb = document.getElementById('topbarDetailsCrumb');
  if (!brand || !crumb) return;

  let shouldSwap = false;
  if (STATE.view === 'details') {
    const hdr = document.querySelector('#viewDetails .details-header');
    const tb = document.querySelector('.topbar');
    if (hdr && tb) {
      const topbarH = tb.getBoundingClientRect().height;
      shouldSwap = hdr.getBoundingClientRect().bottom <= topbarH + 4;
    }
  }
  if (shouldSwap === _topbarSwapped) return;
  _topbarSwapped = shouldSwap;
  brand.style.display = shouldSwap ? 'none' : 'flex';
  crumb.style.display = shouldSwap ? 'flex' : 'none';
  updateTopbarHeightVar();
}

let _lastBuildCheckMs = 0;
async function checkLatestBuildAndAutoUpdate() {
  if (IS_LOCAL_HOST || !GAS_URL) return;
  const now = Date.now();
  if ((now - _lastBuildCheckMs) < 45000) return;
  _lastBuildCheckMs = now;
  try {
    const res = await fetch(`./version.json?_=${now}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const latest = String(data?.build || '').trim();
    if (!latest || latest === APP_BUILD) return;
    try {
      if (sessionStorage.getItem('andon_auto_reloaded') === latest) return;
      sessionStorage.setItem('andon_auto_reloaded', latest);
    } catch (_) {}
    showNotice('↻ New board update detected — refreshing...', 'warn');
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('_v', latest);
    setTimeout(() => window.location.replace(nextUrl.toString()), 250);
  } catch (_) {}
}

function scheduleNextPoll() {
  if (_pollTimer) clearTimeout(_pollTimer);
  const baseMs = GAS_URL ? 30000 : 20000;
  const jitterMs = GAS_URL ? Math.floor(Math.random() * 8000) : 0;
  const backoffMult = _consecutivePollErrs > 0 ? Math.min(4, Math.pow(2, _consecutivePollErrs - 1)) : 1;
  const delayMs = (baseMs + jitterMs) * backoffMult;
  _nextPollAtMs = Date.now() + delayMs;
  updateRefreshCountdown();
  _pollTimer = setTimeout(async () => {
    if (!document.hidden) {
      checkLatestBuildAndAutoUpdate();
      await fetchAndon(false, true);
      if (STATE.payload && !_consecutivePollErrs) {
        const { age } = getEffectiveLiveSync();
        showNotice(`✓ Refreshed${age != null ? ` · Jira ${age}s ago` : ''}`, 'ok');
        setTimeout(() => hideNotice(), 1800);
      }
    }
    scheduleNextPoll();
  }, delayMs);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (Date.now() - STATE.fetchedAtMs) > 15000) {
    fetchAndon(false, true);
  }
});

window.addEventListener('hashchange', () => {
  applyRouteFromHash(false);
  updateTopbarDetailsSwap();
});
let _gridResizeRaf = 0;
function onOverviewViewportChange() {
  if (STATE.payload && STATE.view === 'overview') {
    const cards = STATE.payload.cards || [];
    const grid = document.getElementById('cardsGrid');
    if (grid && cards.length) {
      const chassisW = grid.parentElement ? (grid.parentElement.clientWidth - 28) : (grid.clientWidth || 1200);
      const layout = chooseBalancedGridLayout(cards.length, chassisW);
      const sig = `${cards.length}:${layout.cols}:${layout.standbyCount}`;
      if (sig !== STATE._lastGridSig) {
        renderOverviewCards();
        return;
      }
    }
  }
  fitOverviewAvgTexts();
}

window.addEventListener('scroll', updateTopbarDetailsSwap, { passive: true });
window.addEventListener('resize', () => {
  updateTopbarHeightVar();
  updateTopbarDetailsSwap();
  if (_gridResizeRaf) cancelAnimationFrame(_gridResizeRaf);
  _gridResizeRaf = requestAnimationFrame(onOverviewViewportChange);
});
if (typeof ResizeObserver !== 'undefined') {
  const tbEl = document.querySelector('.topbar');
  if (tbEl) new ResizeObserver(updateTopbarHeightVar).observe(tbEl);
  const cardsEl = document.getElementById('cardsGrid');
  if (cardsEl) new ResizeObserver(() => requestAnimationFrame(onOverviewViewportChange)).observe(cardsEl);
}

updateTopbarHeightVar();
bindImageAttachmentPreviewEvents();
bindCaseContextMenuHandlers();
updateClocks();
checkLatestBuildAndAutoUpdate();
if (!applyRouteFromHash(true)) {
  syncUrlHash(false);
}
fetchAndon(true).finally(() => scheduleNextPoll());
