// ---------------------------------------------------------------------------
// ZONE//99 — optional 3D view. Renders the same match as a lit, low-poly
// third-person scene with raw WebGL (no extra dependencies).
// World plane: x → X, y → Z, up → Y. The camera looks north (−Z), so movement
// and the minimap match the 2D view.
// ---------------------------------------------------------------------------
import { BUILDING_STYLES } from './world.js';
import { TREE_TONES } from './render.js';
import { RARITIES, AMMO_TYPES } from './config.js';
import { gunLength } from './art.js';

const TAU = Math.PI * 2;
const VERT_FLOATS = 10; // pos(3) + normal(3) + rgba(4)
const WALL_H = 76;
const LIGHT = (() => {
  const x = 0.42, y = 0.82, z = -0.38;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
})();

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------
const colorCache = new Map();
function rgb(hex) {
  let c = colorCache.get(hex);
  if (!c) {
    const valid = typeof hex === 'string' && hex[0] === '#' && hex.length === 7;
    const n = valid ? parseInt(hex.slice(1), 16) : 0x888888;
    c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
    colorCache.set(hex, c);
  }
  return c;
}
function tint(hex, f, alpha = 1) {
  const c = rgb(hex);
  const r = Math.min(1, c[0] * f), g = Math.min(1, c[1] * f), b = Math.min(1, c[2] * f);
  return [r, g, b, alpha];
}
function rgba(hex, alpha) {
  const c = rgb(hex);
  return [c[0], c[1], c[2], alpha];
}

// ---------------------------------------------------------------------------
// Tiny mat4 (column-major) helpers
// ---------------------------------------------------------------------------
function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
  out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
  return out;
}

