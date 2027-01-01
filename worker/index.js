// ---------------------------------------------------------------------------
// ZONE//99 — Cloudflare Worker: static assets + global leaderboard API (D1)
// ---------------------------------------------------------------------------
const SCORE_RULES = {
  firstPlace: 1500,
  kill: 120,
  damage: 0.6,
  survivalPerSecond: 1.2,
  survivalCap: 1200,
};
const TOTAL_PLAYERS = 21;
const MAX_NAME = 20;
const RATE_LIMIT_PER_MINUTE = 24;
const RATE_WINDOW_MS = 60_000;
const PLAYER_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_FRIENDS = 100;
// OAuth 2.0 Web client ID from Google Cloud Console. Set the same value as the
// Worker variable GOOGLE_CLIENT_ID (or import.meta.env.VITE_GOOGLE_CLIENT_ID in
// the game) to turn on Google sign-in. Empty = Google sign-in is disabled.
const GOOGLE_CLIENT_ID = '';

let schemaReady = null;

// The game is also served from GitHub Pages (a different origin), so the
// public leaderboard API allows cross-origin reads and score submissions.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function sanitizeName(raw) {
  let s = String(raw == null ? '' : raw);
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, MAX_NAME).join('');
  return s || 'مبارز';
}

function clampInt(value, lo, hi, fallback = lo) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function computeScore({ kills, placement, damage, survived }) {
  const place = Math.max(1, Math.min(TOTAL_PLAYERS, Math.round(Number.isFinite(Number(placement)) ? Number(placement) : TOTAL_PLAYERS)));
  const k = Math.max(0, Math.min(TOTAL_PLAYERS - 1, Number.isFinite(Number(kills)) ? Number(kills) : 0));
  const dmg = Math.max(0, Number.isFinite(Number(damage)) ? Number(damage) : 0);
  const surv = Math.max(0, Number.isFinite(Number(survived)) ? Number(survived) : 0);
  const placementScore = Math.round(SCORE_RULES.firstPlace / Math.pow(place, 0.75));
  const killScore = Math.round(k * SCORE_RULES.kill);
  const damageScore = Math.round(dmg * SCORE_RULES.damage);
  const survivalScore = Math.round(Math.min(surv, SCORE_RULES.survivalCap) * SCORE_RULES.survivalPerSecond);
  return Math.max(0, placementScore + killScore + damageScore + survivalScore);
}

function sanitizeMatchId(raw) {
  const s = String(raw == null ? '' : raw);
  if (/^[a-zA-Z0-9_-]{8,96}$/.test(s)) return s;
  return crypto.randomUUID();
}

