import { CONFIG } from '../game/config';

export type TeamId = 0 | 1;
export type Phase = 'lobby' | 'playing' | 'ended';
/** 'hvh' = Human vs Human (two teams catch chickens); 'hvc' = Human vs Chicken (humans catch player-controlled chickens). */
export type GameMode = 'hvh' | 'hvc';
export type Role = 'human' | 'chicken';
export type PlayerState = 'idle' | 'run' | 'dive' | 'recover';

/** Phone -> host. */
export type ClientMsg =
  | { t: 'hello'; token: string; name: string }
  /**
   * Stick in [-1,1] (y is up-positive on the phone screen). `j` is a jump press
   * counter: a counter (not a boolean) survives lost/reordered packets.
   */
  | { t: 'input'; seq: number; x: number; y: number; j: number }
  | { t: 'setTeam'; team: TeamId }
  | { t: 'ping'; ts: number };

/** Host -> phone. */
export type HostMsg =
  | { t: 'welcome'; id: number; team: TeamId; color: string; name: string }
  | { t: 'rejected'; reason: 'full' | 'bad-hello' }
  | {
      t: 'status';
      team: TeamId;
      color: string;
      carrying: boolean;
      mode: GameMode;
      /** In Human vs Chicken, which side this phone plays. */
      role: Role;
      /** Chicken role: your chicken is being carried to the coop. */
      held: boolean;
      /** Chicken role: no free chicken left to control. */
      spectating: boolean;
      score: [number, number];
      phase: Phase;
      timeLeft: number;
      chickensLeft: number;
      chickensTotal: number;
      state: PlayerState;
    }
  | { t: 'pong'; ts: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

export function sanitizeName(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f<>]/g, '').trim() : '';
  return (s || fallback).slice(0, CONFIG.nameMax);
}

/** Validates untrusted data from a phone. Returns null for anything malformed. */
export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (!isObj(raw)) return null;
  switch (raw.t) {
    case 'hello':
      if (typeof raw.token !== 'string' || raw.token.length < 8 || raw.token.length > 64) return null;
      return { t: 'hello', token: raw.token, name: sanitizeName(raw.name, '') };
    case 'input':
      return {
        t: 'input',
        seq: num(raw.seq),
        x: clamp1(num(raw.x)),
        y: clamp1(num(raw.y)),
        j: Math.trunc(num(raw.j)),
      };
    case 'setTeam':
      return raw.team === 0 || raw.team === 1 ? { t: 'setTeam', team: raw.team } : null;
    case 'ping':
      return { t: 'ping', ts: num(raw.ts) };
    default:
      return null;
  }
}

export function parseHostMsg(raw: unknown): HostMsg | null {
  if (!isObj(raw)) return null;
  switch (raw.t) {
    case 'welcome':
      if (typeof raw.id !== 'number' || (raw.team !== 0 && raw.team !== 1)) return null;
      return {
        t: 'welcome',
        id: raw.id,
        team: raw.team,
        color: typeof raw.color === 'string' ? raw.color : '#888888',
        name: typeof raw.name === 'string' ? raw.name : '',
      };
    case 'rejected':
      return { t: 'rejected', reason: raw.reason === 'full' ? 'full' : 'bad-hello' };
    case 'status': {
      if (raw.team !== 0 && raw.team !== 1) return null;
      const score = Array.isArray(raw.score) ? raw.score : [0, 0];
      return {
        t: 'status',
        team: raw.team,
        color: typeof raw.color === 'string' ? raw.color : '#888888',
        carrying: raw.carrying === true,
        mode: raw.mode === 'hvc' ? 'hvc' : 'hvh',
        role: raw.role === 'chicken' ? 'chicken' : 'human',
        held: raw.held === true,
        spectating: raw.spectating === true,
        score: [num(score[0]), num(score[1])],
        phase: raw.phase === 'playing' || raw.phase === 'ended' ? raw.phase : 'lobby',
        timeLeft: num(raw.timeLeft),
        chickensLeft: num(raw.chickensLeft),
        chickensTotal: num(raw.chickensTotal),
        state:
          raw.state === 'run' || raw.state === 'dive' || raw.state === 'recover' ? raw.state : 'idle',
      };
    }
    case 'pong':
      return { t: 'pong', ts: num(raw.ts) };
    default:
      return null;
  }
}

/** True if `j` is a newer jump-counter value than `last` (16-bit wraparound safe). */
export function jumpIsNewer(j: number, last: number): boolean {
  const d = (j - last) & 0xffff;
  return d > 0 && d < 0x8000;
}

/** Room id -> controller URL (encoded in the QR code). */
export function buildJoinUrl(base: string, room: string, opts: { stun?: boolean } = {}): string {
  const params = new URLSearchParams({ room });
  if (opts.stun) params.set('stun', '1');
  return `${base}#/join?${params.toString()}`;
}

export function parseRoute(hash: string): { mode: 'host' } | { mode: 'join'; room: string | null } {
  const m = /^#\/join(?:\?(.*))?$/.exec(hash);
  if (!m) return { mode: 'host' };
  return { mode: 'join', room: new URLSearchParams(m[1] ?? '').get('room') };
}

/** ICE servers: empty by default, so connections use LAN host candidates only. */
export function iceServers(useStun: boolean): RTCIceServer[] {
  return useStun ? [...CONFIG.net.stunServers] : [];
}
