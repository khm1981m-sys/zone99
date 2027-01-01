// ---------------------------------------------------------------------------
// ZONE//99 — player profile, online leaderboard API with local fallback
// ---------------------------------------------------------------------------
import { faNum, uid } from './utils.js';
import { apiUrl } from './api.js';

const PROFILE_KEY = 'zone99.profile.v1';
const LOCAL_BOARD_KEY = 'zone99.leaderboard.v2';
const BOARD_CACHE_KEY = 'zone99.leaderboard.cache.v1';
// Online leaderboard API. The same Worker also serves the preview site; GitHub
// Pages calls it from another origin (CORS is enabled on the Worker).

const MAX_LOCAL = 50;
const NAME_CALLSIGNS = ['رادین', 'آرش', 'کیان', 'سام', 'نوید', 'پویا', 'شایان', 'مانی', 'سینا', 'اردلان', 'بردیا', 'فرزاد'];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    return false;
  }
}

export function sanitizeName(raw, fallback = 'مبارز') {
  let s = String(raw == null ? '' : raw);
  // Remove control characters and collapse whitespace.
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  // Keep it to 20 code points so Persian / emoji count fairly.
  s = Array.from(s).slice(0, 20).join('');
  if (!s) s = fallback;
  return s;
}

export function xpForLevel(level) {
  // Cumulative XP needed to reach `level` (level 1 = 0).
  const L = Math.max(1, Math.min(100, Math.round(Number(level) || 1)));
  let total = 0;
  for (let i = 1; i < L; i++) total += Math.round(100 * Math.pow(i, 1.5));
  return total;
}

export function levelFromXp(xp) {
  const x = Math.max(0, Number(xp) || 0);
  let level = 1;
  for (let L = 2; L <= 100; L++) {
    if (x >= xpForLevel(L)) level = L; else break;
  }
  return level;
}

export function getProfile() {
  let p = readJson(PROFILE_KEY, null);
  if (!p || typeof p !== 'object') {
    const name = `${NAME_CALLSIGNS[Math.floor(Math.random() * NAME_CALLSIGNS.length)]} ${faNum(Math.floor(100 + Math.random() * 900))}`;
    p = { name, muted: false, bestScore: 0, matches: 0, wins: 0, kills: 0, crates: 0, coins: 0, xp: 0, level: 1, ownedSkins: [], equippedSkin: '', mode: 'classic', playerId: '', authToken: '', authType: 'guest', email: '', synced: false, avatar: '' };
    writeJson(PROFILE_KEY, p);
  }
  return {
    name: sanitizeName(p.name || 'مبارز'),
    muted: !!p.muted,
    bestScore: Number.isFinite(p.bestScore) ? p.bestScore : 0,
    matches: Number.isFinite(p.matches) ? p.matches : 0,
    wins: Number.isFinite(p.wins) ? p.wins : 0,
    kills: Number.isFinite(p.kills) ? p.kills : 0,
    crates: Number.isFinite(p.crates) ? p.crates : 0,
    coins: Number.isFinite(p.coins) ? p.coins : 0,
    xp: Number.isFinite(p.xp) ? Math.max(0, p.xp) : 0,
    level: levelFromXp(Number.isFinite(p.xp) ? p.xp : 0),
    avatar: typeof p.avatar === 'string' ? p.avatar : '',
    ownedSkins: Array.isArray(p.ownedSkins) ? p.ownedSkins.filter((x) => typeof x === 'string') : [],
    equippedSkin: typeof p.equippedSkin === 'string' ? p.equippedSkin : '',
    mode: typeof p.mode === 'string' && p.mode ? p.mode : 'classic',
    view3d: !!p.view3d,
    playerId: typeof p.playerId === 'string' ? p.playerId : '',
    authToken: typeof p.authToken === 'string' ? p.authToken : '',
    authType: p.authType === 'google' ? 'google' : 'guest',
    email: typeof p.email === 'string' ? p.email : '',
    synced: !!p.synced,
  };
}

