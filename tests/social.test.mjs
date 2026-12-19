import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlayerId, generatePlayerId, generateToken } from '../src/social.js';
import worker from '../worker/index.js';

test('player IDs and tokens are generated in the expected format', () => {
  const id = generatePlayerId();
  assert.match(id, /^Z99-[A-Z0-9]{6}$/);
  assert.equal(normalizePlayerId(' z99-abc234 '), 'Z99-ABC234');
  assert.equal(normalizePlayerId('ABC-123'), '');
  assert.equal(normalizePlayerId(null), '');
  assert.notEqual(generatePlayerId(), generatePlayerId());
  assert.match(generateToken(), /^[a-f0-9]{48}$/);
});

test('account and friend endpoints validate input before touching the database', async () => {
  const call = (path, init) => worker.fetch(new Request(`https://zone99.test${path}`, init), {});

  let res = await call('/api/players/guest', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'تستر', token: 'short' }),
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_token');

  res = await call('/api/players/guest', {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x',
  });
  assert.equal(res.status, 415);

  res = await call('/api/players/google', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential: 'not-a-real-token' }),
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'google_not_configured');

  res = await call('/api/friends');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'unauthorized');

  res = await call('/api/friends', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(res.status, 401);

  res = await call('/api/friends/Z99-ABC234', { method: 'POST', headers: { Authorization: 'Bearer ' + 'a'.repeat(48) } });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'DELETE');
});

test('coin endpoints require a player token before touching the database', async () => {
  const call = (path, init) => worker.fetch(new Request(`https://zone99.test${path}`, init), {});

  let res = await call('/api/coins/transfer', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: 'Z99-ABC234', amount: 10 }),
  });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'unauthorized');

  res = await call('/api/coins/sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coins: 50 }),
  });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'unauthorized');
});

test('password and account recovery endpoints validate input before touching the database', async () => {
  const call = (path, init) => worker.fetch(new Request(`https://zone99.test${path}`, init), {});

  let res = await call('/api/players/password', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'secret1' }),
  });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'unauthorized');

  res = await call('/api/players/recover', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'ABC', password: 'secret1' }),
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_player_id');

  res = await call('/api/players/recover', {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x',
  });
  assert.equal(res.status, 415);

  res = await call('/api/players/recover', { method: 'GET' });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'POST');
});

test('duel endpoints require a player token before touching the database', async () => {
  const call = (path, init) => worker.fetch(new Request(`https://zone99.test${path}`, init), {});

  let res = await call('/api/duels');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'unauthorized');

  res = await call('/api/duels', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ friendId: 'Z99-ABC234' }),
  });
  assert.equal(res.status, 401);

  res = await call('/api/duels/D12345678/accept', { method: 'POST' });
  assert.equal(res.status, 401);

  res = await call('/api/duels/D12345678/live', { method: 'GET' });
  assert.equal(res.status, 401);

  res = await call('/api/duels/D12345678/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ x: 10, y: 20 }) });
  assert.equal(res.status, 401);

  res = await call('/api/duels/D12345678/voice', { method: 'GET' });
  assert.equal(res.status, 401);

  res = await call('/api/duels/D12345678/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sdp: 'x', type: 'offer' }) });
  assert.equal(res.status, 401);
});

test('CORS preflight allows the Authorization header used for accounts and friends', async () => {
  const res = await worker.fetch(new Request('https://zone99.test/api/friends', {
    method: 'OPTIONS',
    headers: { Origin: 'https://khm1981m-sys.github.io', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
  }), {});
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.match(res.headers.get('access-control-allow-headers'), /Authorization/i);
  assert.match(res.headers.get('access-control-allow-methods'), /DELETE/);
});
