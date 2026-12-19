// ---------------------------------------------------------------------------
// ZONE//99 — match engine (no DOM dependencies; safe to run headless in tests)
// ---------------------------------------------------------------------------
import {
  WORLD_SIZE, LAND_MARGIN, TOTAL_PLAYERS, MAX_BOTS, PLAYER_RADIUS, BOT_RADIUS, BULLET_STEP,
  ZONE_START, ZONE_PHASES, ZONE_FINAL_DPS, WEAPONS, AMMO_TYPES, LOOT_TABLE, CONSUMABLES,
  RARITIES, makeWeaponInstance, resolveWeapon, damageAtDistance, computeScore,
  BOT_NAMES, BOT_COLORS, POIS,
  GAME_MODES, DEFAULT_BOT_WEAPON_TABLE, DEFAULT_BOT_TIER_WEIGHTS,
} from './config.js';
import {
  makeRng, clamp, TAU, dist, dist2, normalizeAngle, angleDelta, angleLerp, uid, lerp,
  segmentAABB, segmentCircle, faNum,
} from './utils.js';
import { gunLength } from './art.js';

export function baseZoomFor(w, h) {
  if (w < 700) return clamp(w / 520, 0.78, 1.0);
  return clamp(Math.max(w / 1700, h / 1020), 0.82, 1.45);
}

function countAlive(entities) {
  let n = 0;
  for (const e of entities) if (e.alive) n++;
  return n;
}

export class Game {
  constructor(world, opts = {}) {
    this.world = world;
    this.seed = (opts.seed ?? ((Date.now() ^ 0x9e3779b9) >>> 0)) || 1;
    this.rng = makeRng(this.seed);
    this.audio = opts.audio || null;
    this.onEvent = opts.onEvent || (() => {});
    this.playerName = (opts.playerName || 'مبارز').slice(0, 20);
    this.spawnPoiId = opts.spawnPoiId || null;
    this.touchMode = !!opts.touchMode;
    this.mode = GAME_MODES[opts.mode] ? opts.mode : 'classic';
    this.modeCfg = GAME_MODES[this.mode];
    this.bonusSupplies = Math.max(0, Math.min(1, opts.bonusSupplies | 0));
    this.zonePhases = ZONE_PHASES.map((p) => ({
      ...p,
      wait: Math.max(6, Math.round(p.wait * (this.modeCfg.zoneWait || 1))),
      shrink: Math.max(5, Math.round(p.shrink * (this.modeCfg.zoneShrink || 1))),
      dps: +(p.dps * (this.modeCfg.zoneDps || 1)).toFixed(2),
    }));

    this.time = 0;
    this.phase = 'drop';
    this.dropDuration = 2.35;
    this.dropTimer = this.dropDuration;
    this.over = false;
    this.result = null;
    this.aliveCount = TOTAL_PLAYERS;

    this.entities = [];
    this.bots = [];
    this.bullets = [];
    this.particles = [];
    this.texts = [];
    this.pings = [];
    this.loot = [];
    this.nextEntityId = 1;
    this.nextLootId = 1;

    this.airdrop = null;
    this.airdropSpawned = {};
    this.opponentGhost = null;
    this.camInit = false;
    this.camera = { x: 0, y: 0, zoom: 1, shake: 0, baseZoom: 1 };
    this._dropT = 0;

    this.zone = {
      center: { x: ZONE_START.x, y: ZONE_START.y },
      radius: ZONE_START.radius,
      phase: 0, state: 'waiting', timer: this.zonePhases[0].wait, dps: this.zonePhases[0].dps,
      next: null, from: null, shrinkDuration: 0, tick: 0.4,
    };

    this.buildLoot();
    this.buildEntities();
    this.prepareNextZone();
  }

  emit(type, data = {}) {
    try {
      this.onEvent(type, data);
    } catch (err) {
      // Never let a UI listener break the simulation.
      console.error('[ZONE99] event handler failed', type, err);
    }
  }

  rand() {
    return this.rng();
  }

  // =========================================================================
  // Match setup
  // =========================================================================
  buildLoot() {
    const rng = this.rng;
    const tierWeights = { 0: LOOT_TABLE.tierWeights[0], 1: LOOT_TABLE.tierWeights[1], 2: LOOT_TABLE.tierWeights[2], 3: LOOT_TABLE.tierWeights[3] };
    for (const spot of this.world.lootSpots) {
      let type = rng.weighted(LOOT_TABLE.typeWeights);
      if (spot.featured) type = 'weapon';
      const item = {
        id: this.nextLootId++, x: spot.x + rng.range(-7, 7), y: spot.y + rng.range(-7, 7),
        type, taken: false, phase: rng() * TAU, bornAt: 0, source: 'world',
      };
      if (type === 'weapon') {
        const table = spot.featured
          ? (this.modeCfg.featuredWeaponWeights || LOOT_TABLE.featuredWeaponWeights)
          : (this.modeCfg.lootWeaponWeights || LOOT_TABLE.weaponWeights);
        item.weapon = { defId: rng.weighted(table), tier: +rng.weighted(tierWeights), mag: null };
      } else if (type === 'ammo') {
        item.ammoType = rng.weighted(LOOT_TABLE.ammoWeights);
        item.amount = AMMO_TYPES[item.ammoType].pickup;
      } else {
        item.amount = 1;
      }
      this.loot.push(item);
    }
  }

  buildEntities() {
    const rng = this.rng;
    const playerPoi = this.spawnPoiId
      ? POIS.find((p) => p.id === this.spawnPoiId) || rng.pick(POIS)
      : rng.pick(POIS);
    // Pick a free spawn for the player inside the initial zone.
    let spawn = null;
    for (let i = 0; i < 120 && !spawn; i++) {
      const rad = i < 60 ? rng.range(85, playerPoi.radius * 0.62) : rng.range(20, 100);
      const a = rng() * TAU;
      const x = playerPoi.x + Math.cos(a) * rad;
      const y = playerPoi.y + Math.sin(a) * rad;
      if (dist(x, y, ZONE_START.x, ZONE_START.y) > ZONE_START.radius - 70) continue;
      if (this.world.isCircleFree(x, y, PLAYER_RADIUS + 4)) { spawn = { x, y }; break; }
    }
    if (!spawn) {
      spawn = { x: playerPoi.x, y: playerPoi.y };
      for (let i = 0; i < 80; i++) {
        const s = this.world.findFreeSpot(playerPoi.x, playerPoi.y, 20, 320, rng, PLAYER_RADIUS + 4, 10);
        if (s && dist(s.x, s.y, ZONE_START.x, ZONE_START.y) < ZONE_START.radius - 70) { spawn = s; break; }
      }
    }
    const startAngle = Math.atan2(playerPoi.y - spawn.y, playerPoi.x - spawn.x);
    const startAmmo = { light: 0, heavy: 0, shell: 0, sniper: 0, ...(this.modeCfg.startAmmo || {}) };
    const player = {
      id: 0, name: this.playerName, isPlayer: true, x: spawn.x, y: spawn.y, r: PLAYER_RADIUS,
      angle: startAngle, aimAngle: startAngle, vx: 0, vy: 0, speed: 0,
      hp: 100, maxHp: 100, armor: this.modeCfg.startArmor ?? 50, maxArmor: 100, alive: true,
      weapons: [(this.modeCfg.startWeapons || ['pistol']).map((d) => makeWeaponInstance(d, 0, true))[0], null], active: 0,
      ammo: this.mode === 'classic' ? { light: 72, heavy: 0, shell: 0, sniper: 0 } : { ...startAmmo },
      meds: this.modeCfg.startMeds ?? 2, plates: this.modeCfg.startPlates ?? 2,
      fireCooldown: 0, bloom: 0, reloading: false, reloadTimer: 0, switchTimer: 0,
      heal: null, sprinting: false, ads: false, moving: false,
      hitFlash: 0, footstep: 0, lastHitTime: -99, lastHitBy: null, lastHitAngle: 0, lastShotTime: -99,
      muzzle: 0, muzzleAngle: 0,
      stats: { kills: 0, damage: 0, shots: 0, hits: 0, pickups: 0, airdrops: 0 },
      spawnPoi: playerPoi.id, color: '#f2eee1', accent: '#d8ff3e',
    };
    if (this.bonusSupplies > 0) {
      player.meds = Math.min(CONSUMABLES.med.max, player.meds + 1);
      player.plates = Math.min(CONSUMABLES.plate.max, player.plates + 1);
    }
    player.angle = startAngle;
    this.player = player;
    this.entities.push(player);

    // ---- Bot spawn assignments ------------------------------------------------
    const otherPois = POIS.filter((p) => p.id !== playerPoi.id);
    const counts = new Map();
    counts.set(playerPoi.id, 2);
    const baseCounts = [4, 4, 4, 4, 4, 3, 3]; // 26 bots across the other seven POIs
    otherPois.forEach((p, i) => counts.set(p.id, baseCounts[i] ?? 3));
    // 2 + 26 = 28 POI bots, and 7 roamers. Total 35 bots.
    const assignments = [];
    for (const [poiId, n] of counts) for (let i = 0; i < n; i++) assignments.push({ type: 'poi', poiId });
    for (let i = 0; i < 7; i++) assignments.push({ type: 'roam' });
    // Fisher–Yates so bot names / colors don't line up with a fixed POI order.
    for (let i = assignments.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [assignments[i], assignments[j]] = [assignments[j], assignments[i]];
    }

    const names = BOT_NAMES.slice();
    for (let i = names.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [names[i], names[j]] = [names[j], names[i]];
    }
    const placed = [{ x: player.x, y: player.y }];
    const weaponTable = this.modeCfg.botWeaponTable || DEFAULT_BOT_WEAPON_TABLE;
    const tierWeights = this.modeCfg.botTierWeights || DEFAULT_BOT_TIER_WEIGHTS;
    const skillRange = this.modeCfg.botSkill || [0.32, 0.84];
    const calmRange = this.modeCfg.botCalm || [12, 21];

    for (let i = 0; i < MAX_BOTS; i++) {
      const asg = assignments[i] || { type: 'roam' };
      let pos = null;
      if (asg.type === 'poi') {
        const poi = POIS.find((p) => p.id === asg.poiId);
        const minDist = poi.id === playerPoi.id ? 560 : 0;
        for (let t = 0; t < 90 && !pos; t++) {
          const rad = rng.range(55, poi.radius * 0.82);
          const a = rng() * TAU;
          const x = poi.x + Math.cos(a) * rad;
          const y = poi.y + Math.sin(a) * rad;
          if (dist(x, y, ZONE_START.x, ZONE_START.y) > ZONE_START.radius - 55) continue;
          if (!this.world.isCircleFree(x, y, BOT_RADIUS + 4)) continue;
          if (minDist && dist(x, y, player.x, player.y) < minDist) continue;
          if (placed.some((p) => dist(x, y, p.x, p.y) < 140)) continue;
          pos = { x, y };
        }
        if (!pos) {
          // Relax constraints slightly but stay in the zone.
          for (let t = 0; t < 80 && !pos; t++) {
            const rad = rng.range(30, poi.radius * 0.95);
            const a = rng() * TAU;
            const x = clamp(poi.x + Math.cos(a) * rad, LAND_MARGIN + 40, WORLD_SIZE - LAND_MARGIN - 40);
            const y = clamp(poi.y + Math.sin(a) * rad, LAND_MARGIN + 40, WORLD_SIZE - LAND_MARGIN - 40);
            if (dist(x, y, ZONE_START.x, ZONE_START.y) > ZONE_START.radius - 45) continue;
            if (!this.world.isCircleFree(x, y, BOT_RADIUS + 3)) continue;
            if (dist(x, y, player.x, player.y) < 380) continue;
            if (placed.some((p) => dist(x, y, p.x, p.y) < 100)) continue;
            pos = { x, y };
          }
        }
        if (!pos) {
          // Last resort: any free spot inside the initial zone.
          pos = this.world.randomFreeSpotInCircle(ZONE_START.x, ZONE_START.y, ZONE_START.radius - 130, rng, BOT_RADIUS + 3, 240);
        }
      } else {
        for (let t = 0; t < 160 && !pos; t++) {
          const a = rng() * TAU;
          const rad = Math.sqrt(rng()) * (ZONE_START.radius - 160);
          const x = ZONE_START.x + Math.cos(a) * rad;
          const y = ZONE_START.y + Math.sin(a) * rad;
          if (x < LAND_MARGIN + 60 || x > WORLD_SIZE - LAND_MARGIN - 60 || y < LAND_MARGIN + 60 || y > WORLD_SIZE - LAND_MARGIN - 60) continue;
          if (!this.world.isCircleFree(x, y, BOT_RADIUS + 4)) continue;
          if (dist(x, y, player.x, player.y) < 620) continue;
          if (POIS.some((p) => dist(x, y, p.x, p.y) < 190)) continue;
          if (placed.some((p) => dist(x, y, p.x, p.y) < 90)) continue;
          pos = { x, y };
        }
        if (!pos) {
          pos = this.world.randomFreeSpotInCircle(ZONE_START.x, ZONE_START.y, ZONE_START.radius - 130, rng, BOT_RADIUS + 3, 240);
        }
      }
      if (!pos) continue; // extremely unlikely: skip rather than crash
      placed.push(pos);
      const defId = rng.weighted(weaponTable);
      const tier = +rng.weighted(tierWeights);
      const skill = rng.range(skillRange[0], skillRange[1]);
      const weapon = makeWeaponInstance(defId, tier, true);
      const st = resolveWeapon(weapon);
      const bot = {
        id: i + 1, name: names[i % names.length], isPlayer: false,
        x: pos.x, y: pos.y, r: BOT_RADIUS, angle: rng() * TAU, aimAngle: 0,
        vx: 0, vy: 0, speed: 0,
        hp: 100, maxHp: 100, armor: rng.chance(0.45) ? rng.int(1, 2) * 20 : 0, maxArmor: 100,
        alive: true, weapon, reloading: false, reloadTimer: 0, fireCooldown: rng() * 0.4,
        burstLeft: 0, burstPause: 0, reaction: 0.5, muzzle: 0, muzzleAngle: 0,
        target: null, targetVisible: false, targetSeenAt: -99, lastKnown: null, lastAttacker: null,
        lastHitTime: -99, lastHitBy: null, alert: null, alertCooldown: rng() * 2, investigate: null,
        calm: calmRange[0] + rng() * (calmRange[1] - calmRange[0]),
        perceiveTimer: rng() * 0.25, path: null, pathIndex: 0, goal: null, goalType: 'idle',
        goalRefresh: 0, repathTimer: 0, lootGoal: null, ignoreLoot: null,
        strafeDir: rng.chance(0.5) ? 1 : -1, strafeTimer: rng() * 0.8,
        dodgeTimer: 0, dodgeDir: 0, stuckTimer: 0, progressX: pos.x, progressY: pos.y, progressTimer: 0,
        skill, vision: rng.range(470, 700) + skill * 70, aimSigma: lerp(0.098, 0.045, skill),
        turnRate: lerp(5.8, 9.0, skill), color: BOT_COLORS[i % BOT_COLORS.length],
        accent: '#f0ede2', kills: 0, hitFlash: 0, footstep: 0, moving: false,
        aimNoise: 0, aimNoiseTimer: 0, lastPingTime: -9, spawnPoi: asg.poiId || null,
        wanderTimer: 0, retreatUntil: 0, retreatFrom: null,
      };
      bot.aimAngle = bot.angle;
      bot.burstLeft = 2 + Math.floor(rng() * 3);
      this.bots.push(bot);
      this.entities.push(bot);
    }
  }

