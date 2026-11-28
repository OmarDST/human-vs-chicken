import { bounds } from './bounds';
import { CONFIG } from './config';
import { Cage, cageSlot, insideCage, makeCages, pushOutOfCage } from './cage';
import { Chicken, createChicken, Rng, stepChicken } from './chicken';
import { pickClear, resolveObstacles, terrainAt } from './map';
import { createPlayer, handPositions, handsActive, Player, stepPlayer } from './player';
import { jumpIsNewer, Phase, TeamId } from '../net/protocol';

/** Events carry the floor position (x, z) so the renderer can place particles. */
export type GameEvent =
  | { type: 'dive'; player: number; x: number; z: number }
  | { type: 'land'; player: number; x: number; z: number }
  | { type: 'catch'; player: number; chicken: number; x: number; z: number }
  | { type: 'drop'; player: number; chicken: number; reason: 'dive' | 'stolen' | 'disconnect'; x: number; z: number }
  | { type: 'steal'; thief: number; victim: number; x: number; z: number }
  | { type: 'score'; player: number; team: TeamId; chicken: number; x: number; z: number }
  | { type: 'phase'; phase: Phase };

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The authoritative game simulation. Pure TypeScript with no DOM or network
 * dependencies, so it runs unchanged in the browser and in Node tests.
 */
export class World {
  phase: Phase = 'lobby';
  timeLeft: number = CONFIG.round.seconds;
  endedTime = 0;
  scores: [number, number] = [0, 0];
  tick = 0;

  readonly players = new Map<number, Player>();
  chickens: Chicken[] = [];
  readonly cages: [Cage, Cage] = makeCages();
  private events: GameEvent[] = [];
  private nextPlayerId = 1;
  private readonly rng: Rng;

  constructor(seed = Date.now()) {
    this.rng = makeRng(seed);
  }

  // ---- players -----------------------------------------------------------

  addPlayer(init: { name: string; token: string; team?: TeamId; local?: boolean }): Player {
    const team = init.team ?? this.balancedTeam();
    const id = this.nextPlayerId++;
    const p = createPlayer({
      id,
      token: init.token,
      name: init.name || `Player ${id}`,
      team,
      color: this.pickColor(team, id),
      local: init.local,
    });
    this.respawn(p);
    this.players.set(id, p);
    return p;
  }

  removePlayer(id: number): void {
    const p = this.players.get(id);
    if (!p) return;
    this.dropChicken(p, 'disconnect');
    this.players.delete(id);
  }

  setConnected(id: number, connected: boolean): void {
    const p = this.players.get(id);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    if (!connected) {
      this.dropChicken(p, 'disconnect');
      p.input = { x: 0, y: 0 };
      p.jumpBuffer = 0;
      p.vx = p.vz = p.vy = 0;
      p.y = 0;
      p.state = 'idle';
      p.stateTime = 0;
    } else {
      // The phone restarts its jump counter after reconnecting.
      p.jumpSeen = null;
    }
  }

  setInput(id: number, x: number, y: number, jumpCounter: number): void {
    const p = this.players.get(id);
    if (!p || !p.connected) return;
    p.input.x = x;
    p.input.y = y;
    if (p.jumpSeen === null) {
      p.jumpSeen = jumpCounter;
    } else if (jumpIsNewer(jumpCounter, p.jumpSeen)) {
      p.jumpSeen = jumpCounter;
      p.jumpBuffer = CONFIG.player.jumpBuffer;
    }
  }

  /** Team switching is only allowed outside a running round. */
  setTeam(id: number, team: TeamId): boolean {
    const p = this.players.get(id);
    if (!p || this.phase === 'playing' || p.team === team) return false;
    p.team = team;
    p.color = this.pickColor(team, id);
    this.respawn(p);
    return true;
  }

  teamCounts(): [number, number] {
    const c: [number, number] = [0, 0];
    for (const p of this.players.values()) c[p.team]++;
    return c;
  }

  private balancedTeam(): TeamId {
    const [a, b] = this.teamCounts();
    return a <= b ? 0 : 1;
  }

  private pickColor(team: TeamId, id: number): string {
    const shades = CONFIG.colors.shades[team];
    const used = new Set<string>();
    for (const p of this.players.values()) if (p.team === team && p.id !== id) used.add(p.color);
    return shades.find((s) => !used.has(s)) ?? shades[id % shades.length];
  }

