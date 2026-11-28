import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Chicken } from '../chicken';
import { terrainAt } from '../map';
import { handPositions, handsActive, type Player } from '../player';
import type { World } from '../world';
import type { Effects } from './effects';
import { cone, cyl, ico, put, box } from './geo';
import { makeLabel } from './labels';
import { C, mat } from './materials';
import { groundY } from './terrain';

/** Pitch (radians) of a diving player's body: nearly horizontal, face-down. */
const DIVE_PITCH = 1.4;
const BODY_CENTER_Y = 0.9;
const LYING_CENTER_Y = 0.42;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

interface PlayerView {
  group: THREE.Group;
  pivot: THREE.Group;
  legs: [THREE.Group, THREE.Group];
  head: THREE.Group;
  shoulders: [THREE.Object3D, THREE.Object3D];
  arms: [THREE.Mesh, THREE.Mesh];
  hands: [THREE.Mesh, THREE.Mesh];
  halos: [THREE.Mesh, THREE.Mesh];
  label: THREE.Sprite;
  ring: THREE.Mesh;
  shirt: THREE.MeshStandardMaterial;
  sampin: THREE.MeshStandardMaterial;
  /** Every material of this player, for fading when disconnected. */
  materials: THREE.Material[];
  labelKey: string;
  connected: boolean;
  pitch: number;
  phase: number;
  gy: number;
  handsReady: boolean;
  /** Whether the human body is currently shown (chicken players have none during a round). */
  shown: boolean;
}

interface ChickenView {
  group: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  wings: [THREE.Group, THREE.Group];
  legs: [THREE.Group, THREE.Group];
  phase: number;
  gy: number;
  /** Ring + name tag while a player steers this chicken. */
  ring: THREE.Mesh | null;
  tag: THREE.Sprite | null;
  tagKey: string;
}

const CHICKEN_LOOKS = [
  { body: '#fffaf0', wing: '#ece3cf', tail: '#e6dcc4' },
  { body: '#c97a3a', wing: '#a85f28', tail: '#3b2a22' },
  { body: '#3d3733', wing: '#2b2623', tail: '#1f5a46' },
  { body: '#e8b755', wing: '#d09a3a', tail: '#9a5a22' },
];

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const armGeo = cyl(0.085, 0.07, 1, 6);
const handGeo = ico(0.22, 1);
const haloGeo = new THREE.SphereGeometry(CONFIG.player.handRadius, 14, 10);
const ringGeo = new THREE.RingGeometry(0.66, 0.84, 28);
const chickenRingGeo = new THREE.RingGeometry(0.52, 0.68, 24);

