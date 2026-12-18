// ---------------------------------------------------------------------------
// ZONE//99 — canvas renderer (game world, HUD canvases, menu backdrop)
// ---------------------------------------------------------------------------
import {
  WORLD_SIZE, POIS, WEAPONS, RARITIES, AMMO_TYPES, ZONE_PHASES, PLAYER_RADIUS,
} from './config.js';
import {
  TAU, clamp, lerp, faNum, roundRect, hexToRgba, angleDelta,
} from './utils.js';
import { weaponIconPath, drawGunTop, gunLength } from './art.js';

const TREE_TONES = [
  ['#193126', '#294a34', '#3f6444'],
  ['#203a2a', '#34543a', '#4b6f49'],
  ['#183028', '#28483b', '#3a604b'],
  ['#243c26', '#395632', '#537242'],
];

function smooth01(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

function setupCanvas(canvas, w, h, dpr) {
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw; canvas.height = ph;
  }
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
}

// Pre-baked glow sprites: drawing a cached image is far cheaper than creating
// a radial gradient for every loot item, muzzle flash and airdrop on each frame.
const _glowCache = new Map();
function glowSprite(color) {
  let c = _glowCache.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
    grad.addColorStop(0, hexToRgba(color, 0.9));
    grad.addColorStop(0.45, hexToRgba(color, 0.38));
    grad.addColorStop(1, hexToRgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    _glowCache.set(color, c);
  }
  return c;
}

// Tree canopies are baked once per tone; sway only moves the sprite.
const _canopyCache = new Map();
const CANOPY_R = 100;
function canopySprite(tone) {
  const key = ((tone % TREE_TONES.length) + TREE_TONES.length) % TREE_TONES.length;
  let c = _canopyCache.get(key);
  if (c) return c;
  const palette = TREE_TONES[key];
  const r = CANOPY_R;
  const seed = 0.4 + key * 0.9;
  c = document.createElement('canvas');
  c.width = 300; c.height = 300;
  const g = c.getContext('2d');
  const cx = 150; const cy = 150;
  // Deep shadow lobes first.
  g.fillStyle = 'rgba(5, 14, 9, 0.35)';
  g.beginPath(); g.ellipse(cx + 12, cy + 15, r * 0.92, r * 0.76, 0, 0, TAU); g.fill();
  g.fillStyle = palette[0];
  for (let k = 0; k < 5; k++) {
    const a = seed + k * 1.256; const d = r * 0.46;
    g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r * 0.68, 0, TAU); g.fill();
  }
  g.fillStyle = palette[1];
  for (let k = 0; k < 4; k++) {
    const a = seed + 0.5 + k * 1.57;
    g.beginPath(); g.arc(cx + Math.cos(a) * r * 0.3 - r * 0.08, cy + Math.sin(a) * r * 0.3 - r * 0.12, r * 0.5, 0, TAU); g.fill();
  }
  g.fillStyle = palette[2];
  g.globalAlpha = 0.75;
  for (let k = 0; k < 3; k++) {
    const a = seed + 1.1 + k * 2.1;
    g.beginPath(); g.arc(cx + Math.cos(a) * r * 0.35 - r * 0.14, cy + Math.sin(a) * r * 0.35 - r * 0.16, r * 0.3, 0, TAU); g.fill();
  }
  g.globalAlpha = 0.5;
  g.fillStyle = 'rgba(214, 235, 160, 0.42)';
  g.beginPath(); g.ellipse(cx - r * 0.34, cy - r * 0.38, r * 0.22, r * 0.13, -0.55, 0, TAU); g.fill();
  _canopyCache.set(key, c);
  return c;
}

