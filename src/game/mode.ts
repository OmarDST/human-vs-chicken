import type { GameMode, TeamId } from '../net/protocol';

/**
 * Which game mode the map is currently laid out for. The layout (houses, coops, obstacles) is shared
 * module state because the whole simulation reads it through plain functions (blockedAt, ...).
 * The World switches it in the lobby; there is only ever one World in the browser.
 */
export const MODE: { current: GameMode } = { current: 'hvh' };

/** Human vs Chicken: team 0 plays the humans, team 1 the chickens. */
export const HUMAN_TEAM: TeamId = 0;
export const CHICKEN_TEAM: TeamId = 1;
