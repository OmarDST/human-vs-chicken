import { DataConnection, Peer } from 'peerjs';
import { CONFIG } from '../game/config';
import { ClientMsg, HostMsg, iceServers, parseHostMsg, TeamId } from './protocol';

export type LinkState = 'connecting' | 'joining' | 'connected' | 'lost' | 'full';

export interface ClientHandlers {
  onState: (state: LinkState, detail?: string) => void;
  onMessage: (msg: HostMsg) => void;
  onRtt: (ms: number) => void;
}

const TOKEN_KEY = 'chk-token';

/** A stable per-device identity so a phone can reclaim its avatar after a reconnect. */
export function getToken(): string {
  let t = localStorage.getItem(TOKEN_KEY);
  if (!t || t.length < 8) {
    t = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

/**
 * Phone-side networking: joins the host's room over PeerJS (broker = handshake only),
 * then streams input directly over the WebRTC data channel. Reconnects automatically.
 */
export class ControllerClient {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private generation = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private intervals: ReturnType<typeof setInterval>[] = [];
  private welcomed = false;
  private closed = false;

  private stickX = 0;
  private stickY = 0;
  private jumpCounter = 0;
  private seq = 0;
  /** Last stick we put on the wire (so we only send real changes). */
  private stickOut = { x: 0, y: 0 };
  private stickSendAt = 0;

  constructor(
    private readonly room: string,
    private readonly name: string,
    private readonly handlers: ClientHandlers,
    private readonly useStun = false,
  ) {
    document.addEventListener('visibilitychange', () => {
      // Phones throttle/suspend sockets when the screen is off; recover as soon as we are back.
      if (document.visibilityState === 'visible' && !this.closed && !this.isOpen()) this.connect();
    });
  }

  connect(): void {
    this.teardown();
    if (this.closed) return;
    const gen = ++this.generation;
    this.welcomed = false;
    this.handlers.onState('connecting');

    const peer = new Peer({ config: { iceServers: iceServers(this.useStun) }, debug: 1 });
    this.peer = peer;
    const fail = (detail: string) => {
      if (gen === this.generation) this.scheduleReconnect(detail);
    };

    peer.on('open', () => {
      if (gen !== this.generation) return;
      // Ordered delivery on LAN; dropped stick packets were read as “laggy” movement.
      const conn = peer.connect(this.room, { reliable: true, serialization: 'json' });
      this.conn = conn;
      conn.on('open', () => {
        if (gen !== this.generation) return;
        this.handlers.onState('joining');
        this.startHello(gen);
      });
      conn.on('data', (raw) => this.onData(gen, raw));
      conn.on('close', () => fail('Connection closed'));
      conn.on('error', () => fail('Connection error'));
    });
    peer.on('error', (err) => {
      const type = (err as { type?: string }).type;
      fail(type === 'peer-unavailable' ? 'Game not found. Is the host screen open?' : `Network error (${type})`);
    });
    peer.on('disconnected', () => {
      // The broker is only needed for the handshake; once the data channel is open we do not care.
      if (gen === this.generation && !this.isOpen()) fail('Lost the signalling server');
    });

    // Handshake watchdog.
    this.after(10000, () => {
      if (gen === this.generation && !this.welcomed) fail('Timed out connecting');
    });
  }

  close(): void {
    this.closed = true;
    this.teardown();
  }

  setStick(x: number, y: number): void {
    this.stickX = x;
    this.stickY = y;
    this.maybeSendStick();
  }

  /** Jump sends right away; the stick used to wait for the 30 Hz poll and felt sluggish. */
  private maybeSendStick(): void {
    if (!this.welcomed || !this.conn?.open) return;
    const dx = this.stickX - this.stickOut.x;
    const dy = this.stickY - this.stickOut.y;
    const released = this.stickX === 0 && this.stickY === 0 && (this.stickOut.x !== 0 || this.stickOut.y !== 0);
    if (!(released || Math.hypot(dx, dy) > 0.02)) return;
    const now = performance.now();
    const minGap = 1000 / CONFIG.inputHz;
    if (!released && now - this.stickSendAt < minGap) return;
    this.stickOut.x = this.stickX;
    this.stickOut.y = this.stickY;
    this.stickSendAt = now;
    this.sendInput();
  }

  /** Register a jump press; sent immediately so the dive starts without waiting for the next tick. */
  jump(): void {
    this.jumpCounter = (this.jumpCounter + 1) & 0xffff;
    this.sendInput();
  }

  setTeam(team: TeamId): void {
    this.send({ t: 'setTeam', team });
  }

  private isOpen(): boolean {
    return !!this.conn?.open;
  }

  private onData(gen: number, raw: unknown): void {
    if (gen !== this.generation) return;
    const msg = parseHostMsg(raw);
    if (!msg) return;
    switch (msg.t) {
      case 'welcome':
        if (!this.welcomed) {
          this.welcomed = true;
          this.stickOut.x = this.stickOut.y = 0;
          this.handlers.onState('connected');
          this.startLoops(gen);
        }
        break;
      case 'rejected':
        this.closed = true;
        this.teardown();
        this.handlers.onState('full', msg.reason === 'full' ? 'The game is full' : 'Rejected by host');
        return;
      case 'pong':
        this.handlers.onRtt(Math.round(performance.now() - msg.ts));
        return;
    }
    this.handlers.onMessage(msg);
  }

  /** The host may miss the first hello, so keep sending until it answers with welcome. */
  private startHello(gen: number): void {
    const send = () => {
      if (gen !== this.generation || this.welcomed) return;
      this.send({ t: 'hello', token: getToken(), name: this.name });
    };
    send();
    this.intervals.push(setInterval(send, CONFIG.net.helloRetryMs));
  }

  private startLoops(gen: number): void {
    this.intervals.push(
      setInterval(() => gen === this.generation && this.sendInput(), 1000 / CONFIG.inputHz),
      setInterval(() => gen === this.generation && this.send({ t: 'ping', ts: performance.now() }), CONFIG.net.pingMs),
    );
  }

  private sendInput(): void {
    if (!this.welcomed) return;
    this.send({ t: 'input', seq: ++this.seq, x: this.stickX, y: this.stickY, j: this.jumpCounter });
  }

  private send(msg: ClientMsg): void {
    if (this.conn?.open) this.conn.send(msg);
  }

  private scheduleReconnect(detail: string): void {
    if (this.closed) return;
    this.teardown();
    this.handlers.onState('lost', detail);
    this.after(CONFIG.net.reconnectMs, () => this.connect());
  }

  private after(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }

  private teardown(): void {
    this.generation++;
    this.timers.forEach(clearTimeout);
    this.intervals.forEach(clearInterval);
    this.timers = [];
    this.intervals = [];
    const { conn, peer } = this;
    this.conn = null;
    this.peer = null;
    try {
      conn?.close();
      peer?.destroy();
    } catch {
      /* already closed */
    }
  }
}
