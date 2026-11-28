import { bounds } from './bounds';
import { Cage, pushOutOfCage } from './cage';
import { CONFIG } from './config';
import { MOVABLE_KINDS, PROPS, resolveObstacles, terrainAt } from './map';

export type BodyKind = 'jar' | 'crate' | 'woodpile' | 'coconut';

/**
 * A small movable thing (jar, crate, firewood, a fallen coconut). Simulated on the host with simple
 * circle physics: players shove it, it slides and slows down, and it bounces off walls and trees.
 */
export interface PropBody {
  uid: number;
  /** Index into PROPS for the original props, -1 for coconuts. */
  prop: number;
  kind: BodyKind;
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  yaw: number;
  /** Yaw spin (rad/s), decays. */
  spin: number;
  /** How well it takes a shove: higher means it flies further (coconuts), lower is heavy (firewood). */
  bounce: number;
  /** Cooldown before this body reports another hit. */
  cd: number;
  /** Previous tick, for render interpolation. */
  px: number;
  py: number;
  pz: number;
  pyaw: number;
}

const BOUNCE: Record<BodyKind, number> = { jar: 1.1, crate: 0.95, woodpile: 0.6, coconut: 1.25 };

let nextUid = 1;

export function makeBody(kind: BodyKind, prop: number, x: number, z: number, r: number, yaw = 0, y = 0): PropBody {
  return {
    uid: nextUid++,
    prop,
    kind,
    homeX: x,
    homeZ: z,
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    r,
    yaw,
    spin: 0,
    bounce: BOUNCE[kind],
    cd: 0,
    px: x,
    py: y,
    pz: z,
    pyaw: yaw,
  };
}

/** The movable props of the map, standing at their home spots. */
export function createBodies(): PropBody[] {
  const out: PropBody[] = [];
  PROPS.forEach((p, i) => {
    if (!MOVABLE_KINDS.has(p.kind)) return;
    const r = p.kind === 'woodpile' ? 0.62 : (p.solids?.[0]?.[2] ?? 0.45);
    out.push(makeBody(p.kind as BodyKind, i, p.x, p.z, r, p.rot ?? 0));
  });
  return out;
}

/** Remove the velocity component pointing into a surface we were just pushed away from. */
function bounceOff(b: PropBody, ox: number, oz: number, e = 0.35): void {
  const dx = b.x - ox;
  const dz = b.z - oz;
  const d = Math.hypot(dx, dz);
  if (d < 1e-5) return;
  const nx = dx / d;
  const nz = dz / d;
  const vn = b.vx * nx + b.vz * nz;
  if (vn < 0) {
    b.vx -= (1 + e) * vn * nx;
    b.vz -= (1 + e) * vn * nz;
    b.spin += Math.min(6, -vn) * (nx * b.vz - nz * b.vx > 0 ? 0.5 : -0.5);
  }
}

export function stepBody(b: PropBody, dt: number, cages: readonly Cage[]): void {
  const cfg = CONFIG.props;
  b.px = b.x;
  b.py = b.y;
  b.pz = b.z;
  b.pyaw = b.yaw;
  b.cd = Math.max(0, b.cd - dt);

  // Falling / bouncing.
  if (b.y > 0 || b.vy !== 0) {
    b.vy -= cfg.gravity * dt;
    b.y += b.vy * dt;
    if (b.y <= 0) {
      b.y = 0;
      b.vy = b.kind === 'coconut' && b.vy < -1.5 ? -b.vy * 0.35 : 0;
    }
  }

  const sp = Math.hypot(b.vx, b.vz);
  if (sp > 0) {
    const k = b.y > 0.03 ? 0.2 : cfg.drag[terrainAt(b.x, b.z)] * (b.kind === 'coconut' ? 0.5 : 1);
    const f = Math.exp(-k * dt);
    b.vx *= f;
    b.vz *= f;
    if (sp < 0.06 && b.y === 0) b.vx = b.vz = 0;
  }
  b.x += b.vx * dt;
  b.z += b.vz * dt;
  b.yaw += b.spin * dt;
  b.spin *= Math.exp(-3 * dt);

  let ox = b.x;
  let oz = b.z;
  resolveObstacles(b, b.r);
  resolveObstacles(b, b.r);
  bounceOff(b, ox, oz);
  ox = b.x;
  oz = b.z;
  bounds.clamp(b, b.r);
  bounceOff(b, ox, oz);
  ox = b.x;
  oz = b.z;
  for (const cage of cages) pushOutOfCage(cage, b, b.r);
  bounceOff(b, ox, oz);
}

/** Bodies bump into each other like billiard balls. */
export function collideBodies(bodies: readonly PropBody[]): void {
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (Math.abs(a.y - b.y) > 0.6) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      const min = a.r + b.r;
      if (d >= min) continue;
      const nx = d > 1e-5 ? dx / d : 1;
      const nz = d > 1e-5 ? dz / d : 0;
      const push = (min - d) / 2;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;
      const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      if (rel > 0) {
        const j2 = rel * 0.8;
        a.vx -= nx * j2;
        a.vz -= nz * j2;
        b.vx += nx * j2;
        b.vz += nz * j2;
      }
    }
  }
}
