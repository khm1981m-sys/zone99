// ---------------------------------------------------------------------------
// ZONE//99 — optional 3D view. Renders the same match as a lit, detailed
// low-poly third-person scene with raw WebGL (no extra dependencies).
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
const SHADOW_Y = 0.12;

// Sun direction (from the ground toward the sun): north-west, low afternoon sun.
const LIGHT = (() => {
  const x = -0.45, y = 0.80, z = -0.42;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
})();
// Ground-plane projection offsets for a point at height y.
const SH_X = -LIGHT[0] / LIGHT[1];
const SH_Z = -LIGHT[2] / LIGHT[1];

const FOG_COLOR = [0.30, 0.41, 0.42];
const SUN_COLOR = [1.05, 0.88, 0.66];
const SKY_AMB = [0.30, 0.45, 0.52];
const GROUND_AMB = [0.20, 0.18, 0.15];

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
function shade(col, f, alpha) {
  return [Math.min(1, col[0] * f), Math.min(1, col[1] * f), Math.min(1, col[2] * f), alpha == null ? col[3] : alpha];
}
function mixCol(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}
function hash1(n) {
  const s = Math.sin(n * 12.9898 + 4.1414) * 43758.5453;
  return s - Math.floor(s);
}
function norm3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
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
// Mesh builder: grows a float buffer of coloured, flat-normal triangles.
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

  // Triangle with a flat normal computed from its corners.
  tri(a, b, c, ca, cb = ca, cc = ca) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.ensure(3 * VERT_FLOATS);
    this.v(a[0], a[1], a[2], nx, ny, nz, ca);
    this.v(b[0], b[1], b[2], nx, ny, nz, cb);
    this.v(c[0], c[1], c[2], nx, ny, nz, cc);
  }

  quad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, col) {
    this.ensure(6 * VERT_FLOATS);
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

  // Oriented box: centre (cx, cy, cz) in the yawed local frame, with an extra
  // pitch rotation around the local X (right) axis. Positive pitch leans the
  // top forward and swings a downward limb forward.
  orientedBox(base, ex, ez, c, s, cx, cy, cz, pitch, hx, hy, hz, col, topCol = col) {
    this.ensure(36 * VERT_FLOATS);
    const rx = -s, rz = c, fx = c, fz = s;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const Cx = ex + rx * cx + fx * cz, Cy = base + cy, Cz = ez + rz * cx + fz * cz;
    const axx = rx * hx, axz = rz * hx;
    const ayx = fx * (-sp) * hy, ayy = cp * hy, ayz = fz * (-sp) * hy;
    const azx = fx * sp * hz, azy = cp * hz, azz = fz * sp * hz;
    const P = (sa, sb, sc) => [
      Cx + sa * axx + sb * ayx + sc * azx,
      Cy + sa * 0 + sb * ayy + sc * azy,
      Cz + sa * axz + sb * ayz + sc * azz,
    ];
    const c000 = P(-1, -1, -1), c100 = P(1, -1, -1), c010 = P(-1, 1, -1), c110 = P(1, 1, -1);
    const c001 = P(-1, -1, 1), c101 = P(1, -1, 1), c011 = P(-1, 1, 1), c111 = P(1, 1, 1);
    const nAy = norm3(ayx, ayy, ayz), nAx = norm3(axx, 0, axz), nAz = norm3(azx, azy, azz);
    this.quad(c010[0], c010[1], c010[2], c110[0], c110[1], c110[2], c111[0], c111[1], c111[2], c011[0], c011[1], c011[2], nAy[0], nAy[1], nAy[2], topCol);
    this.quad(c000[0], c000[1], c000[2], c001[0], c001[1], c001[2], c101[0], c101[1], c101[2], c100[0], c100[1], c100[2], -nAy[0], -nAy[1], -nAy[2], col);
    this.quad(c000[0], c000[1], c000[2], c010[0], c010[1], c010[2], c011[0], c011[1], c011[2], c001[0], c001[1], c001[2], -nAx[0], -nAx[1], -nAx[2], col);
    this.quad(c100[0], c100[1], c100[2], c101[0], c101[1], c101[2], c111[0], c111[1], c111[2], c110[0], c110[1], c110[2], nAx[0], nAx[1], nAx[2], col);
    this.quad(c000[0], c000[1], c000[2], c100[0], c100[1], c100[2], c110[0], c110[1], c110[2], c010[0], c010[1], c010[2], -nAz[0], -nAz[1], -nAz[2], col);
    this.quad(c001[0], c001[1], c001[2], c011[0], c011[1], c011[2], c111[0], c111[1], c111[2], c101[0], c101[1], c101[2], nAz[0], nAz[1], nAz[2], col);
  }

  // Tapered round segment between two world points (arms, legs, barrels).
  // r0 = radius at point a, r1 = radius at point b. Optional end caps.
  segment(a, b, r0, r1, segs, colA, colB, capCol = null) {
    this.ensure((segs * 6 + (capCol ? segs * 6 : 0)) * VERT_FLOATS);
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const L = Math.hypot(dx, dy, dz) || 1;
    const Dx = dx / L, Dy = dy / L, Dz = dz / L;
    let ux, uy, uz;
    if (Math.abs(Dy) < 0.9) { ux = -Dz; uy = 0; uz = Dx; }
    else { ux = 0; uy = Dz; uz = -Dy; }
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const vx = Dy * uz - Dz * uy, vy = Dz * ux - Dx * uz, vz = Dx * uy - Dy * ux;
    const ring = (c, r, ang) => {
      const ca = Math.cos(ang) * r, sa = Math.sin(ang) * r;
      return [c[0] + ux * ca + vx * sa, c[1] + uy * ca + vy * sa, c[2] + uz * ca + vz * sa];
    };
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
      const p00 = ring(a, r0, a0), p01 = ring(a, r0, a1);
      const p10 = ring(b, r1, a0), p11 = ring(b, r1, a1);
      const am = (a0 + a1) / 2;
      const ca = Math.cos(am), sa = Math.sin(am);
      const out = [ux * ca + vx * sa, uy * ca + vy * sa, uz * ca + vz * sa];
      const emit = (A, B, C, cA, cB, cC) => {
        const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2];
        const e2x = C[0] - A[0], e2y = C[1] - A[1], e2z = C[2] - A[2];
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        if (nx * out[0] + ny * out[1] + nz * out[2] < 0) this.tri(A, C, B, cA, cC, cB);
        else this.tri(A, B, C, cA, cB, cC);
      };
      emit(p00, p01, p10, colA, colA, colB);
      emit(p01, p11, p10, colA, colB, colB);
    }
    if (capCol) {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        this.tri(a, ring(a, r0, a0), ring(a, r0, a1), capCol);
        this.tri(b, ring(b, r1, a1), ring(b, r1, a0), capCol);
      }
    }
  }

  // Vertical tapered cylinder in the yawed/pitched local frame with elliptical
  // depth (zScale). Good for torso, belt, neck and helmet rims.
  orientedCyl(base, ex, ez, c, s, cx, cy, cz, pitch, half, rBot, rTop, zScale, segs, colBot, colTop = colBot, capCol = null) {
    this.ensure((segs * 6 + (capCol ? segs * 6 : 0)) * VERT_FLOATS);
    const rx0 = -s, rz0 = c, fx = c, fz = s;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const Cx = ex + rx0 * cx + fx * cz, Cy = base + cy, Cz = ez + rz0 * cx + fz * cz;
    const AX = [rx0, 0, rz0];
    const AY = [fx * -sp, cp, fz * -sp];
    const AZ = [fx * sp, cp, fz * sp];
    const P = (a, r, y) => {
      const ca = Math.cos(a) * r, sa = Math.sin(a) * r * zScale;
      return [
        Cx + AX[0] * ca + AY[0] * y + AZ[0] * sa,
        Cy + AX[1] * ca + AY[1] * y + AZ[1] * sa,
        Cz + AX[2] * ca + AY[2] * y + AZ[2] * sa,
      ];
    };
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
      const p00 = P(a0, rBot, -half), p01 = P(a1, rBot, -half);
      const p10 = P(a0, rTop, half), p11 = P(a1, rTop, half);
      const am = (a0 + a1) / 2;
      const ca = Math.cos(am), sa = Math.sin(am) * zScale;
      const out = [AX[0] * ca + AZ[0] * sa, AX[1] * ca + AZ[1] * sa, AX[2] * ca + AZ[2] * sa];
      const emit = (A, B, C, cA, cB, cC) => {
        const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2];
        const e2x = C[0] - A[0], e2y = C[1] - A[1], e2z = C[2] - A[2];
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        if (nx * out[0] + ny * out[1] + nz * out[2] < 0) this.tri(A, C, B, cA, cC, cB);
        else this.tri(A, B, C, cA, cB, cC);
      };
      emit(p00, p01, p10, colBot, colBot, colTop);
      emit(p01, p11, p10, colBot, colTop, colTop);
    }
    if (capCol) {
      const top = [Cx + AY[0] * half, Cy + AY[1] * half, Cz + AY[2] * half];
      const bot = [Cx - AY[0] * half, Cy - AY[1] * half, Cz - AY[2] * half];
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        this.tri(top, P(a0, rTop, half), P(a1, rTop, half), capCol);
        this.tri(bot, P(a1, rBot, -half), P(a0, rBot, -half), capCol);
      }
    }
  }

  // Smooth-faceted sphere (or dome when dome=true) in the yawed, pitched local
  // frame of orientedBox. Used for heads, shoulders, pads and helmet shells.
  orientedSphere(base, ex, ez, c, s, cx, cy, cz, pitch, rx, ry, rz, segs, rings, colTop, colBottom, jitter = 0.05, seed = 1, dome = false) {
    this.ensure((segs * rings * 2 + segs * 2) * 3 * VERT_FLOATS);
    const rx0 = -s, rz0 = c, fx = c, fz = s;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const Cx = ex + rx0 * cx + fx * cz, Cy = base + cy, Cz = ez + rz0 * cx + fz * cz;
    const AX = [rx0, 0, rz0];
    const AY = [fx * -sp, cp, fz * -sp];
    const AZ = [fx * sp, cp, fz * sp];
    const span = dome ? Math.PI / 2 : Math.PI;
    const ringCol = [];
    for (let r = 0; r <= rings; r++) ringCol.push(mixCol(colTop, colBottom, Math.pow(r / rings, 0.85)));
    const pt = (r, a) => {
      const phi = (r / rings) * span;
      const sy = Math.cos(phi), sr = Math.sin(phi);
      const lx = Math.cos(a) * sr * rx, ly = sy * ry, lz = Math.sin(a) * sr * rz;
      return [
        Cx + AX[0] * lx + AY[0] * ly + AZ[0] * lz,
        Cy + AX[1] * lx + AY[1] * ly + AZ[1] * lz,
        Cz + AX[2] * lx + AY[2] * ly + AZ[2] * lz,
      ];
    };
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        const j = 1 + (hash1(seed * 7.7 + r * 13.1 + i * 3.3) - 0.5) * 2 * jitter;
        const c0 = shade(ringCol[r], j), c1 = shade(ringCol[r + 1], j);
        const p00 = pt(r, a0), p01 = pt(r, a1), p10 = pt(r + 1, a0), p11 = pt(r + 1, a1);
        if (r === 0) {
          this.tri(p00, p11, p10, c0, c1, c1);
        } else {
          this.tri(p00, p01, p10, c0, c0, c1);
          this.tri(p01, p11, p10, c0, c1, c1);
        }
      }
    }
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

  // Tapered vertical prism (trunk, cone, canopy layer). Optional top cap.
  prismY(cx, cz, r0, r1, y0, y1, segs, col0, col1, capCol = null, rot = 0) {
    this.ensure(segs * 6 * VERT_FLOATS + segs * 3 * VERT_FLOATS);
    for (let i = 0; i < segs; i++) {
      const a0 = rot + (i / segs) * TAU, a1 = rot + ((i + 1) / segs) * TAU;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p0 = [cx + c0 * r0, y0, cz + s0 * r0];
      const p1 = [cx + c1 * r0, y0, cz + s1 * r0];
      const p2 = [cx + c1 * r1, y1, cz + s1 * r1];
      const p3 = [cx + c0 * r1, y1, cz + s0 * r1];
      if (r1 > 0.01) {
        this.tri(p0, p2, p1, col0, col1, col0);
        this.tri(p0, p3, p2, col0, col1, col1);
      } else {
        this.tri(p0, [cx, y1, cz], p1, col0, col1, col0);
      }
      if (capCol && r1 > 0.01) {
        this.tri([cx, y1, cz], p2, p3, capCol, capCol, capCol);
      }
    }
  }

  // Horizontal cylinder (wheels): axis 'x' or 'z'.
  prismAxis(cx, cy, cz, r, halfLen, axis, segs, colSide, colCap = null, colSide2 = colSide) {
    this.ensure(segs * 12 * VERT_FLOATS);
    const pt = (a, sgn) => (axis === 'x'
      ? [cx + sgn * halfLen, cy + Math.cos(a) * r, cz + Math.sin(a) * r]
      : [cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz + sgn * halfLen]);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
      const p0 = pt(a0, -1), p1 = pt(a1, -1), q0 = pt(a0, 1), q1 = pt(a1, 1);
      this.tri(p0, q1, q0, colSide, colSide2, colSide2);
      this.tri(p0, p1, q1, colSide, colSide, colSide2);
      if (colCap) {
        const cNeg = axis === 'x' ? [cx - halfLen, cy, cz] : [cx, cy, cz - halfLen];
        const cPos = axis === 'x' ? [cx + halfLen, cy, cz] : [cx, cy, cz + halfLen];
        this.tri(cNeg, p1, p0, colCap, colCap, colCap);
        this.tri(cPos, q0, q1, colCap, colCap, colCap);
      }
    }
  }

  // Faceted low-poly ellipsoid with vertical colour gradient and slight
  // per-face brightness variation for a hand-made look.
  sphereLow(cx, cy, cz, rx, ry, rz, segs, rings, colTop, colBottom, jitter = 0.06, seed = 1) {
    this.ensure((segs * rings * 2 + segs * 2) * 3 * VERT_FLOATS);
    const ringCol = [];
    for (let r = 0; r <= rings; r++) {
      const t = Math.pow(r / rings, 0.85);
      ringCol.push(mixCol(colTop, colBottom, t));
    }
    const pt = (r, a) => {
      const phi = (r / rings) * Math.PI;
      const sy = Math.cos(phi), sr = Math.sin(phi);
      return [cx + Math.cos(a) * sr * rx, cy + sy * ry, cz + Math.sin(a) * sr * rz];
    };
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        const j = 1 + (hash1(seed * 7.7 + r * 13.1 + i * 3.3) - 0.5) * 2 * jitter;
        const c0 = shade(ringCol[r], j), c1 = shade(ringCol[r + 1], j);
        const p00 = pt(r, a0), p01 = pt(r, a1), p10 = pt(r + 1, a0), p11 = pt(r + 1, a1);
        if (r === 0) {
          this.tri(p00, p11, p10, c0, c1, c1);
        } else if (r === rings - 1) {
          this.tri(p00, p01, p10, c0, c0, c1);
        } else {
          this.tri(p00, p01, p10, c0, c0, c1);
          this.tri(p01, p11, p10, c0, c1, c1);
        }
      }
    }
  }

  // Open dome (parachute canopy): upper half of an ellipsoid with stripes.
  domeLow(cx, cy, cz, rx, ry, rz, segs, rings, colA, colB, jitter = 0.04, seed = 2) {
    this.ensure((segs * rings * 2) * 3 * VERT_FLOATS);
    const pt = (r, a) => {
      const phi = (r / rings) * (Math.PI / 2);
      const sy = Math.cos(phi), sr = Math.sin(phi);
      return [cx + Math.cos(a) * sr * rx, cy + sy * ry, cz + Math.sin(a) * sr * rz];
    };
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        const j = 1 + (hash1(seed * 5.1 + r * 9.7 + i * 2.3) - 0.5) * 2 * jitter;
        const base = shade(i % 2 ? colA : colB, j);
        const cTop = shade(base, 1.12), cLow = shade(base, 0.86);
        const p00 = pt(r, a0), p01 = pt(r, a1), p10 = pt(r + 1, a0), p11 = pt(r + 1, a1);
        if (r === 0) {
          this.tri(p00, p11, p10, cTop, cLow, cLow);
        } else {
          this.tri(p00, p01, p10, cTop, cTop, cLow);
          this.tri(p01, p11, p10, cTop, cLow, cLow);
        }
      }
    }
  }
}