function lookAt(out, ex, ey, ez, cx, cy, cz, ux, uy, uz) {
  let zx = ex - cx, zy = ey - cy, zz = ez - cz;
  let l = Math.hypot(zx, zy, zz) || 1;
  zx /= l; zy /= l; zz /= l;
  let xx = uy * zz - uz * zy, xy = uz * zx - ux * zz, xz = ux * zy - uy * zx;
  l = Math.hypot(xx, xy, xz) || 1;
  xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

function multiply(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function invert(out, a) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return out;
  det = 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

// ---------------------------------------------------------------------------
// Mesh builder: grows a float buffer of coloured, lit triangles.
// ---------------------------------------------------------------------------
class MeshBuilder {
  constructor(floats = 60000) {
    this.data = new Float32Array(floats);
    this.n = 0;
  }

  reset() { this.n = 0; }

  ensure(extra) {
    if (this.n + extra <= this.data.length) return;
    let size = this.data.length * 2;
    while (size < this.n + extra) size *= 2;
    const next = new Float32Array(size);
    next.set(this.data.subarray(0, this.n));
    this.data = next;
  }

  v(x, y, z, nx, ny, nz, c) {
    const d = this.data; const i = this.n;
    d[i] = x; d[i + 1] = y; d[i + 2] = z;
    d[i + 3] = nx; d[i + 4] = ny; d[i + 5] = nz;
    d[i + 6] = c[0]; d[i + 7] = c[1]; d[i + 8] = c[2]; d[i + 9] = c[3];
    this.n = i + VERT_FLOATS;
  }

  quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, col) {
    this.v(ax, ay, az, nx, ny, nz, col);
    this.v(bx, by, bz, nx, ny, nz, col);
    this.v(cx, cy, cz, nx, ny, nz, col);
    this.v(ax, ay, az, nx, ny, nz, col);
    this.v(cx, cy, cz, nx, ny, nz, col);
    this.v(dx, dy, dz, nx, ny, nz, col);
  }

  box(x0, y0, z0, x1, y1, z1, col, topCol = col) {
    this.ensure(36 * VERT_FLOATS);
    this.quad(x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0, 0, 1, 0, topCol);
    this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, col);
    this.quad(x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z1, -1, 0, 0, col);
    this.quad(x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0, 1, 0, 0, col);
    this.quad(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, 0, 0, -1, col);
    this.quad(x0, y0, z1, x0, y1, z1, x1, y1, z1, x1, y0, z1, 0, 0, 1, col);
  }

  // Box placed in a yawed local frame: origin (ex, ez), forward = (c, s),
  // right = (−s, c). Local lx = right, lz = forward, y = height above base.
  ebox(ex, ez, c, s, base, lx, y, lz, sx, sy, sz, col, topCol = col) {
    this.ensure(36 * VERT_FLOATS);
    const hx = sx / 2, hz = sz / 2;
    const rx = -s, rz = c;
    const fx = c, fz = s;
    const ya = base + y, yb = ya + sy;
    const lx0 = lx - hx, lx1 = lx + hx, lz0 = lz - hz, lz1 = lz + hz;
    const w = (vx, vz) => [ex + rx * vx + fx * vz, ez + rz * vx + fz * vz];
    const [x00, z00] = w(lx0, lz0);
    const [x01, z01] = w(lx0, lz1);
    const [x11, z11] = w(lx1, lz1);
    const [x10, z10] = w(lx1, lz0);
    this.quad(x00, yb, z00, x01, yb, z01, x11, yb, z11, x10, yb, z10, 0, 1, 0, topCol);
    this.quad(x00, ya, z00, x10, ya, z10, x11, ya, z11, x01, ya, z01, 0, -1, 0, col);
    this.quad(x00, ya, z00, x00, yb, z00, x01, yb, z01, x01, ya, z01, -rx, 0, -rz, col);
    this.quad(x10, ya, z10, x11, ya, z11, x11, yb, z11, x10, yb, z10, rx, 0, rz, col);
    this.quad(x00, ya, z00, x10, ya, z10, x10, yb, z10, x00, yb, z00, -fx, 0, -fz, col);
    this.quad(x01, ya, z01, x01, yb, z01, x11, yb, z11, x11, ya, z11, fx, 0, fz, col);
  }

  // Flat ring on the ground (Y = y).
  ring(cx, cz, r0, r1, y, segs, col) {
    this.ensure(segs * 6 * VERT_FLOATS);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      this.quad(
        cx + c0 * r0, y, cz + s0 * r0, cx + c0 * r1, y, cz + s0 * r1,
        cx + c1 * r1, y, cz + s1 * r1, cx + c1 * r0, y, cz + s1 * r0,
        0, 1, 0, col,
      );
    }
  }

  // Vertical cylinder band; colour fades from col0 (bottom) to col1 (top).
  band(cx, cz, radius, y0, y1, segs, col0, col1) {
    this.ensure(segs * 6 * VERT_FLOATS);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const x0 = cx + c0 * radius, z0 = cz + s0 * radius;
      const x10 = cx + c1 * radius, z10 = cz + s1 * radius;
      this.v(x0, y0, z0, c0, 0, s0, col0);
      this.v(x10, y0, z10, c1, 0, s1, col0);
      this.v(x10, y1, z10, c1, 0, s1, col1);
      this.v(x0, y0, z0, c0, 0, s0, col0);
      this.v(x10, y1, z10, c1, 0, s1, col1);
      this.v(x0, y1, z0, c0, 0, s0, col1);
    }
  }
}

