import { insideCage, makeCages } from './cage';
import { CONFIG } from './config';
import { MODE } from './mode';
import type { GameMode } from '../net/protocol';

/**
 * The kampong: layout as pure data. Both the simulation (terrain speeds, collisions, spawns)
 * and the renderer (ground colours, houses, props) read from here, so the two never disagree.
 *
 * Coordinates: x runs left (red coop) to right (blue coop), z runs from the river (negative,
 * top of the screen) towards the viewer (positive).
 */

export type Terrain = 'grass' | 'path' | 'mud' | 'water' | 'boardwalk';

export type Shape =
  | { k: 'rect'; x: number; z: number; hw: number; hd: number }
  | { k: 'circle'; x: number; z: number; r: number }
  | { k: 'path'; pts: [number, number][]; hw: number };

export interface Zone {
  type: Terrain;
  shape: Shape;
}

export interface House {
  /** 'stilt' stands over the river on tall piles; 'land' is a kampong house on short piles. */
  kind: 'stilt' | 'land';
  x: number;
  z: number;
  /** Front door faces +z (towards the viewer) when false, -z when true. */
  flip?: boolean;
  w: number;
  d: number;
  roof: 'zinc' | 'rust' | 'attap';
  wall: string;
  trim: string;
  /** Only exists in this game mode (the corner neighbours vs the house beside the middle coop). */
  only?: GameMode;
}

export type PropKind =
  | 'palm'
  | 'banana'
  | 'jar'
  | 'woodpile'
  | 'clothesline'
  | 'fishrack'
  | 'lamp'
  | 'fence'
  | 'crate'
  | 'flagpole'
  | 'boat'
  | 'bunting';

export interface Prop {
  kind: PropKind;
  x: number;
  z: number;
  rot?: number;
  scale?: number;
  /** Length for stretchy props (fence, bunting, clothesline). */
  len?: number;
  /** Solid circles as [dx, dz, radius], offsets in world axes. */
  solids?: [number, number, number][];
  /** Solid axis-aligned rectangle as [halfWidth, halfDepth]. */
  rect?: [number, number];
}

const { halfW: HW, zMin: Z0, zMax: Z1 } = CONFIG.arena;

/**
 * Layout in world metres. The playable land is about 34 x 24 m: the river village sits along the top
 * (boardwalk edge at z = -10.5), and the two teams live in diagonally opposite corners, each a
 * "neighbour" with its own house and chicken coop. Props, mud and the pond are spread in between.
 */

/** The river is wadeable and runs along the top edge, from the arena edge down to this z. */
const RIVER_Z2 = -9.2;
const BOARDWALK_Z = -9.65;
const STILT_Z = -13.3;

const RAW_ZONES: Zone[] = [
  // Pond in the middle
  { type: 'water', shape: { k: 'circle', x: -1.0, z: 7.2, r: 2.7 } },
  { type: 'water', shape: { k: 'circle', x: 1.6, z: 8.2, r: 1.9 } },
  // Just three mud wallows, far apart
  { type: 'mud', shape: { k: 'circle', x: -15.0, z: 5.0, r: 2.3 } },
  { type: 'mud', shape: { k: 'circle', x: 8.0, z: -3.6, r: 2.3 } },
  { type: 'mud', shape: { k: 'circle', x: -2.0, z: 13.0, r: 2.1 } },
  // Dirt paths: neighbour to neighbour, up to the boardwalk, and to each coop
  {
    type: 'path',
    shape: { k: 'path', hw: 1.3, pts: [[-8.0, -2.4], [-7.6, 1.2], [-1, 2.5], [6, 2.5], [8.0, 7.8]] },
  },
  { type: 'path', shape: { k: 'path', hw: 0.9, pts: [[-1, 2.5], [0, -4], [0, -9.0]] } },
  { type: 'path', shape: { k: 'path', hw: 0.8, pts: [[-13.0, -6.4], [-11.8, -4.6], [-8.0, -2.4]] } },
  { type: 'path', shape: { k: 'path', hw: 0.8, pts: [[13.0, 11.5], [11.8, 9.5], [8.0, 7.8]] } },
  // Boardwalk along the river: joins the dirt path and links the stilt houses
  { type: 'boardwalk', shape: { k: 'rect', x: 0, z: BOARDWALK_Z, hw: 24, hd: 0.8 } },
];