// Shadow-only builder: every vertex is projected along the sun direction onto
// the ground plane, so any model can cast a shadow by drawing it here.
class ShadowBuilder extends MeshBuilder {
  constructor(floats = 20000) { super(floats); }
  v(x, y, z) {
    this.ensure(VERT_FLOATS);
    const d = this.data; const i = this.n;
    d[i] = x + SH_X * y; d[i + 1] = SHADOW_Y; d[i + 2] = z + SH_Z * y;
    d[i + 3] = 0; d[i + 4] = 1; d[i + 5] = 0;
    d[i + 6] = 0; d[i + 7] = 0; d[i + 8] = 0; d[i + 9] = 1;
    this.n = i + VERT_FLOATS;
  }
}

// ---------------------------------------------------------------------------
// Static world → 3D mesh (built once)
// ---------------------------------------------------------------------------
function buildStaticWorld(world) {
  const b = new MeshBuilder(1400000);

  // Open sea around the island (not part of the ground shadow projection).
  b.box(-1800, -12, -1800, 5600, -4, 5600, rgb('#08262f'), rgb('#0e3944'));
  b.shadowStart = b.n;

  // Buildings: floor + walls with plinth, body and top trim.
  for (const bld of world.buildings) {
    const st = BUILDING_STYLES[bld.type] || BUILDING_STYLES.house;
    b.box(bld.x, 0.05, bld.y, bld.x + bld.w, 1.6, bld.y + bld.h, tint(st.floorA, 0.72), rgb(st.floorB));
    const trim = rgb(st.accent || '#b8583c');
    for (const w of bld.walls) {
      // plinth
      b.box(w.x - 1.6, 0, w.y - 1.6, w.x + w.w + 1.6, 7, w.y + w.h + 1.6, tint(st.wallDark, 0.92));
      // wall body (slightly lighter toward the top via two bands)
      b.box(w.x, 6, w.y, w.x + w.w, WALL_H * 0.55, w.y + w.h, tint(st.wall, 0.94));
      b.box(w.x, WALL_H * 0.55, w.y, w.x + w.w, WALL_H, w.y + w.h, rgb(st.wall), tint(st.wall, 1.08));
      // top cap trim
      b.box(w.x - 2.2, WALL_H, w.y - 2.2, w.x + w.w + 2.2, WALL_H + 5, w.y + w.h + 2.2, rgb(st.wallTop), tint(st.wallTop, 1.06));
      // accent stripe on long wall runs
      const longX = w.w >= w.h;
      const len = Math.max(w.w, w.h);
      if (len > 110) {
        if (longX) b.box(w.x + 8, WALL_H - 15, w.y - 1.1, w.x + w.w - 8, WALL_H - 10, w.y + w.h + 1.1, trim);
        else b.box(w.x - 1.1, WALL_H - 15, w.y + 8, w.x + w.w + 1.1, WALL_H - 10, w.y + w.h - 8, trim);
      }
    }
  }

  // Props.
  for (const pr of world.props) {
    const alongX = pr.w >= pr.h;
    const L = alongX ? pr.w : pr.h;
    const W = alongX ? pr.h : pr.w;
    const bx = pr.x, bz = pr.y;
    // local box: a = along length, b = across width
    const lb = (a0, b0, a1, b1, y0, y1, col, top = col) => {
      if (alongX) b.box(bx + a0, y0, bz + b0, bx + a1, y1, bz + b1, col, top);
      else b.box(bx + b0, y0, bz + a0, bx + b1, y1, bz + a1, col, top);
    };

    if (pr.kind === 'container') {
      const H = 64;
      const hex = pr.color || '#b95a34';
      const body = rgb(hex), dark = tint(hex, 0.62), light = tint(hex, 1.17);
      lb(0, 0, L, W, 3, H, body, light);
      // rails + skids
      lb(0, -1.4, L, 1.8, H - 4, H + 2, light);
      lb(0, W - 1.8, L, W + 1.4, H - 4, H + 2, light);
      lb(0, -1.2, L, 1.6, 0, 5, dark);
      lb(0, W - 1.6, L, W + 1.2, 0, 5, dark);
      // corner posts
      for (const [a, bb] of [[-1.6, -1.6], [L - 3, -1.6], [-1.6, W - 1.6], [L - 3, W - 1.6]]) {
        lb(a, bb, a + 4.6, bb + 4.6, 0, H + 3, dark, light);
      }
      // corrugated ribs on both long sides
      const n = Math.max(5, Math.round(L / 11));
      for (let i = 1; i < n; i++) {
        const a = (L * i) / n - 1.5;
        lb(a, -1.7, a + 3, 0.8, 8, H - 6, dark);
        lb(a, W - 0.8, a + 3, W + 1.7, 8, H - 6, dark);
      }
    } else if (pr.kind === 'crates') {
      const hex = '#a47a45';
      const wood = rgb(hex), light = tint(hex, 1.2), dark = tint(hex, 0.68);
      // main stack: two crates side by side along the long axis
      lb(0, 0, L * 0.52 - 2, W, 0.6, 30, wood, light);
      lb(L * 0.52 + 2, 0, L, W, 0.6, 24, shade(wood, 0.9), light);
      // slats + lids
      lb(2, 1.5, L * 0.52 - 4, W - 1.5, 30, 32.4, light);
      lb(L * 0.52 + 4, 1.5, L - 2, W - 1.5, 24, 26.4, light);
      lb(L * 0.52 - 2, W * 0.3, L * 0.52 + 2, W * 0.7, 6, 30, dark);
      if (W > 40) {
        // small top crate
        lb(L * 0.12, W * 0.2, L * 0.42, W * 0.8, 32.4, 46, wood, light);
        lb(L * 0.15, W * 0.24, L * 0.39, W * 0.76, 46, 48, dark);
      }
    } else if (pr.kind === 'sandbag') {
      const rows = 3;
      const bagL = 28, bagH = 9.6, bagW = W * 0.56;
      let seed = 5;
      for (let r = 0; r < rows; r++) {
        const y = r * bagH * 0.92;
        const cnt = Math.max(2, Math.round(L / bagL));
        const inset = r === 2 ? 8 : r * 2;
        const span = L - inset * 2;
        for (let i = 0; i < cnt; i++) {
          const a0 = inset + (span * i) / cnt + (r % 2 ? 3 : 0);
          const a1 = a0 + span / cnt - 2.5;
          const jit = 0.9 + hash1(seed++) * 0.22;
          const col = tint(PR_SAND_HEX, 0.86 * jit), topc = tint(PR_SAND_HEX, 1.12 * jit);
          const off = W * 0.5 - bagW * 0.5;
          if (a1 > a0 + 6) lb(a0, off + (hash1(seed) - 0.5) * 3, a1, off + bagW + (hash1(seed) - 0.5) * 3, y + 0.6, y + bagH, col, topc);
        }
      }
    } else if (pr.kind === 'vehicle') {
      const hex = pr.color || '#525a5c';
      const body = rgb(hex), dark = tint(hex, 0.55), light = tint(hex, 1.2);
      const wheelR = 12.5;
      // chassis + body
      lb(2, 2, L - 2, W - 2, 12, 24, dark);
      lb(0, 0, L, W, 22, 40, body, light);
      // hood (front lower) and cabin
      lb(4, 3, L * 0.32, W - 3, 40, 43, shade(body, 0.92), light);
      lb(L * 0.3, 4, L * 0.72, W - 4, 40, 60, body, light);
      // windscreen + rear window
      lb(L * 0.68, 6, L * 0.74, W - 6, 44, 57, tint('#0c181e', 1));
      lb(L * 0.28, 6, L * 0.32, W - 6, 44, 57, tint('#0c181e', 1));
      lb(L * 0.32, 3.5, L * 0.68, 6.5, 45, 56, tint('#0c181e', 1));
      lb(L * 0.32, W - 6.5, L * 0.68, W - 3.5, 45, 56, tint('#0c181e', 1));
      // bumpers + lights
      lb(-2, 1, 2.5, W - 1, 14, 22, dark);
      lb(L - 2.5, 1, L + 2, W - 1, 14, 22, dark);
      lb(L - 1.5, 4, L + 1.2, 13, 26, 33, tint('#ffe9a8', 1));
      lb(L - 1.5, W - 13, L + 1.2, W - 4, 26, 33, tint('#ffe9a8', 1));
      lb(-1.2, 4, 1.5, 13, 26, 33, tint('#d8452f', 1));
      lb(-1.2, W - 13, 1.5, W - 4, 26, 33, tint('#d8452f', 1));
      // wheels
      const wy = wheelR + 3;
      const wpos = [[L * 0.18, -1], [L * 0.82, -1], [L * 0.18, W + 1], [L * 0.82, W + 1]];
      for (const [wa, wb] of wpos) {
        const cxp = alongX ? bx + wa : bx + wb;
        const czp = alongX ? bz + wb : bz + wa;
        const axis = alongX ? 'z' : 'x';
        b.prismAxis(cxp, wy, czp, wheelR, 5.6, axis, 12, tint('#14191a', 1), tint('#0c1011', 1), tint('#1c2324', 1));
        b.prismAxis(cxp, wy, czp, wheelR * 0.5, 6.4, axis, 8, tint('#48555a', 1), tint('#8b999c', 1));
      }
    } else {
      // generic obstacle (wall segment, fence, stall…)
      const hex = pr.color || '#5b8a7a';
      lb(0, 0, L, W, 0.6, 28, rgb(hex), tint(hex, 1.16));
      lb(0, 0, L, W, 28, 32, tint(hex, 1.24));
    }
  }

  // Rocks: clusters of faceted boulders.
  for (const r of world.rocks) {
    const rr = r.r;
    const seed = Math.floor(r.seed || r.x * 13 + r.y * 7) % 1000;
    const top = tint('#a3aa9c', 1.02), bot = tint('#5c635c', 1.0);
    b.sphereLow(r.x, rr * 0.5, r.y, rr * 1.04, rr * 0.86, rr * 0.84, 6, 3, top, bot, 0.09, seed);
    const ox = (hash1(seed + 1) - 0.5) * rr * 1.2, oz = (hash1(seed + 2) - 0.5) * rr * 1.0;
    b.sphereLow(r.x + ox, rr * 0.42, r.y + oz, rr * 0.68, rr * 0.66, rr * 0.62, 6, 3, tint('#9aa293', 1.04), tint('#545b54', 1), 0.1, seed + 11);
    if (rr > 20) {
      const ox2 = (hash1(seed + 3) - 0.5) * rr * 1.6, oz2 = (hash1(seed + 4) - 0.5) * rr * 1.4;
      b.sphereLow(r.x + ox2, rr * 0.34, r.y + oz2, rr * 0.5, rr * 0.5, rr * 0.48, 5, 3, tint('#8e9688', 1.05), tint('#4d544e', 1), 0.1, seed + 23);
    }
  }

  // Trees: tapered trunk + layered low-poly canopy (two silhouettes).
  for (const t of world.trees) {
    const tone = TREE_TONES[t.tone % TREE_TONES.length];
    const r = t.r;
    const seed = Math.floor((t.seed || 1) * 100);
    const style = ((t.tone || 0) + seed) % 3;
    // trunk
    b.prismY(t.x, t.y, 8.2, 5, 0, 50, 6, tint('#4d3a28', 1), tint('#6a5238', 1.08), null, seed * 0.7);
    // root flare
    b.prismY(t.x, t.y, 11, 8.2, 0, 9, 6, tint('#453323', 1), tint('#5a4530', 1), null, seed * 0.7);
    if (style === 0) {
      // layered conifer cones
      const c0 = tint(tone[0], 1.35), c1 = tint(tone[1], 1.42), c2 = tint(tone[2], 1.5);
      b.prismY(t.x, t.y, r * 1.02, r * 0.24, 44, 90, 8, c0, c1, null, seed);
      b.prismY(t.x, t.y, r * 0.8, r * 0.18, 78, 118, 8, c1, c2, null, seed + 0.4);
      b.prismY(t.x, t.y, r * 0.52, 0.5, 108, 142, 7, tint(tone[2], 1.56), tint(tone[2], 1.7), null, seed + 0.8);
    } else if (style === 1) {
      // broadleaf: stacked faceted blobs
      const o1 = (hash1(seed) - 0.5) * r * 0.3, o2 = (hash1(seed + 3) - 0.5) * r * 0.3;
      b.sphereLow(t.x + o1, 74, t.y + o2, r * 1.05, r * 0.82, r * 1.0, 8, 4, tint(tone[2], 1.52), tint(tone[0], 1.35), 0.1, seed);
      b.sphereLow(t.x - o1 * 0.9, 92, t.y - o2, r * 0.78, r * 0.66, r * 0.76, 7, 4, tint(tone[2], 1.62), tint(tone[1], 1.42), 0.1, seed + 5);
      b.sphereLow(t.x + o2 * 1.2, 60, t.y + o1, r * 0.7, r * 0.5, r * 0.68, 7, 3, tint(tone[1], 1.45), tint(tone[0], 1.3), 0.1, seed + 9);
    } else {
      // mixed: wide cone layers with offset tops
      const c0 = tint(tone[0], 1.32), c1 = tint(tone[1], 1.44), c2 = tint(tone[2], 1.54);
      b.prismY(t.x, t.y, r * 1.0, r * 0.55, 46, 88, 8, c0, c1, c1, seed);
      b.prismY(t.x + r * 0.12, t.y - r * 0.08, r * 0.68, r * 0.2, 84, 128, 7, c1, c2, null, seed + 1.1);
      b.sphereLow(t.x - r * 0.1, 112, t.y + r * 0.08, r * 0.34, r * 0.3, r * 0.34, 6, 3, tint(tone[2], 1.62), tint(tone[1], 1.46), 0.08, seed + 3);
    }
  }

  // Bushes: small faceted clusters.
  for (const bu of world.bushes) {
    const tone = TREE_TONES[bu.tone % TREE_TONES.length];
    const r = bu.r;
    const seed = Math.floor((bu.seed || 1) * 100);
    b.sphereLow(bu.x, r * 0.62, bu.y, r * 1.05, r * 0.82, r * 0.95, 7, 3, tint(tone[2], 1.5), tint(tone[0], 1.34), 0.1, seed);
    const ox = (hash1(seed + 1) - 0.5) * r * 1.3, oz = (hash1(seed + 2) - 0.5) * r * 1.2;
    b.sphereLow(bu.x + ox, r * 0.48, bu.y + oz, r * 0.66, r * 0.56, r * 0.62, 6, 3, tint(tone[2], 1.56), tint(tone[1], 1.4), 0.1, seed + 4);
  }

  return b;
}
const PR_SAND_HEX = '#ab9a70';

