import * as THREE from 'three';
import { CONFIG } from '../config';
import { blockedAt, terrainAt, terrainHeight, type Terrain } from '../map';
import { makeCages, insideCage } from '../cage';
import { cone, hash, ico } from './geo';
import { mat } from './materials';

/** Extent of the detailed ground mesh; a huge plane beyond it hides the horizon. */
export const GROUND = { x0: -40, x1: 40, z0: -32, z1: 26 };

/** Visual height of the water surface (wading characters sink to terrainHeight('water') = -0.16). */
export const WATER_Y = -0.03;

const h = (x: number, z: number) => terrainHeight(terrainAt(x, z));

/** Smoothed ground height under a character (includes boardwalk planks, mud dip, water bed). */
export function groundY(x: number, z: number): number {
  const e = 0.3;
  return (h(x, z) * 2 + h(x + e, z) + h(x - e, z) + h(x, z + e) + h(x, z - e)) / 6;
}

function vnoise(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash(xi * 57 + zi * 131);
  const b = hash((xi + 1) * 57 + zi * 131);
  const c = hash(xi * 57 + (zi + 1) * 131);
  const d = hash((xi + 1) * 57 + (zi + 1) * 131);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const GRASS_A = rgb('#6db851');
const GRASS_B = rgb('#58a443');
const GRASS_Y = rgb('#8cc25a');
const GRASS_FAR = rgb('#4d9444');
const PATH_A = rgb('#d0a972');
const PATH_B = rgb('#bd9560');
const MUD_A = rgb('#6d4b2e');
const MUD_B = rgb('#583b24');
const BANK = rgb('#b3a368');
const BED_DEEP = rgb('#1f7389');
const BED_SHALLOW = rgb('#4fb0aa');

const T_GRASS = 0;
const T_PATH = 1;
const T_MUD = 2;
const T_WATER = 3;
const typeIndex = (t: Terrain) => (t === 'path' ? T_PATH : t === 'mud' ? T_MUD : t === 'water' || t === 'boardwalk' ? T_WATER : T_GRASS);

/** Paints the whole ground (grass / path / mud / water bed) into one texture from the map data. */
function paintGround(): THREE.CanvasTexture {
  const PPM = 10;
  const W = (GROUND.x1 - GROUND.x0) * PPM;
  const H = (GROUND.z1 - GROUND.z0) * PPM;
  const types = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    const z = GROUND.z0 + (j + 0.5) / PPM;
    for (let i = 0; i < W; i++) {
      const x = GROUND.x0 + (i + 0.5) / PPM;
      types[j * W + i] = typeIndex(terrainAt(x, z, true));
    }
  }
  const at = (i: number, j: number) => types[Math.max(0, Math.min(H - 1, j)) * W + Math.max(0, Math.min(W - 1, i))];
  const near = (i: number, j: number, d: number, pred: (t: number) => boolean) =>
    pred(at(i + d, j)) || pred(at(i - d, j)) || pred(at(i, j + d)) || pred(at(i, j - d));

  const base = new Float32Array(W * H * 3);
  const { halfW, zMax: halfD } = CONFIG.arena;
  for (let j = 0; j < H; j++) {
    const z = GROUND.z0 + (j + 0.5) / PPM;
    for (let i = 0; i < W; i++) {
      const x = GROUND.x0 + (i + 0.5) / PPM;
      const t = types[j * W + i];
      const n = vnoise(x * 0.35, z * 0.35) * 0.6 + vnoise(x * 1.4, z * 1.4) * 0.4;
      // Faceted "low-poly" mosaic tint in 0.9 m cells.
      const cell = 0.94 + hash(Math.floor(x / 0.9) * 31 + Math.floor(z / 0.9) * 17) * 0.1;
      let c: [number, number, number];
      if (t === T_GRASS) {
        c = mix(GRASS_A, GRASS_B, n);
        c = mix(c, GRASS_Y, Math.max(0, vnoise(x * 0.12 + 9, z * 0.12) - 0.55) * 1.6);
        const out = Math.max(0, Math.max(Math.abs(x) - (halfW + 2), z - (halfD + 2)));
        c = mix(c, GRASS_FAR, Math.min(1, out / 6));
        if (near(i, j, 4, (q) => q === T_WATER)) c = mix(c, BANK, 0.85);
        else if (near(i, j, 3, (q) => q === T_MUD)) c = mix(c, MUD_B, 0.3);
      } else if (t === T_PATH) {
        c = mix(PATH_A, PATH_B, n);
        if (near(i, j, 3, (q) => q !== T_PATH)) c = mix(c, PATH_B, 0.55);
      } else if (t === T_MUD) {
        c = mix(MUD_A, MUD_B, n);
        if (near(i, j, 3, (q) => q !== T_MUD)) c = mix(c, MUD_B, 0.6);
      } else {
        c = near(i, j, 8, (q) => q !== T_WATER) ? mix(BED_SHALLOW, BED_DEEP, 0.2 + n * 0.2) : mix(BED_DEEP, BED_SHALLOW, n * 0.25);
      }
      const o = (j * W + i) * 3;
      base[o] = c[0] * cell;
      base[o + 1] = c[1] * cell;
      base[o + 2] = c[2] * cell;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  // 3x3 box blur softens the borders between ground types.
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = Math.max(0, Math.min(W - 1, i + di));
          const jj = Math.max(0, Math.min(H - 1, j + dj));
          const o = (jj * W + ii) * 3;
          r += base[o];
          g += base[o + 1];
          b += base[o + 2];
        }
      }
      const p = (j * W + i) * 4;
      img.data[p] = r / 9;
      img.data[p + 1] = g / 9;
      img.data[p + 2] = b / 9;
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Ground mesh: a 0.5 m grid whose height follows the map (water bed, mud dip), painted by one texture. */
export function buildGround(): THREE.Group {
  const out = new THREE.Group();
  const cell = 0.5;
  const nx = Math.round((GROUND.x1 - GROUND.x0) / cell);
  const nz = Math.round((GROUND.z1 - GROUND.z0) / cell);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const uv = new Float32Array((nx + 1) * (nz + 1) * 2);
  const hy = (x: number, z: number) => terrainHeight(terrainAt(x, z, true));
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = GROUND.x0 + i * cell;
      const z = GROUND.z0 + j * cell;
      const e = 0.4;
      const y = (hy(x, z) * 2 + hy(x + e, z) + hy(x - e, z) + hy(x, z + e) + hy(x, z - e)) / 6;
      const k = j * (nx + 1) + i;
      pos.set([x, y, z], k * 3);
      uv.set([i / nx, 1 - j / nz], k * 2);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + (nx + 1);
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: paintGround(), roughness: 0.95, metalness: 0, flatShading: true }));
  ground.receiveShadow = true;
  out.add(ground);

  // Everything beyond the detailed mesh.
  const far = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), mat('#4a8f42', 1));
  far.rotation.x = -Math.PI / 2;
  far.position.set(0, -0.35, 0);
  far.receiveShadow = true;
  out.add(far);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Grass tufts, flowers, stones, border bushes
