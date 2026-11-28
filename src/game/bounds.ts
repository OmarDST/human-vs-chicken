import { CONFIG } from './config';

/**
 * Where characters may stand. There are no walls: the renderer measures the ground that is actually
 * visible on screen (a trapezoid, since the camera is tilted) and publishes it here, so the screen
 * edge is the border. Until then (headless tests) it is the plain rectangle from CONFIG.arena.
 */
export const bounds = {
  zMin: CONFIG.arena.zMin as number,
  zMax: CONFIG.arena.zMax as number,
  /** Half width of the playable strip at zMin and at zMax. */
  halfWTop: CONFIG.arena.halfW as number,
  halfWBottom: CONFIG.arena.halfW as number,
  halfWAt(z: number): number {
    const t = (z - this.zMin) / (this.zMax - this.zMin);
    return this.halfWTop + (this.halfWBottom - this.halfWTop) * Math.max(0, Math.min(1, t));
  },
  /** Clamps a point `r` inside the bounds (in place). */
  clamp(p: { x: number; z: number }, r: number): void {
    p.z = Math.max(this.zMin + r, Math.min(this.zMax - r, p.z));
    const w = this.halfWAt(p.z) - r;
    p.x = Math.max(-w, Math.min(w, p.x));
  },
  /** True when (x, z) is within `margin` of an edge. */
  nearEdge(x: number, z: number, margin: number): boolean {
    return Math.abs(x) > this.halfWAt(z) - margin || z < this.zMin + margin || z > this.zMax - margin;
  },
};
