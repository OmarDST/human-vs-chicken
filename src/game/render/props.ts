import * as THREE from 'three';
import type { Prop } from '../map';
import { between, box, cone, cyl, hash, ico, put, span } from './geo';
import { C, lampGlow, mat } from './materials';
import { WATER_Y } from './terrain';

/** Things that move: updated every frame, not baked. */
export interface Animated {
  update(t: number): void;
}

/** Flat blade (leaf / frond segment) from a to b with a horizontal width axis. */
function blade(parent: THREE.Object3D, material: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, width: number, thick = 0.04): void {
  const f = new THREE.Vector3().subVectors(b, a);
  const len = f.length();
  f.normalize();
  const r = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), f);
  if (r.lengthSq() < 1e-6) r.set(1, 0, 0);
  r.normalize();
  const u = new THREE.Vector3().crossVectors(f, r);
  const m = put(parent, box(width, thick, len), material, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, f));
}

function palm(interactive: boolean): THREE.Group {
  const g = new THREE.Group();
  const trunk = mat(C.trunk, 0.95);
  const ring = mat('#6f5334', 0.95);
  const leaf = mat(C.leaf, 0.7);
  const leafB = mat(C.leafDark, 0.7);
  let x = 0;
  let y = 0;
  const lean = 0.17;
  const segs = 8;
  const segH = 0.62;
  for (let i = 0; i < segs; i++) {
    const rb = 0.3 - i * 0.02;
    const nx = x + lean * Math.sin((i / segs) * 1.7) * 0.5;
    const ny = y + segH;
    between(g, i % 2 ? trunk : ring, new THREE.Vector3(x, y, 0), new THREE.Vector3(nx, ny, 0), rb, 6);
    x = nx;
    y = ny;
  }
  const top = new THREE.Vector3(x, y, 0);
  const fronds = 9;
  for (let k = 0; k < fronds; k++) {
    const phi = (k / fronds) * Math.PI * 2 + hash(k) * 0.3;
    let p = top.clone();
    let pitch = 0.55 + hash(k + 3) * 0.2;
    for (let s = 0; s < 3; s++) {
      const dir = new THREE.Vector3(Math.cos(phi) * Math.cos(pitch), Math.sin(pitch), Math.sin(phi) * Math.cos(pitch));
      const q = p.clone().addScaledVector(dir, 0.95);
      blade(g, (k + s) % 2 ? leaf : leafB, p, q, 0.5 - s * 0.14, 0.05);
      p = q;
      pitch -= 0.5;
    }
  }
  // Interactive palms keep their coconuts separate so they can drop off one by one.
  const nuts = new THREE.Group();
  const nut = mat('#5a4326', 0.8);
  for (let k = 0; k < 3; k++) put(interactive ? nuts : g, ico(0.16), nut, top.x + Math.cos(k * 2.1) * 0.22, top.y - 0.18, Math.sin(k * 2.1) * 0.22);
  g.userData.nuts = nuts;
  return g;
}

function banana(): THREE.Group {
  const g = new THREE.Group();
  put(g, cyl(0.17, 0.24, 1.3, 6), mat('#7cae54', 0.85), 0, 0.65, 0);
  const leaf = mat('#5cb64a', 0.7);
  const leafB = mat('#3f9a3c', 0.7);
  const top = new THREE.Vector3(0, 1.3, 0);
  for (let k = 0; k < 7; k++) {
    const phi = (k / 7) * Math.PI * 2;
    const dir1 = new THREE.Vector3(Math.cos(phi) * 0.8, 0.7, Math.sin(phi) * 0.8).normalize();
    const mid = top.clone().addScaledVector(dir1, 0.9);
    const dir2 = new THREE.Vector3(Math.cos(phi), -0.15, Math.sin(phi)).normalize();
    const end = mid.clone().addScaledVector(dir2, 0.9);
    blade(g, k % 2 ? leaf : leafB, top, mid, 0.55, 0.04);
    blade(g, k % 2 ? leafB : leaf, mid, end, 0.5, 0.04);
  }
  put(g, cone(0.12, 0.35, 5), mat('#7a2a5c', 0.6), 0.28, 1.0, 0, 0, 0, Math.PI);
  for (let i = 0; i < 6; i++) put(g, cyl(0.04, 0.04, 0.26, 4), mat('#b6d34a', 0.7), 0.25 + (i % 3) * 0.06, 1.18 - Math.floor(i / 3) * 0.1, (i - 3) * 0.04, 0, 0, 0.3);
  return g;
}