async function hashIp(request) {
  try {
    const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local';
    const data = new TextEncoder().encode(`zone99:v1:${ip}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (err) {
    return 'unknown';
  }
}

// --- players, accounts and friends ---------------------------------------
function normalizePlayerId(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase();
  return /^Z99-[A-Z0-9]{6}$/.test(s) ? s : null;
}

function generatePlayerId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = 'Z99-';
  for (let i = 0; i < 6; i++) out += PLAYER_ID_ALPHABET[bytes[i] % PLAYER_ID_ALPHABET.length];
  return out;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeToken(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  return /^[a-f0-9]{24,96}$/.test(s) ? s : null;
}

function bytesToHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(Math.floor(String(hex).length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(String(hex).slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const salt = hexToBytes(parts[1]);
  const expected = parts[2];
  if (!salt.length || !expected) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  const actual = bytesToHex(new Uint8Array(bits));
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function sanitizePassword(raw) {
  const s = String(raw == null ? '' : raw);
  return s.length >= 6 && s.length <= 100 ? s : null;
}

function publicPlayer(row) {
  return {
    id: row.id,
    name: row.name,
    bestScore: Number(row.best_score) || 0,
    email: row.email || '',
    google: !!row.google_sub,
    coins: Number(row.coins) || 0,
    hasPassword: !!row.password_hash,
    createdAt: Number(row.created_at) || 0,
    avatar: row.avatar || '',
  };
}

// --- coins: sync local balance and transfer by player ID ------------------
function clampCoinCount(raw, max) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n)));
}

function parseVoice(raw) {
  if (!raw) return null;
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : null; } catch (err) { return null; }
}

function publicDuel(row) {
  return {
    id: row.id,
    seed: Number(row.seed) || 0,
    challengerId: row.challenger_id,
    challengerName: row.challenger_name,
    opponentId: row.opponent_id,
    opponentName: row.opponent_name,
    challengerScore: row.challenger_score == null ? null : Number(row.challenger_score),
    opponentScore: row.opponent_score == null ? null : Number(row.opponent_score),
    challengerX: row.challenger_x == null ? null : Number(row.challenger_x),
    challengerY: row.challenger_y == null ? null : Number(row.challenger_y),
    challengerAlive: !!Number(row.challenger_alive),
    challengerLiveAt: Number(row.challenger_live_at) || 0,
    challengerLiveScore: Number(row.challenger_live_score) || 0,
    opponentX: row.opponent_x == null ? null : Number(row.opponent_x),
    opponentY: row.opponent_y == null ? null : Number(row.opponent_y),
    opponentAlive: !!Number(row.opponent_alive),
    opponentLiveAt: Number(row.opponent_live_at) || 0,
    opponentLiveScore: Number(row.opponent_live_score) || 0,
    challengerVoice: parseVoice(row.challenger_voice),
    opponentVoice: parseVoice(row.opponent_voice),
    challengerVoiceAt: Number(row.challenger_voice_at) || 0,
    opponentVoiceAt: Number(row.opponent_voice_at) || 0,
    status: row.status,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

async function listDuels(env, playerId) {
  const res = await env.DB.prepare(
    'SELECT * FROM duels WHERE challenger_id = ?1 OR opponent_id = ?1 ORDER BY updated_at DESC LIMIT 20'
  ).bind(playerId).all();
  return ((res && res.results) || []).map(publicDuel);
}

async function loadDuel(env, rawId) {
  const id = String(rawId == null ? '' : rawId).trim().toUpperCase();
  if (!id || !/^D[A-F0-9]{8}$/.test(id)) return null;
  return env.DB.prepare('SELECT * FROM duels WHERE id = ?1').bind(id).first();
}

async function handleCreateDuel(request, env, me) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const friendId = normalizePlayerId(parsed.body.friendId || parsed.body.to);
  if (!friendId) return json({ error: 'invalid_player_id', message: 'Player ID looks like Z99-XXXXXX' }, 400);
  if (friendId === me.row.id) return json({ error: 'cannot_duel_self', message: 'You cannot duel yourself' }, 400);
  const opponent = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE id = ?1`).bind(friendId).first();
  if (!opponent) return json({ error: 'player_not_found', message: 'No player with this ID was found' }, 404);
  const open = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM duels WHERE status IN ('pending', 'active') AND
     ((challenger_id = ?1 AND opponent_id = ?2) OR (challenger_id = ?2 AND opponent_id = ?1))`
  ).bind(me.row.id, friendId).first();
  if (open && Number(open.n) >= 3) return json({ error: 'duel_limit', message: 'Too many open duels with this player' }, 400);
  const now = Date.now();
  const id = 'D' + bytesToHex(crypto.getRandomValues(new Uint8Array(4))).toUpperCase();
  const seed = (crypto.getRandomValues(new Uint32Array(1))[0] % 0x7fffffff) || 1;
  await env.DB.prepare(
    `INSERT INTO duels (id, seed, challenger_id, challenger_name, opponent_id, opponent_name, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?7)`
  ).bind(id, seed, me.row.id, me.row.name, friendId, opponent.name, now).run();
  const row = await loadDuel(env, id);
  return json({ ok: true, duel: publicDuel(row) }, 201);
}

async function handleAcceptDuel(env, me, duelId) {
  const d = await loadDuel(env, duelId);
  if (!d) return json({ error: 'duel_not_found', message: 'Duel not found' }, 404);
  if (d.opponent_id !== me.row.id) return json({ error: 'not_opponent', message: 'Only the challenged player can accept this duel' }, 403);
  if (d.status === 'pending') {
    await env.DB.prepare("UPDATE duels SET status = 'active', updated_at = ?2 WHERE id = ?1")
      .bind(d.id, Date.now()).run();
  }
  const row = await loadDuel(env, d.id);
  return json({ ok: true, duel: publicDuel(row) });
}

async function handleDuelScore(request, env, me, duelId) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const d = await loadDuel(env, duelId);
  if (!d) return json({ error: 'duel_not_found', message: 'Duel not found' }, 404);
  const isChallenger = d.challenger_id === me.row.id;
  const isOpponent = d.opponent_id === me.row.id;
  if (!isChallenger && !isOpponent) return json({ error: 'not_in_duel', message: 'You are not in this duel' }, 403);
  if (d.status === 'pending') return json({ error: 'duel_not_accepted', message: 'The duel is not accepted yet' }, 400);
  const score = clampInt(parsed.body.score, 0, 10000000, 0);
  const now = Date.now();
  if (d.status !== 'finished') {
    const prevC = d.challenger_score == null ? null : Number(d.challenger_score);
    const prevO = d.opponent_score == null ? null : Number(d.opponent_score);
    const cScore = isChallenger ? Math.max(prevC == null ? -1 : prevC, score) : prevC;
    const oScore = isOpponent ? Math.max(prevO == null ? -1 : prevO, score) : prevO;
    const both = cScore != null && oScore != null;
    const status = both ? 'finished' : 'active';
    await env.DB.prepare(
      'UPDATE duels SET challenger_score = ?2, opponent_score = ?3, status = ?4, updated_at = ?5 WHERE id = ?1'
    ).bind(d.id, cScore, oScore, status, now).run();
  }
  const row = await loadDuel(env, d.id);
  return json({ ok: true, duel: publicDuel(row) });
}

async function handleDuelLive(request, env, me, duelId) {
  const d = await loadDuel(env, duelId);
  if (!d) return json({ error: 'duel_not_found', message: 'Duel not found' }, 404);
  const isChallenger = d.challenger_id === me.row.id;
  const isOpponent = d.opponent_id === me.row.id;
  if (!isChallenger && !isOpponent) return json({ error: 'not_in_duel', message: 'You are not in this duel' }, 403);
  if (request.method === 'GET') return json({ ok: true, duel: publicDuel(d) });
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  if (d.status === 'pending') return json({ error: 'duel_not_accepted', message: 'The duel is not accepted yet' }, 400);
  const now = Date.now();
  if (d.status !== 'finished') {
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(100000, n)) : 0; };
    const x = num(parsed.body.x);
    const y = num(parsed.body.y);
    const alive = parsed.body.alive ? 1 : 0;
    const liveScore = clampInt(parsed.body.score, 0, 10000000, 0);
    if (isChallenger) {
      await env.DB.prepare(
        'UPDATE duels SET challenger_x = ?2, challenger_y = ?3, challenger_alive = ?4, challenger_live_at = ?5, challenger_live_score = ?6, updated_at = ?5 WHERE id = ?1'
      ).bind(d.id, x, y, alive, now, liveScore).run();
    } else {
      await env.DB.prepare(
        'UPDATE duels SET opponent_x = ?2, opponent_y = ?3, opponent_alive = ?4, opponent_live_at = ?5, opponent_live_score = ?6, updated_at = ?5 WHERE id = ?1'
      ).bind(d.id, x, y, alive, now, liveScore).run();
    }
  }
  const row = await loadDuel(env, d.id);
  return json({ ok: true, duel: publicDuel(row) });
}

async function handleDuelVoice(request, env, me, duelId) {
  const d = await loadDuel(env, duelId);
  if (!d) return json({ error: 'duel_not_found', message: 'Duel not found' }, 404);
  const isChallenger = d.challenger_id === me.row.id;
  const isOpponent = d.opponent_id === me.row.id;
  if (!isChallenger && !isOpponent) return json({ error: 'not_in_duel', message: 'You are not in this duel' }, 403);
  if (request.method === 'GET') return json({ ok: true, voice: publicDuel(d) });
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const now = Date.now();
  let stored = null;
  if (!parsed.body.hangup) {
    const sdp = String(parsed.body.sdp || '');
    const type = parsed.body.type === 'answer' ? 'answer' : 'offer';
    if (!sdp || sdp.length > 20000) return json({ error: 'invalid_voice', message: 'Invalid voice data' }, 400);
    stored = JSON.stringify({ sdp, type, at: now });
  }
  if (isChallenger) {
    await env.DB.prepare('UPDATE duels SET challenger_voice = ?2, challenger_voice_at = ?3, updated_at = ?3 WHERE id = ?1')
      .bind(d.id, stored, now).run();
  } else {
    await env.DB.prepare('UPDATE duels SET opponent_voice = ?2, opponent_voice_at = ?3, updated_at = ?3 WHERE id = ?1')
      .bind(d.id, stored, now).run();
  }
  const row = await loadDuel(env, d.id);
  return json({ ok: true, voice: publicDuel(row) });
}

async function handleSetPassword(request, env, me) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const password = sanitizePassword(parsed.body.password);
  if (!password) return json({ error: 'invalid_password', message: 'Password must be 6 to 100 characters' }, 400);
  if (me.row.password_hash) {
    const current = String(parsed.body.currentPassword || '');
    const ok = current ? await verifyPassword(current, me.row.password_hash) : false;
    if (!ok) return json({ error: 'wrong_password', message: 'Current password is required to change the password' }, 403);
  }
  const hash = await hashPassword(password);
  await env.DB.prepare('UPDATE players SET password_hash = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(me.row.id, hash, Date.now()).run();
  return json({ ok: true, hasPassword: true });
}

const recoverFailures = new Map();
const RECOVER_MAX_FAILURES = 10;
const RECOVER_WINDOW_MS = 10 * 60 * 1000;

function recoverBlocked(ipKey) {
  const rec = recoverFailures.get(ipKey);
  if (!rec) return false;
  if (Date.now() > rec.resetAt) { recoverFailures.delete(ipKey); return false; }
  return rec.count >= RECOVER_MAX_FAILURES;
}

function recordRecoverFailure(ipKey) {
  const now = Date.now();
  const rec = recoverFailures.get(ipKey);
  if (!rec || now > rec.resetAt) recoverFailures.set(ipKey, { count: 1, resetAt: now + RECOVER_WINDOW_MS });
  else rec.count += 1;
  if (recoverFailures.size > 5000) recoverFailures.clear();
}

async function handleRecoverAccount(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const id = normalizePlayerId(parsed.body.id);
  if (!id) return json({ error: 'invalid_player_id', message: 'Player ID looks like Z99-XXXXXX' }, 400);
  const password = String(parsed.body.password == null ? '' : parsed.body.password);
  if (!password) return json({ error: 'invalid_password', message: 'password is required' }, 400);
  const ipKey = await hashIp(request);
  if (recoverBlocked(ipKey)) {
    return json({ error: 'too_many_attempts', message: 'Too many wrong attempts. Try again later.' }, 429);
  }
  await ensureSchema(env);
  const row = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE id = ?1`).bind(id).first();
  if (!row) {
    recordRecoverFailure(ipKey);
    return json({ error: 'invalid_credentials', message: 'Player ID or password is wrong' }, 401);
  }
  if (!row.password_hash) {
    return json({ error: 'no_password', message: 'No password is set for this account' }, 400);
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) {
    recordRecoverFailure(ipKey);
    return json({ error: 'invalid_credentials', message: 'Player ID or password is wrong' }, 401);
  }
  recoverFailures.delete(ipKey);
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(24)));
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare('UPDATE players SET token_hash = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(id, tokenHash, Date.now()).run();
  return json({ ok: true, player: publicPlayer(row), token });
}

