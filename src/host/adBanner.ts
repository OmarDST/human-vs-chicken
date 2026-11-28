import { CONFIG } from '../game/config';

/**
 * Slim footer along the bottom of the host screen: the scoreboard sits on the left (returned so the HUD
 * can mount into it) and the ad on the right. Set `CONFIG.ads.image` (and `link`) to show a real banner;
 * until then it renders a placeholder slot. The stage is sized to the space above the footer.
 */
export function mountFooter(host: HTMLElement): HTMLElement {
  const ads = CONFIG.ads;
  host.style.setProperty('--footer-h', `${ads.height}px`);

  const footer = document.createElement('footer');
  footer.className = 'ad-footer';
  const left = document.createElement('div');
  left.className = 'footer-left';
  footer.appendChild(left);
  host.appendChild(footer);
  if (!ads.enabled) return left;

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
  return left;
}