  prepareNextZone() {
    const z = this.zone;
    const cfg = this.zonePhases[z.phase];
    if (!cfg) {
      z.state = 'final';
      z.next = null;
      z.timer = Infinity;
      z.dps = ZONE_FINAL_DPS;
      return;
    }
    const maxOffset = Math.max(0, z.radius - cfg.radius - 30);
    const a = this.rng() * TAU;
    const off = maxOffset * (0.3 + 0.7 * Math.sqrt(this.rng()));
    let nx = z.center.x + Math.cos(a) * off;
    let ny = z.center.y + Math.sin(a) * off;
    const lim = 300;
    nx = clamp(nx, lim, WORLD_SIZE - lim);
    ny = clamp(ny, lim, WORLD_SIZE - lim);
    z.next = { x: nx, y: ny, radius: cfg.radius };
    z.state = 'waiting';
    z.timer = cfg.wait;
    z.dps = cfg.dps;
    z.shrinkDuration = cfg.shrink;
  }

  // =========================================================================
  // Main update
  // =========================================================================
  update(dt, input = {}, view = { w: 1280, h: 720 }) {
    dt = clamp(dt, 0.001, 0.05);
    input = input || {};

    if (this.phase === 'drop') {
      this.dropTimer -= dt;
      this._dropT = 1 - clamp(this.dropTimer / this.dropDuration, 0, 1);
      this.zone.tick = 0.4;
      this.updateCamera(dt, view, {});
      this.updateParticles(dt);
      this._syncBotVelocitiesZero(dt);
      if (this.dropTimer <= 0) {
        this._dropT = 1;
        this.phase = 'playing';
        this.time = 0;
        this.emit('landed');
        if (this.audio) this.audio.play('land');
      }
      return;
    }

    if (this.over) {
      this.updateParticles(dt);
      this.updateCamera(dt, view, {});
      return;
    }

    this.time += dt;
    this.updateZone(dt);
    if (this.over) return;

    this.updatePlayer(dt, input, view);
    if (this.over) return;

    for (const bot of this.bots) {
      if (this.over) break;
      if (bot.alive) this.updateBot(bot, dt);
    }
    if (this.over) return;

    this.updateBullets(dt);
    if (this.over) return;

    this.updateAirdrop(dt);
    this.updateParticles(dt);
    this.updateCamera(dt, view, input);
  }

  updateCamera(dt, view, input) {
    const cam = this.camera;
    const p = this.player;
    const w = view.w || 1280;
    const h = view.h || 720;
    const base = baseZoomFor(w, h);
    cam.baseZoom = base;
    let targetZoom = base;
    if (this.phase === 'drop') {
      targetZoom = base * 0.78;
    } else if (p.ads && p.weapons[p.active]) {
      targetZoom = base * resolveWeapon(p.weapons[p.active]).zoom;
    }
    // Look-ahead toward the aim point.
    let lx = 0;
    let ly = 0;
    if (this.phase !== 'drop' && !this.over) {
      const av = input.aimVector;
      if (av && av.active) {
        lx = av.x * 92;
        ly = av.y * 92;
      } else if (typeof input.mouseX === 'number') {
        const wx = cam.x + (input.mouseX - w / 2) / cam.zoom;
        const wy = cam.y + (input.mouseY - h / 2) / cam.zoom;
        const dx = wx - p.x;
        const dy = wy - p.y;
        const d = Math.hypot(dx, dy) || 1;
        const look = Math.min(d * 0.16, 118);
        lx = (dx / d) * look;
        ly = (dy / d) * look;
      }
    }
    if (p.ads) { lx *= 0.65; ly *= 0.65; }
    let desiredX = p.x + lx;
    let desiredY = p.y + ly;
    const halfW = w / (2 * targetZoom);
    const halfH = h / (2 * targetZoom);
    if (halfW * 2 < WORLD_SIZE) desiredX = clamp(desiredX, halfW, WORLD_SIZE - halfW); else desiredX = WORLD_SIZE / 2;
    if (halfH * 2 < WORLD_SIZE) desiredY = clamp(desiredY, halfH, WORLD_SIZE - halfH); else desiredY = WORLD_SIZE / 2;

    if (!this.camInit) {
      cam.x = desiredX; cam.y = desiredY; cam.zoom = targetZoom; this.camInit = true;
    } else {
      const kz = 1 - Math.exp(-dt * 9);
      cam.zoom = lerp(cam.zoom, targetZoom, kz);
      const kp = this.phase === 'drop' ? 1 - Math.exp(-dt * 5) : 1 - Math.exp(-dt * 8.5);
      cam.x = lerp(cam.x, desiredX, kp);
      cam.y = lerp(cam.y, desiredY, kp);
    }
    cam.shake = Math.max(0, cam.shake - dt * (2.6 + cam.shake * 2.2));
  }

  _syncBotVelocitiesZero(dt) {
    // Bots are frozen during the drop-in; make sure their stored velocity is zero.
    for (const bot of this.bots) { bot.vx = 0; bot.vy = 0; }
  }

  // =========================================================================
  // Zone
  // =========================================================================
  updateZone(dt) {
    const z = this.zone;
    if (z.state === 'waiting') {
      z.timer -= dt;
      if (z.timer <= 0) {
        z.state = 'shrinking';
        z.from = { x: z.center.x, y: z.center.y, radius: z.radius };
        z.timer = z.shrinkDuration;
        const cfg = this.zonePhases[z.phase];
        this.emit('zoneShrink', { phase: z.phase + 1, duration: cfg.shrink, dps: cfg.dps });
        if (this.audio) this.audio.play('zoneAlarm', { volume: 0.55 });
      }
    } else if (z.state === 'shrinking' && z.next) {
      z.timer -= dt;
      const k = clamp(1 - z.timer / Math.max(0.001, z.shrinkDuration), 0, 1);
      z.center.x = lerp(z.from.x, z.next.x, k);
      z.center.y = lerp(z.from.y, z.next.y, k);
      z.radius = lerp(z.from.radius, z.next.radius, k);
      if (z.timer <= 0) {
        z.center.x = z.next.x; z.center.y = z.next.y; z.radius = z.next.radius;
        z.phase += 1;
        if (z.phase >= this.zonePhases.length) {
          z.state = 'final';
          z.next = null;
          z.timer = 0;
          z.dps = ZONE_FINAL_DPS * (this.modeCfg.zoneDps || 1);
          this.emit('zoneFinal');
        } else {
          const completed = z.phase;
          this.prepareNextZone();
          this.emit('zonePhase', { phase: z.phase + 1 });
          if ((this.modeCfg.airdropPhases || [1, 3]).includes(completed)) this.spawnAirdrop();
        }
      }
    }

    // Damage tick (twice a second).
    z.tick -= dt;
    if (z.tick <= 0) {
      z.tick += 0.5;
      const dmg = z.dps * 0.5;
      for (const e of this.entities) {
        if (!e.alive) continue;
        if (dist(e.x, e.y, z.center.x, z.center.y) > z.radius + e.r * 0.2) {
          this.applyDamage(e, dmg, null, { isZone: true, weaponId: null, silentNumber: true });
          if (this.over) break;
        }
      }
    }
  }

  spawnAirdrop() {
    if (!(this.modeCfg.airdropPhases || [1, 3]).includes(this.zone.phase)) return;
    const target = this.zone.next || this.zone.center;
    const searchR = Math.max(60, (this.zone.next ? this.zone.next.radius : this.zone.radius) * 0.55);
    const spot = this.world.randomFreeSpotInCircle(target.x, target.y, searchR, this.rng, 26)
      || this.world.findFreeSpot(target.x, target.y, 10, searchR, this.rng, 26, 60);
    if (!spot) return;
    const count = (this.airdrop?.count || 0) + 1;
    this.airdrop = {
      id: uid('air'), count, x: spot.x, y: spot.y, drop: 4.4, total: 4.4, landed: false, opened: false,
      smokeTimer: 0, sway: this.rng() * TAU, openedBy: null,
    };
    this.emit('airdrop', { x: spot.x, y: spot.y, count });
    if (this.audio) this.audio.play('airdrop', { volume: 0.6 });
  }

