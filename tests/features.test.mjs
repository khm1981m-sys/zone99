import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import {
  WEAPONS, WEAPON_IDS, GAME_MODES, GAME_MODE_IDS, LOOT_TABLE, ZONE_PHASES, TOTAL_PLAYERS, AMMO_TYPES,
} from '../src/config.js';
import { WEAPON_ICON_PATHS, gunLength } from '../src/art.js';
import {
  todayKey, pickDailyMissions, getDailyMissions, recordMissionProgress, claimMission, DAILY_COUNT,
} from '../src/missions.js';
import { dist } from '../src/utils.js';
import { testWorld, VIEW } from './sim.mjs';

const world = testWorld();

function playDrop(g) {
  for (let i = 0; i < 200 && g.phase === 'drop'; i++) g.update(0.02, {}, VIEW);
}

function fakeStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  return store;
}

test('every weapon has a model, icon, top-down length, loot weight and valid ammo type', () => {
  assert.equal(WEAPON_IDS.length, 10);
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  for (const id of WEAPON_IDS) {
    const w = WEAPONS[id];
    assert.ok(w && w.name && w.sound, `weapon ${id} needs a name and sound`);
    assert.ok(AMMO_TYPES[w.ammo], `weapon ${id} has unknown ammo ${w.ammo}`);
    assert.ok(w.damage > 0 && w.rpm > 0 && w.mag > 0 && w.range > 0 && w.pellets >= 1, `weapon ${id} stats`);
    assert.ok(WEAPON_ICON_PATHS[id], `weapon ${id} needs an icon path`);
    assert.ok(gunLength(id) > 10, `weapon ${id} needs a gun length`);
    assert.ok(LOOT_TABLE.weaponWeights[id] > 0, `weapon ${id} missing from ground loot`);
    // Featured (weapon-only) spots and airdrops never spawn the starter pistol.
    if (id !== 'pistol') {
      assert.ok(LOOT_TABLE.featuredWeaponWeights[id] > 0, `weapon ${id} missing from featured loot`);
      assert.ok(LOOT_TABLE.airdropWeaponWeights[id] > 0, `weapon ${id} missing from airdrop loot`);
      assert.ok(LOOT_TABLE.botAirdropWeaponWeights[id] > 0, `weapon ${id} missing from bot airdrop loot`);
    }
  }
  const weaponTables = ['weaponWeights', 'featuredWeaponWeights', 'airdropWeaponWeights', 'botAirdropWeaponWeights'];
  for (const name of weaponTables) {
    const table = LOOT_TABLE[name];
    for (const id of Object.keys(table)) assert.ok(WEAPONS[id], `${name} references unknown weapon ${id}`);
  }
  for (const table of Object.values(GAME_MODES)) {
    for (const name of ['lootWeaponWeights', 'featuredWeaponWeights', 'botWeaponTable', 'airdropWeapons', 'botAirdropWeapons']) {
      for (const id of Object.keys(table[name] || {})) assert.ok(WEAPONS[id], `${table.id}.${name} references unknown weapon ${id}`);
    }
  }
  assert.ok(Math.abs(sum(LOOT_TABLE.typeWeights) - 1) < 1e-6);
});

test('four game modes are defined and reference only real weapons and phases', () => {
  assert.deepEqual(GAME_MODE_IDS, ['classic', 'blitz', 'hunter', 'hardcore']);
  for (const id of GAME_MODE_IDS) {
    const m = GAME_MODES[id];
    assert.equal(m.id, id);
    assert.ok(m.name && m.desc && m.tag);
    for (const w of m.startWeapons) assert.ok(WEAPONS[w], `${id}: unknown start weapon ${w}`);
    for (const w of Object.keys(m.startAmmo || {})) assert.ok(AMMO_TYPES[w], `${id}: unknown ammo ${w}`);
    for (const w of Object.keys(m.lootWeaponWeights || {})) assert.ok(WEAPONS[w], `${id}: unknown loot weapon ${w}`);
    for (const w of Object.keys(m.featuredWeaponWeights || {})) assert.ok(WEAPONS[w], `${id}: unknown featured weapon ${w}`);
    for (const w of Object.keys(m.botWeaponTable || {})) assert.ok(WEAPONS[w], `${id}: unknown bot weapon ${w}`);
    for (const w of Object.keys(m.airdropWeapons || {})) assert.ok(WEAPONS[w], `${id}: unknown airdrop weapon ${w}`);
    for (const w of Object.keys(m.botAirdropWeapons || {})) assert.ok(WEAPONS[w], `${id}: unknown bot airdrop weapon ${w}`);
    for (const p of m.airdropPhases) assert.ok(p >= 1 && p < ZONE_PHASES.length, `${id}: bad airdrop phase ${p}`);
  }
});

