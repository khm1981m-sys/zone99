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
const TOTAL_PLAYERS = 36;
const MAX_NAME = 20;
const RATE_LIMIT_PER_MINUTE = 24;
const RATE_WINDOW_MS = 60_000;

let schemaReady = null;

// The game is also served from GitHub Pages (a different origin), so the
// public leaderboard API allows cross-origin reads and score submissions.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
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
  const place = Math.max(1, Math.round(placement));
  const placementScore = Math.round(SCORE_RULES.firstPlace / Math.pow(place, 0.75));
  const killScore = Math.round(Math.max(0, kills) * SCORE_RULES.kill);
  const damageScore = Math.round(Math.max(0, damage) * SCORE_RULES.damage);
  const survivalScore = Math.round(Math.min(Math.max(0, survived), SCORE_RULES.survivalCap) * SCORE_RULES.survivalPerSecond);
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

async function ensureSchema(env) {
  if (!env || !env.DB) throw new Error('D1 binding "DB" is not configured');
  if (!schemaReady) {
    schemaReady = env.DB.batch([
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
        ip_hash TEXT
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores(score DESC, kills DESC, created_at ASC)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_recent ON scores(created_at DESC)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_scores_ip ON scores(ip_hash, created_at)'),
    ]).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function rowToEntry(row, rank) {
  return {
    id: row.id,
    rank,
    name: row.name,
    score: row.score,
    kills: row.kills,
    placement: row.placement,
    result: row.result === 'win' ? 'win' : 'eliminated',
    damage: row.damage,
    survived: row.survived,
    createdAt: row.created_at,
  };
}

async function computeRank(env, score, kills, createdAt) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM scores
     WHERE score > ?1 OR (score = ?1 AND kills > ?2) OR (score = ?1 AND kills = ?2 AND created_at < ?3)`
  ).bind(score, kills, createdAt).first();
  return (row && Number(row.n) ? Number(row.n) : 0) + 1;
}

async function handleGetLeaderboard(env, url) {
  await ensureSchema(env);
  const limit = clampInt(url.searchParams.get('limit') || 50, 1, 100, 50);
  const [list, count] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, score, kills, placement, result, damage, survived, created_at
       FROM scores ORDER BY score DESC, kills DESC, created_at ASC LIMIT ?1`
    ).bind(limit).all(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM scores').first(),
  ]);
  const rows = (list && list.results) || [];
  const entries = rows.map((row, i) => rowToEntry(row, i + 1));
  return json({ entries, total: count && Number(count.n) ? Number(count.n) : entries.length, updatedAt: Date.now() });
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
    const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM scores').first();
    return json({ ok: true, duplicate: true, entry: rowToEntry(existing, rank), rank, total: total ? Number(total.n) : 1 });
  }

  const inserted = await env.DB.prepare(
    `INSERT INTO scores (match_id, name, score, kills, placement, result, damage, survived, created_at, ip_hash)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
  ).bind(matchId, name, score, kills, placement, result, damage, survived, now, ipHash).run();

  const row = {
    id: inserted && inserted.meta ? inserted.meta.last_row_id : null,
    name, score, kills, placement, result, damage, survived, created_at: now,
  };
  const rank = await computeRank(env, score, kills, now);
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM scores').first();
  return json({ ok: true, entry: rowToEntry(row, rank), rank, total: total ? Number(total.n) : 1 }, 201);
}

export { computeScore, sanitizeName, clampInt };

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
