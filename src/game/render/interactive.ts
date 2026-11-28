import * as THREE from 'three';
import type { GameEvent, World } from '../world';
import { PROPS, type Prop } from '../map';
import type { PropBody } from '../propbodies';
import { bake, ico } from './geo';
import { mat } from './materials';
import { buildProp } from './props';
import { groundY } from './terrain';

/** Props that wobble where they stand (trees, banana plants, washing lines). */
const SHAKY = new Set(['palm', 'banana', 'clothesline']);

interface Shake {
  age: number;
  amp: number;
  /** World direction the hit pushed towards. */
  dx: number;
  dz: number;
}

interface Swing {
  age: number;
  amp: number;
}

interface Standing {
  prop: number;
  /** Placed at the prop's base; the whole prop tilts around it. */
  sway: THREE.Group;
  nuts: THREE.Object3D[];
  shirts: THREE.Group[];
  swings: Swing[];
  shake: Shake | null;
  /** World-space x/z axes of the prop's own x axis (clothesline direction) and its normal. */
  ax: number;
  az: number;
}

interface BodyView {
  root: THREE.Group;
  tilt: THREE.Group;
  yaw: THREE.Group;
  lastX: number;
  lastZ: number;
  lean: THREE.Vector2;
}

const LEAN: Record<string, { k: number; max: number }> = {
  jar: { k: 0.07, max: 0.35 },
  crate: { k: 0.03, max: 0.12 },
  woodpile: { k: 0, max: 0 },
  coconut: { k: 0, max: 0 },
};

/**
 * Scenery you can interact with: trees and washing lines shudder when run into, shirts swing,
 * and the small stuff (jars, crates, firewood, fallen coconuts) is shoved around by the sim.
 */
export class Interactive {
  private readonly root = new THREE.Group();
  private readonly standing: Standing[] = [];
  private readonly views = new Map<number, BodyView>();
  private readonly templates = new Map<string, THREE.Group>();
  private readonly nutGeo = ico(0.2);
  private readonly nutMat = mat('#5a4326', 0.8);

  constructor(
    scene: THREE.Scene,
    private readonly world: World,
  ) {
    scene.add(this.root);
    PROPS.forEach((p, i) => {
      if (SHAKY.has(p.kind)) this.addStanding(p, i);
    });
  }

  private addStanding(p: Prop, index: number): void {
    const g = buildProp(p, [], true);
    const nutGroup = g.userData.nuts as THREE.Group | undefined;
    const shirts = (g.userData.shirts as THREE.Group[] | undefined) ?? [];
    g.position.set(0, 0, 0);
    // Merge the static parts (trunk, fronds, poles, rope) into a few meshes; shirts and nuts stay loose.
    const loose = [...shirts, ...(nutGroup ? [nutGroup] : [])];
    const baked = bake(g);
    const sway = new THREE.Group();
    sway.position.set(p.x, 0, p.z);
    sway.add(baked);

    // Loose parts keep the prop's own rotation and scale.
    const holder = new THREE.Group();
    holder.rotation.y = g.rotation.y;
    holder.scale.copy(g.scale);
    for (const o of loose) holder.add(o);
    sway.add(holder);
    this.root.add(sway);

    const rot = p.rot ?? 0;
    this.standing.push({
      prop: index,
      sway,
      nuts: nutGroup ? [...nutGroup.children] : [],
      shirts,
      swings: shirts.map(() => ({ age: 99, amp: 0 })),
      shake: null,
      ax: Math.cos(rot),
      az: -Math.sin(rot),
    });
  }

  handleEvent(e: GameEvent): void {
    if (e.type !== 'propHit' || e.part === 'body') return;
    const s = this.standing.find((o) => o.prop === e.prop);
    if (!s) return;
    const k = Math.min(1, e.strength / 7) * (e.dive ? 1.35 : 1);
    if (e.part === 'trunk' || e.part === 'pole') {
      s.shake = { age: 0, amp: 0.035 + k * 0.07, dx: e.nx, dz: e.nz };
    }
    if (s.shirts.length === 0) return;
    // Local z axis of the line, to know which way the washing flies.
    const rot = PROPS[e.prop].rot ?? 0;
    const side = e.nx * Math.sin(rot) + e.nz * Math.cos(rot);
    const dir = side >= 0 ? 1 : -1;
    s.shirts.forEach((sh, i) => {
      let w = 0.35;
      if (e.part === 'line') {
        const along = (e.x - PROPS[e.prop].x) * s.ax + (e.z - PROPS[e.prop].z) * s.az;
        w = 0.25 + Math.exp(-(((sh.position.x - along) / 1.4) ** 2));
      }
      s.swings[i] = { age: -i * 0.04, amp: dir * w * (0.2 + k * 0.5) * (e.part === 'line' ? 1 : 0.5) };
    });
  }

