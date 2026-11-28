import { CONFIG } from './config';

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
 * The layout below was authored for a 56 x 31 m field. Positions are scaled down (SX, SZ) so the field
 * fills the screen with bigger characters, while the size of things (houses, props, radii) stays.
 */
const SX = 0.62;
const SZ = 0.75;

/** The river is wadeable and runs along the top edge, from the arena edge down to this z. */
const RIVER_Z2 = -9.6 * SZ;

const RAW_ZONES: Zone[] = [
  // Water
  // (the river keeps going past the arena edge so the view above the arena is water too)
  { type: 'water', shape: { k: 'circle', x: 9, z: 6.5, r: 3.0 } },
  { type: 'water', shape: { k: 'circle', x: 11.6, z: 8.1, r: 2.2 } },
  // Mud wallows
  { type: 'mud', shape: { k: 'circle', x: -9, z: 6, r: 2.8 } },
  { type: 'mud', shape: { k: 'circle', x: 15, z: -2.6, r: 2.6 } },
  { type: 'mud', shape: { k: 'circle', x: -17, z: 9.4, r: 2.3 } },
  { type: 'mud', shape: { k: 'circle', x: 3, z: 12, r: 2.4 } },
  { type: 'mud', shape: { k: 'circle', x: 24, z: 10.5, r: 2.0 } },
  // Dirt paths
  {
    type: 'path',
    shape: { k: 'path', hw: 1.3, pts: [[-22, 0.5], [-12, 1.5], [-4, 0], [4, 0.8], [12, -0.5], [22, 0.5]] },
  },
  { type: 'path', shape: { k: 'path', hw: 0.9, pts: [[0.5, 0.3], [0, -5], [0, -10]] } },
  { type: 'path', shape: { k: 'path', hw: 0.8, pts: [[-12, 1.5], [-12, -2.9]] } },
  { type: 'path', shape: { k: 'path', hw: 0.8, pts: [[13, -0.5], [13, -3.5]] } },
  { type: 'path', shape: { k: 'path', hw: 0.8, pts: [[-4, 0], [-3, 8.4]] } },
  { type: 'path', shape: { k: 'path', hw: 0.8, pts: [[16, 3], [18, 8.3]] } },
  // Boardwalk along the river: joins the dirt path and links the stilt houses
  { type: 'boardwalk', shape: { k: 'rect', x: 0, z: -10.2, hw: 28.2, hd: 0.8 } },
];

const RAW_HOUSES: House[] = [
  { kind: 'stilt', x: -19, z: -15.07, w: 5.0, d: 2.8, roof: 'zinc', wall: '#c99a62', trim: '#6b4426' },
  { kind: 'stilt', x: -7, z: -15.07, w: 5.6, d: 2.8, roof: 'rust', wall: '#d8c9a4', trim: '#7a3b22' },
  { kind: 'stilt', x: 7, z: -15.07, w: 5.2, d: 2.8, roof: 'attap', wall: '#b98558', trim: '#5a3a22' },
  { kind: 'stilt', x: 19, z: -15.07, w: 5.4, d: 2.8, roof: 'zinc', wall: '#9fc4b4', trim: '#4b3a2a' },
  { kind: 'land', x: -12, z: -5.6, w: 4.8, d: 3.0, roof: 'rust', wall: '#e6d3a3', trim: '#7a4a28' },
  { kind: 'land', x: 13, z: -6.2, w: 4.6, d: 3.0, roof: 'zinc', wall: '#f0e6cf', trim: '#5f3a20' },
];

/** Depth of the porch + steps in front of a house, plus the floor lip. */
export const HOUSE_FRONT = 1.45;
/** Floor lip behind the walls. */
export const HOUSE_BACK = 0.45;

