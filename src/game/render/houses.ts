import * as THREE from 'three';
import { HOUSE_BACK, HOUSE_FRONT, type House } from '../map';
import { box, cyl, hash, put, span } from './geo';
import { C, mat } from './materials';

/** Triangle in the z/y plane (extruded along x): back eave, front eave, ridge. */
function gableGeo(zBack: number, zFront: number, rise: number, thick: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-zBack, 0);
  s.lineTo(zFront, 0);
  s.lineTo(0, rise);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.translate(0, 0, -thick / 2);
  g.rotateY(-Math.PI / 2); // shape x -> world z, extrusion -> world x
  return g;
}

const WALL_H = 1.9;
const ROOF_RISE = 1.6;

/**
 * A Malay timber house, local frame: ridge along x, door side towards +z.
 * 'stilt' houses stand on tall piles over the river (Kampong Ayer); 'land' houses on short piles.
 * Return value is a group of plain meshes; the caller bakes it.
 */
export function buildHouse(h: House, variant = 0): THREE.Group {
  const g = new THREE.Group();
  const { w, d } = h;
  const stilt = h.kind === 'stilt';
  const floorY = stilt ? 0.8 : 0.75;
  const bottom = stilt ? -0.35 : 0;
  const wall = mat(h.wall, 0.9);
  const trim = mat(h.trim, 0.85);
  const dark = mat('#2d2118', 0.9);
  const wood = mat(C.woodMid, 0.9);
  const pale = mat(C.woodLight, 0.9);

  const zF = d / 2 + HOUSE_FRONT; // front edge of the porch + steps
  const zB = d / 2 + HOUSE_BACK;
  const xE = w / 2 + HOUSE_BACK;
  const porchZ = d / 2 + 0.95; // porch floor edge, where the steps begin
  const wallBase = floorY + 0.06;
  const wallTop = wallBase + WALL_H;
  const doorX = -w * 0.12;

  // --- piles and floor ---
  const pileXs = [-xE + 0.15, -w / 6, w / 6, xE - 0.15];
  for (const x of pileXs) for (const z of [-zB + 0.12, 0, porchZ - 0.1]) put(g, cyl(0.1, 0.12, floorY - bottom, 6), trim, x, (floorY + bottom) / 2, z);
  // cross beams under the floor
  span(g, wood, -xE, floorY - 0.18, -zB + 0.05, xE, floorY - 0.05, -zB + 0.2);
  span(g, wood, -xE, floorY - 0.18, porchZ - 0.2, xE, floorY - 0.05, porchZ - 0.05);
  if (stilt) {
    // diagonal bracing between piles
    for (const s of [-1, 1]) {
      const br = put(g, box(0.07, 1.05, 0.07), wood, s * w * 0.3, floorY - 0.65, porchZ - 0.1, 0, 0, s * 0.6);
      br.castShadow = false;
    }
  }
  span(g, pale, -xE, floorY - 0.06, -zB, xE, floorY + 0.06, porchZ);

  // --- walls ---
  put(g, box(w, WALL_H, d), wall, 0, wallBase + WALL_H / 2, 0);
  span(g, trim, -w / 2 - 0.04, wallBase, -d / 2 - 0.04, w / 2 + 0.04, wallBase + 0.14, d / 2 + 0.04); // skirting
  span(g, trim, -w / 2 - 0.04, wallTop - 0.14, -d / 2 - 0.04, w / 2 + 0.04, wallTop, d / 2 + 0.04); // top beam
  // vertical planks on the long sides (thin dark grooves)
  const groove = mat('#000000', 1, 0, { transparent: true, opacity: 0.16 });
  for (let x = -w / 2 + 0.45; x < w / 2 - 0.2; x += 0.45) {
    for (const s of [-1, 1]) span(g, groove, x - 0.012, wallBase + 0.14, s * (d / 2 + 0.005) - 0.005, x + 0.012, wallTop - 0.14, s * (d / 2 + 0.005) + 0.005);
  }

  // --- door and windows on the front ---
  const zw = d / 2;
  span(g, trim, doorX - 0.5, wallBase, zw, doorX + 0.5, wallBase + 1.62, zw + 0.05);
  span(g, dark, doorX - 0.4, wallBase + 0.04, zw + 0.03, doorX + 0.4, wallBase + 1.55, zw + 0.07);
  span(g, pale, doorX - 0.03, wallBase + 0.04, zw + 0.07, doorX + 0.03, wallBase + 1.55, zw + 0.085); // door split
  const win = (x: number, z: number, faceZ: number) => {
    span(g, trim, x - 0.5, wallBase + 0.75, z, x + 0.5, wallBase + 1.55, z + faceZ * 0.05);
    span(g, mat('#26343d', 0.3, 0.1), x - 0.4, wallBase + 0.85, z + faceZ * 0.03, x + 0.4, wallBase + 1.45, z + faceZ * 0.07);
    span(g, trim, x - 0.02, wallBase + 0.85, z + faceZ * 0.07, x + 0.02, wallBase + 1.45, z + faceZ * 0.08);
    // two open shutters
    for (const s of [-1, 1]) put(g, box(0.4, 0.78, 0.04), mat(variant % 2 ? '#3f7f6a' : '#7f3f2a', 0.85), x + s * 0.68, wallBase + 1.15, z + faceZ * 0.25, 0, s * faceZ * 0.9, 0);
  };
  win(w * 0.26, zw, 1);
  win(-w * 0.36, zw, 1);
  win(0, -zw, -1);

  // --- porch floor rail (gap at the steps) ---
  const railY = floorY + 1.0;
  const postXs = [-xE + 0.1, -w / 2 + 0.1, w / 2 - 0.1, xE - 0.1];
  for (const x of postXs) put(g, cyl(0.07, 0.07, railY - floorY + 0.8, 5), trim, x, (floorY + railY + 0.8) / 2, porchZ - 0.1);
  const rail = (x0: number, x1: number) => {
    span(g, trim, x0, railY - 0.05, porchZ - 0.14, x1, railY + 0.05, porchZ - 0.06);
    span(g, wood, x0, railY - 0.5, porchZ - 0.12, x1, railY - 0.42, porchZ - 0.08);
  };
  rail(-xE + 0.1, doorX - 0.65);
  rail(doorX + 0.65, xE - 0.1);
  // side rails along z
  for (const s of [-1, 1]) {
    span(g, trim, s * (xE - 0.1) - 0.04, railY - 0.05, d / 2, s * (xE - 0.1) + 0.04, railY + 0.05, porchZ - 0.1);
  }

  // --- steps down from the porch to the ground / boardwalk ---
  const lowY = stilt ? 0.16 : 0;
  const n = 3;
  for (let i = 0; i < n; i++) {
    const top = floorY - ((i + 1) / (n + 0.4)) * (floorY - lowY);
    const z0 = porchZ + (i / n) * (zF - porchZ);
    span(g, pale, doorX - 0.7, lowY, z0, doorX + 0.7, top, z0 + (zF - porchZ) / n);
  }

  // --- roof: asymmetric gable, long low slope over the porch ---
  const roofMat =
    h.roof === 'zinc' ? mat('#9aa7ad', 0.45, 0.55) : h.roof === 'rust' ? mat('#b4603f', 0.6, 0.3) : mat('#a98743', 0.95);
  const ribMat = h.roof === 'zinc' ? mat('#b7c3c9', 0.4, 0.6) : h.roof === 'rust' ? mat('#8f4a2e', 0.65, 0.3) : mat('#8a6a30', 0.95);
  const eaveY = wallTop - 0.1;
  const ridgeY = eaveY + ROOF_RISE;
  const zFront = zF + 0.05;
  const zBack = d / 2 + 0.55;
  const L = w + 1.2;
  const slope = (side: 1 | -1) => {
    const run = side === 1 ? zFront : zBack;
    const len = Math.hypot(run, ROOF_RISE) + 0.12;
    const ang = Math.atan2(ROOF_RISE, run);
    const slab = new THREE.Group();
    slab.position.set(0, (ridgeY + eaveY) / 2 + 0.02, (side * run) / 2);
    slab.rotation.x = side * ang;
    g.add(slab);
    const thick = h.roof === 'attap' ? 0.2 : 0.1;
    put(slab, box(L, thick, len), roofMat, 0, 0, 0);
    if (h.roof === 'attap') {
      for (let z = -len / 2 + 0.15; z < len / 2; z += 0.3) put(slab, box(L + 0.04, 0.05, 0.14), ribMat, 0, thick / 2 + 0.01, z);
    } else {
      for (let x = -L / 2 + 0.2; x < L / 2; x += 0.34) put(slab, box(0.06, 0.06, len), ribMat, x, thick / 2 + 0.02, 0);
      if (h.roof === 'rust') {
        for (let i = 0; i < 5; i++) {
          const k = hash(h.x * 3 + i * 11 + side);
          put(slab, box(0.5 + k * 0.6, 0.012, 0.4 + k * 0.5), mat(k > 0.5 ? '#d27c4e' : '#6f3a24', 0.7), (hash(i + h.z) - 0.5) * (L - 1), thick / 2 + 0.012, (hash(i * 5 + h.x) - 0.5) * (len - 0.8));
        }
      }
    }
  };
  slope(1);
  slope(-1);
  put(g, box(L + 0.1, 0.12, 0.3), ribMat, 0, ridgeY + 0.07, 0);
  // gable ends + decorative crossed bargeboards (tanduk) and a vent
  for (const s of [-1, 1]) {
    put(g, gableGeo(zBack - 0.05, zFront - 0.05, ROOF_RISE - 0.08, 0.1), trim, s * (w / 2 + 0.03), eaveY + 0.02, 0);
    put(g, gableGeo(0.35, 0.35, 0.4, 0.04), dark, s * (w / 2 + 0.1), eaveY + 0.55, 0.0);
    for (const k of [-1, 1]) put(g, box(0.05, 0.9, 0.07), trim, s * (L / 2 + 0.02), ridgeY + 0.35, 0, k * 0.55, 0, 0);
  }
  // porch roof posts
  for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) put(g, cyl(0.07, 0.07, eaveY - floorY - 0.05, 5), trim, x, (eaveY + floorY) / 2, porchZ - 0.1);

  // --- little life: hanging lantern, plant pot, rain jar ---
  put(g, box(0.02, 0.35, 0.02), dark, doorX + 0.9, eaveY - 0.18, porchZ - 0.15);
  put(g, cyl(0.1, 0.12, 0.26, 6), mat('#ffd36a', 0.4, 0, { emissive: new THREE.Color('#ffae2e'), emissiveIntensity: 1.3 }), doorX + 0.9, eaveY - 0.5, porchZ - 0.15);
  put(g, cyl(0.16, 0.12, 0.26, 6), mat(C.terracotta, 0.7), xE - 0.4, floorY + 0.19, porchZ - 0.5);
  put(g, new THREE.IcosahedronGeometry(0.22, 0), mat(C.leafLight, 0.8), xE - 0.4, floorY + 0.5, porchZ - 0.5);
  if (variant % 2 === 0 && !stilt) {
    // TV antenna on the roof
    put(g, cyl(0.02, 0.02, 1.4, 4), dark, w * 0.25, ridgeY + 0.7, 0);
    put(g, box(0.5, 0.03, 0.03), dark, w * 0.25, ridgeY + 1.2, 0);
    put(g, box(0.4, 0.03, 0.03), dark, w * 0.25, ridgeY + 1.0, 0);
  }
  return g;
}