// ---------------------------------------------------------------------------
// Static world → 3D mesh (built once)
// ---------------------------------------------------------------------------
function buildStaticWorld(world) {
  const b = new MeshBuilder(400000);
  // Open water around the island.
  b.box(-1400, -8, -1400, 5000, -3, 5000, rgb('#0a2f38'), rgb('#0e3a44'));

  // Buildings: floors + walls (open roof, like the 2D view).
  for (const bld of world.buildings) {
    const st = BUILDING_STYLES[bld.type] || BUILDING_STYLES.house;
    b.box(bld.x, 0.05, bld.y, bld.x + bld.w, 1.5, bld.y + bld.h, tint(st.floorA, 0.78), rgb(st.floorB));
    for (const w of bld.walls) {
      b.box(w.x, 0, w.y, w.x + w.w, WALL_H, w.y + w.h, rgb(st.wall), rgb(st.wallTop));
    }
  }

  // Props.
  for (const pr of world.props) {
    const hex = pr.kind === 'crates' ? '#9a7442'
      : pr.kind === 'sandbag' ? '#a8976c'
        : pr.kind === 'vehicle' ? (pr.color || '#525a5c')
          : (pr.color || '#5b8a7a');
    const h = pr.kind === 'container' ? 64 : pr.kind === 'crates' ? 42 : pr.kind === 'vehicle' ? 46 : 28;
    b.box(pr.x, 0.6, pr.y, pr.x + pr.w, h, pr.y + pr.h, rgb(hex), tint(hex, 1.14));
    if (pr.kind === 'vehicle') {
      const along = pr.w >= pr.h;
      const cw = along ? pr.w * 0.46 : pr.w * 0.8;
      const ch = along ? pr.h * 0.8 : pr.h * 0.46;
      b.box(
        pr.x + (pr.w - cw) / 2, h, pr.y + (pr.h - ch) / 2,
        pr.x + (pr.w + cw) / 2, h + 22, pr.y + (pr.h + ch) / 2,
        tint(hex, 0.72), tint('#7fd6e4', 0.9),
      );
    } else if (pr.kind === 'crates') {
      b.box(pr.x + 5, h, pr.y + 5, pr.x + pr.w - 5, h + 3, pr.y + pr.h - 5, tint(hex, 1.35));
    }
  }

  // Rocks.
  for (const r of world.rocks) {
    const rr = r.r;
    b.box(r.x - rr * 1.05, 0, r.y - rr * 0.8, r.x + rr * 1.05, rr * 1.35, r.y + rr * 0.8, tint('#6f756b', 1.1), tint('#9aa194', 1.05));
    b.box(r.x - rr * 0.78, rr * 0.2, r.y - rr * 0.95, r.x + rr * 0.78, rr * 1.75, r.y + rr * 0.62, tint('#7a8075', 1.1), tint('#a6ad9f', 1.05));
  }

  // Trees: trunk + stacked low-poly canopy.
  for (const t of world.trees) {
    const tone = TREE_TONES[t.tone % TREE_TONES.length];
    const r = t.r;
    b.box(t.x - 9, 0, t.y - 9, t.x + 9, 58, t.y + 9, tint('#5a4530', 1), tint('#6d563c', 1));
    b.box(t.x - r * 0.84, 46, t.y - r * 0.84, t.x + r * 0.84, 84, t.y + r * 0.84, tint(tone[0], 1.5), tint(tone[1], 1.45));
    b.box(t.x - r * 0.62, 84, t.y - r * 0.62, t.x + r * 0.62, 112, t.y + r * 0.62, tint(tone[1], 1.45), tint(tone[2], 1.4));
    b.box(t.x - r * 0.34, 112, t.y - r * 0.34, t.x + r * 0.34, 136, t.y + r * 0.34, tint(tone[2], 1.45), tint(tone[2], 1.5));
  }

  // Bushes.
  for (const bu of world.bushes) {
    const tone = TREE_TONES[bu.tone % TREE_TONES.length];
    const r = bu.r;
    b.box(bu.x - r, 0, bu.y - r * 0.8, bu.x + r, r * 1.05, bu.y + r * 0.8, tint(tone[1], 1.35), tint(tone[2], 1.4));
  }

  return b;
}

