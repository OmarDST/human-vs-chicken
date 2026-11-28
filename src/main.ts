import { parseRoute } from './net/protocol';

const root = document.getElementById('app')!;

// Each mode is loaded on demand so phones never download Three.js and the host never loads the controller.
async function route(): Promise<void> {
  const r = parseRoute(location.hash);
  if (r.mode === 'join') {
    const useStun = new URLSearchParams(location.hash.split('?')[1] ?? '').get('stun') === '1';
    const { mountController } = await import('./controller/ui');
    mountController(root, r.room, useStun);
  } else {
    const { mountHost } = await import('./host/app');
    mountHost(root);
  }
}

void route();
// Switching between host and controller routes needs a clean slate (peers, timers, WebGL).
window.addEventListener('hashchange', () => location.reload());