// ---------------------------------------------------------------------------
// Dynamic models
// ---------------------------------------------------------------------------
function drawOperator(b, e, time, base, ghost) {
  const angle = e.angle || 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  const spd = e.speed || 0;
  const ph = time * (spd > 275 ? 15 : 11) + (e.id || 0) * 1.9;
  const moving = !!e.moving;
  const amp = moving ? (spd > 275 ? 0.8 : 0.62) : 0.05;
  const sw = Math.sin(ph) * amp;
  const bob = moving ? Math.abs(Math.cos(ph)) * 1.3 : 0;
  const clothHex = ghost ? '#2a7c8c' : (e.color || '#b9ab90');
  const accentHex = ghost ? '#5fe6ff' : (e.accent || '#f2eee1');
  const alpha = ghost ? 0.84 : 1;
  const cloth = tint(clothHex, 1.0, alpha);
  const clothLight = tint(clothHex, 1.16, alpha);
  const clothDark = tint(clothHex, 0.6, alpha);
  const clothMid = tint(clothHex, 0.82, alpha);
  const vest = tint('#1c2925', 1, alpha);
  const vestHi = tint('#32473f', 1, alpha);
  const vestDark = tint('#121b18', 1, alpha);
  const accent = tint(accentHex, 1, alpha);
  const accentHi = tint(accentHex, 1.12, alpha);
  const dark = tint('#1d2522', 1, alpha);
  const darkHi = tint('#33413c', 1, alpha);
  const bootDark = tint('#111716', 1, alpha);
  const gun = tint('#1b2322', 1, alpha);
  const gunMid = tint('#35423f', 1, alpha);
  const gunTop = tint('#5d6c66', 1, alpha);
  const skin = tint('#e3c093', 1, alpha);
  const skinHi = tint('#f3d4aa', 1, alpha);
  const skinLow = tint('#b58a61', 1, alpha);
  const lens = tint('#bfeaff', 1.1, alpha);
  const ex = e.x, ez = e.y;
  const rx = -s, rz = c, fx = c, fz = s; // local right / forward on the ground
  const ty = bob;

  // local helpers: boxes, round tubes between local points, and faceted balls
  const part = (cx, cy, cz, pitch, hx, hy, hz, col, topCol = col) =>
    b.orientedBox(base, ex, ez, c, s, cx, cy, cz, pitch, hx, hy, hz, col, topCol);
  const P = (lx, y, lz) => [ex + rx * lx + fx * lz, base + y, ez + rz * lx + fz * lz];
  const tube = (A, B, rA, rB, segs, colA, colB = colA, cap = null) => {
    const pa = P(A[0], A[1], A[2]), pb = P(B[0], B[1], B[2]);
    b.segment(pa, pb, rA, rB, segs, colA, colB, cap);
  };
  const ball = (cx, cy, cz, sx, sy, sz, segs, rings, colTop, colBot, seed = 1, dome = false) =>
    b.orientedSphere(base, ex, ez, c, s, cx, cy, cz, 0, sx, sy, sz, segs, rings, colTop, colBot, 0.035, seed, dome);
  const cyl = (cx, cy, cz, pitch, half, rBot, rTop, zScale, segs, colBot, colTop = colBot, cap = null) =>
    b.orientedCyl(base, ex, ez, c, s, cx, cy, cz, pitch, half, rBot, rTop, zScale, segs, colBot, colTop, cap);

  // ---- legs: hip → knee → ankle with round limbs, knee pads and boots ---------
  for (const side of [-1, 1]) {
    const p = sw * side;
    const cp = Math.cos(p), sp = Math.sin(p);
    const hipX = side * 6.2;
    const leg = (d) => [hipX, 26.6 + bob - d * cp, d * sp];
    const hip = leg(0), knee = leg(11.6), ankle = leg(21.4);
    tube(hip, knee, 5.9, 4.6, 8, clothDark, clothMid, clothDark);
    // thigh cargo pocket
    part(hipX + side * 4.6, 23.2 + bob, 2.6, 0, 1.7, 3.6, 3.0, clothDark, clothMid);
    // knee pad
    ball(knee[0], knee[1], knee[2] + 0.6, 4.6, 4.3, 4.9, 8, 4, vestHi, vestDark, 2 + side);
    // shin
    tube(knee, ankle, 4.5, 3.4, 8, clothDark, clothMid, clothDark);
    // boot: ankle cuff, foot, sole and toe cap
    tube(leg(20.4), leg(23.0), 4.2, 3.9, 8, bootDark, darkHi, bootDark);
    const foot = leg(23.2);
    part(foot[0], foot[1] + 0.2, foot[2] + 2.4, p, 4.2, 2.9, 7.2, bootDark, darkHi);
    part(foot[0], foot[1] - 1.8, foot[2] + 3.6, p, 4.5, 1.1, 7.8, tint('#0a0e0d', 1, alpha), bootDark);
    part(foot[0], foot[1] + 0.9, foot[2] + 8.6, p, 3.9, 2.0, 1.7, darkHi, darkHi);
  }

  // ---- hips, belt and torso --------------------------------------------------
  ball(0, 30.0 + ty, 0, 10.2, 3.8, 7.2, 12, 4, clothMid, clothDark, 3);
  cyl(0, 33.3 + ty, 0, 0, 1.4, 10.7, 10.7, 0.72, 12, dark, darkHi, dark);
  part(0, 33.3 + ty, 8.0, 0, 2.7, 1.8, 0.9, accent, accentHi); // buckle
  part(-7.5, 33.3 + ty, 5.6, 0, 1.5, 2.1, 1.3, darkHi, darkHi);
  part(7.5, 33.3 + ty, 5.6, 0, 1.5, 2.1, 1.3, darkHi, darkHi);
  // torso: waist → chest with a soft taper
  cyl(0, 39.0 + ty, 0, 0, 5.4, 10.4, 13.2, 0.64, 12, clothMid, cloth, clothMid);
  ball(0, 46.2 + ty, 0, 12.9, 4.2, 8.6, 12, 4, cloth, clothMid, 4);
  // plate carrier / vest wrap
  cyl(0, 40.8 + ty, 0.4, 0, 4.4, 11.5, 13.5, 0.66, 12, vest, vestHi, vest);
  // chest mag pouches + flaps
  for (const px of [-6.8, 0, 6.8]) {
    part(px, 35.8 + ty, 9.9, 0, 2.8, 3.7, 1.7, vestDark, darkHi);
    part(px, 38.9 + ty, 10.0, 0, 3.0, 0.8, 1.5, darkHi, darkHi);
  }
  // chest patch, shoulder straps and radio
  part(0, 43.6 + ty, 9.3, 0, 6.6, 1.7, 1.1, accent, accentHi);
  part(-7.6, 49.2 + ty, 0.4, 0, 2.3, 3.6, 8.4, vest, vestHi);
  part(7.6, 49.2 + ty, 0.4, 0, 2.3, 3.6, 8.4, vest, vestHi);
  part(-9.9, 43.2 + ty, 6.0, 0, 1.3, 3.6, 2.4, vestDark, darkHi);
  part(-10.8, 47.6 + ty, 5.6, 0, 0.6, 4.2, 0.6, dark, darkHi);
  // backpack, bedroll and side pockets
  part(0, 39.4 + ty, -11.8, 0, 8.5, 9.6, 4.5, clothDark, clothMid);
  ball(0, 49.4 + ty, -11.5, 8.4, 2.7, 4.1, 10, 4, clothLight, clothMid, 6);
  part(-8.8, 39.4 + ty, -12.0, 0, 1.1, 9.4, 4.8, dark, darkHi);
  part(8.8, 39.4 + ty, -12.0, 0, 1.1, 9.4, 4.8, dark, darkHi);
  part(0, 42.4 + ty, -12.2, 0, 8.9, 1.2, 4.9, dark, darkHi);
  ball(-8.3, 34.4 + ty, -11.2, 3.3, 3.8, 3.2, 7, 3, clothMid, clothDark, 7);
  ball(8.3, 34.4 + ty, -11.2, 3.3, 3.8, 3.2, 7, 3, clothMid, clothDark, 8);

  // ---- neck, head, face cover, goggles and helmet ----------------------------
  cyl(0, 53.0 + ty, 0.5, 0, 2.6, 4.0, 3.8, 1.0, 9, skinLow, skin, null);
  ball(0, 58.4 + ty, 0.9, 5.3, 5.8, 5.5, 10, 6, skinHi, skinLow, 9);
  // balaclava over the lower face and jaw
  ball(0, 56.0 + ty, 2.6, 5.0, 3.2, 4.5, 10, 4, dark, darkHi, 10);
  part(0, 56.1 + ty, 6.4, 0, 4.1, 1.2, 0.9, dark, darkHi);
  // ear and headset cup
  ball(-5.3, 58.0 + ty, 0.7, 1.3, 1.8, 1.8, 6, 3, skinLow, skinLow, 11);
  ball(5.1, 58.0 + ty, 0.7, 1.5, 2.0, 2.0, 7, 3, darkHi, dark, 12);
  // goggles: frame, dark lens and a bright reflection strip
  part(0, 59.9 + ty, 5.5, 0, 4.7, 1.9, 1.2, dark, darkHi);
  part(0, 59.9 + ty, 6.35, 0, 4.0, 1.3, 0.7, tint('#0b1416', 1, alpha), tint('#16272a', 1, alpha));
  part(0, 60.55 + ty, 6.9, 0, 3.2, 0.32, 0.35, lens, lens);
  part(-4.9, 59.9 + ty, 2.2, 0, 0.7, 0.9, 3.2, accent, accent);
  part(4.9, 59.9 + ty, 2.2, 0, 0.7, 0.9, 3.2, accent, accent);
  // helmet shell (dome), rim, brim, rails, crest, rear guard and lamp mount
  const helmMain = (e.isPlayer && !ghost) ? tint('#d8ff3e', 1, alpha) : ((e.id || 0) % 3 === 0 ? tint(accentHex, 0.92, alpha) : clothDark);
  const helmTop = shade(helmMain, 1.2, alpha), helmDark = shade(helmMain, 0.68, alpha), helmMid = shade(helmMain, 0.88, alpha);
  ball(0, 60.9 + ty, 0.7, 7.3, 6.7, 7.8, 12, 4, helmTop, helmMain, 13, true);
  cyl(0, 61.9 + ty, 0.7, 0, 0.8, 7.85, 7.75, 1.05, 12, helmDark, helmMid, null);
  part(0, 61.0 + ty, 7.4, 0, 6.2, 0.8, 2.8, helmDark, helmTop);
  part(-7.8, 62.6 + ty, 0.8, 0, 0.9, 1.7, 4.0, helmDark, helmMid);
  part(7.8, 62.6 + ty, 0.8, 0, 0.9, 1.7, 4.0, helmDark, helmMid);
  part(0, 67.1 + ty, 0.7, 0, 1.3, 0.8, 6.4, helmMid, helmTop);
  part(0, 59.9 + ty, -7.1, 0, 5.6, 1.2, 2.6, helmDark, helmMid);
  part(0, 62.6 + ty, 7.5, 0, 1.7, 1.6, 1.3, darkHi, darkHi);
  part(0, 62.6 + ty, 8.5, 0, 1.1, 1.1, 0.6, lens, lens);

  // ---- shoulders and arms reaching to the grip --------------------------------
  for (const side of [-1, 1]) {
    const sh = [side * 12.9, 49.0 + ty, 0.4];
    ball(sh[0], sh[1], sh[2], 6.1, 5.4, 6.3, 9, 5, clothMid, cloth, 20 + side);
    part(sh[0] + side * 0.6, sh[1] + 3.0, sh[2], 0, 3.2, 1.4, 5.2, vest, vestHi); // shoulder pad strap
    const elbow = [side * 13.7, 40.9 + ty, 8.6];
    tube([side * 13.0, 48.0 + ty, 1.2], elbow, 4.6, 3.9, 8, cloth, clothMid, clothMid);
    ball(elbow[0], elbow[1], elbow[2], 4.1, 3.9, 4.2, 8, 4, darkHi, dark, 22 + side);
    const wrist = [side * 8.7, 35.4 + ty, 16.8];
    tube(elbow, wrist, 3.8, 3.2, 8, clothDark, clothMid, clothDark);
    // cuff stripe + glove with knuckle guard
    const cuff = [side * 10.6, 37.4 + ty, 13.5];
    ball(cuff[0], cuff[1], cuff[2], 3.6, 3.6, 3.8, 8, 3, accent, accentHi, 24 + side);
    ball(wrist[0], wrist[1] - 0.6, wrist[2] + 0.9, 3.4, 3.2, 3.7, 8, 4, darkHi, dark, 26 + side);
    part(wrist[0], wrist[1] + 0.8, wrist[2] + 2.9, 0, 2.7, 1.2, 1.5, vestDark, darkHi);
  }

  // ---- gun -------------------------------------------------------------------
  const active = e.weapons ? e.weapons[e.active] : e.weapon;
  const defId = active && active.defId ? active.defId : 'pistol';
  const len = Math.max(22, Math.min(64, gunLength(defId) * 0.78));
  const gy = 34.4 + ty;
  part(3.2, gy, 13.5 + len / 2, 0, 2.3, 3.5, len / 2, gun, gunTop);
  part(3.2, gy - 0.3, 11.2, 0, 1.9, 2.8, 3.6, shade(gun, 0.85, alpha), gun);
  part(3.2, gy + 1.5, 13.5 + len + 3.2, 0, 1.1, 1.1, 4.6, gunTop, gunTop);
  part(3.2, gy - 5.2, 15.6, 0, 1.6, 4.4, 2.3, gunTop, gun);
  part(3.2, gy - 4.4, 15.2, 0.38, 1.5, 4.0, 2.1, gunMid, gunMid);
  part(3.2, gy + 4.4, 13.5 + len * 0.42, 0, 1.2, 1.4, 2.4, dark, darkHi);
  part(3.2, gy + 2.2, 13.5 + len * 0.9, 0, 1.8, 1.0, 2.6, accent, accent);
  part(3.2, gy - 1.4, 13.5 + len * 0.62, 0, 1.9, 1.2, 2.8, darkHi, gunTop);
  // muzzle flash: hot core + soft flare
  if (!ghost && e.muzzle > 0) {
    const mz = 13.5 + len + 9;
    part(3.2, gy + 1.5, mz, 0, 3.4, 3.4, 4.2, tint('#fff1c2', 1.7, 0.95));
    part(3.2, gy + 1.5, mz + 2, 0.78, 6.4, 1.6, 1.6, tint('#ffd67a', 1.4, 0.7));
    part(3.2, gy + 1.5, mz + 2, -0.78, 6.4, 1.6, 1.6, tint('#ffd67a', 1.4, 0.7));
  }

  // ---- ground markers + player tag --------------------------------------------
  if (ghost) {
    b.ring(ex, ez, 22, 27, 0.9, 20, rgba('#5fe6ff', 0.6));
    b.ring(ex, ez, 29, 31, 0.9, 20, rgba('#5fe6ff', 0.25));
  } else if (e.isPlayer) {
    b.ring(ex, ez, 23, 28, base + 1.2, 22, rgba('#d8ff3e', 0.6));
    b.ring(ex, ez, 30, 32, base + 1.2, 22, rgba('#d8ff3e', 0.22));
    // forward chevron on the ground
    b.ebox(ex, ez, c, s, base, 0, 0.5, 34, 9, 1.1, 7, accent);
    // floating tag above the helmet
    b.ebox(ex, ez, c, s, base, 0, 73 + Math.sin(time * 3 + (e.id || 0)) * 2, 0, 4.4, 1.4, 4.4, tint('#d8ff3e', 1.6, 0.9));
  }
}

