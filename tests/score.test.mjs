import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScore, SCORE_RULES, TOTAL_PLAYERS, WEAPONS, RARITIES, resolveWeapon, makeWeaponInstance, damageAtDistance } from '../src/config.js';
import { computeScore as workerScore, sanitizeName as workerSanitize, clampInt } from '../worker/index.js';
import { sanitizeName, submitScore, fetchLeaderboard, recordMatchResult, getProfile, getLocalScores } from '../src/leaderboard.js';

test('computeScore: win with no other stats gives the placement bonus only', () => {
  assert.equal(computeScore({ kills: 0, placement: 1, damage: 0, survived: 0 }), SCORE_RULES.firstPlace);
});

test('computeScore: placement decreases monotonically', () => {
  let prev = Infinity;
  for (let place = 1; place <= TOTAL_PLAYERS; place++) {
    const s = computeScore({ kills: 0, placement: place, damage: 0, survived: 0 });
    assert.ok(s <= prev, `placement ${place} should not score more than placement ${place - 1}`);
    prev = s;
  }
  assert.equal(computeScore({ placement: 2 }), Math.round(1500 / Math.pow(2, 0.75)));
  assert.equal(computeScore({ placement: 36 }), Math.round(1500 / Math.pow(36, 0.75)));
});

test('computeScore: kills, damage and survival add up', () => {
  const last = 102; // placement bonus for 36th place
  assert.equal(computeScore({ kills: 10, placement: 36 }), last + 1200);
  assert.equal(computeScore({ damage: 500, placement: 36 }), last + 300);
  assert.equal(computeScore({ survived: 100, placement: 36 }), last + 120);
  // Survival is capped at 1200 seconds.
  assert.equal(computeScore({ survived: 5000, placement: 36 }), last + 1440);
  assert.equal(computeScore({ kills: 3, placement: 2, damage: 250, survived: 60 }),
    Math.round(1500 / Math.pow(2, 0.75)) + 360 + 150 + 72);
});

test('computeScore: clamps negative / NaN values safely', () => {
  assert.equal(computeScore({ kills: -5, placement: 0, damage: -100, survived: -20 }), 1500);
  assert.equal(computeScore({ kills: NaN, placement: NaN, damage: NaN, survived: NaN }), 102);
});

test('server and client score formulas agree across a grid of results', () => {
  for (const kills of [0, 1, 7, 19, 35]) {
    for (const placement of [1, 2, 5, 12, 24, 36]) {
      for (const damage of [0, 137, 2400]) {
        for (const survived of [0, 45, 600, 1600]) {
          assert.equal(
            workerScore({ kills, placement, damage, survived }),
            computeScore({ kills, placement, damage, survived }),
            `mismatch for ${JSON.stringify({ kills, placement, damage, survived })}`,
          );
        }
      }
    }
  }
});

test('weapon instances resolve rarity bonuses correctly', () => {
  const base = resolveWeapon(makeWeaponInstance('ak', 0, true));
  const legend = resolveWeapon(makeWeaponInstance('ak', 3, true));
  assert.equal(base.id, 'ak');
  assert.equal(legend.rarity.id, RARITIES[3].id);
  assert.ok(legend.damage > base.damage);
  assert.equal(legend.magSize, WEAPONS.ak.mag + RARITIES[3].mag);
  assert.ok(legend.spread < base.spread);
  assert.ok(legend.reload < base.reload);
  assert.ok(damageAtDistance(base, base.range) < damageAtDistance(base, 10));
  assert.equal(damageAtDistance(base, base.range * 0.4), base.damage);
});

test('name sanitising behaves the same on client and server', () => {
  assert.equal(workerSanitize('  \u0007سینا   تیزرو  '), 'سینا تیزرو');
  assert.equal(workerSanitize(''), 'مبارز');
  assert.equal(workerSanitize('😀'.repeat(30)).length <= 48, true);
  assert.equal(sanitizeName('  سینا   تیزرو '), 'سینا تیزرو');
  assert.equal(sanitizeName(null), 'مبارز');
  assert.equal(clampInt('9999', 0, 36, 0), 36);
  assert.equal(clampInt('abc', 1, 10, 5), 5);
});

test('leaderboard falls back to local storage when the API is unreachable', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };

  try {
    const first = await submitScore({ name: 'تستر', score: 900, kills: 3, placement: 4, result: 'eliminated', damage: 420, survived: 80, matchId: 'match-test-1' });
    assert.equal(first.local, true);
    assert.equal(first.entry.rank, 1);
    const second = await submitScore({ name: 'تستر', score: 1500, kills: 8, placement: 1, result: 'win', damage: 900, survived: 140, matchId: 'match-test-2' });
    assert.equal(second.entry.rank, 1);
    // Submitting the same match twice must not create a duplicate row.
    const dup = await submitScore({ name: 'تستر', score: 1500, kills: 8, placement: 1, result: 'win', damage: 900, survived: 140, matchId: 'match-test-2' });
    assert.equal(dup.entry.rank, 1);
    assert.equal(getLocalScores().length, 2);

    const board = await fetchLeaderboard();
    assert.equal(board.offline, true);
    assert.equal(board.entries.length, 2);
    assert.equal(board.entries[0].score, 1500);
    assert.equal(board.entries[1].rank, 2);

    const profile = recordMatchResult({ result: 'win', kills: 8, score: 1500 });
    assert.equal(profile.matches, 1);
    assert.equal(profile.wins, 1);
    assert.equal(getProfile().bestScore, 1500);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});