async function handleCoinsSync(request, env, me) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const local = clampCoinCount(parsed.body.coins, MAX_COIN_AMOUNT);
  const current = Number(me.row.coins) || 0;
  // Coins are earned on the device; the server keeps the highest known
  // balance so coins received from other players are never lost.
  const next = Math.max(current, local);
  if (next !== current) {
    await env.DB.prepare('UPDATE players SET coins = ?2, updated_at = ?3 WHERE id = ?1')
      .bind(me.row.id, next, Date.now()).run();
  }
  return json({ ok: true, coins: next });
}

async function handleCoinTransfer(request, env, me) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const toId = normalizePlayerId(parsed.body.to || parsed.body.toId || parsed.body.playerId);
  if (!toId) return json({ error: 'invalid_player_id', message: 'Player ID looks like Z99-XXXXXX' }, 400);
  if (toId === me.row.id) return json({ error: 'cannot_transfer_self', message: 'You cannot send coins to yourself' }, 400);
  const amountRaw = Number(parsed.body.amount);
  const amount = Number.isFinite(amountRaw) ? Math.round(amountRaw) : 0;
  if (amount < 1 || amount > MAX_TRANSFER_AMOUNT) {
    return json({ error: 'invalid_amount', message: 'Amount must be between 1 and 100000' }, 400);
  }
  const target = await env.DB.prepare('SELECT id, name FROM players WHERE id = ?1').bind(toId).first();
  if (!target) return json({ error: 'player_not_found', message: 'No player with this ID was found' }, 404);
  const stated = clampCoinCount(parsed.body.balance, MAX_COIN_AMOUNT);
  const current = Math.max(Number(me.row.coins) || 0, stated);
  if (current < amount) return json({ error: 'insufficient_coins', message: 'Not enough coins' }, 400);
  const next = current - amount;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE players SET coins = ?2, updated_at = ?3 WHERE id = ?1').bind(me.row.id, next, now),
    env.DB.prepare('UPDATE players SET coins = coins + ?2, updated_at = ?3 WHERE id = ?1').bind(toId, amount, now),
  ]);
  return json({ ok: true, coins: next, amount, to: { id: target.id, name: target.name } });
}