function jar(): THREE.Group {
  const g = new THREE.Group();
  const pts = [
    [0.001, 0], [0.26, 0], [0.38, 0.2], [0.43, 0.46], [0.36, 0.7], [0.22, 0.8], [0.26, 0.88], [0.001, 0.88],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 8), mat('#8d4a22', 0.35, 0.05, { side: THREE.DoubleSide }));
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  put(g, cyl(0.41, 0.43, 0.04, 8), mat('#e0b25a', 0.5, 0.2), 0, 0.5, 0); // gold band
  put(g, cone(0.3, 0.2, 8), mat('#6a3516', 0.5), 0, 0.98, 0);
  return g;
}

function woodpile(): THREE.Group {
  const g = new THREE.Group();
  const logs = [mat('#8a5a33', 0.95), mat('#a06d3f', 0.95), mat('#76492a', 0.95)];
  const rows = [5, 4, 3];
  rows.forEach((n, r) => {
    for (let i = 0; i < n; i++) {
      put(g, cyl(0.12, 0.12, 1.5, 6), logs[(i + r) % 3], 0, 0.12 + r * 0.21, (i - (n - 1) / 2) * 0.25 * 0.9, 0, 0, Math.PI / 2);
    }
  });
  return g;
}

function crate(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat('#b98a52', 0.9);
  const dark = mat('#7a5530', 0.9);
  put(g, box(0.9, 0.9, 0.9), wood, 0, 0.45, 0);
  for (const y of [0.05, 0.85]) span(g, dark, -0.46, y - 0.05, -0.46, 0.46, y + 0.05, 0.46);
  for (const x of [-0.43, 0.43]) for (const z of [-0.43, 0.43]) span(g, dark, x - 0.05, 0, z - 0.05, x + 0.05, 0.9, z + 0.05);
  return g;
}

function clothesline(len: number, interactive: boolean): THREE.Group {
  const g = new THREE.Group();
  const pole = mat(C.bambooDark, 0.9);
  const rope = mat(C.rope, 1);
  for (const s of [-1, 1]) put(g, cyl(0.07, 0.09, 2.5, 5), pole, (s * len) / 2, 1.25, 0);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector3(-len / 2 + (i / 6) * len, 2.35 - Math.sin((i / 6) * Math.PI) * 0.18, 0));
  for (let i = 0; i < 6; i++) between(g, rope, pts[i], pts[i + 1], 0.015, 3);
  const colors = ['#d94f6a', '#3b82c4', '#e8c43a', '#4aa86a', '#f4eee0'];
  // Each shirt hangs from its own pivot on the rope so it can swing.
  const shirts: THREE.Group[] = [];
  for (let i = 0; i < 5; i++) {
    const x = -len / 2 + 0.5 + i * ((len - 1) / 4);
    const hgt = i % 2 ? 0.9 : 0.65;
    const top = 2.18 - Math.sin(((x + len / 2) / len) * Math.PI) * 0.18;
    const pivot = new THREE.Group();
    pivot.position.set(x, top, 0);
    put(pivot, box(0.5, hgt, 0.03), mat(colors[i], 0.95, 0, { side: THREE.DoubleSide }), 0, -hgt / 2, 0, 0, 0, (i - 2) * 0.03);
    if (i % 2 === 0) put(pivot, box(0.5, 0.08, 0.035), mat('#ffffff', 0.9), 0, -hgt * 0.5 - 0.13, 0);
    shirts.push(pivot);
    if (!interactive) g.add(pivot);
  }
  g.userData.shirts = shirts;
  return g;
}