export function saveProfile(patch) {
  const cur = getProfile();
  const next = { ...cur, ...patch };
  if (patch && patch.name != null) next.name = sanitizeName(patch.name, cur.name);
  if (patch && patch.xp != null) next.xp = Math.max(0, Number(patch.xp) || 0);
  next.level = levelFromXp(next.xp);
  writeJson(PROFILE_KEY, next);
  return next;
}

export function recordMatchResult(result) {
  const cur = getProfile();
  const earnedXp = Math.max(0, Math.round((result.score || 0) / 5) + (result.kills || 0) * 10 + (result.result === 'win' ? 100 : 0));
  return saveProfile({
    matches: cur.matches + 1,
    wins: cur.wins + (result.result === 'win' ? 1 : 0),
    kills: cur.kills + (result.kills || 0),
    bestScore: Math.max(cur.bestScore, result.score || 0),
    xp: (cur.xp || 0) + earnedXp,
  });
}

// ---------------------------------------------------------------------------
// Local fallback board
// ---------------------------------------------------------------------------
export function getLocalScores() {
  const arr = readJson(LOCAL_BOARD_KEY, []);
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((e) => e && typeof e === 'object' && Number.isFinite(e.score))
    .map((e) => ({ ...e, isLocal: true }));
}

function sortBoard(entries) {
  return entries.slice().sort((a, b) => (
    (b.score - a.score) || (b.kills - a.kills) || ((a.createdAt || 0) - (b.createdAt || 0))
  ));
}

function rankEntries(entries) {
  return sortBoard(entries).map((e, i) => ({ ...e, rank: i + 1 }));
}

function saveLocalScore(payload) {
  const list = getLocalScores();
  if (payload.matchId && list.some((e) => e.matchId === payload.matchId)) {
    return rankEntries(list);
  }
  const entry = {
    name: sanitizeName(payload.name),
    score: Math.max(0, Math.round(payload.score || 0)),
    kills: Math.max(0, Math.round(payload.kills || 0)),
    placement: Math.max(1, Math.round(payload.placement || 36)),
    result: payload.result === 'win' ? 'win' : 'eliminated',
    damage: Math.max(0, Math.round(payload.damage || 0)),
    survived: Math.max(0, Math.round(payload.survived || 0)),
    coins: Math.max(0, Math.round(payload.coins || 0)),
    createdAt: Date.now(),
    matchId: payload.matchId || uid('local'),
    isLocal: true,
  };
  list.push(entry);
  const trimmed = sortBoard(list).slice(0, MAX_LOCAL);
  writeJson(LOCAL_BOARD_KEY, trimmed);
  return rankEntries(trimmed);
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function fetchWithTimeout(url, options = {}, ms = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Fetch JSON with a longer timeout and one retry. Slow cloud cold starts and
// short network drops should not push the board into offline mode.
const PROXY_BUILDERS = [
  (u) => u,
  (u) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
];

async function requestJson(url, options = {}, ms = 9000, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetchWithTimeout(url, options, ms);
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) throw new Error('Not JSON');
      return await res.json();
    } catch (err) {
      lastErr = err;
      // Client errors (except 429) will not get better by retrying.
      if (err.status && err.status < 500 && err.status !== 429) throw err;
      if (i < tries - 1) await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
    }
  }
  throw lastErr;
}