  openAirdrop(entity) {
    const air = this.airdrop;
    if (!air || !air.landed || air.opened) return false;
    air.opened = true;
    air.openedBy = entity.id;
    // Loot burst + smoke ring.
    this.spawnPickupBurst(air.x, air.y, '#ffb52e', 26);
    if (entity.isPlayer) {
      const p = entity;
      const table = this.modeCfg.airdropWeapons || LOOT_TABLE.airdropWeaponWeights;
      const defId = this.rng.weighted(table);
      const tier = RARITIES.length - 1;
      const inst = makeWeaponInstance(defId, tier, true);
      const st = resolveWeapon(inst);
      this.giveWeapon(p, inst);
      p.ammo[st.ammo] = Math.min(AMMO_TYPES[st.ammo].cap, p.ammo[st.ammo] + 90);
      p.armor = Math.min(100, p.armor + 50);
      p.meds = Math.min(CONSUMABLES.med.max, p.meds + 1);
      p.plates = Math.min(CONSUMABLES.plate.max, p.plates + 1);
      p.hp = Math.min(p.maxHp, p.hp + 25);
      p.stats.airdrops = (p.stats.airdrops || 0) + 1;
      p.stats.pickups = (p.stats.pickups || 0) + 1;
      this.emit('pickup', { kind: 'airdrop', weaponId: defId, tier, name: st.name, rarity: RARITIES[tier] });
      if (this.audio) this.audio.play('airdropOpen');
    } else {
      const b = entity;
      const defId = this.rng.weighted(this.modeCfg.botAirdropWeapons || LOOT_TABLE.botAirdropWeaponWeights);
      b.weapon = makeWeaponInstance(defId, RARITIES.length - 1, true);
      b.reloading = false; b.reloadTimer = 0; b.burstLeft = 3;
      b.armor = Math.min(100, b.armor + 50);
      b.hp = Math.min(b.maxHp, b.hp + 45);
      this.emit('killfeed', {
        killer: b.name, victim: null, weaponId: null, isZone: false, system: 'airdrop', playerInvolved: false,
      });
    }
    return true;
  }

  // =========================================================================
  // Player
  // =========================================================================
  getActiveWeapon(entity = this.player) {
    const inst = entity.weapons[entity.active];
    return inst ? { inst, stats: resolveWeapon(inst) } : null;
  }

  updatePlayer(dt, input, view) {
    const p = this.player;
    if (!p.alive) return;
    p.hitFlash = Math.max(0, p.hitFlash - dt * 4.5);
    p.muzzle = Math.max(0, p.muzzle - dt);
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    p.switchTimer = Math.max(0, p.switchTimer - dt);
    p.bloom = Math.max(0, p.bloom - dt * (0.075 + p.bloom * 3.5));
    p.lastHitTime = p.lastHitTime; // (kept for UI)

    const active = this.getActiveWeapon();
    if (!active) return;
    const st = active.stats;

    // ---- aim ----------------------------------------------------------------
    let aimAngle = p.aimAngle;
    const av = input.aimVector;
    if (av && av.active) {
      aimAngle = Math.atan2(av.y, av.x);
    } else if (typeof input.mouseX === 'number') {
      const wx = this.camera.x + (input.mouseX - view.w / 2) / this.camera.zoom;
      const wy = this.camera.y + (input.mouseY - view.h / 2) / this.camera.zoom;
      aimAngle = Math.atan2(wy - p.y, wx - p.x);
    }
    // Touch aim assist (gentle magnetism only when firing).
    if (input.isTouch && (input.fire || input.firePressed)) {
      aimAngle = this.aimAssist(p, aimAngle);
    }
    p.aimAngle = aimAngle;
    p.angle = aimAngle;

    // ---- movement -----------------------------------------------------------
    let mx = input.moveX || 0;
    let my = input.moveY || 0;
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }

    const wantsFire = !!(input.fire || input.firePressed);
    if (input.firePressed && p.heal) {
      p.heal = null;
      this.emit('healCancel');
    }
    const canSprint = !!input.sprint && ml > 0.1 && !input.ads && !p.heal;
    p.sprinting = canSprint && !wantsFire;
    if (p.sprinting) p.ads = false;
    else p.ads = !!input.ads && !p.heal && !p.sprinting;

    let speed = 234;
    if (p.sprinting) speed = 326;
    else if (p.ads) speed = 158;
    if (p.heal) speed = 98;
    if (p.reloading) speed *= 0.93;
    const beforeX = p.x; const beforeY = p.y;
    if (ml > 0.04) {
      const res = this.world.moveEntity(p.x, p.y, mx * speed * dt * Math.min(1, ml), my * speed * dt * Math.min(1, ml), p.r);
      p.x = res.x; p.y = res.y;
    }
    const moved = Math.hypot(p.x - beforeX, p.y - beforeY);
    p.moving = ml > 0.05;
    p.speed = dt > 0 ? moved / dt : 0;
    if (dt > 0) {
      p.vx = lerp(p.vx, (p.x - beforeX) / dt, 0.35);
      p.vy = lerp(p.vy, (p.y - beforeY) / dt, 0.35);
    }
    // Footstep dust.
    if (ml > 0.05 && p.speed > 80) {
      p.footstep -= dt * (p.sprinting ? 1.5 : 1);
      if (p.footstep <= 0) {
        p.footstep = 0.15;
        this.addParticle({
          type: 'dust', layer: 'ground', x: p.x - mx * 8 + this.rng.range(-5, 5), y: p.y - my * 8 + 9,
          vx: -mx * 12 + this.rng.range(-8, 8), vy: -my * 12 + this.rng.range(-8, 4),
          life: 0.45, maxLife: 0.45, size: this.rng.range(3, 6) + (p.sprinting ? 2 : 0),
          color: 'rgba(215,198,160,0.32)', drag: 2.4,
        });
      }
    }

    // ---- healing ------------------------------------------------------------
    if (p.heal) {
      p.heal.timer += dt;
      if (p.heal.timer >= p.heal.duration) {
        const kind = p.heal.type;
        if (kind === 'med') {
          p.meds = Math.max(0, p.meds - 1);
          p.hp = Math.min(p.maxHp, p.hp + CONSUMABLES.med.heal);
        } else {
          p.plates = Math.max(0, p.plates - 1);
          p.armor = Math.min(p.maxArmor, p.armor + CONSUMABLES.plate.armor);
        }
        p.heal = null;
        this.emit('healed', { kind });
        if (this.audio) this.audio.play('healDone');
      }
    }

    // ---- reload -------------------------------------------------------------
    if (p.reloading) {
      p.reloadTimer -= dt;
      if (p.reloadTimer <= 0) {
        const inst = active.inst;
        const need = st.magSize - inst.mag;
        const take = Math.min(need, p.ammo[st.ammo] || 0);
        inst.mag += take;
        p.ammo[st.ammo] = Math.max(0, (p.ammo[st.ammo] || 0) - take);
        p.reloading = false;
        p.reloadTimer = 0;
        this.emit('reloaded');
        if (this.audio) this.audio.play('reloadDone');
      }
    }