// ---------------------------------------------------------------------------
// Dynamic models
// ---------------------------------------------------------------------------
function drawOperator(b, e, time, base, ghost) {
  const angle = e.angle || 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  const ph = time * ((e.speed || 0) > 275 ? 15 : 11) + (e.id || 0) * 1.9;
  const stride = e.moving ? Math.sin(ph) * 6 : 0;
  const clothHex = ghost ? '#2a7c8c' : (e.color || '#b9ab90');
  const accentHex = ghost ? '#5fe6ff' : (e.accent || '#f2eee1');
  const alpha = ghost ? 0.82 : 1;
  const cloth = tint(clothHex, 1, alpha);
  const clothDark = tint(clothHex, 0.6, alpha);
  const clothMid = tint(clothHex, 0.82, alpha);
  const vest = tint('#1d2a26', 1, alpha);
  const accent = tint(accentHex, 1, alpha);
  const dark = tint('#1e2623', 1, alpha);
  const gun = tint('#1a201f', 1, alpha);
  const gunTop = tint('#4d5a55', 1, alpha);
  const skin = tint('#e3c093', 1, alpha);
  const x = e.x, z = e.y;

  // Legs (walk cycle strides them forward/back).
  b.ebox(x, z, c, s, base, -6.2, 0, stride * 0.9, 8, 23, 10, dark);
  b.ebox(x, z, c, s, base, 6.2, 0, -stride * 0.9, 8, 23, 10, dark);
  // Torso + vest + backpack.
  b.ebox(x, z, c, s, base, 0, 22, 0, 23, 23, 15, cloth, clothMid);
  b.ebox(x, z, c, s, base, 0, 27, 0, 23.8, 12, 15.8, vest);
  b.ebox(x, z, c, s, base, 0, 25, -11, 15, 18, 8, clothDark);
  // Arms forward.
  b.ebox(x, z, c, s, base, -11.5, 32, 8, 6.2, 8, 19, clothMid);
  b.ebox(x, z, c, s, base, 11.5, 32, 8, 6.2, 8, 19, clothMid);
  // Head + helmet (player gets a lime helmet).
  b.ebox(x, z, c, s, base, 0, 45, 0, 13, 12, 13, skin);
  const helm = (e.isPlayer && !ghost) ? tint('#d8ff3e', 1, alpha) : clothDark;
  b.ebox(x, z, c, s, base, 0, 54.5, 0, 15, 5.5, 15, helm, helm);
  // Gun.
  const active = e.weapons ? e.weapons[e.active] : e.weapon;
  const defId = active ? active.defId : 'pistol';
  const len = Math.max(22, Math.min(64, gunLength(defId) * 0.78));
  b.ebox(x, z, c, s, base, 3.5, 34, 15 + len / 2, 4.5, 7, len, gun, gunTop);
  // Muzzle flash.
  if (!ghost && e.muzzle > 0) {
    b.ebox(x, z, c, s, base, 3.5, 34, 15 + len + 5, 9, 9, 12, tint('#ffe9a8', 1.4, 0.95));
  }
  // Ground markers: lime chevron for the player, turquoise ring for the duel ghost.
  if (ghost) {
    b.ring(x, z, 22, 27, 0.9, 16, rgba('#5fe6ff', 0.55));
  } else if (e.isPlayer) {
    b.ring(x, z, 23, 28, base + 1.1, 16, rgba('#d8ff3e', 0.55));
    b.ebox(x, z, c, s, base, 0, 0.4, 32, 10, 1, 8, accent);
  }
}

function drawParachute(b, x, z, alt) {
  const y = alt + 70;
  b.box(x - 44, y, z - 30, x + 44, y + 10, z + 30, tint('#ffb52e', 1), tint('#ffd27a', 1));
  b.box(x - 44.5, y + 3, z - 14, x + 44.5, y + 7, z + 14, tint('#f2eee1', 1));
  // Suspension lines (thin boxes).
  b.box(x - 20, alt + 58, z - 13, x - 18, y, z - 11, tint('#d9d4c4', 1, 0.8));
  b.box(x + 18, alt + 58, z - 13, x + 20, y, z - 11, tint('#d9d4c4', 1, 0.8));
  b.box(x - 20, alt + 58, z + 11, x - 18, y, z + 13, tint('#d9d4c4', 1, 0.8));
  b.box(x + 18, alt + 58, z + 11, x + 20, y, z + 13, tint('#d9d4c4', 1, 0.8));
}