function drawCanopy(b, x, y, z, rx, ry, rz, vertical) {
  if (vertical) {
    // player parachute: rings rather than an ellipsoid look, canopy overhead
    b.domeLow(x, y, z, rx, ry, rz, 12, 3, tint('#ffb52e', 1), tint('#f2eee1', 1), 0.05, 3);
    b.prismY(x, z, rx * 0.12, rx * 0.5, y + ry - 2, y + ry + 1.5, 10, tint('#ffd27a', 1), tint('#ffb52e', 1), tint('#ffd27a', 1));
  } else {
    b.domeLow(x, y, z, rx, ry, rz, 12, 3, tint('#ffb52e', 1), tint('#f2eee1', 1), 0.05, 4);
    b.prismY(x, z, rx * 0.1, rx * 0.46, y + ry - 1, y + ry + 2, 10, tint('#ffd27a', 1), tint('#ffb52e', 1), tint('#ffd27a', 1));
  }
}

function drawParachute(b, x, z, alt, time) {
  const y = alt + 84;
  // shimmering cloth: gentle sway of the canopy
  const sway = Math.sin(time * 1.6) * 3;
  drawCanopy(b, x + sway * 0.4, y, z, 46, 21, 32, true);
  // suspension lines from the canopy rim to the shoulders
  const line = tint('#d9d4c4', 1, 0.85);
  for (const [ox, oz] of [[-30, -18], [30, -18], [-30, 18], [30, 18]]) {
    b.ebox(x, z, 1, 0, alt, ox * 0.32, 54, oz * 0.3, 1.4, 1.4, 1.4, line);
    // thin slanted lines via short segments
    const segs = 3;
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.5) / segs;
      const px = x + sway * 0.4 * t + ox * (1 - t * 0.65);
      const py = alt + 54 + (y - alt - 54) * t;
      const pz = z + oz * (1 - t * 0.65);
      b.box(px - 0.8, py - 4, pz - 0.8, px + 0.8, py + 4, pz + 0.8, line);
    }
  }
}

