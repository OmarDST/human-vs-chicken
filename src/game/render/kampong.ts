import * as THREE from 'three';
import { CONFIG } from '../config';
import { makeCages, makeCenterCage } from '../cage';
import { BOARDWALK, HOUSES, PROPS, type House } from '../map';
import type { GameMode } from '../../net/protocol';
import { bake, between, box, cone, cyl, hash, ico, put, span } from './geo';
import { buildHouse } from './houses';
import { makeLabel } from './labels';
import { C, lampGlow, mat } from './materials';
import { buildProp, type Animated } from './props';

const INTERACTIVE = new Set(['palm', 'banana', 'clothesline', 'jar', 'crate', 'woodpile']);

export interface Kampong {
  /** Merged static scenery (a handful of draw calls). */
  statics: THREE.Group;
  /** Meshes that move (flag, boat), updated through `animated`. */
  dynamics: THREE.Group;
  animated: Animated[];
  /** Scenery that only exists in one game mode (corner houses + coops, or the middle house + coop). */
  modes: Record<GameMode, THREE.Group>;
  /** Coop name signs per mode (sprites keep their own materials). */
  signs: Record<GameMode, THREE.Sprite[]>;
}

/** A bamboo pen: `hw` runs along the pen's open axis (local x), `hd` across it; `rot` turns it in the world. */
interface CoopSpec {
  x: number;
  z: number;
  hw: number;
  hd: number;
  rot: number;
  inward: 1 | -1;
  color: string;
  name: string;
  seed: number;
}

const { halfW: HW } = CONFIG.arena;

function boardwalk(root: THREE.Group): void {
  const x0 = BOARDWALK.x - BOARDWALK.hw;
  const x1 = BOARDWALK.x + BOARDWALK.hw;
  const z0 = BOARDWALK.z - BOARDWALK.hd;
  const z1 = BOARDWALK.z + BOARDWALK.hd;
  const top = 0.16;
  const plankA = mat('#b98a54', 0.9);
  const plankB = mat('#a87a47', 0.9);
  const plankC = mat('#c79a62', 0.9);
  const mats = [plankA, plankB, plankC];
  let i = 0;
  for (let x = x0; x < x1 - 0.1; x += 0.4) {
    put(root, box(0.36, 0.07, z1 - z0 + 0.1), mats[(i++ + Math.floor(hash(x) * 3)) % 3], x + 0.18, top - 0.035, (z0 + z1) / 2);
  }
  const beam = mat(C.woodDark, 0.9);
  for (const z of [z0 + 0.2, z1 - 0.2]) span(root, beam, x0, top - 0.17, z - 0.07, x1, top - 0.07, z + 0.07);
  for (let x = x0 + 0.5; x <= x1; x += 3) {
    for (const z of [z0 + 0.12, z1 - 0.12]) {
      put(root, cyl(0.09, 0.11, 1.0, 6), beam, x, top - 0.45, z);
      put(root, cyl(0.1, 0.1, 0.06, 6), mat('#3d2a1a', 0.9), x, top + 0.04, z);
    }
  }
  // end posts with a low rope rail on the river side only at the very ends
  for (const x of [x0, x1]) {
    put(root, cyl(0.1, 0.1, 0.9, 6), beam, x, top + 0.4, (z0 + z1) / 2);
    put(root, ico(0.12), mat('#e6b94a', 0.35, 0.6), x, top + 0.9, (z0 + z1) / 2);
  }
}

