// ---------------------------------------------------------------------------
// ZONE//99 — world generation, collision, line of sight, navigation, terrain
// ---------------------------------------------------------------------------
import {
  WORLD_SIZE, LAND_MARGIN, NAV_CELL, POIS, ROADS, PLAYER_RADIUS, BOT_RADIUS, WEAPONS,
} from './config.js';
import {
  makeRng, clamp, TAU, segmentAABB, distToSegment, roundRect, hexToRgba, shuffle,
} from './utils.js';

const WALL_T = 20;
const DOOR_GAP = 112;
const INTERIOR_GAP = 118;
const LAND_RECT = { x: 60, y: 60, w: WORLD_SIZE - 120, h: WORLD_SIZE - 120, r: 86 };
const BOUND_MIN = LAND_MARGIN;
const BOUND_MAX = WORLD_SIZE - LAND_MARGIN;

const BUILDING_STYLES = {
  house: { floorA: '#8d8168', floorB: '#756a55', wall: '#b7a98f', wallTop: '#d5c8ad', wallDark: '#82735e', accent: '#b8583c', trim: '#6b5b46' },
  military: { floorA: '#6a746b', floorB: '#566159', wall: '#8a9588', wallTop: '#b0bbaa', wallDark: '#606b61', accent: '#d7d246', trim: '#4a544c' },
  factory: { floorA: '#70726e', floorB: '#5a5d5a', wall: '#8d908b', wallTop: '#b6b8b1', wallDark: '#61635f', accent: '#e1a23b', trim: '#4a4d4a' },
  shop: { floorA: '#8e7c61', floorB: '#796a53', wall: '#b29c7c', wallTop: '#d2bc9a', wallDark: '#806d56', accent: '#d58c37', trim: '#675741' },
  barn: { floorA: '#7f6d52', floorB: '#695944', wall: '#a18d6e', wallTop: '#c2ae8e', wallDark: '#77664f', accent: '#ad4634', trim: '#584837' },
};

const TREE_TONES = [
  ['#1c3428', '#2c4c36', '#3f6444'],
  ['#213a2a', '#34543a', '#4b6f49'],
  ['#1a3129', '#294a3d', '#3a614c'],
  ['#263d27', '#3a5733', '#557343'],
];

// ---------------------------------------------------------------------------
// Collision primitives
// ---------------------------------------------------------------------------
export function circleRectHit(px, py, r, rx, ry, rw, rh) {
  const nx = clamp(px, rx, rx + rw);
  const ny = clamp(py, ry, ry + rh);
  const dx = px - nx;
  const dy = py - ny;
  return dx * dx + dy * dy < r * r;
}

function splitSpan(start, length, gap, gapSize) {
  if (!gap) return [[start, length]];
  const gs = Math.min(gapSize, length - 96);
  const a = (length - gs) / 2;
  const out = [];
  if (a > 0) out.push([start, a]);
  const bStart = start + a + gs;
  const bLen = length - a - gs;
  if (bLen > 0) out.push([bStart, bLen]);
  return out;
}

