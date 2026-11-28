import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Terrain } from '../map';
import { terrainAt } from '../map';
import type { GameEvent } from '../world';
import { groundY } from './terrain';

const MAX = 900;

interface Kind {
  colors: string[];
  grav: number;
  drag: number;
  /** Size multiplier per second (puffs grow, drops do not). */
  grow: number;
}

const KINDS = {
  splash: { colors: ['#e8fbff', '#9fe0f0', '#6cc5dc'], grav: 14, drag: 0.4, grow: 0 },
  mud: { colors: ['#6d4b2e', '#583b24', '#7d5a38'], grav: 16, drag: 0.5, grow: 0 },
  dust: { colors: ['#e3cfa0', '#d6bf8a', '#efe0b8'], grav: -0.6, drag: 3.2, grow: 1.3 },
  grass: { colors: ['#6db851', '#8cc25a', '#4fa646'], grav: 13, drag: 0.6, grow: 0 },
  feather: { colors: ['#ffffff', '#fff3d1', '#f2e6c8'], grav: 1.8, drag: 2.4, grow: 0 },
  spark: { colors: ['#ffe066', '#ffd23f', '#fff6b0'], grav: 3, drag: 1.5, grow: -0.6 },
  confetti: { colors: ['#ffd23f', '#ffffff'], grav: 5, drag: 1.4, grow: 0 },
} satisfies Record<string, Kind>;
type KindName = keyof typeof KINDS;

