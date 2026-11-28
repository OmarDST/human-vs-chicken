import { CONFIG } from '../game/config';

/**
 * Slim ad strip along the bottom of the host screen. Set `CONFIG.ads.image` (and `link`) to show
 * a real banner; until then it renders a placeholder slot. The stage is sized to the space above it.
 */
export function mountAdBanner(host: HTMLElement): void {
  const ads = CONFIG.ads;
  host.style.setProperty('--footer-h', ads.enabled ? `${ads.height}px` : '0px');
  if (!ads.enabled) return;

  const footer = document.createElement('footer');
  footer.className = 'ad-footer';
  const slot = document.createElement(ads.link ? 'a' : 'div');
  slot.className = 'ad-slot';
  if (slot instanceof HTMLAnchorElement) {
    slot.href = ads.link;
    slot.target = '_blank';
    slot.rel = 'noopener sponsored';
  }
  if (ads.image) {
    const img = document.createElement('img');
    img.src = ads.image;
    img.alt = ads.label;
    img.draggable = false;
    slot.appendChild(img);
  } else {
    slot.classList.add('placeholder');
    slot.textContent = ads.label;
  }
  const tag = document.createElement('span');
  tag.className = 'ad-tag';
  tag.textContent = 'Ad';
  footer.append(slot, tag);
  host.appendChild(footer);
}
