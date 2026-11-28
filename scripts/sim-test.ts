/**
 * Headless tests for the simulation and protocol. Run with `npm test`.
 * The World has no DOM/network dependencies, so it runs directly in Node.
 */
import assert from 'node:assert/strict';
import { CONFIG } from '../src/game/config';
import { insideCage, pushOutOfCage } from '../src/game/cage';
import { blockedAt, BOARDWALK, HOUSES, houseFootprint, PROPS, resolveObstacles, SHAKE_SOLIDS, terrainAt, type Terrain } from '../src/game/map';
import { createPlayer, handPositions, stepPlayer } from '../src/game/player';
import { World } from '../src/game/world';
import { jumpIsNewer, parseClientMsg, parseRoute, buildJoinUrl } from '../src/net/protocol';

const DT = 1 / CONFIG.tickHz;
let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}`);
    throw e;
  }
}
const run = (w: World, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * CONFIG.tickHz); i++) w.step(DT);
};

/** A started world with one team-0 player at the origin facing +x and a single chicken. */
function setup(chickenX: number, chickenZ = 0) {
  const w = new World(7);
  const p = w.addPlayer({ name: 'a', token: 'token-aaaa', team: 0 });
  w.start();
  w.chickens.length = 1;
  const c = w.chickens[0];
  p.x = 0;
  p.z = 0;
  p.yaw = Math.PI / 2;
  c.x = chickenX;
  c.z = chickenZ;
  w.setInput(p.id, 0, 0, 0); // baseline jump counter
  return { w, p, c };
}
const press = (w: World, id: number, counter: number) => w.setInput(id, 0, 0, counter);

console.log('protocol');
test('parseClientMsg rejects garbage and clamps input', () => {
  assert.equal(parseClientMsg(null), null);
  assert.equal(parseClientMsg({ t: 'nope' }), null);
  assert.equal(parseClientMsg({ t: 'hello', token: 'short', name: 'x' }), null);
  assert.deepEqual(parseClientMsg({ t: 'input', seq: 1, x: 9, y: -9, j: 2.7 }), { t: 'input', seq: 1, x: 1, y: -1, j: 2 });
  assert.deepEqual(parseClientMsg({ t: 'input', seq: NaN, x: 'a', y: Infinity, j: 0 }), { t: 'input', seq: 0, x: 0, y: 0, j: 0 });
  assert.equal(parseClientMsg({ t: 'setTeam', team: 2 }), null);
  const hello = parseClientMsg({ t: 'hello', token: 'abcdefgh1234', name: '  <b>Ann</b>  long long long name ' });
  assert.ok(hello && hello.t === 'hello' && hello.name.length <= CONFIG.nameMax && !hello.name.includes('<'));
});
test('jump counter survives loss, duplicates and wraparound', () => {
  assert.ok(jumpIsNewer(1, 0));
  assert.ok(jumpIsNewer(5, 2)); // lost packets in between
  assert.ok(!jumpIsNewer(2, 2)); // duplicate
  assert.ok(!jumpIsNewer(1, 2)); // reordered
  assert.ok(jumpIsNewer(0, 0xffff)); // wrap
});
test('routing and join url', () => {
  assert.deepEqual(parseRoute(''), { mode: 'host' });
  assert.deepEqual(parseRoute('#/'), { mode: 'host' });
  assert.deepEqual(parseRoute('#/join?room=chk-abc123'), { mode: 'join', room: 'chk-abc123' });
  assert.equal(buildJoinUrl('http://x/y/', 'chk-1', { stun: true }), 'http://x/y/#/join?room=chk-1&stun=1');
});

console.log('player movement');
test('stick up moves the player toward -z (screen up)', () => {
  const { w, p } = setup(100);
  w.setInput(p.id, 0, 1, 0);
  run(w, 1);
  assert.ok(p.z < -5 && Math.abs(p.x) < 0.01, `z=${p.z} x=${p.x}`);
});
test('dive goes forward, rises, lands and recovers without control', () => {
  const { w, p } = setup(100);
  press(w, p.id, 1);
  w.step(DT);
  assert.equal(p.state, 'dive');
  let maxY = 0;
  while (p.state === 'dive') {
    w.step(DT);
    maxY = Math.max(maxY, p.y);
  }
  assert.equal(p.state, 'recover');
  assert.equal(p.y, 0);
  assert.ok(maxY > 0.4 && maxY < 1.5, `maxY=${maxY}`);
  assert.ok(p.x > 4 && p.x < 7, `dive distance x=${p.x}`);
  assert.ok(Math.abs(p.z) < 1e-6);
  // stick input is ignored while recovering
  w.setInput(p.id, 0, 1, 1);
  const z0 = p.z;
  run(w, CONFIG.player.recoverTime - 0.1);
  assert.equal(p.state, 'recover');
  assert.ok(Math.abs(p.z - z0) < 1e-6);
  run(w, 0.3);
  assert.ok(p.state === 'idle' || p.state === 'run');
});
test('a jump pressed just before recovery ends is buffered', () => {
  const { w, p } = setup(100);
  press(w, p.id, 1);
  while (p.state !== 'recover') w.step(DT);
  run(w, CONFIG.player.recoverTime - 0.08);
  press(w, p.id, 2);
  run(w, 0.2);
  assert.ok(['dive', 'recover'].includes(p.state) && p.stateTime < 0.3);
  assert.ok(p.x > 8, 'second dive moved further');
});
test('first packet after (re)join only syncs the jump counter', () => {
  const { w, p } = setup(100);
  w.setConnected(p.id, false);
  w.setConnected(p.id, true);
  w.setInput(p.id, 0, 0, 9000);
  w.step(DT);
  assert.equal(p.state, 'idle');
});
test('players are kept inside the arena', () => {
  const { w, p } = setup(100);
  w.setInput(p.id, 1, 0, 0);
  run(w, 10);
  assert.ok(p.x <= CONFIG.arena.halfW - CONFIG.player.radius + 1e-9);
});

console.log('catching');
test('diving into a chicken catches it', () => {
  const { w, p, c } = setup(2.2);
  press(w, p.id, 1);
  run(w, 0.3);
  assert.equal(c.state, 'carried');
  assert.equal(p.carrying, c.id);
});
test('hands are high while running: running into chickens does not catch', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const w = new World(seed);
    const p = w.addPlayer({ name: 'a', token: 'token-aaaa', team: 0 });
    w.start();
    w.chickens.length = 1;
    const c = w.chickens[0];
    p.x = -2;
    p.z = 0;
    p.yaw = Math.PI / 2;
    c.x = 2;
    c.z = 0;
    w.setInput(p.id, 1, 0, 0);
    for (let i = 0; i < 60; i++) {
      // stay right on the chicken's tail
      w.step(DT);
      assert.equal(c.state, 'free', `seed ${seed}: caught by running`);
    }
  }
});
test('a diver cannot grab a second chicken while carrying', () => {
  const { w, p, c } = setup(2.2);
  w.chickens.push({ ...c, id: 1, x: 2.6, z: 0.3 });
  press(w, p.id, 1);
  run(w, 0.5);
  assert.equal(w.chickens.filter((x) => x.state === 'carried').length, 1);
});
test('a chicken high in a hop cannot be reached by a diver', () => {
  const { w, p, c } = setup(2.2);
  c.y = 2;
  c.vy = 0;
  press(w, p.id, 1);
  w.step(DT);
  assert.equal(c.state, 'free');
});
test('diving while carrying drops the chicken, which cannot be re-grabbed instantly', () => {
  const { w, p, c } = setup(2.2);
  press(w, p.id, 1);
  run(w, 0.3);
  assert.equal(p.carrying, c.id);
  while (!['idle', 'run'].includes(p.state)) w.step(DT);
  press(w, p.id, 2);
  w.step(DT);
  assert.equal(p.carrying, null);
  assert.equal(c.state, 'free');
  assert.ok(c.immune > 0);
});
test('carrying slows the player down', () => {
  const { w, p } = setup(100);
  p.carrying = 0;
  w.chickens[0].state = 'carried';
  w.chickens[0].carrier = p.id;
  w.setInput(p.id, 0, 1, 0);
  run(w, 1);
  const ground = CONFIG.terrain[terrainAt(p.x, p.z)].speed;
  assert.ok(Math.abs(p.vz) <= CONFIG.player.runSpeed * CONFIG.player.carrySpeedMul * ground + 1e-6);
  assert.ok(Math.abs(p.vz) < CONFIG.player.runSpeed * ground - 0.5, 'slower than an empty-handed runner');
});

console.log('cages and scoring');
test('depositing in the own cage scores; the other cage does not', () => {
  const { w, p, c } = setup(100);
  c.state = 'carried';
  c.carrier = p.id;
  p.carrying = c.id;
  p.x = w.cages[1].x;
  p.z = w.cages[1].z;
  w.step(DT);
  assert.equal(w.scores[0], 0, 'enemy cage must not score');
  p.x = w.cages[0].x;
  p.z = w.cages[0].z;
  w.step(DT);
  assert.equal(w.scores[0], 1);
  assert.equal(c.state, 'caged');
  assert.equal(p.carrying, null);
  assert.equal(w.phase, 'ended', 'round ends when the last chicken is caged');
  assert.equal(w.winner(), 0);
});
test('chickens are pushed out of cages', () => {
  const cage = new World(1).cages[0];
  const pos = { x: cage.x + 0.5, z: cage.z + 0.2 };
  pushOutOfCage(cage, pos, CONFIG.chicken.radius);
  assert.ok(!insideCage(cage, pos.x, pos.z));
});
test('round ends on the timer', () => {
  const { w } = setup(100);
  w.timeLeft = 0.1;
  run(w, 0.5);
  assert.equal(w.phase, 'ended');
  assert.equal(w.winner(), null);
});

console.log('stealing and disconnects');
test('a diver knocks a chicken out of an opponent carrier', () => {
  const w = new World(3);
  const a = w.addPlayer({ name: 'a', token: 'token-aaaa', team: 0 });
  const b = w.addPlayer({ name: 'b', token: 'token-bbbb', team: 1 });
  w.start();
  w.chickens.length = 1;
  const c = w.chickens[0];
  c.x = 0;
  c.z = 15;
  c.state = 'carried';
  c.carrier = b.id;
  b.carrying = c.id;
  a.x = 0;
  a.z = 0;
  a.yaw = Math.PI / 2;
  b.x = 1.8;
  b.z = 0;
  w.setInput(a.id, 0, 0, 0);
  press(w, a.id, 1);
  run(w, 0.3);
  assert.equal(b.carrying, null);
  assert.equal(c.state, 'free');
  assert.equal(a.carrying, null, 'thief does not automatically get it');
});
test('teammates do not steal from each other', () => {
  const w = new World(3);
  const a = w.addPlayer({ name: 'a', token: 'token-aaaa', team: 0 });
  const b = w.addPlayer({ name: 'b', token: 'token-bbbb', team: 0 });
  w.start();
  w.chickens.length = 1;
  const c = w.chickens[0];
  c.state = 'carried';
  c.carrier = b.id;
  b.carrying = c.id;
  a.x = 0;
  a.z = 0;
  a.yaw = Math.PI / 2;
  b.x = 1.8;
  b.z = 0;
  w.setInput(a.id, 0, 0, 0);
  press(w, a.id, 1);
  run(w, 0.3);
  assert.equal(b.carrying, c.id);
});
test('a disconnecting carrier drops the chicken and is frozen', () => {
  const { w, p, c } = setup(2.2);
  press(w, p.id, 1);
  run(w, 0.3);
  assert.equal(p.carrying, c.id);
  w.setConnected(p.id, false);
  assert.equal(c.state, 'free');
  const x = p.x;
  w.setInput(p.id, 1, 0, 5);
  run(w, 1);
  assert.equal(p.x, x);
});
test('team switching only outside a running round, and balances new players', () => {
  const w = new World(1);
  const a = w.addPlayer({ name: 'a', token: 'token-aaaa' });
  const b = w.addPlayer({ name: 'b', token: 'token-bbbb' });
  assert.notEqual(a.team, b.team);
  assert.ok(w.setTeam(a.id, b.team));
  assert.notEqual(a.color, b.color);
  w.start();
  assert.ok(!w.setTeam(a.id, b.team === 0 ? 1 : 0));
});

console.log('chicken AI');
test('a calm chicken wanders slowly; a close player makes it flee and hop', () => {
  const { w, p, c } = setup(0, 8);
  p.x = -15; // far away
  p.z = -8;
  let maxSpeed = 0;
  for (let i = 0; i < 90; i++) {
    w.step(DT);
    maxSpeed = Math.max(maxSpeed, Math.hypot(c.vx, c.vz));
  }
  assert.ok(maxSpeed <= CONFIG.chicken.wanderSpeed * CONFIG.terrain.path.speed + 1e-6, `wander speed ${maxSpeed}`);

  // Now a player right next to it.
  p.x = c.x - 1.5;
  p.z = c.z;
  const d0 = Math.hypot(c.x - p.x, c.z - p.z);
  let hopped = false;
  for (let i = 0; i < 15; i++) {
    w.step(DT);
    hopped ||= c.y > 0;
  }
  assert.ok(hopped, 'panicked chicken hops');
  assert.ok(Math.hypot(c.x - p.x, c.z - p.z) > d0, 'chicken ran away');
});
test('fleeing chickens never leave the arena or enter a cage, even when cornered', () => {
  const w = new World(5);
  const p = w.addPlayer({ name: 'a', token: 'token-aaaa', team: 0 });
  w.start();
  for (const c of w.chickens) {
    c.x = -(CONFIG.arena.halfW - 2); // free corner (cages sit in the other two)
    c.z = CONFIG.arena.zMax - 2;
  }
  for (let i = 0; i < 300; i++) {
    // hunter orbits the chickens without diving
    p.x = -(CONFIG.arena.halfW - 6) + Math.sin(i / 10) * 2;
    p.z = CONFIG.arena.zMax - 6 + Math.cos(i / 10) * 2;
    w.step(DT);
    for (const c of w.chickens) {
      assert.ok(Math.abs(c.x) <= CONFIG.arena.halfW && c.z >= CONFIG.arena.zMin && c.z <= CONFIG.arena.zMax);
      for (const cage of w.cages) assert.ok(!insideCage(cage, c.x, c.z), 'chicken inside cage');
    }
  }
});

console.log('chicken AI (bots play a full round)');
test('chickens flee, stay in bounds, and can be caught by chasing bots', () => {
  const w = new World(42);
  const bots = [0, 1, 0, 1].map((team, i) => w.addPlayer({ name: `bot${i}`, token: `token-bot${i}x`, team: team as 0 | 1 }));
  for (const b of bots) w.setInput(b.id, 0, 0, 0);
  w.start();
  const counters = new Map(bots.map((b) => [b.id, 0]));
  let catches = 0;
  let deposits = 0;
  let drops = 0;

  for (let t = 0; t < 120 * CONFIG.tickHz && w.phase === 'playing'; t++) {
    for (const b of bots) {
      let tx: number;
      let tz: number;
      let wantDive = false;
      if (b.carrying !== null) {
        tx = w.cages[b.team].x;
        tz = w.cages[b.team].z;
      } else {
        let best = Infinity;
        tx = 0;
        tz = 0;
        for (const c of w.chickens) {
          if (c.state !== 'free') continue;
          const d = Math.hypot(c.x - b.x, c.z - b.z);
          if (d < best) {
            best = d;
            tx = c.x;
            tz = c.z;
          }
        }
        wantDive = best < 2.6 && ['idle', 'run'].includes(b.state);
      }
      const dx = tx - b.x;
      const dz = tz - b.z;
      const len = Math.hypot(dx, dz) || 1;
      const j = wantDive ? (counters.get(b.id)! + 1) & 0xffff : counters.get(b.id)!;
      counters.set(b.id, j);
      w.setInput(b.id, dx / len, -dz / len, j);
    }
    w.step(DT);
    for (const e of w.drainEvents()) {
      if (e.type === 'catch') catches++;
      if (e.type === 'score') deposits++;
      if (e.type === 'drop') drops++;
    }
    for (const c of w.chickens) {
      assert.ok(Number.isFinite(c.x + c.y + c.z), 'NaN position');
      assert.ok(Math.abs(c.x) <= CONFIG.arena.halfW && c.z >= CONFIG.arena.zMin && c.z <= CONFIG.arena.zMax, `chicken out of bounds ${c.x},${c.z}`);
      assert.ok(c.y >= 0);
    }
  }
  console.log(`      catches=${catches} deposits=${deposits} drops=${drops} scores=${w.scores} timeLeft=${w.timeLeft.toFixed(1)}`);
  assert.ok(catches > 0, 'bots should manage to catch at least one chicken');
});
test('hand positions follow the facing direction', () => {
  const { p } = setup(100);
  p.yaw = Math.PI / 2;
  const [l, r] = handPositions(p);
  assert.ok(l.x > p.x && r.x > p.x);
  assert.ok(Math.abs(l.z - r.z) > 0.5);
});

console.log('kampong terrain');
test('terrain lookup: priorities and zones', () => {
  assert.equal(terrainAt(0, BOARDWALK.z), 'boardwalk', 'boardwalk over the river');
  assert.equal(terrainAt(0, BOARDWALK.z, true), 'water', 'water under the boardwalk');
  assert.equal(terrainAt(-10, -12), 'water');
  assert.equal(terrainAt(-15, 5), 'mud');
  assert.equal(terrainAt(-1, 7.2), 'water', 'village pond');
  assert.equal(terrainAt(0, 2.5), 'path');
  assert.equal(terrainAt(-17, -1), 'grass');
});

/** Distance covered in `sec` seconds of full-speed running on a fixed terrain. */
function runDistance(terrain: Terrain, sec = 0.5): number {
  const p = createPlayer({ id: 1, token: 'token-run1', name: 'r', team: 0, color: '#fff' });
  p.input = { x: 1, y: 0 };
  for (let i = 0; i < Math.round(sec * CONFIG.tickHz); i++) stepPlayer(p, DT, terrain);
  return p.x;
}
test('mud and water slow the player down, the path speeds them up', () => {
  const grass = runDistance('grass');
  assert.ok(runDistance('mud') < grass * 0.75, 'mud slower');
  assert.ok(runDistance('water') < runDistance('mud'), 'water slowest');
  assert.ok(runDistance('path') > grass, 'path faster');
});
test('belly-slides last longer in mud and stop short in water', () => {
  const slide = (terrain: Terrain) => {
    const p = createPlayer({ id: 1, token: 'token-sld1', name: 's', team: 0, color: '#fff' });
    p.state = 'recover';
    p.vx = CONFIG.player.diveSpeed;
    for (let i = 0; i < Math.round(CONFIG.player.recoverTime * CONFIG.tickHz) - 1; i++) stepPlayer(p, DT, terrain);
    return p.x;
  };
  assert.ok(slide('mud') > slide('grass'), 'mud slide longer');
  assert.ok(slide('water') < slide('grass'), 'water slide shorter');
});
test('cannot dive while wading in water', () => {
  const p = createPlayer({ id: 1, token: 'token-dwt1', name: 'd', team: 0, color: '#fff' });
  p.jumpBuffer = 0.2;
  stepPlayer(p, DT, 'water');
  assert.notEqual(p.state, 'dive');
  assert.equal(p.jumpBuffer, 0);
  p.jumpBuffer = 0.2;
  stepPlayer(p, DT, 'grass');
  assert.equal(p.state, 'dive');
});
test('obstacles push circles out (houses and props are solid)', () => {
  const h = HOUSES[5]; // land house
  const fp = houseFootprint(h);
  const pos = { x: fp.x, z: fp.z };
  assert.ok(resolveObstacles(pos, 0.5), 'inside a house gets pushed');
  assert.ok(!blockedAt(pos.x, pos.z, 0.49), 'and ends up outside');
  const palm = PROPS.find((p) => p.kind === 'palm')!;
  const q = { x: palm.x + 0.1, z: palm.z };
  assert.ok(resolveObstacles(q, 0.5));
  assert.ok(Math.hypot(q.x - palm.x, q.z - palm.z) >= 0.45 + 0.5 - 1e-9);
});
test('no pockets: obstacle pushing always frees a player-sized circle', () => {
  for (let x = -CONFIG.arena.halfW; x <= CONFIG.arena.halfW; x += 0.15) {
    for (let z = CONFIG.arena.zMin; z <= CONFIG.arena.zMax; z += 0.15) {
      if (blockedAt(x, z, 0.001)) continue; // a centre inside a solid is unreachable
      const p = { x, z };
      resolveObstacles(p, CONFIG.player.radius);
      resolveObstacles(p, CONFIG.player.radius);
      assert.ok(!blockedAt(p.x, p.z, CONFIG.player.radius - 0.04), `stuck pocket near ${x.toFixed(2)},${z.toFixed(2)}`);
    }
  }
});
test('spawns land on clear dry ground, whatever the seed', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const w = new World(seed);
    const players = [0, 1, 0, 1].map((team, i) => w.addPlayer({ name: `p${i}`, token: `token-sp${i}xxx`, team: team as 0 | 1 }));
    w.start();
    for (const p of players) {
      assert.ok(!blockedAt(p.x, p.z, CONFIG.player.radius - 1e-3), `player blocked (seed ${seed})`);
      assert.ok(['grass', 'path'].includes(terrainAt(p.x, p.z)), `player in ${terrainAt(p.x, p.z)} (seed ${seed})`);
    }
    for (const c of w.chickens) {
      assert.ok(!blockedAt(c.x, c.z, CONFIG.chicken.radius - 1e-3), `chicken blocked (seed ${seed})`);
      assert.ok(['grass', 'path'].includes(terrainAt(c.x, c.z)), `chicken in ${terrainAt(c.x, c.z)} (seed ${seed})`);
    }
  }
});

/** A bot round; returns how often free chickens stood in water/mud, and checks nobody ever overlaps a solid. */
function hazardRound(seed: number): { hazard: number; total: number } {
  const w = new World(seed);
  const bots = [0, 1, 0, 1].map((team, i) => w.addPlayer({ name: `b${i}`, token: `token-hz${i}xxx`, team: team as 0 | 1 }));
  for (const b of bots) w.setInput(b.id, 0, 0, 0);
  w.start();
  const counters = new Map(bots.map((b) => [b.id, 0]));
  let hazard = 0;
  let total = 0;
  for (let t = 0; t < 60 * CONFIG.tickHz && w.phase === 'playing'; t++) {
    for (const b of bots) {
      let best = Infinity;
      let tx = 0;
      let tz = 0;
      if (b.carrying !== null) {
        tx = w.cages[b.team].x;
        tz = w.cages[b.team].z;
      } else {
        for (const c of w.chickens) {
          if (c.state !== 'free') continue;
          const d = Math.hypot(c.x - b.x, c.z - b.z);
          if (d < best) [best, tx, tz] = [d, c.x, c.z];
        }
      }
      const dx = tx - b.x;
      const dz = tz - b.z;
      const len = Math.hypot(dx, dz) || 1;
      const dive = b.carrying === null && best < 2.6 && ['idle', 'run'].includes(b.state);
      const j = dive ? (counters.get(b.id)! + 1) & 0xffff : counters.get(b.id)!;
      counters.set(b.id, j);
      w.setInput(b.id, dx / len, -dz / len, j);
    }
    w.step(DT);
    w.drainEvents();
    for (const b of bots) assert.ok(!blockedAt(b.x, b.z, CONFIG.player.radius - 0.02), `player inside a solid at ${b.x},${b.z}`);
    for (const c of w.chickens) {
      if (c.state !== 'free') continue;
      assert.ok(!blockedAt(c.x, c.z, CONFIG.chicken.radius - 0.02), `chicken inside a solid at ${c.x},${c.z}`);
      total++;
      const ter = terrainAt(c.x, c.z);
      if (ter === 'water' || ter === 'mud') hazard++;
    }
  }
  return { hazard, total };
}
test('players and chickens never overlap solids; chickens avoid water and mud', () => {
  const sum = { hazard: 0, total: 0 };
  const control = { hazard: 0, total: 0 };
  const penalties = CONFIG.chickenTerrainPenalty as Record<string, number>; // mutable view, restored below
  const saved = { ...penalties };
  for (const seed of [3, 11, 42]) {
    const a = hazardRound(seed);
    sum.hazard += a.hazard;
    sum.total += a.total;
    for (const k of Object.keys(saved)) penalties[k] = 0;
    const b = hazardRound(seed);
    Object.assign(penalties, saved);
    control.hazard += b.hazard;
    control.total += b.total;
  }
  const f = sum.hazard / sum.total;
  const fc = control.hazard / control.total;
  console.log(`      time in water/mud: ${(f * 100).toFixed(2)}% (avoiding) vs ${(fc * 100).toFixed(2)}% (no avoidance)`);
  assert.ok(f < fc * 0.6, 'chickens steer around hazards much more than the control');
});

console.log('interactive props');
test('a player shoves a jar, which slides and stops', () => {
  const { w, p } = setup(100);
  const i = PROPS.findIndex((o) => o.kind === 'jar');
  const jar = w.bodies.find((b) => b.prop === i)!;
  p.x = jar.x - 2;
  p.z = jar.z;
  w.setInput(p.id, 1, 0, 0);
  run(w, 1.2);
  assert.ok(jar.x > jar.homeX + 1, `jar moved ${jar.x - jar.homeX}`);
  assert.ok(Math.hypot(jar.x - p.x, jar.z - p.z) >= CONFIG.player.radius + jar.r - 0.02, 'player not inside the jar');
  assert.ok(w.drainEvents().some((e) => e.type === 'propHit' && e.part === 'body'));
  w.setInput(p.id, 0, 0, 0);
  run(w, 6);
  assert.ok(Math.hypot(jar.vx, jar.vz) < 0.01, 'jar came to rest');
  assert.ok(!blockedAt(jar.x, jar.z, jar.r - 0.05), 'jar not stuck inside a solid');
});
test('running into a palm shakes it; hits eventually drop coconuts that fall and roll', () => {
  const { w, p } = setup(100);
  const s = SHAKE_SOLIDS.find((o) => PROPS[o.prop].kind === 'palm')!;
  let hits = 0;
  for (let k = 0; k < 14; k++) {
    p.x = s.x;
    p.z = s.z + 3;
    p.state = 'idle';
    w.setInput(p.id, 0, 1, 0);
    run(w, 0.7);
    hits += w.drainEvents().filter((e) => e.type === 'propHit' && e.part === 'trunk' && e.prop === s.prop).length;
  }
  assert.ok(hits >= 5, `palm hits ${hits}`);
  const fallen = w.bodies.filter((b) => b.kind === 'coconut');
  assert.ok(fallen.length >= 1, 'some coconuts fell');
  assert.equal(fallen.length + w.nuts[s.prop], CONFIG.props.nutsPerPalm, 'coconuts are conserved');
  run(w, 1.5);
  assert.ok(fallen.every((b) => b.y === 0), 'coconuts land');
  // Round reset re-hangs them and puts the movables home.
  w.toLobby();
  assert.equal(w.bodies.filter((b) => b.kind === 'coconut').length, 0);
  assert.equal(w.nuts[s.prop], CONFIG.props.nutsPerPalm);
});
test('running through hanging washing swings the shirts', () => {
  const { w, p } = setup(100);
  const i = PROPS.findIndex((o) => o.kind === 'clothesline');
  const line = PROPS[i];
  p.x = line.x;
  p.z = line.z + 2.5;
  w.setInput(p.id, 0, 1, 0);
  run(w, 1);
  assert.ok(w.drainEvents().some((e) => e.type === 'propHit' && e.part === 'line' && e.prop === i));
});
test('chickens cannot stand inside a moved prop', () => {
  const { w, c } = setup(100);
  const jar = w.bodies.find((b) => b.kind === 'jar')!;
  c.x = jar.x + 0.05;
  c.z = jar.z;
  w.step(DT);
  assert.ok(Math.hypot(c.x - jar.x, c.z - jar.z) >= CONFIG.chicken.radius + jar.r - 0.02);
});

console.log(`\n${passed} tests passed`);