function drawLoot(b, game, time, near) {
  for (const item of game.loot) {
    if (item.taken || !near(item.x, item.y, 80)) continue;
    const bob = Math.sin(time * 2.2 + item.phase) * 3;
    const x = item.x, z = item.y;
    if (item.type === 'weapon') {
      const rarity = RARITIES[(item.weapon && item.weapon.tier) || 0] || RARITIES[0];
      const col = rgba(rarity.color, 0.96);
      b.ring(x, z, 17, 24, 0.8, 14, rgba(rarity.color, 0.32));
      b.box(x - 15, 2, z - 3, x + 15, 8, z + 3, tint('#232b29', 1), tint('#3f4c48', 1));
      b.box(x - 7, 30 + bob, z - 7, x + 7, 44 + bob, z + 7, col, col);
      b.box(x - 1.6, 0, z - 1.6, x + 1.6, 62, z + 1.6, rgba(rarity.color, 0.2));
    } else if (item.type === 'ammo') {
      const am = AMMO_TYPES[item.ammoType] || AMMO_TYPES.light;
      b.box(x - 9, 3 + bob, z - 9, x + 9, 13 + bob, z + 9, rgba(am.color, 0.96), rgba(am.color, 1));
      b.ring(x, z, 10, 15, 0.7, 10, rgba(am.color, 0.3));
    } else if (item.type === 'med') {
      b.box(x - 8, 3 + bob, z - 8, x + 8, 16 + bob, z + 8, tint('#eef2e9', 1), tint('#ffffff', 1));
      b.box(x - 5.5, 16 + bob, z - 1.6, x + 5.5, 17.4 + bob, z + 1.6, tint('#37a86b', 1));
      b.box(x - 1.6, 16 + bob, z - 5.5, x + 1.6, 17.4 + bob, z + 5.5, tint('#37a86b', 1));
      b.ring(x, z, 10, 15, 0.7, 10, rgba('#6fe3a1', 0.3));
    } else if (item.type === 'plate') {
      b.box(x - 8, 3 + bob, z - 8, x + 8, 17 + bob, z + 8, tint('#e8f0f7', 1), tint('#ffffff', 1));
      b.box(x - 5.5, 15 + bob, z - 1.8, x + 5.5, 18.6 + bob, z + 1.8, tint('#4b90d6', 1));
      b.ring(x, z, 10, 15, 0.7, 10, rgba('#6cb8ff', 0.3));
    }
  }
}

function drawAirdrop(b, game, time, near) {
  const air = game.airdrop;
  if (!air || !near(air.x, air.y, 320)) return;
  const x = air.x, z = air.y;
  if (!air.opened) {
    const alt = air.landed ? 0 : Math.max(0, air.drop / air.total) * 460;
    b.box(x - 23, alt, z - 23, x + 23, alt + 32, z + 23, tint('#a86b2a', 1), tint('#ffb52e', 1));
    b.box(x - 23.6, alt + 9, z - 23.6, x + 23.6, alt + 15, z + 23.6, tint('#ffb52e', 1));
    if (!air.landed) {
      const py = alt + 88;
      b.box(x - 46, py, z - 30, x + 46, py + 10, z + 30, tint('#e9e4d2', 1), tint('#f6f2e6', 1));
      b.box(x - 46.5, py + 3, z - 14, x + 46.5, py + 7, z + 14, tint('#ffb52e', 1));
      b.ring(x, z, 52, 60, 1.1, 20, rgba('#ffb52e', 0.4 + 0.25 * Math.sin(time * 3.2)));
    } else {
      const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
      b.ring(x, z, 36, 48, 0.9, 18, rgba('#ffb52e', 0.25 + pulse * 0.3));
    }
  } else {
    b.box(x - 21, 0, z - 21, x + 21, 10, z + 21, tint('#6c4e26', 1), tint('#8a6530', 1));
  }
}

