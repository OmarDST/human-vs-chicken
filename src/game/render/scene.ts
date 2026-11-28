import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { bounds } from '../bounds';
import { CONFIG } from '../config';
import type { GameEvent, World } from '../world';
import { Characters } from './characters';
import { Effects } from './effects';
import { buildKampong, type Kampong } from './kampong';
import { buildGround, buildScatter } from './terrain';
import { Water } from './water';

const { halfW: HW, zMin: Z0, zMax: Z1 } = CONFIG.arena;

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
 * map, ACES tone mapping and sun shadows. Owns the camera, which is fitted to fill the stage.
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 1, 500);
  private readonly water = new Water();
  private readonly kampong: Kampong;
  private readonly effects: Effects;
  private readonly characters: Characters;
  private time = 0;

  constructor(
    private readonly container: HTMLElement,
    world: World,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#a9dcf0');
    this.scene.fog = new THREE.Fog('#bfe5f2', 90, 230);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    this.addLights();
    this.scene.add(buildGround(), buildScatter(), this.water.group);
    this.kampong = buildKampong();
    this.scene.add(this.kampong.statics, this.kampong.dynamics, ...this.kampong.signs);
    this.effects = new Effects(this.scene);
    this.characters = new Characters(this.scene, world, this.effects);

    new ResizeObserver(() => this.resize()).observe(container);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  private addLights(): void {
    this.scene.add(new THREE.HemisphereLight('#d6ecff', '#6b8f5a', 1.0));
    const sun = new THREE.DirectionalLight('#fff0d0', 3.0);
    sun.position.set(-20, 34, 22);
    sun.target.position.set(0, 0, -2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = -38;
    sc.right = 38;
    sc.top = 30;
    sc.bottom = -30;
    sc.near = 1;
    sc.far = 100;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    this.scene.add(sun, sun.target);
    // Soft cool fill from the opposite side so shaded faces keep their colour.
    const fill = new THREE.DirectionalLight('#bcd9ff', 0.5);
    fill.position.set(25, 12, 10);
    this.scene.add(fill);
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
   * for the scoreboard), and re-centre vertically.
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
      // Allowed band is [-0.93, 0.91]: a little more room on top for the HUD.
      const off = (e.yMax + e.yMin) / 2 - -0.01;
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
    const top = 0.8; // keep clear of the scoreboard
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
  }

  /** alpha = fraction of the way from the previous to the current simulation tick. */
  render(alpha: number, dt: number): void {
    this.time += dt;
    this.water.update(this.time);
    for (const a of this.kampong.animated) a.update(this.time);
    this.characters.update(alpha, dt, this.time);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