/** Bamboo pen for a team: open towards the field, banners on the posts, sign on the back. */
function coop(root: THREE.Group, spec: CoopSpec, signs: THREE.Sprite[]): void {
  const teamColor = spec.color;
  const team = mat(teamColor, 0.6);
  const bamboo = mat(C.bamboo, 0.8);
  const bambooDark = mat(C.bambooDark, 0.85);
  const rope = mat(C.rope, 1);
  const g = new THREE.Group();
  g.position.set(spec.x, 0, spec.z);
  g.rotation.y = spec.rot;
  root.add(g);
  const { hw, hd, inward } = spec;
  const outer = -inward * hw;
  const inner = inward * hw;

  // Straw floor with a team-coloured frame.
  put(g, box(hw * 2, 0.05, hd * 2), mat('#d8c27a', 1), 0, 0.025, 0).castShadow = false;
  for (const s of [-1, 1]) {
    put(g, box(hw * 2, 0.07, 0.14), team, 0, 0.035, s * (hd - 0.07)).castShadow = false;
    put(g, box(0.14, 0.07, hd * 2), team, s * (hw - 0.07), 0.035, 0).castShadow = false;
  }
  for (let i = 0; i < 22; i++) {
    put(g, box(0.5, 0.02, 0.06), mat('#f0dc8a', 1), (hash(spec.seed * 40 + i) - 0.5) * (hw * 1.6), 0.07, (hash(spec.seed * 40 + i + 9) - 0.5) * (hd * 1.6), 0, hash(i) * 3, 0).castShadow = false;
  }

  // Fence: posts, rails and sparse slats along the two long sides and the outer end.
  const H = 1.05;
  const run = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(2, Math.round(len / 0.85));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      put(g, cyl(0.06, 0.06, H + 0.15, 5), bambooDark, ax + (bx - ax) * t, (H + 0.15) / 2, az + (bz - az) * t);
    }
    for (const y of [0.3, 0.62, 0.95]) between(g, bamboo, new THREE.Vector3(ax, y, az), new THREE.Vector3(bx, y, bz), 0.04, 5);
    const m = Math.round(len / 0.42);
    for (let i = 1; i < m; i++) {
      const t = i / m;
      put(g, cyl(0.025, 0.025, 0.85, 4), bamboo, ax + (bx - ax) * t, 0.48, az + (bz - az) * t);
    }
  };
  run(-hw, -hd, hw, -hd);
  run(-hw, hd, hw, hd);
  run(outer, -hd, outer, hd);

  // Tall corner posts at the opening, with a team pennant and a bunting garland across.
  for (const s of [-1, 1]) {
    put(g, cyl(0.1, 0.12, 2.6, 6), team, inner, 1.3, s * hd);
    put(g, cone(0.16, 0.25, 6), mat('#e6b94a', 0.4, 0.5), inner, 2.72, s * hd);
    put(g, new THREE.CircleGeometry(0.35, 3), mat(teamColor, 0.7, 0, { side: THREE.DoubleSide }), inner - inward * 0.1, 2.25, s * hd + s * 0.0, 0, Math.PI / 2, Math.PI / 2);
  }
  const garland: THREE.Vector3[] = [];
  const N = 12;
  for (let i = 0; i <= N; i++) garland.push(new THREE.Vector3(inner, 2.35 - Math.sin((i / N) * Math.PI) * 0.4, -hd + (i / N) * hd * 2));
  for (let i = 0; i < N; i++) between(g, rope, garland[i], garland[i + 1], 0.012, 3);
  const tri = new THREE.CircleGeometry(0.17, 3);
  for (let i = 1; i < N; i++) {
    put(g, tri, mat(i % 2 ? teamColor : '#fff4d6', 0.9, 0, { side: THREE.DoubleSide }), inner, garland[i].y - 0.14, garland[i].z, 0, Math.PI / 2, Math.PI);
  }

  // Hanging lantern in the middle of the garland (lit at night).
  put(g, box(0.02, 0.3, 0.02), mat(C.woodDark, 0.9), inner, 1.85, 0);
  put(g, cyl(0.1, 0.12, 0.26, 6), lampGlow, inner, 1.6, 0);

  // Name board on two posts at the back.
  const bx = outer - inward * 0.0;
  const bh = hd - 0.4;
  for (const s of [-1, 1]) put(g, cyl(0.08, 0.1, 2.5, 6), mat(C.woodDark, 0.9), bx, 1.25, s * bh);
  put(g, box(0.12, 0.8, bh * 2 + 0.4), mat('#5a3a22', 0.85), bx, 2.55, 0);
  put(g, box(0.14, 0.62, bh * 2 + 0.2), team, bx + inward * 0.02, 2.55, 0);
  const sign = makeLabel(spec.name, teamColor, 3.2, 0.8);
  // Floats over the pen's centre so it never sits on the screen edge.
  const lx = bx + inward * 1.2;
  sign.position.set(spec.x + lx * Math.cos(spec.rot), 3.1, spec.z - lx * Math.sin(spec.rot));
  signs.push(sign);
}

const hill = (root: THREE.Group, x: number, z: number, sx: number, sy: number, sz: number, color: string) => {
  put(root, ico(1, 1), mat(color, 1), x, -sy * 0.15, z, 0, hash(x) * 3, 0, sx, sy, sz).castShadow = false;
};