const PLAYER_COLS = 'id, name, email, google_sub, best_score, created_at, coins, password_hash, avatar, last_seen';
const MAX_COIN_AMOUNT = 1000000;
const MAX_TRANSFER_AMOUNT = 100000;

async function readJsonBody(request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return { error: json({ error: 'invalid_content_type', message: 'Content-Type must be application/json' }, 415) };
  }
  let body;
  try {
    body = await request.json();
  } catch (err) {
    return { error: json({ error: 'invalid_json', message: 'Request body must be valid JSON' }, 400) };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: json({ error: 'invalid_body', message: 'Request body must be an object' }, 400) };
  }
  return { body };
}

async function uniquePlayerId(env) {
  for (let i = 0; i < 6; i++) {
    const id = generatePlayerId();
    const exists = await env.DB.prepare('SELECT id FROM players WHERE id = ?1').bind(id).first();
    if (!exists) return id;
  }
  throw new Error('Could not allocate a player ID');
}

async function ensureSchema(env) {
  if (!env || !env.DB) throw new Error('D1 binding "DB" is not configured');
  if (!schemaReady) {
    schemaReady = (async () => {
      // Existing deployments created the scores table before player_id existed;
      // add the column lazily so old databases keep working.
      try { await env.DB.prepare('ALTER TABLE scores ADD COLUMN player_id TEXT').run(); } catch (err) { /* column already exists */ }
      try { await env.DB.prepare('ALTER TABLE players ADD COLUMN coins INTEGER NOT NULL DEFAULT 0').run(); } catch (err) { /* column already exists */ }
      try { await env.DB.prepare('ALTER TABLE players ADD COLUMN password_hash TEXT').run(); } catch (err) { /* column already exists */ }
      try { await env.DB.prepare('ALTER TABLE players ADD COLUMN avatar TEXT').run(); } catch (err) { /* column already exists */ }
      try { await env.DB.prepare('ALTER TABLE players ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0').run(); } catch (err) { /* column already exists */ }
      for (const col of [
        'challenger_x REAL', 'challenger_y REAL', 'challenger_alive INTEGER NOT NULL DEFAULT 0',
        'challenger_live_at INTEGER NOT NULL DEFAULT 0', 'challenger_live_score INTEGER NOT NULL DEFAULT 0',
        'opponent_x REAL', 'opponent_y REAL', 'opponent_alive INTEGER NOT NULL DEFAULT 0',
        'opponent_live_at INTEGER NOT NULL DEFAULT 0', 'opponent_live_score INTEGER NOT NULL DEFAULT 0',
        'challenger_voice TEXT', 'opponent_voice TEXT',
        'challenger_voice_at INTEGER NOT NULL DEFAULT 0', 'opponent_voice_at INTEGER NOT NULL DEFAULT 0',
      ]) {
        try { await env.DB.prepare(`ALTER TABLE duels ADD COLUMN ${col}`).run(); } catch (err) { /* column already exists */ }
      }
      await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        score INTEGER NOT NULL,
        kills INTEGER NOT NULL,
        placement INTEGER NOT NULL,
        result TEXT NOT NULL,
        damage INTEGER NOT NULL,
        survived INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        ip_hash TEXT,
        player_id TEXT
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores(score DESC, kills DESC, created_at ASC)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_player ON scores(player_id, created_at)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_recent ON scores(created_at DESC)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_ip ON scores(ip_hash, created_at)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS players (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT,
        google_sub TEXT,
        email TEXT,
        best_score INTEGER NOT NULL DEFAULT 0,
        coins INTEGER NOT NULL DEFAULT 0,
        password_hash TEXT,
        avatar TEXT,
        last_seen INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_players_token ON players(token_hash)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_players_google ON players(google_sub)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS friends (
        player_id TEXT NOT NULL,
        friend_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (player_id, friend_id)
      )`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS duels (
        id TEXT PRIMARY KEY,
        seed INTEGER NOT NULL,
        challenger_id TEXT NOT NULL,
        challenger_name TEXT NOT NULL,
        opponent_id TEXT NOT NULL,
        opponent_name TEXT NOT NULL,
        challenger_score INTEGER,
        opponent_score INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        challenger_x REAL,
        challenger_y REAL,
        challenger_alive INTEGER NOT NULL DEFAULT 0,
        challenger_live_at INTEGER NOT NULL DEFAULT 0,
        challenger_live_score INTEGER NOT NULL DEFAULT 0,
        opponent_x REAL,
        opponent_y REAL,
        opponent_alive INTEGER NOT NULL DEFAULT 0,
        opponent_live_at INTEGER NOT NULL DEFAULT 0,
        opponent_live_score INTEGER NOT NULL DEFAULT 0,
        challenger_voice TEXT,
        opponent_voice TEXT,
        challenger_voice_at INTEGER NOT NULL DEFAULT 0,
        opponent_voice_at INTEGER NOT NULL DEFAULT 0
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_duels_challenger ON duels(challenger_id, updated_at)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_duels_opponent ON duels(opponent_id, updated_at)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        player_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages(created_at DESC)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS game_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`),
    ]);
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  }
  return schemaReady;
}

