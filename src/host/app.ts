import { CONFIG } from '../game/config';
import { Renderer } from '../game/render/scene';
import { World } from '../game/world';
import { HostNet } from '../net/host';
import { mountFooter } from './adBanner';
import { Hud } from './hud';
import { KeyboardPlayer } from './keyboard';
import { Lobby } from './lobby';

/** Main screen: authoritative simulation + renderer + lobby/HUD + host networking. */
export function mountHost(root: HTMLElement): void {
  const params = new URLSearchParams(location.search);
  const useStun = params.get('stun') === '1';

  root.innerHTML = '<div class="host"><div class="stage"></div><div class="ui"></div></div>';
  const scoreHost = mountFooter(root.querySelector<HTMLElement>('.host')!);
  const stage = root.querySelector<HTMLElement>('.stage')!;
  const ui = root.querySelector<HTMLElement>('.ui')!;

  const world = new World();
  const net = new HostNet(world, useStun);
  const renderer = new Renderer(stage, world);

  let keyboard: KeyboardPlayer | null = null;
  const addKeyboard = () => {
    keyboard ??= new KeyboardPlayer(world);
    lobby.refresh();
  };

  const lobby = new Lobby(ui, world, net, {
    onStart: () => world.start(),
    onAddKeyboard: addKeyboard,
    hasKeyboardPlayer: () => keyboard !== null,
  });
  const hud = new Hud(ui, world, {
    onPlayAgain: () => world.start(),
    onBackToLobby: () => world.toLobby(),
  }, scoreHost);

  const showPhase = () => {
    lobby.setVisible(world.phase === 'lobby');
    hud.setVisible(world.phase !== 'lobby');
  };
  showPhase();
  net.onChange = () => lobby.refresh();

  net
    .start()
    .then((room) => lobby.showJoinUrl(room, useStun))
    .catch((err) => {
      console.error(err);
      lobby.showError(
        `Could not reach the handshake server (${(err as { type?: string }).type ?? err}). ` +
          'Joining needs internet briefly; after that the game runs peer-to-peer on your LAN.',
      );
    });

  if (params.has('debug')) addKeyboard();

  // Fixed-timestep simulation, variable-rate rendering with interpolation.
  const dt = 1 / CONFIG.tickHz;
  let acc = 0;
  let last = performance.now();
  const frame = (now: number) => {
    const frameDt = Math.min(0.25, (now - last) / 1000);
    last = now;
    acc += frameDt;
    while (acc >= dt) {
      keyboard?.update();
      world.step(dt);
      net.afterStep();
      for (const e of world.drainEvents()) {
        if (e.type === 'phase') showPhase();
        hud.handleEvent(e);
        renderer.handleEvent(e);
      }
      acc -= dt;
    }
    hud.update();
    renderer.render(acc / dt, frameDt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // Handy for poking at the game from the dev console.
  (window as unknown as { chicken: unknown }).chicken = { world, net, renderer };
}
