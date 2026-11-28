import { CONFIG } from '../game/config';
import { ControllerClient, LinkState } from '../net/client';
import { HostMsg, TeamId } from '../net/protocol';
import { MOVE_KEYS, stickFromKeys } from '../keys';

const NAME_KEY = 'chk-name';
const JOINED_KEY = 'chk-joined-room';
const STICK_RADIUS = 64;

const vibrate = (pattern: number | number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
};

/** Phone controller: floating joystick on the left, JUMP on the right. */
export function mountController(root: HTMLElement, room: string | null, useStun: boolean): void {
  root.innerHTML = '';
  if (!room) {
    root.innerHTML = `<div class="join-screen"><h1>Human vs Chicken</h1>
      <p>No game found in this link. Scan the QR code shown on the main screen.</p></div>`;
    return;
  }
  // A page reload during a game rejoins straight away (the token restores the avatar).
  if (sessionStorage.getItem(JOINED_KEY) === room) {
    startPlaying(root, room, localStorage.getItem(NAME_KEY) ?? '', useStun);
    return;
  }
  showJoinScreen(root, room, useStun);
}

function showJoinScreen(root: HTMLElement, room: string, useStun: boolean): void {
  const saved = localStorage.getItem(NAME_KEY) ?? '';
  root.innerHTML = `
    <div class="join-screen">
      <h1>Human vs Chicken</h1>
      <p>Enter a name and join the game.</p>
      <input class="name" maxlength="${CONFIG.nameMax}" placeholder="Your name" autocomplete="off" autocapitalize="words" enterkeyhint="go" />
      <button class="btn join">Join</button>
    </div>`;
  const input = root.querySelector<HTMLInputElement>('.name')!;
  input.value = saved;
  const join = () => {
    const name = input.value.trim();
    localStorage.setItem(NAME_KEY, name);
    sessionStorage.setItem(JOINED_KEY, room);
    startPlaying(root, room, name, useStun);
  };
  root.querySelector<HTMLButtonElement>('.join')!.onclick = join;
  // Statement body on purpose: an on* property handler that returns false cancels the key press.
  input.onkeydown = (e) => {
    if (e.key === 'Enter') join();
  };
}

function startPlaying(root: HTMLElement, room: string, name: string, useStun: boolean): void {
  // Pad-only page behaviour (no selection, no touch gestures). Applied after the join
  // screen so the name field behaves like a normal input on iOS/Android.
  document.body.classList.add('controller');
  root.innerHTML = `
    <div class="pad">
      <div class="topbar">
        <div class="who"></div>
        <div class="scorebar"></div>
        <div class="link"></div>
      </div>
      <div class="banner" hidden></div>
      <div class="lobbyctl" hidden>
        <button class="btn secondary switch">Switch team</button>
      </div>
      <div class="stick-zone"><div class="stick-base" hidden><div class="stick-knob"></div></div></div>
      <button class="jump-btn">JUMP</button>
      <div class="rotate-hint">Rotate your phone to landscape</div>
    </div>`;
  const pad = root.querySelector<HTMLElement>('.pad')!;
  const who = root.querySelector<HTMLElement>('.who')!;
  const scorebar = root.querySelector<HTMLElement>('.scorebar')!;
  const link = root.querySelector<HTMLElement>('.link')!;
  const banner = root.querySelector<HTMLElement>('.banner')!;
  const lobbyCtl = root.querySelector<HTMLElement>('.lobbyctl')!;
  const switchBtn = root.querySelector<HTMLButtonElement>('.switch')!;
  const zone = root.querySelector<HTMLElement>('.stick-zone')!;
  const base = root.querySelector<HTMLElement>('.stick-base')!;
  const knob = root.querySelector<HTMLElement>('.stick-knob')!;
  const jumpBtn = root.querySelector<HTMLButtonElement>('.jump-btn')!;

  let team: TeamId | null = null;
  let rtt: number | null = null;
  let linkState: LinkState = 'connecting';
  let linkDetail = '';
  let prevCarrying = false;
  let prevScoreForTeam = 0;
  let prevHeld = false;

  const renderLink = () => {
    const text =
      linkState === 'connected'
        ? rtt === null ? 'Connected' : `${rtt} ms`
        : linkState === 'full'
          ? linkDetail
          : linkState === 'lost'
            ? `Reconnecting... ${linkDetail}`
            : 'Connecting...';
    link.textContent = text;
    link.dataset.state = linkState;
    pad.classList.toggle('offline', linkState !== 'connected');
  };

  const setTeamColor = (color: string, t: TeamId) => {
    pad.style.setProperty('--team', CONFIG.colors.team[t]);
    pad.style.setProperty('--me', color);
  };

  const onMessage = (msg: HostMsg) => {
    if (msg.t === 'welcome') {
      team = msg.team;
      who.textContent = msg.name;
      setTeamColor(msg.color, msg.team);
      return;
    }
    if (msg.t !== 'status') return;

    team = msg.team;
    setTeamColor(msg.color, msg.team);
    const [s0, s1] = msg.score;
    const hvc = msg.mode === 'hvc';
    const names = CONFIG.modes[msg.mode].teamNames;
    const chicken = hvc && msg.role === 'chicken';
    scorebar.innerHTML =
      msg.phase === 'lobby'
        ? ''
        : hvc
          ? `<span class="s0">${s0} caged</span><span class="timer">${formatTime(msg.timeLeft)}</span><span class="s1">${msg.chickensLeft} left</span>`
          : `<span class="s0">${s0}</span><span class="timer">${formatTime(msg.timeLeft)}</span><span class="s1">${s1}</span>`;
    lobbyCtl.hidden = msg.phase === 'playing';
    switchBtn.textContent = `${hvc ? 'Side' : 'Team'}: ${names[msg.team]} (tap to switch)`;
    jumpBtn.textContent = chicken ? 'FLAP' : 'JUMP';

    if (msg.phase === 'lobby') {
      showBanner(
        banner,
        hvc
          ? chicken
            ? 'You are a chicken! Run from the humans, FLAP to dash. Waiting for the host to start...'
            : 'You are a human! Catch the chickens. Waiting for the host to start...'
          : `You are on the ${names[msg.team]} team. Waiting for the host to start...`,
      );
    } else if (msg.phase === 'ended') {
      if (hvc) {
        const humansWon = msg.chickensLeft === 0;
        showBanner(banner, humansWon === !chicken ? 'Your side wins!' : 'Your side lost');
      } else {
        const mine = msg.score[msg.team];
        const theirs = msg.score[msg.team === 0 ? 1 : 0];
        showBanner(banner, mine === theirs ? 'Draw!' : mine > theirs ? 'Your team wins!' : 'Your team lost');
      }
    } else if (chicken && msg.spectating) {
      showBanner(banner, 'No free chickens left. Watch the screen!');
    } else if (chicken && msg.held) {
      showBanner(banner, 'Caught! You are being carried to the coop...');
    } else if (msg.carrying) {
      showBanner(banner, hvc ? 'Got one! Run to the coop!' : 'Got one! Run to your cage!');
    } else {
      showBanner(banner, null);
    }

    // Haptics: catch, deposit, and lost chicken each feel different.
    const myScore = msg.score[msg.team];
    if (msg.carrying && !prevCarrying) vibrate([30, 40, 30]);
    else if (!msg.carrying && prevCarrying) vibrate(myScore > prevScoreForTeam ? 250 : [60, 40, 60]);
    if (chicken && msg.held && !prevHeld) vibrate([80, 40, 80]);
    else if (chicken && !msg.held && prevHeld) vibrate(250);
    prevHeld = msg.held;
    prevCarrying = msg.carrying;
    prevScoreForTeam = myScore;
  };

  const client = new ControllerClient(
    room,
    name,
    {
      onState: (s, detail) => {
        linkState = s;
        linkDetail = detail ?? '';
        if (s !== 'connected') rtt = null;
        renderLink();
      },
      onMessage,
      onRtt: (ms) => {
        rtt = ms;
        renderLink();
      },
    },
    useStun,
  );
  renderLink();
  client.connect();
  // Handy for poking at the controller from the dev console / e2e checks.
  (window as unknown as { chickenClient: ControllerClient }).chickenClient = client;

  switchBtn.onclick = () => {
    if (team !== null) client.setTeam(team === 0 ? 1 : 0);
  };

  bindStick(zone, base, knob, (x, y) => client.setStick(x, y));
  jumpBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    jumpBtn.classList.add('down');
    vibrate(12);
    client.jump();
  });
  const release = () => jumpBtn.classList.remove('down');
  jumpBtn.addEventListener('pointerup', release);
  jumpBtn.addEventListener('pointercancel', release);
  jumpBtn.addEventListener('pointerleave', release);

  bindKeyboard(client, jumpBtn);

  // Keep the screen on, and block pull-to-refresh / pinch zoom.
  const keepAwake = async () => {
    try {
      await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<unknown> } }).wakeLock?.request('screen');
    } catch {
      /* not allowed */
    }
  };
  void keepAwake();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void keepAwake());
  document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
}