function rowToEntry(row, rank) {
  return {
    id: row.id,
    playerId: row.player_id || '',
    rank,
    name: row.name,
    score: row.score,
    kills: row.kills,
    placement: row.placement,
    result: row.result === 'win' ? 'win' : 'eliminated',
    damage: row.damage,
    survived: row.survived,
    coins: Math.max(0, Math.round(Number(row.coins) || 0)),
    createdAt: row.created_at,
    avatar: row.avatar || '',
  };
}

async function computeRank(env, score, kills, createdAt) {
  // Rank among players, using each player's best score only.
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM (
       SELECT player_id, MAX(score) AS best_score FROM scores WHERE player_id IS NOT NULL GROUP BY player_id
     ) WHERE best_score > ?1`
  ).bind(score).first();
  return (row && Number(row.n) ? Number(row.n) : 0) + 1;
}

function periodStart(period) {
  const now = new Date();
  if (period === 'daily') {
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }
  if (period === 'monthly') {
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  }
  if (period === 'yearly') {
    return Date.UTC(now.getUTCFullYear(), 0, 1);
  }
  return 0;
}

async function handleGetLeaderboard(env, url) {
  await ensureSchema(env);
  const limit = clampInt(url.searchParams.get('limit') || 50, 1, 100, 50);
  const periodRaw = String(url.searchParams.get('period') || 'daily').toLowerCase();
  const period = ['daily', 'monthly', 'yearly', 'all'].includes(periodRaw) ? periodRaw : 'daily';
  const since = period === 'all' ? 0 : periodStart(period);
  const [list, count] = await Promise.all([
    // One row per player: keep only each player's best score in this period.
    env.DB.prepare(
      `SELECT id, player_id, name, score, kills, placement, result, damage, survived, created_at, coins, avatar FROM (
         SELECT s.id, s.player_id AS player_id, COALESCE(p.name, s.name) AS name, s.score, s.kills, s.placement, s.result,
                s.damage, s.survived, s.created_at, COALESCE(p.coins, 0) AS coins, p.avatar AS avatar,
                ROW_NUMBER() OVER (
                  PARTITION BY s.player_id ORDER BY s.score DESC, s.kills DESC, s.created_at ASC
                ) AS rn
         FROM scores s LEFT JOIN players p ON p.id = s.player_id
         WHERE s.player_id IS NOT NULL AND s.created_at >= ?2
       )
       WHERE rn = 1
       ORDER BY score DESC, kills DESC, created_at ASC LIMIT ?1`
    ).bind(limit, since).all(),
    env.DB.prepare('SELECT COUNT(DISTINCT player_id) AS n FROM scores WHERE player_id IS NOT NULL AND created_at >= ?1').bind(since).first(),
  ]);
  const rows = (list && list.results) || [];
  const entries = rows.map((row, i) => rowToEntry(row, i + 1));
  return json({ entries, total: count && Number(count.n) ? Number(count.n) : entries.length, updatedAt: Date.now(), period });
}

async function requirePlayer(request, env) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+([a-fA-F0-9]{24,96})$/.exec(header.trim());
  if (!match) return { error: json({ error: 'unauthorized', message: 'A valid player token is required' }, 401) };
  await ensureSchema(env);
  const tokenHash = await sha256Hex(match[1].toLowerCase());
  const row = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE token_hash = ?1`).bind(tokenHash).first();
  if (!row) return { error: json({ error: 'unauthorized', message: 'Unknown player token' }, 401) };
  return { row, tokenHash };
}

async function handleGuestLogin(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body;
  const token = sanitizeToken(body.token);
  if (!token) return json({ error: 'invalid_token', message: 'token must be 24-96 hex characters' }, 400);
  const name = sanitizeName(body.name);
  const tokenHash = await sha256Hex(token);
  await ensureSchema(env);
  const now = Date.now();
  const existing = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE token_hash = ?1`).bind(tokenHash).first();
  if (existing) {
    await env.DB.prepare('UPDATE players SET name = ?2, updated_at = ?3 WHERE id = ?1').bind(existing.id, name, now).run();
    return json({ ok: true, player: publicPlayer({ ...existing, name }), token });
  }
  let id = normalizePlayerId(body.id);
  if (id) {
    const taken = await env.DB.prepare('SELECT id FROM players WHERE id = ?1').bind(id).first();
    if (taken) return json({ error: 'id_taken', message: 'This player ID is already in use' }, 409);
  } else {
    id = await uniquePlayerId(env);
  }
  await env.DB.prepare(
    'INSERT INTO players (id, name, token_hash, best_score, created_at, updated_at) VALUES (?1, ?2, ?3, 0, ?4, ?5)'
  ).bind(id, name, tokenHash, now, now).run();
  return json({ ok: true, player: { id, name, bestScore: 0, email: '', google: false, createdAt: now }, token }, 201);
}

async function verifyGoogleCredential(credential, clientId) {
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!res.ok) return null;
  let info;
  try {
    info = await res.json();
  } catch (err) {
    return null;
  }
  if (!info || !info.sub || info.aud !== clientId) return null;
  const verified = info.email_verified === true || info.email_verified === 'true';
  return { sub: String(info.sub), email: verified ? String(info.email || '') : '', name: sanitizeName(info.name || 'مبارز') };
}

async function handleGoogleLogin(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const clientId = (env && env.GOOGLE_CLIENT_ID) || GOOGLE_CLIENT_ID;
  if (!clientId) {
    return json({ error: 'google_not_configured', message: 'Google sign-in is not configured on the server yet.' }, 503);
  }
  const credential = String(parsed.body.credential || '');
  if (!credential) return json({ error: 'invalid_credential', message: 'credential is required' }, 400);
  const info = await verifyGoogleCredential(credential, clientId);
  if (!info) return json({ error: 'invalid_google_token', message: 'Google credential could not be verified' }, 401);
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24))).map((b) => b.toString(16).padStart(2, '0')).join('');
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const wantedName = typeof parsed.body.name === 'string' && parsed.body.name.trim() ? sanitizeName(parsed.body.name) : '';
  await ensureSchema(env);
  const existing = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE google_sub = ?1`).bind(info.sub).first();
  if (existing) {
    const name = wantedName || existing.name || info.name;
    const email = info.email || existing.email || '';
    await env.DB.prepare('UPDATE players SET name = ?2, email = ?3, token_hash = ?4, updated_at = ?5 WHERE id = ?1')
      .bind(existing.id, name, email, tokenHash, now).run();
    return json({ ok: true, player: publicPlayer({ ...existing, name, email, google_sub: info.sub }), token });
  }
  const id = await uniquePlayerId(env);
  const name = wantedName || info.name;
  await env.DB.prepare(
    'INSERT INTO players (id, name, token_hash, google_sub, email, best_score, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)'
  ).bind(id, name, tokenHash, info.sub, info.email || '', now, now).run();
  return json({ ok: true, player: { id, name, bestScore: 0, email: info.email || '', google: true, createdAt: now }, token }, 201);
}