const RAW_PROPS: Prop[] = [
  // Coconut palms
  ...(
    [
      [-25.8, -8.6], [-8, -8.6], [25.9, -8.4],
      [-26, 11.4], [-17, 13.6], [5.6, 13.8], [26, 12], [-10.6, 10.6], [27, 5.8],
    ] as [number, number][]
  ).map(([x, z], i): Prop => ({ kind: 'palm', x, z, rot: i * 1.7, scale: 0.9 + (i % 4) * 0.12, solids: [[0, 0, 0.45]] })),
  // Banana plants
  ...(
    [[21.8, 8.2], [-20.5, 4.2]] as [number, number][]
  ).map(([x, z], i): Prop => ({ kind: 'banana', x, z, rot: i * 2.1, scale: 1 + (i % 3) * 0.1, solids: [[0, 0, 0.55]] })),
  // Tempayan jars
  { kind: 'jar', x: -8.6, z: -4.2, scale: 1, solids: [[0, 0, 0.42]] },
  { kind: 'jar', x: 9.2, z: -7.0, scale: 1.1, solids: [[0, 0, 0.45]] },
  { kind: 'jar', x: -5.8, z: 8.6, scale: 1, solids: [[0, 0, 0.42]] },
  // Firewood, crates
  { kind: 'woodpile', x: -14.8, z: -1.8, rot: 0.3, rect: [0.8, 0.5] },
  { kind: 'woodpile', x: 21, z: -2.2, rot: -0.2, rect: [0.8, 0.5] },
  { kind: 'crate', x: 8.6, z: -8.4, solids: [[0, 0, 0.55]] },
  { kind: 'crate', x: 9.7, z: -8.2, rot: 0.5, scale: 0.8, solids: [[0, 0, 0.45]] },
  // Washing line between two poles
  {
    kind: 'clothesline', x: 2, z: 5, len: 4, scale: 1,
    solids: [[-2, 0, 0.18], [2, 0, 0.18]],
  },
  // Drying fish rack
  { kind: 'fishrack', x: 4.2, z: -7.6, rect: [1.2, 0.45] },
  // Lamp posts and flag by the boardwalk entrance, bunting strung across the path
  { kind: 'lamp', x: -2.4, z: -8.6, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: 2.4, z: -8.6, solids: [[0, 0, 0.2]] },
  { kind: 'bunting', x: 0, z: -8.6, len: 4.8 },
  { kind: 'flagpole', x: -7.4, z: -8.8, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: 2.4, z: 3.6, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: -21.5, z: -4.6, solids: [[0, 0, 0.2]] },
  { kind: 'lamp', x: 21.5, z: -4.6, solids: [[0, 0, 0.2]] },
  // Yard fences
  { kind: 'fence', x: -9.4, z: 14.4, len: 4, rect: [2, 0.15] },
  { kind: 'fence', x: 12.5, z: 14.4, len: 4, rect: [2, 0.15] },
  // A perahu moored on the river
  { kind: 'boat', x: -0.5, z: -13.0, scale: 1 },
];

function scaleShape(s: Shape): Shape {
  switch (s.k) {
    case 'rect':
      return { k: 'rect', x: s.x * SX, z: s.z * SZ, hw: s.hw * SX, hd: s.hd };
    case 'circle':
      return { k: 'circle', x: s.x * SX, z: s.z * SZ, r: s.r };
    case 'path':
      return { k: 'path', hw: s.hw, pts: s.pts.map(([x, z]) => [x * SX, z * SZ] as [number, number]) };
  }
}

export const ZONES: Zone[] = [
  // The river runs along the top and keeps going past the arena edge (and sideways, behind the far houses).
  { type: 'water', shape: { k: 'rect', x: 0, z: (RIVER_Z2 - 30) / 2, hw: HW + 10, hd: (RIVER_Z2 + 30) / 2 } },
  ...RAW_ZONES.map((z): Zone => ({ type: z.type, shape: scaleShape(z.shape) })),
];

export const HOUSES: House[] = RAW_HOUSES.map((h) => ({ ...h, x: h.x * SX, z: h.z * SZ }));

export const PROPS: Prop[] = RAW_PROPS.map((p) => ({
  ...p,
  x: p.x * SX,
  z: p.z * SZ,
  len: p.kind === 'bunting' && p.len ? p.len * SX : p.len,
}));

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

/** Solid footprint of a house: walls, floor lip, and the porch with its steps on the front side. */
export function houseFootprint(h: House): RectObs {
  const front = h.d / 2 + HOUSE_FRONT;
  const back = h.d / 2 + HOUSE_BACK;
  const zMin = h.flip ? h.z - front : h.z - back;
  const zMax = h.flip ? h.z + back : h.z + front;
  return { x: h.x, z: (zMin + zMax) / 2, hw: h.w / 2 + HOUSE_BACK, hd: (zMax - zMin) / 2 };
}
for (const h of HOUSES) OBSTACLE_RECTS.push(houseFootprint(h));
for (const p of PROPS) {
  for (const [dx, dz, r] of p.solids ?? []) OBSTACLE_CIRCLES.push({ x: p.x + dx, z: p.z + dz, r });
  if (p.rect) OBSTACLE_RECTS.push({ x: p.x, z: p.z, hw: p.rect[0], hd: p.rect[1] });
}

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
