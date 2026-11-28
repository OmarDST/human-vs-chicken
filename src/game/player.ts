import { CONFIG } from './config';
import type { PlayerState, TeamId } from '../net/protocol';
import type { Terrain } from './map';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Player {
  id: number;
  token: string;
  name: string;
  team: TeamId;
  color: string;
  /** Keyboard-controlled debug player living on the host. */
  local: boolean;
  /** Disconnected players are frozen and ignored by chickens. */
  connected: boolean;

  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  vy: number;
  /** Heading; forward = (sin yaw, cos yaw), same convention as Three.js rotation.y. */
  yaw: number;
  /** Previous-tick position, for render interpolation. */
  px: number;
  py: number;
  pz: number;
  pyaw: number;

  state: PlayerState;
  stateTime: number;

  /** Stick, y is up-positive (screen-up maps to world -z). */
  input: { x: number; y: number };
  /** Last jump counter value seen from the phone, null until the first packet after joining. */
  jumpSeen: number | null;
  jumpBuffer: number;
  /** Seconds until another dive / flap is allowed. */
  jumpCd: number;
  /** A jump press that arrived while `jumpCd` was still active. */
  jumpQueued: boolean;
  /** Id of the carried chicken, if any. */
  carrying: number | null;
  /** Human vs Chicken: id of the chicken this player steers (null for humans, and for chickens with none left). */
  pawn: number | null;
}

export type PlayerEvent = 'dive' | 'land';

export function createPlayer(init: {
  id: number;
  token: string;
  name: string;
  team: TeamId;
  color: string;
  local?: boolean;
}): Player {
  return {
    ...init,
    local: init.local ?? false,
    connected: true,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vz: 0,
    vy: 0,
    yaw: init.team === 0 ? Math.PI / 2 : -Math.PI / 2,
    px: 0,
    py: 0,
    pz: 0,
    pyaw: 0,
    state: 'idle',
    stateTime: 0,
    input: { x: 0, y: 0 },
    jumpSeen: null,
    jumpBuffer: 0,
    jumpCd: 0,
    jumpQueued: false,
    carrying: null,
    pawn: null,
  };
}

/** Stick -> world direction + strength 0..1 with deadzone. Screen-up (y>0) is world -z. */
export function stickToWorld(input: { x: number; y: number }): { dx: number; dz: number; strength: number } {
  const mag = Math.hypot(input.x, input.y);
  const dead = CONFIG.player.stickDeadzone;
  if (mag < dead) return { dx: 0, dz: 0, strength: 0 };
  const strength = Math.min(1, (mag - dead) / (1 - dead));
  return { dx: input.x / mag, dz: -input.y / mag, strength };
}

function turnToward(current: number, target: number, maxStep: number): number {
  let d = target - current;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d) <= maxStep ? target : current + Math.sign(d) * maxStep;
}

function approach2(p: Player, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - p.vx;
  const dz = tz - p.vz;
  const d = Math.hypot(dx, dz);
  if (d <= maxDelta) {
    p.vx = tx;
    p.vz = tz;
  } else {
    p.vx += (dx / d) * maxDelta;
    p.vz += (dz / d) * maxDelta;
  }
}

/** Advances one player by dt. Returns a one-shot event when a dive starts or ends. */
export function stepPlayer(p: Player, dt: number, terrain: Terrain = 'grass'): PlayerEvent | null {
  const cfg = CONFIG.player;
  const ground = CONFIG.terrain[terrain];
  p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);
  p.jumpCd = Math.max(0, p.jumpCd - dt);
  p.stateTime += dt;
  let event: PlayerEvent | null = null;

  if (p.state === 'idle' || p.state === 'run') {
    if (p.jumpQueued && p.jumpCd <= 0) {
      p.jumpQueued = false;
      p.jumpBuffer = Math.max(p.jumpBuffer, cfg.jumpBuffer);
    }
    const { dx, dz, strength } = stickToWorld(p.input);
    const speed = cfg.runSpeed * (p.carrying !== null ? cfg.carrySpeedMul : 1) * strength * ground.speed;
    approach2(p, dx * speed, dz * speed, cfg.accel * dt);
    if (strength > 0) p.yaw = turnToward(p.yaw, Math.atan2(dx, dz), cfg.turnRate * dt);
    const next: PlayerState = Math.hypot(p.vx, p.vz) > 0.3 ? 'run' : 'idle';
    if (next !== p.state) {
      p.state = next;
      p.stateTime = 0;
    }

    if (p.jumpBuffer > 0 && terrain === 'water') {
      p.jumpBuffer = 0; // cannot dive while wading
    } else if (p.jumpBuffer > 0 && p.jumpCd <= 0) {
      // Dive forward along the facing direction: fast horizontally, a small hop upwards.
      p.jumpBuffer = 0;
      p.jumpQueued = false;
      p.vx = Math.sin(p.yaw) * cfg.diveSpeed;
      p.vz = Math.cos(p.yaw) * cfg.diveSpeed;
      p.vy = cfg.diveUp;
      p.state = 'dive';
      p.stateTime = 0;
      event = 'dive';
    }
  } else if (p.state === 'dive') {
    p.vy -= cfg.gravity * dt;
    p.y += p.vy * dt;
    if (p.y <= 0 && p.vy < 0) {
      p.y = 0;
      p.vy = 0;
      p.state = 'recover';
      p.stateTime = 0;
      // Lock dives for the belly-slide and a short gap after, so holding JUMP does not chain.
      p.jumpCd = Math.max(p.jumpCd, cfg.recoverTime + cfg.diveCooldown);
      event = 'land';
    }
  } else {
    // recover: belly-slide to a stop, no control
    const speed = Math.hypot(p.vx, p.vz);
    const slowed = Math.max(0, speed - cfg.slideFriction * ground.slide * dt);
    if (speed > 1e-6) {
      p.vx *= slowed / speed;
      p.vz *= slowed / speed;
    }
    if (p.stateTime >= cfg.recoverTime) {
      p.state = 'idle';
      p.stateTime = 0;
    }
  }

  p.x += p.vx * dt;
  p.z += p.vz * dt;
  return event;
}

/** Two hand-sphere centres, in world space. Used for both collision and rendering. */
export function handPositions(p: Pick<Player, 'x' | 'y' | 'z' | 'yaw' | 'state'>): [Vec3, Vec3] {
  const cfg = CONFIG.player;
  const down = p.state === 'dive' || p.state === 'recover';
  const reach = down ? cfg.diveHandReach : cfg.runHandReach;
  const height = down ? cfg.diveHandHeight : cfg.runHandHeight;
  const fx = Math.sin(p.yaw);
  const fz = Math.cos(p.yaw);
  const rx = Math.cos(p.yaw);
  const rz = -Math.sin(p.yaw);
  const bx = p.x + fx * reach;
  const bz = p.z + fz * reach;
  const y = p.y + height;
  return [
    { x: bx + rx * cfg.handSpread, y, z: bz + rz * cfg.handSpread },
    { x: bx - rx * cfg.handSpread, y, z: bz - rz * cfg.handSpread },
  ];
}

/** Hands can only catch during a dive and the first moments of the landing slide. */
export function handsActive(p: Player): boolean {
  return p.state === 'dive' || (p.state === 'recover' && p.stateTime < CONFIG.player.landCatchGrace);
}
