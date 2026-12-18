import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const call = (path, init) => worker.fetch(new Request(`https://zone99.test${path}`, init), {});

test('GET /api/health responds with JSON', async () => {
  const res = await call('/api/health');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, 'zone99');
});

test('CORS preflight is accepted so GitHub Pages can use the API', async () => {
  const res = await worker.fetch(new Request('https://zone99.test/api/leaderboard', {
    method: 'OPTIONS',
    headers: { Origin: 'https://khm1981m-sys.github.io', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  }), {});
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.match(res.headers.get('access-control-allow-methods'), /POST/);
  assert.match(res.headers.get('access-control-allow-headers'), /Content-Type/i);
});

test('unknown API routes return a JSON 404', async () => {
  const res = await call('/api/nope');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'not_found');
});

test('unsupported methods return 405 with an Allow header', async () => {
  const res = await call('/api/leaderboard', { method: 'DELETE' });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, POST');
});

test('POST validation rejects bad content-types and bad bodies before touching the database', async () => {
  let res = await call('/api/leaderboard', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'score=999999' });
  assert.equal(res.status, 415);
  assert.equal((await res.json()).error, 'invalid_content_type');

  res = await call('/api/leaderboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_json');

  res = await call('/api/leaderboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[1,2,3]' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_body');

  res = await call('/api/leaderboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null' });
  assert.equal(res.status, 400);
});

test('leaderboard without a D1 binding fails gracefully with JSON 500', async () => {
  const res = await call('/api/leaderboard');
  assert.equal(res.status, 500);
  const data = await res.json();
  assert.equal(data.error, 'server_error');
  assert.equal(typeof data.message, 'string');
});

test('static asset requests are delegated to env.ASSETS', async () => {
  let seen = null;
  const env = {
    ASSETS: {
      fetch: async (req) => {
        seen = req.url;
        return new Response('<html>ok</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      },
    },
  };
  const res = await worker.fetch(new Request('https://zone99.test/'), env);
  assert.equal(res.status, 200);
  assert.equal(seen, 'https://zone99.test/');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await res.text(), '<html>ok</html>');
});