const RAW_HOUSES: House[] = [
  { kind: 'stilt', x: -11.8, z: STILT_Z, w: 5.0, d: 2.8, roof: 'zinc', wall: '#c99a62', trim: '#6b4426' },
  { kind: 'stilt', x: -4.3, z: STILT_Z, w: 5.6, d: 2.8, roof: 'rust', wall: '#d8c9a4', trim: '#7a3b22' },
  { kind: 'stilt', x: 4.3, z: STILT_Z, w: 5.2, d: 2.8, roof: 'attap', wall: '#b98558', trim: '#5a3a22' },
  { kind: 'stilt', x: 11.8, z: STILT_Z, w: 5.4, d: 2.8, roof: 'zinc', wall: '#9fc4b4', trim: '#4b3a2a' },
  // The two neighbours, one per corner: each house sits beside its team's coop
  { kind: 'land', x: -8.0, z: -6.0, w: 4.8, d: 3.0, roof: 'rust', wall: '#e6d3a3', trim: '#7a4a28', only: 'hvh' },
  { kind: 'land', x: 8.0, z: 11.1, w: 4.6, d: 3.0, roof: 'zinc', wall: '#f0e6cf', trim: '#5f3a20', only: 'hvh' },
  // Human vs Chicken: one house beside the single coop in the middle of the kampong
  { kind: 'land', x: -3.1, z: 1.4, w: 5.0, d: 3.0, roof: 'attap', wall: '#ecdcb0', trim: '#6b4426', only: 'hvc' },
];

/** Depth of the porch + steps in front of a house, plus the floor lip. */
export const HOUSE_FRONT = 1.45;
/** Floor lip behind the walls. */
export const HOUSE_BACK = 0.45;

const RAW_PROPS: Prop[] = [
  // Coconut palms, spread around the edges and corners
  ...(
    [
      [4.6, -6.0], [16.3, -6.5], [-3.6, -2.5], [11.0, -5.6], [16.5, 5.0],
      [-16.4, 13.0], [-11.4, 13.6], [1.6, 14.1], [-5.5, 6.4], [-16.4, 9.2], [7.2, 6.4],
    ] as [number, number][]
  ).map(([x, z], i): Prop => ({ kind: 'palm', x, z, rot: i * 1.7, scale: 0.9 + (i % 4) * 0.12, solids: [[0, 0, 0.45]] })),
  // Banana plants
  ...(
    [[-16.4, -2.6], [16.4, 7.7], [1.0, 11.8]] as [number, number][]
  ).map(([x, z], i): Prop => ({ kind: 'banana', x, z, rot: i * 2.1, scale: 1 + (i % 3) * 0.1, solids: [[0, 0, 0.55]] })),
  // Tempayan jars
  { kind: 'jar', x: -11.4, z: -2.6, scale: 1, solids: [[0, 0, 0.42]] },
  { kind: 'jar', x: 11.4, z: 7.7, scale: 1.1, solids: [[0, 0, 0.45]] },
  { kind: 'jar', x: -5.4, z: 11.0, scale: 1, solids: [[0, 0, 0.42]] },
  // Firewood, crates
  { kind: 'woodpile', x: -3.2, z: -4.4, rot: 0.3, rect: [0.8, 0.5] },
  { kind: 'woodpile', x: 2.9, z: 11.7, rot: -0.2, rect: [0.8, 0.5] },
  { kind: 'crate', x: 11.6, z: -8.0, solids: [[0, 0, 0.55]] },
  { kind: 'crate', x: 12.7, z: -7.8, rot: 0.5, scale: 0.8, solids: [[0, 0, 0.45]] },
  // Washing lines in the two yards
  { kind: 'clothesline', x: -13.4, z: 0.6, len: 4, scale: 1, solids: [[-2, 0, 0.18], [2, 0, 0.18]] },
  { kind: 'clothesline', x: 12.6, z: 4.5, len: 4, scale: 1, solids: [[-2, 0, 0.18], [2, 0, 0.18]] },
  // Drying fish rack
  { kind: 'fishrack', x: 7.4, z: -8.0, rect: [1.2, 0.45] },
  // Lamp posts and flag by the boardwalk entrance, bunting strung across the path
  { kind: 'lamp', x: -2.4, z: -8.2, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: 2.4, z: -8.2, solids: [[0, 0, 0.2]] },
  { kind: 'bunting', x: 0, z: -8.2, len: 4.8 },
  { kind: 'flagpole', x: 3.9, z: -8.2, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: -11.9, z: -4.0, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: 11.9, z: 9.1, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: 6.8, z: -1.2, solids: [[0, 0, 0.2]] },
  // Yard fences
  { kind: 'fence', x: -8.0, z: 14.3, len: 4, rect: [2, 0.15] },
  { kind: 'fence', x: 13.8, z: -3.8, len: 4, rect: [2, 0.15] },
  // A perahu moored on the river
  { kind: 'boat', x: -0.3, z: -11.75, scale: 1 },
];