test('modes change zone timing, loadout, armor and airdrops', () => {
  const classic = new Game(world, { seed: 12345 });
  assert.equal(classic.mode, 'classic');
  assert.equal(classic.zone.timer, ZONE_PHASES[0].wait);
  assert.equal(classic.player.armor, 50);
  assert.equal(classic.player.meds, 2);
  assert.equal(classic.player.weapons[0].defId, 'pistol');
  assert.deepEqual(classic.modeCfg.airdropPhases, [1, 3]);

  const blitz = new Game(world, { seed: 12345, mode: 'blitz' });
  assert.equal(blitz.mode, 'blitz');
  assert.equal(blitz.zone.timer, Math.round(ZONE_PHASES[0].wait * 0.5));
  assert.equal(blitz.zonePhases[0].shrink, Math.round(ZONE_PHASES[0].shrink * 0.65));
  assert.equal(blitz.zonePhases[0].dps, +(ZONE_PHASES[0].dps * 1.15).toFixed(2));
  assert.equal(blitz.player.weapons[0].defId, 'smg');
  assert.equal(blitz.player.ammo.light, 60);
  assert.equal(blitz.modeCfg.airdropPhases.length, 4);

  const hunter = new Game(world, { seed: 12345, mode: 'hunter' });
  assert.equal(hunter.player.weapons[0].defId, 'dmr');
  assert.equal(hunter.player.ammo.sniper, 18);
  assert.equal(hunter.player.armor, 25);
  assert.equal(hunter.player.plates, 1);
  assert.ok(hunter.zone.timer > ZONE_PHASES[0].wait, 'hunter zone waits longer');

  const hardcore = new Game(world, { seed: 12345, mode: 'hardcore', bonusSupplies: 1 });
  assert.equal(hardcore.player.armor, 0);
  assert.equal(hardcore.player.meds, 2, 'one crate adds a med (base 1 + 1)');
  assert.equal(hardcore.player.plates, 2);
  assert.equal(hardcore.zonePhases[0].dps, +(ZONE_PHASES[0].dps * 1.6).toFixed(2));
  assert.deepEqual(hardcore.modeCfg.airdropPhases, [2]);

  const unknown = new Game(world, { seed: 12345, mode: 'does-not-exist' });
  assert.equal(unknown.mode, 'classic');
});

test('hardcore mode makes bots hit the player harder', () => {
  const g = new Game(world, { seed: 42, spawnPoiId: 'dust', mode: 'hardcore' });
  playDrop(g);
  const p = g.player;
  p.hp = 1000; p.maxHp = 1000; p.armor = 0;
  const bot = g.bots[0];
  const dealt = g.applyDamage(p, 100, bot, { weaponId: 'ak' });
  assert.ok(Math.abs(dealt - 100 * 0.85 * 1.3) < 1e-6, `expected 110.5 damage, got ${dealt}`);
});

test('new weapons work in combat (hunter starts with the DMR)', () => {
  const g = new Game(world, { seed: 12345, playerName: 'تست', spawnPoiId: 'dust', mode: 'hunter' });
  playDrop(g);
  const p = g.player;
  let spot = null;
  for (let i = 0; i < 200 && !spot; i++) {
    const s = world.randomFreeSpotInCircle(p.x, p.y, 240, g.rng, 22, 40);
    if (s && dist(s.x, s.y, p.x, p.y) > 120 && world.lineOfSight(p.x, p.y, s.x, s.y)) spot = s;
  }
  assert.ok(spot);
  const target = g.bots[0];
  const keeper = g.bots[1];
  for (const b of g.bots) if (b !== target && b !== keeper) b.alive = false;
  target.x = spot.x; target.y = spot.y; target.hp = 30; target.armor = 0; target.calm = 999; target.vision = 0;
  keeper.x = 3000; keeper.y = 3000; keeper.calm = 999; keeper.vision = 0;
  g.aliveCount = 3;
  for (let i = 0; i < 180 && target.alive; i++) {
    target.x = spot.x; target.y = spot.y;
    target.target = null; target.alert = null; target.lastHitBy = null;
    g.update(1 / 60, { moveX: 0, moveY: 0, fire: true, firePressed: true, ads: true, aimVector: { active: true, x: spot.x - p.x, y: spot.y - p.y } }, VIEW);
  }
  assert.ok(p.stats.shots > 0, 'DMR fired');
  assert.equal(target.alive, false, 'DMR killed the target');
  assert.equal(p.stats.kills, 1);
});