function drawLoot(b, game, time, near) {
  for (const item of game.loot) {
    if (item.taken || !near(item.x, item.y, 80)) continue;
    const bob = Math.sin(time * 2.2 + item.phase) * 3;
    const x = item.x, z = item.y;
    if (item.type === 'weapon') {
      const rarity = RARITIES[(item.weapon && item.weapon.tier) || 0] || RARITIES[0];
      const col = rgba(rarity.color, 0.96);
      b.ring(x, z, 16, 24, 0.8, 18, rgba(rarity.color, 0.34));
      b.ring(x, z, 26, 28, 0.8, 18, rgba(rarity.color, 0.2));
      b.band(x, z, 19, 0.6, 40 + bob * 2, 10, rgba(rarity.color, 0.16), rgba(rarity.color, 0.0));
      // small floating weapon model
      const ang = time * 0.85 + item.phase;
      const lc = Math.cos(ang), ls = Math.sin(ang);
      const defId = item.weapon && item.weapon.defId ? item.weapon.defId : 'pistol';
      const len = Math.max(20, Math.min(54, gunLength(defId) * 0.64));
      const by = 32 + bob;
      const body = tint('#1d2527', 1), top = tint('#3d4c4a', 1);
      b.ebox(x, z, lc, ls, by, 0, 0, -len * 0.12, 4.6, 6.4, len, body, top);
      b.ebox(x, z, lc, ls, by, 0, 1.2, len * 0.56, 2.0, 2.0, len * 0.5, top, top);
      b.ebox(x, z, lc, ls, by, 0, -5.2, -len * 0.04, 3.0, 6.8, 3.0, top, body);
      b.ebox(x, z, lc, ls, by, 0, 3.6, len * 0.12, 2.6, 1.2, len * 0.52, col, col);
      b.ebox(x, z, lc, ls, by, 0, 5.4, len * 0.2, 1.6, 1.6, 3.0, top, top);
    } else if (item.type === 'ammo') {
      const am = AMMO_TYPES[item.ammoType] || AMMO_TYPES.light;
      const col = rgba(am.color, 0.96);
      const y = 3 + bob;
      b.box(x - 10, y, z - 7, x + 10, y + 10, z + 7, shade(col, 0.8), shade(col, 1.05));
      b.box(x - 10, y + 4, z - 7.4, x + 10, y + 7, z + 7.4, tint('#20282a', 1));
      for (let i = -1; i <= 1; i++) {
        b.box(x + i * 5.6 - 1.3, y + 10, z - 1.3, x + i * 5.6 + 1.3, y + 15, z + 1.3, tint('#ffd27a', 1), tint('#fff0c4', 1.05));
      }
      b.ring(x, z, 11, 16, 0.7, 12, rgba(am.color, 0.32));
    } else if (item.type === 'med') {
      const y = 3 + bob;
      b.box(x - 9, y, z - 8, x + 9, y + 13, z + 8, tint('#e9efe6', 1), tint('#ffffff', 1.02));
      b.box(x - 9.4, y + 9, z - 8.4, x + 9.4, y + 12, z + 8.4, tint('#c9d3c7', 1));
      b.box(x - 5.5, y + 13, z - 1.7, x + 5.5, y + 14.4, z + 1.7, tint('#2f9c62', 1));
      b.box(x - 1.7, y + 13, z - 5.5, x + 1.7, y + 14.4, z + 5.5, tint('#2f9c62', 1));
      b.ring(x, z, 11, 16, 0.7, 12, rgba('#6fe3a1', 0.32));
    } else if (item.type === 'plate') {
      const y = 3 + bob;
      b.box(x - 8.5, y, z - 8.5, x + 8.5, y + 13, z + 8.5, tint('#283b4c', 1), tint('#3f5d76', 1));
      b.box(x - 9, y + 2, z - 5.6, x - 7.6, y + 11, z + 5.6, tint('#6cb8ff', 1));
      b.box(x + 7.6, y + 2, z - 5.6, x + 9, y + 11, z + 5.6, tint('#6cb8ff', 1));
      b.box(x - 5.6, y + 13, z - 1.8, x + 5.6, y + 15, z + 1.8, tint('#4b90d6', 1), tint('#8fd0ff', 1));
      b.ring(x, z, 11, 16, 0.7, 12, rgba('#6cb8ff', 0.34));
    }
  }
}