/** Desktop play: WASD / arrows to move, Space to dive. Works alongside touch. */
function bindKeyboard(client: ControllerClient, jumpBtn: HTMLElement): void {
  const down = new Set<string>();
  const push = () => {
    const { x, y } = stickFromKeys(down);
    client.setStick(x, y);
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) {
        jumpBtn.classList.add('down');
        client.jump();
      }
    } else if (MOVE_KEYS.has(e.code)) {
      e.preventDefault();
      if (!down.has(e.code)) {
        down.add(e.code);
        push();
      }
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      jumpBtn.classList.remove('down');
    } else if (down.delete(e.code)) {
      push();
    }
  });
  window.addEventListener('blur', () => {
    if (down.size) {
      down.clear();
      push();
    }
  });
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function showBanner(el: HTMLElement, text: string | null): void {
  el.hidden = text === null;
  if (text !== null && el.textContent !== text) el.textContent = text;
}

/** Floating joystick: appears wherever the thumb lands in the left zone. */
function bindStick(
  zone: HTMLElement,
  base: HTMLElement,
  knob: HTMLElement,
  onChange: (x: number, y: number) => void,
): void {
  let pointer: number | null = null;
  let ox = 0;
  let oy = 0;

  const update = (e: PointerEvent) => {
    let dx = e.clientX - ox;
    let dy = e.clientY - oy;
    const len = Math.hypot(dx, dy);
    if (len > STICK_RADIUS) {
      dx = (dx / len) * STICK_RADIUS;
      dy = (dy / len) * STICK_RADIUS;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // Screen-down is +y in the DOM; the protocol is up-positive.
    onChange(dx / STICK_RADIUS, -dy / STICK_RADIUS);
  };

  zone.addEventListener('pointerdown', (e) => {
    if (pointer !== null) return;
    e.preventDefault();
    pointer = e.pointerId;
    zone.setPointerCapture(pointer);
    ox = e.clientX;
    oy = e.clientY;
    base.hidden = false;
    base.style.left = `${ox}px`;
    base.style.top = `${oy}px`;
    update(e);
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId === pointer) update(e);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    base.hidden = true;
    knob.style.transform = '';
    onChange(0, 0);
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
}
