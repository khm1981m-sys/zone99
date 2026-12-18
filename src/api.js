// ---------------------------------------------------------------------------
// ZONE//99 — shared API settings
// ---------------------------------------------------------------------------
// The online leaderboard, player accounts and friends all live on the same
// Worker. Override the defaults with VITE_API_BASE / VITE_GOOGLE_CLIENT_ID.
const ENV = (typeof import.meta !== 'undefined' && import.meta && import.meta.env) || {};

export const API_BASE = ENV.VITE_API_BASE || 'https://zone99-y3ya3i-preview.freebuff.site';

// OAuth 2.0 Web client ID from Google Cloud Console. Keep the same value in
// worker/index.js (GOOGLE_CLIENT_ID). Empty = Google sign-in is off.
export const GOOGLE_CLIENT_ID = ENV.VITE_GOOGLE_CLIENT_ID || '';

export function apiUrl(path) {
  return `${API_BASE}/api/${path}`;
}

export async function apiFetch(path, options = {}, ms = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(apiUrl(path), { ...options, signal: controller.signal });
    let data = null;
    try {
      data = await res.json();
    } catch (err) {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}
