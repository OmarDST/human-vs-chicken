import * as THREE from 'three';
import { ZONES } from '../map';
import { WATER_Y } from './terrain';

interface Surface {
  geo: THREE.BufferGeometry;
  /** Base (x,z) per vertex in world space, to animate heights from. */
  xz: Float32Array;
}

/** Animated low-poly water: the river along the top and the village ponds. */
export class Water {
  readonly group = new THREE.Group();
  private readonly surfaces: Surface[] = [];

  constructor() {
    const material = new THREE.MeshStandardMaterial({
      color: '#3aa7bd',
      roughness: 0.12,
      metalness: 0.15,
      transparent: true,
      opacity: 0.82,
      flatShading: true,
      depthWrite: false,
    });
    for (const z of ZONES) {
      if (z.type !== 'water') continue;
      const s = z.shape;
      let geo: THREE.BufferGeometry;
      if (s.k === 'rect') {
        geo = new THREE.PlaneGeometry(s.hw * 2, s.hd * 2, Math.round(s.hw * 2), Math.round(s.hd * 2));
        geo.rotateX(-Math.PI / 2);
        geo.translate(s.x, 0, s.z);
      } else if (s.k === 'circle') {
        geo = new THREE.CircleGeometry(s.r + 0.1, 14);
        geo.rotateX(-Math.PI / 2);
        geo.translate(s.x, 0, s.z);
      } else continue;
      const p = geo.attributes.position;
      const xz = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) xz.set([p.getX(i), p.getZ(i)], i * 2);
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.surfaces.push({ geo, xz });
    }
    this.update(0);
  }

  update(t: number): void {
    for (const { geo, xz } of this.surfaces) {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = xz[i * 2];
        const z = xz[i * 2 + 1];
        p.setY(i, WATER_Y + Math.sin(x * 0.7 + t * 1.3) * 0.025 + Math.cos(z * 0.9 + t * 1.0) * 0.025 + Math.sin((x + z) * 0.4 - t * 0.7) * 0.02);
      }
      p.needsUpdate = true;
    }
  }
}