export const ZONES: Zone[] = [
  // The river runs along the top and keeps going past the arena edge (and sideways, behind the far houses).
  { type: 'water', shape: { k: 'rect', x: 0, z: (RIVER_Z2 - 30) / 2, hw: HW + 10, hd: (RIVER_Z2 + 30) / 2 } },
  ...RAW_ZONES,
];

export const HOUSES: House[] = RAW_HOUSES;

const CAGE_ZONES = makeCages(); // the corner coops; the middle coop's yard is laid out around the props instead
const inCage = (x: number, z: number) => CAGE_ZONES.some((c) => insideCage(c, x, z, 1.3));

export const PROPS: Prop[] = RAW_PROPS.filter((p) => !inCage(p.x, p.z)); // keep the coops clear

/** The plank walkway along the river (rect centre and half sizes). */
export const BOARDWALK = ZONES.find((z) => z.type === 'boardwalk')!.shape as Extract<Shape, { k: 'rect' }>;

// ---------------------------------------------------------------------------------------------
// Terrain lookup
// ---------------------------------------------------------------------------------------------

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function inShape(s: Shape, x: number, z: number): boolean {
  switch (s.k) {
    case 'rect':
      return Math.abs(x - s.x) <= s.hw && Math.abs(z - s.z) <= s.hd;
    case 'circle':
      return Math.hypot(x - s.x, z - s.z) <= s.r;
    case 'path':
      for (let i = 0; i + 1 < s.pts.length; i++) {
        const [ax, az] = s.pts[i];
        const [bx, bz] = s.pts[i + 1];
        if (distToSegment(x, z, ax, az, bx, bz) <= s.hw) return true;
      }
      return false;
  }
}

/** When zones overlap, the earlier type here wins (a boardwalk over water is a boardwalk). */
const PRIORITY: Terrain[] = ['boardwalk', 'water', 'mud', 'path'];
const ZONES_BY_TYPE = new Map<Terrain, Shape[]>(PRIORITY.map((t) => [t, ZONES.filter((z) => z.type === t).map((z) => z.shape)]));

export function terrainAt(x: number, z: number, ignoreBoardwalk = false): Terrain {
  for (const t of PRIORITY) {
    if (ignoreBoardwalk && t === 'boardwalk') continue;
    for (const s of ZONES_BY_TYPE.get(t)!) if (inShape(s, x, z)) return t;
  }
  return 'grass';
}

