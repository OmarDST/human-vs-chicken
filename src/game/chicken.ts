import { CONFIG } from './config';
import type { TeamId } from '../net/protocol';
import type { Player } from './player';

export interface Chicken {
  id: number;
  /** 'free' roams the arena, 'carried' follows a player, 'caged' is scored. */
  state: 'free' | 'carried' | 'caged';
  carrier: number | null;
  cageTeam: TeamId | null;

  /** x/z on the floor; y is the height of the chicken's feet. */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  px: number;
  py: number;
  pz: number;
  pyaw: number;

  /** Seconds until it can be grabbed again. */
  immune: number;
  wanderTimer: number;
  wanderX: number;
  wanderZ: number;
  hopTimer: number;
  zig: number;
  zigTimer: number;
}

export type Rng = () => number;

export function createChicken(id: number, x: number, z: number, rng: Rng): Chicken {
  return {
    id,
    state: 'free',
    carrier: null,
    cageTeam: null,
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: rng() * Math.PI * 2,
    px: x,
    py: 0,
    pz: z,
    pyaw: 0,
    immune: 0,
    wanderTimer: rng() * 2,
    wanderX: 0,
    wanderZ: 0,
    hopTimer: 0,
    zig: 0,
    zigTimer: 0,
  };
}

/**
 * One tick of a free chicken: wander when calm, flee (zig-zagging, and hopping when
 * panicked) from nearby players. Chickens get cornered against walls on purpose.
 */
export function stepChicken(c: Chicken, dt: number, threats: readonly Player[], rng: Rng): void {
  const cfg = CONFIG.chicken;
  c.immune = Math.max(0, c.immune - dt);

  // Sum of away-vectors from nearby players, weighted by closeness.
  let tx = 0;
  let tz = 0;
  let nearest = Infinity;
  let nearX = 0;
  let nearZ = 0;
  for (const p of threats) {
    const dx = c.x - p.x;
    const dz = c.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d >= cfg.fleeRadius) continue;
    const w = 1 - d / cfg.fleeRadius;
    const inv = d > 1e-4 ? 1 / d : 0;
    tx += dx * inv * w;
    tz += dz * inv * w;
    if (d < nearest) {
      nearest = d;
      nearX = p.x;
      nearZ = p.z;
    }
  }

  const grounded = c.y <= 0 && c.vy <= 0;
  const fleeing = nearest < Infinity;
  let dirX = 0;
  let dirZ = 0;
  let speed = 0;

  if (fleeing) {
    const panic = nearest < cfg.panicRadius;
    const len = Math.hypot(tx, tz);
    if (len > 1e-4) {
      dirX = tx / len;
      dirZ = tz / len;
    } else {
      const a = rng() * Math.PI * 2;
      dirX = Math.sin(a);
      dirZ = Math.cos(a);
    }
    // Unpredictable zig-zag around the pure flee direction.
    c.zigTimer -= dt;
    if (c.zigTimer <= 0) {
      c.zig = (rng() - 0.5) * 1.3;
      c.zigTimer = 0.25 + rng() * 0.4;
    }
    const cs = Math.cos(c.zig);
    const sn = Math.sin(c.zig);
    [dirX, dirZ] = [dirX * cs - dirZ * sn, dirX * sn + dirZ * cs];
    speed = panic ? cfg.panicSpeed : cfg.fleeSpeed;

    c.hopTimer -= dt;
    if (panic && grounded && c.hopTimer <= 0) {
      c.vy = cfg.hopVelocity;
      const [lo, hi] = cfg.hopCooldown;
      c.hopTimer = lo + rng() * (hi - lo);
    }
  } else {
    c.wanderTimer -= dt;
    if (c.wanderTimer <= 0) {
      c.wanderTimer = 1 + rng() * 2;
      if (rng() < 0.35) {
        c.wanderX = 0;
        c.wanderZ = 0;
      } else {
        const a = rng() * Math.PI * 2;
        c.wanderX = Math.sin(a);
        c.wanderZ = Math.cos(a);
      }
    }
    dirX = c.wanderX;
    dirZ = c.wanderZ;
    speed = cfg.wanderSpeed;
  }

  // Wall steering: do not run into a wall, slide along it instead.
  const { halfW, halfD } = CONFIG.arena;
  const margin = 1.5;
  if (dirX * Math.sign(c.x) > 0 && Math.abs(c.x) > halfW - margin) {
    dirX = 0;
    if (Math.abs(dirZ) < 0.4) dirZ = fleeing ? (c.z >= nearZ ? 1 : -1) : c.z > 0 ? -1 : 1;
  }
  if (dirZ * Math.sign(c.z) > 0 && Math.abs(c.z) > halfD - margin) {
    dirZ = 0;
    if (Math.abs(dirX) < 0.4) dirX = fleeing ? (c.x >= nearX ? 1 : -1) : c.x > 0 ? -1 : 1;
  }
  const dl = Math.hypot(dirX, dirZ);
  if (dl > 1e-6) {
    dirX /= dl;
    dirZ /= dl;
  }

  // Horizontal velocity toward the target.
  const tvx = dirX * speed;
  const tvz = dirZ * speed;
  const ddx = tvx - c.vx;
  const ddz = tvz - c.vz;
  const dd = Math.hypot(ddx, ddz);
  const maxD = cfg.accel * dt;
  if (dd <= maxD) {
    c.vx = tvx;
    c.vz = tvz;
  } else {
    c.vx += (ddx / dd) * maxD;
    c.vz += (ddz / dd) * maxD;
  }

  // Vertical: simple hop physics.
  if (!grounded) c.vy -= cfg.gravity * dt;
  c.y += c.vy * dt;
  if (c.y <= 0) {
    c.y = 0;
    if (c.vy < 0) c.vy = 0;
  }

  c.x += c.vx * dt;
  c.z += c.vz * dt;
  c.x = Math.max(-halfW + cfg.radius, Math.min(halfW - cfg.radius, c.x));
  c.z = Math.max(-halfD + cfg.radius, Math.min(halfD - cfg.radius, c.z));
  if (Math.hypot(c.vx, c.vz) > 0.3) c.yaw = Math.atan2(c.vx, c.vz);
}
