import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import {
  TOTAL_PLAYERS, ZONE_START, ZONE_PHASES, PLAYER_RADIUS, BOT_RADIUS, WEAPONS, computeScore, makeWeaponInstance,
} from '../src/config.js';
import { dist } from '../src/utils.js';
import { testWorld, simulate, VIEW } from './sim.mjs';

const world = testWorld();

function playDrop(g) {
  for (let i = 0; i < 200 && g.phase === 'drop'; i++) g.update(0.02, {}, VIEW);
}

test('new match has 36 free, living combatants and a clean initial state', () => {
  const g = new Game(world, { seed: 12345, playerName: 'تست', spawnPoiId: 'dust' });
  assert.equal(g.entities.length, TOTAL_PLAYERS);
  assert.equal(g.bots.length, TOTAL_PLAYERS - 1);
  assert.equal(g.aliveCount, TOTAL_PLAYERS);
  assert.equal(g.player.isPlayer, true);
  assert.equal(g.player.hp, 100);
  assert.equal(g.player.armor, 50);
  assert.equal(g.phase, 'drop');
  assert.equal(g.over, false);
  assert.ok(dist(g.player.x, g.player.y, ZONE_START.x, ZONE_START.y) < ZONE_START.radius);
  assert.ok(world.isCircleFree(g.player.x, g.player.y, PLAYER_RADIUS));
  for (const b of g.bots) {
    assert.equal(b.alive, true);
    assert.ok(dist(b.x, b.y, ZONE_START.x, ZONE_START.y) < ZONE_START.radius, `${b.name} must spawn inside the starting zone`);
    assert.ok(world.isCircleFree(b.x, b.y, BOT_RADIUS), `${b.name} must not spawn inside a wall`);
    assert.ok(b.weapon && WEAPONS[b.weapon.defId], `${b.name} has a valid weapon`);
  }
  // Bots are spread out: nobody spawns on top of the player.
  for (const b of g.bots) assert.ok(dist(b.x, b.y, g.player.x, g.player.y) > 200, `${b.name} spawns too close to the player`);
});

test('drop phase ends with a "landed" event and starts the clock at zero', () => {
  const events = [];
  const g = new Game(world, { seed: 12345, onEvent: (t) => events.push(t) });
  assert.ok(!events.includes('landed'));
  playDrop(g);
  assert.equal(g.phase, 'playing');
  assert.ok(events.includes('landed'));
  assert.equal(g.time, 0);
  assert.equal(g.zone.timer, ZONE_PHASES[0].wait);
});

test('player shooting damages and kills a bot; stats and score follow', () => {
  const g = new Game(world, { seed: 12345, playerName: 'تست', spawnPoiId: 'dust' });
  playDrop(g);
  const p = g.player;
  // Pick a clear shooting lane close to the player.
  let spot = null;
  for (let i = 0; i < 200 && !spot; i++) {
    const s = world.randomFreeSpotInCircle(p.x, p.y, 240, g.rng, 22, 40);
    if (s && dist(s.x, s.y, p.x, p.y) > 120 && world.lineOfSight(p.x, p.y, s.x, s.y)) spot = s;
  }
  assert.ok(spot, 'found a clear spot to place the dummy');
  const target = g.bots[0];
  const keeper = g.bots[1];
  for (const b of g.bots) if (b !== target && b !== keeper) b.alive = false;
  target.x = spot.x; target.y = spot.y; target.hp = 30; target.armor = 0; target.calm = 999; target.vision = 0;
  keeper.x = 3000; keeper.y = 3000; keeper.calm = 999; keeper.vision = 0;
  g.aliveCount = 3;
  const kills = [];
  g.onEvent = (t, d) => { if (t === 'kill') kills.push(d); };

  for (let i = 0; i < 180 && target.alive; i++) {
    target.x = spot.x; target.y = spot.y;
    target.target = null; target.alert = null; target.lastHitBy = null;
    g.update(1 / 60, { moveX: 0, moveY: 0, fire: true, firePressed: true, ads: true, aimVector: { active: true, x: spot.x - p.x, y: spot.y - p.y } }, VIEW);
  }
  assert.ok(p.stats.shots > 0, 'player fired');
  assert.ok(p.stats.hits > 0, 'player hit the target');
  assert.equal(target.alive, false, 'target died');
  assert.equal(p.stats.kills, 1);
  assert.ok(p.stats.damage > 0);
  assert.equal(kills.length, 1);
  assert.equal(kills[0].byPlayer, true);
  assert.equal(g.over, false, 'match continues while the keeper bot is alive');
  const expected = computeScore({ kills: p.stats.kills, placement: TOTAL_PLAYERS, damage: p.stats.damage, survived: g.time });
  assert.equal(computeScore({ kills: 1, placement: 36, damage: p.stats.damage, survived: g.time }), expected);
});