/** Visual height of the ground (and so of characters standing on it). */
export function terrainHeight(t: Terrain): number {
  switch (t) {
    case 'boardwalk':
      return 0.16;
    case 'mud':
      return -0.04;
    case 'water':
      return -0.16;
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Obstacles
// ---------------------------------------------------------------------------------------------

interface CircleObs {
  x: number;
  z: number;
  r: number;
}
export interface RectObs {
  x: number;
  z: number;
  hw: number;
  hd: number;
}

export const OBSTACLE_CIRCLES: CircleObs[] = [];
export const OBSTACLE_RECTS: RectObs[] = [];

/** Houses that exist in the given mode. */
export function housesFor(mode: GameMode): House[] {
  return HOUSES.filter((h) => !h.only || h.only === mode);
}

/** Solid footprint of a house: walls, floor lip, and the porch with its steps on the front side. */
export function houseFootprint(h: House): RectObs {
  const front = h.d / 2 + HOUSE_FRONT;
  const back = h.d / 2 + HOUSE_BACK;
  const zMin = h.flip ? h.z - front : h.z - back;
  const zMax = h.flip ? h.z + back : h.z + front;
  return { x: h.x, z: (zMin + zMax) / 2, hw: h.w / 2 + HOUSE_BACK, hd: (zMax - zMin) / 2 };
}
/** Small things the players can knock about; they live in the simulation (PropBody), not in the static map. */
export const MOVABLE_KINDS: ReadonlySet<PropKind> = new Set<PropKind>(['jar', 'crate', 'woodpile']);

/** Solid circles that shake when a player runs into them (palms, bananas, washing-line poles). */
export interface ShakeSolid {
  prop: number;
  x: number;
  z: number;
  r: number;
}
export const SHAKE_SOLIDS: ShakeSolid[] = [];
for (const [i, p] of PROPS.entries()) {
  if (MOVABLE_KINDS.has(p.kind)) continue;
  for (const [dx, dz, r] of p.solids ?? []) {
    OBSTACLE_CIRCLES.push({ x: p.x + dx, z: p.z + dz, r });
    if (p.kind === 'palm' || p.kind === 'banana' || p.kind === 'clothesline') SHAKE_SOLIDS.push({ prop: i, x: p.x + dx, z: p.z + dz, r });
  }
  if (p.rect) OBSTACLE_RECTS.push({ x: p.x, z: p.z, hw: p.rect[0], hd: p.rect[1] });
}
const PROP_RECTS = OBSTACLE_RECTS.length;

/** Lays the map out for a game mode: swaps the houses that exist in it (and so what is solid). */
export function setMapMode(mode: GameMode): void {
  MODE.current = mode;
  OBSTACLE_RECTS.length = PROP_RECTS;
  for (const h of housesFor(mode)) OBSTACLE_RECTS.push(houseFootprint(h));
}
setMapMode('hvh');

function circleHitsRect(x: number, z: number, r: number, o: RectObs): boolean {
  const cx = Math.max(o.x - o.hw, Math.min(o.x + o.hw, x));
  const cz = Math.max(o.z - o.hd, Math.min(o.z + o.hd, z));
  return Math.hypot(x - cx, z - cz) < r;
}

export function blockedAt(x: number, z: number, r: number): boolean {
  for (const c of OBSTACLE_CIRCLES) if (Math.hypot(x - c.x, z - c.z) < r + c.r) return true;
  for (const o of OBSTACLE_RECTS) if (circleHitsRect(x, z, r, o)) return true;
  return false;
}

/** Pushes a circle out of every obstacle. Returns true if it had to move. */
export function resolveObstacles(pos: { x: number; z: number }, radius: number): boolean {
  let hit = false;
  for (const c of OBSTACLE_CIRCLES) {
    const dx = pos.x - c.x;
    const dz = pos.z - c.z;
    const d = Math.hypot(dx, dz);
    const min = radius + c.r;
    if (d >= min) continue;
    hit = true;
    if (d < 1e-6) {
      pos.x = c.x + min;
    } else {
      pos.x = c.x + (dx / d) * min;
      pos.z = c.z + (dz / d) * min;
    }
  }
  for (const o of OBSTACLE_RECTS) {
    const cx = Math.max(o.x - o.hw, Math.min(o.x + o.hw, pos.x));
    const cz = Math.max(o.z - o.hd, Math.min(o.z + o.hd, pos.z));
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const d = Math.hypot(dx, dz);
    if (d >= radius) continue;
    hit = true;
    if (d > 1e-6) {
      pos.x = cx + (dx / d) * radius;
      pos.z = cz + (dz / d) * radius;
    } else {
      // Centre is inside the rectangle: leave through the nearest side.
      const left = pos.x - (o.x - o.hw);
      const right = o.x + o.hw - pos.x;
      const top = pos.z - (o.z - o.hd);
      const bottom = o.z + o.hd - pos.z;
      const m = Math.min(left, right, top, bottom);
      if (m === left) pos.x = o.x - o.hw - radius;
      else if (m === right) pos.x = o.x + o.hw + radius;
      else if (m === top) pos.z = o.z - o.hd - radius;
      else pos.z = o.z + o.hd + radius;
    }
  }
  return hit;
}

// ---------------------------------------------------------------------------------------------
// Spawns
// ---------------------------------------------------------------------------------------------

const DRY: ReadonlySet<Terrain> = new Set<Terrain>(['grass', 'path']);

/** Dry open ground with a margin: grass or path all around, and nothing solid within r. */
export function isClear(x: number, z: number, r: number): boolean {
  if (Math.abs(x) > HW - r || z < Z0 + r || z > Z1 - r) return false;
  if (blockedAt(x, z, r)) return false;
  if (!DRY.has(terrainAt(x, z))) return false;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    if (!DRY.has(terrainAt(x + Math.cos(a) * r, z + Math.sin(a) * r))) return false;
  }
  return true;
}

/** Random clear spot in a box (optionally also rejecting spots too near `avoid` points). */
export function pickClear(
  rng: () => number,
  box: { x0: number; x1: number; z0: number; z1: number },
  r: number,
  avoid: readonly { x: number; z: number }[] = [],
  minGap = 0,
): { x: number; z: number } | null {
  for (let tries = 0; tries < 60; tries++) {
    const x = box.x0 + rng() * (box.x1 - box.x0);
    const z = box.z0 + rng() * (box.z1 - box.z0);
    if (!isClear(x, z, r)) continue;
    if (avoid.some((a) => Math.hypot(a.x - x, a.z - z) < minGap)) continue;
    return { x, z };
  }
  return null;
}