function drawAirdrop(b, game, time, near) {
  const air = game.airdrop;
  if (!air || !near(air.x, air.y, 320)) return;
  const x = air.x, z = air.y;
  if (!air.opened) {
    const alt = air.landed ? 0 : Math.max(0, air.drop / air.total) * 460;
    const y = alt;
    const crate = tint('#b3732e', 1), crateTop = tint('#e6a13a', 1.05), dark = tint('#5e3f1c', 1);
    // crate body
    b.box(x - 23, y + 2, z - 23, x + 23, y + 34, z + 23, crate, crateTop);
    // straps
    b.box(x - 24, y + 2, z - 6, x + 24, y + 36, z + 6, dark);
    b.box(x - 6, y + 2, z - 24, x + 6, y + 36, z + 24, dark);
    b.box(x - 24, y + 14, z - 24, x + 24, y + 20, z + 24, tint('#ffb52e', 1));
    // corner caps
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      b.box(x + ox * 23 - 3.4, y + 31, z + oz * 23 - 3.4, x + ox * 23 + 3.4, y + 36.4, z + oz * 23 + 3.4, tint('#8b9598', 1), tint('#c3cccd', 1));
    }
    // blinking beacon
    const blink = 0.55 + 0.45 * Math.sin(time * 5.2);
    b.box(x - 3, y + 34, z - 3, x + 3, y + 39, z + 3, tint('#ffd27a', 1.2 + blink * 0.5, 0.65 + blink * 0.35));
    if (!air.landed) {
      // canopy dome + ropes
      const py = y + 92;
      drawCanopy(b, x, py, z, 50, 24, 34, false);
      const line = tint('#e3dcc8', 1, 0.82);
      for (const [ox, oz] of [[-34, -20], [34, -20], [-34, 20], [34, 20]]) {
        const segs = 4;
        for (let i = 0; i < segs; i++) {
          const t = (i + 0.5) / segs;
          const px = x + ox * (1 - t * 0.55);
          const pz = z + oz * (1 - t * 0.55);
          const pyy = py + (y + 34 - py) * t;
          b.box(px - 0.9, pyy - 4.4, pz - 0.9, px + 0.9, pyy + 4.4, pz + 0.9, line);
        }
      }
      b.ring(x, z, 52, 60, 1.1, 22, rgba('#ffb52e', 0.34 + 0.2 * Math.sin(time * 3.2)));
    } else {
      const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
      b.ring(x, z, 36, 48, 0.9, 20, rgba('#ffb52e', 0.25 + pulse * 0.3));
      b.ring(x, z, 52, 56, 0.9, 20, rgba('#ffb52e', 0.14 + pulse * 0.14));
      // smoke flare
      b.band(x, z, 6, 40, 96 + pulse * 18, 8, rgba('#ffb52e', 0.26), rgba('#ffb52e', 0.0));
    }
  } else {
    // opened crate: lid flipped open
    b.box(x - 21, 0, z - 21, x + 21, 10, z + 21, tint('#5c421f', 1), tint('#8a6530', 1));
    b.box(x - 22, 10, z - 22, x + 22, 12.4, z - 14, tint('#6c4e26', 1), tint('#a67a3c', 1));
  }
}

function drawBullets(b, game, near) {
  for (const bl of game.bullets) {
    if (!near(bl.x, bl.y, 120)) continue;
    const st = bl.stats || {};
    const longShot = st.id === 'sniper' || st.id === 'dmr';
    const len = st.id === 'sniper' ? 58 : st.id === 'dmr' ? 48 : st.type === 'shotgun' ? 20 : 34;
    const col = rgba(bl.isPlayer ? '#ffe49a' : '#ff9a68', 0.96);
    const glow = rgba(bl.isPlayer ? '#ffe49a' : '#ff8a5a', 0.2);
    const w = longShot ? 3.2 : 2.4;
    // tail glow + bright core
    b.ebox(bl.x, bl.y, bl.dx, bl.dy, 0, 0, 30, -len * 0.9, w * 2.4, w * 2.4, len * 1.8, glow, glow);
    b.ebox(bl.x, bl.y, bl.dx, bl.dy, 0, 0, 30, -len * 0.45, w, w, len, col, col);
    if (longShot) b.ebox(bl.x, bl.y, bl.dx, bl.dy, 0, 0, 30, -len * 0.95, w * 1.4, w * 1.4, len * 0.5, col, col);
  }
}

