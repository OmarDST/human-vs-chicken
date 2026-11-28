import { DataConnection, Peer } from 'peerjs';
import { CONFIG } from '../game/config';
import type { Player } from '../game/player';
import type { World } from '../game/world';
import { HostMsg, iceServers, parseClientMsg } from './protocol';

export type SignalState = 'connecting' | 'ok' | 'lost';

interface ConnState {
  playerId: number | null;
  /** Highest input seq seen on this connection (the channel is unordered). */
  lastSeq: number;
  lastSeen: number;
}

const ROOM_KEY = 'chk-host-room';

function randomRoomId(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return CONFIG.net.roomPrefix + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * Host-side networking. Owns the PeerJS peer (public broker is only used for the
 * WebRTC handshake), maps each data connection to a player, and feeds validated
 * input into the world. Reconnects are matched by the phone's persistent token.
 */
export class HostNet {
  roomId = '';
  signal: SignalState = 'connecting';
  onChange: () => void = () => {};

  private peer: Peer | null = null;
  private readonly conns = new Map<DataConnection, ConnState>();
  private readonly playerConn = new Map<number, DataConnection>();
  private readonly tokenToPlayer = new Map<string, number>();
  private readonly lastSent = new Map<number, string>();
  private stopped = false;

  constructor(
    private readonly world: World,
    private readonly useStun = false,
  ) {}

  /** Resolves with the room id once the broker has accepted us. */
  start(): Promise<string> {
    return new Promise((resolve, reject) => {
      const open = (id: string) => {
        const peer = new Peer(id, { config: { iceServers: iceServers(this.useStun) }, debug: 1 });
        this.peer = peer;
        let opened = false;

        peer.on('open', (openedId) => {
          opened = true;
          this.roomId = openedId;
          localStorage.setItem(ROOM_KEY, openedId);
          this.setSignal('ok');
          resolve(openedId);
        });
        peer.on('connection', (conn) => this.onConnection(conn));
        peer.on('disconnected', () => {
          // Lost the broker. Existing data channels keep working; only new joins are affected.
          if (this.stopped || peer.destroyed) return;
          this.setSignal('lost');
          setTimeout(() => !this.stopped && !peer.destroyed && peer.reconnect(), CONFIG.net.reconnectMs);
        });
        peer.on('error', (err) => {
          const type = (err as { type?: string }).type;
          if (type === 'unavailable-id' && !opened) {
            peer.destroy();
            open(randomRoomId());
          } else if (!opened) {
            reject(err);
          } else {
            console.warn('[host] peer error', type, err);
          }
        });
      };
      // Reuse the previous room id so reloading the host page keeps phones' QR links valid
      // (falls back to a fresh id if the broker still holds the old one).
      open(localStorage.getItem(ROOM_KEY) || randomRoomId());
    });
  }

  stop(): void {
    this.stopped = true;
    this.peer?.destroy();
  }

  /** Number of phones currently talking to us. */
  get connectedCount(): number {
    return this.playerConn.size;
  }

  /** Call once after every world step. */
  afterStep(): void {
    const now = performance.now();
    const w = this.world;

    // Idle timeout: a phone that stopped sending (locked screen, walked away) is frozen.
    for (const [conn, st] of this.conns) {
      if (st.playerId === null || now - st.lastSeen < CONFIG.disconnectTimeoutMs) continue;
      const p = w.players.get(st.playerId);
      if (p?.connected) {
        w.setConnected(p.id, false);
        this.onChange();
      }
      if (!p) conn.close();
    }

    // In the lobby there is no reason to keep ghosts around.
    if (w.phase === 'lobby') {
      for (const p of [...w.players.values()]) {
        if (p.connected || p.local) continue;
        this.forget(p);
      }
    }

    const periodic = w.tick % CONFIG.net.statusEveryTicks === 0;
    for (const [id, conn] of this.playerConn) {
      const p = w.players.get(id);
      if (!p || !conn.open) continue;
      const sig = `${p.team}|${p.carrying !== null}|${w.phase}|${w.scores[0]}|${w.scores[1]}|${w.mode}|${p.pawn}`;
      if (periodic || this.lastSent.get(id) !== sig) {
        this.lastSent.set(id, sig);
        this.sendStatus(p, conn);
      }
    }
  }

  private forget(p: Player): void {
    this.world.removePlayer(p.id);
    this.tokenToPlayer.delete(p.token);
    const conn = this.playerConn.get(p.id);
    this.playerConn.delete(p.id);
    this.lastSent.delete(p.id);
    if (conn) {
      const st = this.conns.get(conn);
      if (st) st.playerId = null;
      conn.close();
    }
    this.onChange();
  }

  private setSignal(s: SignalState): void {
    this.signal = s;
    this.onChange();
  }

  private onConnection(conn: DataConnection): void {
    const st: ConnState = { playerId: null, lastSeq: -1, lastSeen: performance.now() };
    this.conns.set(conn, st);

    conn.on('data', (raw) => {
      st.lastSeen = performance.now();
      this.onData(conn, st, raw);
    });
    const closed = () => {
      this.conns.delete(conn);
      if (st.playerId === null) return;
      const id = st.playerId;
      if (this.playerConn.get(id) === conn) {
        this.playerConn.delete(id);
        const p = this.world.players.get(id);
        if (p) this.world.setConnected(id, false);
        this.onChange();
      }
    };
    conn.on('close', closed);
    conn.on('error', closed);
  }

  private onData(conn: DataConnection, st: ConnState, raw: unknown): void {
    const msg = parseClientMsg(raw);
    if (!msg) return;

    if (msg.t === 'hello') {
      this.onHello(conn, st, msg.token, msg.name);
      return;
    }
    if (st.playerId === null) return;
    const p = this.world.players.get(st.playerId);
    if (!p) {
      conn.close();
      return;
    }
    if (!p.connected) {
      this.world.setConnected(p.id, true);
      this.onChange();
    }

    switch (msg.t) {
      case 'input':
        if (msg.seq <= st.lastSeq) return;
        st.lastSeq = msg.seq;
        this.world.setInput(p.id, msg.x, msg.y, msg.j);
        break;
      case 'setTeam':
        if (this.world.setTeam(p.id, msg.team)) {
          this.sendStatus(p, conn);
          this.onChange();
        }
        break;
      case 'ping':
        this.send(conn, { t: 'pong', ts: msg.ts });
        break;
    }
  }

  private onHello(conn: DataConnection, st: ConnState, token: string, name: string): void {
    const w = this.world;

    // Hello is re-sent until welcomed, so duplicates are expected: stay idempotent.
    if (st.playerId !== null) {
      const cur = w.players.get(st.playerId);
      if (cur && cur.token === token) {
        this.sendWelcome(cur, conn);
        return;
      }
    }

    let p: Player | undefined;
    const knownId = this.tokenToPlayer.get(token);
    if (knownId !== undefined) p = w.players.get(knownId);

    if (p) {
      // Reconnect: take over the avatar from any stale connection.
      const old = this.playerConn.get(p.id);
      if (old && old !== conn) {
        const oldSt = this.conns.get(old);
        if (oldSt) oldSt.playerId = null;
        old.close();
      }
      w.setConnected(p.id, true);
      if (name) p.name = name;
    } else {
      if (w.players.size >= CONFIG.maxPlayers) {
        this.send(conn, { t: 'rejected', reason: 'full' });
        return;
      }
      p = w.addPlayer({ name, token });
      this.tokenToPlayer.set(token, p.id);
    }

    st.playerId = p.id;
    st.lastSeq = -1;
    // A (re)joining phone restarts its jump counter; resync on its next input.
    p.jumpSeen = null;
    this.playerConn.set(p.id, conn);
    this.lastSent.delete(p.id);
    this.sendWelcome(p, conn);
    this.sendStatus(p, conn);
    this.onChange();
  }

  private sendWelcome(p: Player, conn: DataConnection): void {
    this.send(conn, { t: 'welcome', id: p.id, team: p.team, color: p.color, name: p.name });
  }

  private sendStatus(p: Player, conn: DataConnection): void {
    const w = this.world;
    const pawn = w.pawnOf(p);
    this.send(conn, {
      t: 'status',
      team: p.team,
      color: p.color,
      carrying: p.carrying !== null,
      mode: w.mode,
      role: w.isChickenRole(p) ? 'chicken' : 'human',
      held: pawn?.state === 'carried',
      spectating: w.phase === 'playing' && w.isChickenRole(p) && pawn === null,
      score: [w.scores[0], w.scores[1]],
      phase: w.phase,
      timeLeft: Math.ceil(w.timeLeft),
      chickensLeft: w.chickensLeft(),
      chickensTotal: w.chickens.length,
      state: p.state,
    });
  }

  private send(conn: DataConnection, msg: HostMsg): void {
    if (conn.open) conn.send(msg);
  }
}
