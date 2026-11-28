import * as THREE from 'three';
import { CONFIG } from './config';
import { handPositions, Player } from './player';
import type { Chicken } from './chicken';
import type { Cage } from './cage';
import type { World } from './world';

/** Pitch (radians) of a diving player's body: nearly horizontal, face-down. */
const DIVE_PITCH = 1.4;
const BODY_CENTER_Y = 0.9;
const LYING_CENTER_Y = 0.42;

const tmp = new THREE.Vector3();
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
  hands: [THREE.Mesh, THREE.Mesh];
  label: THREE.Sprite;
  ring: THREE.Mesh;
  body: THREE.Mesh;
  /** Every material of this player, for fading when disconnected. */
  materials: THREE.Material[];
  labelKey: string;
  connected: boolean;
  pitch: number;
  handsReady: boolean;
}

interface ChickenView {
  group: THREE.Group;
  body: THREE.Group;
}

/** Three.js scene made of simple mock models: capsules, spheres and boxes. */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
  private readonly players = new Map<number, PlayerView>();
  private readonly chickens = new Map<Chicken, ChickenView>();
  private readonly cageGroups: THREE.Group[] = [];
  private time = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly world: World,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#9ed8ff');
    this.buildArena();
    for (const cage of world.cages) this.buildCage(cage);

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // Fit the whole arena in view at a fixed tilt, whatever the screen shape.
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const { halfW, halfD } = CONFIG.arena;
    const dW = (halfW + 2.5) / Math.tan(hHalf);
    const dH = (halfD + 5) / Math.tan(vHalf);
    const dist = Math.max(dW, dH) * 1.02;
    const tilt = THREE.MathUtils.degToRad(52);
    this.camera.position.set(0, Math.sin(tilt) * dist, Math.cos(tilt) * dist);
    this.camera.lookAt(0, 0, 0.5);
    this.camera.updateProjectionMatrix();
  }

  /** alpha = fraction of the way from the previous to the current simulation tick. */
  render(alpha: number, dt: number): void {
    this.time += dt;
    this.syncPlayers(alpha, dt);
    this.syncChickens(alpha);
    this.renderer.render(this.scene, this.camera);
  }

  // ---- static scenery ------------------------------------------------------

  private buildArena(): void {
    const { halfW, halfD } = CONFIG.arena;

    const hemi = new THREE.HemisphereLight('#ffffff', '#6b8f5a', 1.0);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff4d6', 2.0);
    sun.position.set(-12, 30, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -halfW - 4;
    sc.right = halfW + 4;
    sc.top = halfD + 6;
    sc.bottom = -halfD - 6;
    sc.near = 1;
    sc.far = 80;
    this.scene.add(sun);

    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshLambertMaterial({ color: '#5f8a4d' }),
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.02;
    outer.receiveShadow = true;
    this.scene.add(outer);

    // Two slightly tinted halves so each team's side reads at a glance.
    for (const team of [0, 1] as const) {
      const half = new THREE.Mesh(
        new THREE.PlaneGeometry(halfW, halfD * 2),
        new THREE.MeshLambertMaterial({ color: team === 0 ? '#7fb66a' : '#74ae78' }),
      );
      half.rotation.x = -Math.PI / 2;
      half.position.x = (team === 0 ? -1 : 1) * (halfW / 2);
      half.receiveShadow = true;
      this.scene.add(half);
    }

    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(0.15, halfD * 2),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6 }),
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.01;
    this.scene.add(line);

    // Perimeter fence.
    const fenceMat = new THREE.MeshLambertMaterial({ color: '#8a5a33' });
    const fence = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.7, d), fenceMat);
      m.position.set(x, 0.35, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
    };
    fence(halfW * 2 + 0.6, 0.3, 0, -halfD - 0.15);
    fence(halfW * 2 + 0.6, 0.3, 0, halfD + 0.15);
    fence(0.3, halfD * 2, -halfW - 0.15, 0);
    fence(0.3, halfD * 2, halfW + 0.15, 0);
  }

  private buildCage(cage: Cage): void {
    const color = new THREE.Color(CONFIG.colors.team[cage.team]);
    const g = new THREE.Group();
    g.position.set(cage.x, 0, cage.z);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(cage.halfW * 2, cage.halfD * 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.02;
    g.add(floor);

    const h = 1.6;
    const box = new THREE.BoxGeometry(cage.halfW * 2, h, cage.halfD * 2);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: color.clone().multiplyScalar(0.8) }),
    );
    edges.position.y = h / 2;
    g.add(edges);

    // Vertical bars along the long sides, so it reads as a cage.
    const barMat = new THREE.MeshLambertMaterial({ color: color.clone().multiplyScalar(0.9) });
    const bars = 8;
    for (let i = 0; i <= bars; i++) {
      const z = -cage.halfD + (i / bars) * cage.halfD * 2;
      for (const x of [-cage.halfW, cage.halfW]) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, h, 6), barMat);
        bar.position.set(x, h / 2, z);
        bar.castShadow = true;
        g.add(bar);
      }
    }
    const sign = makeLabel(`${CONFIG.colors.teamNames[cage.team]} cage`, CONFIG.colors.team[cage.team], 3.6, 0.9);
    sign.position.set(0, h + 0.9, 0);
    g.add(sign);

    this.scene.add(g);
    this.cageGroups.push(g);
  }

  // ---- players ---------------------------------------------------------------

  private makePlayerView(p: Player): PlayerView {
    const group = new THREE.Group();
    const pivot = new THREE.Group();
    group.add(pivot);

    const mat = new THREE.MeshLambertMaterial({ color: p.color });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 0.9, 4, 12), mat);
    body.castShadow = true;
    pivot.add(body);

    // A little "face" box marks the front of the capsule.
    const face = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.18, 0.14),
      new THREE.MeshLambertMaterial({ color: '#fff3d1' }),
    );
    face.position.set(0, 0.5, 0.38);
    pivot.add(face);

    // Team ring on the floor (does not tilt with the body).
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.8, 24),
      new THREE.MeshBasicMaterial({ color: CONFIG.colors.team[p.team], side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    group.add(ring);

    const handGeo = new THREE.SphereGeometry(CONFIG.player.handRadius, 14, 10);
    const handMat = new THREE.MeshLambertMaterial({ color: '#ffd9a8' });
    const hands: [THREE.Mesh, THREE.Mesh] = [new THREE.Mesh(handGeo, handMat), new THREE.Mesh(handGeo, handMat)];
    for (const h of hands) {
      h.castShadow = true;
      this.scene.add(h); // hands live in world space: they are positioned from the collision data
    }

    const label = makeLabel(p.name, p.color, 2.4, 0.6);
    this.scene.add(label);
    this.scene.add(group);
    const materials = [mat, face.material as THREE.Material, ring.material as THREE.Material, handMat, label.material];
    return {
      group,
      pivot,
      hands,
      label,
      ring,
      body,
      materials,
      labelKey: `${p.name}|${p.color}`,
      connected: true,
      pitch: 0,
      handsReady: false,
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
      // Team or colour may change in the lobby.
      (v.body.material as THREE.MeshLambertMaterial).color.set(p.color);
      (v.ring.material as THREE.MeshBasicMaterial).color.set(CONFIG.colors.team[p.team]);

      const x = lerp(p.px, p.x, alpha);
      const y = lerp(p.py, p.y, alpha);
      const z = lerp(p.pz, p.z, alpha);
      const yaw = lerpAngle(p.pyaw, p.yaw, alpha);
      v.group.position.set(x, y, z);
      v.group.rotation.y = yaw;

      const down =
        (p.state === 'dive' || p.state === 'recover') && !(p.state === 'recover' && p.stateTime > CONFIG.player.recoverTime - 0.2);
      v.pitch = lerp(v.pitch, down ? DIVE_PITCH : 0, 1 - Math.exp(-18 * dt));
      v.pivot.rotation.x = v.pitch;
      v.pivot.position.y = lerp(BODY_CENTER_Y, LYING_CENTER_Y, v.pitch / DIVE_PITCH);

      // Hands: the exact spheres the simulation uses for catching (lightly smoothed at pose changes).
      const target = handPositions({ x, y, z, yaw, state: p.state });
      const k = 1 - Math.exp(-45 * dt);
      target.forEach((t, i) => {
        const h = v.hands[i];
        if (!v.handsReady) h.position.set(t.x, t.y, t.z);
        else h.position.lerp(tmp.set(t.x, t.y, t.z), k);
      });
      v.handsReady = true;

      v.label.position.set(x, y + 2.7, z);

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
          m.transparent = !p.connected || m instanceof THREE.SpriteMaterial;
          m.opacity = p.connected ? 1 : 0.35;
        }
      }
    }

    for (const [id, v] of this.players) {
      if (seen.has(id)) continue;
      this.scene.remove(v.group, v.label, v.hands[0], v.hands[1]);
      this.players.delete(id);
    }
  }

  // ---- chickens --------------------------------------------------------------

  private makeChickenView(): ChickenView {
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);
    const white = new THREE.MeshLambertMaterial({ color: '#fffaf0' });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.8), white);
    torso.position.y = 0.38;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), white);
    head.position.set(0, 0.78, 0.4);
    const beak = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.16), new THREE.MeshLambertMaterial({ color: '#ff9f1c' }));
    beak.position.set(0, 0.75, 0.62);
    const comb = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.2), new THREE.MeshLambertMaterial({ color: '#e63946' }));
    comb.position.set(0, 0.99, 0.4);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.12), white);
    tail.position.set(0, 0.55, -0.45);
    tail.rotation.x = -0.5;
    for (const m of [torso, head, beak, comb, tail]) {
      m.castShadow = true;
      body.add(m);
    }
    this.scene.add(group);
    return { group, body };
  }

  private syncChickens(alpha: number): void {
    const live = new Set(this.world.chickens);
    for (const c of this.world.chickens) {
      let v = this.chickens.get(c);
      if (!v) {
        v = this.makeChickenView();
        this.chickens.set(c, v);
      }
      const x = lerp(c.px, c.x, alpha);
      const y = lerp(c.py, c.y, alpha);
      const z = lerp(c.pz, c.z, alpha);
      v.group.position.set(x, y, z);
      v.group.rotation.y = lerpAngle(c.pyaw, c.yaw, alpha);

      // Cosmetic motion only: running wobble, carried flapping, idle hops inside the cage.
      const speed = Math.hypot(c.vx, c.vz);
      let wobble = 0;
      let bob = 0;
      if (c.state === 'free') wobble = speed > 0.5 ? Math.sin(this.time * 18 + c.id) * 0.18 : 0;
      else if (c.state === 'carried') wobble = Math.sin(this.time * 25 + c.id) * 0.35;
      else bob = Math.max(0, Math.sin(this.time * 4 + c.id * 2.3)) * 0.12;
      v.body.rotation.z = wobble;
      v.body.position.y = bob;
    }
    for (const [c, v] of this.chickens) {
      if (live.has(c)) continue;
      this.scene.remove(v.group);
      this.chickens.delete(c);
    }
  }
}

function makeLabel(text: string, color: string, w: number, h: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.round(512 * (h / w));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  const r = canvas.height / 2;
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, r);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(canvas.height * 0.55)}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, canvas.width / 2 + r * 0.4, canvas.height / 2 + 2, canvas.width - r * 2.4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sprite.scale.set(w, h, 1);
  sprite.renderOrder = 10;
  return sprite;
}
