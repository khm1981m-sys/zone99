// ---------------------------------------------------------------------------
// ZONE//99 — player accounts (guest / Google), player IDs and friends
// ---------------------------------------------------------------------------
import { apiFetch } from './api.js';
import { getProfile, saveProfile, sanitizeName } from './leaderboard.js';

export const PLAYER_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizePlayerId(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase();
  return /^Z99-[A-Z0-9]{6}$/.test(s) ? s : '';
}

function randomBytes(n) {
  const bytes = new Uint8Array(n);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

export function generatePlayerId() {
  const bytes = randomBytes(6);
  let id = 'Z99-';
  for (let i = 0; i < 6; i++) id += PLAYER_ID_ALPHABET[bytes[i] % PLAYER_ID_ALPHABET.length];
  return id;
}

export function generateToken() {
  return Array.from(randomBytes(24)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function authHeaders(token, extra = {}) {
  return { Accept: 'application/json', Authorization: `Bearer ${token}`, ...extra };
}

/**
 * Make sure this browser has a player ID and a secret token.
 * Registers a guest account on the server when possible; works offline too
 * (the local identity is kept and sent to the server on a later attempt).
 */
const VERIFIED_KEY = 'zone99.authVerified.v1';

function verifiedThisSession() {
  try { return sessionStorage.getItem(VERIFIED_KEY) === '1'; } catch (err) { return false; }
}

function markVerified(ok) {
  try {
    if (ok) sessionStorage.setItem(VERIFIED_KEY, '1');
    else sessionStorage.removeItem(VERIFIED_KEY);
  } catch (err) { /* storage disabled */ }
}

export async function ensurePlayer(force = false) {
  let p = getProfile();
  if (!p.playerId) p = saveProfile({ playerId: generatePlayerId() });
  if (!p.authToken) p = saveProfile({ authToken: generateToken() });
  if (p.authType === 'google') return p;
  // A saved "synced" flag can be stale (for example after a server reset), so
  // check the guest session with the server once per page load.
  if (p.synced && !force && verifiedThisSession()) return p;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await apiFetch('players/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id: p.playerId, name: p.name, token: p.authToken }),
      }, 7500);
      if (res.ok && res.data && res.data.player) {
        const pl = res.data.player;
        markVerified(true);
        return saveProfile({ playerId: pl.id, name: p.name, authType: 'guest', synced: true, avatar: pl.avatar || p.avatar || '' });
      }
      if (res.status === 409) {
        // ID collision (very rare): pick a new one and try again.
        p = saveProfile({ playerId: generatePlayerId() });
        continue;
      }
      if (res.status === 400) {
        // The saved token is not accepted: make a fresh one and register again.
        p = saveProfile({ authToken: generateToken(), synced: false });
        continue;
      }
      break;
    } catch (err) {
      break; // offline: retry next time
    }
  }
  return getProfile();
}

/** Sign in as guest. Leaves a Google account for a fresh guest identity. */
export async function loginAsGuest(name) {
  let p = getProfile();
  if (name) p = saveProfile({ name: sanitizeName(name, p.name) });
  if (p.authType === 'google') {
    p = saveProfile({ playerId: generatePlayerId(), authToken: generateToken(), authType: 'guest', email: '', synced: false });
  }
  return ensurePlayer();
}

/** Push a changed in-game name to the server (best effort). */
export async function syncPlayerName(name) {
  const p = getProfile();
  if (!p.authToken || (!p.synced && p.authType !== 'google')) return;
  try {
    await apiFetch('players/me', {
      method: 'PATCH',
      headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: sanitizeName(name, p.name) }),
    }, 4500);
  } catch (err) { /* offline: the name syncs on the next change */ }
}

/**
 * Authenticated request with one retry on network errors and a self-heal on
 * 401 (a stale local token makes a fresh guest session and tries again).
 */
async function authedFetch(path, options = {}, ms = 8000) {
  const send = async (token) => {
    const headers = authHeaders(token, options.headers || {});
    let lastErr = null;
    for (let i = 0; i < 2; i++) {
      try {
        const res = await apiFetch(path, { ...options, headers }, ms);
        if (res.status >= 500 && i === 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        return res;
      } catch (err) {
        lastErr = err;
        if (i === 0) await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw lastErr;
  };
  let p = getProfile();
  let res = await send(p.authToken);
  if (res.status === 401) {
    markVerified(false);
    await ensurePlayer(true);
    p = getProfile();
    res = await send(p.authToken);
  }
  return res;
}

export async function fetchFriends() {
  const res = await authedFetch('friends', {}, 9000);
  if (!res.ok || !res.data) {
    const err = new Error((res.data && res.data.error) || `HTTP ${res.status}`);
    err.code = res.data && res.data.error;
    throw err;
  }
  return Array.isArray(res.data.friends) ? res.data.friends : [];
}

export async function addFriend(rawId) {
  const friendId = normalizePlayerId(rawId);
  if (!friendId) {
    const err = new Error('invalid_player_id');
    err.code = 'invalid_player_id';
    throw err;
  }
  const res = await authedFetch('friends', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ friendId }),
  }, 8000);
  if (!res.ok || !res.data || !res.data.friend) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return res.data.friend;
}

/** Set or change the password that protects this account. */
export async function setAccountPassword(password, currentPassword = '') {
  const p = getProfile();
  const body = { password };
  if (currentPassword) body.currentPassword = currentPassword;
  const res = await apiFetch('players/password', {
    method: 'POST',
    headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  }, 6000);
  if (!res.ok || !res.data || !res.data.ok) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    err.status = res.status;
    throw err;
  }
  return true;
}