export async function fetchLeaderboard(period = 'daily') {
  const p = ['daily', 'monthly', 'yearly', 'all'].includes(String(period)) ? period : 'daily';
  try {
    const targetUrl = `${apiUrl('leaderboard')}?limit=50&period=${encodeURIComponent(p)}`;
    let data = null;
    let lastErr = null;
    for (const build of PROXY_BUILDERS) {
      try {
        data = await requestJson(build(targetUrl), { headers: { Accept: 'application/json' }, cache: 'no-store' }, 9000, 2);
        if (data && Array.isArray(data.entries)) break;
      } catch (e) { lastErr = e; data = null; }
    }
    if (!data || !Array.isArray(data.entries)) throw (lastErr || new Error('Bad payload'));
    const entries = data.entries.map((e, i) => ({
      rank: e.rank || i + 1, playerId: typeof e.playerId === 'string' ? e.playerId : '', name: sanitizeName(e.name || 'مبارز'), score: Math.round(e.score || 0),
      kills: Math.max(0, Math.round(e.kills || 0)), placement: Math.max(1, Math.round(e.placement || 21)),
      result: e.result === 'win' ? 'win' : 'eliminated', damage: Math.max(0, Math.round(e.damage || 0)),
      survived: Math.max(0, Math.round(e.survived || 0)), coins: Math.max(0, Math.round(Number(e.coins) || 0)),
      createdAt: Number(e.createdAt) || 0, isLocal: false, avatar: typeof e.avatar === 'string' ? e.avatar : '',
    }));
    const out = { entries, total: Number(data.total) || entries.length, offline: false, updatedAt: Number(data.updatedAt) || Date.now() };
    try { localStorage.setItem(BOARD_CACHE_KEY, JSON.stringify({ period: p, entries: out.entries, total: out.total, updatedAt: out.updatedAt })); } catch (e) {}
    return out;
  } catch (err) {
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(BOARD_CACHE_KEY) || 'null'); } catch (e) { cached = null; }
    if (cached && Array.isArray(cached.entries) && cached.period === p) {
      return { entries: cached.entries, total: cached.total || cached.entries.length, offline: true, stale: true, updatedAt: cached.updatedAt || Date.now(), error: String(err && err.message || err) };
    }
    const entries = rankEntries(getLocalScores()).slice(0, MAX_LOCAL);
    return { entries, total: entries.length, offline: true, error: String(err && err.message || err) };
  }
}

export async function submitScore(payload) {
  const playerId = /^Z99-[A-Z0-9]{6}$/.test(String(payload.playerId || '')) ? String(payload.playerId) : '';
  const body = {
    name: sanitizeName(payload.name),
    score: Math.round(payload.score || 0),
    kills: Math.round(payload.kills || 0),
    placement: Math.round(payload.placement || 21),
    result: payload.result === 'win' ? 'win' : 'eliminated',
    damage: Math.round(payload.damage || 0),
    survived: Math.round(payload.survived || 0),
    matchId: String(payload.matchId || uid('m')),
    playerId: playerId || undefined,
  };
  try {
    // Retrying is safe: the server treats the same matchId as a duplicate.
    const targetUrl = apiUrl('leaderboard');
    let data = null;
    let lastErr = null;
    for (const build of PROXY_BUILDERS) {
      try {
        data = await requestJson(build(targetUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
        }, 9000, 2);
        if (data && data.entry) break;
      } catch (e) { lastErr = e; data = null; }
    }
    if (!data || !data.entry) throw (lastErr || new Error('Bad payload'));
    return {
      ok: true, local: false, entry: { ...data.entry, isLocal: false },
      rank: data.rank || data.entry.rank || null, total: data.total || null,
    };
  } catch (err) {
    const ranked = saveLocalScore(body);
    const mine = ranked.find((e) => e.matchId === body.matchId) || ranked.find((e) => e.name === body.name);
    return {
      ok: false, local: true, entry: mine || { ...body, isLocal: true },
      rank: mine ? mine.rank : null, total: ranked.length, error: String(err && err.message || err),
    };
  }
}

/** Small helper for tests and UI: pull the player's best row from a board. */
export function findPlayerEntry(entries, name) {
  const n = sanitizeName(name);
  let best = null;
  for (const e of entries) {
    if (e.name === n && (!best || e.score > best.score)) best = e;
  }
  return best;
}
