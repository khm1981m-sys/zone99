import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/world.js';
import { WORLD_SIZE, LAND_MARGIN, POIS, ZONE_START } from '../src/config.js';
import { dist } from '../src/utils.js';

const world = generateWorld(9931);

test('world generation is deterministic for the same seed', () => {
  const again = generateWorld(9931);
  assert.equal(again.buildings.length, world.buildings.length);
  assert.equal(again.colliders.length, world.colliders.length);
  assert.equal(again.lootSpots.length, world.lootSpots.length);
  assert.deepEqual(
    again.buildings.map((b) => [b.x, b.y, b.w, b.h]),
    world.buildings.map((b) => [b.x, b.y, b.w, b.h]),
  );
});

test('world has the expected amount of content', () => {
  assert.ok(world.buildings.length >= 20, 'at least 20 buildings');
  assert.ok(world.colliders.length > 250, 'a few hundred colliders');
  assert.ok(world.lootSpots.length >= 45, 'loot spots across the map');
  assert.ok(world.trees.length >= 100, 'trees');
  assert.ok(world.rocks.length >= 30, 'rocks');
  assert.ok(world.props.length >= 20, 'props');
  for (const poi of POIS) {
    assert.ok(world.buildings.some((b) => dist(b.x, b.y, poi.x, poi.y) < poi.radius + 120), `POI ${poi.id} has buildings`);
  }
});

test('every loot spot and POI centre is on land inside the playable area', () => {
  for (const s of world.lootSpots) {
    assert.ok(s.x > LAND_MARGIN && s.x < WORLD_SIZE - LAND_MARGIN);
    assert.ok(s.y > LAND_MARGIN && s.y < WORLD_SIZE - LAND_MARGIN);
    assert.ok(world.isCircleFree(s.x, s.y, 8), `loot spot ${s.x},${s.y} should not be inside a wall`);
  }
  for (const poi of POIS) {
    assert.ok(dist(poi.x, poi.y, ZONE_START.x, ZONE_START.y) < ZONE_START.radius, `POI ${poi.id} is inside the starting zone`);
  }
});

test('isCircleFree rejects points inside colliders', () => {
  const c = world.colliders.find((x) => x.kind === 'wall' && x.w > 150);
  assert.ok(c, 'a long wall exists');
  assert.equal(world.isCircleFree(c.x + c.w / 2, c.y + c.h / 2, 8), false);
});

test('lineBlocked detects a wall between two points', () => {
  const c = world.colliders.find((x) => x.kind === 'wall' && x.w > 150 && x.h < 30);
  const x = c.x + c.w / 2;
  const y = c.y + c.h / 2;
  // Vertical segment straight through the horizontal wall.
  assert.equal(world.lineBlocked(x, c.y - 40, x, c.y + c.h + 40), true);
  // Segment that runs parallel just above the wall does not touch it.
  assert.equal(world.lineBlocked(c.x + 60, c.y - 1, c.x + 140, c.y - 1), false);
});

test('moveEntity never tunnels through a wall', () => {
  const c = world.colliders.find((x) => x.kind === 'wall' && x.w > 150 && x.h < 30);
  // Start just below the wall and try to run straight up through it.
  const startX = c.x + c.w / 2;
  const startY = c.y + c.h + 25;
  const res = world.moveEntity(startX, startY, 0, -4000, 14);
  assert.ok(res.y > c.y + c.h, `expected to stop below the wall at ${c.y + c.h}, got ${res.y}`);
  assert.equal(res.blockedY, true);
  assert.ok(world.isCircleFree(res.x, res.y, 12));
});

test('findFreeSpot returns a free point within the requested radius', () => {
  const poi = POIS[0];
  const spot = world.findFreeSpot(poi.x, poi.y, 20, poi.radius, Math.random, 18, 80);
  assert.ok(spot, 'a free spot should be found');
  assert.ok(world.isCircleFree(spot.x, spot.y, 16));
  assert.ok(dist(spot.x, spot.y, poi.x, poi.y) <= poi.radius + 1);
});

test('randomFreeSpotInCircle respects radius and clearance', () => {
  for (let i = 0; i < 20; i++) {
    const spot = world.randomFreeSpotInCircle(1800, 1810, 500, Math.random, 18, 100);
    assert.ok(spot, 'spot found');
    assert.ok(dist(spot.x, spot.y, 1800, 1810) <= 500 + 1);
    assert.ok(world.isCircleFree(spot.x, spot.y, 18));
  }
});

test('findPath connects two free points with a walkable path', () => {
  const a = world.randomFreeSpotInCircle(830, 880, 200, Math.random, 18, 100);
  const b = world.randomFreeSpotInCircle(2620, 800, 180, Math.random, 18, 100);
  assert.ok(a && b);
  const path = world.findPath(a.x, a.y, b.x, b.y);
  assert.ok(Array.isArray(path) && path.length >= 2, 'path returned');
  const last = path[path.length - 1];
  assert.ok(dist(last.x, last.y, b.x, b.y) < 40, 'path ends at destination');
  // The first waypoint must be reachable in a straight line from the start.
  assert.ok(world.walkClear(a.x, a.y, path[0].x, path[0].y, 16) || dist(a.x, a.y, path[0].x, path[0].y) < 45,
    'first waypoint is directly reachable');
  // Every segment should be walkable for a bot-sized body (short cuts inside a cell are fine).
  let prev = a;
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    assert.ok(world.walkClear(prev.x, prev.y, p.x, p.y, 13) || dist(prev.x, prev.y, p.x, p.y) < 50, `segment ${i} walkable`);
    prev = p;
  }
});

test('findPath snaps a goal inside a wall to the nearest free cell', () => {
  const a = world.randomFreeSpotInCircle(1750, 1720, 250, Math.random, 18, 100);
  const c = world.colliders.find((x) => x.kind === 'wall' && x.w > 150 && x.h < 30);
  const path = world.findPath(a.x, a.y, c.x + c.w / 2, c.y + c.h / 2);
  assert.ok(path && path.length >= 1, 'a path exists around the obstacle');
  const last = path[path.length - 1];
  assert.ok(world.isCircleFree(last.x, last.y, 14), 'last waypoint is a free spot');
  assert.ok(dist(last.x, last.y, c.x + c.w / 2, c.y + c.h / 2) < 260, 'snapped goal is near the requested point');
});
