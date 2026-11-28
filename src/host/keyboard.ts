import type { Player } from '../game/player';
import { MOVE_KEYS, stickFromKeys } from '../keys';
import type { World } from '../game/world';

/**
 * Debug player living on the host and driven by the keyboard (WASD/arrows + Space),
 * so mechanics can be tested without a phone. It feeds the world exactly like a phone would.
 */
export class KeyboardPlayer {
  readonly player: Player;
  private readonly down = new Set<string>();
  private jumpCounter = 0;

  constructor(private readonly world: World) {
    this.player = world.addPlayer({ name: 'test-player', token: 'local-keyboard', local: true });
    world.setInput(this.player.id, 0, 0, 0);
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    window.addEventListener('blur', this.onBlur);
    (document.activeElement as HTMLElement | null)?.blur();
  }

  /** Call once before every world step. */
  update(): void {
    const { x, y } = stickFromKeys(this.down);
    this.world.setInput(this.player.id, x, y, this.jumpCounter);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onDown);
    window.removeEventListener('keyup', this.onUp);
    window.removeEventListener('blur', this.onBlur);
    this.world.removePlayer(this.player.id);
  }

  private readonly onDown = (e: KeyboardEvent) => {
    if (!MOVE_KEYS.has(e.code) && e.code !== 'Space') return;
    e.preventDefault();
    if (e.code === 'Space') {
      if (!e.repeat) this.jumpCounter = (this.jumpCounter + 1) & 0xffff;
    } else {
      this.down.add(e.code);
    }
  };
  private readonly onUp = (e: KeyboardEvent) => {
    if (MOVE_KEYS.has(e.code) || e.code === 'Space') e.preventDefault();
    this.down.delete(e.code);
  };
  private readonly onBlur = () => this.down.clear();
}
