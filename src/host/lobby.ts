import QRCode from 'qrcode';
import { CONFIG } from '../game/config';
import type { World } from '../game/world';
import type { HostNet } from '../net/host';
import { buildJoinUrl, GameMode, TeamId } from '../net/protocol';

export interface LobbyHandlers {
  onStart: () => void;
  onAddKeyboard: () => void;
  hasKeyboardPlayer: () => boolean;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * URL that phones should open. `?lan=192.168.1.20:5173` overrides the origin, which is
 * handy in dev when the host page itself was opened via localhost.
 */
export function controllerBaseUrl(): { url: string; isLocalhost: boolean } {
  const lan = new URLSearchParams(location.search).get('lan');
  if (lan) return { url: `${location.protocol}//${lan}${location.pathname}`, isLocalhost: false };
  return { url: location.origin + location.pathname, isLocalhost: LOCAL_HOSTS.has(location.hostname) };
}

/** Lobby overlay: QR code, team rosters, start button. */
export class Lobby {
  private readonly el: HTMLElement;
  private readonly qr: HTMLCanvasElement;
  private readonly urlText: HTMLInputElement;
  private readonly warn: HTMLElement;
  private readonly signal: HTMLElement;
  private readonly teams: [HTMLElement, HTMLElement];
  private readonly startBtn: HTMLButtonElement;
  private readonly kbBtn: HTMLButtonElement;
  private readonly hint: HTMLElement;
  private readonly modeBtns: HTMLButtonElement[];

  constructor(
    root: HTMLElement,
    private readonly world: World,
    private readonly net: HostNet,
    private readonly handlers: LobbyHandlers,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'overlay lobby';
    this.el.innerHTML = `
      <div class="panel">
        <h1>Human vs Chicken</h1>
        <p class="sub">Tangkap Ayam! Scan with your phone to join. Same Wi-Fi as this screen.</p>
        <div class="modes">
          <button class="mode-btn" data-mode="hvh">${CONFIG.modes.hvh.name}</button>
          <button class="mode-btn" data-mode="hvc">${CONFIG.modes.hvc.name}</button>
        </div>
        <div class="lobby-body">
          <div class="qr-col">
            <canvas class="qr" width="280" height="280"></canvas>
            <div class="url-row">
              <input class="join-url" readonly aria-label="Join link" />
              <button class="btn secondary copy">Copy</button>
            </div>
            <div class="warn" hidden></div>
            <div class="signal"></div>
          </div>
          <div class="teams">
            <div class="team team0"></div>
            <div class="team team1"></div>
          </div>
        </div>
        <p class="hint"></p>
        <div class="actions">
          <button class="btn secondary kb">Join as test-player (WASD/arrows + Space)</button>
          <button class="btn start">Start game</button>
        </div>
      </div>`;
    root.appendChild(this.el);

    this.qr = this.el.querySelector('.qr')!;
    this.urlText = this.el.querySelector('.join-url')!;
    this.warn = this.el.querySelector('.warn')!;
    this.signal = this.el.querySelector('.signal')!;
    this.teams = [this.el.querySelector('.team0')!, this.el.querySelector('.team1')!];
    this.startBtn = this.el.querySelector('.start')!;
    this.kbBtn = this.el.querySelector('.kb')!;
    this.hint = this.el.querySelector('.hint')!;
    this.modeBtns = [...this.el.querySelectorAll<HTMLButtonElement>('.mode-btn')];
    for (const b of this.modeBtns) {
      b.onclick = () => {
        this.world.setMode(b.dataset.mode as GameMode);
        this.refresh();
      };
    }

    this.urlText.onfocus = () => this.urlText.select();
    const copyBtn = this.el.querySelector<HTMLButtonElement>('.copy')!;
    copyBtn.onclick = async () => {
      this.urlText.select();
      try {
        // navigator.clipboard needs https; the LAN dev server is plain http, so fall back.
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(this.urlText.value);
        else document.execCommand('copy');
        copyBtn.textContent = 'Copied!';
      } catch {
        copyBtn.textContent = 'Press Ctrl/Cmd+C';
      }
      setTimeout(() => (copyBtn.textContent = 'Copy'), 1500);
    };
    this.startBtn.onclick = () => handlers.onStart();
    this.kbBtn.onclick = () => {
      handlers.onAddKeyboard();
      this.refresh();
    };
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
    if (visible) this.refresh();
  }

  /** Draws the QR code once the room id is known. */
  async showJoinUrl(roomId: string, useStun: boolean): Promise<void> {
    const { url: base, isLocalhost } = controllerBaseUrl();
    const url = buildJoinUrl(base, roomId, { stun: useStun });
    this.urlText.value = url;
    this.warn.hidden = !isLocalhost;
    this.warn.textContent =
      'This page was opened via localhost, so phones cannot reach it. Open it using this computer\'s LAN address (or add ?lan=<ip>:<port> to the URL).';
    await QRCode.toCanvas(this.qr, url, { width: 280, margin: 1 });
  }

  showError(message: string): void {
    this.warn.hidden = false;
    this.warn.textContent = message;
  }

  refresh(): void {
    const s = this.net.signal;
    this.signal.textContent =
      s === 'ok' ? 'Ready: waiting for players' : s === 'connecting' ? 'Connecting to handshake server...' : 'Handshake server lost, retrying (joined players are unaffected)';
    this.signal.className = `signal ${s}`;

    const mode = this.world.mode;
    for (const b of this.modeBtns) b.classList.toggle('active', b.dataset.mode === mode);
    this.hint.textContent =
      mode === 'hvc'
        ? 'Humans: dive into chickens and carry them to the coop in the middle. Chickens: run from the humans, JUMP to flap-dash. Get caged and you become another chicken. Tap a player to switch side.'
        : 'Tap a player to move them to the other team. Dive (jump) into chickens, carry them to your cage.';

    for (const team of [0, 1] as TeamId[]) {
      const col = this.teams[team];
      col.style.setProperty('--team', CONFIG.colors.team[team]);
      col.replaceChildren();
      const h = document.createElement('h2');
      h.textContent = mode === 'hvc' ? CONFIG.modes.hvc.teamNames[team] : `${CONFIG.modes.hvh.teamNames[team]} team`;
      col.appendChild(h);
      for (const p of this.world.players.values()) {
        if (p.team !== team) continue;
        const chip = document.createElement('button');
        chip.className = 'chip';
        chip.style.setProperty('--c', p.color);
        chip.textContent = p.local ? `${p.name} (keyboard)` : p.name;
        chip.classList.toggle('offline', !p.connected);
        chip.onclick = () => {
          this.world.setTeam(p.id, team === 0 ? 1 : 0);
          this.refresh();
        };
        col.appendChild(chip);
      }
    }

    // Human vs Chicken needs at least one human to do the catching.
    const humans = [...this.world.players.values()].filter((p) => p.team === 0).length;
    this.startBtn.disabled = this.world.players.size === 0 || (mode === 'hvc' && humans === 0);
    this.kbBtn.hidden = this.handlers.hasKeyboardPlayer();
  }
}