function fishRack(): THREE.Group {
  const g = new THREE.Group();
  const bamboo = mat(C.bamboo, 0.8);
  for (const s of [-1, 1]) {
    put(g, cyl(0.05, 0.05, 1.6, 5), bamboo, s * 1.0, 0.75, 0.3, 0.35, 0, 0);
    put(g, cyl(0.05, 0.05, 1.6, 5), bamboo, s * 1.0, 0.75, -0.3, -0.35, 0, 0);
  }
  put(g, cyl(0.05, 0.05, 2.3, 5), bamboo, 0, 1.4, 0, 0, 0, Math.PI / 2);
  put(g, cyl(0.04, 0.04, 2.3, 5), bamboo, 0, 0.7, 0, 0, 0, Math.PI / 2);
  const fish = mat('#cfd9de', 0.35, 0.4);
  for (let i = 0; i < 9; i++) {
    const x = -0.95 + i * 0.24;
    const y = i % 2 ? 1.05 : 0.95;
    put(g, ico(0.12), fish, x, y, 0, 0, 0, 0, 0.45, 1.2, 0.18);
    put(g, cyl(0.004, 0.004, 0.35, 3), mat(C.rope, 1), x, 1.28, 0);
  }
  return g;
}

function lamp(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(C.woodDark, 0.9);
  put(g, cyl(0.08, 0.11, 2.6, 6), wood, 0, 1.3, 0);
  put(g, box(0.5, 0.06, 0.06), wood, 0.2, 2.45, 0);
  put(g, cyl(0.12, 0.14, 0.32, 6), lampGlow, 0.4, 2.25, 0);
  put(g, cone(0.17, 0.16, 6), mat('#3b2a1c', 0.8), 0.4, 2.49, 0);
  return g;
}

function fence(len: number): THREE.Group {
  const g = new THREE.Group();
  const post = mat(C.bambooDark, 0.85);
  const rail = mat(C.bamboo, 0.85);
  const n = Math.max(2, Math.round(len / 0.9));
  for (let i = 0; i <= n; i++) put(g, cyl(0.06, 0.06, 1.0, 5), post, -len / 2 + (i / n) * len, 0.5, 0);
  for (const y of [0.35, 0.75]) put(g, cyl(0.04, 0.04, len, 5), rail, 0, y, 0.05, 0, 0, Math.PI / 2);
  return g;
}

function bunting(len: number): THREE.Group {
  const g = new THREE.Group();
  const rope = mat(C.rope, 1);
  const colors = [C.red, C.yellow, '#ffffff', '#2f7fd0', '#3da45a'];
  const pts: THREE.Vector3[] = [];
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    pts.push(new THREE.Vector3(-len / 2 + t * len, 2.45 - Math.sin(t * Math.PI) * 0.35, 0));
  }
  for (let i = 0; i < N; i++) between(g, rope, pts[i], pts[i + 1], 0.012, 3);
  const tri = new THREE.CircleGeometry(0.17, 3);
  for (let i = 1; i < N; i++) put(g, tri, mat(colors[i % colors.length], 0.9, 0, { side: THREE.DoubleSide }), pts[i].x, pts[i].y - 0.14, 0, 0, 0, Math.PI);
  return g;
}

function bruneiFlagTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 300;
  c.height = 180;
  const x = c.getContext('2d')!;
  x.fillStyle = '#f7d917';
  x.fillRect(0, 0, 300, 180);
  x.save();
  x.beginPath();
  x.rect(0, 0, 300, 180);
  x.clip();
  x.translate(150, 90);
  x.rotate(0.55);
  x.fillStyle = '#ffffff';
  x.fillRect(-300, -52, 600, 62);
  x.fillStyle = '#1b1b1b';
  x.fillRect(-300, 12, 600, 30);
  x.restore();
  x.fillStyle = '#cf1126';
  x.beginPath();
  x.arc(150, 90, 30, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = '#f7d917';
  x.beginPath();
  x.arc(150, 96, 14, Math.PI, 0);
  x.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function flagpole(): { group: THREE.Group; anim: Animated } {
  const g = new THREE.Group();
  put(g, cyl(0.05, 0.09, 5.4, 6), mat('#e8e2d2', 0.5, 0.2), 0, 2.7, 0);
  put(g, ico(0.12), mat('#e6b94a', 0.3, 0.9), 0, 5.5, 0);
  const geo = new THREE.PlaneGeometry(1.6, 0.96, 8, 4);
  const base = (geo.attributes.position.array as Float32Array).slice();
  const flag = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: bruneiFlagTexture(), side: THREE.DoubleSide, roughness: 0.9 }));
  flag.position.set(0.85, 4.85, 0);
  flag.castShadow = true;
  g.add(flag);
  return {
    group: g,
    anim: {
      update(t) {
        const p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = base[i * 3] + 0.8; // 0 at the pole, 1.6 at the tip
          p.setZ(i, Math.sin(x * 3.2 - t * 4.5) * 0.09 * x);
        }
        p.needsUpdate = true;
        geo.computeVertexNormals();
      },
    },
  };
}

