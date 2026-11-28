import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { bounds } from '../bounds';
import { CONFIG } from '../config';
import type { GameEvent, World } from '../world';
import type { GameMode } from '../../net/protocol';
import { Characters } from './characters';
import { DayNight } from './daynight';
import { Effects } from './effects';
import { Interactive } from './interactive';
import { buildKampong, type Kampong } from './kampong';
import { buildGround, buildScatter } from './terrain';
import { Water } from './water';

const { halfW: HW, zMin: Z0, zMax: Z1 } = CONFIG.arena;

/** `?time=0.5` freezes the time of day (0 = start of round, 0.7+ = night); handy for tuning the look. */
const FORCED_TIME = ((v) => (v === null ? null : Math.min(1, Math.max(0, Number(v)))))(new URLSearchParams(location.search).get('time'));

/**
 * Corners of the region that must stay on screen: the screen edge is the border of the playfield (no
 * fence), plus a sliver of river above the boardwalk so the stilt houses peek in. Everything else is cropped.
 */
const FIT_POINTS: THREE.Vector3[] = (() => {
  const x = HW + 0.9;
  const pts: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    pts.push(new THREE.Vector3(s * x, 0, Z1 + 0.7), new THREE.Vector3(s * x, 0, Z0 - 1.2));
    pts.push(new THREE.Vector3(s * x, 1.2, Z0 - 1.2));
  }
  return pts;
})();

/**
 * Three.js view of the kampong: physically based flat-shaded low-poly scene with an environment
 * map, ACES tone mapping and sun/moon shadows. Owns the camera, which is fitted to fill the stage.
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 1, 500);
  private readonly water = new Water();
  private readonly dayNight: DayNight;
  private readonly kampong: Kampong;
  private readonly effects: Effects;
  private readonly interactive: Interactive;
  private shownMode: GameMode | null = null;
  private readonly characters: Characters;
  private time = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly world: World,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.dayNight = new DayNight(this.scene, this.renderer);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    this.scene.add(buildGround(), buildScatter(), this.water.group);
    this.kampong = buildKampong();
    this.scene.add(this.kampong.statics, this.kampong.dynamics, this.kampong.modes.hvh, this.kampong.modes.hvc, ...this.kampong.signs.hvh, ...this.kampong.signs.hvc);
    this.effects = new Effects(this.scene);
    this.interactive = new Interactive(this.scene, world);
    this.characters = new Characters(this.scene, world, this.effects);

    new ResizeObserver(() => this.resize()).observe(container);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.fitCamera();
  }

  /**
   * Places the camera at a fixed tilt so the playfield fills the stage whatever its shape:
   * binary search on distance until the key points touch the screen edges (keeping some headroom
   * for the stage edges), and re-centre vertically.
   */
  private fitCamera(): void {
    const tilt = THREE.MathUtils.degToRad(56);
    const vTan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const target = new THREE.Vector3(0, 0, 2);
    const p = new THREE.Vector3();
    const place = (dist: number) => {
      this.camera.position.set(target.x, target.y + Math.sin(tilt) * dist, target.z + Math.cos(tilt) * dist);
      this.camera.lookAt(target);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld(true);
    };
    const extents = () => {
      let xMax = 0;
      let yMin = Infinity;
      let yMax = -Infinity;
      for (const q of FIT_POINTS) {
        p.copy(q).project(this.camera);
        xMax = Math.max(xMax, Math.abs(p.x));
        yMin = Math.min(yMin, p.y);
        yMax = Math.max(yMax, p.y);
      }
      return { xMax, yMin, yMax };
    };
    let dist = 60;
    for (let iter = 0; iter < 6; iter++) {
      let lo = 10;
      let hi = 400;
      for (let i = 0; i < 28; i++) {
        const mid = (lo + hi) / 2;
        place(mid);
        const e = extents();
        if (e.xMax <= 0.97 && e.yMax - e.yMin <= 1.84) hi = mid;
        else lo = mid;
      }
      dist = hi;
      place(dist);
      const e = extents();
      // Allowed band is [-0.92, 0.92].
      const off = (e.yMax + e.yMin) / 2;
      target.z -= (off * dist * vTan) / Math.sin(tilt);
    }
    place(dist);
    this.publishBounds();
  }

  /** Ground point under a screen position (NDC). */
  private groundAt(nx: number, ny: number): THREE.Vector3 {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())!;
  }

  /** The screen edge is the border: measure the visible ground and let the sim use exactly that. */
  private publishBounds(): void {
    const X = 0.9; // leaves room for a name label at the edge
    const top = 0.9;
    const bottom = -0.93;
    const tl = this.groundAt(-X, top);
    const tr = this.groundAt(X, top);
    const bl = this.groundAt(-X, bottom);
    const br = this.groundAt(X, bottom);
    // Never smaller than the configured arena, so the coops always stay reachable.
    bounds.zMin = Math.min(CONFIG.arena.zMin, tl.z);
    bounds.zMax = Math.max(CONFIG.arena.zMax, bl.z);
    bounds.halfWTop = Math.max(CONFIG.arena.halfW, Math.min(-tl.x, tr.x));
    bounds.halfWBottom = Math.max(CONFIG.arena.halfW, Math.min(-bl.x, br.x));
  }

  handleEvent(e: GameEvent): void {
    this.effects.handleEvent(e);
    this.interactive.handleEvent(e);
  }

  /** Shows the scenery of the current game mode (corner houses and coops, or the middle ones). */
  private applyMode(mode: GameMode): void {
    if (mode === this.shownMode) return;
    this.shownMode = mode;
    for (const m of ['hvh', 'hvc'] as const) {
      this.kampong.modes[m].visible = m === mode;
      for (const s of this.kampong.signs[m]) s.visible = m === mode;
    }
    this.dayNight.setMode(mode);
  }

  /** alpha = fraction of the way from the previous to the current simulation tick. */
  render(alpha: number, dt: number): void {
    this.time += dt;
    const w = this.world;
    this.applyMode(w.mode);
    this.dayNight.update(FORCED_TIME ?? (w.phase === 'lobby' ? 0 : 1 - w.timeLeft / CONFIG.round.seconds), dt);
    this.water.update(this.time);
    for (const a of this.kampong.animated) a.update(this.time);
    this.interactive.update(alpha, dt, this.time);
    this.characters.update(alpha, dt, this.time);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
