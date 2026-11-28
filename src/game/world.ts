import { bounds } from './bounds';
import { CONFIG } from './config';
import { Cage, activeCages, cageSlot, makeCages, insideCage, pushOutOfCage } from './cage';
import { Chicken, createChicken, Rng, stepChicken, stepControlled } from './chicken';
import { pickClear, PROPS, resolveObstacles, SHAKE_SOLIDS, setMapMode, terrainAt } from './map';
import { CHICKEN_TEAM, HUMAN_TEAM } from './mode';
import { collideBodies, createBodies, makeBody, PropBody, stepBody } from './propbodies';
import { createPlayer, handPositions, handsActive, Player, stepPlayer } from './player';
import { GameMode, jumpIsNewer, Phase, TeamId } from '../net/protocol';

/** Events carry the floor position (x, z) so the renderer can place particles. */
export type GameEvent =
  | { type: 'dive'; player: number; x: number; z: number }
  | { type: 'land'; player: number; x: number; z: number }
  | { type: 'catch'; player: number; chicken: number; victim: number | null; x: number; z: number }
  | { type: 'drop'; player: number; chicken: number; reason: 'dive' | 'stolen' | 'disconnect'; x: number; z: number }
  | { type: 'steal'; thief: number; victim: number; x: number; z: number }
  /** `victim` is the player whose chicken it was (Human vs Chicken), else null. */
  | { type: 'score'; player: number; team: TeamId; chicken: number; victim: number | null; x: number; z: number }
  /** A chicken player took over a (new) chicken. */
  | { type: 'swap'; player: number; chicken: number; x: number; z: number }
  /** A player-steered chicken started a flap-dash. */
  | { type: 'flap'; chicken: number; x: number; z: number }
  /** A player bumped scenery: `part` says what was hit; (nx, nz) points from the player into the prop. */
  | { type: 'propHit'; prop: number; part: 'trunk' | 'pole' | 'line' | 'body'; x: number; z: number; nx: number; nz: number; strength: number; dive: boolean }
  | { type: 'coconut'; prop: number; x: number; z: number }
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
  mode: GameMode = 'hvh';
  timeLeft: number = CONFIG.round.seconds;
  endedTime = 0;
  scores: [number, number] = [0, 0];
  tick = 0;

  readonly players = new Map<number, Player>();
  chickens: Chicken[] = [];
  /** The coops of the current mode: two corner coops, or the single middle one in Human vs Chicken. */
  get cages(): readonly Cage[] {
    return activeCages();
  }

  /** Knock-about scenery (jars, crates, firewood, fallen coconuts). */
  bodies: PropBody[] = createBodies();
  /** Coconuts still hanging in each palm, indexed like PROPS. */
  nuts: number[] = PROPS.map((p) => (p.kind === 'palm' ? CONFIG.props.nutsPerPalm : 0));
  private readonly hitCd = new Map<number, number>();
  private events: GameEvent[] = [];
  private nextPlayerId = 1;
  private readonly rng: Rng;

  constructor(seed = Date.now()) {
    this.rng = makeRng(seed);
    setMapMode('hvh');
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
    if (this.phase === 'playing' && this.isChickenRole(p)) this.assignPawn(p, true);
    return p;
  }

  removePlayer(id: number): void {
    const p = this.players.get(id);
    if (!p) return;
    this.dropChicken(p, 'disconnect');
    this.releasePawn(p);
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
      p.jumpCd = 0;
      p.jumpQueued = false;
      p.vx = p.vz = p.vy = 0;
      p.y = 0;
      p.state = 'idle';
      p.stateTime = 0;
    } else {
      // The phone restarts its jump counter after reconnecting.
      p.jumpSeen = null;
      if (this.phase === 'playing' && this.isChickenRole(p) && p.pawn === null) this.assignPawn(p, true);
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
      if (p.jumpCd <= 0) p.jumpBuffer = CONFIG.player.jumpBuffer;
      else p.jumpQueued = true;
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

  /** Switches game mode (lobby only): re-lays the map and puts everyone back at the start. */
  setMode(mode: GameMode): boolean {
    if (this.phase !== 'lobby' || mode === this.mode) return false;
    this.mode = mode;
    setMapMode(mode);
    this.resetProps();
    for (const p of this.players.values()) this.respawn(p);
    return true;
  }

  /** Human vs Chicken: this player is on the chicken side. */
  isChickenRole(p: Player): boolean {
    return this.mode === 'hvc' && p.team === CHICKEN_TEAM;
  }

  /** Chicken players have no human body once a round is on: they steer a chicken instead. */
  isPawn(p: Player): boolean {
    return this.isChickenRole(p) && this.phase !== 'lobby';
  }

  /** The chicken a player steers, if any. */
  pawnOf(p: Player): Chicken | null {
    return p.pawn === null ? null : (this.chickens[p.pawn] ?? null);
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
    if (this.mode === 'hvc') {
      // Humans start on the left edge, the chickens' (lobby-only) bodies on the right.
      const left = p.team === HUMAN_TEAM;
      const spot =
        pickClear(this.rng, { x0: left ? -15.6 : 12.2, x1: left ? -12.2 : 15.6, z0: -6.5, z1: 11 }, 0.8) ?? { x: left ? -14 : 14, z: 1 };
      this.place(p, spot.x, spot.z, left ? Math.PI / 2 : -Math.PI / 2);
      return;
    }
    const cage = makeCages()[p.team];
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
    this.place(p, spot.x, spot.z, p.team === 0 ? Math.PI / 2 : -Math.PI / 2);
  }

  private place(p: Player, x: number, z: number, yaw: number): void {
    p.x = x;
    p.z = z;
    p.y = 0;
    p.vx = p.vz = p.vy = 0;
    p.yaw = yaw;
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
      p.pawn = null;
      this.respawn(p);
    }
    // Human vs Chicken: every chicken player starts as a random chicken.
    for (const p of this.players.values()) if (this.isChickenRole(p)) this.assignPawn(p, false);
    this.resetProps();
    this.setPhase('playing');
  }

  toLobby(): void {
    this.resetProps();
    this.chickens = [];
    this.scores = [0, 0];
    this.timeLeft = CONFIG.round.seconds;
    for (const p of this.players.values()) {
      p.carrying = null;
      p.pawn = null;
      this.respawn(p);
    }
    this.setPhase('lobby');
  }

  winner(): TeamId | null {
    // Human vs Chicken: all chickens caged is a human win, running out the clock is a chicken win.
    if (this.mode === 'hvc') return this.chickensLeft() === 0 ? HUMAN_TEAM : CHICKEN_TEAM;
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

  /** Puts every prop back and re-hangs the coconuts. */
  private resetProps(): void {
    this.bodies = createBodies();
    this.nuts = PROPS.map((p) => (p.kind === 'palm' ? CONFIG.props.nutsPerPalm : 0));
    this.hitCd.clear();
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.events.push({ type: 'phase', phase });
  }

  private spawnChickens(): void {
    this.chickens = [];
    // Dry open ground in the middle of the kampong, well away from the coops and the river.
    // Dry open ground between the two corner coops.
    const hvc = this.mode === 'hvc';
    const half = hvc ? 13 : 10.5;
    const box = { x0: -half, x1: half, z0: CONFIG.arena.zMin + 1.8, z1: CONFIG.arena.zMax - 1.5 };
    const count = hvc ? CONFIG.round.chickensHvc : CONFIG.round.chickens;
    for (let i = 0; i < count; i++) {
      // Never inside a coop (the middle coop sits in the spawn box).
      let spot: { x: number; z: number } | null = null;
      for (let k = 0; k < 12 && !spot; k++) {
        const s = pickClear(this.rng, box, 0.9, this.chickens, CONFIG.chicken.radius * 3);
        if (s && !this.cages.some((c) => insideCage(c, s.x, s.z, 0.9))) spot = s;
      }
      spot ??= pickClear(this.rng, box, 0.6) ?? { x: -half, z: 1 };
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

    // Players with a body on the field. Chicken players in Human vs Chicken steer a chicken instead.
    const active: Player[] = [];
    for (const p of this.players.values()) {
      if (this.isPawn(p)) {
        p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);
        p.jumpCd = Math.max(0, p.jumpCd - dt);
        if (p.jumpQueued && p.jumpCd <= 0) {
          p.jumpQueued = false;
          p.jumpBuffer = Math.max(p.jumpBuffer, CONFIG.player.jumpBuffer);
        }
      }
      else if (p.connected) active.push(p);
    }

    for (const p of active) {
      const ev = stepPlayer(p, dt, terrainAt(p.x, p.z));
      if (ev === 'dive') {
        if (p.carrying !== null) this.dropChicken(p, 'dive');
        this.events.push({ type: 'dive', player: p.id, x: p.x, z: p.z });
      } else if (ev === 'land') {
        this.events.push({ type: 'land', player: p.id, x: p.x, z: p.z });
      }
      this.detectHits(p);
      bounds.clamp(p, pr);
      // Houses and props are solid: running slides along them, a dive that hits one stops dead.
      const hit = resolveObstacles(p, pr);
      resolveObstacles(p, pr); // second pass settles tight corners between two solids
      if (hit && p.state === 'dive') p.vx = p.vz = 0;
    }
    this.separatePlayers(active);
    this.stepProps(dt, active);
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

  // ---- interactive props ---------------------------------------------------

  /** Running or diving into a palm, banana plant or washing line sets off a shake (and maybe a coconut). */
  private detectHits(p: Player): void {
    const cfg = CONFIG.props;
    const speed = Math.hypot(p.vx, p.vz);
    if (speed < cfg.hitSpeed) return;
    const pr = CONFIG.player.radius;
    const dive = p.state === 'dive';
    for (const s of SHAKE_SOLIDS) {
      const dx = s.x - p.x;
      const dz = s.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > s.r + pr + 0.12 || (this.hitCd.get(s.prop) ?? 0) > 0) continue;
      const prop = PROPS[s.prop];
      this.hitCd.set(s.prop, cfg.hitCooldown);
      const nx = d > 1e-5 ? dx / d : Math.sin(p.yaw);
      const nz = d > 1e-5 ? dz / d : Math.cos(p.yaw);
      const part = prop.kind === 'clothesline' ? 'pole' : 'trunk';
      this.events.push({ type: 'propHit', prop: s.prop, part, x: s.x, z: s.z, nx, nz, strength: speed, dive });
      if (prop.kind === 'palm') this.shakeCoconut(s.prop, nx, nz, dive);
    }
    // Brushing through the hanging washing between the poles.
    for (const [i, prop] of PROPS.entries()) {
      if (prop.kind !== 'clothesline' || (this.hitCd.get(i) ?? 0) > 0) continue;
      const half = (prop.len ?? 4) / 2 - 0.2;
      if (Math.abs(p.x - prop.x) > half || Math.abs(p.z - prop.z) > pr + 0.25) continue;
      this.hitCd.set(i, cfg.hitCooldown);
      const side = p.z >= prop.z ? -1 : 1;
      this.events.push({ type: 'propHit', prop: i, part: 'line', x: p.x, z: prop.z, nx: 0, nz: side, strength: speed, dive });
    }
  }

  /** A hit palm sometimes lets one of its coconuts go. */
  private shakeCoconut(prop: number, nx: number, nz: number, dive: boolean): void {
    const cfg = CONFIG.props;
    if (this.nuts[prop] <= 0) return;
    if (this.rng() >= (dive ? cfg.nutChanceDive : cfg.nutChance)) return;
    this.nuts[prop]--;
    const p = PROPS[prop];
    const a = this.rng() * Math.PI * 2;
    const b = makeBody('coconut', -1, p.x + Math.cos(a) * 0.35, p.z + Math.sin(a) * 0.35, 0.2, a, 3.3 * (p.scale ?? 1));
    // Falls roughly away from where it was hit.
    b.vx = nx * (0.6 + this.rng() * 1.2);
    b.vz = nz * (0.6 + this.rng() * 1.2);
    this.bodies.push(b);
    let nutsOnGround = this.bodies.filter((o) => o.kind === 'coconut');
    while (nutsOnGround.length > cfg.maxCoconuts) {
      this.bodies.splice(this.bodies.indexOf(nutsOnGround[0]), 1);
      nutsOnGround = nutsOnGround.slice(1);
    }
    this.events.push({ type: 'coconut', prop, x: b.x, z: b.z });
  }

  private stepProps(dt: number, active: Player[]): void {
    for (const [k, t] of this.hitCd) {
      if (t - dt <= 0) this.hitCd.delete(k);
      else this.hitCd.set(k, t - dt);
    }
    const pr = CONFIG.player.radius;
    for (const b of this.bodies) stepBody(b, dt, this.cages);
    collideBodies(this.bodies);

    for (const p of active) {
      for (const b of this.bodies) {
        if (b.y > 1.4) continue;
        const dx = b.x - p.x;
        const dz = b.z - p.z;
        const d = Math.hypot(dx, dz);
        const min = pr + b.r;
        if (d >= min) continue;
        const nx = d > 1e-5 ? dx / d : Math.sin(p.yaw);
        const nz = d > 1e-5 ? dz / d : Math.cos(p.yaw);
        // How fast the player is moving into it, relative to the prop.
        const rel = p.vx * nx + p.vz * nz - (b.vx * nx + b.vz * nz);
        const dive = p.state === 'dive';
        b.x = p.x + nx * min;
        b.z = p.z + nz * min;
        if (rel > 0.2) {
          const kick = rel * b.bounce * (dive ? 1.5 : 1.15);
          const vn = b.vx * nx + b.vz * nz;
          if (kick > vn) {
            b.vx += nx * (kick - vn);
            b.vz += nz * (kick - vn);
          }
          b.spin += (nx * p.vz - nz * p.vx) * 0.4;
          if (b.kind !== 'coconut' && b.kind !== 'woodpile' && rel > 3 && b.y === 0) b.vy = Math.min(3, rel * 0.25);
          if (rel > CONFIG.props.hitSpeed && b.cd <= 0) {
            b.cd = 0.25;
            this.events.push({ type: 'propHit', prop: b.prop, part: 'body', x: b.x, z: b.z, nx, nz, strength: rel, dive });
          }
        }
        // Wedged against a wall: settle it, and if it still overlaps, the player gives way.
        resolveObstacles(b, b.r);
        bounds.clamp(b, b.r);
        const d2 = Math.hypot(b.x - p.x, b.z - p.z);
        if (d2 < min && d2 > 1e-5) {
          p.x = b.x - ((b.x - p.x) / d2) * min;
          p.z = b.z - ((b.z - p.z) / d2) * min;
        }
      }
    }
  }

  private pushChickenOutOfBody(c: Chicken, b: PropBody, cr: number): void {
    if (b.y > 1) return;
    const dx = c.x - b.x;
    const dz = c.z - b.z;
    const d = Math.hypot(dx, dz);
    const min = cr + b.r;
    if (d >= min) return;
    if (d < 1e-5) c.x = b.x + min;
    else {
      c.x = b.x + (dx / d) * min;
      c.z = b.z + (dz / d) * min;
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
        const pilot = this.pilotOf(c);
        if (pilot) {
          if (stepControlled(c, pilot.input, pilot.jumpBuffer > 0, dt, pilot)) {
            pilot.jumpBuffer = 0;
            pilot.jumpQueued = false;
            this.events.push({ type: 'flap', chicken: c.id, x: c.x, z: c.z });
          }
        } else {
          stepChicken(c, dt, active, this.rng);
        }
        // Movable props first, so a chicken squeezed against a wall ends up outside the wall, not inside it.
        for (const b of this.bodies) this.pushChickenOutOfBody(c, b, cr);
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

  /** The connected player steering this chicken right now (otherwise it runs on its own). */
  private pilotOf(c: Chicken): Player | null {
    if (c.controller === null) return null;
    const p = this.players.get(c.controller);
    return p && p.connected && this.isPawn(p) ? p : null;
  }

  /** Gives a chicken player a random free chicken that nobody else steers. */
  private assignPawn(p: Player, announce: boolean): void {
    this.releasePawn(p);
    const free = this.chickens.filter((c) => c.state === 'free' && c.controller === null);
    if (free.length === 0) return;
    const c = free[Math.floor(this.rng() * free.length)];
    c.controller = p.id;
    p.pawn = c.id;
    if (announce) this.events.push({ type: 'swap', player: p.id, chicken: c.id, x: c.x, z: c.z });
  }

  private releasePawn(p: Player): void {
    const c = this.pawnOf(p);
    if (c && c.controller === p.id) c.controller = null;
    p.pawn = null;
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
          this.events.push({ type: 'catch', player: p.id, chicken: best.id, victim: best.controller, x: best.x, z: best.z });
        }
      }

      if (CONFIG.stealEnabled && this.mode === 'hvh') {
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
      const cage = this.mode === 'hvc' ? this.cages[0] : this.cages[p.team];
      if (!insideCage(cage, p.x, p.z)) continue;
      const c = this.chickens[p.carrying];
      const slot = cageSlot(cage, this.scores[p.team]);
      const victim = c.controller;
      c.state = 'caged';
      c.carrier = null;
      c.cageTeam = p.team;
      c.x = slot.x;
      c.z = slot.z;
      c.y = 0;
      c.vx = c.vz = c.vy = 0;
      p.carrying = null;
      this.scores[p.team]++;
      this.events.push({ type: 'score', player: p.id, team: p.team, chicken: c.id, victim, x: cage.x, z: cage.z });
      // The chicken player whose chicken was caged takes over another one.
      if (victim !== null) {
        c.controller = null;
        const vp = this.players.get(victim);
        if (vp) {
          vp.pawn = null;
          if (vp.connected) this.assignPawn(vp, true);
        }
      }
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