  private respawn(p: Player): void {
    const cage = this.cages[p.team];
    // Spawn on the open ground just in front of the team's coop, towards the middle of the map.
    const side = p.team === 0 ? 1 : -1;
    const dz = p.team === 0 ? 1 : -1;
    const za = cage.z + dz * (cage.halfD + 1.3);
    const zb = cage.z + dz * (cage.halfD + 4.5);
    const xa = cage.x - side * 1.5;
    const xb = cage.x + side * 7;
    const spot =
      pickClear(
        this.rng,
        { x0: Math.min(xa, xb), x1: Math.max(xa, xb), z0: Math.min(za, zb), z1: Math.max(za, zb) },
        0.8,
      ) ?? { x: cage.x, z: za };
    p.x = spot.x;
    p.z = spot.z;
    p.y = 0;
    p.vx = p.vz = p.vy = 0;
    p.yaw = p.team === 0 ? Math.PI / 2 : -Math.PI / 2;
    p.state = 'idle';
    p.stateTime = 0;
    p.jumpBuffer = 0;
    p.px = p.x;
    p.py = 0;
    p.pz = p.z;
    p.pyaw = p.yaw;
  }

  // ---- round control -----------------------------------------------------

  start(): void {
    if (this.phase === 'playing') return;
    this.scores = [0, 0];
    this.timeLeft = CONFIG.round.seconds;
    this.endedTime = 0;
    this.spawnChickens();
    for (const p of this.players.values()) {
      p.carrying = null;
      this.respawn(p);
    }
    this.setPhase('playing');
  }

  toLobby(): void {
    this.chickens = [];
    this.scores = [0, 0];
    this.timeLeft = CONFIG.round.seconds;
    for (const p of this.players.values()) {
      p.carrying = null;
      this.respawn(p);
    }
    this.setPhase('lobby');
  }

  winner(): TeamId | null {
    if (this.scores[0] === this.scores[1]) return null;
    return this.scores[0] > this.scores[1] ? 0 : 1;
  }

  chickensLeft(): number {
    let n = 0;
    for (const c of this.chickens) if (c.state !== 'caged') n++;
    return n;
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.events.push({ type: 'phase', phase });
  }

  private spawnChickens(): void {
    this.chickens = [];
    // Dry open ground in the middle of the kampong, well away from the coops and the river.
    // Dry open ground between the two corner coops.
    const box = { x0: -10.5, x1: 10.5, z0: CONFIG.arena.zMin + 1.8, z1: CONFIG.arena.zMax - 1.5 };
    for (let i = 0; i < CONFIG.round.chickens; i++) {
      const spot =
        pickClear(this.rng, box, 0.9, this.chickens, CONFIG.chicken.radius * 3) ??
        pickClear(this.rng, box, 0.6) ?? { x: 0, z: 1 };
      this.chickens.push(createChicken(i, spot.x, spot.z, this.rng));
    }
  }

  // ---- simulation --------------------------------------------------------