/** Distant bank, houses, a golden-domed mosque and hills, so the top of the screen is not empty. */
function backdrop(root: THREE.Group, animated: Animated[]): void {
  for (let x = -40; x <= 40; x += 6.5) {
    const g = buildProp({ kind: 'palm', x: x + hash(x) * 2, z: -32.5 - hash(x * 2) * 2, rot: x, scale: 1.1 + hash(x * 3) * 0.4 }, animated);
    root.add(g);
  }
  const far: House[] = [];
  const walls = ['#d8c9a4', '#c99a62', '#9fc4b4', '#e6d3a3', '#b98558'];
  const roofs: House['roof'][] = ['zinc', 'rust', 'attap', 'zinc', 'rust'];
  for (let i = 0; i < 9; i++) {
    far.push({ kind: 'land', x: -36 + i * 9 + hash(i) * 2, z: -36.5 - hash(i + 4) * 3, w: 5, d: 3, roof: roofs[i % 5], wall: walls[i % 5], trim: '#5f3a20' });
  }
  far.forEach((h, i) => {
    const g = buildHouse(h, i);
    g.position.set(h.x, 0, h.z);
    g.scale.setScalar(1.25);
    root.add(g);
  });

  // Mosque: white block, arches band, gold dome and a minaret.
  const m = new THREE.Group();
  m.position.set(8, 0, -44);
  m.scale.setScalar(2.2);
  const white = mat('#f4efe3', 0.7);
  const gold = mat('#e6b94a', 0.3, 0.9);
  put(m, box(5, 2.4, 5), white, 0, 1.2, 0);
  put(m, box(5.4, 0.25, 5.4), mat('#d9d2bf', 0.7), 0, 2.5, 0);
  put(m, new THREE.SphereGeometry(1.7, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), gold, 0, 2.6, 0);
  put(m, cone(0.14, 0.7, 6), gold, 0, 4.6, 0);
  for (const sx of [-1, 1]) {
    put(m, cyl(0.25, 0.3, 4.8, 8), white, sx * 3.6, 2.4, 3.0);
    put(m, cone(0.38, 0.9, 8), gold, sx * 3.6, 5.2, 3.0);
  }
  for (const x of [-1.6, 0, 1.6]) put(m, box(0.8, 1.5, 0.1), mat('#2f6f8f', 0.5), x, 1.1, 2.52);
  root.add(m);

  hill(root, -30, -62, 34, 9, 12, '#3f8a4a');
  hill(root, 8, -70, 40, 13, 14, '#376f48');
  hill(root, 46, -60, 30, 8, 11, '#3f8a4a');
  hill(root, -62, -40, 18, 7, 22, '#356f48');
  hill(root, 66, -35, 18, 6, 20, '#356f48');
}

export function buildKampong(): Kampong {
  const staticRoot = new THREE.Group();
  const modeRoots: Record<GameMode, THREE.Group> = { hvh: new THREE.Group(), hvc: new THREE.Group() };
  const dynamics = new THREE.Group();
  const animated: Animated[] = [];
  const signs: Record<GameMode, THREE.Sprite[]> = { hvh: [], hvc: [] };

  boardwalk(staticRoot);

  HOUSES.forEach((h, i) => {
    const g = buildHouse(h, i);
    g.position.set(h.x, 0, h.z);
    if (h.flip) g.rotation.y = Math.PI;
    (h.only ? modeRoots[h.only] : staticRoot).add(g);
  });
  // Extra stilt houses along the river, beyond the playfield.
  for (const [x, roof] of [[-HW - 8.5, 'rust'], [HW + 8.5, 'zinc']] as [number, House['roof']][]) {
    const h: House = { kind: 'stilt', x, z: HOUSES[0].z, w: 5, d: 2.8, roof, wall: '#d6b98a', trim: '#6b4426' };
    const g = buildHouse(h, 1);
    g.position.set(x, 0, h.z);
    staticRoot.add(g);
  }

  for (const p of PROPS) {
    if (INTERACTIVE.has(p.kind)) continue; // built by render/interactive.ts
    const g = buildProp(p, animated);
    if (p.kind === 'flagpole' || p.kind === 'boat') dynamics.add(g);
    else staticRoot.add(g);
  }

  // Human vs Human: a coop in each of two opposite corners.
  for (const cage of makeCages()) {
    coop(
      modeRoots.hvh,
      {
        x: cage.x,
        z: cage.z,
        hw: cage.halfW,
        hd: cage.halfD,
        rot: 0,
        inward: cage.team === 0 ? 1 : -1,
        color: CONFIG.colors.team[cage.team],
        name: CONFIG.modes.hvh.teamNames[cage.team],
        seed: cage.team,
      },
      signs.hvh,
    );
  }
  // Human vs Chicken: one coop in the middle, opening towards the viewer (turned a quarter so its long side runs along x).
  const mid = makeCenterCage();
  coop(
    modeRoots.hvc,
    { x: mid.x, z: mid.z, hw: mid.halfD, hd: mid.halfW, rot: -Math.PI / 2, inward: 1, color: CONFIG.colors.team[0], name: 'Coop', seed: 2 },
    signs.hvc,
  );
  backdrop(staticRoot, animated);

  const modes: Record<GameMode, THREE.Group> = { hvh: bake(modeRoots.hvh), hvc: bake(modeRoots.hvc) };
  return { statics: bake(staticRoot), dynamics, animated, modes, signs };
}
