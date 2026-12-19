// ---------------------------------------------------------------------------
// ZONE//99 — shared API settings
// ---------------------------------------------------------------------------
// The online leaderboard, player accounts and friends all live on the same
// Worker. Override the defaults with VITE_API_BASE / VITE_GOOGLE_CLIENT_ID.
const ENV = (typeof import.meta !== 'undefined' && import.meta && import.meta.env) || {};

const DEFAULT_API_BASE = ENV.VITE_API_BASE || 'https://zone99-y3ya3i-preview.freebuff.site';

export function getApiBase() {
  try {
    const v = localStorage.getItem('zone99.apiBase');
    if (v && /^https?:\/\//i.test(v)) return v.replace(/\/+$/, '');
  } catch (e) {}
  return DEFAULT_API_BASE;
}

export const API_BASE = getApiBase();

export function apiUrl(path) {
  return `${getApiBase()}/api/${path}`;
}

export function setApiBase(url) {
  try {
    if (url) localStorage.setItem('zone99.apiBase', url.replace(/\/+$/, ''));
    else localStorage.removeItem('zone99.apiBase');
  } catch (e) {}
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