function drawBullets(b, game, near) {
  for (const bl of game.bullets) {
    if (!near(bl.x, bl.y, 120)) continue;
    const st = bl.stats || {};
    const longShot = st.id === 'sniper' || st.id === 'dmr';
    const len = st.id === 'sniper' ? 58 : st.id === 'dmr' ? 48 : st.type === 'shotgun' ? 20 : 34;
    const col = rgba(bl.isPlayer ? '#ffe49a' : '#ff9a68', 0.95);
    const glow = rgba(bl.isPlayer ? '#ffe49a' : '#ff8a5a', 0.22);
    const w = longShot ? 3.4 : 2.6;
    b.ebox(bl.x, bl.y, bl.dx, bl.dy, 0, 0, 30, -len / 2, w, w, len, col, col);
    b.ebox(bl.x, bl.y, bl.dx, bl.dy, 0, 0, 30, -len * 1.15, w * 2.4, w * 2.4, len * 2.3, glow, glow);
  }
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------
const FLAT_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec4 aColor;
uniform mat4 uVP;
uniform vec3 uCamPos;
varying vec3 vNormal;
varying vec4 vColor;
varying float vDist;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  vNormal = aNormal;
  vColor = aColor;
  vDist = distance(aPos, uCamPos);
}`;

const FLAT_FS = `
precision mediump float;
varying vec3 vNormal;
varying vec4 vColor;
varying float vDist;
uniform vec3 uLightDir;
void main() {
  float d = max(dot(normalize(vNormal), uLightDir), 0.0);
  float l = 0.66 + 0.5 * d;
  vec3 col = vColor.rgb * l;
  float fog = smoothstep(750.0, 2100.0, vDist) * 0.65;
  col = mix(col, vec3(0.035, 0.085, 0.095), fog);
  gl_FragColor = vec4(col, vColor.a);
}`;

const TEX_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
uniform mat4 uVP;
uniform vec3 uCamPos;
varying vec2 vUV;
varying float vDist;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  vUV = aUV;
  vDist = distance(aPos, uCamPos);
}`;

