import * as THREE from 'three';
import { makeCages, makeCenterCage } from '../cage';
import type { GameMode } from '../../net/protocol';
import { PROPS } from '../map';
import { lampGlow, windowGlass } from './materials';

/** Fraction of the round at which it is fully night (the last 30% of the round is night). */
export const NIGHT_AT = 0.7;

interface Look {
  /** Round progress 0..1. */
  t: number;
  /** Key light (sun, then the full moon): elevation in degrees, colour, intensity. */
  elev: number;
  key: string;
  keyI: number;
  sky: string;
  ground: string;
  hemiI: number;
  bg: string;
  fog: string;
  env: number;
  exposure: number;
}

/**
 * The round runs from late afternoon to night: golden sun, red sunset, then a bright full moon for the
 * final 30%. One shadow-casting key light plays both sun and moon (same side of the sky: the sun sinks,
 * the moon rises), so there is only one shadow map. Lamps, lanterns and windows switch on at dusk.
 */
const LOOKS: Look[] = [
  { t: 0.0, elev: 26, key: '#ffa457', keyI: 2.8, sky: '#ffb47e', ground: '#725a42', hemiI: 0.55, bg: '#f5b98a', fog: '#f0c39a', env: 0.22, exposure: 1.0 },
  { t: 0.3, elev: 18, key: '#ff8a38', keyI: 2.7, sky: '#ff9a6c', ground: '#5e4838', hemiI: 0.42, bg: '#ee935f', fog: '#e8a173', env: 0.16, exposure: 1.0 },
  { t: 0.5, elev: 13, key: '#ff6a2e', keyI: 2.3, sky: '#e0607c', ground: '#503848', hemiI: 0.34, bg: '#b95a73', fog: '#b86f80', env: 0.1, exposure: 1.0 },
  { t: 0.62, elev: 20, key: '#9a78b0', keyI: 0.7, sky: '#5a4ca0', ground: '#262850', hemiI: 0.24, bg: '#4a3f7a', fog: '#554c86', env: 0.07, exposure: 1.05 },
  { t: NIGHT_AT, elev: 52, key: '#8cb0ff', keyI: 0.6, sky: '#3450b0', ground: '#14203c', hemiI: 0.2, bg: '#122048', fog: '#18285a', env: 0.05, exposure: 1.15 },
  { t: 1.0, elev: 58, key: '#8cb0ff', keyI: 0.6, sky: '#3450b0', ground: '#14203c', hemiI: 0.2, bg: '#0e1a3e', fog: '#142250', env: 0.05, exposure: 1.15 },
];

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const HORIZ = new THREE.Vector2(-20, 22).normalize();
const TARGET = new THREE.Vector3(0, 0, -2);
const KEY_DIST = 60;

export class DayNight {
  private readonly hemi = new THREE.HemisphereLight('#ffffff', '#ffffff', 1);
  private readonly key = new THREE.DirectionalLight('#ffffff', 1);
  private readonly fill = new THREE.DirectionalLight('#bcd9ff', 0.5);
  private readonly lamps: THREE.PointLight[] = [];
  /** Which mode each lamp belongs to (null = always on). */
  private readonly lampMode: (GameMode | null)[] = [];
  private mode: GameMode = 'hvh';
  private lampLevel = 0;
  private readonly bg = new THREE.Color();
  private readonly fog: THREE.Fog;
  private shown = 0;
  private readonly tmpA = new THREE.Color();
  private readonly tmpB = new THREE.Color();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    this.fog = new THREE.Fog('#bfe5f2', 90, 230);
    scene.fog = this.fog;
    scene.background = this.bg;

    const k = this.key;
    k.castShadow = true;
    k.shadow.mapSize.set(4096, 4096);
    const sc = k.shadow.camera;
    sc.left = -38;
    sc.right = 38;
    sc.top = 30;
    sc.bottom = -30;
    sc.near = 1;
    sc.far = 110;
    k.shadow.bias = -0.0004;
    k.shadow.normalBias = 0.05;
    k.target.position.copy(TARGET);
    this.fill.position.set(25, 12, 10);
    scene.add(this.hemi, k, k.target, this.fill);

    // Warm point lights at every lamp post and in each coop.
    const spots: [number, number, number, GameMode | null][] = [];
    for (const p of PROPS) if (p.kind === 'lamp') spots.push([p.x + 0.4, 2.2, p.z, null]);
    for (const c of makeCages()) spots.push([c.x + (c.team === 0 ? 1 : -1) * c.halfW, 1.7, c.z, 'hvh']);
    const mid = makeCenterCage();
    spots.push([mid.x, 1.7, mid.z + mid.halfD, 'hvc']);
    for (const [x, y, z, m] of spots) {
      const l = new THREE.PointLight('#ffb25a', 0, 11, 1.6);
      l.position.set(x, y, z);
      scene.add(l);
      this.lamps.push(l);
      this.lampMode.push(m);
    }
    this.apply(0);
  }

  /** Coop lanterns only light up in the mode whose coops are showing. */
  setMode(mode: GameMode): void {
    this.mode = mode;
    this.setLamps(this.lampLevel);
  }

  private setLamps(level: number): void {
    this.lampLevel = level;
    this.lamps.forEach((l, i) => (l.intensity = this.lampMode[i] === null || this.lampMode[i] === this.mode ? level : 0));
  }

  /** `target` is round progress 0..1; the visible time of day eases towards it. */
  update(target: number, dt: number): void {
    this.shown += (target - this.shown) * (1 - Math.exp(-Math.max(0, Math.min(dt, 0.1)) * (Math.abs(target - this.shown) > 0.05 ? 3 : 20)));
    this.apply(this.shown);
  }

  private apply(t: number): void {
    let i = 0;
    while (i < LOOKS.length - 2 && t > LOOKS[i + 1].t) i++;
    const a = LOOKS[i];
    const b = LOOKS[i + 1];
    const f = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    const lerp = (x: number, y: number) => x + (y - x) * f;
    const col = (out: THREE.Color, x: string, y: string) => out.set(x).lerp(this.tmpB.set(y), f);

    const elev = THREE.MathUtils.degToRad(lerp(a.elev, b.elev));
    this.key.position.set(TARGET.x + HORIZ.x * Math.cos(elev) * KEY_DIST, TARGET.y + Math.sin(elev) * KEY_DIST, TARGET.z + HORIZ.y * Math.cos(elev) * KEY_DIST);
    this.key.color.copy(col(this.tmpA, a.key, b.key));
    this.key.intensity = lerp(a.keyI, b.keyI);
    this.hemi.color.copy(col(this.tmpA, a.sky, b.sky));
    this.hemi.groundColor.copy(col(this.tmpA, a.ground, b.ground));
    this.hemi.intensity = lerp(a.hemiI, b.hemiI);
    this.bg.copy(col(this.tmpA, a.bg, b.bg));
    this.fog.color.copy(col(this.tmpA, a.fog, b.fog));
    this.scene.environmentIntensity = lerp(a.env, b.env);
    this.renderer.toneMappingExposure = lerp(a.exposure, b.exposure);
    this.fill.intensity = 0.5 * (1 - smooth(0.4, 0.7, t)) + 0.15;

    // Lights come on through dusk.
    const on = smooth(0.4, 0.62, t);
    this.setLamps(on * 14);
    lampGlow.emissiveIntensity = 0.2 + on * 2.8;
    windowGlass.emissiveIntensity = on * 1.7;
  }
}