export function makeMiniBase(terrainCanvas, size = 480) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.drawImage(terrainCanvas, 0, 0, size, size);
  // Slightly deeper contrast so the minimap reads at small sizes.
  const g = ctx.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, 'rgba(6, 14, 14, 0.08)');
  g.addColorStop(1, 'rgba(6, 14, 14, 0.26)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

// ===========================================================================
// Game renderer
// ===========================================================================
export class GameRenderer {
  constructor(canvas, terrain, miniBase) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.terrain = terrain;
    this.miniBase = miniBase;
    this.w = 0; this.h = 0; this.dpr = 1;
    this.dprCap = 2; this.dprScale = 1; this.quality = 'high';
    this._visibleBots = [];
  }

  resize(w, h) {
    this.w = w; this.h = h;
    const base = Math.min(this.dprCap, window.devicePixelRatio || 1);
    this.dpr = Math.max(0.5, base * this.dprScale);
    setupCanvas(this.canvas, w, h, this.dpr);
  }

  render(game, time) {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const w = this.w; const h = this.h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#06151b';
    ctx.fillRect(0, 0, w, h);
    if (!game) return;

    const cam = game.camera;
    const zoom = cam.zoom || 1;
    const shake = cam.shake || 0;
    const shX = shake > 0.01 ? (Math.random() - 0.5) * shake * 24 : 0;
    const shY = shake > 0.01 ? (Math.random() - 0.5) * shake * 24 : 0;
    const camSX = (cam.x * zoom - w / 2 + shX) * dpr;
    const camSY = (cam.y * zoom - h / 2 + shY) * dpr;

    // ---- world pass ----------------------------------------------------------
    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, -camSX, -camSY);
    const camX = cam.x + shX / zoom;
    const camY = cam.y + shY / zoom;
    const padW = w / (2 * zoom) + 110;
    const padH = h / (2 * zoom) + 110;
    const view = { l: camX - padW, r: camX + padW, t: camY - padH, b: camY + padH };
    const inView = (x, y, pad = 0) => x > view.l - pad && x < view.r + pad && y > view.t - pad && y < view.b + pad;

    // Terrain (static baked map). Only the visible sub-rectangle is sampled.
    const tScale = this.terrain.width / WORLD_SIZE;
    const tx0 = clamp(view.l, 0, WORLD_SIZE); const ty0 = clamp(view.t, 0, WORLD_SIZE);
    const tx1 = clamp(view.r, 0, WORLD_SIZE); const ty1 = clamp(view.b, 0, WORLD_SIZE);
    if (tx1 > tx0 && ty1 > ty0) {
      ctx.drawImage(this.terrain, tx0 * tScale, ty0 * tScale, (tx1 - tx0) * tScale, (ty1 - ty0) * tScale, tx0, ty0, tx1 - tx0, ty1 - ty0);
    }
    const low = this.quality === 'low';

    // Next safe zone ring on the ground.
    const z = game.zone;
    if (z.next) {
      ctx.save();
      ctx.lineWidth = 2.2 / zoom + 0.8;
      ctx.setLineDash([10 / zoom + 4, 10 / zoom + 4]);
      ctx.strokeStyle = 'rgba(240, 245, 232, 0.68)';
      ctx.beginPath();
      ctx.arc(z.next.x, z.next.y, z.next.radius, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    const player = game.player;
    const dropMode = game.phase === 'drop';
    const dropT = game._dropT || 0;
    const dropAlt = dropMode ? Math.pow(1 - dropT, 2) : 0;

    // Airdrop target halo.
    const air = game.airdrop;
    if (air) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
      ctx.save();
      if (!air.landed) {
        // Landing zone marker: pulsing amber reticle.
        ctx.strokeStyle = `rgba(255, 181, 46, ${0.5 + pulse * 0.35})`;
        ctx.lineWidth = 3;
        ctx.setLineDash([10, 9]);
        ctx.beginPath();
        ctx.arc(air.x, air.y, 54 + pulse * 5, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255, 181, 46, 0.16)';
        ctx.beginPath(); ctx.arc(air.x, air.y, 44, 0, TAU); ctx.fill();
      } else if (!air.opened) {
        ctx.globalAlpha = 0.55 + pulse * 0.2;
        ctx.drawImage(glowSprite('#ff7832'), air.x - 130, air.y - 130, 260, 260);
      }
      ctx.restore();
    }

    // Ground loot.
    for (const item of game.loot) {
      if (item.taken || !inView(item.x, item.y, 70)) continue;
      this.drawLoot(ctx, item, time, game);
    }
    // Airdrop crate.
    if (air && inView(air.x, air.y, 200)) this.drawAirdrop(ctx, air, time, game);

    // Ground particles (dust, shells, ground glows).
    this.drawParticles(ctx, game, 'ground', time, view);

    // Entity shadows.
    for (const e of game.entities) {
      if (!e.alive || !inView(e.x, e.y, 60)) continue;
      ctx.fillStyle = 'rgba(4, 10, 8, 0.34)';
      ctx.beginPath();
      ctx.ellipse(e.x + 5, e.y + 7, e.r * 1.18, e.r * 0.82, 0.25, 0, TAU);
      ctx.fill();
    }
    if (dropMode) {
      // Player's shadow grows as they come in to land.
      ctx.fillStyle = 'rgba(4, 10, 8, 0.3)';
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 5, 20 + (1 - dropAlt) * 12, 13 + (1 - dropAlt) * 8, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `rgba(216, 255, 62, ${0.35 + (1 - dropAlt) * 0.5})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(player.x, player.y, 46 * (0.55 + (1 - dropAlt) * 0.55), 0, TAU);
      ctx.stroke();
    }

    // Bodies, sorted by feet so nearer ones overlap correctly.
    const drawList = [];
    if (player.alive || dropMode) drawList.push(player);
    for (const b of game.bots) {
      if (b.alive && inView(b.x, b.y, 70)) drawList.push(b);
    }
    drawList.sort((a, b) => a.y - b.y);
    this._visibleBots.length = 0;
    for (const e of drawList) {
      if (e.isPlayer) {
        if (dropMode) continue; // drawn with parachute below
        this.drawOperator(ctx, e, time, game);
        this.drawPlayerRing(ctx, e, time);
      } else {
        this.drawOperator(ctx, e, time, game);
        this._visibleBots.push(e);
      }
    }
    if (dropMode) this.drawParachutingPlayer(ctx, player, dropT, time);
    this.drawDuelGhost(ctx, game, time, player, inView);

    // Tree canopies above the operators; fade when the player walks underneath.
    for (const tree of game.world.trees) {
      if (!inView(tree.x, tree.y, tree.r + 20)) continue;
      const under = player.alive && Math.hypot(player.x - tree.x, player.y - tree.y) < tree.r * 0.92;
      this.drawCanopy(ctx, tree, time, under ? 0.55 : 0.93);
    }

    // Bullets.
    for (const b of game.bullets) {
      if (!inView(b.x, b.y, 60)) continue;
      const st = b.stats;
      const longShot = st.id === 'sniper' || st.id === 'dmr';
      const len = st.id === 'sniper' ? 54 : st.id === 'dmr' ? 44 : st.type === 'shotgun' ? 18 : 30;
      const tx = b.x - b.dx * len;
      const ty = b.y - b.dy * len;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = b.isPlayer ? 'rgba(255, 222, 140, 0.24)' : 'rgba(255, 132, 86, 0.24)';
      ctx.lineWidth = longShot ? 7 : 5;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = b.isPlayer ? '#fff0bd' : '#ffad82';
      ctx.lineWidth = longShot ? 2.6 : 1.9;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
    }

    // Enemy nameplates (kept visible above canopies / tracers).
    if (!dropMode) {
      for (const b of this._visibleBots) {
        const d = Math.hypot(b.x - player.x, b.y - player.y);
        let seen = false;
        if (d < 760) {
          // Refresh the line-of-sight check a few times per second, not every frame.
          if (b._losAt === undefined || time - b._losAt > 0.2 || time < b._losAt) {
            b._losAt = time;
            b._losSee = game.world.lineOfSight(player.x, player.y, b.x, b.y);
          }
          seen = b._losSee;
        }
        const tagged = b.hitFlash > 0.05 || b.target === player || seen;
        if (tagged) this.drawNameplate(ctx, b, game, time);
      }
    }

    // Air particles + floating combat text.
    this.drawParticles(ctx, game, 'air', time, view);
    this.drawFloatingTexts(ctx, game, time);

    // ---- screen-space pass ---------------------------------------------------
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Zone tint outside the current circle.
    const zx = (z.center.x - camX) * zoom + w / 2;
    const zy = (z.center.y - camY) * zoom + h / 2;
    const zr = Math.max(1, z.radius * zoom);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(zx, zy, zr, 0, TAU, true);
    ctx.fillStyle = z.state === 'final' ? 'rgba(14, 62, 112, 0.45)' : 'rgba(14, 68, 108, 0.38)';
    ctx.fill('evenodd');
    // Soft inner glow at the safe-zone edge (skipped in low quality: heavy overdraw).
    if (!low) {
      ctx.strokeStyle = 'rgba(125, 220, 255, 0.18)';
      ctx.lineWidth = 16;
      ctx.beginPath(); ctx.arc(zx, zy, zr, 0, TAU); ctx.stroke();
    }
    ctx.strokeStyle = z.state === 'shrinking' ? 'rgba(133, 229, 255, 0.92)' : 'rgba(218, 255, 118, 0.8)';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(zx, zy, zr, 0, TAU); ctx.stroke();
    ctx.restore();

    // Next zone ring also in screen space so it stays crisp over the tint.
    if (z.next) {
      const nx = (z.next.x - camX) * zoom + w / 2;
      const ny = (z.next.y - camY) * zoom + h / 2;
      const nr = z.next.radius * zoom;
      ctx.save();
      ctx.setLineDash([7, 8]);
      ctx.lineDashOffset = -time * 14;
      ctx.strokeStyle = 'rgba(245, 247, 238, 0.86)';
      ctx.lineWidth = 1.7;
      ctx.beginPath(); ctx.arc(nx, ny, nr, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    // Directional hit indicator around the player.
    if (!dropMode && player.alive && !game.over && time - player.lastHitTime < 1.15) {
      const age = time - player.lastHitTime;
      const alpha = (1 - age / 1.15) * 0.9;
      const px = (player.x - camX) * zoom + w / 2;
      const py = (player.y - camY) * zoom + h / 2;
      const baseR = clamp(Math.min(w, h) * 0.21, 78, 170);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(player.lastHitAngle);
      ctx.strokeStyle = `rgba(255, 82, 66, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      if (!low) { ctx.shadowColor = 'rgba(255, 60, 40, 0.8)'; ctx.shadowBlur = 14; }
      ctx.beginPath();
      ctx.arc(0, 0, baseR, -0.34, 0.34);
      ctx.stroke();
      ctx.restore();
    }

    // Arrow pointing back to the safe zone when outside.
    if (!dropMode && player.alive && !game.over) {
      const pd = Math.hypot(player.x - z.center.x, player.y - z.center.y);
      if (pd > z.radius) {
        const px = (player.x - camX) * zoom + w / 2;
        const py = (player.y - camY) * zoom + h / 2;
        const a = Math.atan2(z.center.y - player.y, z.center.x - player.x);
        const pulse = 0.5 + 0.5 * Math.sin(time * 5);
        ctx.save();
        ctx.translate(px + Math.cos(a) * (64 + pulse * 7), py + Math.sin(a) * (64 + pulse * 7));
        ctx.rotate(a);
        ctx.fillStyle = `rgba(133, 226, 255, ${0.65 + pulse * 0.3})`;
        if (!low) { ctx.shadowColor = 'rgba(80, 200, 255, 0.85)'; ctx.shadowBlur = 16; }
        ctx.beginPath();
        ctx.moveTo(15, 0); ctx.lineTo(-8, -10); ctx.lineTo(-2, 0); ctx.lineTo(-8, 10);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
  }

  // ---- loot ---------------------------------------------------------------
  drawLoot(ctx, item, time, game) {
    const bob = Math.sin(time * 2.2 + item.phase) * 2.4;
    const x = item.x; const y = item.y + bob;
    if (item.type === 'weapon') {
      const w = item.weapon;
      const rarity = RARITIES[w.tier] || RARITIES[0];
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.6 + item.phase);
      const lowFx = this.quality === 'low';
      // Ground glow (cached sprite instead of a per-frame gradient).
      ctx.save();
      ctx.globalAlpha = 0.35 + pulse * 0.2;
      ctx.drawImage(glowSprite(rarity.color), x - 66, y - 66, 132, 132);
      ctx.restore();
      // Pedestal ring.
      if (!lowFx) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(rarity.color, 0.22 + pulse * 0.2);
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 30 + pulse * 3, 0, TAU); ctx.stroke();
        ctx.restore();
      }
      // Badge.
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = 'rgba(8, 13, 12, 0.82)';
      ctx.strokeStyle = rarity.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(0, 0, 22, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.rotate(-0.62);
      const icon = weaponIconPath(w.defId);
      if (icon) {
        ctx.save();
        ctx.scale(0.42, 0.42);
        ctx.translate(-60, -24);
        ctx.fillStyle = rarity.color;
        ctx.globalAlpha = 0.95;
        ctx.fill(icon);
        ctx.restore();
      }
      ctx.restore();
      // Epic+ loot gets a little rising gleam.
      if (w.tier >= 2 && !lowFx) {
        ctx.save();
        ctx.globalAlpha = 0.55 + pulse * 0.3;
        ctx.fillStyle = rarity.color;
        for (let i = 0; i < 2; i++) {
          const ph = (time * 0.8 + i * 0.5 + item.phase) % 1;
          ctx.beginPath();
          ctx.arc(x + Math.sin((time + i * 2) * 2) * 10, y - 18 - ph * 36, 2.2 * (1 - ph), 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    } else if (item.type === 'ammo') {
      const am = AMMO_TYPES[item.ammoType] || AMMO_TYPES.light;
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.2 + item.phase);
      ctx.save();
      ctx.globalAlpha = 0.3 + pulse * 0.12;
      ctx.drawImage(glowSprite(am.color), x - 40, y - 40, 80, 80);
      ctx.restore();
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = 'rgba(9, 14, 13, 0.86)';
      ctx.strokeStyle = am.color;
      ctx.lineWidth = 1.8;
      roundRect(ctx, -15, -11, 30, 22, 4); ctx.fill(); ctx.stroke();
      ctx.fillStyle = am.color;
      for (let i = 0; i < 3; i++) {
        roundRect(ctx, -9 + i * 7, -6, 4, 12, 2); ctx.fill();
        ctx.fillStyle = 'rgba(10,14,13,0.45)';
        ctx.fillRect(-9 + i * 7, -1, 4, 1.4);
        ctx.fillStyle = am.color;
      }
      ctx.restore();
    } else if (item.type === 'med') {
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.2 + item.phase);
      ctx.save();
      ctx.globalAlpha = 0.28 + pulse * 0.12;
      ctx.drawImage(glowSprite('#6fe3a1'), x - 40, y - 40, 80, 80);
      ctx.restore();
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = '#eef2e9';
      ctx.strokeStyle = '#6fe3a1';
      ctx.lineWidth = 2;
      roundRect(ctx, -13, -13, 26, 26, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#37a86b';
      roundRect(ctx, -3.5, -9, 7, 18, 2); ctx.fill();
      roundRect(ctx, -9, -3.5, 18, 7, 2); ctx.fill();
      ctx.restore();
    } else if (item.type === 'plate') {
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.2 + item.phase);
      ctx.save();
      ctx.globalAlpha = 0.28 + pulse * 0.12;
      ctx.drawImage(glowSprite('#6cb8ff'), x - 40, y - 40, 80, 80);
      ctx.restore();
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = '#e8f0f7';
      ctx.strokeStyle = '#6cb8ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -14); ctx.lineTo(12, -8); ctx.lineTo(11, 5); ctx.quadraticCurveTo(8, 12, 0, 15); ctx.quadraticCurveTo(-8, 12, -11, 5); ctx.lineTo(-12, -8);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#4b90d6';
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(-6, -1); ctx.lineTo(-1, 4); ctx.lineTo(7, -5); ctx.stroke();
      ctx.restore();
    }
  }

  drawAirdrop(ctx, air, time, game) {
    const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
    if (!air.landed) {
      const k = clamp(air.drop / air.total, 0, 1);
      const alt = k * k;
      const sway = Math.sin(time * 2.2) * 14 * k;
      const y = air.y - alt * 380;
      // Parachute canopy.
      ctx.save();
      ctx.translate(air.x + sway, y - 44);
      ctx.fillStyle = '#e0d8c6';
      ctx.beginPath(); ctx.ellipse(0, 0, 46 + alt * 8, 24 + alt * 4, 0, Math.PI, TAU); ctx.fill();
      ctx.fillStyle = '#c2673f';
      ctx.beginPath(); ctx.moveTo(-46, 0); ctx.quadraticCurveTo(-22, -18, 0, -25); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3c4a40';
      ctx.beginPath(); ctx.moveTo(0, -25); ctx.quadraticCurveTo(22, -18, 46, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(230, 224, 205, 0.7)';
      ctx.lineWidth = 1.8;
      for (const sx of [-36, 0, 36]) {
        ctx.beginPath(); ctx.moveTo(sx, 2); ctx.lineTo(0, 44); ctx.stroke();
      }
      ctx.restore();
      // Crate in the air.
      this.drawAirdropCrate(ctx, air.x + sway, y, 1);
      return;
    }
    // Landed crate.
    if (!air.opened) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 181, 46, ${0.35 + pulse * 0.35})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(air.x, air.y, 44 + pulse * 5, 0, TAU); ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = air.opened ? 0.82 : 1;
    this.drawAirdropCrate(ctx, air.x, air.y, air.opened ? 0.9 : 1);
    ctx.restore();
    if (air.opened) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 181, 46, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(air.x - 18, air.y - 4); ctx.lineTo(air.x, air.y - 16); ctx.lineTo(air.x + 18, air.y - 4); ctx.stroke();
      ctx.restore();
    }
  }

  drawAirdropCrate(ctx, x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath(); ctx.ellipse(8, 12, 36, 20, 0.2, 0, TAU); ctx.fill();
    // Glow
    ctx.save();
    ctx.globalAlpha = 0.62;
    ctx.drawImage(glowSprite('#ffb52e'), -78, -78, 156, 156);
    ctx.restore();
    // Crate body
    ctx.fillStyle = '#6f4a2c';
    roundRect(ctx, -28, -20, 56, 40, 5); ctx.fill();
    ctx.strokeStyle = '#1b130c';
    ctx.lineWidth = 4;
    roundRect(ctx, -28, -20, 56, 40, 5); ctx.stroke();
    ctx.fillStyle = '#8f623a';
    roundRect(ctx, -24, -16, 48, 12, 2); ctx.fill();
    ctx.fillStyle = '#ffb52e';
    ctx.fillRect(-28, -2, 56, 7);
    ctx.strokeStyle = 'rgba(20, 13, 8, 0.7)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-20, -13, 40, 26);
    // Corner brackets
    ctx.fillStyle = '#2b2e2a';
    for (const [cx, cy] of [[-28, -20], [20, -20], [-28, 12], [20, 12]]) ctx.fillRect(cx, cy, 8, 8);
    ctx.fillStyle = 'rgba(255, 240, 200, 0.75)';
    ctx.font = '800 11px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ZONE 99', 0, 17);
    ctx.restore();
  }

  // ---- operators ----------------------------------------------------------
  drawPlayerRing(ctx, e, time) {
    const pulse = 0.5 + 0.5 * Math.sin(time * 3.4);
    ctx.save();
    ctx.strokeStyle = `rgba(216, 255, 62, ${0.28 + pulse * 0.22})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 7]);
    ctx.lineDashOffset = -time * 10;
    ctx.beginPath(); ctx.arc(e.x, e.y, 26, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  drawOperator(ctx, e, time, game) {
    const active = e.weapons ? e.weapons[e.active] : e.weapon;
    const defId = active ? active.defId : 'pistol';
    const accent = e.isPlayer ? '#d8ff3e' : '#f1ede1';
    const cloth = e.color;
    const wp = time * (e.speed > 275 ? 15 : 11) + e.id * 1.9;
    const stride = e.moving ? Math.sin(wp) * 6 : 0;

    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(e.angle);

    // Legs / boots (behind the torso).
    ctx.fillStyle = '#202824';
    roundRect(ctx, -25 + stride, -11, 16, 8, 3.5); ctx.fill();
    roundRect(ctx, -25 - stride, 3, 16, 8, 3.5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(-21 + stride, -10, 8, 2);
    ctx.fillRect(-21 - stride, 4, 8, 2);

    // Far arm reaching to the fore-end.
    ctx.strokeStyle = cloth;
    ctx.lineWidth = 7.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(1, -12); ctx.lineTo(21, -4); ctx.stroke();
    ctx.strokeStyle = 'rgba(8,12,10,0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(2, -15); ctx.lineTo(22, -7); ctx.stroke();

    // Backpack.
    ctx.fillStyle = '#202a26';
    roundRect(ctx, -22, -9, 10, 18, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(235, 225, 200, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-18, -6); ctx.lineTo(-18, 6); ctx.stroke();

    // Torso.
    ctx.fillStyle = cloth;
    roundRect(ctx, -17, -15, 30, 30, 10); ctx.fill();
    ctx.strokeStyle = 'rgba(6, 11, 9, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    // Tactical vest.
    ctx.fillStyle = 'rgba(12, 18, 16, 0.9)';
    roundRect(ctx, -11, -11.5, 20, 23, 5.5); ctx.fill();
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.9;
    roundRect(ctx, -8, -8.5, 4, 17, 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    roundRect(ctx, -2, -9, 9, 5, 2); ctx.fill();
    roundRect(ctx, -2, 3, 9, 5, 2); ctx.fill();

    // Weapon.
    ctx.save();
    ctx.translate(7, 4.5);
    ctx.scale(0.86, 0.86);
    drawGunTop(ctx, defId, accent);
    // Muzzle flash (drawn in weapon space so it sits exactly at the barrel tip).
    if (e.muzzle > 0) {
      const len = gunLength(defId) + 5;
      const k = clamp(e.muzzle / 0.07, 0, 1);
      ctx.save();
      ctx.translate(len, 0);
      ctx.globalCompositeOperation = 'lighter';
      const fr = 26 * k + 8;
      ctx.globalAlpha = 0.9;
      ctx.drawImage(glowSprite('#ffd27a'), -fr, -fr, fr * 2, fr * 2);
      ctx.fillStyle = 'rgba(255, 242, 190, 0.95)';
      ctx.beginPath();
      ctx.moveTo(24 * k + 9, 0); ctx.lineTo(2, -6 * k - 2); ctx.lineTo(-4, 0); ctx.lineTo(2, 6 * k + 2);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Trigger arm and glove on top of the weapon.
    ctx.strokeStyle = cloth;
    ctx.lineWidth = 7.5;
    ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(13, 9); ctx.stroke();
    ctx.fillStyle = '#1c2420';
    ctx.beginPath(); ctx.arc(15, 9, 4.6, 0, TAU); ctx.fill();

    // Helmet / head.
    ctx.fillStyle = e.isPlayer ? '#2b3833' : '#1d2825';
    ctx.beginPath(); ctx.arc(5, 0, 9.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = e.isPlayer ? '#d8ff3e' : e.color;
    ctx.lineWidth = 2.1;
    ctx.beginPath(); ctx.arc(5, 0, 9.2, 0, TAU); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath(); ctx.ellipse(2.5, -3.3, 4.8, 2.6, -0.5, 0, TAU); ctx.fill();
    ctx.fillStyle = e.isPlayer ? '#d8ff3e' : 'rgba(240,236,222,0.8)';
    ctx.fillRect(11.5, -3.2, 2.4, 6.4);

    ctx.restore();

    // Hit flash ring.
    if (e.hitFlash > 0.02) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 96, 74, ${(e.hitFlash * 0.8).toFixed(3)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(e.x, e.y, 25 + (1 - e.hitFlash) * 6, 0, TAU); ctx.stroke();
      ctx.restore();
    }
    // Healing indicator: thin ring that fills up around the operator.
    if (e.isPlayer && e.heal) {
      const k = clamp(e.heal.timer / e.heal.duration, 0, 1);
      ctx.save();
      ctx.strokeStyle = e.heal.type === 'med' ? 'rgba(111, 227, 161, 0.25)' : 'rgba(108, 184, 255, 0.25)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(e.x, e.y, 31, 0, TAU); ctx.stroke();
      ctx.strokeStyle = e.heal.type === 'med' ? '#6fe3a1' : '#6cb8ff';
      ctx.beginPath(); ctx.arc(e.x, e.y, 31, -Math.PI / 2, -Math.PI / 2 + k * TAU); ctx.stroke();
      ctx.restore();
    }
    // Reload indicator for the player (small arcs around the feet).
    if (e.isPlayer && e.reloading && e.weapons[e.active]) {
      const st = resolveStats(e.weapons[e.active]);
      const k = 1 - clamp(e.reloadTimer / st.reload, 0, 1);
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 226, 154, 0.25)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(e.x, e.y, 27, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#ffe29a';
      ctx.beginPath(); ctx.arc(e.x, e.y, 27, -Math.PI / 2, -Math.PI / 2 + k * TAU); ctx.stroke();
      ctx.restore();
    }
  }

  drawDuelGhost(ctx, game, time, player, inView) {
    const ghost = game.opponentGhost;
    if (!ghost || ghost.x == null || !ghost.at || Date.now() - ghost.at > 8000) return;
    if (!inView(ghost.x, ghost.y, 100)) return;
    const g = ghost._e || (ghost._e = {
      isPlayer: false, color: '#2a5f6b', accent: '#5fe6ff', weapons: null, weapon: null, active: 0,
      id: 9, angle: 0, moving: false, speed: 0, muzzle: 0, hitFlash: 0, heal: null, reloading: false,
      r: 15, hp: 100, maxHp: 100, armor: 0,
    });
    g.x = ghost.x; g.y = ghost.y; g.alive = ghost.alive;
    g.angle = Math.atan2(player.y - ghost.y, player.x - ghost.x);
    if (ghost.alive) {
      ctx.fillStyle = 'rgba(4, 10, 8, 0.34)';
      ctx.beginPath();
      ctx.ellipse(ghost.x + 5, ghost.y + 7, g.r * 1.18, g.r * 0.82, 0.25, 0, TAU);
      ctx.fill();
      this.drawOperator(ctx, g, time, game);
    }
    // Pulsing cyan ring so the friend is easy to spot on the shared map.
    ctx.save();
    ctx.strokeStyle = ghost.alive ? 'rgba(95, 230, 255, 0.9)' : 'rgba(95, 230, 255, 0.4)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -time * 22;
    ctx.beginPath();
    ctx.arc(ghost.x, ghost.y, 27, 0, TAU);
    ctx.stroke();
    ctx.restore();
    if (!ghost.alive) {
      ctx.save();
      ctx.strokeStyle = 'rgba(157, 241, 255, 0.75)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(ghost.x - 9, ghost.y - 9); ctx.lineTo(ghost.x + 9, ghost.y + 9);
      ctx.moveTo(ghost.x + 9, ghost.y - 9); ctx.lineTo(ghost.x - 9, ghost.y + 9);
      ctx.stroke();
      ctx.restore();
    }
    // Name + live score label.
    const name = ghost.name || 'دوست';
    const label = ghost.alive ? `${name} • دوئل` : `${name} • حذف شد`;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 12.5px "Vazirmatn", Tahoma, sans-serif';
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = 'rgba(4, 9, 8, 0.8)';
    ctx.strokeText(label, ghost.x, ghost.y - 42);
    ctx.fillStyle = '#9df1ff';
    ctx.fillText(label, ghost.x, ghost.y - 42);
    ctx.restore();
  }

  drawParachutingPlayer(ctx, p, dropT, time) {
    const alt = Math.pow(1 - dropT, 2);
    const swayX = Math.sin(time * 2.1) * 26 * alt;
    const bx = p.x + swayX;
    const by = p.y - alt * 315;
    const sc = 1 + alt * 0.55;
    // Canopy.
    ctx.save();
    ctx.translate(bx, by - 52 * sc);
    ctx.rotate(Math.sin(time * 1.7) * 0.08 * alt);
    const cw = 66 * sc;
    const ch = 30 * sc;
    // canopy segments
    ctx.fillStyle = '#e5dfce';
    ctx.beginPath(); ctx.ellipse(0, 0, cw, ch, 0, Math.PI, TAU); ctx.fill();
    ctx.fillStyle = '#d8ff3e';
    ctx.beginPath(); ctx.moveTo(-cw, 0); ctx.quadraticCurveTo(-cw * 0.5, -ch * 1.25, 0, -ch * 1.32); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#28332f';
    ctx.beginPath(); ctx.moveTo(0, -ch * 1.32); ctx.quadraticCurveTo(cw * 0.5, -ch * 1.25, cw, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(12, 18, 16, 0.6)';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(0, 0, cw, ch, 0, Math.PI, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -ch * 1.32); ctx.lineTo(0, 0); ctx.stroke();
    // Suspension lines.
    ctx.strokeStyle = 'rgba(233, 228, 208, 0.7)';
    ctx.lineWidth = 1.8;
    for (const sx of [-cw * 0.78, -cw * 0.35, cw * 0.35, cw * 0.78]) {
      ctx.beginPath(); ctx.moveTo(sx, 1); ctx.lineTo(sx * 0.18, 70 * sc); ctx.stroke();
    }
    ctx.restore();
    // Operator hanging underneath.
    ctx.save();
    ctx.translate(bx, by);
    ctx.scale(sc, sc);
    ctx.rotate(0.08);
    const fake = {
      x: 0, y: 0, angle: 0, id: 0, isPlayer: true, color: p.color, accent: p.accent, active: 0,
      weapons: p.weapons, weapon: null, moving: false, speed: 0, muzzle: 0, hitFlash: 0, heal: null, reloading: false,
    };
    // drawOperator uses e.x/e.y so we stencil by wrapping coordinates.
    ctx.translate(-p.x, -p.y);
    this.drawOperator(ctx, { ...fake, x: p.x, y: p.y }, time, null);
    ctx.restore();
  }

  drawCanopy(ctx, tree, time, alpha) {
    const sway = Math.sin(time * 0.9 * tree.sway + tree.seed) * 2.4;
    const x = tree.x + sway;
    const y = tree.y + Math.cos(time * 0.7 * tree.sway + tree.seed) * 1.6;
    const s = tree.r / CANOPY_R;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(tree.seed);
    ctx.drawImage(canopySprite(tree.tone), -150 * s, -150 * s, 300 * s, 300 * s);
    ctx.restore();
  }

  drawNameplate(ctx, bot, game, time) {
    const x = bot.x; const y = bot.y - 42;
    const hpK = clamp(bot.hp / bot.maxHp, 0, 1);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 12.5px "Vazirmatn", Tahoma, sans-serif';
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = 'rgba(4, 9, 8, 0.72)';
    ctx.strokeText(bot.name, x, y - 9);
    ctx.fillStyle = bot.target === game.player ? '#ffd9d2' : '#f3efe3';
    ctx.fillText(bot.name, x, y - 9);
    // Health bar background + fill.
    ctx.fillStyle = 'rgba(4, 9, 8, 0.72)';
    roundRect(ctx, x - 29, y - 3, 58, 5.5, 2.7); ctx.fill();
    ctx.fillStyle = bot.target === game.player ? '#ff6b57' : '#f1c65c';
    const w = Math.max(0, 54 * hpK);
    roundRect(ctx, x - 27, y - 1.6, w, 2.7, 1.4); ctx.fill();
    if (bot.armor > 0) {
      ctx.fillStyle = 'rgba(108, 184, 255, 0.9)';
      ctx.fillRect(x - 29, y + 4, 58 * clamp(bot.armor / 100, 0, 1), 1.8);
    }
    // A little target marker when this bot is actively hunting the player.
    if (bot.target === game.player) {
      ctx.fillStyle = '#ff6b57';
      ctx.beginPath();
      ctx.moveTo(x, y - 28); ctx.lineTo(x - 4.5, y - 35); ctx.lineTo(x + 4.5, y - 35);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  // ---- particles and text ---------------------------------------------------
  drawParticles(ctx, game, layer, time, view = null) {
    for (const p of game.particles) {
      if (p.layer !== layer) continue;
      if (view && (p.x < view.l - 40 || p.x > view.r + 40 || p.y < view.t - 40 || p.y > view.b + 40)) continue;
      const k = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      if (p.type === 'dust') {
        ctx.globalAlpha = k * 0.9;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.7 + (1 - k) * 0.9), 0, TAU); ctx.fill();
      } else if (p.type === 'shell') {
        ctx.globalAlpha = Math.min(1, k * 2);
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        roundRect(ctx, -p.size, -p.size * 0.45, p.size * 2, p.size * 0.9, 1); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(-p.size, -p.size * 0.4, p.size * 1.2, 0.9);
      } else if (p.type === 'spark') {
        ctx.globalAlpha = Math.min(1, k * 1.4);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
        ctx.stroke();
      } else if (p.type === 'ring') {
        ctx.globalAlpha = k * (p.alpha ?? 1);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1 + 2.6 * k;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.stroke();
      } else if (p.type === 'pickup') {
        ctx.globalAlpha = Math.min(1, k * 1.5);
        ctx.translate(p.x, p.y); ctx.rotate(p.rot + time * 2);
        ctx.fillStyle = p.color;
        const s = p.size;
        ctx.beginPath(); ctx.moveTo(0, -s * 1.6); ctx.lineTo(s, 0); ctx.lineTo(0, s * 1.6); ctx.lineTo(-s, 0); ctx.closePath(); ctx.fill();
      } else if (p.type === 'smoke') {
        const prog = 1 - k;
        ctx.globalAlpha = (p.alpha ?? 0.5) * Math.min(1, k * 2.2) * (0.6 + 0.4 * k);
        ctx.fillStyle = p.color.startsWith('rgba') ? p.color : hexToRgba(p.color, 0.55);
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
        if (prog < 0.2) {
          ctx.globalAlpha *= 0.5;
          ctx.beginPath(); ctx.arc(p.x - p.size * 0.35, p.y - p.size * 0.25, p.size * 0.6, 0, TAU); ctx.fill();
        }
      } else {
        ctx.globalAlpha = k;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
  }

  drawFloatingTexts(ctx, game, time) {
    for (const t of game.texts) {
      const prog = clamp(t.age / t.life, 0, 1);
      const fade = prog < 0.72 ? 1 : Math.max(0, 1 - (prog - 0.72) / 0.28);
      const pop = t.age < 0.11 ? 1 + (1 - t.age / 0.11) * 0.45 : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(t.x, t.y);
      ctx.scale(pop, pop);
      ctx.textAlign = 'center';
      ctx.font = `${t.weight} ${t.size}px "Barlow Condensed", "Vazirmatn", Tahoma, sans-serif`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4.2;
      ctx.strokeStyle = 'rgba(4, 9, 8, 0.8)';
      ctx.strokeText(t.text, 0, 0);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, 0, 0);
      ctx.restore();
    }
  }
}

function resolveStats(inst) {
  // Local import-free helper mirroring config.resolveWeapon for the reload ring.
  const base = WEAPONS[inst.defId];
  const rarity = RARITIES[inst.tier] || RARITIES[0];
  return { ...base, reload: base.reload * (1 - inst.tier * 0.035), rarity };
}

// ===========================================================================
// Menu backdrop
// ===========================================================================
export class MenuRenderer {
  constructor(canvas, terrain, world) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.terrain = terrain;
    this.world = world;
    this.w = 0; this.h = 0; this.dpr = 1;
    this.dprCap = 2; this.dprScale = 1; this.quality = 'high';
    this.embers = [];
    for (let i = 0; i < 40; i++) {
      this.embers.push({
        x: Math.random(), y: Math.random(), s: Math.random() * 2.2 + 0.7,
        vx: Math.random() * 0.014 + 0.004, vy: -(Math.random() * 0.018 + 0.006),
        p: Math.random() * TAU, warm: Math.random() < 0.7,
      });
    }
  }

  resize(w, h) {
    this.w = w; this.h = h;
    const base = Math.min(this.dprCap, window.devicePixelRatio || 1);
    this.dpr = Math.max(0.5, base * this.dprScale);
    setupCanvas(this.canvas, w, h, this.dpr);
    const v = this.ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.78);
    v.addColorStop(0, 'rgba(3, 9, 8, 0)');
    v.addColorStop(1, 'rgba(3, 9, 8, 0.62)');
    this._vignette = v;
  }

  render(timeMs) {
    const ctx = this.ctx;
    const w = this.w; const h = this.h; const dpr = this.dpr;
    const t = timeMs / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#06161c';
    ctx.fillRect(0, 0, w, h);

    // Cinematic camera drifting over the old bazaar at dusk.
    const zoom = clamp(Math.max(w / 1500, h / 900), 0.62, 1.35) * 1.08;
    const cx = 1040 + Math.sin(t * 0.055) * 125 + Math.sin(t * 0.021 + 1.3) * 40;
    const cy = 1850 + Math.cos(t * 0.047) * 88;
    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, (w / 2 - cx * zoom) * dpr, (h / 2 - cy * zoom) * dpr);

    // Terrain (only the visible part of the baked map is sampled).
    const halfW = w / (2 * zoom) + 24;
    const halfH = h / (2 * zoom) + 24;
    const tx0 = clamp(cx - halfW, 0, WORLD_SIZE); const ty0 = clamp(cy - halfH, 0, WORLD_SIZE);
    const tx1 = clamp(cx + halfW, 0, WORLD_SIZE); const ty1 = clamp(cy + halfH, 0, WORLD_SIZE);
    if (tx1 > tx0 && ty1 > ty0) {
      const ts = this.terrain.width / WORLD_SIZE;
      ctx.drawImage(this.terrain, tx0 * ts, ty0 * ts, (tx1 - tx0) * ts, (ty1 - ty0) * ts, tx0, ty0, tx1 - tx0, ty1 - ty0);
    }

    // Warm ambient pools (baked-time lighting, additive).
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const lamp = (x, y, r, color) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    };
    lamp(935, 1900, 190, 'rgba(255, 152, 48, 0.20)');
    lamp(1025, 2010, 120, 'rgba(255, 190, 80, 0.14)');
    lamp(1120, 1780, 150, 'rgba(255, 120, 40, 0.10)');
    lamp(600, 1500, 340, 'rgba(255, 180, 90, 0.07)');
    ctx.restore();

    // Tree canopies.
    for (const tree of this.world.trees) {
      if (tree.x < cx - 1100 || tree.x > cx + 1100 || tree.y < cy - 800 || tree.y > cy + 800) continue;
      const sway = Math.sin(t * 0.8 * tree.sway + tree.seed) * 2.6;
      const s = tree.r / CANOPY_R;
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.translate(tree.x + sway, tree.y);
      ctx.rotate(tree.seed);
      ctx.drawImage(canopySprite(tree.tone), -150 * s, -150 * s, 300 * s, 300 * s);
      ctx.restore();
    }

    // Slow embers and ash floating through the light.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const e of this.embers) {
      e.x += e.vx * 0.016 * 60 / 60;
      e.y += e.vy * 0.016 * 60 / 60;
      if (e.x > 1.08) e.x = -0.08;
      if (e.y < -0.08) { e.y = 1.08; e.x = Math.random(); }
      const px = e.x * w + Math.sin(t * 0.6 + e.p) * 16;
      const py = e.y * h + Math.cos(t * 0.5 + e.p) * 10;
      const a = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(t * 1.4 + e.p));
      ctx.fillStyle = e.warm ? `rgba(255, 176, 84, ${a.toFixed(3)})` : `rgba(200, 214, 198, ${(a * 0.5).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(px, py, e.s, 0, TAU); ctx.fill();
    }
    ctx.restore();

    // Soft darkening at the bottom and around the edges (text sits on CSS gradients too).
    ctx.fillStyle = this._vignette || 'rgba(3, 9, 8, 0.3)';
    ctx.fillRect(0, 0, w, h);
  }
}

// ===========================================================================
// Minimap + tactical map
// ===========================================================================
export function drawMinimap(canvas, miniBase, game, time) {
  const ctx = canvas.getContext('2d');
  const S = canvas.width;
  ctx.clearRect(0, 0, S, S);
  ctx.drawImage(miniBase, 0, 0, S, S);
  if (!game) return;
  const z = game.zone;
  const p = game.player;
  const map = (x, y) => [(x / WORLD_SIZE) * S, (y / WORLD_SIZE) * S];
  const zc = map(z.center.x, z.center.y);
  const zr = (z.radius / WORLD_SIZE) * S;

  // Outside-zone tint.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, S, S);
  ctx.arc(zc[0], zc[1], zr, 0, TAU, true);
  ctx.fillStyle = 'rgba(9, 36, 56, 0.62)';
  ctx.fill('evenodd');
  ctx.restore();

  // Next safe zone.
  if (z.next) {
    const n = map(z.next.x, z.next.y);
    ctx.save();
    ctx.setLineDash([S * 0.014, S * 0.016]);
    ctx.lineDashOffset = -time * 8;
    ctx.strokeStyle = 'rgba(245, 247, 238, 0.9)';
    ctx.lineWidth = Math.max(1.4, S * 0.004);
    ctx.beginPath(); ctx.arc(n[0], n[1], (z.next.radius / WORLD_SIZE) * S, 0, TAU); ctx.stroke();
    ctx.restore();
  }
  // Current zone.
  ctx.strokeStyle = z.state === 'shrinking' ? '#82e0ff' : '#d8ff3e';
  ctx.lineWidth = Math.max(2, S * 0.0055);
  ctx.beginPath(); ctx.arc(zc[0], zc[1], zr, 0, TAU); ctx.stroke();

  // Gunfire pings (only nearby sounds).
  for (const pg of game.pings) {
    const q = map(pg.x, pg.y);
    const k = clamp(pg.t / pg.max, 0, 1);
    ctx.strokeStyle = `rgba(255, 96, 72, ${(k * 0.85).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.2, S * 0.0035);
    ctx.beginPath(); ctx.arc(q[0], q[1], S * 0.012 + (1 - k) * S * 0.018, 0, TAU); ctx.stroke();
  }

  // Airdrop marker.
  const air = game.airdrop;
  if (air) {
    const q = map(air.x, air.y);
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    const s = S * 0.016;
    ctx.save();
    ctx.translate(q[0], q[1]);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = air.opened ? 'rgba(255,181,46,0.45)' : '#ffb52e';
    ctx.strokeStyle = 'rgba(10,10,8,0.8)';
    ctx.lineWidth = Math.max(1.5, S * 0.004);
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.strokeRect(-s, -s, s * 2, s * 2);
    if (!air.opened) {
      ctx.strokeStyle = `rgba(255, 181, 46, ${0.6 - pulse * 0.5})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(-s * (1.5 + pulse), -s * (1.5 + pulse), s * 2 * (1.5 + pulse), s * 2 * (1.5 + pulse));
    }
    ctx.restore();
  }

  // Player arrow.
  const pq = map(p.x, p.y);
  if (p.alive) {
    const r = S * 0.024;
    ctx.save();
    ctx.translate(pq[0], pq[1]);
    ctx.rotate(p.angle + Math.PI / 2);
    ctx.fillStyle = '#d8ff3e';
    ctx.strokeStyle = 'rgba(6, 10, 9, 0.9)';
    ctx.lineWidth = Math.max(2, S * 0.006);
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.25); ctx.lineTo(r, r); ctx.lineTo(0, r * 0.45); ctx.lineTo(-r, r);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  // Live duel opponent dot.
  const gh = game.opponentGhost;
  if (gh && gh.x != null && gh.at && Date.now() - gh.at < 8000) {
    const gq = map(gh.x, gh.y);
    const gpulse = 0.5 + 0.5 * Math.sin(time * 5);
    ctx.save();
    ctx.strokeStyle = `rgba(95, 230, 255, ${(0.5 + gpulse * 0.45).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.6, S * 0.006);
    ctx.beginPath(); ctx.arc(gq[0], gq[1], S * 0.03, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#5fe6ff';
    ctx.strokeStyle = 'rgba(6, 10, 9, 0.9)';
    ctx.lineWidth = Math.max(1.4, S * 0.004);
    ctx.beginPath(); ctx.arc(gq[0], gq[1], S * 0.017, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  // Viewer highlight around the player.
  ctx.strokeStyle = 'rgba(216,255,62,0.3)';
  ctx.lineWidth = Math.max(1.5, S * 0.004);
  ctx.beginPath(); ctx.arc(pq[0], pq[1], S * 0.04, 0, TAU); ctx.stroke();
}

export function drawTacticalMap(canvas, terrain, game, time) {
  const ctx = canvas.getContext('2d');
  const S = canvas.width;
  ctx.clearRect(0, 0, S, S);
  ctx.drawImage(terrain, 0, 0, S, S);
  ctx.fillStyle = 'rgba(6, 14, 14, 0.22)';
  ctx.fillRect(0, 0, S, S);
  if (!game) return;
  const z = game.zone;
  const map = (x, y) => [(x / WORLD_SIZE) * S, (y / WORLD_SIZE) * S];
  const zc = map(z.center.x, z.center.y);
  const zr = (z.radius / WORLD_SIZE) * S;

  // Zone tint.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, S, S);
  ctx.arc(zc[0], zc[1], zr, 0, TAU, true);
  ctx.fillStyle = 'rgba(9, 36, 56, 0.56)';
  ctx.fill('evenodd');
  ctx.restore();

  // POI names.
  ctx.save();
  ctx.textAlign = 'center';
  for (const poi of POIS) {
    const q = map(poi.x, poi.y - poi.radius * 0.5);
    ctx.font = '700 18px "Vazirmatn", Tahoma, sans-serif';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(4, 10, 9, 0.82)';
    ctx.strokeText(poi.name, q[0], q[1]);
    ctx.fillStyle = '#f1eee3';
    ctx.fillText(poi.name, q[0], q[1]);
  }
  ctx.restore();

  // Next circle.
  if (z.next) {
    const n = map(z.next.x, z.next.y);
    ctx.save();
    ctx.setLineDash([10, 11]);
    ctx.lineDashOffset = -time * 12;
    ctx.strokeStyle = 'rgba(245, 247, 238, 0.95)';
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(n[0], n[1], (z.next.radius / WORLD_SIZE) * S, 0, TAU); ctx.stroke();
    ctx.restore();
  }
  // Current circle.
  ctx.strokeStyle = z.state === 'shrinking' ? '#82e0ff' : '#d8ff3e';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(zc[0], zc[1], zr, 0, TAU); ctx.stroke();

  // Airdrop.
  const air = game.airdrop;
  if (air) {
    const q = map(air.x, air.y);
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    ctx.save();
    ctx.translate(q[0], q[1]);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = air.opened ? 'rgba(255,181,46,0.5)' : '#ffb52e';
    ctx.strokeStyle = 'rgba(10,10,8,0.9)';
    ctx.lineWidth = 2.5;
    ctx.fillRect(-9, -9, 18, 18); ctx.strokeRect(-9, -9, 18, 18);
    ctx.strokeStyle = `rgba(255,181,46,${(0.65 - pulse * 0.55).toFixed(3)})`;
    ctx.lineWidth = 3;
    const rr = 14 + pulse * 12;
    ctx.strokeRect(-rr, -rr, rr * 2, rr * 2);
    ctx.restore();
  }

  // Pings.
  for (const pg of game.pings) {
    const q = map(pg.x, pg.y);
    const k = clamp(pg.t / pg.max, 0, 1);
    ctx.strokeStyle = `rgba(255, 96, 72, ${(k * 0.85).toFixed(3)})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(q[0], q[1], 6 + (1 - k) * 12, 0, TAU); ctx.stroke();
  }

  // Player.
  const p = game.player;
  const pq = map(p.x, p.y);
  ctx.save();
  ctx.translate(pq[0], pq[1]);
  ctx.rotate(p.angle + Math.PI / 2);
  ctx.fillStyle = '#d8ff3e';
  ctx.strokeStyle = 'rgba(6,10,9,0.95)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(0, -14); ctx.lineTo(11, 11); ctx.lineTo(0, 5); ctx.lineTo(-11, 11);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(216,255,62,0.4)';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(pq[0], pq[1], 25 + Math.sin(time * 3) * 4, 0, TAU); ctx.stroke();
}

export { TREE_TONES };
