// Headless match simulator used by the test-suite and for balance checks.
// It drives the real Game engine with a simple "reasonable player" policy.
import { generateWorld } from '../src/world.js';
import { Game } from '../src/game.js';
import { dist } from '../src/utils.js';

export const VIEW = { w: 1440, h: 900 };
let cachedWorld = null;
export function testWorld() {
  if (!cachedWorld) cachedWorld = generateWorld(9931);
  return cachedWorld;
}

/**
 * Run one full match.
 * mode: 'idle' (no input), 'active' (loot + fight + rotate like a casual player).
 */
export function simulate(seed, { mode = 'active', spawnPoiId = 'dust', maxSeconds = 320 } = {}) {
  const world = testWorld();
  const g = new Game(world, { seed, playerName: 'تست', spawnPoiId });
  const events = { kills: 0, playerHurt: 0, zoneKills: 0, botKills: 0, airdrops: 0, pickups: 0 };
  g.onEvent = (type, d) => {
    if (type === 'playerHurt') events.playerHurt += d.damage;
    if (type === 'pickup') events.pickups++;
    if (type === 'airdropLanded') events.airdrops++;
    if (type === 'kill') {
      events.kills++;
      if (d.victim && !d.victim.isPlayer) {
        if (d.isZone) events.zoneKills++;
        else events.botKills++;
      }
    }
  };

  const p = g.player;
  let pickupTimer = 0;
  let aliveLog = [];
  const start = performance.now();
  const totalFrames = Math.round(maxSeconds * 60);

  for (let i = 0; i < totalFrames; i++) {
    const input = { moveX: 0, moveY: 0, fire: false, firePressed: false, ads: false, sprint: false };
    pickupTimer -= 1 / 60;

    if (mode === 'active' && g.phase === 'playing' && p.alive) {
      const z = g.zone;
      const zt = z.next || z.center;
      const zr = z.next ? z.next.radius : z.radius;
      const dz = dist(p.x, p.y, zt.x, zt.y);

      // Fight the closest bot we can actually see.
      let target = null; let targetDist = Infinity;
      for (const b of g.bots) {
        if (!b.alive) continue;
        const d = dist(p.x, p.y, b.x, b.y);
        if (d < 700 && d < targetDist && !world.lineBlocked(p.x, p.y, b.x, b.y)) { target = b; targetDist = d; }
      }
      // Find useful loot inside the next zone.
      let loot = null; let lootDist = Infinity;
      const current = g.getActiveWeapon();
      const bestHeldPower = Math.max(...p.weapons.filter(Boolean).map((w) => g.getActiveWeapon({ active: 0, weapons: [w] })?.stats.power || 0));
      for (const it of g.loot) {
        if (it.taken) continue;
        const d = dist(p.x, p.y, it.x, it.y);
        if (d > 560 || d >= lootDist) continue;
        if (z.next && dist(it.x, it.y, z.next.x, z.next.y) > z.next.radius) continue;
        let want = false;
        if (it.type === 'weapon') {
          const w = it.weapon;
          const power = (w ? g.getActiveWeapon({ active: 0, weapons: [{ defId: w.defId, tier: w.tier }] }).stats.power : 0);
          want = !p.weapons[1] || power > bestHeldPower + 0.5;
        } else if (it.type === 'med') want = p.meds < 3;
        else if (it.type === 'plate') want = p.plates < 3;
        else if (it.type === 'ammo') want = (p.ammo[it.ammoType] || 0) < 150;
        if (!want) continue;
        if (world.lineBlocked(p.x, p.y, it.x, it.y)) continue;
        lootDist = d; loot = it;
      }

      if (target) {
        input.aimVector = { active: true, x: target.x - p.x, y: target.y - p.y };
        input.ads = targetDist > 240;
        input.fire = true;
        input.firePressed = true;
        const ang = Math.atan2(p.y - target.y, p.x - target.x) + (targetDist < 150 ? 0.4 : 0) + g.time * 0.9;
        input.moveX = Math.cos(ang); input.moveY = Math.sin(ang);
        if (p.hp < 40 && p.meds > 0 && !p.heal && targetDist > 320) g.startHeal('med');
      } else {
        let tx; let ty; let sprint = false;
        if (loot && lootDist > 46) { tx = loot.x; ty = loot.y; sprint = true; }
        else if (dz > zr * 0.68) { tx = zt.x; ty = zt.y; sprint = true; }
        else {
          const a = g.time * 0.6;
          tx = zt.x + Math.cos(a) * zr * 0.38;
          ty = zt.y + Math.sin(a) * zr * 0.38;
        }
        const dx = tx - p.x; const dy = ty - p.y; const dl = Math.hypot(dx, dy) || 1;
        input.moveX = dx / dl; input.moveY = dy / dl; input.sprint = sprint;
        input.aimVector = { active: true, x: dx, y: dy };
        if (p.hp < 65 && p.meds > 0 && !p.heal) g.startHeal('med');
        else if (p.armor < 40 && p.plates > 0 && !p.heal) g.startHeal('plate');
      }

      // Pick up at most once every 0.3s and never swap when both slots are full (avoids drop/pick loops).
      if (pickupTimer <= 0) {
        pickupTimer = 0.3;
        const near = g.nearestLoot(78);
        if (near) {
          const info = g.getPickupInfo();
          if (info && info.canPick && (info.kind === 'airdrop' || !String(info.action).includes('تعویض'))) g.tryPickup();
        }
      }
    }

    g.update(1 / 60, input, VIEW);
    if (i % 1800 === 0) aliveLog.push(g.aliveCount);
    if (g.over) break;
  }

  return {
    seed, mode, ms: Math.round(performance.now() - start), time: +g.time.toFixed(1), over: g.over,
    aliveLog, events, result: g.result, botsAlive: g.bots.filter((b) => b.alive).length,
    playerAlive: p.alive, weapons: p.weapons.map((w) => w && { id: w.defId, tier: w.tier }), pickups: events.pickups,
  };
}

if (process.argv[1] && process.argv[1].endsWith('sim.mjs')) {
  const seeds = process.argv.slice(2).map(Number);
  const list = seeds.length ? seeds : [12345, 777, 2026, 42, 9001, 31337];
  for (const seed of list) {
    const r = simulate(seed, { mode: process.env.MODE || 'active' });
    const x = r.result || {};
    console.log(JSON.stringify({
      seed: r.seed, time: r.time, ms: r.ms, place: x.placement, kills: x.kills, dmg: x.damage, score: x.score,
      won: x.result === 'win', by: x.killedBy || (x.killedByZone ? 'ZONE' : null), alive: r.aliveLog.join('>'),
      botsAlive: r.botsAlive, pickups: r.pickups, weapons: r.weapons,
    }));
  }
}