  step(dt: number): void {
    this.tick++;
    const pr = CONFIG.player.radius;

    for (const p of this.players.values()) {
      p.px = p.x;
      p.py = p.y;
      p.pz = p.z;
      p.pyaw = p.yaw;
    }
    for (const c of this.chickens) {
      c.px = c.x;
      c.py = c.y;
      c.pz = c.z;
      c.pyaw = c.yaw;
    }

    const active: Player[] = [];
    for (const p of this.players.values()) if (p.connected) active.push(p);

    for (const p of active) {
      const ev = stepPlayer(p, dt, terrainAt(p.x, p.z));
      if (ev === 'dive') {
        if (p.carrying !== null) this.dropChicken(p, 'dive');
        this.events.push({ type: 'dive', player: p.id, x: p.x, z: p.z });
      } else if (ev === 'land') {
        this.events.push({ type: 'land', player: p.id, x: p.x, z: p.z });
      }
      bounds.clamp(p, pr);
      // Houses and props are solid: running slides along them, a dive that hits one stops dead.
      const hit = resolveObstacles(p, pr);
      resolveObstacles(p, pr); // second pass settles tight corners between two solids
      if (hit && p.state === 'dive') p.vx = p.vz = 0;
    }
    this.separatePlayers(active);
    // Pushing players apart must not shove anyone into a wall.
    for (const p of active) {
      bounds.clamp(p, pr);
      resolveObstacles(p, pr);
    }

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.stepChickens(dt, active);
      this.handleHands(active);
      this.handleDeposits(active);
      if (this.timeLeft <= 0 || this.chickensLeft() === 0) {
        this.endedTime = 0;
        this.setPhase('ended');
      }
    } else if (this.phase === 'ended') {
      this.endedTime += dt;
    }
  }

  private separatePlayers(active: Player[]): void {
    const minD = CONFIG.player.radius * 1.8;
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i];
        const b = active[j];
        if (a.y > 0.05 || b.y > 0.05 || a.state === 'dive' || b.state === 'dive') continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d >= minD || d < 1e-6) continue;
        const push = (minD - d) / 2;
        a.x -= (dx / d) * push;
        a.z -= (dz / d) * push;
        b.x += (dx / d) * push;
        b.z += (dz / d) * push;
      }
    }
  }

  private stepChickens(dt: number, active: Player[]): void {
    const cr = CONFIG.chicken.radius;
    for (const c of this.chickens) {
      if (c.state === 'free') {
        stepChicken(c, dt, active, this.rng);
        resolveObstacles(c, cr);
        resolveObstacles(c, cr);
        for (const cage of this.cages) pushOutOfCage(cage, c, cr);
      } else if (c.state === 'carried') {
        const p = c.carrier === null ? undefined : this.players.get(c.carrier);
        if (p) {
          c.x = p.x + Math.sin(p.yaw) * 0.1;
          c.z = p.z + Math.cos(p.yaw) * 0.1;
          c.y = p.y + CONFIG.carry.height;
          c.yaw = p.yaw;
        }
      }
    }
  }

  private handleHands(active: Player[]): void {
    const cfg = CONFIG.player;
    const catchDist = cfg.handRadius + CONFIG.chicken.radius;
    // Rotate who goes first each tick so simultaneous grabs are not biased toward one player.
    const n = active.length;
    for (let k = 0; k < n; k++) {
      const p = active[(k + this.tick) % n];
      if (!handsActive(p)) continue;
      const hands = handPositions(p);

      if (p.carrying === null) {
        let best: Chicken | null = null;
        let bestD = Infinity;
        for (const c of this.chickens) {
          if (c.state !== 'free' || c.immune > 0) continue;
          for (const h of hands) {
            const d = Math.hypot(h.x - c.x, h.y - (c.y + CONFIG.chicken.radius), h.z - c.z);
            if (d < catchDist && d < bestD) {
              best = c;
              bestD = d;
            }
          }
        }
        if (best) {
          best.state = 'carried';
          best.carrier = p.id;
          best.vx = best.vz = best.vy = 0;
          p.carrying = best.id;
          this.events.push({ type: 'catch', player: p.id, chicken: best.id, x: best.x, z: best.z });
        }
      }

      if (CONFIG.stealEnabled) {
        const stealDist = cfg.handRadius + CONFIG.stealBodyRadius;
        for (const v of active) {
          if (v.team === p.team || v.carrying === null) continue;
          const hit = hands.some(
            (h) => Math.hypot(h.x - v.x, h.y - (v.y + CONFIG.stealBodyHeight), h.z - v.z) < stealDist,
          );
          if (hit) {
            this.dropChicken(v, 'stolen');
            this.events.push({ type: 'steal', thief: p.id, victim: v.id, x: v.x, z: v.z });
          }
        }
      }
    }
  }

  private handleDeposits(active: Player[]): void {
    for (const p of active) {
      if (p.carrying === null || (p.state !== 'idle' && p.state !== 'run')) continue;
      const cage = this.cages[p.team];
      if (!insideCage(cage, p.x, p.z)) continue;
      const c = this.chickens[p.carrying];
      const slot = cageSlot(cage, this.scores[p.team]);
      c.state = 'caged';
      c.carrier = null;
      c.cageTeam = p.team;
      c.x = slot.x;
      c.z = slot.z;
      c.y = 0;
      c.vx = c.vz = c.vy = 0;
      p.carrying = null;
      this.scores[p.team]++;
      this.events.push({ type: 'score', player: p.id, team: p.team, chicken: c.id, x: cage.x, z: cage.z });
    }
  }

  /** The carried chicken breaks free: pops up, briefly immune to being grabbed, then flees. */
  private dropChicken(p: Player, reason: 'dive' | 'stolen' | 'disconnect'): void {
    if (p.carrying === null) return;
    const c = this.chickens[p.carrying];
    p.carrying = null;
    if (!c) return;
    const a = this.rng() * Math.PI * 2;
    c.state = 'free';
    c.carrier = null;
    c.immune = CONFIG.chicken.dropImmunity;
    c.vx = Math.sin(a) * CONFIG.carry.dropKick;
    c.vz = Math.cos(a) * CONFIG.carry.dropKick;
    c.vy = 2;
    this.events.push({ type: 'drop', player: p.id, chicken: c.id, reason, x: p.x, z: p.z });
  }
}