async function handleUpdateMe(request, env, row) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const name = sanitizeName(parsed.body.name);
  await env.DB.prepare('UPDATE players SET name = ?2, updated_at = ?3 WHERE id = ?1').bind(row.id, name, Date.now()).run();
  return json({ ok: true, player: publicPlayer({ ...row, name }) });
}

const MAX_AVATAR_CHARS = 150000;

function sanitizeAvatar(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (s.length > MAX_AVATAR_CHARS) return null;
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s)) return null;
  return s;
}

async function handleAvatarUpload(request, env, me) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const avatar = sanitizeAvatar(parsed.body.avatar);
  if (avatar === null) return json({ error: 'invalid_avatar', message: 'Avatar must be a small image data URL' }, 400);
  await env.DB.prepare('UPDATE players SET avatar = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(me.row.id, avatar || null, Date.now()).run();
  return json({ ok: true, player: publicPlayer({ ...me.row, avatar }) });
}

async function handlePing(env, me) {
  const now = Date.now();
  await env.DB.prepare('UPDATE players SET last_seen = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(me.row.id, now, now).run();
  return json({ ok: true, lastSeen: now });
}

async function handleOnlinePlayers(env) {
  await ensureSchema(env);
  const cutoff = Date.now() - 120000;
  const res = await env.DB.prepare(
    'SELECT id, name, avatar, best_score, last_seen FROM players WHERE last_seen >= ?1 ORDER BY last_seen DESC LIMIT 100'
  ).bind(cutoff).all();
  const players = ((res && res.results) || []).map((r) => ({
    id: r.id,
    name: r.name,
    avatar: r.avatar || '',
    bestScore: Number(r.best_score) || 0,
    lastSeen: Number(r.last_seen) || 0,
  }));
  return json({ players, count: players.length, updatedAt: Date.now() });
}

async function listFriends(env, playerId) {
  const res = await env.DB.prepare(
    `SELECT p.id, p.name, p.best_score, p.google_sub, p.created_at, p.avatar, f.created_at AS added_at
     FROM friends f JOIN players p ON p.id = f.friend_id
     WHERE f.player_id = ?1 ORDER BY f.created_at DESC LIMIT ?2`
  ).bind(playerId, MAX_FRIENDS).all();
  return ((res && res.results) || []).map((r) => ({
    id: r.id, name: r.name, bestScore: Number(r.best_score) || 0, addedAt: Number(r.added_at) || 0, avatar: r.avatar || '',
  }));
}

async function handleAddFriend(request, env, me) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const friendId = normalizePlayerId(parsed.body.friendId || parsed.body.id);
  if (!friendId) return json({ error: 'invalid_player_id', message: 'Player ID looks like Z99-XXXXXX' }, 400);
  if (friendId === me.id) return json({ error: 'cannot_add_self', message: 'You cannot add yourself' }, 400);
  const friend = await env.DB.prepare(`SELECT ${PLAYER_COLS} FROM players WHERE id = ?1`).bind(friendId).first();
  if (!friend) return json({ error: 'friend_not_found', message: 'No player with this ID was found' }, 404);
  const newCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM friends WHERE player_id = ?1').bind(me.id).first();
  if (newCount && Number(newCount.n) >= MAX_FRIENDS) {
    return json({ error: 'friend_limit', message: 'Friend list is full' }, 400);
  }
  const now = Date.now();
  // Friendships are mutual: both players see each other after one adds the other.
  await env.DB.prepare('INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?1, ?2, ?3)')
    .bind(me.id, friendId, now).run();
  await env.DB.prepare('INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?1, ?2, ?3)')
    .bind(friendId, me.id, now).run();
  return json({ ok: true, friend: { id: friend.id, name: friend.name, bestScore: Number(friend.best_score) || 0, addedAt: now } }, 201);
}

async function handleRemoveFriend(env, me, rawId) {
  let decoded = rawId;
  try { decoded = decodeURIComponent(rawId); } catch (err) { /* keep raw */ }
  const friendId = normalizePlayerId(decoded);
  if (!friendId) return json({ error: 'invalid_player_id', message: 'Player ID looks like Z99-XXXXXX' }, 400);
  await env.DB.prepare('DELETE FROM friends WHERE (player_id = ?1 AND friend_id = ?2) OR (player_id = ?2 AND friend_id = ?1)')
    .bind(me.id, friendId).run();
  return json({ ok: true });
}

