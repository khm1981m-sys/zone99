// ---------------------------------------------------------------------------
// ZONE//99 — daily missions (three fresh objectives every local day)
// Progress is stored in localStorage and updated after each match result.
// ---------------------------------------------------------------------------
const STORAGE_KEY = 'zone99.missions.v1';

export const MISSION_POOL = [
  { id: 'play2', kind: 'matches', target: 2, title: 'دو بار وارد میدان شو', unit: 'نبرد', reward: 1 },
  { id: 'win1', kind: 'wins', target: 1, title: 'یک برد در میدان بگیر', unit: 'برد', reward: 2 },
  { id: 'top10', kind: 'top10', target: 1, title: 'در ۱۰ نفر اول تمام کن', unit: 'بار', reward: 1 },
  { id: 'kills3', kind: 'kills', target: 3, title: '۳ حذف در یک روز', unit: 'حذف', reward: 1 },
  { id: 'kills6', kind: 'kills', target: 6, title: '۶ حذف در یک روز', unit: 'حذف', reward: 2 },
  { id: 'damage600', kind: 'damage', target: 600, title: '۶۰۰ آسیب وارد کن', unit: 'آسیب', reward: 1 },
  { id: 'damage1200', kind: 'damage', target: 1200, title: '۱۲۰۰ آسیب وارد کن', unit: 'آسیب', reward: 2 },
  { id: 'survive300', kind: 'survived', target: 300, title: '۳۰۰ ثانیه زنده بمان', unit: 'ثانیه', reward: 1 },
  { id: 'airdrop1', kind: 'airdrops', target: 1, title: 'یک صندوق کمک‌هوایی باز کن', unit: 'صندوق', reward: 1 },
  { id: 'pickups8', kind: 'pickups', target: 8, title: '۸ آیتم غنیمت بردار', unit: 'آیتم', reward: 1 },
  { id: 'blitz1', kind: 'modeMatches', mode: 'blitz', target: 1, title: 'یک نبرد طوفان سریع بازی کن', unit: 'نبرد', reward: 1 },
  { id: 'hunter1', kind: 'modeMatches', mode: 'hunter', target: 1, title: 'یک نبرد شکارچی بازی کن', unit: 'نبرد', reward: 1 },
  { id: 'hardcore1', kind: 'modeMatches', mode: 'hardcore', target: 1, title: 'یک نبرد هاردکور بازی کن', unit: 'نبرد', reward: 2 },
];

export const DAILY_COUNT = 3;

/** Local calendar date as YYYY-MM-DD. */
export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function seededRandom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** Deterministic set of missions for a date key. */
export function pickDailyMissions(dateKey, count = DAILY_COUNT) {
  const rand = seededRandom(hashString(dateKey));
  const pool = MISSION_POOL.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = [];
  const kinds = new Set();
  for (const m of pool) {
    if (picked.length >= count) break;
    // Keep each day varied: one mission per kind.
    if (kinds.has(m.kind)) continue;
    kinds.add(m.kind);
    picked.push(m);
  }
  return picked;
}

function readStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch (err) {
    return null;
  }
}

function writeStore(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (err) {
    return false;
  }
}

function freshStore(dateKey) {
  return { date: dateKey, progress: {}, claimed: {} };
}

function loadForToday(dateKey) {
  const data = readStore();
  if (!data || data.date !== dateKey || typeof data.progress !== 'object' || !data.progress) {
    const fresh = freshStore(dateKey);
    writeStore(fresh);
    return fresh;
  }
  if (!data.claimed || typeof data.claimed !== 'object') data.claimed = {};
  return data;
}

/** Current day's missions with progress and completion flags. */
export function getDailyMissions(dateKey = todayKey()) {
  const store = loadForToday(dateKey);
  return pickDailyMissions(dateKey).map((m) => {
    const progress = Math.max(0, Math.min(m.target, Number(store.progress[m.id]) || 0));
    return {
      ...m,
      progress,
      completed: progress >= m.target,
      claimed: !!store.claimed[m.id],
    };
  });
}

function applyResult(mission, result) {
  const r = result || {};
  switch (mission.kind) {
    case 'matches': return 1;
    case 'wins': return r.result === 'win' ? 1 : 0;
    case 'top10': return (Number(r.placement) || 99) <= 10 ? 1 : 0;
    case 'kills': return Math.max(0, Number(r.kills) || 0);
    case 'damage': return Math.max(0, Number(r.damage) || 0);
    case 'survived': return Math.max(0, Number(r.survived) || 0);
    case 'airdrops': return Math.max(0, Number(r.airdrops) || 0);
    case 'pickups': return Math.max(0, Number(r.pickups) || 0);
    case 'modeMatches': return r.mode === mission.mode ? 1 : 0;
    default: return 0;
  }
}

/**
 * Add a finished match to today's missions.
 * Returns { missions, newlyCompleted } where newlyCompleted holds mission defs.
 */
export function recordMissionProgress(result, dateKey = todayKey()) {
  const store = loadForToday(dateKey);
  const missions = pickDailyMissions(dateKey);
  const newlyCompleted = [];
  for (const m of missions) {
    const prev = Math.max(0, Math.min(m.target, Number(store.progress[m.id]) || 0));
    const next = Math.min(m.target, prev + applyResult(m, result));
    if (prev < m.target && next >= m.target) newlyCompleted.push(m);
    store.progress[m.id] = next;
  }
  writeStore(store);
  return { missions: getDailyMissions(dateKey), newlyCompleted };
}

/** Claim a completed mission's reward. Returns the reward (0 if not claimable). */
export function claimMission(id, dateKey = todayKey()) {
  const store = loadForToday(dateKey);
  const mission = pickDailyMissions(dateKey).find((m) => m.id === id);
  if (!mission) return 0;
  const progress = Math.min(mission.target, Number(store.progress[id]) || 0);
  if (progress < mission.target || store.claimed[id]) return 0;
  store.claimed[id] = true;
  writeStore(store);
  return mission.reward || 1;
}

/** Small helper for tests: clear stored mission data. */
export function resetMissions() {
  try { localStorage.removeItem(STORAGE_KEY); } catch (err) { /* ignore */ }
}