/** A small perahu / water taxi, bobbing on the river. */
export function boat(): { group: THREE.Group; anim: Animated } {
  const g = new THREE.Group();
  const hullMat = mat('#f1ead8', 0.55, 0, { side: THREE.DoubleSide });
  const hull = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), hullMat);
  hull.scale.set(2.6, 0.55, 0.85);
  hull.position.y = 0.25;
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);
  // coloured gunwale stripe
  put(g, new THREE.TorusGeometry(1, 0.035, 4, 24).rotateX(Math.PI / 2), mat('#2a8aa6', 0.5), 0, 0.25, 0, 0, 0, 0, 2.6, 0.85, 0.85);
  for (const x of [-0.8, 0.2, 1.1]) put(g, box(0.12, 0.05, 1.3), mat(C.woodLight, 0.9), x, 0.3, 0);
  // canopy
  const pole = mat(C.woodDark, 0.9);
  for (const x of [-0.7, 0.9]) for (const z of [-0.5, 0.5]) put(g, cyl(0.03, 0.03, 1.2, 4), pole, x, 0.85, z);
  put(g, box(1.9, 0.06, 1.4), mat('#e8a33a', 0.7), 0.1, 1.5, 0);
  put(g, box(1.9, 0.08, 0.1), mat('#cf4a3a', 0.7), 0.1, 1.48, 0.7);
  // outboard
  put(g, box(0.25, 0.4, 0.2), mat('#c9362f', 0.5, 0.2), -2.5, 0.5, 0);
  put(g, cyl(0.03, 0.03, 0.7, 4), mat('#222', 0.6, 0.4), -2.55, 0.1, 0);
  return {
    group: g,
    anim: {
      update(t) {
        g.position.y = WATER_Y - 0.02 + Math.sin(t * 1.4) * 0.03;
        g.rotation.z = Math.sin(t * 1.1) * 0.025;
        g.rotation.x = Math.sin(t * 0.9 + 1) * 0.02;
      },
    },
  };
}

/** Builds one prop at its map position. Animated props are returned through `animated`. */
export function buildProp(p: Prop, animated: Animated[], interactive = false): THREE.Group {
  let g: THREE.Group;
  switch (p.kind) {
    case 'palm':
      g = palm(interactive);
      break;
    case 'banana':
      g = banana();
      break;
    case 'jar':
      g = jar();
      break;
    case 'woodpile':
      g = woodpile();
      break;
    case 'crate':
      g = crate();
      break;
    case 'clothesline':
      g = clothesline(p.len ?? 4, interactive);
      break;
    case 'fishrack':
      g = fishRack();
      break;
    case 'lamp':
      g = lamp();
      break;
    case 'fence':
      g = fence(p.len ?? 4);
      break;
    case 'bunting':
      g = bunting(p.len ?? 4);
      break;
    case 'flagpole': {
      const f = flagpole();
      animated.push(f.anim);
      g = f.group;
      break;
    }
    case 'boat': {
      const b = boat();
      animated.push(b.anim);
      g = b.group;
      break;
    }
  }
  g.position.set(p.x, 0, p.z);
  g.rotation.y = p.rot ?? 0;
  g.scale.setScalar((p.scale ?? 1) * (p.kind === 'palm' ? 0.72 : 1));
  return g;
}