async function handlePostScore(request, env) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return json({ error: 'invalid_content_type', message: 'Content-Type must be application/json' }, 415);
  }
  let body;
  try {
    body = await request.json();
  } catch (err) {
    return json({ error: 'invalid_json', message: 'Request body must be valid JSON' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'invalid_body', message: 'Request body must be an object' }, 400);
  }

  const name = sanitizeName(body.name);
  const kills = clampInt(body.kills, 0, TOTAL_PLAYERS - 1, 0);
  const placement = clampInt(body.placement, 1, TOTAL_PLAYERS, TOTAL_PLAYERS);
  const damage = clampInt(body.damage, 0, 60000, 0);
  const survived = clampInt(body.survived, 0, 1800, 0);
  const result = placement === 1 ? 'win' : 'eliminated';
  const score = computeScore({ kills, placement, damage, survived });
  const matchId = sanitizeMatchId(body.matchId);
  const now = Date.now();
  const ipHash = await hashIp(request);

  await ensureSchema(env);

  // Simple per-IP rate limit backed by D1 (survives isolate restarts).
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM scores WHERE ip_hash = ?1 AND created_at > ?2'
  ).bind(ipHash, now - RATE_WINDOW_MS).first();
  if (recent && Number(recent.n) >= RATE_LIMIT_PER_MINUTE) {
    return json({ error: 'rate_limited', message: 'Too many score submissions. Try again in a minute.' }, 429);
  }

  // Duplicate submissions (same match) are idempotent.
  const existing = await env.DB.prepare(
    'SELECT id, name, score, kills, placement, result, damage, survived, created_at FROM scores WHERE match_id = ?1'
  ).bind(matchId).first();
  if (existing) {
    const rank = await computeRank(env, existing.score, existing.kills, existing.created_at);
    const total = await env.DB.prepare('SELECT COUNT(DISTINCT player_id) AS n FROM scores WHERE player_id IS NOT NULL').first();
    return json({ ok: true, duplicate: true, entry: rowToEntry(existing, rank), rank, total: total ? Number(total.n) : 1 });
  }

  const submittedBy = normalizePlayerId(body.playerId);
  // Every finished match goes on the board, even when the player row has not
  // been created yet (a valid player ID is enough).
  const playerIdToStore = submittedBy;
  let submitterAvatar = '';
  if (submittedBy) {
    const playerExists = await env.DB.prepare('SELECT id, avatar FROM players WHERE id = ?1').bind(submittedBy).first();
    if (playerExists) {
      submitterAvatar = playerExists.avatar || '';
      await env.DB.prepare('UPDATE players SET best_score = MAX(best_score, ?2), updated_at = ?3 WHERE id = ?1')
        .bind(submittedBy, score, now).run();
    }
  }

  const inserted = await env.DB.prepare(
    `INSERT INTO scores (match_id, name, score, kills, placement, result, damage, survived, created_at, ip_hash, player_id)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
  ).bind(matchId, name, score, kills, placement, result, damage, survived, now, ipHash, playerIdToStore).run();

  const row = {
    id: inserted && inserted.meta ? inserted.meta.last_row_id : null,
    name, score, kills, placement, result, damage, survived, created_at: now, avatar: submitterAvatar, player_id: playerIdToStore,
  };
  const rank = await computeRank(env, score, kills, now);
  const total = await env.DB.prepare('SELECT COUNT(DISTINCT player_id) AS n FROM scores WHERE player_id IS NOT NULL').first();
  return json({ ok: true, entry: rowToEntry(row, rank), rank, total: total ? Number(total.n) : 1 }, 201);
}

export { computeScore, sanitizeName, clampInt };

async function handleSendChat(request, env, auth) {
  await ensureSchema(env);
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  const text = String(body.text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
  if (!text) return json({ error: 'empty_message' }, 400);
  const now = Date.now();
  await env.DB.prepare('INSERT INTO chat_messages (player_id, player_name, text, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(auth.row.id, auth.row.name, text, now).run();
  return json({ ok: true, created_at: now });
}

async function handleGetChat(env, url) {
  await ensureSchema(env);
  const limit = clampInt(url.searchParams.get('limit') || 50, 1, 100, 50);
  const since = Number(url.searchParams.get('since') || 0);
  const rows = await env.DB.prepare(
    'SELECT id, player_id, player_name, text, created_at FROM chat_messages WHERE created_at > ?1 ORDER BY created_at ASC LIMIT ?2'
  ).bind(since, limit).all();
  const messages = (rows && rows.results) || [];
  return json({ ok: true, messages });
}

const DEFAULT_ADMIN_PLAYER_IDS = 'Z99-ECJZ52';

function adminPlayerIds(env) {
  const raw = (env && env.ADMIN_PLAYER_IDS) ? env.ADMIN_PLAYER_IDS : DEFAULT_ADMIN_PLAYER_IDS;
  return new Set(String(raw).split(/[\s,]+/).map((s) => s.trim().toUpperCase()).filter(Boolean));
}

function isAdminPlayer(me, env) {
  return adminPlayerIds(env).has(String(me && me.row && me.row.id || '').toUpperCase());
}

function sanitizeCoinEvent(body) {
  const required = clampInt(body && body.required, 1, 100, 10);
  const reward = clampInt(body && body.reward, 0, 100000, 0);
  const active = body && body.active === false ? false : true;
  return { required, reward, active };
}

async function readCoinEvent(env) {
  await ensureSchema(env);
  const row = await env.DB.prepare('SELECT value, updated_at FROM game_settings WHERE key = ?1').bind('coin_event').first();
  if (!row) return { required: 10, reward: 2000, active: false, updatedAt: 0 };
  let data = {};
  try { data = JSON.parse(row.value || '{}'); } catch (err) { data = {}; }
  return {
    required: Math.max(1, Math.round(Number(data.required) || 10)),
    reward: Math.max(0, Math.round(Number(data.reward) || 0)),
    active: !!data.active,
    updatedAt: Number(row.updated_at) || 0,
  };
}

async function handleGetCoinEvent(env) {
  const ev = await readCoinEvent(env);
  return json({ ok: true, event: ev });
}

async function handleSetCoinEvent(request, env, me) {
  if (!isAdminPlayer(me, env)) return json({ error: 'forbidden', message: 'Only the event owner can change this' }, 403);
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const ev = sanitizeCoinEvent(parsed.body || {});
  const now = Date.now();
  await ensureSchema(env);
  await env.DB.prepare(
    'INSERT INTO game_settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3'
  ).bind('coin_event', JSON.stringify(ev), now).run();
  return json({ ok: true, event: { ...ev, updatedAt: now } });
}

const SERVER_STATE_KEY = 'server_state';

async function readServerState(env) {
  await ensureSchema(env);
  const row = await env.DB.prepare('SELECT value, updated_at FROM game_settings WHERE key = ?1').bind(SERVER_STATE_KEY).first();
  if (!row) return { off: false, updatedAt: 0 };
  let data = {};
  try { data = JSON.parse(row.value || '{}'); } catch (err) { data = {}; }
  return { off: !!data.off, updatedAt: Number(row.updated_at) || 0 };
}

async function handleGetServerState(env) {
  const st = await readServerState(env);
  return json({ ok: true, state: st });
}

async function handleSetServerState(request, env, me) {
  if (!isAdminPlayer(me, env)) return json({ error: 'forbidden', message: 'Only the server owner can change this' }, 403);
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const off = !!(parsed.body && parsed.body.off === true);
  const now = Date.now();
  await ensureSchema(env);
  await env.DB.prepare(
    'INSERT INTO game_settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3'
  ).bind(SERVER_STATE_KEY, JSON.stringify({ off }), now).run();
  return json({ ok: true, state: { off, updatedAt: now } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    try {
      if (url.pathname === '/api/health') {
        return json({ ok: true, service: 'zone99', time: Date.now() });
      }
      if (url.pathname === '/api/leaderboard') {
        if (request.method === 'GET') return await handleGetLeaderboard(env, url);
        if (request.method === 'POST') return await handlePostScore(request, env);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (url.pathname === '/api/players/guest') {
        if (request.method === 'POST') return await handleGuestLogin(request, env);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/players/google') {
        if (request.method === 'POST') return await handleGoogleLogin(request, env);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/players/me') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'GET') return json({ ok: true, player: publicPlayer(auth.row) });
        if (request.method === 'PATCH') return await handleUpdateMe(request, env, auth.row);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, PATCH' });
      }
      if (url.pathname === '/api/players/avatar') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'POST') return await handleAvatarUpload(request, env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/players/ping') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'POST') return await handlePing(env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/players/online') {
        if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });
        return await handleOnlinePlayers(env);
      }
      if (url.pathname === '/api/coins/sync') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'POST') return await handleCoinsSync(request, env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/coins/transfer') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'POST') return await handleCoinTransfer(request, env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/players/password') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'POST') return await handleSetPassword(request, env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
      }
      if (url.pathname === '/api/players/recover') {
        if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
        return await handleRecoverAccount(request, env);
      }
      if (url.pathname === '/api/duels') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'GET') return json({ ok: true, duels: await listDuels(env, auth.row.id) });
        if (request.method === 'POST') return await handleCreateDuel(request, env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (url.pathname.startsWith('/api/duels/')) {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        const parts = url.pathname.slice('/api/duels/'.length).split('/');
        const duelId = parts[0] || '';
        const action = parts[1] || '';
        if (action === 'accept') {
          if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
          return await handleAcceptDuel(env, auth, duelId);
        }
        if (action === 'score') {
          if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
          return await handleDuelScore(request, env, auth, duelId);
        }
        if (action === 'live') {
          if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
          return await handleDuelLive(request, env, auth, duelId);
        }
        if (action === 'voice') {
          if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
          return await handleDuelVoice(request, env, auth, duelId);
        }
        return json({ error: 'not_found' }, 404);
      }
      if (url.pathname === '/api/friends') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'GET') return json({ ok: true, friends: await listFriends(env, auth.row.id) });
        if (request.method === 'POST') return await handleAddFriend(request, env, auth.row);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (url.pathname.startsWith('/api/friends/')) {
        if (request.method !== 'DELETE') return json({ error: 'method_not_allowed' }, 405, { Allow: 'DELETE' });
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        return await handleRemoveFriend(env, auth.row, url.pathname.slice('/api/friends/'.length));
      }
      if (url.pathname === '/api/chat') {
        const auth = await requirePlayer(request, env);
        if (auth.error) return auth.error;
        if (request.method === 'GET') return await handleGetChat(env, url);
        if (request.method === 'POST') return await handleSendChat(request, env, auth);
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (url.pathname === '/api/coin-event') {
        if (request.method === 'GET') return await handleGetCoinEvent(env);
        if (request.method === 'POST') {
          const auth = await requirePlayer(request, env);
          if (auth.error) return auth.error;
          return await handleSetCoinEvent(request, env, auth);
        }
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (url.pathname === '/api/server-state') {
        if (request.method === 'GET') return await handleGetServerState(env);
        if (request.method === 'POST') {
          const auth = await requirePlayer(request, env);
          if (auth.error) return auth.error;
          return await handleSetServerState(request, env, auth);
        }
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (url.pathname.startsWith('/api/')) {
        return json({ error: 'not_found' }, 404);
      }
      if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
        const res = await env.ASSETS.fetch(request);
        // Add a couple of conservative security headers to static responses.
        const headers = new Headers(res.headers);
        if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff');
        if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      }
      return new Response('Not found', { status: 404 });
    } catch (err) {
      console.error('[zone99 worker]', err && err.stack ? err.stack : err);
      if (url.pathname.startsWith('/api/')) {
        return json({ error: 'server_error', message: 'Leaderboard is temporarily unavailable.' }, 500);
      }
      return new Response('Service temporarily unavailable', { status: 503 });
    }
  },
};
