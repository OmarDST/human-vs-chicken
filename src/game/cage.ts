import { CONFIG } from './config';
import type { TeamId } from '../net/protocol';
import { MODE } from './mode';

/** Axis-aligned team cage on the arena floor. Doubles as the scoring zone. */
export interface Cage {
  team: TeamId;
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  /** Slot grid for caged chickens (default 4 x 4). */
  cols?: number;
  rows?: number;
}

export function makeCages(): [Cage, Cage] {
  const { edge, topInset, halfW, halfD } = CONFIG.cage;
  const { halfW: aw, zMin, zMax } = CONFIG.arena;
  return [
    { team: 0, x: -(aw - halfW - edge), z: zMin + topInset + halfD, halfW, halfD },
    { team: 1, x: aw - halfW - edge, z: zMax - edge - halfD, halfW, halfD },
  ];
}

/** Human vs Chicken: the one coop in the middle (centred between the two sides, belongs to the humans). */
export function makeCenterCage(): Cage {
  return { team: 0, ...CONFIG.cage.center };
}

const CORNER = makeCages();
const CENTER = makeCenterCage();

/** The coops of the current game mode. */
export function activeCages(): readonly Cage[] {
  return MODE.current === 'hvc' ? [CENTER] : CORNER;
}

/** Every coop of every mode (for things that must stay clear in all of them, like grass scatter). */
export function allCages(): readonly Cage[] {
  return [...CORNER, CENTER];
}

export function insideCage(cage: Cage, x: number, z: number, margin = 0): boolean {
  return Math.abs(x - cage.x) <= cage.halfW + margin && Math.abs(z - cage.z) <= cage.halfD + margin;
}

/** Pushes a circle at (pos.x,pos.z) out of the cage rectangle (chickens cannot enter cages on their own). */
export function pushOutOfCage(cage: Cage, pos: { x: number; z: number }, radius: number): void {
  const hw = cage.halfW + radius;
  const hd = cage.halfD + radius;
  const dx = pos.x - cage.x;
  const dz = pos.z - cage.z;
  if (Math.abs(dx) >= hw || Math.abs(dz) >= hd) return;
  const penX = hw - Math.abs(dx);
  const penZ = hd - Math.abs(dz);
  if (penX < penZ) pos.x = cage.x + (dx >= 0 ? hw : -hw);
  else pos.z = cage.z + (dz >= 0 ? hd : -hd);
}

/** Tidy grid slot inside the cage for the n-th caged chicken. */
export function cageSlot(cage: Cage, n: number): { x: number; z: number } {
  const COLS = cage.cols ?? 4;
  const ROWS = cage.rows ?? 4;
  const i = n % (COLS * ROWS);
  const col = i % COLS;
  const row = Math.floor(i / COLS);
  const cx = ((col + 0.5) / COLS - 0.5) * 2 * (cage.halfW - 0.6);
  const cz = ((row + 0.5) / ROWS - 0.5) * 2 * (cage.halfD - 0.6);
  return { x: cage.x + cx, z: cage.z + cz };
}