// ---------------------------------------------------------------------------------------------

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  for (let g of parts) {
    if (g.index) g = g.toNonIndexed();
    for (const v of g.attributes.position.array) pos.push(v);
    for (const v of g.attributes.normal.array) nor.push(v);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

function instanced(geo: THREE.BufferGeometry, material: THREE.Material, count: number, shadows = false): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, material, count);
  m.castShadow = shadows;
  m.receiveShadow = true;
  return m;
}

export function buildScatter(): THREE.Group {
  const out = new THREE.Group();
  const cages = makeCages();
  const { halfW, zMax: halfD } = CONFIG.arena;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let seed = 1;
  const rnd = () => hash(seed++ * 7.31);

  const spots = (count: number, ok: (x: number, z: number) => boolean, x0: number, x1: number, z0: number, z1: number) => {
    const list: [number, number][] = [];
    for (let tries = 0; list.length < count && tries < count * 20; tries++) {
      const x = x0 + rnd() * (x1 - x0);
      const z = z0 + rnd() * (z1 - z0);
      if (ok(x, z)) list.push([x, z]);
    }
    return list;
  };
  const dry = (x: number, z: number, r: number) =>
    terrainAt(x, z) === 'grass' && !blockedAt(x, z, r) && !cages.some((c) => insideCage(c, x, z, 0.4));

  // Tufts: three leaning blades each.
  const blade = (rot: number, lean: number) => {
    const g = cone(0.06, 0.42, 3);
    g.translate(0, 0.21, 0);
    g.rotateZ(lean);
    g.rotateY(rot);
    return g;
  };
  const tuftGeo = merged([blade(0, 0.25), blade(2.1, -0.2), blade(4.2, 0.3)]);
  const tufts = spots(1600, (x, z) => dry(x, z, 0.1), GROUND.x0 + 6, GROUND.x1 - 6, GROUND.z0 + 2, halfD + 8);
  const tuftMesh = instanced(tuftGeo, mat('#ffffff', 0.9), tufts.length);
  tufts.forEach(([x, z], i) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.scale.setScalar(0.7 + rnd() * 0.9);
    dummy.updateMatrix();
    tuftMesh.setMatrixAt(i, dummy.matrix);
    tuftMesh.setColorAt(i, color.set(rnd() < 0.5 ? '#4fa646' : rnd() < 0.5 ? '#7cc653' : '#3f9040'));
  });
  out.add(tuftMesh);

  // Flowers: stem + coloured head sharing transforms.
  const flowers = spots(170, (x, z) => dry(x, z, 0.15), -halfW - 3, halfW + 3, CONFIG.arena.zMin + 1.5, halfD + 2);
  const stemMesh = instanced(cone(0.015, 0.36, 3).translate(0, 0.18, 0), mat('#3c8a3b', 0.9), flowers.length);
  const headMesh = instanced(ico(0.075).translate(0, 0.38, 0), mat('#ffffff', 0.6), flowers.length);
  const palette = ['#ff7aa8', '#ffd23f', '#ffffff', '#ff9a3c', '#b983ff', '#ff5a5a'];
  flowers.forEach(([x, z], i) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(0.8 + rnd() * 0.6);
    dummy.updateMatrix();
    stemMesh.setMatrixAt(i, dummy.matrix);
    headMesh.setMatrixAt(i, dummy.matrix);
    headMesh.setColorAt(i, color.set(palette[Math.floor(rnd() * palette.length)]));
  });
  out.add(stemMesh, headMesh);

  // Stones.
  const stones = spots(60, (x, z) => dry(x, z, 0.3), -halfW, halfW, CONFIG.arena.zMin + 1.5, halfD);
  const stoneMesh = instanced(ico(0.2), mat('#ffffff', 0.95), stones.length, true);
  stones.forEach(([x, z], i) => {
    dummy.position.set(x, 0.04, z);
    dummy.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    dummy.scale.set(0.6 + rnd() * 0.8, 0.4 + rnd() * 0.3, 0.6 + rnd() * 0.8);
    dummy.updateMatrix();
    stoneMesh.setMatrixAt(i, dummy.matrix);
    stoneMesh.setColorAt(i, color.set(rnd() < 0.5 ? '#9a9a92' : '#7d7d76'));
  });
  out.add(stoneMesh);

  // Border bushes outside the fence (bottom, left, right).
  const bushPos: [number, number, number][] = [];
  for (let x = -halfW - 3; x <= halfW + 3; x += 2.1) bushPos.push([x + hash(x) * 0.8, halfD + 1.3 + hash(x * 3) * 0.6, 0.9 + hash(x * 5) * 0.7]);
  for (let z = CONFIG.arena.zMin + 1.7; z <= halfD + 1; z += 2.3) {
    bushPos.push([-halfW - 1.9 - hash(z) * 0.6, z, 0.9 + hash(z * 5) * 0.7]);
    bushPos.push([halfW + 1.9 + hash(z * 2) * 0.6, z, 0.9 + hash(z * 7) * 0.7]);
  }
  const bushGeo = merged([ico(0.7, 0).translate(0, 0.5, 0), ico(0.55, 0).translate(0.55, 0.38, 0.2), ico(0.5, 0).translate(-0.5, 0.35, -0.2)]);
  const bushMesh = instanced(bushGeo, mat('#ffffff', 0.9), bushPos.length, true);
  bushPos.forEach(([x, z, s], i) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, hash(i) * 6.28, 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    dummy.scale.multiplyScalar(0.7);
    dummy.updateMatrix();
    bushMesh.setMatrixAt(i, dummy.matrix);
    bushMesh.setColorAt(i, color.set(i % 3 === 0 ? '#2f8a3e' : i % 3 === 1 ? '#3b9a45' : '#2a7a38'));
  });
  out.add(bushMesh);
  return out;
}
