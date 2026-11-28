/** Every gameplay and networking tunable lives here. Units: metres, seconds. */
export const CONFIG = {
  /** Fixed simulation rate (host is authoritative). Higher = smoother motion on screen. */
  tickHz: 60,
  /** Phone controller also polls input at this rate; stick moves can be sent sooner (see client.ts). */
  inputHz: 60,
  disconnectTimeoutMs: 3000,
  maxPlayers: 8,
  nameMax: 12,

  round: {
    seconds: 150,
    chickens: 16,
    /** Human vs Chicken always has this many chickens (some player-controlled, the rest wandering). */
    chickensHvc: 20,
    /** Seconds the results screen shows before the host may start again. */
    endedSeconds: 3,
  },

  /**
   * Playfield: x within +-halfW, z from zMin (the river boardwalk) to zMax. About 34 x 21 m, which the tilted
   * camera shows at roughly the shape of a widescreen, so the field fills the screen.
   */
  arena: { halfW: 17, zMin: -10.5, zMax: 14 },

  cage: {
    /**
     * Cages sit in diagonally opposite corners: team 0 top-left (just below the boardwalk), team 1
     * bottom-right. `edge` is the gap to the left/right/bottom arena edge, `topInset` the gap below zMin.
     */
    edge: 0.4,
    topInset: 2.0,
    halfW: 1.7,
    halfD: 2.1,
    /** Human vs Chicken: the single coop in the middle of the kampong, open towards the viewer. */
    center: { x: 3.2, z: 1.4, halfW: 2.4, halfD: 1.9, cols: 5, rows: 4 },
  },

  modes: {
    hvh: { name: 'Human vs Human', teamNames: ['Red', 'Blue'] },
    hvc: { name: 'Human vs Chicken', teamNames: ['Humans', 'Chickens'] },
  } as { hvh: { name: string; teamNames: [string, string] }; hvc: { name: string; teamNames: [string, string] } },

  /** A chicken steered by a player: runs on the stick, JUMP is a flap-dash with a hop. */
  pawn: {
    speed: 6.0,
    accel: 40,
    dashSpeed: 11,
    dashTime: 0.32,
    hopVelocity: 5.2,
    /** Seconds before the next flap-dash. */
    cooldown: 1.5,
  },

  /** Interactive scenery: trees and washing lines shake when hit, small things get knocked about. */
  props: {
    /** A player must be moving at least this fast (m/s) for a bump to count as a hit. */
    hitSpeed: 2,
    /** Seconds before the same prop can register another hit. */
    hitCooldown: 0.35,
    /** Coconuts hanging in each palm, and the most coconuts lying around at once. */
    nutsPerPalm: 3,
    maxCoconuts: 10,
    /** Chance a running hit shakes a coconut loose (a dive always has the better odds). */
    nutChance: 0.5,
    nutChanceDive: 0.85,
    /** Velocity decay per second by ground (rolling coconuts use about half). */
    drag: { grass: 2.6, path: 2.2, mud: 6, water: 7, boardwalk: 2 },
    gravity: 20,
  },

  /**
   * How each ground type changes movement. `speed` scales run speed; `slide` scales the
   * belly-slide friction after a dive (below 1 is slippery, above 1 grips). Chickens use `speed` too.
   */
  terrain: {
    grass: { speed: 1, slide: 1 },
    path: { speed: 1.1, slide: 1 },
    mud: { speed: 0.6, slide: 0.5 },
    water: { speed: 0.45, slide: 2.5 },
    boardwalk: { speed: 1, slide: 1 },
  },
  /** How much chickens dislike stepping on each ground type when steering (higher = avoid harder). */
  chickenTerrainPenalty: { grass: 0, path: 0, mud: 0.9, water: 1.7, boardwalk: 0.1 },

  /** Footer ad slot on the host screen. Set `image` (and `link`) to show a real banner. */
  ads: {
    enabled: true,
    height: 60,
    image: '',
    link: '',
    label: 'Iklan / Your ad here',
  } as { enabled: boolean; height: number; image: string; link: string; label: string },

  player: {
    radius: 0.5,
    bodyHeight: 1.8,
    runSpeed: 6.5,
    carrySpeedMul: 0.75,
    accel: 45,
    turnRate: 14,
    stickDeadzone: 0.15,

    // Dive ("jump forward towards the ground")
    diveSpeed: 10,
    diveUp: 5,
    gravity: 20,
    /** Seconds of lying on the ground after a dive with no control. */
    recoverTime: 0.6,
    /** Extra pause after recovery before another dive can start (stops held JUMP from chaining). */
    diveCooldown: 0.38,
    /** Horizontal slide friction while recovering. */
    slideFriction: 30,
    /** Jump presses are remembered this long, so a press just before recovery ends still counts. */
    jumpBuffer: 0.12,

    // Hands: two spheres in front of the body.
    handRadius: 0.38,
    handSpread: 0.38,
    /** While running the hands are high (chest level) and cannot reach ground chickens. */
    runHandReach: 0.6,
    runHandHeight: 1.6,
    /** While diving the hands stretch forward, near the ground. */
    diveHandReach: 1.45,
    diveHandHeight: 0.35,
    /** After landing, hands still catch for this long (belly-slide). */
    landCatchGrace: 0.2,
  },

  chicken: {
    radius: 0.4,
    wanderSpeed: 1.6,
    fleeSpeed: 4.8,
    panicSpeed: 7.2,
    /** Start fleeing when a player is closer than this. */
    fleeRadius: 5.5,
    /** Panic (faster + hopping) when closer than this. */
    panicRadius: 3,
    hopVelocity: 4.2,
    hopCooldown: [0.35, 0.8] as [number, number],
    gravity: 20,
    accel: 30,
    /** Cannot be grabbed for this long after being dropped or knocked loose. */
    dropImmunity: 0.9,
  },

  carry: {
    /** Height of a carried chicken above the carrier's feet. */
    height: 2.05,
    /** Dropping the chicken kicks it away with this speed. */
    dropKick: 5,
  },

  /** A diving hand that hits an opponent carrying a chicken knocks it loose. */
  stealEnabled: true,
  stealBodyRadius: 0.6,
  stealBodyHeight: 0.9,

  colors: {
    teamNames: ['Red', 'Blue'] as [string, string],
    team: ['#e5484d', '#3e8ef7'] as [string, string],
    /** Per-player shade variations within a team. */
    shades: [
      ['#e5484d', '#ff7a59', '#b3262b', '#ff9aa2', '#8f1d4f', '#ffb347', '#d6336c', '#a61e1e'],
      ['#3e8ef7', '#2bc4c4', '#1c5fc2', '#7fb5ff', '#5b4bd1', '#6fd6a0', '#2f6fa8', '#95a5ff'],
    ] as [string[], string[]],
  },

  net: {
    /** PeerJS room ids look like chk-xxxxxx. */
    roomPrefix: 'chk-',
    statusEveryTicks: 6,
    pingMs: 2000,
    reconnectMs: 1500,
    helloRetryMs: 500,
    /** Google STUN, only used when the page is opened with ?stun=1. */
    stunServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  },
} as const;

export type Config = typeof CONFIG;