    // ---- firing -------------------------------------------------------------
    // Touch players hold the fire button, so semi-auto weapons repeat at their RPM while it is held.
    const trigger = input.firePressed || (st.auto && input.fire) || (input.isTouch && input.fire);
    if (trigger) {
      // Shooting interrupts healing and sprinting.
      if (p.heal) p.heal = null;
      p.sprinting = false;
      if (p.switchTimer <= 0 && !p.reloading && p.fireCooldown <= 0) {
        if (active.inst.mag <= 0) {
          if (p.ammo[st.ammo] > 0) {
            this.startReload();
          } else if (input.firePressed) {
            if (this.audio) this.audio.play('dry');
            p.fireCooldown = 0.25;
          }
        } else {
          this.playerShoot(p, active, st, aimAngle, input);
        }
      }
    }
  }

  aimAssist(p, baseAngle) {
    let best = null;
    let bestDiff = 0.34;
    for (const b of this.bots) {
      if (!b.alive) continue;
      const dx = b.x - p.x; const dy = b.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > 600) continue;
      const diff = angleDelta(baseAngle, Math.atan2(dy, dx));
      if (Math.abs(diff) < bestDiff && this.world.lineOfSight(p.x, p.y, b.x, b.y)) {
        bestDiff = Math.abs(diff);
        best = Math.atan2(dy, dx);
      }
    }
    if (best === null) return baseAngle;
    return baseAngle + clamp(angleDelta(baseAngle, best), -0.13, 0.13);
  }

  playerShoot(p, active, st, aimAngle, input) {
    const inst = active.inst;
    inst.mag -= 1;
    p.fireCooldown = 60 / st.rpm;
    const moveFactor = 1 + clamp(p.speed / 320, 0, 1) * (p.ads ? 0.55 : 0.95);
    const cone = (p.ads ? st.adsSpread : st.spread) * moveFactor + p.bloom;
    this.fireVolley(p, st, aimAngle, cone, { isPlayer: true, rng: this.rng });
    p.stats.shots += st.pellets;
    p.bloom = Math.min(0.08, p.bloom + st.recoil * (p.ads ? 0.55 : 1));
    p.lastShotTime = this.time;
    p.muzzle = 0.065;
    p.muzzleAngle = aimAngle;
    this.camera.shake = Math.min(1.25, this.camera.shake + 0.1 + st.recoil * 4.2);
    // Shell casing.
    this.addParticle({
      type: 'shell', layer: 'ground', x: p.x + Math.cos(aimAngle) * 20, y: p.y + Math.sin(aimAngle) * 20 + 5,
      vx: Math.cos(aimAngle + Math.PI / 2) * this.rng.range(45, 85) + this.rng.range(-12, 12),
      vy: Math.sin(aimAngle + Math.PI / 2) * this.rng.range(45, 85) - 24 + this.rng.range(-12, 12),
      life: 0.55, maxLife: 0.55, size: 3.2, color: '#e3c06a', rot: this.rng() * TAU, vr: this.rng.range(-14, 14), drag: 3.2, layerOrder: 0,
    });
    if (this.audio) this.audio.play(st.sound, { volume: 0.58 });
    this.emit('playerShot', { weaponId: st.id, x: p.x, y: p.y, noise: st.type === 'sniper' ? 980 : st.type === 'shotgun' ? 760 : 650 });
    this.makeNoise(p, st.type === 'sniper' ? 980 : st.type === 'shotgun' ? 760 : 650);
  }

  /** Spawn one volley of bullets from a shooter. `cone` is the half-angle of the pellet pattern. */
  fireVolley(shooter, st, angle, cone, { isPlayer = false } = {}) {
    const rng = this.rng;
    const pellets = st.pellets;
    const color = isPlayer ? '#ffe49a' : '#ff8a5a';
    for (let j = 0; j < pellets; j++) {
      let off;
      if (pellets === 1) off = rng.gauss() * cone * 0.62;
      else off = ((j / (pellets - 1)) - 0.5) * 2 * cone + (rng() - 0.5) * cone * 0.28;
      this.spawnBullet(shooter, st, angle + off, color, isPlayer);
    }
    // Muzzle sparks.
    const gx = shooter.x + Math.cos(angle) * (gunLength(st.id) + 10);
    const gy = shooter.y + Math.sin(angle) * (gunLength(st.id) + 10);
    for (let k = 0; k < (pellets > 1 ? 5 : 2); k++) {
      const a = angle + rng.range(-0.35, 0.35);
      this.addParticle({
        type: 'spark', layer: 'air', x: gx, y: gy, vx: Math.cos(a) * rng.range(90, 240), vy: Math.sin(a) * rng.range(90, 240),
        life: 0.13, maxLife: 0.13, size: rng.range(1.4, 2.4), color: '#ffe9a8', drag: 4,
      });
    }
  }

  spawnBullet(owner, st, angle, color, isPlayer) {
    const dx = Math.cos(angle); const dy = Math.sin(angle);
    this.bullets.push({
      x: owner.x + dx * 13, y: owner.y + dy * 13, px: owner.x + dx * 13, py: owner.y + dy * 13,
      dx, dy, speed: st.speed, dist: 0, maxDist: st.range, damage: st.damage, owner,
      weaponId: st.id, stats: st, color, alive: true, isPlayer: !!isPlayer,
    });
  }

  makeNoise(source, radius) {
    if (!source || !source.isPlayer) return;
    for (const b of this.bots) {
      if (!b.alive || b.target || b.alertCooldown > 0) continue;
      const d = dist(source.x, source.y, b.x, b.y);
      if (d > radius) continue;
      // Bots outside the safe zone ignore distractions unless they are close.
      const z = this.zone;
      if (dist(b.x, b.y, z.center.x, z.center.y) > z.radius - 30 && d > 360) continue;
      if (this.rng() > 0.42) { b.alertCooldown = 1.4; continue; }
      b.alert = { x: source.x + this.rng.range(-55, 55), y: source.y + this.rng.range(-55, 55), t: 2.6 + this.rng() * 2.2 };
      b.alertCooldown = 3.2 + this.rng() * 2.2;
      b.investigate = null;
    }
  }

  // =========================================================================
  // Player actions
  // =========================================================================
  startReload() {
    const p = this.player;
    if (!p.alive || p.reloading) return false;
    const active = this.getActiveWeapon();
    if (!active) return false;
    const { inst, stats: st } = active;
    if (inst.mag >= st.magSize) return false;
    if ((p.ammo[st.ammo] || 0) <= 0) {
      if (this.audio) this.audio.play('dry');
      this.emit('notice', { text: 'خشاب یدکی نداری!', tone: 'danger' });
      return false;
    }
    p.reloading = true;
    p.reloadTimer = st.reload;
    p.heal = null;
    this.emit('reloadStart', { duration: st.reload });
    if (this.audio) this.audio.play('reloadStart');
    return true;
  }

  startHeal(kind = 'med') {
    const p = this.player;
    if (!p.alive || p.heal || p.reloading) return false;
    if (kind === 'med') {
      if (p.meds <= 0) { this.emit('notice', { text: 'کیف درمان نداری!', tone: 'danger' }); if (this.audio) this.audio.play('dry'); return false; }
      if (p.hp >= p.maxHp - 0.5) { this.emit('notice', { text: 'سلامتی‌ات کامل است.', tone: 'muted' }); return false; }
      p.heal = { type: 'med', timer: 0, duration: CONSUMABLES.med.duration };
    } else {
      if (p.plates <= 0) { this.emit('notice', { text: 'صفحهٔ زره نداری!', tone: 'danger' }); if (this.audio) this.audio.play('dry'); return false; }
      if (p.armor >= p.maxArmor - 0.5) { this.emit('notice', { text: 'زره‌ات کامل است.', tone: 'muted' }); return false; }
      p.heal = { type: 'plate', timer: 0, duration: CONSUMABLES.plate.duration };
    }
    p.reloading = false;
    p.sprinting = false;
    this.emit('healStart', { kind, duration: p.heal.duration });
    if (this.audio) this.audio.play('healStart');
    return true;
  }

  switchWeapon(index) {
    const p = this.player;
    if (!p.alive) return false;
    let idx = index;
    if (index === 'next') idx = p.active === 0 ? 1 : 0;
    if (idx === p.active || !p.weapons[idx]) return false;
    p.active = idx;
    p.reloading = false;
    p.reloadTimer = 0;
    p.heal = null;
    p.bloom = 0;
    p.switchTimer = 0.24;
    this.emit('switched');
    if (this.audio) this.audio.play('switch');
    return true;
  }

  /** Put a weapon instance into the player's hands (replacing the active slot when full). */
  giveWeapon(p, inst, slotIndex = -1) {
    p.reloading = false;
    p.reloadTimer = 0;
    p.switchTimer = 0.24;
    if (p.weapons[0] == null) {
      p.weapons[0] = inst; p.active = 0; return null;
    }
    if (p.weapons[1] == null) {
      p.weapons[1] = inst; p.active = 1; return null;
    }
    const idx = slotIndex === 0 || slotIndex === 1 ? slotIndex : p.active;
    const dropped = p.weapons[idx];
    p.weapons[idx] = inst;
    p.active = idx;
    return dropped;
  }

  addGroundLoot(item) {
    const full = {
      id: this.nextLootId++, taken: false, phase: this.rng() * TAU, bornAt: this.time, source: 'drop',
      x: clamp(item.x, LAND_MARGIN + 24, WORLD_SIZE - LAND_MARGIN - 24), y: clamp(item.y, LAND_MARGIN + 24, WORLD_SIZE - LAND_MARGIN - 24),
      ...item,
    };
    this.loot.push(full);
    return full;
  }

  nearestLoot(maxDist = 84) {
    const p = this.player;
    let best = null; let bestD = maxDist;
    for (const item of this.loot) {
      if (item.taken) continue;
      const d = dist(p.x, p.y, item.x, item.y);
      if (d < bestD) { bestD = d; best = item; }
    }
    const air = this.airdrop;
    if (air && air.landed && !air.opened) {
      const d = dist(p.x, p.y, air.x, air.y);
      if (d < Math.max(maxDist, 108) && d < bestD + 28) {
        return { kind: 'airdrop', x: air.x, y: air.y, distance: d };
      }
    }
    return best ? { kind: 'loot', item: best, x: best.x, y: best.y, distance: bestD } : null;
  }

  /** UI-facing pickup description. */
  getPickupInfo() {
    const p = this.player;
    if (!p.alive || this.over) return null;
    const near = this.nearestLoot(86);
    if (!near) return null;
    const rar = (tier) => RARITIES[tier] || RARITIES[0];
    if (near.kind === 'airdrop') {
      return {
        kind: 'airdrop', label: 'باز کردن صندوق کمک‌هوایی', sub: 'اسلحهٔ افسانه‌ای + زره + درمان', color: '#ffb52e',
        canPick: true, action: 'باز کردن',
      };
    }
    const item = near.item;
    if (item.type === 'weapon') {
      const w = item.weapon;
      const st = resolveWeapon({ defId: w.defId, tier: w.tier });
      const full = p.weapons[0] && p.weapons[1];
      return {
        kind: 'loot', label: `${st.name} • ${st.rarity.name}`, sub: st.typeLabel, color: st.rarity.color, canPick: true,
        action: full ? 'تعویض' : 'برداشتن', weaponId: st.id, tier: st.tier,
      };
    }
    if (item.type === 'ammo') {
      const am = AMMO_TYPES[item.ammoType];
      const cur = p.ammo[item.ammoType] || 0;
      const full = cur >= am.cap;
      return {
        kind: 'loot', label: `${am.name} ×${faNum(item.amount)}`, sub: full ? 'خشاب تو پر است' : `${faNum(cur)} از ${faNum(am.cap)}`,
        color: am.color, canPick: !full, action: 'برداشتن',
      };
    }
    if (item.type === 'med') {
      const full = p.meds >= CONSUMABLES.med.max;
      return { kind: 'loot', label: CONSUMABLES.med.name, sub: full ? 'ظرفیت پر است' : `سلامتی را ${faNum(CONSUMABLES.med.heal)} واحد پر می‌کند`, color: '#6fe3a1', canPick: !full, action: 'برداشتن' };
    }
    const full = p.plates >= CONSUMABLES.plate.max;
    return { kind: 'loot', label: CONSUMABLES.plate.name, sub: full ? 'ظرفیت پر است' : `زره را ${faNum(CONSUMABLES.plate.armor)} واحد پر می‌کند`, color: '#6cb8ff', canPick: !full, action: 'برداشتن' };
  }

  tryPickup() {
    const p = this.player;
    if (!p.alive || this.over) return false;
    const near = this.nearestLoot(86);
    if (!near) return false;
    if (near.kind === 'airdrop') {
      return this.openAirdrop(p);
    }
    const item = near.item;
    const info = this.getPickupInfo();
    if (!info || !info.canPick) {
      if (this.audio) this.audio.play('dry');
      if (info) this.emit('notice', { text: info.sub, tone: 'muted' });
      return false;
    }
    if (item.type === 'weapon') {
      const w = item.weapon;
      const inst = makeWeaponInstance(w.defId, w.tier, false);
      const st = resolveWeapon(inst);
      inst.mag = w.mag == null ? st.magSize : clamp(w.mag, 0, st.magSize);
      const dropped = this.giveWeapon(p, inst);
      if (dropped) {
        this.addGroundLoot({ x: p.x + this.rng.range(-10, 10), y: p.y + this.rng.range(-10, 10), type: 'weapon', weapon: { defId: dropped.defId, tier: dropped.tier, mag: dropped.mag } });
      }
      item.taken = true;
      p.stats.pickups = (p.stats.pickups || 0) + 1;
      this.emit('pickup', { kind: 'weapon', weaponId: st.id, tier: st.tier, name: st.name, rarity: st.rarity });
      this.spawnPickupBurst(item.x, item.y, st.rarity.color, 9);
      if (this.audio) this.audio.play('pickup');
      return true;
    }
    if (item.type === 'ammo') {
      const am = AMMO_TYPES[item.ammoType];
      const add = Math.min(item.amount, am.cap - (p.ammo[item.ammoType] || 0));
      p.ammo[item.ammoType] = (p.ammo[item.ammoType] || 0) + add;
      item.taken = true;
      p.stats.pickups = (p.stats.pickups || 0) + 1;
      this.emit('pickup', { kind: 'ammo', name: am.name, amount: add, color: am.color });
      this.spawnPickupBurst(item.x, item.y, am.color, 6);
      if (this.audio) this.audio.play('pickupAmmo');
      return true;
    }
    if (item.type === 'med') {
      p.meds = Math.min(CONSUMABLES.med.max, p.meds + 1);
      item.taken = true;
      p.stats.pickups = (p.stats.pickups || 0) + 1;
      this.emit('pickup', { kind: 'med', name: CONSUMABLES.med.name, color: '#6fe3a1' });
      this.spawnPickupBurst(item.x, item.y, '#6fe3a1', 6);
      if (this.audio) this.audio.play('pickup');
      return true;
    }
    p.plates = Math.min(CONSUMABLES.plate.max, p.plates + 1);
    item.taken = true;
    p.stats.pickups = (p.stats.pickups || 0) + 1;
    this.emit('pickup', { kind: 'plate', name: CONSUMABLES.plate.name, color: '#6cb8ff' });
    this.spawnPickupBurst(item.x, item.y, '#6cb8ff', 6);
    if (this.audio) this.audio.play('pickup');
    return true;
  }

  // =========================================================================
  // Bullets and damage
  // =========================================================================
  updateBullets(dt) {
    const world = this.world;
    const colliders = world.colliders;
    let dirty = false;
    for (const b of this.bullets) {
      if (!b.alive) { dirty = true; continue; }
      let remaining = b.speed * dt;
      while (remaining > 0 && b.alive) {
        const step = Math.min(BULLET_STEP, remaining);
        remaining -= step;
        const nx = b.x + b.dx * step;
        const ny = b.y + b.dy * step;
        const segMinX = Math.min(b.x, nx) - 3;
        const segMaxX = Math.max(b.x, nx) + 3;
        const segMinY = Math.min(b.y, ny) - 3;
        const segMaxY = Math.max(b.y, ny) + 3;

        // Nearest blocking collider on this micro-step.
        let wallT = 2;
        let hitCol = null;
        for (const c of colliders) {
          if (c.x > segMaxX || c.x + c.w < segMinX || c.y > segMaxY || c.y + c.h < segMinY) continue;
          const t = segmentAABB(b.x, b.y, nx, ny, c.x - 1.5, c.y - 1.5, c.x + c.w + 1.5, c.y + c.h + 1.5);
          if (t !== null && t < wallT) { wallT = t; hitCol = c; }
        }
        // Nearest entity before that wall hit.
        let entT = wallT;
        let hitEnt = null;
        for (const e of this.entities) {
          if (!e.alive || e === b.owner) continue;
          if (e.x + e.r + 4 < Math.min(b.x, nx) || e.x - e.r - 4 > Math.max(b.x, nx)) continue;
          if (e.y + e.r + 4 < Math.min(b.y, ny) || e.y - e.r - 4 > Math.max(b.y, ny)) continue;
          const t = segmentCircle(b.x, b.y, nx, ny, e.x, e.y, e.r + 3);
          if (t !== null && t < entT) { entT = t; hitEnt = e; }
        }

        if (hitEnt) {
          const hx = b.x + (nx - b.x) * entT;
          const hy = b.y + (ny - b.y) * entT;
          b.x = hx; b.y = hy;
          const traveled = b.dist + step * entT;
          const dmg = damageAtDistance(b.stats, traveled);
          const wasAlive = hitEnt.alive;
          b.alive = false;
          if (b.owner && b.owner.isPlayer && b.owner.alive) {
            b.owner.stats.hits += 1;
            this.emit('hitmarker', { kill: false, targetId: hitEnt.id });
          }
          this.applyDamage(hitEnt, dmg, b.owner, { weaponId: b.weaponId, isZone: false, distance: traveled });
          if (b.owner && b.owner.isPlayer && wasAlive && !hitEnt.alive) {
            this.emit('hitmarker', { kill: true, targetId: hitEnt.id });
          }
          this.spawnImpact(hx, hy, b.isPlayer ? '#ffe6a6' : '#ffb08a', hitEnt.isPlayer ? '#ff6b57' : '#ffb16b');
          if (this.audio && Math.hypot(this.camera.x - hx, this.camera.y - hy) < 800) {
            this.audio.play(hitEnt.isPlayer ? 'hurtImpact' : 'impact', { volume: hitEnt.isPlayer ? 0.45 : 0.22, pan: clamp((hx - this.camera.x) / 600, -1, 1) });
          }
        } else if (hitCol) {
          b.x = b.x + (nx - b.x) * wallT;
          b.y = b.y + (ny - b.y) * wallT;
          b.alive = false;
          this.spawnImpact(b.x, b.y, b.isPlayer ? '#ffe0a0' : '#ff9a70', '#d8d0bd', 4);
          if (this.audio && Math.hypot(this.camera.x - b.x, this.camera.y - b.y) < 650) {
            this.audio.play('wallHit', { volume: 0.14, pan: clamp((b.x - this.camera.x) / 600, -1, 1) });
          }
        } else {
          b.px = b.x; b.py = b.y;
          b.x = nx; b.y = ny;
          b.dist += step;
          if (b.dist >= b.maxDist || b.x < 40 || b.y < 40 || b.x > WORLD_SIZE - 40 || b.y > WORLD_SIZE - 40) b.alive = false;
        }
      }
      if (!b.alive) dirty = true;
      if (this.over) break;
    }
    if (dirty) this.bullets = this.bullets.filter((b) => b.alive);
  }

  applyDamage(target, rawDamage, attacker, opts = {}) {
    if (!target.alive) return 0;
    let dmg = Math.max(0, rawDamage);
    if (dmg <= 0) return 0;
    // Bot-vs-bot damage is reduced so fights last longer and the lobby does not collapse early.
    // In the tiny final circles the gloves come off so the match always resolves.
    if (!opts.isZone && attacker && !attacker.isPlayer) {
      const botScale = this.modeCfg.botVsBotScale ?? 1;
      if (!target.isPlayer) dmg *= (this.zone.radius < 240 ? 0.5 : 0.28) * botScale;
      else dmg *= 0.85 * (this.modeCfg.botDamageToPlayer ?? 1);
    }
    let absorbed = 0;
    let hpDmg = dmg;
    if (!opts.isZone) {
      absorbed = Math.min(target.armor, dmg * 0.55);
      target.armor = Math.max(0, target.armor - absorbed);
      hpDmg = dmg - absorbed;
    }
    const oldHp = target.hp;
    target.hp = Math.max(0, target.hp - hpDmg);
    const dealt = absorbed + (oldHp - target.hp);
    target.hitFlash = 1;
    target.lastHitTime = this.time;

    if (target.isPlayer) {
      target.lastHitAngle = attacker ? Math.atan2(attacker.y - target.y, attacker.x - target.x) : 0;
      target.lastHitBy = attacker || null;
      this.camera.shake = Math.min(1.4, this.camera.shake + 0.22 + Math.min(0.35, dmg / 120));
      this.emit('playerHurt', { damage: dealt, isZone: !!opts.isZone, hp: target.hp, armor: target.armor, from: attacker ? { x: attacker.x, y: attacker.y } : null });
    }

    if (attacker && attacker.isPlayer && attacker.alive && !opts.isZone) {
      attacker.stats.damage += dealt;
      if (!target.isPlayer) {
        // Show the target's health above their head in the 3D view after a hit.
        if (!(target.showHpUntil > this.time)) target.showHpFrom = this.time;
        target.showHpUntil = this.time + 6;
      }
      if (!opts.silentNumber) {
        const color = absorbed > hpDmg ? '#8ddeff' : '#ffe08a';
        this.addDamageText(target.x, target.y - 28, dealt, color, target.id);
      }
    }

    if (!target.isPlayer && target.alive) {
      if (!opts.isZone && attacker) {
        target.lastHitBy = attacker;
        target.alert = { x: attacker.x + this.rng.range(-40, 40), y: attacker.y + this.rng.range(-40, 40), t: 3.8 };
        target.alertCooldown = 1.2;
        // A bot that is shot turns its attention to the shooter.
        if (target.lastAttacker == null || !target.lastAttacker.alive || target.lastAttacker === attacker) {
          target.lastAttacker = attacker;
          if (!target.target && target.calm > 0) target.calm = 0;
        }
        if (target.target !== attacker) {
          // Give bots a chance to notice the shooter even from outside their cone/vision.
          const d = dist(target.x, target.y, attacker.x, attacker.y);
          if (d < target.vision + 320) {
            target.target = attacker;
            target.targetVisible = this.world.lineOfSight(target.x, target.y, attacker.x, attacker.y);
            target.reaction = Math.max(target.reaction, lerp(0.55, 0.28, target.skill));
            if (target.targetVisible) target.targetSeenAt = this.time;
            target.burstPause = 0.1 + this.rng() * 0.2;
            target.burstLeft = 2 + Math.floor(this.rng() * 3);
          }
        }
      }
    }

    if (target.hp <= 0) this.killEntity(target, attacker, opts);
    return dealt;
  }

  killEntity(target, attacker, opts = {}) {
    if (!target.alive) return;
    const aliveBefore = countAlive(this.entities);
    target.alive = false;
    target.hp = 0;
    target.deathTime = this.time;
    this.aliveCount = aliveBefore - 1;
    const weaponId = opts.weaponId || (attacker && !attacker.isPlayer ? attacker.weapon?.defId : null);
    const isZone = !!opts.isZone;
    this.spawnDeathBurst(target.x, target.y, target.isPlayer ? '#d8ff3e' : target.color);

    if (attacker && attacker.alive && !isZone) {
      if (attacker.isPlayer) attacker.stats.kills += 1;
      else attacker.kills = (attacker.kills || 0) + 1;
    }

    if (target.isPlayer) {
      this.emit('kill', {
        killer: isZone || !attacker ? null : attacker, victim: target, weaponId, isZone,
        byPlayer: false, victimIsPlayer: true, placement: aliveBefore,
      });
      this.endMatch('eliminated', aliveBefore, attacker, { isZone });
      return;
    }

    if (!target.isPlayer) {
      this.dropBotLoot(target);
      this.emit('kill', {
        killer: isZone || !attacker ? null : attacker, victim: target, weaponId, isZone,
        byPlayer: !!(attacker && attacker.isPlayer), victimIsPlayer: false,
      });
      if (attacker && attacker.isPlayer && attacker.alive) {
        if (this.audio) this.audio.play('killConfirm', { volume: 0.7 });
      }
    }

    if (this.aliveCount <= 1) {
      const anyBotAlive = this.bots.some((b) => b.alive);
      if (!anyBotAlive && this.player.alive) {
        this.endMatch('win', 1, attacker, { isZone });
      }
    }
  }

  endMatch(result, placement, killer, extra = {}) {
    if (this.over) return;
    this.over = true;
    this.phase = 'over';
    const p = this.player;
    // Round the stats first so the score shown in the UI matches the server-side recomputation.
    const survived = Math.round(Math.max(0, this.time));
    const kills = p.stats.kills;
    const damage = Math.round(p.stats.damage);
    const score = computeScore({ kills, placement, damage, survived });
    const payload = {
      result, placement, totalPlayers: TOTAL_PLAYERS,
      kills, damage, survived,
      shots: p.stats.shots, hits: p.stats.hits,
      accuracy: p.stats.shots > 0 ? p.stats.hits / p.stats.shots : 0,
      score, name: this.playerName,
      matchId: `${Date.now().toString(36)}-${this.seed.toString(36)}-${uid('m')}`,
      killedBy: killer && !killer.isPlayer && !extra.isZone ? killer.name : null,
      killedByZone: !!extra.isZone,
      mode: this.mode, modeName: this.modeCfg.name, modeLatin: this.modeCfg.latin,
      pickups: p.stats.pickups || 0, airdrops: p.stats.airdrops || 0,
      scoreParts: {
        placement: Math.round(1500 / Math.pow(Math.max(1, placement), 0.75)),
        kills: Math.round(kills * 120),
        damage: Math.round(damage * 0.6),
        survival: Math.round(Math.min(survived, 1200) * 1.2),
      },
    };
    this.result = payload;
    this.spawnDeathBurst(p.x, p.y, '#d8ff3e', 20);
    this.emit('matchOver', payload);
  }

  // =========================================================================
  // Bot AI
  // =========================================================================
  updateBot(bot, dt) {
    const rng = this.rng;
    bot.hitFlash = Math.max(0, bot.hitFlash - dt * 4);
    bot.muzzle = Math.max(0, bot.muzzle - dt);
    bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
    bot.alertCooldown = Math.max(0, bot.alertCooldown - dt);
    bot.reaction = Math.max(0, bot.reaction - dt);
    bot.calm = Math.max(0, bot.calm - dt);
    bot.strafeTimer -= dt;
    bot.dodgeTimer -= dt;
    if (bot.alert) { bot.alert.t -= dt; if (bot.alert.t <= 0) bot.alert = null; }
    if (bot.investigate) { bot.investigate.t -= dt; if (bot.investigate.t <= 0) bot.investigate = null; }

    // Per-bot aim jitter: pick a new offset a few times per second.
    bot.aimNoiseTimer -= dt;
    if (bot.aimNoiseTimer <= 0) {
      bot.aimNoiseTimer = 0.22 + rng() * 0.3;
      bot.aimNoise = rng.gauss() * bot.aimSigma;
    }

    if (bot.reloading) {
      bot.reloadTimer -= dt;
      if (bot.reloadTimer <= 0) {
        bot.reloading = false;
        bot.weapon.mag = resolveWeapon(bot.weapon).magSize;
      }
    }

    // Perception on a staggered timer.
    bot.perceiveTimer -= dt;
    if (bot.perceiveTimer <= 0) {
      bot.perceiveTimer = 0.2 + rng() * 0.12;
      this.perceiveBot(bot);
    }

    // Lose a target that we have not seen for a while.
    if (bot.target && (!bot.target.alive || this.time - bot.targetSeenAt > 1.55)) {
      bot.target = null;
      bot.targetVisible = false;
    }
    if (bot.target && bot.target.alive && !bot.targetVisible) {
      // Keep the last known position for a short investigation.
      if (!bot.investigate && this.time - bot.targetSeenAt < 1.2) {
        bot.investigate = { x: bot.lastKnown?.x ?? bot.target.x, y: bot.lastKnown?.y ?? bot.target.y, t: 2.2 };
      }
      if (this.time - bot.targetSeenAt > 0.7) bot.target = null;
    }

    // Zone urgency.
    const z = this.zone;
    const zoneTarget = z.next || z.center;
    const zoneR = z.next ? z.next.radius : z.radius;
    const cfg = this.zonePhases[z.phase];
    const outsideCurrent = dist(bot.x, bot.y, z.center.x, z.center.y) > z.radius - 24;
    const outsideNext = z.next ? dist(bot.x, bot.y, zoneTarget.x, zoneTarget.y) > zoneR - 26 : false;
    const zoneTimePressure = z.state === 'shrinking' || z.state === 'final' || !cfg || z.timer < cfg.wait * 0.52;
    const shouldRotate = outsideCurrent || (outsideNext && zoneTimePressure);

    const startX = bot.x; const startY = bot.y;
    const tgt = bot.target;
    if (tgt && tgt.alive && bot.targetVisible) {
      this.updateBotCombat(bot, tgt, dt, shouldRotate, zoneTarget, zoneR);
    } else {
      this.updateBotRoam(bot, dt, shouldRotate, zoneTarget, zoneR);
    }
    if (dt > 0) {
      bot.vx = lerp(bot.vx, (bot.x - startX) / dt, 0.3);
      bot.vy = lerp(bot.vy, (bot.y - startY) / dt, 0.3);
    }
    bot.speed = dt > 0 ? Math.hypot(bot.x - startX, bot.y - startY) / dt : 0;

    // Occasional dust while running.
    if (bot.moving && bot.speed > 120) {
      bot.footstep -= dt;
      if (bot.footstep <= 0) {
        bot.footstep = 0.2 + rng() * 0.1;
        if (this.inView(bot.x, bot.y, 120)) {
          this.addParticle({
            type: 'dust', layer: 'ground', x: bot.x + rng.range(-4, 4), y: bot.y + 8,
            vx: rng.range(-8, 8), vy: rng.range(-10, 0), life: 0.35, maxLife: 0.35,
            size: rng.range(2.5, 4.5), color: 'rgba(210,195,158,0.25)', drag: 2.5,
          });
        }
      }
    }
  }

  inView(x, y, pad = 100) {
    const cam = this.camera;
    const halfW = (this._viewW || 1440) / (2 * cam.zoom) + pad;
    const halfH = (this._viewH || 900) / (2 * cam.zoom) + pad;
    return Math.abs(x - cam.x) < halfW && Math.abs(y - cam.y) < halfH;
  }

  perceiveBot(bot) {
    const world = this.world;
    let best = null;
    let bestScore = Infinity;
    const current = bot.target && bot.target.alive ? bot.target : null;
    const attackRangeExtra = 300;
    let playerTargeters = 0;
    for (const other of this.bots) {
      if (other !== bot && other.alive && other.target === this.player && other.targetVisible) playerTargeters++;
    }
    for (const e of this.entities) {
      if (e === bot || !e.alive) continue;
      const dx = e.x - bot.x; const dy = e.y - bot.y;
      const d2 = dx * dx + dy * dy;
      const isAttacker = bot.lastAttacker === e || bot.lastHitBy === e;
      const maxR = bot.vision + (isAttacker ? attackRangeExtra : 0) + (bot.alert && !isAttacker ? 80 : 0);
      if (d2 > maxR * maxR) continue;
      if (bot.calm > 0 && !isAttacker && d2 > 85 * 85) continue;
      // Bots are focused on the player and only react to other bots at close range.
      if (!e.isPlayer && !isAttacker && d2 > 300 * 300) continue;
      if (!e.isPlayer && !isAttacker && bot.retreatUntil > this.time) continue;
      // At most two bots focus the player at the same time (unless the player attacked them).
      if (e.isPlayer && !isAttacker && e !== current && playerTargeters >= 2) continue;
      if (world.lineBlocked(bot.x, bot.y, e.x, e.y)) continue;
      let score = d2;
      if (isAttacker) score *= 0.5;
      if (e === current) score *= 0.8;
      if (e === bot.lastHitBy) score *= 0.7;
      // Finishing wounded enemies is attractive.
      if (e.hp + e.armor < 55) score *= 0.9;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best) {
      if (best !== bot.target) {
        bot.target = best;
        bot.reaction = lerp(1.0, 0.5, bot.skill) * (0.8 + this.rng() * 0.5);
        bot.burstPause = 0.05 + this.rng() * 0.2;
        bot.burstLeft = 2 + Math.floor(this.rng() * (2 + bot.skill * 3));
        bot.lastKnown = { x: best.x, y: best.y };
      }
      bot.targetVisible = true;
      bot.targetSeenAt = this.time;
      bot.lastKnown = { x: best.x, y: best.y };
      bot.investigate = null;
      if (bot.lastAttacker === best) bot.lastAttacker = null;
    } else {
      bot.targetVisible = false;
      if (current) bot.lastKnown = { x: current.x, y: current.y };
      if (bot.lastAttacker && !bot.lastAttacker.alive) bot.lastAttacker = null;
    }
  }

  updateBotCombat(bot, enemy, dt, shouldRotate, zoneTarget, zoneR) {
    const rng = this.rng;
    const st = resolveWeapon(bot.weapon);
    // Wounded bots break off fights against other bots and run away (not in the tiny final circles).
    if (!enemy.isPlayer && bot.hp < 42 && this.zone.radius > 200) {
      bot.retreatUntil = this.time + 4 + rng() * 2;
      bot.retreatFrom = { x: enemy.x, y: enemy.y };
      bot.target = null; bot.targetVisible = false; bot.alert = null; bot.investigate = null;
      return;
    }
    const dx = enemy.x - bot.x; const dy = enemy.y - bot.y;
    const d = Math.hypot(dx, dy) || 1;
    const nx = dx / d; const ny = dy / d;

    // Aim at a little lead, plus deliberate imperfection.
    const lead = clamp(d / st.speed, 0, 0.4) * bot.skill * 0.8;
    const aimX = enemy.x + enemy.vx * lead;
    const aimY = enemy.y + enemy.vy * lead;
    const desired = Math.atan2(aimY - bot.y, aimX - bot.x) + bot.aimNoise * (bot.calm > 0 ? 1.5 : 1);
    const diff = angleDelta(bot.angle, desired);
    bot.angle += clamp(diff, -bot.turnRate * dt, bot.turnRate * dt);
    bot.aimAngle = bot.angle;

    // Movement choice.
    if (bot.strafeTimer <= 0) {
      bot.strafeDir = rng.chance(0.5) ? 1 : -1;
      bot.strafeTimer = 0.5 + rng() * 0.9;
    }
    let mx = 0; let my = 0; let mode = 'strafe';
    const ideal = st.ideal;
    if (d > ideal + 85) { mode = 'approach'; mx = nx; my = ny; }
    else if (d < ideal - 95 && ideal > 165) { mode = 'retreat'; mx = -nx; my = -ny; }
    else { mx = -ny * bot.strafeDir; my = nx * bot.strafeDir; }
    if (mode !== 'approach' && d > ideal + 240) { mx = mx * 0.55 + nx * 0.45; my = my * 0.55 + ny * 0.45; }
    // Drift toward safety while fighting near the edge of the zone.
    if (shouldRotate) {
      const zx = zoneTarget.x - bot.x; const zy = zoneTarget.y - bot.y;
      const zl = Math.hypot(zx, zy) || 1;
      const w = dist(bot.x, bot.y, this.zone.center.x, this.zone.center.y) > this.zone.radius - 20 ? 0.95 : 0.55;
      mx = mx * (1 - w) + (zx / zl) * w;
      my = my * (1 - w) + (zy / zl) * w;
    }
    if (bot.dodgeTimer > 0) { mx = Math.cos(bot.dodgeDir); my = Math.sin(bot.dodgeDir); }
    const ml = Math.hypot(mx, my);
    if (ml > 0.01) {
      mx /= ml; my /= ml;
      let speed = mode === 'strafe' ? 148 + bot.skill * 34 : 178 + bot.skill * 30;
      if (bot.reloading) speed *= 0.82;
      if (st.type === 'sniper' && d < 260) speed *= 1.18;
      if (st.type === 'shotgun' && d > 200) speed *= 1.1;
      const res = this.world.moveEntity(bot.x, bot.y, mx * speed * dt, my * speed * dt, bot.r);
      bot.x = res.x; bot.y = res.y;
      bot.moving = true;
      bot.facingMove = Math.atan2(my, mx);
      if (res.blockedX && res.blockedY) {
        bot.dodgeDir = Math.atan2(-ny * bot.strafeDir, nx * bot.strafeDir) + rng.range(-0.5, 0.5);
        bot.dodgeTimer = 0.45 + rng() * 0.35;
        bot.strafeDir *= -1;
      }
    } else {
      bot.moving = false;
    }

    // Reload when dry.
    if (!bot.reloading && bot.weapon.mag <= 0) {
      bot.reloading = true;
      bot.reloadTimer = st.reload * 1.05;
      bot.burstLeft = 0;
      bot.burstPause = 0.15;
      return;
    }
    if (bot.reloading) return;

    // Fire control.
    if (bot.burstPause > 0) {
      bot.burstPause -= dt;
      return;
    }
    if (bot.burstLeft <= 0) {
      bot.burstLeft = 2 + Math.floor(rng() * (2 + bot.skill * 3));
      bot.burstPause = 0.22 + rng() * 0.45 + (d > 520 ? 0.25 : 0);
      return;
    }
    if (bot.reaction > 0 || bot.fireCooldown > 0) return;
    if (Math.abs(angleDelta(bot.angle, desired)) > 0.2) return;
    if (d > st.range * 0.97) return;
    if (this.world.lineBlocked(bot.x, bot.y, enemy.x, enemy.y)) {
      bot.targetVisible = false;
      return;
    }
    this.botShoot(bot, st, d, mode, enemy);
    bot.weapon.mag -= 1;
    bot.fireCooldown = (60 / st.rpm) * (1.5 - bot.skill * 0.3);
    if (!st.auto) bot.fireCooldown = Math.max(bot.fireCooldown, 0.2 + rng() * 0.18);
    bot.burstLeft -= 1;
    if (bot.burstLeft <= 0) {
      bot.burstPause = st.auto
        ? 0.45 + rng() * 0.7 + (d > 500 ? 0.3 : 0)
        : 0.2 + rng() * 0.4 + (st.type === 'sniper' ? 0.4 : 0.1);
      bot.burstLeft = 2 + Math.floor(rng() * (2 + bot.skill * 3));
    }
  }

  botShoot(bot, st, d, mode, enemy = null) {
    const rng = this.rng;
    // Perceived difficulty: moving/hip fire is less accurate; closer targets are easier.
    // Bot-vs-bot fights are deliberately less accurate and slower so the lobby lasts.
    const vsBot = !!(enemy && !enemy.isPlayer);
    const vsBotCone = this.zone.radius < 240 ? 1.25 : 2.0;
    const cone = (0.055 + bot.aimSigma * (0.72 + (mode === 'strafe' ? 0.28 : 0)) * (0.9 + rng() * 0.4)) * (vsBot ? vsBotCone : 1.55);
    bot.angle += bot.aimNoise * 0.3;
    this.fireVolley(bot, st, bot.angle, cone);
    bot.muzzle = 0.07;
    bot.muzzleAngle = bot.angle;
    // Shell casing for nearby bots only (visual budget).
    if (this.inView(bot.x, bot.y, 80)) {
      this.addParticle({
        type: 'shell', layer: 'ground', x: bot.x + Math.cos(bot.angle) * 18, y: bot.y + Math.sin(bot.angle) * 18 + 4,
        vx: Math.cos(bot.angle + Math.PI / 2) * rng.range(35, 70), vy: Math.sin(bot.angle + Math.PI / 2) * rng.range(35, 70) - 18,
        life: 0.45, maxLife: 0.45, size: 2.6, color: '#d2ae61', rot: rng() * TAU, vr: rng.range(-10, 10), drag: 3.2,
      });
    }
    // Sound to the player.
    const pd = dist(bot.x, bot.y, this.player.x, this.player.y);
    if (pd < 680 && this.audio) {
      const vol = clamp(1 - pd / 700, 0, 1) * 0.42;
      if (vol > 0.025) this.audio.play(st.sound, { volume: vol, pan: clamp((bot.x - this.player.x) / 560, -1, 1) });
    }
    // Minimap sound pings for nearby gunfire.
    if (this.player.alive && pd < 760 && this.time - bot.lastPingTime > 0.45) {
      bot.lastPingTime = this.time;
      this.pings.push({ x: bot.x, y: bot.y, t: 1.5, max: 1.5, kind: 'shot' });
      if (this.pings.length > 18) this.pings.shift();
    }
  }

  updateBotRoam(bot, dt, shouldRotate, zoneTarget, zoneR) {
    const rng = this.rng;
    const world = this.world;

    // Priority 1: get inside the next safe zone.
    if (shouldRotate) {
      bot.goalRefresh -= dt;
      if (bot.goalType !== 'zone' || !bot.goal || bot.goalRefresh <= 0) {
        const spot = world.randomFreeSpotInCircle(zoneTarget.x, zoneTarget.y, Math.max(24, zoneR * 0.5), rng, bot.r + 2)
          || { x: zoneTarget.x, y: zoneTarget.y };
        this.setBotGoal(bot, spot.x, spot.y, 'zone');
        bot.goalRefresh = 2.8 + rng() * 2.2;
        bot.lootGoal = null;
        bot.investigate = null;
      }
    } else if (bot.goalType === 'zone' && bot.goal && dist(bot.x, bot.y, zoneTarget.x, zoneTarget.y) < zoneR * 0.72) {
      // Arrived inside the next zone: free to do something else.
      bot.goal = null; bot.goalType = 'idle'; bot.path = null; bot.pathIndex = 0;
    }

    // Retreating from a lost bot fight: run away for a few seconds.
    if (bot.retreatUntil > this.time && bot.retreatFrom && !shouldRotate) {
      if (bot.goalType !== 'retreat' || !bot.goal) {
        const ax = bot.x - bot.retreatFrom.x; const ay = bot.y - bot.retreatFrom.y;
        const al = Math.hypot(ax, ay) || 1;
        const spot = world.randomFreeSpotInCircle(bot.x + (ax / al) * 280, bot.y + (ay / al) * 280, 130, rng, bot.r + 2, 70)
          || { x: clamp(bot.x + (ax / al) * 220, LAND_MARGIN + 50, WORLD_SIZE - LAND_MARGIN - 50), y: clamp(bot.y + (ay / al) * 220, LAND_MARGIN + 50, WORLD_SIZE - LAND_MARGIN - 50) };
        this.setBotGoal(bot, spot.x, spot.y, 'retreat');
        bot.lootGoal = null;
      }
    } else if (bot.goalType === 'retreat' && bot.retreatUntil <= this.time) {
      bot.goal = null; bot.goalType = 'idle'; bot.path = null; bot.retreatFrom = null;
    }

    // Priority 2: investigate a point (recent attacker / gunfire / lost target).
    if (!shouldRotate && bot.goalType !== 'investigate' && (bot.alert || bot.investigate)) {
      const inv = bot.alert || bot.investigate;
      const d = dist(bot.x, bot.y, inv.x, inv.y);
      if (d > 70) {
        const spot = world.findFreeSpot(inv.x, inv.y, 10, 55, rng, bot.r + 2, 8) || { x: inv.x, y: inv.y };
        this.setBotGoal(bot, spot.x, spot.y, 'investigate');
        bot.investigateGoalPoint = { x: inv.x, y: inv.y };
        bot.lootGoal = null;
      } else if (bot.alert) {
        bot.alert = null;
      } else {
        bot.investigate = null;
      }
    }

    // Priority 3: keep following a loot goal, or pick a new goal.
    if (!shouldRotate && bot.goalType !== 'investigate') {
      if (bot.lootGoal && (bot.lootGoal.taken || (bot.ignoreLoot && bot.ignoreLoot.has(bot.lootGoal.id)))) {
        bot.lootGoal = null;
        if (bot.goalType === 'loot') { bot.goal = null; bot.goalType = 'idle'; bot.path = null; }
      }
      if (bot.lootGoal) {
        if (bot.goalType !== 'loot' || !bot.goal || dist(bot.goal.x, bot.lootGoal.x, bot.goal.y, bot.lootGoal.y) > 8) {
          this.setBotGoal(bot, bot.lootGoal.x, bot.lootGoal.y, 'loot');
        }
      }
      if (!bot.goal || bot.goalType === 'idle') {
        this.chooseBotGoal(bot, zoneTarget, zoneR);
      }
    }

    // If we're investigating and arrive close, clear the goal.
    if (bot.goalType === 'investigate' && bot.goal) {
      const dz = bot.alert || bot.investigate;
      if (!dz) { bot.goal = null; bot.goalType = 'idle'; bot.path = null; }
    }

    if (!bot.goal) { bot.moving = false; return; }

    // Repath when needed.
    bot.repathTimer -= dt;
    const gd = dist(bot.x, bot.y, bot.goal.x, bot.goal.y);
    if (bot.goalType === 'loot' && bot.lootGoal) {
      bot.goal.x = bot.lootGoal.x; bot.goal.y = bot.lootGoal.y;
    }
    if (gd < 46 && bot.goalType !== 'loot' && bot.goalType !== 'airdrop') {
      bot.goal = null; bot.goalType = 'idle'; bot.path = null; bot.pathIndex = 0; bot.moving = false;
      return;
    }
    if (bot.repathTimer <= 0 || !bot.path) {
      bot.repathTimer = 2.2 + rng() * 1.6;
      bot.path = world.findPath(bot.x, bot.y, bot.goal.x, bot.goal.y);
      bot.pathIndex = 0;
      if (!bot.path) {
        if (bot.goalType === 'loot') { bot.lootGoal = null; }
        bot.goal = null; bot.goalType = 'idle'; bot.moving = false;
        bot.repathTimer = 0.25 + rng() * 0.3;
        return;
      }
      // Skip waypoints that are already behind us or trivially close.
      while (bot.pathIndex < bot.path.length - 1 && dist(bot.x, bot.y, bot.path[bot.pathIndex].x, bot.path[bot.pathIndex].y) < 34) {
        bot.pathIndex++;
      }
    }
    // Advance along the path.
    let wp = bot.path[bot.pathIndex];
    while (wp && bot.pathIndex < bot.path.length - 1 && dist(bot.x, bot.y, wp.x, wp.y) < 32) {
      bot.pathIndex++;
      wp = bot.path[bot.pathIndex];
    }
    if (!wp) {
      bot.goal = null; bot.goalType = 'idle'; bot.path = null; bot.moving = false;
      return;
    }
    const dx = wp.x - bot.x; const dy = wp.y - bot.y;
    const dl = Math.hypot(dx, dy) || 1;
    let speed = 165 + bot.skill * 28;
    if (bot.goalType === 'zone' || bot.goalType === 'investigate') speed = 178 + bot.skill * 30;
    else if (bot.goalType === 'loot') speed = 160 + bot.skill * 20;
    else if (bot.goalType === 'airdrop') speed = 190 + bot.skill * 25;
    else if (bot.goalType === 'retreat') speed = 200 + bot.skill * 25;
    else if (bot.goalType === 'poi') speed = 140 + bot.skill * 22;
    else speed = 105;
    if (bot.reloading) speed *= 0.86;
    if (bot.dodgeTimer > 0) {
      // Sidestep while keeping the same overall heading.
      const side = bot.dodgeDir || (bot.strafeDir > 0 ? 1 : -1) * Math.PI / 2;
      const sx = Math.cos(Math.atan2(dy, dx) + (side > 0 ? 0.9 : -0.9));
      const sy = Math.sin(Math.atan2(dy, dx) + (side > 0 ? 0.9 : -0.9));
      const res = world.moveEntity(bot.x, bot.y, sx * speed * 0.85 * dt, sy * speed * 0.85 * dt, bot.r);
      bot.x = res.x; bot.y = res.y;
      bot.moving = true;
    } else {
      const res = world.moveEntity(bot.x, bot.y, (dx / dl) * speed * dt, (dy / dl) * speed * dt, bot.r);
      bot.x = res.x; bot.y = res.y;
      bot.moving = true;
      if (res.blockedX && res.blockedY) {
        bot.repathTimer = 0;
        bot.dodgeTimer = 0.35 + rng() * 0.2;
        bot.dodgeDir = rng.chance(0.5) ? 1 : -1;
      }
    }
    // Face travel direction while roaming.
    const face = Math.atan2(dy, dx);
    bot.angle += clamp(angleDelta(bot.angle, face), -5.5 * dt, 5.5 * dt);
    bot.aimAngle = bot.angle;

    // Progress watchdog: if we've been pushing against something for a while, repath.
    bot.stuckTimer += dt;
    if (bot.stuckTimer > 0.65) {
      const moved = Math.hypot(bot.x - bot.progressX, bot.y - bot.progressY);
      if (moved < 12) {
        bot.repathTimer = 0;
        bot.dodgeDir = (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2);
        bot.dodgeTimer = 0.4;
        if (bot.goalType === 'loot' && moved < 3) {
          // The loot is unreachable from here — forget it for this life.
          if (bot.lootGoal) {
            if (!bot.ignoreLoot) bot.ignoreLoot = new Set();
            bot.ignoreLoot.add(bot.lootGoal.id);
          }
          bot.lootGoal = null; bot.goal = null; bot.goalType = 'idle'; bot.path = null;
        }
      }
      bot.stuckTimer = 0;
      bot.progressX = bot.x; bot.progressY = bot.y;
    }

    // Arrival checks.
    if (bot.lootGoal && dist(bot.x, bot.y, bot.lootGoal.x, bot.lootGoal.y) < 46) {
      this.tryBotLoot(bot, bot.lootGoal);
    }
    if (bot.goalType === 'airdrop' && this.airdrop && this.airdrop.landed && !this.airdrop.opened
      && dist(bot.x, bot.y, this.airdrop.x, this.airdrop.y) < 58) {
      this.openAirdrop(bot);
      bot.goal = null; bot.goalType = 'idle'; bot.path = null;
    }
    if (bot.goalType === 'investigate' && bot.goal && dist(bot.x, bot.y, bot.goal.x, bot.goal.y) < 55) {
      if (bot.alert) bot.alert.t = Math.min(bot.alert.t, 0.8);
      if (bot.investigate) bot.investigate.t = Math.min(bot.investigate.t, 0.5);
    }
  }

  setBotGoal(bot, x, y, type) {
    bot.goal = { x, y, type };
    bot.goalType = type;
    bot.path = null;
    bot.pathIndex = 0;
    bot.repathTimer = 0;
  }

  chooseBotGoal(bot, zoneTarget, zoneR) {
    const rng = this.rng;
    const world = this.world;

    // Sometimes contest the airdrop.
    const air = this.airdrop;
    if (air && air.landed && !air.opened && bot.alertCooldown <= 0) {
      const d = dist(bot.x, bot.y, air.x, air.y);
      if (d < 1500 && rng() < 0.32) {
        this.setBotGoal(bot, air.x + rng.range(-30, 30), air.y + rng.range(-30, 30), 'airdrop');
        bot.lootGoal = null;
        return;
      }
    }

    const roll = rng();
    // Weapon loot is the most "attractive" thing on the map for a bot.
    if (roll < 0.36) {
      const item = this.findLootForBot(bot, 620);
      if (item) {
        bot.lootGoal = item;
        this.setBotGoal(bot, item.x, item.y, 'loot');
        return;
      }
    }
    // Head to a random point inside the next safe zone.
    if (roll < 0.7) {
      const spot = world.randomFreeSpotInCircle(zoneTarget.x, zoneTarget.y, Math.max(50, zoneR * 0.66), rng, bot.r + 2);
      if (spot) {
        bot.lootGoal = null;
        this.setBotGoal(bot, spot.x, spot.y, 'zone');
        bot.goalRefresh = 3 + rng() * 2;
        // A 'zone' wander goal is not forced rotation; mark it as a POI-like goal.
        bot.goalType = 'poi';
        bot.path = null;
        return;
      }
    }
    // Visit a POI near the safe zone.
    if (roll < 0.93) {
      const poi = this.pickBotPoi(bot, zoneTarget, zoneR);
      const spot = world.findFreeSpot(poi.x, poi.y, 90, poi.radius * 0.78, rng, bot.r + 3, 26);
      if (spot) {
        bot.lootGoal = null;
        this.setBotGoal(bot, spot.x, spot.y, 'poi');
        return;
      }
    }
    // Short random walk.
    const spot = world.randomFreeSpotInCircle(bot.x, bot.y, 420, rng, bot.r + 2, 100) || { x: zoneTarget.x, y: zoneTarget.y };
    bot.lootGoal = null;
    this.setBotGoal(bot, spot.x, spot.y, 'wander');
  }

  pickBotPoi(bot, zoneTarget, zoneR) {
    // Prefer POIs whose centres are inside (or near) the next safe circle.
    const candidates = [];
    for (const poi of POIS) {
      const d = dist(poi.x, poi.y, zoneTarget.x, zoneTarget.y);
      if (d < zoneR * 0.95) candidates.push(poi);
    }
    if (candidates.length) {
      // Weight toward closer POIs but keep variety.
      return this.rng.pick(candidates);
    }
    let best = POIS[0]; let bestD = Infinity;
    for (const poi of POIS) {
      const d = dist(poi.x, poi.y, zoneTarget.x, zoneTarget.y);
      if (d < bestD) { bestD = d; best = poi; }
    }
    return best;
  }

  findLootForBot(bot, maxDist) {
    const cur = resolveWeapon(bot.weapon).power;
    const z = this.zone;
    let best = null; let bestScore = Infinity;
    for (const item of this.loot) {
      if (item.taken || item.type !== 'weapon' || !item.weapon) continue;
      if (bot.ignoreLoot && bot.ignoreLoot.has(item.id)) continue;
      const d = dist(bot.x, bot.y, item.x, item.y);
      if (d > maxDist || d < 25) continue;
      // Don't chase loot far outside the next zone.
      if (z.next && dist(item.x, item.y, z.next.x, z.next.y) > z.next.radius + 40) continue;
      const st = resolveWeapon({ defId: item.weapon.defId, tier: item.weapon.tier });
      if (st.power < cur + 0.35) continue;
      const score = d - st.power * 45;
      if (score < bestScore) { bestScore = score; best = item; }
    }
    return best;
  }

  tryBotLoot(bot, item) {
    if (!item || item.taken) { bot.lootGoal = null; return; }
    if (item.type !== 'weapon' || !item.weapon) {
      item.taken = true; bot.lootGoal = null; this.spawnPickupBurst(item.x, item.y, '#ffb52e', 5);
      return;
    }
    const cur = resolveWeapon(bot.weapon).power;
    const st = resolveWeapon({ defId: item.weapon.defId, tier: item.weapon.tier });
    if (st.power > cur + 0.25) {
      bot.weapon = makeWeaponInstance(item.weapon.defId, item.weapon.tier, true);
      bot.reloading = false; bot.reloadTimer = 0; bot.burstLeft = 2 + Math.floor(this.rng() * 2); bot.burstPause = 0.1;
      item.taken = true;
      this.spawnPickupBurst(item.x, item.y, st.rarity.color, 7);
      if (this.inView(item.x, item.y, 0)) {
        this.addText(item.x, item.y - 20, st.name, st.rarity.color, 16, 0.9);
      }
    } else {
      if (!bot.ignoreLoot) bot.ignoreLoot = new Set();
      bot.ignoreLoot.add(item.id);
    }
    bot.lootGoal = null;
    if (bot.goalType === 'loot') { bot.goal = null; bot.goalType = 'idle'; bot.path = null; }
  }

  dropBotLoot(bot) {
    const rng = this.rng;
    const st = resolveWeapon(bot.weapon);
    const ox = () => bot.x + rng.range(-13, 13);
    const oy = () => bot.y + rng.range(-13, 13);
    const ammoType = st.ammo;
    this.addGroundLoot({ x: ox(), y: oy(), type: 'ammo', ammoType, amount: AMMO_TYPES[ammoType].pickup + rng.int(0, 6) });
    if (rng.chance(0.52)) this.addGroundLoot({ x: ox(), y: oy(), type: 'med', amount: 1 });
    if (rng.chance(0.27)) this.addGroundLoot({ x: ox(), y: oy(), type: 'plate', amount: 1 });
    if (rng.chance(0.42)) {
      this.addGroundLoot({
        x: ox(), y: oy(), type: 'weapon',
        weapon: { defId: bot.weapon.defId, tier: bot.weapon.tier, mag: Math.max(1, bot.weapon.mag) },
      });
    }
  }

  // =========================================================================
  // Airdrop + particles + floating text
  // =========================================================================
  updateAirdrop(dt) {
    const air = this.airdrop;
    if (!air) return;
    if (!air.landed) {
      air.drop -= dt;
      if (air.drop <= 0) {
        air.landed = true;
        air.drop = 0;
        this.spawnImpact(air.x, air.y, '#ffcf7a', '#d8d0bd', 12);
        this.camera.shake = Math.min(1.0, this.camera.shake + 0.12);
        this.emit('airdropLanded', { x: air.x, y: air.y, count: air.count });
        if (this.audio) this.audio.play('thud', { volume: 0.35 });
      }
      return;
    }
    if (!air.opened) {
      air.smokeTimer -= dt;
      if (air.smokeTimer <= 0) {
        air.smokeTimer = 0.07;
        for (let k = 0; k < 2; k++) {
          this.addParticle({
            type: 'smoke', layer: 'air', x: air.x + this.rng.range(-10, 10), y: air.y - 11 + this.rng.range(-5, 5),
            vx: this.rng.range(-20, 30) + 10, vy: this.rng.range(-48, -24), life: 2.2, maxLife: 2.2,
            size: this.rng.range(9, 17), grow: 15, color: k === 0 ? '#ff5a3c' : '#ffb154', drag: 0.7,
            alpha: 0.5,
          });
        }
      }
    } else if (air.openedBy !== 'none') {
      // A couple of fading smoke puffs after opening.
      air.smokeTimer -= dt;
      if (air.smokeTimer <= 0 && (air.fadeSmoke ?? 0) < 12) {
        air.fadeSmoke = (air.fadeSmoke ?? 0) + 1;
        air.smokeTimer = 0.16;
        this.addParticle({
          type: 'smoke', layer: 'air', x: air.x + this.rng.range(-8, 8), y: air.y - 8,
          vx: this.rng.range(-15, 20), vy: this.rng.range(-40, -22), life: 1.8, maxLife: 1.8,
          size: this.rng.range(8, 14), grow: 12, color: '#ff9d5a', drag: 0.7, alpha: 0.35,
        });
      }
    }
  }

  addParticle(p) {
    const life = p.life ?? 0.5;
    this.particles.push({ vx: 0, vy: 0, size: 3, color: '#fff', type: 'dust', layer: 'air', drag: 1, gravity: 0, rot: 0, vr: 0, grow: 0, alpha: 1, ...p, life, maxLife: p.maxLife ?? life });
    if (this.particles.length > 700) this.particles.splice(0, this.particles.length - 700);
  }

  updateParticles(dt) {
    if (this.particles.length) {
      for (const p of this.particles) {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const dragK = Math.exp(-(p.drag || 0) * dt);
        p.vx *= dragK; p.vy *= dragK;
        p.vy += (p.gravity || 0) * dt;
        p.rot += (p.vr || 0) * dt;
        if (p.grow) p.size += p.grow * dt;
      }
      if (this.particles.length > 500 || this.particles.some((p) => p.life <= 0)) {
        this.particles = this.particles.filter((p) => p.life > 0);
      }
    }
    if (this.texts.length) {
      for (const t of this.texts) {
        t.age += dt;
        t.y += t.vy * dt;
        t.vy *= Math.exp(-2.2 * dt);
      }
      this.texts = this.texts.filter((t) => t.age < t.life);
    }
    if (this.pings.length) {
      for (const p of this.pings) p.t -= dt;
      this.pings = this.pings.filter((p) => p.t > 0);
    }
  }

  addText(x, y, text, color = '#fff', size = 18, life = 0.85, opts = {}) {
    this.texts.push({ x, y, text, color, size, life, maxLife: life, age: 0, vy: -38, key: opts.key ?? null, weight: opts.weight || 800 });
    if (this.texts.length > 60) this.texts.shift();
  }

  addDamageText(x, y, amount, color, targetId) {
    const n = Math.max(1, Math.round(amount));
    if (this.texts.length) {
      for (let i = this.texts.length - 1; i >= 0; i--) {
        const t = this.texts[i];
        if (t.key === `dmg_${targetId}` && t.age < 0.1) {
          t.amount = (t.amount || 0) + n;
          t.text = faNum(t.amount);
          t.age = Math.min(t.age, 0.03);
          t.y = Math.min(t.y, y);
          t.color = color;
          return;
        }
      }
    }
    const t = { x: x + this.rng.range(-8, 8), y: y + this.rng.range(-5, 5), text: faNum(n), amount: n, color, size: 20, life: 0.8, maxLife: 0.8, age: 0, vy: -54, key: `dmg_${targetId}`, weight: 800 };
    this.texts.push(t);
    if (this.texts.length > 60) this.texts.shift();
  }

  spawnImpact(x, y, color, wallColor = '#d8d0bd', n = 6) {
    const rng = this.rng;
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU;
      const sp = rng.range(40, 170);
      this.addParticle({
        type: 'spark', layer: 'air', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rng.range(0.14, 0.3), size: rng.range(1.2, 2.4), color: i % 3 === 0 ? wallColor : color, drag: 3.5,
      });
    }
    this.addParticle({ type: 'ring', layer: 'air', x, y, life: 0.22, size: 5, grow: 46, color, alpha: 0.5 });
  }

  spawnPickupBurst(x, y, color, n = 8) {
    const rng = this.rng;
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU;
      const sp = rng.range(30, 110);
      this.addParticle({
        type: 'pickup', layer: 'air', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30,
        life: rng.range(0.35, 0.65), size: rng.range(2, 4), color, drag: 2.4,
      });
    }
    this.addParticle({ type: 'ring', layer: 'air', x, y, life: 0.38, size: 8, grow: 78, color, alpha: 0.65 });
  }

  spawnDeathBurst(x, y, color, n = 14) {
    const rng = this.rng;
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU;
      const sp = rng.range(60, 260);
      this.addParticle({
        type: 'spark', layer: 'air', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rng.range(0.3, 0.6), size: rng.range(1.6, 3.4), color: i % 3 === 0 ? '#f4eee0' : color, drag: 2.6,
      });
    }
    this.addParticle({ type: 'ring', layer: 'air', x, y, life: 0.5, size: 12, grow: 150, color, alpha: 0.8 });
    this.addParticle({ type: 'smoke', layer: 'air', x, y, vx: 0, vy: -12, life: 1.1, size: 20, grow: 26, color: 'rgba(225,205,170,0.35)', alpha: 0.4, drag: 1.2 });
  }

  /** Review helper used by the renderer/debug overlay: snapshot of current objective info. */
  getObjective() {
    const z = this.zone;
    const p = this.player;
    const d = dist(p.x, p.y, z.next ? z.next.x : z.center.x, z.next ? z.next.y : z.center.y);
    const currentR = z.next ? z.next.radius : z.radius;
    return { distanceToNext: Math.max(0, Math.round(d - currentR)), outside: dist(p.x, p.y, z.center.x, z.center.y) > z.radius };
  }
}