test('loot pickup: weapons, ammo and consumables are applied to the player', () => {
  const g = new Game(world, { seed: 777, playerName: 'تست', spawnPoiId: 'dust' });
  playDrop(g);
  const p = g.player;
  const spot = world.findFreeSpot(p.x, p.y, 10, 40, g.rng, 20, 80);
  assert.ok(spot);
  p.x = spot.x; p.y = spot.y;
  for (const b of g.bots) { b.alive = false; }

  g.addGroundLoot({ x: spot.x, y: spot.y, type: 'weapon', weapon: { defId: 'sniper', tier: 3, mag: null } });
  let info = g.getPickupInfo();
  assert.ok(info && info.kind === 'loot' && info.weaponId === 'sniper');
  assert.equal(g.tryPickup(), true);
  const active = g.getActiveWeapon();
  assert.equal(active.stats.id, 'sniper');
  assert.equal(active.stats.tier, 3);
  assert.equal(active.inst.mag, active.stats.magSize);
  assert.equal(p.weapons.filter(Boolean).length, 2);

  const ammoBefore = p.ammo.sniper;
  g.addGroundLoot({ x: spot.x, y: spot.y, type: 'ammo', ammoType: 'sniper', amount: 6 });
  assert.equal(g.tryPickup(), true);
  assert.equal(p.ammo.sniper, Math.min(30, ammoBefore + 6));

  const medsBefore = p.meds;
  g.addGroundLoot({ x: spot.x, y: spot.y, type: 'med', amount: 1 });
  assert.equal(g.tryPickup(), true);
  assert.equal(p.meds, Math.min(5, medsBefore + 1));

  const platesBefore = p.plates;
  g.addGroundLoot({ x: spot.x, y: spot.y, type: 'plate', amount: 1 });
  assert.equal(g.tryPickup(), true);
  assert.equal(p.plates, Math.min(4, platesBefore + 1));

  // Our items at the player's feet are all gone.
  assert.equal(g.nearestLoot(20), null);
});

test('armor absorbs 55% of bullet damage but zone damage bypasses it', () => {
  const g = new Game(world, { seed: 42, spawnPoiId: 'dust' });
  playDrop(g);
  const p = g.player;
  p.hp = 100; p.armor = 50;
  const attacker = g.bots[0];
  attacker.x = p.x + 100; attacker.y = p.y;
  // Bots deal 85% of their weapon damage, times the mode's botDamageToPlayer (0.85): 100 raw -> 72.25 applied.
  // 55% of 72.25 = 39.7375 is absorbed by armor, the remaining 32.5125 hits health.
  const dealt = g.applyDamage(p, 100, attacker, { weaponId: 'ak' });
  assert.ok(Math.abs(dealt - 72.25) < 1e-6);
  assert.ok(Math.abs(p.armor - (50 - 39.7375)) < 1e-6);
  assert.ok(Math.abs(p.hp - (100 - 32.5125)) < 1e-6);
  const armorAfterBullet = p.armor;
  const hpAfterBullet = p.hp;
  g.applyDamage(p, 20, null, { isZone: true });
  assert.equal(p.armor, armorAfterBullet, 'zone damage must not touch armor');
  assert.ok(Math.abs(p.hp - (hpAfterBullet - 20)) < 1e-6);
});