/** Instanced low-poly particles (dust, splashes, feathers, confetti) driven by game events. */
export class Effects {
  private readonly mesh: THREE.InstancedMesh;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  private readonly maxLife = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly spin = new Float32Array(MAX);
  private readonly rot = new Float32Array(MAX);
  private readonly kind: KindName[] = new Array(MAX).fill('dust');
  private next = 0;
  private readonly wadeClock = new Map<string, number>();
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.5, 0),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, flatShading: true }),
      MAX,
    );
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    for (let i = 0; i < MAX; i++) {
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.set('#ffffff'));
    }
    scene.add(this.mesh);
  }

  private emit(kind: KindName, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number): void {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.spin[i] = (Math.random() - 0.5) * 12;
    this.rot[i] = Math.random() * 6;
    this.kind[i] = kind;
    const cols = KINDS[kind].colors;
    this.mesh.setColorAt(i, this.color.set(cols[Math.floor(Math.random() * cols.length)]));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private burst(kind: KindName, x: number, z: number, count: number, speed: number, up: number, size: number, life: number, y = 0.1): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.emit(kind, x + Math.cos(a) * 0.15, y, z + Math.sin(a) * 0.15, Math.cos(a) * s, up * (0.4 + Math.random() * 0.6), Math.sin(a) * s, life * (0.7 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.8));
    }
  }

  private surface(x: number, z: number): KindName {
    const t = terrainAt(x, z);
    return t === 'water' ? 'splash' : t === 'mud' ? 'mud' : t === 'grass' ? 'grass' : 'dust';
  }

  handleEvent(e: GameEvent): void {
    switch (e.type) {
      case 'dive':
        this.burst('dust', e.x, e.z, 8, 2.2, 1.2, 0.3, 0.55, groundY(e.x, e.z) + 0.1);
        break;
      case 'land': {
        const k = this.surface(e.x, e.z);
        const gy = groundY(e.x, e.z) + 0.1;
        this.burst('dust', e.x, e.z, 10, 3, 1, 0.38, 0.6, gy);
        if (k !== 'dust') this.burst(k, e.x, e.z, k === 'splash' ? 22 : 14, 4.2, 5, 0.16, 0.7, gy);
        break;
      }
      case 'catch':
        this.burst('feather', e.x, e.z, 14, 2.6, 3.4, 0.17, 1.3, 1.0);
        this.burst('spark', e.x, e.z, 10, 3.4, 3.4, 0.2, 0.7, 1.0);
        break;
      case 'drop':
        this.burst('feather', e.x, e.z, 8, 2, 2.8, 0.16, 1.1, 1.0);
        break;
      case 'steal':
        this.burst('feather', e.x, e.z, 12, 3, 3.2, 0.17, 1.2, 1.0);
        this.burst('spark', e.x, e.z, 8, 3.8, 3.2, 0.2, 0.6, 1.0);
        break;
      case 'score': {
        const team = CONFIG.colors.team[e.team];
        for (let i = 0; i < 36; i++) {
          const a = Math.random() * Math.PI * 2;
          const s = 1 + Math.random() * 3;
          this.emit('confetti', e.x, 1.4, e.z, Math.cos(a) * s, 4 + Math.random() * 3, Math.sin(a) * s, 1.6 + Math.random() * 0.8, 0.16);
          this.mesh.setColorAt((this.next + MAX - 1) % MAX, this.color.set(i % 3 === 0 ? '#ffd23f' : i % 3 === 1 ? team : '#ffffff'));
        }
        this.burst('spark', e.x, e.z, 10, 3, 4, 0.22, 0.8, 1.2);
        break;
      }
      case 'swap':
        this.burst('spark', e.x, e.z, 14, 3, 3.4, 0.2, 0.8, 0.8);
        this.burst('feather', e.x, e.z, 6, 2, 3, 0.15, 1, 0.8);
        break;
      case 'flap':
        this.burst('feather', e.x, e.z, 5, 2.2, 2.6, 0.14, 0.7, 0.3);
        this.burst('dust', e.x, e.z, 5, 2, 0.8, 0.22, 0.45, groundY(e.x, e.z) + 0.1);
        break;
      case 'propHit': {
        const gy = groundY(e.x, e.z) + 0.1;
        const n = Math.min(10, 3 + Math.round(e.strength));
        if (e.part === 'trunk') this.burst('grass', e.x, e.z, n, 2.2, 2.4, 0.16, 0.9, 2.6);
        else if (e.part === 'body') this.burst('dust', e.x, e.z, n, 2, 1, 0.26, 0.5, gy);
        else if (e.part === 'pole') this.burst('dust', e.x, e.z, 4, 1.4, 0.8, 0.2, 0.4, gy + 1.5);
        break;
      }
      case 'coconut':
        this.burst('grass', e.x, e.z, 8, 2.4, 2.4, 0.15, 0.9, 3.2);
        break;
      default:
        break;
    }
  }

  /** Called every frame for a character standing on `terrain`; kicks up spray while it moves through water or mud. */
  wade(key: string, x: number, z: number, terrain: Terrain, speed: number, dt: number): void {
    if ((terrain !== 'water' && terrain !== 'mud') || speed < 1) {
      this.wadeClock.delete(key);
      return;
    }
    const clock = (this.wadeClock.get(key) ?? 0) + dt * Math.min(2, speed / 3);
    if (clock < 0.09) {
      this.wadeClock.set(key, clock);
      return;
    }
    this.wadeClock.set(key, 0);
    const k: KindName = terrain === 'water' ? 'splash' : 'mud';
    const y = groundY(x, z) + (terrain === 'water' ? 0.15 : 0.08);
    this.burst(k, x, z, terrain === 'water' ? 3 : 2, 1.6, 2.4, terrain === 'water' ? 0.1 : 0.12, 0.5, y);
  }

  update(dt: number): void {
    const d = this.dummy;
    let dirty = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      dirty = true;
      this.life[i] -= dt;
      const k = KINDS[this.kind[i]];
      const p = i * 3;
      const drag = Math.exp(-k.drag * dt);
      this.vel[p] *= drag;
      this.vel[p + 2] *= drag;
      this.vel[p + 1] = (this.vel[p + 1] - k.grav * dt) * (k.grav < 5 ? drag : 1);
      this.pos[p] += this.vel[p] * dt;
      this.pos[p + 1] += this.vel[p + 1] * dt;
      this.pos[p + 2] += this.vel[p + 2] * dt;
      const t = Math.max(0, this.life[i]) / this.maxLife[i];
      const s = this.life[i] <= 0 || this.pos[p + 1] < -0.2 ? 0 : this.size[i] * Math.min(1, t * 3) * (1 + k.grow * (1 - t));
      this.rot[i] += this.spin[i] * dt;
      d.position.set(this.pos[p], this.pos[p + 1], this.pos[p + 2]);
      d.rotation.set(this.rot[i], this.rot[i] * 0.7, 0);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
      if (this.life[i] <= 0) this.life[i] = 0;
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