/** Builds, animates and removes the 3D models for players and chickens. */
export class Characters {
  private readonly players = new Map<number, PlayerView>();
  private readonly chickens = new Map<Chicken, ChickenView>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: World,
    private readonly fx: Effects,
  ) {}

  update(alpha: number, dt: number, time: number): void {
    this.syncPlayers(alpha, dt);
    this.syncChickens(alpha, dt, time);
  }

  // ---- kampong kids --------------------------------------------------------------

  private makePlayerView(p: Player): PlayerView {
    const materials: THREE.Material[] = [];
    const own = (color: string, rough = 0.8, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, flatShading: true });
      materials.push(m);
      return m;
    };
    const skin = own(C.skin[p.id % C.skin.length], 0.7);
    const shirt = own(p.color, 0.75);
    const sampin = own(CONFIG.colors.team[p.team], 0.8);
    const black = own('#1b1713', 0.7);
    const white = own('#ffffff', 0.4);
    const gold = own('#e6b94a', 0.35, 0.8);

    const group = new THREE.Group();
    const pivot = new THREE.Group();
    group.add(pivot);

    // Baju melayu top, sampin (sarong) around the hips.
    put(pivot, cyl(0.29, 0.34, 0.6, 8), shirt, 0, 0.36, 0);
    put(pivot, cyl(0.37, 0.41, 0.4, 8), sampin, 0, -0.04, 0);
    put(pivot, cyl(0.38, 0.38, 0.05, 8), gold, 0, 0.17, 0);

    // Head with big cartoon eyes and a songkok.
    const head = new THREE.Group();
    head.position.y = 0.95;
    pivot.add(head);
    put(head, ico(0.28, 1), skin, 0, 0, 0);
    for (const s of [-1, 1]) {
      put(head, ico(0.07, 0), white, s * 0.1, 0.03, 0.23);
      put(head, ico(0.037, 0), black, s * 0.1, 0.03, 0.285);
      put(head, ico(0.07, 0), skin, s * 0.28, -0.01, 0);
      put(head, ico(0.05, 0), own('#f08a8a', 0.8), s * 0.17, -0.08, 0.22);
    }
    put(head, box(0.12, 0.03, 0.04), own('#7a2a2a', 0.8), 0, -0.12, 0.25);
    put(head, cyl(0.2, 0.22, 0.22, 10), black, 0, 0.26, 0);
    put(head, cyl(0.225, 0.225, 0.035, 10), gold, 0, 0.19, 0);

    // Legs hinge at the hips.
    const mkLeg = (x: number) => {
      const leg = new THREE.Group();
      leg.position.set(x, -0.2, 0);
      put(leg, cyl(0.09, 0.075, 0.6, 6), skin, 0, -0.3, 0);
      put(leg, box(0.17, 0.08, 0.28), black, 0, -0.64, 0.05);
      pivot.add(leg);
      return leg;
    };
    const legs: [THREE.Group, THREE.Group] = [mkLeg(-0.14), mkLeg(0.14)];

    // Shoulder anchors + sleeves; the arms themselves are drawn in world space between anchor and hand.
    const mkShoulder = (x: number) => {
      const s = new THREE.Object3D();
      s.position.set(x, 0.55, 0);
      pivot.add(s);
      put(pivot, ico(0.13, 0), shirt, x, 0.55, 0);
      return s;
    };
    const shoulders: [THREE.Object3D, THREE.Object3D] = [mkShoulder(-0.36), mkShoulder(0.36)];
    pivot.position.y = BODY_CENTER_Y;

    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: CONFIG.colors.team[p.team], side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    this.scene.add(ring);

    const arms: [THREE.Mesh, THREE.Mesh] = [new THREE.Mesh(armGeo, skin), new THREE.Mesh(armGeo, skin)];
    const hands: [THREE.Mesh, THREE.Mesh] = [new THREE.Mesh(handGeo, skin), new THREE.Mesh(handGeo, skin)];
    const haloMat = new THREE.MeshBasicMaterial({ color: CONFIG.colors.team[p.team], transparent: true, opacity: 0.22, depthWrite: false });
    const halos: [THREE.Mesh, THREE.Mesh] = [new THREE.Mesh(haloGeo, haloMat), new THREE.Mesh(haloGeo, haloMat)];
    for (const m of [...arms, ...hands]) {
      m.castShadow = true;
      this.scene.add(m);
    }
    for (const h of halos) {
      h.visible = false;
      this.scene.add(h);
    }
    const label = makeLabel(p.name, p.color, 2.4, 0.6);
    this.scene.add(label, group);
    materials.push(ring.material as THREE.Material, haloMat, label.material);
    return {
      group,
      pivot,
      legs,
      head,
      shoulders,
      arms,
      hands,
      halos,
      label,
      ring,
      shirt,
      sampin,
      materials,
      labelKey: `${p.name}|${p.color}`,
      connected: true,
      pitch: 0,
      phase: 0,
      gy: 0,
      handsReady: false,
      shown: true,
    };
  }

  private syncPlayers(alpha: number, dt: number): void {
    const seen = new Set<number>();
    for (const p of this.world.players.values()) {
      seen.add(p.id);
      let v = this.players.get(p.id);
      if (!v) {
        v = this.makePlayerView(p);
        this.players.set(p.id, v);
      }
      // Chicken players steer a chicken during a round, so their human body is hidden.
      const show = !this.world.isPawn(p);
      if (show !== v.shown) {
        v.shown = show;
        v.group.visible = v.ring.visible = v.label.visible = show;
        for (const m of [...v.arms, ...v.hands]) m.visible = show;
        if (!show) for (const h of v.halos) h.visible = false;
      }
      if (!show) continue;
      // Team or colour may change in the lobby.
      v.shirt.color.set(p.color);
      v.sampin.color.set(CONFIG.colors.team[p.team]);
      (v.ring.material as THREE.MeshBasicMaterial).color.set(CONFIG.colors.team[p.team]);

      const x = lerp(p.px, p.x, alpha);
      const y = lerp(p.py, p.y, alpha);
      const z = lerp(p.pz, p.z, alpha);
      const yaw = lerpAngle(p.pyaw, p.yaw, alpha);
      v.gy = lerp(v.gy, groundY(x, z), 1 - Math.exp(-22 * dt));
      v.group.position.set(x, y + v.gy, z);
      v.group.rotation.y = yaw;

      const speed = Math.hypot(p.vx, p.vz);
      const run = p.state === 'run' || p.state === 'idle';
      const k = Math.min(1, speed / CONFIG.player.runSpeed);
      const down =
        (p.state === 'dive' || p.state === 'recover') && !(p.state === 'recover' && p.stateTime > CONFIG.player.recoverTime - 0.2);
      v.pitch = lerp(v.pitch, down ? DIVE_PITCH : run ? 0.16 * k : 0, 1 - Math.exp(-18 * dt));
      v.pivot.rotation.x = v.pitch;

      // Run cycle: legs scissor, body bobs, head bounces. Dive: legs trail behind.
      if (run) v.phase += speed * dt * 1.5;
      const swing = run ? Math.sin(v.phase) * 0.95 * k : 0;
      v.legs[0].rotation.x = down ? -0.35 : swing;
      v.legs[1].rotation.x = down ? -0.15 : -swing;
      v.legs[0].rotation.z = down ? 0.12 : 0;
      v.legs[1].rotation.z = down ? -0.12 : 0;
      const bob = run ? Math.abs(Math.sin(v.phase)) * 0.07 * k : 0;
      const lying = v.pitch / DIVE_PITCH;
      v.pivot.position.y = lerp(BODY_CENTER_Y, LYING_CENTER_Y, lying) + bob;
      v.head.rotation.x = run ? -v.pitch * 0.6 + Math.sin(v.phase * 2) * 0.04 * k : -0.6 * lying;

      // Hands: the exact spheres the simulation uses for catching (lightly smoothed at pose changes).
      const target = handPositions({ x, y: y + v.gy, z, yaw, state: p.state });
      const sm = 1 - Math.exp(-45 * dt);
      target.forEach((t, i) => {
        const h = v.hands[i];
        if (!v.handsReady) h.position.set(t.x, t.y, t.z);
        else h.position.lerp(tmpA.set(t.x, t.y, t.z), sm);
        v.halos[i].position.copy(h.position);
        v.halos[i].visible = handsActive(p);
      });
      v.handsReady = true;

      // Arms: stretch a cylinder from each shoulder to its hand.
      v.group.updateMatrixWorld(true);
      v.arms.forEach((arm, i) => {
        v.shoulders[i].getWorldPosition(tmpA);
        tmpB.copy(v.hands[i].position).sub(tmpA);
        const len = tmpB.length();
        arm.position.copy(tmpA).addScaledVector(tmpB, 0.5);
        arm.scale.set(1, Math.max(0.01, len), 1);
        arm.quaternion.setFromUnitVectors(UP, tmpB.normalize());
      });

      v.ring.position.set(x, v.gy + 0.04, z);
      v.label.position.set(x, y + v.gy + 2.7, z);

      // Wading / sliding through mud and water kicks up spray.
      if (p.connected && p.y < 0.05) this.fx.wade(`p${p.id}`, x, z, terrainAt(x, z), speed, dt);

      const labelKey = `${p.name}|${p.color}`;
      if (labelKey !== v.labelKey) {
        v.labelKey = labelKey;
        this.scene.remove(v.label);
        v.label.material.map?.dispose();
        v.label.material.dispose();
        v.materials.pop();
        v.label = makeLabel(p.name, p.color, 2.4, 0.6);
        v.materials.push(v.label.material);
        this.scene.add(v.label);
        v.connected = !p.connected; // force the fade state to be re-applied
      }
      if (v.connected !== p.connected) {
        v.connected = p.connected; // disconnected players fade out
        for (const m of v.materials) {
          if (m instanceof THREE.MeshBasicMaterial && m.depthWrite === false) continue; // halo keeps its own opacity
          m.transparent = !p.connected || m instanceof THREE.SpriteMaterial;
          m.opacity = p.connected ? 1 : 0.35;
          m.needsUpdate = true;
        }
      }
    }

    for (const [id, v] of this.players) {
      if (seen.has(id)) continue;
      this.scene.remove(v.group, v.label, v.ring, ...v.arms, ...v.hands, ...v.halos);
      v.materials.forEach((m) => m.dispose());
      this.players.delete(id);
    }
  }

  // ---- ayam kampung ------------------------------------------------------------------

  private makeChickenView(c: Chicken): ChickenView {
    const look = CHICKEN_LOOKS[c.id % CHICKEN_LOOKS.length];
    const body = mat(look.body, 0.8);
    const wing = mat(look.wing, 0.8);
    const tail = mat(look.tail, 0.75);
    const red = mat('#e63946', 0.6);
    const orange = mat('#ff9f1c', 0.6);
    const black = mat('#15110e', 0.5);

    const group = new THREE.Group();
    const root = new THREE.Group();
    group.add(root);
    put(root, ico(0.3, 1), body, 0, 0.42, 0, 0, 0, 0, 0.95, 0.88, 1.25);

    const head = new THREE.Group();
    head.position.set(0, 0.74, 0.3);
    root.add(head);
    put(head, ico(0.17, 1), body, 0, 0, 0);
    put(head, cone(0.055, 0.15, 4), orange, 0, -0.02, 0.2, Math.PI / 2, 0, 0);
    for (const s of [-1, 1]) put(head, ico(0.032, 0), black, s * 0.1, 0.05, 0.1);
    put(head, ico(0.07, 0), red, 0, 0.17, 0.0, 0, 0, 0, 0.5, 1, 1.4);
    put(head, ico(0.06, 0), red, 0, 0.14, -0.07, 0, 0, 0, 0.5, 1, 1);
    put(head, ico(0.05, 0), red, 0, -0.14, 0.12, 0, 0, 0, 0.6, 1.2, 0.6);

    // Fan of tail feathers.
    for (let i = -1; i <= 1; i++) put(root, cone(0.07, 0.42, 4), tail, i * 0.1, 0.62, -0.4, -0.8, 0, i * 0.45);

    const mkWing = (s: number) => {
      const w = new THREE.Group();
      w.position.set(s * 0.27, 0.5, 0);
      put(w, ico(0.2, 0), wing, s * 0.05, -0.04, -0.02, 0, 0, 0, 0.35, 0.9, 1.35);
      root.add(w);
      return w;
    };
    const wings: [THREE.Group, THREE.Group] = [mkWing(-1), mkWing(1)];

    const mkLeg = (x: number) => {
      const l = new THREE.Group();
      l.position.set(x, 0.26, 0);
      put(l, cyl(0.025, 0.025, 0.26, 4), orange, 0, -0.13, 0);
      put(l, box(0.1, 0.03, 0.15), orange, 0, -0.26, 0.04);
      group.add(l);
      return l;
    };
    const legs: [THREE.Group, THREE.Group] = [mkLeg(-0.1), mkLeg(0.1)];

    this.scene.add(group);
    return { group, body: root, head, wings, legs, phase: c.id * 1.7, gy: 0, ring: null, tag: null, tagKey: '' };
  }

  private syncChickens(alpha: number, dt: number, time: number): void {
    const live = new Set(this.world.chickens);
    for (const c of this.world.chickens) {
      let v = this.chickens.get(c);
      if (!v) {
        v = this.makeChickenView(c);
        this.chickens.set(c, v);
      }
      const x = lerp(c.px, c.x, alpha);
      const y = lerp(c.py, c.y, alpha);
      const z = lerp(c.pz, c.z, alpha);
      v.gy = lerp(v.gy, groundY(x, z), 1 - Math.exp(-22 * dt));
      v.group.position.set(x, y + v.gy, z);
      v.group.rotation.y = lerpAngle(c.pyaw, c.yaw, alpha);

      const speed = Math.hypot(c.vx, c.vz);
      let roll = 0;
      let bob = 0;
      let flap = 0.08;
      let legSwing = 0;
      let peck = 0;
      if (c.state === 'free') {
        const airborne = c.y > 0.05;
        if (speed > 0.5) {
          v.phase += speed * dt * 3.2;
          legSwing = airborne ? 0.6 : Math.sin(v.phase) * 1.1;
          bob = airborne ? 0 : Math.abs(Math.sin(v.phase)) * 0.06;
          roll = Math.sin(v.phase) * 0.1;
          flap = speed > 3 ? 0.5 + Math.sin(time * 30 + c.id) * 0.35 : 0.1;
        } else {
          peck = Math.max(0, Math.sin(time * 3 + c.id * 2)) * 0.5;
        }
        if (airborne) flap = 0.9 + Math.sin(time * 34 + c.id) * 0.5;
        this.fx.wade(`c${c.id}`, x, z, terrainAt(x, z), speed * 0.8, dt);
      } else if (c.state === 'carried') {
        flap = 0.8 + Math.sin(time * 28 + c.id) * 0.6;
        roll = Math.sin(time * 25 + c.id) * 0.25;
        legSwing = Math.sin(time * 22 + c.id) * 0.8;
      } else {
        bob = Math.max(0, Math.sin(time * 4 + c.id * 2.3)) * 0.1;
        peck = Math.max(0, Math.sin(time * 2.4 + c.id * 1.3)) * 0.6;
      }
      v.body.rotation.z = roll;
      v.body.position.y = bob;
      v.head.rotation.x = peck;
      v.head.position.z = 0.3 + (speed > 0.5 ? Math.sin(v.phase * 2) * 0.03 : 0);
      v.wings[0].rotation.z = -flap;
      v.wings[1].rotation.z = flap;
      v.legs[0].rotation.x = legSwing;
      v.legs[1].rotation.x = -legSwing;
      this.syncTag(c, v, x, y + v.gy, z, time);
    }
    for (const [c, v] of this.chickens) {
      if (live.has(c)) continue;
      this.scene.remove(v.group);
      this.clearTag(v);
      this.chickens.delete(c);
    }
  }

  /** A ring and name tag mark the chickens that players are steering. */
  private syncTag(c: Chicken, v: ChickenView, x: number, y: number, z: number, time: number): void {
    const owner = c.controller !== null && c.state !== 'caged' ? this.world.players.get(c.controller) : undefined;
    if (!owner) {
      this.clearTag(v);
      return;
    }
    if (!v.ring) {
      v.ring = new THREE.Mesh(chickenRingGeo, new THREE.MeshBasicMaterial({ color: owner.color, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
      v.ring.rotation.x = -Math.PI / 2;
      this.scene.add(v.ring);
    }
    (v.ring.material as THREE.MeshBasicMaterial).color.set(owner.color);
    v.ring.visible = c.state === 'free';
    v.ring.position.set(x, y - c.y + 0.05, z);
    v.ring.scale.setScalar(1 + Math.sin(time * 6) * 0.07);

    const key = `${owner.name}|${owner.color}`;
    if (key !== v.tagKey) {
      this.clearTag(v, false);
      v.tagKey = key;
      v.tag = makeLabel(owner.name, owner.color, 2.2, 0.55);
      this.scene.add(v.tag);
    }
    v.tag!.position.set(x, y + 1.35, z);
  }

  private clearTag(v: ChickenView, ring = true): void {
    if (v.tag) {
      this.scene.remove(v.tag);
      v.tag.material.map?.dispose();
      v.tag.material.dispose();
      v.tag = null;
      v.tagKey = '';
    }
    if (ring && v.ring) {
      this.scene.remove(v.ring);
      (v.ring.material as THREE.Material).dispose();
      v.ring = null;
    }
  }
}