test('healing consumes a med and restores health after the cast time', () => {
  const g = new Game(world, { seed: 5, spawnPoiId: 'dust' });
  playDrop(g);
  const p = g.player;
  p.hp = 40; p.meds = 2;
  assert.equal(g.startHeal('med'), true);
  for (let i = 0; i < 150; i++) g.update(1 / 60, { moveX: 0, moveY: 0 }, VIEW);
  assert.equal(p.meds, 1);
  assert.ok(p.hp >= 89 && p.hp <= 90, `expected ~90 hp after one med, got ${p.hp}`);
  p.armor = 100;
  assert.equal(g.startHeal('plate'), false, 'a full armor bar cannot take another plate');
});

test('zone shrinks through all phases, never jumps outside the map and spawns two airdrops', () => {
  const g = new Game(world, { seed: 9001, spawnPoiId: 'dust' });
  // Observe zone transitions only; keep everyone alive so the match cannot end early.
  g.player.hp = 1e9; g.player.maxHp = 1e9;
  for (const b of g.bots) { b.hp = 1e9; b.maxHp = 1e9; }
  const phases = new Set();
  const drops = [];
  g.onEvent = (t, d) => { if (t === 'airdrop') drops.push(d); };
  for (let i = 0; i < 60 * 300 && g.zone.state !== 'final'; i++) {
    g.update(1 / 60, { moveX: 0, moveY: 0 }, VIEW);
    phases.add(g.zone.phase);
    assert.ok(g.zone.radius > 0 && g.zone.radius <= ZONE_START.radius);
    assert.ok(g.zone.center.x > 100 && g.zone.center.x < 3500);
    assert.ok(g.zone.center.y > 100 && g.zone.center.y < 3500);
  }
  assert.equal(g.zone.state, 'final');
  assert.equal(g.zone.radius, ZONE_PHASES[ZONE_PHASES.length - 1].radius);
  assert.ok(phases.size >= ZONE_PHASES.length, 'all phases were visited');
  assert.ok(drops.length >= 2, 'two airdrops spawned');
});

test('an idle player is eliminated and receives a complete result payload', () => {
  const r = simulate(12345, { mode: 'idle', maxSeconds: 150 });
  assert.equal(r.over, true);
  const res = r.result;
  assert.ok(res, 'result exists');
  assert.equal(res.result, 'eliminated');
  assert.ok(res.placement >= 2 && res.placement <= TOTAL_PLAYERS);
  assert.equal(res.kills, 0);
  assert.equal(res.damage, 0);
  assert.ok(res.score > 0);
  assert.equal(res.score, computeScore({ kills: res.kills, placement: res.placement, damage: res.damage, survived: res.survived }));
  assert.ok(res.matchId && res.matchId.length >= 8);
  assert.equal(res.totalPlayers, TOTAL_PLAYERS);
  assert.ok(r.time > 3, 'the drop phase took time before the clock started');
});

test('an active player can play a full match to a win (seed 317)', () => {
  const r = simulate(317, { mode: 'active', maxSeconds: 320 });
  assert.equal(r.over, true);
  assert.equal(r.result.result, 'win');
  assert.equal(r.result.placement, 1);
  assert.equal(r.botsAlive, 0);
  assert.ok(r.result.kills >= 1);
  assert.ok(r.result.score >= 1500);
  assert.ok(r.pickups >= 1, 'the simulated player looted something');
  assert.equal(r.result.score, computeScore({ kills: r.result.kills, placement: r.result.placement, damage: r.result.damage, survived: r.result.survived }));
});
