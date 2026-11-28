import { bounds } from './bounds';
import { CONFIG } from './config';
import type { TeamId } from '../net/protocol';
import type { Player } from './player';
import { activeCages, insideCage } from './cage';
import { blockedAt, terrainAt } from './map';
import { stickToWorld } from './player';

export interface Chicken {
  id: number;
  /** 'free' roams the arena, 'carried' follows a player, 'caged' is scored. */
  state: 'free' | 'carried' | 'caged';
  carrier: number | null;
  cageTeam: TeamId | null;
  /** Human vs Chicken: the player steering this chicken (it wanders on its own when null). */
  controller: number | null;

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
  /** Index of the steering direction chosen last tick (for a little hysteresis). */
  steerIdx: number;
  /** Player-steered flap-dash: seconds left, its direction, and the cooldown before the next one. */
  dash: number;
  dashX: number;
  dashZ: number;
  hopCd: number;
}

export type Rng = () => number;

export function createChicken(id: number, x: number, z: number, rng: Rng): Chicken {
  return {
    id,
    state: 'free',
    carrier: null,
    cageTeam: null,
    controller: null,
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
    steerIdx: -1,
    dash: 0,
    dashX: 0,
    dashZ: 0,
    hopCd: 0,
  };
}

/**
 * One tick of a free chicken: wander when calm, flee (zig-zagging, and hopping when
 * panicked) from nearby players, steering around mud, water and obstacles. Chickens can still
 * get cornered against walls or herded into the wet.
 */
export function stepChicken(c: Chicken, dt: number, threats: readonly Player[], rng: Rng): void {
  const cfg = CONFIG.chicken;
  c.immune = Math.max(0, c.immune - dt);

  // Sum of away-vectors from nearby players, weighted by closeness.
  let tx = 0;
  let tz = 0;
  let nearest = Infinity;
  for (const p of threats) {
    const dx = c.x - p.x;
    const dz = c.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d >= cfg.fleeRadius) continue;
    const w = 1 - d / cfg.fleeRadius;
    const inv = d > 1e-4 ? 1 / d : 0;
    tx += dx * inv * w;
    tz += dz * inv * w;
    if (d < nearest) nearest = d;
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

  // Steer around hazards (water, mud, solid props, walls, coops) instead of straight at the target.
  if (dirX !== 0 || dirZ !== 0) [dirX, dirZ] = steer(c, dirX, dirZ);
  speed *= CONFIG.terrain[terrainAt(c.x, c.z)].speed;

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
  bounds.clamp(c, cfg.radius);
  if (Math.hypot(c.vx, c.vz) > 0.3) c.yaw = Math.atan2(c.vx, c.vz);
}

/**
 * One tick of a chicken steered by a player: the stick runs it, and `dash` (a jump press) is a quick
 * flap-dash with a hop, on a cooldown. Returns true on the tick a dash starts.
 */
export function stepControlled(
  c: Chicken,
  input: { x: number; y: number },
  dash: boolean,
  dt: number,
  pilot?: { jumpCd: number },
): boolean {
  const cfg = CONFIG.chicken;
  const pw = CONFIG.pawn;
  c.immune = Math.max(0, c.immune - dt);
  c.hopCd = Math.max(0, c.hopCd - dt);
  const grounded = c.y <= 0 && c.vy <= 0;
  const { dx, dz, strength } = stickToWorld(input);

  let started = false;
  if (dash && grounded && c.hopCd <= 0 && (pilot === undefined || pilot.jumpCd <= 0)) {
    c.dashX = strength > 0 ? dx : Math.sin(c.yaw);
    c.dashZ = strength > 0 ? dz : Math.cos(c.yaw);
    c.dash = pw.dashTime;
    c.vy = pw.hopVelocity;
    c.hopCd = pw.cooldown;
    if (pilot) pilot.jumpCd = pw.cooldown;
    started = true;
  }

  let tvx: number;
  let tvz: number;
  if (c.dash > 0) {
    c.dash -= dt;
    tvx = c.dashX * pw.dashSpeed;
    tvz = c.dashZ * pw.dashSpeed;
  } else {
    const speed = pw.speed * strength * CONFIG.terrain[terrainAt(c.x, c.z)].speed;
    tvx = dx * speed;
    tvz = dz * speed;
  }
  const ddx = tvx - c.vx;
  const ddz = tvz - c.vz;
  const dd = Math.hypot(ddx, ddz);
  const maxD = (c.dash > 0 ? pw.accel * 3 : pw.accel) * dt;
  if (dd <= maxD) {
    c.vx = tvx;
    c.vz = tvz;
  } else {
    c.vx += (ddx / dd) * maxD;
    c.vz += (ddz / dd) * maxD;
  }

  if (!grounded) c.vy -= cfg.gravity * dt;
  c.y += c.vy * dt;
  if (c.y <= 0) {
    c.y = 0;
    if (c.vy < 0) c.vy = 0;
  }
  c.x += c.vx * dt;
  c.z += c.vz * dt;
  bounds.clamp(c, cfg.radius);
  if (Math.hypot(c.vx, c.vz) > 0.3) c.yaw = Math.atan2(c.vx, c.vz);
  return started;
}

const CANDIDATES = 12;

/** How bad it is for a chicken to stand at (x, z): wet, muddy, blocked, against a wall or in a coop. */
function hazard(x: number, z: number): number {
  let h = CONFIG.chickenTerrainPenalty[terrainAt(x, z)];
  if (blockedAt(x, z, CONFIG.chicken.radius + 0.25)) h += 2.2;
  if (bounds.nearEdge(x, z, 0.8)) h += 2;
  for (const cage of activeCages()) if (insideCage(cage, x, z, CONFIG.chicken.radius + 0.3)) h += 2;
  return h;
}

/**
 * Picks the best of a ring of candidate headings: close to the wanted direction, but with the
 * ground 1 m and 2.4 m ahead scored for hazards. A fleeing chicken therefore swerves around
 * mud and water, unless every other way is worse (it can still be herded in).
 */
function steer(c: Chicken, wantX: number, wantZ: number): [number, number] {
  let best = -Infinity;
  let bestIdx = 0;
  for (let i = 0; i < CANDIDATES; i++) {
    const a = (i / CANDIDATES) * Math.PI * 2;
    const cx = Math.sin(a);
    const cz = Math.cos(a);
    let score = cx * wantX + cz * wantZ;
    score -= hazard(c.x + cx, c.z + cz) + 0.8 * hazard(c.x + cx * 2.4, c.z + cz * 2.4);
    if (i === c.steerIdx) score += 0.12;
    if (score > best) {
      best = score;
      bestIdx = i;
    }
  }
  c.steerIdx = bestIdx;
  const a = (bestIdx / CANDIDATES) * Math.PI * 2;
  return [Math.sin(a), Math.cos(a)];
}