test('daily missions are deterministic per day, varied, and reset on a new day', () => {
  fakeStorage();
  try {
    const dayA = '2026-12-18';
    const dayB = '2026-12-19';
    const listA1 = pickDailyMissions(dayA);
    const listA2 = pickDailyMissions(dayA);
    assert.equal(listA1.length, DAILY_COUNT);
    assert.deepEqual(listA1.map((m) => m.id), listA2.map((m) => m.id));
    assert.equal(new Set(listA1.map((m) => m.kind)).size, DAILY_COUNT, 'one mission per kind');
    // Different days eventually differ (the exact next day may overlap by chance, so scan a week).
    const week = new Set();
    for (let d = 18; d <= 24; d++) week.add(pickDailyMissions(`2026-12-${d}`).map((m) => m.id).join(','));
    assert.ok(week.size > 1, 'missions change between days');
    assert.equal(todayKey(new Date(2026, 11, 18)), dayA);

    const fresh = getDailyMissions(dayA);
    assert.equal(fresh.length, DAILY_COUNT);
    for (const m of fresh) {
      assert.equal(m.progress, 0);
      assert.equal(m.completed, false);
      assert.equal(m.claimed, false);
      assert.ok(m.target > 0 && m.reward > 0);
    }
    // Tomorrow starts fresh even if today had progress.
    getDailyMissions(dayB);
    assert.equal(getDailyMissions(dayA).every((m) => m.progress === 0), true);
  } finally {
    delete globalThis.localStorage;
  }
});

test('mission progress accumulates from match results, caps, and rewards can be claimed once', () => {
  fakeStorage();
  try {
    const day = '2026-12-18';
    const defs = getDailyMissions(day);
    // Build a result that completes every kind of mission in the pool that could be picked today.
    const result = {
      result: 'win', placement: 1, kills: 20, damage: 5000, survived: 900, airdrops: 2, pickups: 20,
      mode: 'blitz', totalPlayers: TOTAL_PLAYERS,
    };
    const first = recordMissionProgress(result, day);
    assert.equal(first.newlyCompleted.length, DAILY_COUNT, 'all three missions complete in one big match');
    for (const m of first.missions) {
      assert.equal(m.completed, true);
      assert.equal(m.progress, m.target);
      assert.equal(m.claimed, false);
    }
    // Repeating the same result does not report newly completed missions again.
    const second = recordMissionProgress(result, day);
    assert.equal(second.newlyCompleted.length, 0);
    // Claim each reward exactly once.
    for (const def of defs) {
      const reward = claimMission(def.id, day);
      assert.equal(reward, def.reward);
      assert.equal(claimMission(def.id, day), 0, 'second claim gives nothing');
    }
    const after = getDailyMissions(day);
    assert.equal(after.every((m) => m.claimed), true);
    // Claiming an unknown mission fails safely.
    assert.equal(claimMission('nope', day), 0);
  } finally {
    delete globalThis.localStorage;
  }
});

test('missions that are not finished cannot be claimed and progress grows gradually', () => {
  fakeStorage();
  try {
    const day = '2026-12-18';
    const defs = getDailyMissions(day);
    // Pick a mission that needs more than one match worth of progress (if today has one).
    const multi = defs.find((m) => m.target > 1);
    if (multi) {
      assert.equal(claimMission(multi.id, day), 0);
      const r = { result: 'eliminated', placement: 20, kills: 0, damage: 0, survived: 0, airdrops: 0, pickups: 0, mode: 'classic' };
      recordMissionProgress(r, day);
      const m = getDailyMissions(day).find((x) => x.id === multi.id);
      assert.equal(m.progress < m.target, true);
      if (multi.kind !== 'matches' && multi.kind !== 'top10' && multi.kind !== 'modeMatches') {
        assert.equal(m.progress, 0);
      }
      assert.equal(claimMission(multi.id, day), 0);
    }
  } finally {
    delete globalThis.localStorage;
  }
});
