import { CONFIG } from '../game/config';
import type { GameEvent, World } from '../game/world';

export interface HudHandlers {
  onPlayAgain: () => void;
  onBackToLobby: () => void;
}

const fmt = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** In-game host UI: scoreboard (lives in the footer), event toasts, results overlay. */
export class Hud {
  private readonly el: HTMLElement;
  private readonly board: HTMLElement;
  private readonly s0: HTMLElement;
  private readonly s1: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly left: HTMLElement;
  private readonly toasts: HTMLElement;
  private readonly end: HTMLElement;
  private readonly endTitle: HTMLElement;
  private readonly endScore: HTMLElement;
  private readonly again: HTMLButtonElement;

  constructor(
    root: HTMLElement,
    private readonly world: World,
    handlers: HudHandlers,
    scoreHost: HTMLElement,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.hidden = true;
    this.board = document.createElement('div');
    this.board.className = 'scoreboard';
    this.board.hidden = true;
    this.board.innerHTML = `
      <div class="score s0"></div>
      <div class="center"><div class="timer"></div><div class="left"></div></div>
      <div class="score s1"></div>`;
    scoreHost.appendChild(this.board);
    this.el.innerHTML = `
      <div class="toasts"></div>
      <div class="overlay end" hidden>
        <div class="panel">
          <h1 class="end-title"></h1>
          <div class="end-score"></div>
          <div class="actions">
            <button class="btn secondary lobby-btn">Back to lobby</button>
            <button class="btn again">Play again</button>
          </div>
        </div>
      </div>`;
    root.appendChild(this.el);

    this.s0 = this.board.querySelector('.s0')!;
    this.s1 = this.board.querySelector('.s1')!;
    this.timer = this.board.querySelector('.timer')!;
    this.left = this.board.querySelector('.left')!;
    this.toasts = this.el.querySelector('.toasts')!;
    this.end = this.el.querySelector('.end')!;
    this.endTitle = this.el.querySelector('.end-title')!;
    this.endScore = this.el.querySelector('.end-score')!;
    this.again = this.el.querySelector('.again')!;
    this.s0.style.setProperty('--team', CONFIG.colors.team[0]);
    this.s1.style.setProperty('--team', CONFIG.colors.team[1]);
    this.again.onclick = handlers.onPlayAgain;
    this.el.querySelector<HTMLButtonElement>('.lobby-btn')!.onclick = handlers.onBackToLobby;
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
    this.board.hidden = !visible;
  }

  update(): void {
    const w = this.world;
    if (w.mode === 'hvc') {
      this.s0.textContent = `Humans  ${w.scores[0]}`;
      this.s1.textContent = `${w.chickensLeft()}  Chickens`;
      this.left.textContent = `${w.scores[0]} / ${w.chickens.length} caged`;
    } else {
      this.s0.textContent = `${CONFIG.modes.hvh.teamNames[0]}  ${w.scores[0]}`;
      this.s1.textContent = `${w.scores[1]}  ${CONFIG.modes.hvh.teamNames[1]}`;
      this.left.textContent = `${w.chickensLeft()} chickens loose`;
    }
    this.timer.textContent = fmt(w.timeLeft);
    this.timer.classList.toggle('urgent', w.phase === 'playing' && w.timeLeft <= 10);

    const ended = w.phase === 'ended';
    this.end.hidden = !ended;
    if (ended) {
      const win = w.winner();
      if (w.mode === 'hvc') {
        this.endTitle.textContent = win === 0 ? 'Humans win!' : 'Chickens win!';
        this.endScore.textContent =
          win === 0 ? 'Every chicken is in the coop' : `${w.chickensLeft()} of ${w.chickens.length} chickens got away`;
      } else {
        this.endTitle.textContent = win === null ? 'Draw!' : `${CONFIG.modes.hvh.teamNames[win]} team wins!`;
        this.endScore.textContent = `${w.scores[0]} - ${w.scores[1]}`;
      }
      this.endTitle.style.color = win === null ? '' : CONFIG.colors.team[win];
      this.again.disabled = w.endedTime < CONFIG.round.endedSeconds;
    }
  }

  handleEvent(e: GameEvent): void {
    const name = (id: number) => this.world.players.get(id)?.name ?? 'Someone';
    switch (e.type) {
      case 'score':
        if (this.world.mode === 'hvc') {
          const who = e.victim === null ? 'a chicken' : name(e.victim);
          this.toast(`${name(e.player)} caged ${who}!`, CONFIG.colors.team[e.team]);
        } else {
          this.toast(`${name(e.player)} caged a chicken for ${CONFIG.modes.hvh.teamNames[e.team]}!`, CONFIG.colors.team[e.team]);
        }
        break;
      case 'swap':
        this.toast(`${name(e.player)} is now a different chicken`, CONFIG.colors.team[1]);
        break;
      case 'steal':
        this.toast(`${name(e.thief)} knocked a chicken out of ${name(e.victim)}'s hands!`);
        break;
      case 'drop':
        if (e.reason === 'dive') this.toast(`${name(e.player)} dropped their chicken`);
        break;
    }
  }

  private toast(text: string, color?: string): void {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    if (color) t.style.borderColor = color;
    this.toasts.appendChild(t);
    setTimeout(() => t.remove(), 3500);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild?.remove();
  }
}