function smoothPath(ctx, pts) {
  if (!pts.length) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) {
    ctx.lineTo(pts[1][0], pts[1][1]);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

function roadDistance(x, y) {
  let best = Infinity;
  for (const road of ROADS) {
    const half = road.width / 2;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i];
      const b = road.points[i + 1];
      // Coarse reject before measuring.
      if (x < Math.min(a[0], b[0]) - 160 || x > Math.max(a[0], b[0]) + 160) continue;
      if (y < Math.min(a[1], b[1]) - 160 || y > Math.max(a[1], b[1]) + 160) continue;
      const d = distToSegment(x, y, a[0], a[1], b[0], b[1]) - half;
      if (d < best) best = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// World generation
// ---------------------------------------------------------------------------
export function generateWorld(seed = 9931) {
  const rng = makeRng(seed);
  const buildings = [];
  const props = [];
  const colliders = [];
  const trees = [];
  const rocks = [];
  const bushes = [];
  const lootSpots = [];
  const pois = POIS.map((p) => ({ ...p, buildings: undefined, props: undefined }));

  const addCollider = (c) => {
    colliders.push(c);
    return c;
  };

  // ---- buildings -----------------------------------------------------------
  let buildingCounter = 0;
  for (const poi of POIS) {
    for (const spec of poi.buildings) {
      const x = poi.x + spec.ox - spec.w / 2;
      const y = poi.y + spec.oy - spec.h / 2;
      const id = `b${buildingCounter++}`;
      const interior = !!spec.interior && spec.w >= 300;
      const walls = [];
      const doors = spec.doors || [];
      const addWall = (wx, wy, ww, wh) => {
        const wall = { x: wx, y: wy, w: ww, h: wh };
        walls.push(wall);
        addCollider({ ...wall, kind: 'wall', ref: id });
      };
      // Top / bottom
      for (const [start, len] of splitSpan(x, spec.w, doors.includes('n'), DOOR_GAP)) {
        addWall(start, y, len, WALL_T);
      }
      for (const [start, len] of splitSpan(x, spec.w, doors.includes('s'), DOOR_GAP)) {
        addWall(start, y + spec.h - WALL_T, len, WALL_T);
      }
      // Left / right (between top and bottom walls)
      for (const [start, len] of splitSpan(y + WALL_T, spec.h - WALL_T * 2, doors.includes('w'), DOOR_GAP)) {
        addWall(x, start, WALL_T, len);
      }
      for (const [start, len] of splitSpan(y + WALL_T, spec.h - WALL_T * 2, doors.includes('e'), DOOR_GAP)) {
        addWall(x + spec.w - WALL_T, start, WALL_T, len);
      }
      // Interior divider with a wide centre gap
      if (interior) {
        const ix = x + spec.w / 2 - WALL_T / 2;
        for (const [start, len] of splitSpan(y + WALL_T, spec.h - WALL_T * 2, true, INTERIOR_GAP)) {
          addWall(ix, start, WALL_T, len);
        }
      }
      buildings.push({
        id, poiId: poi.id, poiName: poi.name, x, y, w: spec.w, h: spec.h,
        type: spec.type, doors, interior, walls, seed: rng() * 1e9,
      });
    }
  }

  // ---- props ---------------------------------------------------------------
  let propCounter = 0;
  for (const poi of POIS) {
    for (const spec of poi.props || []) {
      const prop = {
        id: `p${propCounter++}`, poiId: poi.id, kind: spec.kind,
        x: poi.x + spec.ox - spec.w / 2, y: poi.y + spec.oy - spec.h / 2,
        w: spec.w, h: spec.h, color: spec.color || null, seed: rng() * 1e9,
      };
      props.push(prop);
      addCollider({ x: prop.x, y: prop.y, w: prop.w, h: prop.h, kind: prop.kind, ref: prop.id });
    }
  }

  // ---- helper checks -------------------------------------------------------
  const overlapsCollider = (x, y, r) => {
    for (const c of colliders) {
      if (x + r < c.x || x - r > c.x + c.w || y + r < c.y || y - r > c.y + c.h) continue;
      if (circleRectHit(x, y, r, c.x, c.y, c.w, c.h)) return true;
    }
    return false;
  };
  const insideLand = (x, y, r = 0) => (
    x > BOUND_MIN + r && x < BOUND_MAX - r && y > BOUND_MIN + r && y < BOUND_MAX - r
  );
  const nearLootSpot = (x, y, d) => {
    for (const s of lootSpots) {
      if ((x - s.x) * (x - s.x) + (y - s.y) * (y - s.y) < d * d) return true;
    }
    return false;
  };

  // ---- loot spots ----------------------------------------------------------
  const fractions = [
    [0.24, 0.26], [0.76, 0.26], [0.24, 0.74], [0.76, 0.74], [0.5, 0.24], [0.5, 0.76],
  ];
  for (const b of buildings) {
    const wanted = b.w >= 430 ? 4 : b.interior ? 3 : 2;
    const cand = shuffle(fractions, rng);
    let placed = 0;
    for (const [fx, fy] of cand) {
      if (placed >= wanted) break;
      const sx = b.x + b.w * fx + rng.range(-16, 16);
      const sy = b.y + b.h * fy + rng.range(-16, 16);
      if (overlapsCollider(sx, sy, 31)) continue;
      lootSpots.push({ x: sx, y: sy, poiId: b.poiId, inside: b.id, featured: false });
      placed++;
    }
  }

  const plazaOffsets = [
    [125, 70], [-150, 55], [70, -150], [-85, 170], [190, -50], [-220, -90], [20, 200], [230, 150],
  ];
  for (const poi of POIS) {
    const wanted = poi.id === 'hill' ? 3 : poi.id === 'bazaar' ? 5 : 4;
    const cand = shuffle(plazaOffsets, rng);
    let placed = 0;
    for (const [ox, oy] of cand) {
      if (placed >= wanted) break;
      const sx = piontClamp(poi.x + ox + rng.range(-24, 24), BOUND_MIN + 40, BOUND_MAX - 40);
      const sy = piontClamp(poi.y + oy + rng.range(-24, 24), BOUND_MIN + 40, BOUND_MAX - 40);
      if (overlapsCollider(sx, sy, 35)) continue;
      if (nearLootSpot(sx, sy, 70)) continue;
      lootSpots.push({ x: sx, y: sy, poiId: poi.id, inside: null, featured: placed === 0 });
      placed++;
    }
  }

  // ---- rocky cover (before trees so trees can avoid rocks) ------------------
  const rockTries = 900;
  for (let i = 0; i < rockTries && rocks.length < 46; i++) {
    const x = rng.range(170, WORLD_SIZE - 170);
    const y = rng.range(170, WORLD_SIZE - 170);
    const r = rng.range(22, 44);
    if (roadDistance(x, y) < 24) continue;
    if (overlapsCollider(x, y, r + 18)) continue;
    if (nearLootSpot(x, y, 68)) continue;
    let bad = false;
    for (const p of POIS) {
      if (Math.hypot(x - p.x, y - p.y) < 125) { bad = true; break; }
    }
    if (bad) continue;
    for (const o of rocks) {
      if (Math.hypot(x - o.x, y - o.y) < r + o.r + 38) { bad = true; break; }
    }
    if (bad) continue;
    const h = r * 0.82;
    const rock = { x, y, r, seed: rng() * 1e9 };
    rocks.push(rock);
    addCollider({ x: x - h, y: y - h, w: h * 2, h: h * 2, kind: 'rock', ref: `r${rocks.length - 1}` });
  }

  // ---- trees ---------------------------------------------------------------
  const groves = [
    [420, 1500], [1320, 520], [1280, 2400], [2180, 1260], [2220, 2300],
    [470, 3300], [2250, 3320], [3270, 1230], [3330, 3200], [1420, 1520],
    [390, 700], [3080, 2680], [1110, 3230], [1960, 2040],
  ];
  let treeTries = 0;
  while (trees.length < 148 && treeTries < 2600) {
    treeTries++;
    let x, y;
    if (rng() < 0.52) {
      const g = rng.pick(groves);
      const a = rng() * TAU;
      const rad = Math.sqrt(rng()) * 220;
      x = g[0] + Math.cos(a) * rad;
      y = g[1] + Math.sin(a) * rad;
    } else {
      x = rng.range(150, WORLD_SIZE - 150);
      y = rng.range(150, WORLD_SIZE - 150);
    }
    x = clamp(x, 150, WORLD_SIZE - 150);
    y = clamp(y, 150, WORLD_SIZE - 150);
    const radius = rng.range(34, 54);
    if (roadDistance(x, y) < 22) continue;
    if (overlapsCollider(x, y, 48)) continue;
    if (nearLootSpot(x, y, 84)) continue;
    let bad = false;
    for (const p of POIS) {
      if (Math.hypot(x - p.x, y - p.y) < 95) { bad = true; break; }
    }
    if (bad) continue;
    for (const o of rocks) {
      if (Math.hypot(x - o.x, y - o.y) < radius + o.r + 34) { bad = true; break; }
    }
    if (bad) continue;
    for (const o of trees) {
      if (Math.hypot(x - o.x, y - o.y) < 58) { bad = true; break; }
    }
    if (bad) continue;
    const tree = {
      x, y, r: radius, tone: rng.int(0, TREE_TONES.length - 1), seed: rng() * TAU,
      sway: rng.range(0.65, 1.3),
    };
    trees.push(tree);
    addCollider({ x: x - 13, y: y - 13, w: 26, h: 26, kind: 'tree', ref: `t${trees.length - 1}` });
  }

  // ---- decorative bushes (no collision) ------------------------------------
  let bushTries = 0;
  while (bushes.length < 210 && bushTries < 1500) {
    bushTries++;
    const x = rng.range(130, WORLD_SIZE - 130);
    const y = rng.range(130, WORLD_SIZE - 130);
    const r = rng.range(10, 24);
    if (overlapsCollider(x, y, r * 0.5)) continue;
    if (nearLootSpot(x, y, 46)) continue;
    if (roadDistance(x, y) < 8) continue;
    bushes.push({ x, y, r, tone: rng.int(0, TREE_TONES.length - 1), seed: rng() * TAU });
  }

  // Trees / rocks can no longer move, so build the navigation grid.
  const cell = NAV_CELL;
  const cols = Math.ceil(WORLD_SIZE / cell);
  const rows = cols;
  const navBlocked = new Uint8Array(cols * rows);

  // Uniform spatial hash over colliders: movement and path smoothing only test
  // the few boxes that share a cell with the query circle.
  const SGRID = 120;
  const sgCols = Math.ceil(WORLD_SIZE / SGRID);
  const sgBuckets = new Array(sgCols * sgCols);
  for (const c of colliders) {
    const bx0 = clamp(Math.floor(c.x / SGRID), 0, sgCols - 1);
    const bx1 = clamp(Math.floor((c.x + c.w) / SGRID), 0, sgCols - 1);
    const by0 = clamp(Math.floor(c.y / SGRID), 0, sgCols - 1);
    const by1 = clamp(Math.floor((c.y + c.h) / SGRID), 0, sgCols - 1);
    for (let gy = by0; gy <= by1; gy++) {
      for (let gx = bx0; gx <= bx1; gx++) {
        const k = gy * sgCols + gx;
        (sgBuckets[k] || (sgBuckets[k] = [])).push(c);
      }
    }
  }
  const circleBlockedList = (x, y, r) => {
    const qx0 = Math.max(0, Math.floor((x - r) / SGRID));
    const qx1 = Math.min(sgCols - 1, Math.floor((x + r) / SGRID));
    const qy0 = Math.max(0, Math.floor((y - r) / SGRID));
    const qy1 = Math.min(sgCols - 1, Math.floor((y + r) / SGRID));
    for (let gy = qy0; gy <= qy1; gy++) {
      for (let gx = qx0; gx <= qx1; gx++) {
        const bucket = sgBuckets[gy * sgCols + gx];
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = bucket[i];
          if (x + r <= c.x || x - r >= c.x + c.w || y + r <= c.y || y - r >= c.y + c.h) continue;
          if (circleRectHit(x, y, r, c.x, c.y, c.w, c.h)) return true;
        }
      }
    }
    return false;
  };

  const NAV_R = 18;
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const wx = cx * cell + cell / 2;
      const wy = cy * cell + cell / 2;
      if (wx < BOUND_MIN + NAV_R || wx > BOUND_MAX - NAV_R || wy < BOUND_MIN + NAV_R || wy > BOUND_MAX - NAV_R) {
        navBlocked[cy * cols + cx] = 1;
      } else if (circleBlockedList(wx, wy, NAV_R)) {
        navBlocked[cy * cols + cx] = 1;
      }
    }
  }

  // Reusable A* scratch buffers. Each search clears only the cells it touched,
  // so a path request allocates nothing once the buffers exist.
  const astarTotal = cols * rows;
  const astarG = new Float32Array(astarTotal);
  const astarF = new Float32Array(astarTotal);
  const astarCame = new Int32Array(astarTotal);
  const astarClosed = new Uint8Array(astarTotal);
  const astarTouched = [];
  const astarHeap = [];
  for (let i = 0; i < astarTotal; i++) { astarG[i] = Infinity; astarF[i] = Infinity; astarCame[i] = -1; }

  // ---- world API -----------------------------------------------------------
  const world = {
    seed, size: WORLD_SIZE, buildings, props, colliders, trees, rocks, bushes, lootSpots, pois,
    nav: { cell, cols, rows, blocked: navBlocked, radius: NAV_R },
    land: LAND_RECT,
    circleBlocked: circleBlockedList,
    isCircleFree(x, y, r) {
      if (x < BOUND_MIN + r || x > BOUND_MAX - r || y < BOUND_MIN + r || y > BOUND_MAX - r) return false;
      return !circleBlockedList(x, y, r);
    },

    /** Move a circle with axis-separated sliding. Returns the new position. */
    moveEntity(x, y, dx, dy, r) {
      const len = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(len / Math.max(4, r * 0.45)));
      const sx = dx / steps;
      const sy = dy / steps;
      let blockedX = false;
      let blockedY = false;
      for (let i = 0; i < steps; i++) {
        if (sx !== 0) {
          const nx = clamp(x + sx, BOUND_MIN + r, BOUND_MAX - r);
          if (!circleBlockedList(nx, y, r)) x = nx; else blockedX = true;
        }
        if (sy !== 0) {
          const ny = clamp(y + sy, BOUND_MIN + r, BOUND_MAX - r);
          if (!circleBlockedList(x, ny, r)) y = ny; else blockedY = true;
        }
      }
      return { x, y, blockedX, blockedY };
    },

    /** True when a bullet or an eye-line cannot pass between the two points. */
    lineBlocked(x1, y1, x2, y2) {
      const minx = Math.min(x1, x2);
      const maxx = Math.max(x1, x2);
      const miny = Math.min(y1, y2);
      const maxy = Math.max(y1, y2);
      for (const c of colliders) {
        if (c.x > maxx || c.x + c.w < minx || c.y > maxy || c.y + c.h < miny) continue;
        if (segmentAABB(x1, y1, x2, y2, c.x, c.y, c.x + c.w, c.y + c.h) !== null) return true;
      }
      return false;
    },

    /** Like lineBlocked, but keeps a walking body's radius clear. */
    walkClear(x1, y1, x2, y2, r = 18) {
      const d = Math.hypot(x2 - x1, y2 - y1);
      const steps = Math.max(1, Math.ceil(d / 13));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = x1 + (x2 - x1) * t;
        const y = y1 + (y2 - y1) * t;
        if (!world.isCircleFree(x, y, r)) return false;
      }
      return true;
    },

    /** Find a random free spot around a centre. */
    findFreeSpot(cx, cy, minR, maxR, random = Math.random, r = PLAYER_RADIUS + 3, tries = 40) {
      for (let i = 0; i < tries; i++) {
        const a = random() * TAU;
        const rad = minR + (maxR - minR) * Math.sqrt(random());
        const x = cx + Math.cos(a) * rad;
        const y = cy + Math.sin(a) * rad;
        if (world.isCircleFree(x, y, r)) return { x, y };
      }
      if (world.isCircleFree(cx, cy, r)) return { x: cx, y: cy };
      return null;
    },

    randomFreeSpotInCircle(cx, cy, radius, random = Math.random, r = BOT_RADIUS + 2, inner = 0) {
      for (let i = 0; i < 70; i++) {
        const a = random() * TAU;
        const rad = Math.sqrt(random()) * radius;
        if (rad < inner) continue;
        const x = cx + Math.cos(a) * rad;
        const y = cy + Math.sin(a) * rad;
        if (x < BOUND_MIN + r + 6 || x > BOUND_MAX - r - 6 || y < BOUND_MIN + r + 6 || y > BOUND_MAX - r - 6) continue;
        if (world.isCircleFree(x, y, r)) return { x, y };
      }
      return null;
    },

    cellIndex(x, y) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) return -1;
      return cy * cols + cx;
    },

    nearestFreeCell(cx, cy, maxRing = 8) {
      for (let ring = 0; ring <= maxRing; ring++) {
        let best = -1;
        let bestD = Infinity;
        for (let oy = -ring; oy <= ring; oy++) {
          for (let ox = -ring; ox <= ring; ox++) {
            if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue;
            const x = cx + ox;
            const y = cy + oy;
            if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
            const idx = y * cols + x;
            if (navBlocked[idx]) continue;
            const d = ox * ox + oy * oy;
            if (d < bestD) { bestD = d; best = idx; }
          }
        }
        if (best >= 0) return best;
      }
      return -1;
    },

    findPath(startX, startY, goalX, goalY) {
      let sx = clamp(Math.floor(startX / cell), 0, cols - 1);
      let sy = clamp(Math.floor(startY / cell), 0, rows - 1);
      let tx = clamp(Math.floor(goalX / cell), 0, cols - 1);
      let ty = clamp(Math.floor(goalY / cell), 0, rows - 1);
      let sid = sy * cols + sx;
      if (navBlocked[sid]) {
        sid = world.nearestFreeCell(sx, sy, 4);
        if (sid < 0) return null;
      }
      let tid = ty * cols + tx;
      if (navBlocked[tid]) {
        tid = world.nearestFreeCell(tx, ty, 7);
        if (tid < 0) return null;
      }
      if (sid === tid) {
        const gx = clamp(goalX, BOUND_MIN + 20, BOUND_MAX - 20);
        const gy = clamp(goalY, BOUND_MIN + 20, BOUND_MAX - 20);
        return [(Math.floor(goalX / cell) === tx && Math.floor(goalY / cell) === ty && !navBlocked[ty * cols + tx]) ? { x: gx, y: gy } : { x: (tx + 0.5) * cell, y: (ty + 0.5) * cell }];
      }

      for (let i = 0; i < astarTouched.length; i++) {
        const id = astarTouched[i];
        astarG[id] = Infinity; astarF[id] = Infinity; astarCame[id] = -1; astarClosed[id] = 0;
      }
      astarTouched.length = 0;
      const gScore = astarG;
      const came = astarCame;
      const closed = astarClosed;
      // Binary min-heap storing cell ids; priorities read from fScore.
      const fScore = astarF;
      const heap = astarHeap;
      heap.length = 0;
      const heapPush = (id) => {
        astarTouched.push(id);
        heap.push(id);
        let i = heap.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (fScore[heap[p]] <= fScore[heap[i]]) break;
          [heap[p], heap[i]] = [heap[i], heap[p]];
          i = p;
        }
      };
      const heapPop = () => {
        const top = heap[0];
        const last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          let i = 0;
          for (;;) {
            const l = i * 2 + 1;
            const r = l + 1;
            let m = i;
            if (l < heap.length && fScore[heap[l]] < fScore[heap[m]]) m = l;
            if (r < heap.length && fScore[heap[r]] < fScore[heap[m]]) m = r;
            if (m === i) break;
            [heap[m], heap[i]] = [heap[i], heap[m]];
            i = m;
          }
        }
        return top;
      };
      const tCx = tid % cols;
      const tCy = Math.floor(tid / cols);
      const heuristic = (id) => {
        const dx = Math.abs((id % cols) - tCx);
        const dy = Math.abs(Math.floor(id / cols) - tCy);
        return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy);
      };
      fScore[sid] = heuristic(sid);
      gScore[sid] = 0;
      heapPush(sid);

      let expansions = 0;
      let found = false;
      while (heap.length && expansions < 9000) {
        const cur = heapPop();
        if (closed[cur]) continue;
        if (cur === tid) { found = true; break; }
        closed[cur] = 1;
        expansions++;
        const cx = cur % cols;
        const cy = Math.floor(cur / cols);
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (!ox && !oy) continue;
            const nx = cx + ox;
            const ny = cy + oy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            const nid = ny * cols + nx;
            if (navBlocked[nid] || closed[nid]) continue;
            if (ox && oy) {
              // No corner cutting.
              if (navBlocked[cy * cols + nx] || navBlocked[ny * cols + cx]) continue;
            }
            const stepCost = ox && oy ? 1.41421356 : 1;
            const tentative = gScore[cur] + stepCost;
            if (tentative < gScore[nid]) {
              gScore[nid] = tentative;
              came[nid] = cur;
              fScore[nid] = tentative + heuristic(nid);
              heapPush(nid);
            }
          }
        }
      }
      if (!found) return null;

      // Reconstruct cell chain.
      const raw = [];
      for (let cur = tid; cur !== -1; cur = came[cur]) {
        raw.push({ x: (cur % cols + 0.5) * cell, y: (Math.floor(cur / cols) + 0.5) * cell });
        if (cur === sid) break;
      }
      raw.reverse();
      const exactGoal = !navBlocked[Math.floor(goalY / cell) * cols + Math.floor(goalX / cell)]
        && world.isCircleFree(goalX, goalY, 18);
      if (exactGoal) raw[raw.length - 1] = { x: goalX, y: goalY };

      // String pulling: skip intermediate waypoints when the straight line is walkable.
      const pts = [{ x: startX, y: startY }, ...raw];
      const out = [];
      let i = 0;
      while (i < pts.length - 1) {
        let j = Math.min(pts.length - 1, i + 38);
        for (; j > i + 1; j--) {
          if (world.walkClear(pts[i].x, pts[i].y, pts[j].x, pts[j].y, 18)) break;
        }
        out.push(pts[j]);
        i = j;
      }
      return out.length ? out : null;
    },

    lineOfSight(x1, y1, x2, y2) {
      return !world.lineBlocked(x1, y1, x2, y2);
    },
  };

  return world;
}

function piontClamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// Terrain baking (browser only). Everything static is drawn once into a large
// offscreen canvas: terrain, roads, buildings (open-roof style), props, rocks
// and trunks. Dynamic things (people, loot, bullets, canopies) are rendered
// every frame on top of it.
// ---------------------------------------------------------------------------
export function buildTerrainCanvas(world, { scale = 0.7 } = {}) {
  const W = WORLD_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(W * scale);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(scale, scale);
  const rng = makeRng(world.seed ^ 0x51f15e);

  // ---- ocean ----------------------------------------------------------------
  const ocean = ctx.createLinearGradient(0, 0, W, W);
  ocean.addColorStop(0, '#0c2730');
  ocean.addColorStop(0.5, '#0a1e26');
  ocean.addColorStop(1, '#07151b');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, W, W);

  // Soft wave arcs out at sea.
  ctx.lineCap = 'round';
  for (let i = 0; i < 220; i++) {
    const x = rng.range(0, W);
    const y = rng.range(0, W);
    // Skip waves well inside the island.
    if (x > 150 && x < W - 150 && y > 150 && y < W - 150) continue;
    const len = rng.range(30, 110);
    ctx.strokeStyle = `rgba(170, 225, 220, ${rng.range(0.035, 0.1).toFixed(3)})`;
    ctx.lineWidth = rng.range(2, 4.5);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + len * 0.5, y + rng.range(-12, 12), x + len, y + rng.range(-6, 6));
    ctx.stroke();
  }

  // ---- island layers ---------------------------------------------------------
  const shore = (inset, radius, fill, stroke) => {
    roundRect(ctx, inset, inset, W - inset * 2, W - inset * 2, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 3; ctx.stroke(); }
  };
  shore(6, 132, '#12343d');
  shore(22, 118, '#1b4750', 'rgba(160,225,220,0.08)');
  shore(40, 104, '#3e6a63', 'rgba(190,235,220,0.12)');
  shore(52, 95, '#b3a078');
  shore(60, 86, '#8f805a');
  ctx.save();
  roundRect(ctx, 60, 60, W - 120, W - 120, 86);
  ctx.clip();

  // Base earth gradient: warm sand in the north-west, mossy olive elsewhere.
  const earth = ctx.createLinearGradient(200, 100, W - 200, W - 100);
  earth.addColorStop(0, '#77714f');
  earth.addColorStop(0.42, '#5f6747');
  earth.addColorStop(0.78, '#4e5b3e');
  earth.addColorStop(1, '#465039');
  ctx.fillStyle = earth;
  ctx.fillRect(60, 60, W - 120, W - 120);

  // Large colour blotches.
  for (let i = 0; i < 150; i++) {
    const x = rng.range(80, W - 80);
    const y = rng.range(80, W - 80);
    const r = rng.range(90, 330);
    const moss = rng.chance(0.58);
    const col = moss
      ? (rng.chance(0.5) ? '58,74,48' : '42,62,47')
      : (rng.chance(0.5) ? '156,137,96' : '110,120,78');
    const a = rng.range(0.06, 0.2);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${col},${a.toFixed(3)})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Worn dirt clearings around each POI.
  for (const poi of POIS) {
    const r = poi.radius * 1.05;
    const g = ctx.createRadialGradient(poi.x, poi.y, r * 0.15, poi.x, poi.y, r);
    g.addColorStop(0, 'rgba(151,132,92,0.42)');
    g.addColorStop(0.72, 'rgba(138,120,83,0.22)');
    g.addColorStop(1, 'rgba(138,120,83,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(poi.x, poi.y, r, r * 0.9, rng.range(-0.3, 0.3), 0, TAU);
    ctx.fill();
  }

  // Tilled fields south of the farms.
  const drawField = (x, y, w, h, rot) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    roundRect(ctx, -w / 2, -h / 2, w, h, 10);
    ctx.fillStyle = 'rgba(74, 56, 36, 0.52)';
    ctx.fill();
    ctx.save();
    roundRect(ctx, -w / 2, -h / 2, w, h, 10);
    ctx.clip();
    for (let yy = -h / 2 + 9; yy < h / 2; yy += 13) {
      ctx.fillStyle = 'rgba(196, 165, 100, 0.16)';
      ctx.fillRect(-w / 2, yy, w, 4);
      ctx.fillStyle = 'rgba(31, 28, 19, 0.24)';
      ctx.fillRect(-w / 2, yy + 4, w, 5);
    }
    ctx.restore();
    ctx.restore();
  };
  drawField(1210, 3170, 150, 92, -0.12);
  drawField(2190, 3300, 190, 100, 0.08);
  drawField(690, 1650, 130, 80, 0.16);

  // Ground speckle / grit.
  for (let i = 0; i < 6200; i++) {
    const x = rng.range(70, W - 70);
    const y = rng.range(70, W - 70);
    const s = rng.range(1.4, 5.5);
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(20,24,16,0.08)' : 'rgba(240,224,180,0.055)';
    ctx.fillRect(x, y, s, s * rng.range(0.6, 1.5));
  }

  // Fine grass strokes.
  for (let i = 0; i < 1500; i++) {
    const x = rng.range(70, W - 70);
    const y = rng.range(70, W - 70);
    const len = rng.range(5, 13);
    ctx.strokeStyle = rng.chance(0.5) ? 'rgba(34, 54, 26, 0.22)' : 'rgba(130, 139, 80, 0.18)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rng.range(-4, 4), y - len);
    ctx.moveTo(x + 3, y);
    ctx.lineTo(x + 3 + rng.range(-3, 5), y - len * 0.75);
    ctx.stroke();
  }

  // Cracks / dry washes.
  for (let i = 0; i < 26; i++) {
    let x = rng.range(150, W - 150);
    let y = rng.range(150, W - 150);
    const segs = rng.int(3, 6);
    ctx.strokeStyle = 'rgba(32, 29, 20, 0.14)';
    ctx.lineWidth = rng.range(1.5, 3);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < segs; s++) {
      x += rng.range(-38, 38);
      y += rng.range(14, 42);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Light falling from the north-west.
  const light = ctx.createLinearGradient(0, 0, W, W);
  light.addColorStop(0, 'rgba(255, 232, 180, 0.10)');
  light.addColorStop(0.45, 'rgba(255, 240, 200, 0.0)');
  light.addColorStop(1, 'rgba(0, 12, 14, 0.22)');
  ctx.fillStyle = light;
  ctx.fillRect(60, 60, W - 120, W - 120);

  // ---- roads -----------------------------------------------------------------
  for (const road of ROADS) {
    const w = road.width;
    // Soft shoulder
    ctx.beginPath();
    smoothPath(ctx, road.points);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(37, 33, 22, 0.34)';
    ctx.lineWidth = w + 20;
    ctx.stroke();
    // Gravel
    ctx.strokeStyle = '#75674c';
    ctx.lineWidth = w + 5;
    ctx.stroke();
    // Packed dirt
    ctx.strokeStyle = '#9d8c65';
    ctx.lineWidth = w - 4;
    ctx.stroke();
    // Subtle wheel tracks
    ctx.strokeStyle = 'rgba(82, 69, 46, 0.22)';
    ctx.lineWidth = Math.max(3, w * 0.055);
    ctx.setLineDash([28, 22]);
    for (const off of [-0.2, 0.2]) {
      ctx.save();
      ctx.translate(0, off * w);
      ctx.beginPath();
      smoothPath(ctx, road.points);
      ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);
    // Potholes and loose stones.
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i];
      const b = road.points[i + 1];
      const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 150));
      for (let k = 0; k < n; k++) {
        const t = rng();
        const px = a[0] + (b[0] - a[0]) * t + rng.range(-w * 0.3, w * 0.3);
        const py = a[1] + (b[1] - a[1]) * t + rng.range(-w * 0.3, w * 0.3);
        ctx.fillStyle = 'rgba(58, 48, 32, 0.22)';
        ctx.beginPath();
        ctx.ellipse(px, py, rng.range(4, 13), rng.range(2, 4.5), rng.range(0, 3), 0, TAU);
        ctx.fill();
        if (rng.chance(0.45)) {
          ctx.fillStyle = 'rgba(210, 195, 155, 0.16)';
          ctx.beginPath();
          ctx.arc(px + rng.range(-10, 10), py + rng.range(-8, 8), rng.range(1.2, 2.6), 0, TAU);
          ctx.fill();
        }
      }
    }
  }

  // Soft shadow gradients at the bottom of the land clip (depth cue).
  const innerShade = ctx.createLinearGradient(0, W - 420, 0, W);
  innerShade.addColorStop(0, 'rgba(5, 18, 16, 0)');
  innerShade.addColorStop(1, 'rgba(5, 18, 16, 0.22)');
  ctx.fillStyle = innerShade;
  ctx.fillRect(60, W - 420, W - 120, 360);

  // ---- POI ground labels (baked before structures so floors sit on top) -----
  for (const poi of POIS) {
    const lx = poi.x;
    const ly = poi.y + poi.radius * 0.74;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(20, 27, 19, 0.25)';
    ctx.font = '800 62px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillText(poi.latin, 0, 0);
    ctx.fillStyle = 'rgba(20, 27, 19, 0.26)';
    ctx.font = '700 30px "Vazirmatn", Tahoma, sans-serif';
    ctx.fillText(poi.name, 0, 38);
    ctx.fillStyle = 'rgba(231, 225, 200, 0.2)';
    ctx.fillRect(-130, 52, 260, 2);
    ctx.restore();
  }

  // ---- bushes and rocks are drawn before structures (lower profile) ---------
  for (const b of world.bushes) {
    const palette = TREE_TONES[b.tone];
    ctx.fillStyle = 'rgba(8, 16, 10, 0.25)';
    ctx.beginPath();
    ctx.ellipse(b.x + 5, b.y + 7, b.r * 0.95, b.r * 0.68, 0, 0, TAU);
    ctx.fill();
    for (let k = 0; k < 3; k++) {
      const dx = Math.cos(b.seed + k * 2.1) * b.r * 0.38;
      const dy = Math.sin(b.seed + k * 2.1) * b.r * 0.3;
      ctx.fillStyle = palette[k % palette.length];
      ctx.beginPath();
      ctx.arc(b.x + dx, b.y + dy, b.r * (0.62 - k * 0.07), 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(180, 205, 130, 0.10)';
    ctx.beginPath();
    ctx.arc(b.x - b.r * 0.28, b.y - b.r * 0.3, b.r * 0.34, 0, TAU);
    ctx.fill();
  }

  for (const rock of world.rocks) {
    drawRock(ctx, rock);
  }

  // ---- props & structures, sorted by ground position ------------------------
  const staticObjects = [
    ...world.props.map((p) => ({ kind: 'prop', y: p.y + p.h, p })),
    ...world.buildings.map((b) => ({ kind: 'building', y: b.y + b.h, b })),
  ].sort((a, b) => a.y - b.y);
  for (const obj of staticObjects) {
    if (obj.kind === 'prop') drawProp(ctx, obj.p);
    else drawBuilding(ctx, obj.b);
  }

  // ---- tree trunks (canopies are drawn each frame) ---------------------------
  for (const tree of world.trees) {
    ctx.fillStyle = 'rgba(5, 14, 9, 0.32)';
    ctx.beginPath();
    ctx.ellipse(tree.x + 12, tree.y + 15, tree.r * 0.62, tree.r * 0.42, -0.35, 0, TAU);
    ctx.fill();
    // Roots
    ctx.strokeStyle = '#2e2318';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (let k = 0; k < 5; k++) {
      const a = tree.seed + k * 1.256;
      ctx.beginPath();
      ctx.moveTo(tree.x + Math.cos(a) * 6, tree.y + Math.sin(a) * 6);
      ctx.lineTo(tree.x + Math.cos(a) * 20, tree.y + Math.sin(a) * 20);
      ctx.stroke();
    }
    const tg = ctx.createRadialGradient(tree.x - 3, tree.y - 4, 1, tree.x, tree.y, 12);
    tg.addColorStop(0, '#6a5238');
    tg.addColorStop(1, '#33261a');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(tree.x, tree.y, 11, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 11, 7, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(tree.x, tree.y, 7, tree.seed, tree.seed + 2.4);
    ctx.stroke();
  }

  ctx.restore(); // end land clip

  // Subtle inner shadow along the south/east coast.
  ctx.save();
  roundRect(ctx, 60, 60, W - 120, W - 120, 86);
  ctx.strokeStyle = 'rgba(10, 20, 16, 0.45)';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // end scale
  return canvas;
}

// ---------------------------------------------------------------------------
// Terrain painters
// ---------------------------------------------------------------------------
function drawBuilding(ctx, b) {
  const s = BUILDING_STYLES[b.type] || BUILDING_STYLES.house;
  const rng = makeRng(Math.floor(b.seed) + 17);
  const { x, y, w, h } = b;

  // Ground shadow.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetX = 20;
  ctx.shadowOffsetY = 24;
  ctx.fillStyle = s.floorB;
  roundRect(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.restore();

  // Floor.
  const fg = ctx.createLinearGradient(x, y, x + w, y + h);
  fg.addColorStop(0, s.floorA);
  fg.addColorStop(1, s.floorB);
  ctx.fillStyle = fg;
  roundRect(ctx, x, y, w, h, 4);
  ctx.fill();

  ctx.save();
  roundRect(ctx, x + WALL_T, y + WALL_T, w - WALL_T * 2, h - WALL_T * 2, 2);
  ctx.clip();

  // Floor slab seams.
  ctx.strokeStyle = 'rgba(15, 16, 13, 0.11)';
  ctx.lineWidth = 1.5;
  for (let gx = x + WALL_T + 56; gx < x + w - WALL_T; gx += 56) {
    ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke();
  }
  for (let gy = y + WALL_T + 56; gy < y + h - WALL_T; gy += 56) {
    ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  for (let gx = x + WALL_T + 58; gx < x + w - WALL_T; gx += 56) {
    ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke();
  }

  // Grime / stains.
  for (let i = 0; i < 6; i++) {
    const sx = x + rng.range(WALL_T + 20, w - WALL_T - 20);
    const sy = y + rng.range(WALL_T + 20, h - WALL_T - 20);
    const sr = rng.range(12, 36);
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
    g.addColorStop(0, `rgba(20, 18, 12, ${rng.range(0.08, 0.18).toFixed(3)})`);
    g.addColorStop(1, 'rgba(20, 18, 12, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, TAU); ctx.fill();
  }

  // Type-specific floor decoration (kept in the left room when there is a divider).
  const roomW = b.interior ? w * 0.5 - WALL_T : w;
  const rx = x + WALL_T + 22;
  const ry = y + WALL_T + 22;
  const rw = Math.max(50, roomW - 44 - WALL_T);
  const rh = h - WALL_T * 2 - 44;

  if (b.type === 'house' || b.type === 'shop') {
    // Woven rug.
    const rugW = Math.min(rw, w * 0.36);
    const rugH = Math.min(rh, h * 0.34);
    const rugX = rx + (rw - rugW) * 0.5;
    const rugY = ry + (rh - rugH) * 0.52;
    roundRect(ctx, rugX, rugY, rugW, rugH, 4);
    ctx.fillStyle = b.type === 'shop' ? 'rgba(118, 55, 37, 0.72)' : 'rgba(116, 69, 49, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 203, 155, 0.35)';
    ctx.lineWidth = 3;
    roundRect(ctx, rugX + 7, rugY + 7, rugW - 14, rugH - 14, 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(28, 22, 16, 0.28)';
    ctx.lineWidth = 2;
    for (let k = 1; k <= 2; k++) {
      const off = (rugH / 3) * k;
      ctx.beginPath(); ctx.moveTo(rugX + 12, rugY + off); ctx.lineTo(rugX + rugW - 12, rugY + off); ctx.stroke();
    }
    ctx.save();
    ctx.translate(rugX + rugW / 2, rugY + rugH / 2);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = 'rgba(240, 212, 165, 0.25)';
    ctx.lineWidth = 2.5;
    const d = Math.min(rugW, rugH) * 0.2;
    ctx.strokeRect(-d, -d, d * 2, d * 2);
    ctx.restore();
  } else if (b.type === 'military') {
    // Hazard chevrons near the upper wall.
    ctx.save();
    ctx.globalAlpha = 0.42;
    for (let hx = rx; hx < rx + rw - 12; hx += 26) {
      ctx.fillStyle = 'rgba(20, 23, 20, 0.8)';
      ctx.beginPath();
      ctx.moveTo(hx, ry);
      ctx.lineTo(hx + 13, ry);
      ctx.lineTo(hx + 25, ry + 12);
      ctx.lineTo(hx + 12, ry + 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = s.accent;
      ctx.beginPath();
      ctx.moveTo(hx + 13, ry);
      ctx.lineTo(hx + 26, ry);
      ctx.lineTo(hx + 38, ry + 12);
      ctx.lineTo(hx + 25, ry + 12);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // Stencilled unit mark.
    ctx.save();
    ctx.fillStyle = 'rgba(222, 226, 180, 0.22)';
    ctx.font = '700 26px "Barlow Condensed", sans-serif';
    ctx.fillText(b.id.replace('b', 'UNIT 0'), rx + 4, ry + 46);
    ctx.restore();
  } else if (b.type === 'factory') {
    // Steel floor plates and oil.
    ctx.strokeStyle = 'rgba(20, 22, 22, 0.32)';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry + rh * 0.12, rw * 0.62, rh * 0.34);
    ctx.strokeRect(rx + rw * 0.42, ry + rh * 0.56, rw * 0.5, rh * 0.3);
    ctx.fillStyle = 'rgba(155, 155, 140, 0.07)';
    ctx.fillRect(rx + 3, ry + rh * 0.12 + 3, rw * 0.62 - 6, rh * 0.34 - 6);
    for (let i = 0; i < 4; i++) {
      const ox = rx + rng.range(20, rw - 20);
      const oy = ry + rng.range(20, rh - 20);
      const orr = rng.range(9, 23);
      ctx.fillStyle = 'rgba(12, 12, 11, 0.26)';
      ctx.beginPath(); ctx.ellipse(ox, oy, orr * 1.4, orr * 0.7, rng() * 3, 0, TAU); ctx.fill();
    }
  } else if (b.type === 'barn') {
    // Plank floor + hay.
    ctx.strokeStyle = 'rgba(30, 23, 15, 0.24)';
    ctx.lineWidth = 2;
    for (let gy = y + WALL_T + 26; gy < y + h - WALL_T; gy += 28) {
      ctx.beginPath(); ctx.moveTo(x + WALL_T, gy); ctx.lineTo(x + w - WALL_T, gy); ctx.stroke();
    }
    ctx.save();
    ctx.translate(rx + 26, ry + rh - 38);
    ctx.rotate(0.12);
    ctx.fillStyle = 'rgba(196, 160, 78, 0.72)';
    roundRect(ctx, -26, -20, 52, 40, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(90, 62, 22, 0.45)';
    ctx.lineWidth = 2;
    for (let k = -14; k <= 14; k += 7) { ctx.beginPath(); ctx.moveTo(k, -18); ctx.lineTo(k, 18); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(-24, 0); ctx.lineTo(24, 0); ctx.stroke();
    ctx.restore();
  }
  ctx.restore(); // end floor clip

  // Door thresholds.
  for (const side of b.doors) {
    ctx.fillStyle = 'rgba(18, 20, 16, 0.32)';
    ctx.fillStyle = 'rgba(232, 212, 165, 0.2)';
    if (side === 'n') ctx.fillRect(x + w / 2 - DOOR_GAP / 2, y + 2, DOOR_GAP, 5);
    if (side === 's') ctx.fillRect(x + w / 2 - DOOR_GAP / 2, y + h - 7, DOOR_GAP, 5);
    if (side === 'w') ctx.fillRect(x + 2, y + h / 2 - DOOR_GAP / 2, 5, DOOR_GAP);
    if (side === 'e') ctx.fillRect(x + w - 7, y + h / 2 - DOOR_GAP / 2, 5, DOOR_GAP);
  }

  // Walls.
  for (const wl of b.walls) {
    const horizontal = wl.w >= wl.h;
    ctx.fillStyle = 'rgba(12, 13, 11, 0.62)';
    ctx.fillRect(wl.x - 1.5, wl.y - 1.5, wl.w + 3, wl.h + 3);
    ctx.fillStyle = s.wall;
    ctx.fillRect(wl.x, wl.y, wl.w, wl.h);
    if (horizontal) {
      ctx.fillStyle = s.wallTop;
      ctx.fillRect(wl.x, wl.y, wl.w, 5);
      ctx.fillStyle = s.wallDark;
      ctx.fillRect(wl.x, wl.y + wl.h - 4, wl.w, 4);
      ctx.fillStyle = 'rgba(18, 18, 14, 0.16)';
      const n = Math.floor(wl.w / 46);
      for (let i = 1; i <= n; i++) ctx.fillRect(wl.x + i * 46, wl.y + 5, 1.6, wl.h - 9);
    } else {
      ctx.fillStyle = s.wallTop;
      ctx.fillRect(wl.x, wl.y, 5, wl.h);
      ctx.fillStyle = s.wallDark;
      ctx.fillRect(wl.x + wl.w - 4, wl.y, 4, wl.h);
      ctx.fillStyle = 'rgba(18, 18, 14, 0.16)';
      const n = Math.floor(wl.h / 46);
      for (let i = 1; i <= n; i++) ctx.fillRect(wl.x + 5, wl.y + i * 46, wl.w - 9, 1.6);
    }
  }
  // Reinforced corner posts.
  const corner = 25;
  for (const [cx, cy] of [[x - 2, y - 2], [x + w - corner + 2, y - 2], [x - 2, y + h - corner + 2], [x + w - corner + 2, y + h - corner + 2]]) {
    ctx.fillStyle = 'rgba(14, 15, 12, 0.6)';
    ctx.fillRect(cx - 1.5, cy - 1.5, corner + 3, corner + 3);
    ctx.fillStyle = s.wall;
    ctx.fillRect(cx, cy, corner, corner);
    ctx.fillStyle = s.wallTop;
    ctx.fillRect(cx, cy, corner, 5);
    ctx.fillStyle = s.accent;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(cx + 8, cy + 9, 9, 9);
    ctx.globalAlpha = 1;
  }
}

function drawProp(ctx, p) {
  const rng = makeRng(Math.floor(p.seed) + 5);
  const { x, y, w, h } = p;
  if (p.kind === 'container') {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetX = 10;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = p.color || '#a45638';
    roundRect(ctx, x, y, w, h, 4);
    ctx.fill();
    ctx.restore();
    // Corrugation.
    ctx.save();
    roundRect(ctx, x, y, w, h, 4);
    ctx.clip();
    const horizontal = w >= h;
    const len = horizontal ? w : h;
    for (let k = 6; k < len; k += 9) {
      ctx.fillStyle = 'rgba(0,0,0,0.17)';
      if (horizontal) ctx.fillRect(x + k, y, 2.6, h); else ctx.fillRect(x, y + k, w, 2.6);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      if (horizontal) ctx.fillRect(x + k + 2.6, y, 1.6, h); else ctx.fillRect(x, y + k + 2.6, w, 1.6);
    }
    // Rust patches.
    for (let i = 0; i < 4; i++) {
      const rx = x + rng.range(8, w - 8);
      const ry = y + rng.range(8, h - 8);
      ctx.fillStyle = 'rgba(48, 27, 16, 0.25)';
      ctx.beginPath(); ctx.ellipse(rx, ry, rng.range(4, 10), rng.range(3, 7), rng() * 3, 0, TAU); ctx.fill();
    }
    ctx.restore();
    // Frame + corner castings.
    ctx.strokeStyle = 'rgba(14, 14, 12, 0.55)';
    ctx.lineWidth = 5;
    roundRect(ctx, x + 2.5, y + 2.5, w - 5, h - 5, 3);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, x + 6, y + 6, w - 12, h - 12, 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(18, 18, 15, 0.5)';
    for (const [cx, cy] of [[x, y], [x + w - 12, y], [x, y + h - 12], [x + w - 12, y + h - 12]]) {
      ctx.fillRect(cx, cy, 12, 12);
    }
    ctx.fillStyle = 'rgba(240, 235, 215, 0.28)';
    ctx.font = '700 15px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(horizontal ? 'Z99 • CARGO' : 'Z99', x + w / 2, y + h / 2 + 5);
  } else if (p.kind === 'crates') {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 6;
    ctx.shadowOffsetY = 7;
    ctx.fillStyle = '#7d5f3f';
    roundRect(ctx, x, y, w, h, 3);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(38, 27, 16, 0.6)';
    ctx.lineWidth = 4;
    ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + 6, y + 6); ctx.lineTo(x + w - 6, y + h - 6); ctx.moveTo(x + w - 6, y + 6); ctx.lineTo(x + 6, y + h - 6); ctx.stroke();
    ctx.strokeStyle = 'rgba(235, 205, 150, 0.18)';
    ctx.lineWidth = 2;
    for (let k = 12; k < w - 6; k += 12) { ctx.beginPath(); ctx.moveTo(x + k, y + 5); ctx.lineTo(x + k, y + h - 5); ctx.stroke(); }
    ctx.fillStyle = 'rgba(225, 165, 60, 0.7)';
    ctx.fillRect(x + w * 0.3, y + h * 0.42, w * 0.4, 6);
  } else if (p.kind === 'sandbag') {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 5;
    ctx.shadowOffsetY = 6;
    const horizontal = w >= h;
    const n = horizontal ? Math.max(2, Math.round(w / 34)) : Math.max(2, Math.round(h / 34));
    for (let i = 0; i < n; i++) {
      const col = i % 2;
      const b = 34;
      if (horizontal) {
        const bx = x + i * (w / n);
        roundRect(ctx, bx + 1, y + 1 + (col ? 1 : -1), w / n - 2, h - 2, (h - 2) / 2);
      } else {
        const by = y + i * (h / n);
        roundRect(ctx, x + 1 + (col ? 1 : -1), by + 1, w - 2, h / n - 2, (w - 2) / 2);
      }
      ctx.fillStyle = col ? '#9b8967' : '#a99674';
      ctx.fill();
      ctx.strokeStyle = 'rgba(48, 38, 24, 0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 240, 200, 0.12)';
      if (horizontal) ctx.fillRect(x + i * (w / n) + 8, y + 4, w / n - 20, 3);
      else ctx.fillRect(x + 4, y + i * (h / n) + 8, 3, h / n - 20);
    }
    ctx.restore();
  } else if (p.kind === 'vehicle') {
    const horizontal = w >= h;
    const L = Math.max(w, h);
    const S = Math.min(w, h);
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    if (!horizontal) ctx.rotate(Math.PI / 2);
    drawVehicleLocal(ctx, L, S, p.color || '#8d4630', rng);
    ctx.restore();
  }
}

function drawVehicleLocal(ctx, L, S, color, rng) {
  // Wheels
  ctx.fillStyle = '#141615';
  for (const sx of [-L * 0.3, L * 0.28]) {
    for (const sy of [-S / 2 - 2, S / 2 - 7]) {
      roundRect(ctx, sx, sy, L * 0.18, 10, 4);
      ctx.fill();
    }
  }
  // Shadow + body
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 13;
  ctx.shadowOffsetX = 7;
  ctx.shadowOffsetY = 9;
  roundRect(ctx, -L / 2, -S / 2 + 2, L, S - 4, 12);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(14, 15, 13, 0.55)';
  ctx.lineWidth = 3;
  roundRect(ctx, -L / 2, -S / 2 + 2, L, S - 4, 12);
  ctx.stroke();
  // Roof highlight
  ctx.fillStyle = 'rgba(255, 235, 200, 0.11)';
  roundRect(ctx, -L / 2 + 8, -S / 2 + 5, L - 16, S * 0.3, 8);
  ctx.fill();
  // Cabin glass
  ctx.fillStyle = '#16262c';
  roundRect(ctx, -L * 0.14, -S / 2 + 8, L * 0.22, S - 16, 5);
  ctx.fill();
  roundRect(ctx, L * 0.14, -S / 2 + 9, L * 0.1, S - 18, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(140, 200, 215, 0.16)';
  roundRect(ctx, -L * 0.14 + 4, -S / 2 + 10, L * 0.08, S - 20, 3);
  ctx.fill();
  // Bonnet lines / vents
  ctx.strokeStyle = 'rgba(15, 15, 13, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(L * 0.14, -S * 0.2); ctx.lineTo(L * 0.42, -S * 0.2);
  ctx.moveTo(L * 0.14, S * 0.2); ctx.lineTo(L * 0.42, S * 0.2);
  ctx.stroke();
  // Lights
  ctx.fillStyle = 'rgba(255, 214, 130, 0.65)';
  ctx.fillRect(L / 2 - 7, -S / 2 + 8, 5, 9);
  ctx.fillRect(L / 2 - 7, S / 2 - 17, 5, 9);
  // Rust + looted doors
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = 'rgba(52, 30, 18, 0.26)';
    ctx.beginPath();
    ctx.ellipse(rng.range(-L * 0.3, L * 0.3), rng.range(-S * 0.3, S * 0.3), rng.range(5, 13), rng.range(3, 6), rng() * 3, 0, TAU);
    ctx.fill();
  }
}

function drawRock(ctx, rock) {
  const rng = makeRng(Math.floor(rock.seed) + 9);
  const { x, y, r } = rock;
  // Shadow
  ctx.fillStyle = 'rgba(5, 12, 10, 0.38)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.28, y + r * 0.35, r * 1.02, r * 0.72, 0.3, 0, TAU);
  ctx.fill();
  // Outline polygon
  const n = 9;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const rad = r * (0.82 + rng() * 0.26);
    pts.push([x + Math.cos(a) * rad, y + Math.sin(a) * rad * 0.86]);
  }
  const path = new Path2D();
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < n; i++) path.lineTo(pts[i][0], pts[i][1]);
  path.closePath();
  const g = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
  g.addColorStop(0, '#7f8580');
  g.addColorStop(0.45, '#5e6560');
  g.addColorStop(1, '#3a403d');
  ctx.fillStyle = g;
  ctx.fill(path);
  ctx.strokeStyle = 'rgba(15, 18, 16, 0.65)';
  ctx.lineWidth = 3;
  ctx.stroke(path);
  // Top facet highlight
  ctx.save();
  ctx.clip(path);
  ctx.fillStyle = 'rgba(235, 240, 225, 0.12)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.26, y - r * 0.34, r * 0.5, r * 0.26, -0.5, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20, 23, 21, 0.4)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.1, y - r * 0.55);
  ctx.lineTo(x + r * 0.12, y - r * 0.02);
  ctx.lineTo(x + r * 0.48, y + r * 0.16);
  ctx.stroke();
  ctx.fillStyle = 'rgba(70, 95, 55, 0.22)';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.2, y + r * 0.42, r * 0.42, r * 0.2, 0.2, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/** Small blurred-free helper so terrain can bake poles / thin details if needed later. */
export function drawMiniMarker(ctx, x, y, color, size = 8) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, y);
  ctx.closePath();
  ctx.fill();
}

export { WALL_T, DOOR_GAP, BUILDING_STYLES, LAND_RECT, BOUND_MIN, BOUND_MAX };