/** Sign back in to an account with its player ID and password. Returns the player and a fresh token. */
export async function recoverAccount(rawId, password) {
  const id = normalizePlayerId(rawId);
  if (!id) {
    const err = new Error('invalid_player_id');
    err.code = 'invalid_player_id';
    throw err;
  }
  const res = await apiFetch('players/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ id, password: String(password == null ? '' : password) }),
  }, 6000);
  if (!res.ok || !res.data || !res.data.player || !res.data.token) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    err.status = res.status;
    throw err;
  }
  return { player: res.data.player, token: res.data.token };
}

export async function fetchDuels() {
  const res = await authedFetch('duels', {}, 9000);
  if (!res.ok || !res.data) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return Array.isArray(res.data.duels) ? res.data.duels : [];
}

export async function createDuel(rawFriendId) {
  const friendId = normalizePlayerId(rawFriendId);
  if (!friendId) {
    const err = new Error('invalid_player_id');
    err.code = 'invalid_player_id';
    throw err;
  }
  const res = await authedFetch('duels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ friendId }),
  }, 8000);
  if (!res.ok || !res.data || !res.data.duel) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return res.data.duel;
}

export async function acceptDuel(id) {
  const res = await authedFetch(`duels/${encodeURIComponent(id)}/accept`, {
    method: 'POST',
  }, 8000);
  if (!res.ok || !res.data || !res.data.duel) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return res.data.duel;
}

export async function submitDuelScore(id, score) {
  const p = getProfile();
  const res = await apiFetch(`duels/${encodeURIComponent(id)}/score`, {
    method: 'POST',
    headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ score: Math.max(0, Math.round(Number(score) || 0)) }),
  }, 6000);
  if (!res.ok || !res.data || !res.data.duel) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return res.data.duel;
}

export async function sendDuelLive(id, live) {
  const p = getProfile();
  const res = await apiFetch(`duels/${encodeURIComponent(id)}/live`, {
    method: 'POST',
    headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      x: Math.max(0, Math.round(Number(live && live.x) || 0)),
      y: Math.max(0, Math.round(Number(live && live.y) || 0)),
      alive: live && live.alive ? 1 : 0,
      score: Math.max(0, Math.round(Number(live && live.score) || 0)),
    }),
  }, 5000);
  if (!res.ok || !res.data || !res.data.duel) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return res.data.duel;
}

export async function fetchDuelLive(id) {
  const p = getProfile();
  const res = await apiFetch(`duels/${encodeURIComponent(id)}/live`, {
    headers: authHeaders(p.authToken),
  }, 5000);
  if (!res.ok || !res.data || !res.data.duel) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return res.data.duel;
}

export async function sendDuelVoice(id, payload = {}) {
  const p = getProfile();
  const body = payload.hangup ? { hangup: true } : { sdp: String(payload.sdp || ''), type: payload.type === 'answer' ? 'answer' : 'offer' };
  const res = await apiFetch(`duels/${encodeURIComponent(id)}/voice`, {
    method: 'POST',
    headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  }, 6000);
  if (!res.ok || !res.data || !res.data.voice) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code); err.code = code; throw err;
  }
  return res.data.voice;
}

export async function fetchDuelVoice(id) {
  const p = getProfile();
  const res = await apiFetch(`duels/${encodeURIComponent(id)}/voice`, { headers: authHeaders(p.authToken) }, 6000);
  if (!res.ok || !res.data || !res.data.voice) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code); err.code = code; throw err;
  }
  return res.data.voice;
}

export async function removeFriend(rawId) {
  const friendId = normalizePlayerId(rawId);
  if (!friendId) return false;
  const res = await authedFetch(`friends/${encodeURIComponent(friendId)}`, {
    method: 'DELETE',
  }, 8000);
  return res.ok;
}

export async function uploadAvatar(dataUrl) {
  const p = getProfile();
  const res = await apiFetch('players/avatar', {
    method: 'POST',
    headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ avatar: dataUrl }),
  }, 8000);
  if (!res.ok || !res.data || !res.data.player) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  const pl = res.data.player;
  saveProfile({ avatar: pl.avatar || '' });
  return pl.avatar || '';
}

export async function pingPlayer() {
  const p = getProfile();
  if (!p.authToken) return false;
  try {
    const res = await apiFetch('players/ping', {
      method: 'POST',
      headers: authHeaders(p.authToken),
    }, 4000);
    return !!(res && res.ok);
  } catch (err) {
    return false;
  }
}

export async function fetchOnlinePlayers() {
  const p = getProfile();
  const res = await apiFetch('players/online', { headers: authHeaders(p.authToken) }, 6000);
  if (!res.ok || !res.data) {
    const code = (res.data && res.data.error) || `HTTP ${res.status}`;
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  return Array.isArray(res.data.players) ? res.data.players : [];
}

export async function sendChatMessage(text) {
  const p = getProfile();
  if (!p.authToken) return { ok: false };
  const res = await apiFetch('chat', {
    method: 'POST',
    headers: authHeaders(p.authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text }),
  }, 5000);
  return res;
}

export async function fetchChatMessages(since = 0) {
  const p = getProfile();
  const res = await apiFetch(`chat?since=${since}&limit=50`, { headers: authHeaders(p.authToken) }, 5000);
  if (!res.ok || !res.data) return [];
  return Array.isArray(res.data.messages) ? res.data.messages : [];
}