// Floating health bar above an enemy's head for a few seconds after the player
// hits them. Bars face the camera (billboard) and sit just above the helmet.
function drawHealthTags(b, game, time, near, camX, camY, camZ, view) {
  const now = game.time || 0;
  const rx = view[0], rz = view[8]; // camera right vector on the ground plane
  for (const e of game.entities) {
    if (e.isPlayer || !e.alive || !near(e.x, e.y, 60)) continue;
    const until = e.showHpUntil || 0;
    if (!(until > now)) continue;
    const hpK = Math.max(0, Math.min(1, (e.hp || 0) / (e.maxHp || 100)));
    const arK = Math.max(0, Math.min(1, (e.armor || 0) / 100));
    const fadeOut = Math.min(1, (until - now) / 0.7);
    const fadeIn = Math.min(1, (now - (e.showHpFrom == null ? now : e.showHpFrom)) / 0.12);
    const alpha = Math.max(0, fadeOut) * Math.max(0, fadeIn);
    if (alpha <= 0.01) continue;
    const fresh = Math.max(0, 1 - (now - (e.lastHitTime == null ? -99 : e.lastHitTime)) / 0.2);
    const cy = 78 + Math.sin(time * 3.4 + (e.id || 0)) * 1.6;
    // Face the camera for the layout; shade with the sun direction so the bar stays bright.
    let fx = camX - e.x, fy = camY - cy, fz = camZ - e.y;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    const lx = LIGHT[0], ly = LIGHT[1], lz = LIGHT[2];
    const hw = 23 + fresh * 3.5;
    const hh = 3.6 + fresh * 0.9;
    const a = (c, k = 1) => [c[0], c[1], c[2], c[3] * alpha * k];
    const pt = (u, v, w) => [e.x + rx * u + fx * w, cy + v + fy * w, e.y + rz * u + fz * w];
    const quad = (u0, v0, u1, v1, w, col) => {
      const A = pt(u0, v0, w), B = pt(u0, v1, w), C = pt(u1, v1, w), D = pt(u1, v0, w);
      b.quad(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2], D[0], D[1], D[2], lx, ly, lz, col);
    };
    // dark backing + light frame + inner track
    quad(-hw - 1.8, -hh - 1.8, hw + 1.8, hh + 1.8, 0.1, a([0.015, 0.025, 0.035, 0.9]));
    quad(-hw - 0.9, -hh - 0.9, hw + 0.9, hh + 0.9, 0.25, a([0.66, 0.74, 0.72, 0.8]));
    quad(-hw, -hh, hw, hh, 0.4, a([0.07, 0.1, 0.11, 0.96]));
    // health fill, anchored to the screen-left end of the bar
    const fillCol = hpK > 0.5 ? [0.42, 1.0, 0.24, 1] : hpK > 0.25 ? [1.0, 0.72, 0.18, 1] : [1.0, 0.26, 0.18, 1];
    if (hpK > 0) {
      const u1 = -hw + hw * 2 * hpK;
      quad(-hw, -hh, u1, hh, 0.55, a(fillCol));
      quad(-hw, hh * 0.2, u1, hh, 0.62, a([1, 1, 1, 0.28]));
    }
    // armor strip under the health bar
    if (e.armor > 0) {
      quad(-hw, -hh - 4.2, hw, -hh - 1.4, 0.1, a([0.015, 0.025, 0.035, 0.85]));
      if (arK > 0) quad(-hw + 0.8, -hh - 3.3, -hw + 0.8 + (hw * 2 - 1.6) * arK, -hh - 2.0, 0.55, a([0.38, 0.7, 1.0, 0.95]));
    }
    // small pointer aimed at the target
    const baseV = -(hh + (e.armor > 0 ? 8.2 : 4.6));
    b.tri(pt(-3.2, baseV, 0.55), pt(3.2, baseV, 0.55), pt(0, baseV - 4.4, 0.55), a(fillCol));
  }
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------
const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif`;

const FLAT_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec4 aColor;
uniform mat4 uVP;
uniform vec3 uCamPos;
varying vec3 vNormal;
varying vec4 vColor;
varying float vDist;
varying vec3 vWorld;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  vNormal = aNormal;
  vColor = aColor;
  vWorld = aPos;
  vDist = distance(aPos, uCamPos);
}`;