const TEX_FS = `
precision mediump float;
varying vec2 vUV;
varying float vDist;
uniform sampler2D uTex;
void main() {
  vec3 col = texture2D(uTex, vUV).rgb;
  float fog = smoothstep(1300.0, 2600.0, vDist) * 0.5;
  col = mix(col, vec3(0.035, 0.085, 0.095), fog);
  gl_FragColor = vec4(col, 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('3D shader compile failed: ' + log);
  }
  return sh;
}

function linkProgram(gl, vsSrc, fsSrc, attribs, uniforms) {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error('3D program link failed: ' + gl.getProgramInfoLog(prog));
  }
  const out = { prog, a: {}, u: {} };
  for (const name of attribs) out.a[name] = gl.getAttribLocation(prog, name);
  for (const name of uniforms) out.u[name] = gl.getUniformLocation(prog, name);
  return out;
}

export class Renderer3D {
  constructor(canvas, terrain, world) {
    if (!canvas) throw new Error('3D canvas missing');
    const opts = { antialias: true, alpha: false, depth: true };
    const gl = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts);
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    this.canvas = canvas;
    this.world = world;
    this.isGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    this.w = 0; this.h = 0; this.dpr = 1;
    this.dprCap = 1.5; this.dprScale = 1; this.quality = 'high';
    this._proj = new Float32Array(16);
    this._view = new Float32Array(16);
    this._vp = new Float32Array(16);
    this._invVP = new Float32Array(16);
    this._camReady = false;
    this.dyn = new MeshBuilder(200000);
    this.fx = new MeshBuilder(8000);

    this.flat = linkProgram(gl, FLAT_VS, FLAT_FS, ['aPos', 'aNormal', 'aColor'], ['uVP', 'uCamPos', 'uLightDir']);
    this.texProg = linkProgram(gl, TEX_VS, TEX_FS, ['aPos', 'aUV'], ['uVP', 'uCamPos', 'uTex']);

    // Terrain texture (the same baked map the 2D view uses).
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, terrain);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (this.isGL2) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }

    // Terrain ground quad: world (0..size) on the X/Z plane at Y = 0.
    const S = world.size || 3600;
    this.terrainVerts = new Float32Array([
      0, 0, 0, 0, 0,
      0, 0, S, 0, 1,
      S, 0, S, 1, 1,
      0, 0, 0, 0, 0,
      S, 0, S, 1, 1,
      S, 0, 0, 1, 0,
    ]);
    this.terrainVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.terrainVerts, gl.STATIC_DRAW);

    // Static world mesh.
    const stat = buildStaticWorld(world);
    this.staticVerts = stat.n;
    this.staticVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.staticVbo);
    gl.bufferData(gl.ARRAY_BUFFER, stat.data.subarray(0, stat.n), gl.STATIC_DRAW);

    // Dynamic buffer (uploaded every frame).
    this.dynVbo = gl.createBuffer();
    this.dynCap = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dynVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.dyn.data.byteLength, gl.DYNAMIC_DRAW);
    this.dynCap = this.dyn.data.byteLength;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  resize(w, h) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    const base = Math.min(this.dprCap, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    this.dpr = Math.max(0.5, base * this.dprScale);
    const cw = Math.max(1, Math.round(this.w * this.dpr));
    const ch = Math.max(1, Math.round(this.h * this.dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
  }

  /**
   * Aim direction in world space for a mouse position on screen, mapped onto
   * the ground plane at torso height. Returns { x, y, active }.
   */
  screenAim(clientX, clientY, px, pz) {
    if (!this._camReady) return { x: 0, y: -1, active: true };
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: -1, active: true };
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const m = this._invVP;
    const unproject = (z) => {
      const w = m[3] * nx + m[7] * ny + m[11] * z + m[15] || 1;
      return [
        (m[0] * nx + m[4] * ny + m[8] * z + m[12]) / w,
        (m[1] * nx + m[5] * ny + m[9] * z + m[13]) / w,
        (m[2] * nx + m[6] * ny + m[10] * z + m[14]) / w,
      ];
    };
    const o = unproject(-1);
    const f = unproject(1);
    const dy = f[1] - o[1];
    if (Math.abs(dy) < 1e-5) return { x: 0, y: -1, active: true };
    const t = (26 - o[1]) / dy;
    if (!(t > 0)) return { x: 0, y: -1, active: true };
    const hx = o[0] + (f[0] - o[0]) * t;
    const hz = o[2] + (f[2] - o[2]) * t;
    const vx = hx - px, vz = hz - pz;
    const len = Math.hypot(vx, vz);
    if (len < 1e-3) return { x: 0, y: -1, active: true };
    return { x: vx / len, y: vz / len, active: true };
  }

  render(game, time) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.025, 0.075, 0.09, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!game || !game.player) return;
    const w = this.w || this.canvas.width || 1280;
    const h = this.h || this.canvas.height || 720;
    if (!this.w) this.resize(w, h);

    // ---- camera: north-up tilted chase camera --------------------------------
    const p = game.player;
    const cam = game.camera || { shake: 0 };
    const aspect = Math.max(0.35, w / h);
    const dropMode = game.phase === 'drop';
    const dropT = game._dropT || 0;
    const alt = dropMode ? Math.pow(1 - dropT, 2) * 420 : 0;
    const fov = (p.ads ? 42 : 54) * Math.PI / 180;
    const dist = 720 * Math.max(1, 0.95 / aspect) * (p.ads ? 0.94 : 1);
    const pitch = 57 * Math.PI / 180;
    const tx = p.x, ty = 26 + alt * 0.55, tz = p.y - 36;
    const shake = cam.shake || 0;
    let shx = 0, shy = 0, shz = 0;
    if (shake > 0.01) {
      shx = (Math.random() - 0.5) * shake * 18;
      shy = (Math.random() - 0.5) * shake * 12;
      shz = (Math.random() - 0.5) * shake * 18;
    }
    const eyeX = tx + shx;
    const eyeY = ty + dist * Math.sin(pitch);
    const eyeZ = tz + dist * Math.cos(pitch);
    const proj = this._proj, view = this._view, vp = this._vp;
    perspective(proj, fov, aspect, 10, 6500);
    lookAt(view, eyeX, eyeY + shy, eyeZ, tx, ty, tz, 0, 1, 0);
    multiply(vp, proj, view);
    invert(this._invVP, vp);
    this._camReady = true;

    // ---- terrain -------------------------------------------------------------
    {
      const tp = this.texProg;
      gl.useProgram(tp.prog);
      gl.uniformMatrix4fv(tp.u.uVP, false, vp);
      gl.uniform3f(tp.u.uCamPos, eyeX, eyeY, eyeZ);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.uniform1i(tp.u.uTex, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainVbo);
      gl.enableVertexAttribArray(tp.a.aPos);
      gl.vertexAttribPointer(tp.a.aPos, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(tp.a.aUV);
      gl.vertexAttribPointer(tp.a.aUV, 2, gl.FLOAT, false, 20, 12);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // ---- static world --------------------------------------------------------
    const fp = this.flat;
    gl.useProgram(fp.prog);
    gl.uniformMatrix4fv(fp.u.uVP, false, vp);
    gl.uniform3f(fp.u.uCamPos, eyeX, eyeY, eyeZ);
    gl.uniform3f(fp.u.uLightDir, LIGHT[0], LIGHT[1], LIGHT[2]);
    const bindFlat = (vbo) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(fp.a.aPos);
      gl.vertexAttribPointer(fp.a.aPos, 3, gl.FLOAT, false, VERT_FLOATS * 4, 0);
      gl.enableVertexAttribArray(fp.a.aNormal);
      gl.vertexAttribPointer(fp.a.aNormal, 3, gl.FLOAT, false, VERT_FLOATS * 4, 12);
      gl.enableVertexAttribArray(fp.a.aColor);
      gl.vertexAttribPointer(fp.a.aColor, 4, gl.FLOAT, false, VERT_FLOATS * 4, 24);
    };
    bindFlat(this.staticVbo);
    gl.drawArrays(gl.TRIANGLES, 0, this.staticVerts / VERT_FLOATS);

    // ---- dynamic scene -------------------------------------------------------
    const dyn = this.dyn;
    dyn.reset();
    const px = p.x, pz = p.y;
    const near = (x, z, pad) => Math.abs(x - px) < 900 + pad && Math.abs(z - pz) < 1020 + pad;

    drawLoot(dyn, game, time, near);
    drawAirdrop(dyn, game, time, near);

    for (const e of game.entities) {
      if (!e.alive || !near(e.x, e.y, 60)) continue;
      if (e.isPlayer) {
        if (!dropMode) drawOperator(dyn, e, time, 0, false);
      } else {
        drawOperator(dyn, e, time, 0, false);
      }
    }
    if (dropMode) {
      drawParachute(dyn, p.x, p.y, alt);
      drawOperator(dyn, p, time, alt, false);
    }

    const gh = game.opponentGhost;
    if (gh && gh.x != null && gh.at && Date.now() - gh.at <= 8000 && gh.alive && near(gh.x, gh.y, 80)) {
      const ge = {
        x: gh.x, y: gh.y, angle: Math.atan2(p.y - gh.y, p.x - gh.x), moving: false, speed: 0,
        id: 9, color: '#2a7c8c', accent: '#5fe6ff', isPlayer: false, muzzle: 0,
        weapons: null, weapon: null, active: 0,
      };
      drawOperator(dyn, ge, time, 0, true);
    }

    drawBullets(dyn, game, near);

    bindFlat(this.dynVbo);
    if (dyn.n * 4 > this.dynCap) {
      gl.bufferData(gl.ARRAY_BUFFER, dyn.data.byteLength, gl.DYNAMIC_DRAW);
      this.dynCap = dyn.data.byteLength;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, dyn.data.subarray(0, dyn.n));
    gl.drawArrays(gl.TRIANGLES, 0, dyn.n / VERT_FLOATS);

    // ---- transparent FX: zone rings + energy wall ----------------------------
    const fx = this.fx;
    fx.reset();
    const z = game.zone;
    const segs = this.quality === 'low' ? 56 : 96;
    fx.ring(z.center.x, z.center.y, z.radius, z.radius + 2800, 0.6, segs, [0.04, 0.16, 0.32, 0.3]);
    if (z.next) {
      fx.ring(z.next.x, z.next.y, z.next.radius - 3, z.next.radius + 3, 1.4, segs, [0.96, 0.97, 0.93, 0.6]);
    }
    const wallTop = z.state === 'shrinking' ? 0.3 : 0.22;
    fx.band(z.center.x, z.center.y, z.radius, 0, 150, segs, [0.55, 0.9, 1, 0.03], [0.55, 0.9, 1, wallTop]);
    fx.ring(z.center.x, z.center.y, z.radius - 4, z.radius + 4, 1.2, segs,
      z.state === 'shrinking' ? [0.55, 0.92, 1, 0.85] : [0.85, 1, 0.5, 0.8]);

    if (fx.n > 0) {
      gl.depthMask(false);
      bindFlat(this.dynVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fx.data.subarray(0, fx.n));
      gl.drawArrays(gl.TRIANGLES, 0, fx.n / VERT_FLOATS);
      gl.depthMask(true);
    }
  }
}