  private template(kind: string): THREE.Group {
    let t = this.templates.get(kind);
    if (!t) {
      t = bake(buildProp({ kind: kind as Prop['kind'], x: 0, z: 0 }, []));
      this.templates.set(kind, t);
    }
    return t;
  }

  private makeView(b: PropBody): BodyView {
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    const yaw = new THREE.Group();
    root.add(tilt);
    tilt.add(yaw);
    if (b.kind === 'coconut') {
      const m = new THREE.Mesh(this.nutGeo, this.nutMat);
      m.castShadow = true;
      m.receiveShadow = true;
      yaw.add(m);
    } else {
      yaw.add(this.template(b.kind).clone(true));
      yaw.scale.setScalar(PROPS[b.prop]?.scale ?? 1);
    }
    this.root.add(root);
    return { root, tilt, yaw, lastX: b.x, lastZ: b.z, lean: new THREE.Vector2() };
  }

  update(alpha: number, dt: number, time: number): void {
    // Trees, poles and washing.
    for (const s of this.standing) {
      const sh = s.shake;
      if (sh) {
        sh.age += dt;
        const a = sh.amp * Math.exp(-3.2 * sh.age) * Math.sin(sh.age * 17);
        s.sway.rotation.set(sh.dz * a, 0, -sh.dx * a);
        if (sh.age > 2) {
          s.shake = null;
          s.sway.rotation.set(0, 0, 0);
        }
      }
      s.shirts.forEach((shirt, i) => {
        const sw = s.swings[i];
        sw.age += dt;
        const decay = sw.age > 0 ? Math.exp(-1.5 * sw.age) : 0;
        const swing = sw.amp * decay * Math.cos(sw.age * 6.5);
        const breeze = Math.sin(time * 1.3 + i * 1.7) * 0.05;
        shirt.rotation.x = -(swing + breeze);
      });
      // Coconuts still hanging.
      const left = this.world.nuts[s.prop] ?? 0;
      s.nuts.forEach((n, k) => (n.visible = k < left));
    }

    // Movable bodies.
    const seen = new Set<number>();
    for (const b of this.world.bodies) {
      seen.add(b.uid);
      let v = this.views.get(b.uid);
      if (!v) {
        v = this.makeView(b);
        this.views.set(b.uid, v);
      }
      const x = b.px + (b.x - b.px) * alpha;
      const z = b.pz + (b.z - b.pz) * alpha;
      const y = b.py + (b.y - b.py) * alpha;
      v.root.position.set(x, groundY(x, z) + y + (b.kind === 'coconut' ? b.r : 0), z);
      const mx = x - v.lastX;
      const mz = z - v.lastZ;
      v.lastX = x;
      v.lastZ = z;
      const dist = Math.hypot(mx, mz);
      if (b.kind === 'coconut') {
        // Roll like a ball.
        if (dist > 1e-5) {
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(mz / dist, 0, -mx / dist), dist / b.r);
          v.yaw.quaternion.premultiply(q);
        }
      } else {
        v.yaw.rotation.y = b.pyaw + (b.yaw - b.pyaw) * alpha;
        const l = LEAN[b.kind];
        const sp = Math.hypot(b.vx, b.vz);
        const f = sp > 1e-4 ? Math.min(l.max, sp * l.k) / sp : 0;
        v.lean.x += (b.vz * f - v.lean.x) * Math.min(1, dt * 12);
        v.lean.y += (b.vx * f - v.lean.y) * Math.min(1, dt * 12);
        v.tilt.rotation.set(v.lean.x, 0, -v.lean.y);
      }
    }
    for (const [uid, v] of this.views) {
      if (seen.has(uid)) continue;
      this.root.remove(v.root);
      this.views.delete(uid);
    }
  }
}