const FLAT_FS = `${PRECISION}
varying vec3 vNormal;
varying vec4 vColor;
varying float vDist;
varying vec3 vWorld;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform vec3 uSunCol;
uniform vec3 uSkyAmb;
uniform vec3 uGroundAmb;
uniform vec3 uFogCol;
void main() {
  vec3 n = normalize(vNormal);
  float ndl = dot(n, uLightDir);
  float wrap = clamp((ndl + 0.28) / 1.28, 0.0, 1.0);
  vec3 light = uGroundAmb + uSkyAmb * (0.55 + 0.45 * n.y) + uSunCol * wrap;
  vec3 V = normalize(uCamPos - vWorld);
  vec3 H = normalize(V + uLightDir);
  float spec = pow(max(dot(n, H), 0.0), 36.0) * 0.16 * max(ndl, 0.0);
  float rim = pow(1.0 - max(dot(n, V), 0.0), 2.6) * 0.14;
  vec3 col = vColor.rgb * light + uSunCol * spec + vec3(0.55, 0.82, 0.86) * rim * vColor.rgb;
  col = col / (col + 0.85) * 1.6;
  float fog = smoothstep(420.0, 2300.0, vDist) * 0.86;
  col = mix(col, uFogCol, fog);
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

const TEX_FS = `${PRECISION}
varying vec2 vUV;
varying float vDist;
uniform sampler2D uTex;
uniform vec3 uFogCol;
void main() {
  vec3 col = texture2D(uTex, vUV).rgb;
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.3) * vec3(1.04, 1.02, 0.88);
  float fog = smoothstep(520.0, 2500.0, vDist) * 0.8;
  col = mix(col, uFogCol, fog);
  gl_FragColor = vec4(col, 1.0);
}`;

const SHADOW_VS = `
attribute vec3 aPos;
uniform mat4 uVP;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
}`;

const SHADOW_FS = `${PRECISION}
uniform vec4 uColor;
void main() {
  gl_FragColor = uColor;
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

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------
export class Renderer3D {
  constructor(canvas, terrain, world) {
    if (!canvas) throw new Error('3D canvas missing');
    const opts = { antialias: true, alpha: false, depth: true, stencil: true, powerPreference: 'high-performance' };
    const gl = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts)
      || canvas.getContext('webgl', { antialias: true, alpha: false, depth: true, stencil: true });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    this.canvas = canvas;
    this.world = world;
    this.isGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    this.hasStencil = (gl.getContextAttributes() || {}).stencil !== false;
    this.w = 0; this.h = 0; this.dpr = 1;
    this.dprCap = 2; this.dprScale = 1; this.quality = 'high';
    this._proj = new Float32Array(16);
    this._view = new Float32Array(16);
    this._vp = new Float32Array(16);
    this._invVP = new Float32Array(16);
    this._camReady = false;
    this.dyn = new MeshBuilder(260000);
    this.fx = new MeshBuilder(12000);
    this.shadowDyn = new ShadowBuilder(120000);

    this.flat = linkProgram(gl, FLAT_VS, FLAT_FS, ['aPos', 'aNormal', 'aColor'],
      ['uVP', 'uCamPos', 'uLightDir', 'uSunCol', 'uSkyAmb', 'uGroundAmb', 'uFogCol']);
    this.texProg = linkProgram(gl, TEX_VS, TEX_FS, ['aPos', 'aUV'], ['uVP', 'uCamPos', 'uTex', 'uFogCol']);
    this.shadowProg = linkProgram(gl, SHADOW_VS, SHADOW_FS, ['aPos'], ['uVP', 'uColor']);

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

    // Static world mesh + its ground shadow projection.
    const stat = buildStaticWorld(world);
    this.staticVerts = stat.n;
    this.staticVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.staticVbo);
    gl.bufferData(gl.ARRAY_BUFFER, stat.data.subarray(0, stat.n), gl.STATIC_DRAW);

    const shStat = new ShadowBuilder(stat.n);
    for (let i = stat.shadowStart || 0; i + VERT_FLOATS <= stat.n; i += VERT_FLOATS) {
      shStat.v(stat.data[i], stat.data[i + 1], stat.data[i + 2]);
    }
    this.shadowStaticVerts = shStat.n;
    this.shadowStaticVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowStaticVbo);
    gl.bufferData(gl.ARRAY_BUFFER, shStat.data.subarray(0, shStat.n), gl.STATIC_DRAW);

    // Dynamic buffers (uploaded every frame).
    this.dynVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dynVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.dyn.data.byteLength, gl.DYNAMIC_DRAW);
    this.dynCap = this.dyn.data.byteLength;

    this.shadowDynVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowDynVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.shadowDyn.data.byteLength, gl.DYNAMIC_DRAW);
    this.shadowCap = this.shadowDyn.data.byteLength;

    // Fullscreen triangle for the sky and the shadow overlay.
    this.screenVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.screenVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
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
    const cw = this.canvas.width, chh = this.canvas.height;
    gl.viewport(0, 0, cw, chh);
    gl.clearColor(0.10, 0.20, 0.23, 1);
    gl.stencilMask(0xFF);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (!game || !game.player) return;
    const w = this.w || cw || 1280;
    const h = this.h || chh || 720;
    if (!this.w) this.resize(w, h);
    const low = this.quality === 'low';

    // ---- camera: closer north-up tilted chase camera ---------------------------
    const p = game.player;
    const cam = game.camera || { shake: 0 };
    const aspect = Math.max(0.35, w / h);
    const dropMode = game.phase === 'drop';
    const dropT = game._dropT || 0;
    const alt = dropMode ? Math.pow(1 - dropT, 2) * 420 : 0;
    const fov = (p.ads ? 40 : 52) * Math.PI / 180;
    const dist = 430 * Math.max(1, 0.95 / aspect) * (p.ads ? 0.84 : 1);
    const pitch = 55 * Math.PI / 180;
    const tx = p.x, ty = 30 + alt * 0.55, tz = p.y - 24;
    const shake = cam.shake || 0;
    let shx = 0, shy = 0, shz = 0;
    if (shake > 0.01) {
      shx = (Math.random() - 0.5) * shake * 18;
      shy = (Math.random() - 0.5) * shake * 12;
      shz = (Math.random() - 0.5) * shake * 18;
    }
    const eyeX = tx + shx;
    const eyeY = ty + dist * Math.sin(pitch) + shy;
    const eyeZ = tz + dist * Math.cos(pitch) + shz;
    const proj = this._proj, view = this._view, vp = this._vp;
    perspective(proj, fov, aspect, 6, 6500);
    lookAt(view, eyeX, eyeY, eyeZ, tx, ty, tz, 0, 1, 0);
    multiply(vp, proj, view);
    invert(this._invVP, vp);
    this._camReady = true;

    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.STENCIL_TEST);

    // ---- terrain -------------------------------------------------------------------
    {
      const tp = this.texProg;
      gl.useProgram(tp.prog);
      gl.uniformMatrix4fv(tp.u.uVP, false, vp);
      gl.uniform3f(tp.u.uCamPos, eyeX, eyeY, eyeZ);
      gl.uniform3f(tp.u.uFogCol, FOG_COLOR[0], FOG_COLOR[1], FOG_COLOR[2]);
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

    // ---- flat lighting program -----------------------------------------------------
    const fp = this.flat;
    gl.useProgram(fp.prog);
    gl.uniformMatrix4fv(fp.u.uVP, false, vp);
    gl.uniform3f(fp.u.uCamPos, eyeX, eyeY, eyeZ);
    gl.uniform3f(fp.u.uLightDir, LIGHT[0], LIGHT[1], LIGHT[2]);
    gl.uniform3f(fp.u.uSunCol, SUN_COLOR[0], SUN_COLOR[1], SUN_COLOR[2]);
    gl.uniform3f(fp.u.uSkyAmb, SKY_AMB[0], SKY_AMB[1], SKY_AMB[2]);
    gl.uniform3f(fp.u.uGroundAmb, GROUND_AMB[0], GROUND_AMB[1], GROUND_AMB[2]);
    gl.uniform3f(fp.u.uFogCol, FOG_COLOR[0], FOG_COLOR[1], FOG_COLOR[2]);
    const bindFlat = (vbo) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(fp.a.aPos);
      gl.vertexAttribPointer(fp.a.aPos, 3, gl.FLOAT, false, VERT_FLOATS * 4, 0);
      gl.enableVertexAttribArray(fp.a.aNormal);
      gl.vertexAttribPointer(fp.a.aNormal, 3, gl.FLOAT, false, VERT_FLOATS * 4, 12);
      gl.enableVertexAttribArray(fp.a.aColor);
      gl.vertexAttribPointer(fp.a.aColor, 4, gl.FLOAT, false, VERT_FLOATS * 4, 24);
    };

    // ---- static world ---------------------------------------------------------------
    bindFlat(this.staticVbo);
    gl.drawArrays(gl.TRIANGLES, 0, this.staticVerts / VERT_FLOATS);

    // ---- dynamic scene geometry (built once, drawn after shadows) -------------------
    const dyn = this.dyn;
    dyn.reset();
    const px = p.x, pz = p.y;
    const near = (x, z, pad) => Math.abs(x - px) < 900 + pad && Math.abs(z - pz) < 1020 + pad;
    const nearS = (x, z, pad) => Math.abs(x - px) < 560 + pad && Math.abs(z - pz) < 660 + pad;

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
      drawParachute(dyn, p.x, p.y, alt, time);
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
    drawHealthTags(dyn, game, time, near, eyeX, eyeY, eyeZ, view);

    // ---- shadows: stencil-marked ground projection ---------------------------------------
    if (this.hasStencil) {
      const shDyn = this.shadowDyn;
      shDyn.reset();
      const shadowNear = (x, z, pad) => nearS(x, z, pad);
      drawLoot(shDyn, game, time, shadowNear);
      for (const e of game.entities) {
        if (!e.alive || !shadowNear(e.x, e.y, 60)) continue;
        if (e.isPlayer) {
          if (!dropMode) drawOperator(shDyn, e, time, 0, false);
        } else {
          drawOperator(shDyn, e, time, 0, false);
        }
      }
      if (dropMode) drawOperator(shDyn, p, time, alt, false);
      drawAirdrop(shDyn, game, time, shadowNear);
      if (gh && gh.x != null && gh.at && Date.now() - gh.at <= 8000 && gh.alive && shadowNear(gh.x, gh.y, 80)) {
        const ge = {
          x: gh.x, y: gh.y, angle: Math.atan2(p.y - gh.y, p.x - gh.x), moving: false, speed: 0,
          id: 9, isPlayer: false, muzzle: 0, weapons: null, weapon: null, active: 0,
        };
        drawOperator(shDyn, ge, time, 0, true);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowDynVbo);
      if (shDyn.n * 4 > this.shadowCap) {
        gl.bufferData(gl.ARRAY_BUFFER, shDyn.data.byteLength, gl.DYNAMIC_DRAW);
        this.shadowCap = shDyn.data.byteLength;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, shDyn.data.subarray(0, shDyn.n));

      const sp = this.shadowProg;
      gl.useProgram(sp.prog);
      gl.uniformMatrix4fv(sp.u.uVP, false, vp);
      gl.uniform4f(sp.u.uColor, 0, 0, 0, 0);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilMask(0xFF);
      gl.stencilFunc(gl.ALWAYS, 1, 0xFF);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      gl.disable(gl.BLEND);
      // static shadow mesh
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowStaticVbo);
      gl.enableVertexAttribArray(sp.a.aPos);
      gl.vertexAttribPointer(sp.a.aPos, 3, gl.FLOAT, false, VERT_FLOATS * 4, 0);
      gl.drawArrays(gl.TRIANGLES, 0, this.shadowStaticVerts / VERT_FLOATS);
      // dynamic shadow mesh
      gl.bindBuffer(gl.ARRAY_BUFFER, this.shadowDynVbo);
      gl.vertexAttribPointer(sp.a.aPos, 3, gl.FLOAT, false, VERT_FLOATS * 4, 0);
      gl.drawArrays(gl.TRIANGLES, 0, shDyn.n / VERT_FLOATS);

      // tinted overlay only where the stencil was marked
      gl.colorMask(true, true, true, true);
      gl.disable(gl.DEPTH_TEST);
      gl.stencilFunc(gl.EQUAL, 1, 0xFF);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.enable(gl.BLEND);
      gl.uniform4f(sp.u.uColor, 0.012, 0.035, 0.05, 0.46);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.screenVbo);
      gl.enableVertexAttribArray(sp.a.aPos);
      gl.vertexAttribPointer(sp.a.aPos, 2, gl.FLOAT, false, 8, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // ---- dynamic objects -------------------------------------------------------------
    gl.useProgram(fp.prog);
    gl.uniformMatrix4fv(fp.u.uVP, false, vp);
    gl.uniform3f(fp.u.uCamPos, eyeX, eyeY, eyeZ);
    gl.uniform3f(fp.u.uLightDir, LIGHT[0], LIGHT[1], LIGHT[2]);
    gl.enable(gl.BLEND);
    bindFlat(this.dynVbo);
    if (dyn.n * 4 > this.dynCap) {
      gl.bufferData(gl.ARRAY_BUFFER, dyn.data.byteLength, gl.DYNAMIC_DRAW);
      this.dynCap = dyn.data.byteLength;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, dyn.data.subarray(0, dyn.n));
    gl.drawArrays(gl.TRIANGLES, 0, dyn.n / VERT_FLOATS);

    // ---- transparent FX: zone floor, energy wall, shimmer, rings ------------------------
    const fx = this.fx;
    fx.reset();
    const z = game.zone;
    const segs = low ? 56 : 104;
    fx.ring(z.center.x, z.center.y, z.radius, z.radius + 2800, 0.6, segs, [0.04, 0.16, 0.32, 0.28]);
    if (z.next) {
      fx.ring(z.next.x, z.next.y, z.next.radius - 3, z.next.radius + 3, 1.4, segs, [0.96, 0.97, 0.93, 0.62]);
    }
    const wallTop = z.state === 'shrinking' ? 0.32 : 0.24;
    // soft outer glow + wall body
    fx.band(z.center.x, z.center.y, z.radius + 5, 0, 150, segs, [0.4, 0.8, 1, 0.0], [0.4, 0.8, 1, 0.08]);
    fx.band(z.center.x, z.center.y, z.radius, 0, 155, segs, [0.55, 0.9, 1, 0.035], [0.6, 0.93, 1, wallTop]);
    // vertical energy streaks
    if (!low) {
      const bars = 52;
      for (let i = 0; i < bars; i++) {
        const a = (i / bars) * TAU + 0.03;
        const a2 = a + 0.022;
        const c0 = Math.cos(a), s0 = Math.sin(a), c1 = Math.cos(a2), s1 = Math.sin(a2);
        const al = 0.04 + 0.09 * (0.5 + 0.5 * Math.sin(time * 2.6 + i * 1.73));
        const r = z.radius + 1.2;
        const col = [0.65, 0.95, 1, al];
        fx.quad(
          z.center.x + c0 * r, 2, z.center.y + s0 * r,
          z.center.x + c0 * r, 152, z.center.y + s0 * r,
          z.center.x + c1 * r, 152, z.center.y + s1 * r,
          z.center.x + c1 * r, 2, z.center.y + s1 * r,
          0, 1, 0, col,
        );
      }
    }
    fx.ring(z.center.x, z.center.y, z.radius - 4, z.radius + 4, 1.2, segs,
      z.state === 'shrinking' ? [0.55, 0.92, 1, 0.85] : [0.85, 1, 0.5, 0.8]);

    if (fx.n > 0) {
      gl.depthMask(false);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynVbo);
      gl.enableVertexAttribArray(fp.a.aPos);
      gl.vertexAttribPointer(fp.a.aPos, 3, gl.FLOAT, false, VERT_FLOATS * 4, 0);
      gl.enableVertexAttribArray(fp.a.aNormal);
      gl.vertexAttribPointer(fp.a.aNormal, 3, gl.FLOAT, false, VERT_FLOATS * 4, 12);
      gl.enableVertexAttribArray(fp.a.aColor);
      gl.vertexAttribPointer(fp.a.aColor, 4, gl.FLOAT, false, VERT_FLOATS * 4, 24);
      if (fx.n * 4 > this.dynCap) {
        gl.bufferData(gl.ARRAY_BUFFER, fx.data.byteLength, gl.DYNAMIC_DRAW);
        this.dynCap = fx.data.byteLength;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fx.data.subarray(0, fx.n));
      gl.drawArrays(gl.TRIANGLES, 0, fx.n / VERT_FLOATS);
      gl.depthMask(true);
    }
    gl.disable(gl.BLEND);
  }
}
