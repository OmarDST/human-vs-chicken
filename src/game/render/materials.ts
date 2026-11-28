import * as THREE from 'three';

/**
 * Shared PBR materials. Everything is flat-shaded `MeshStandardMaterial` (low-poly look, but
 * physically based lighting and reflections from the environment map).
 */
const cache = new Map<string, THREE.MeshStandardMaterial>();

export function mat(color: string, roughness = 0.85, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const key = `${color}|${roughness}|${metalness}|${JSON.stringify(extra)}`;
  let m = cache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true, ...extra });
    cache.set(key, m);
  }
  return m;
}

/** Kampong palette. */
export const C = {
  woodDark: '#5e3b20',
  woodMid: '#94623a',
  woodLight: '#c28a52',
  bamboo: '#cdb862',
  bambooDark: '#9a8a3e',
  attap: '#a9843f',
  zinc: '#8d9aa1',
  rust: '#a4553a',
  white: '#f4eee0',
  black: '#26221f',
  leaf: '#2f8f3f',
  leafLight: '#4fb04a',
  leafDark: '#1f6b32',
  trunk: '#8a6a45',
  terracotta: '#b95a33',
  glaze: '#2f6f8f',
  yellow: '#f6d21f',
  red: '#cf2b3a',
  rope: '#c9b383',
  skin: ['#f1c9a0', '#d9a273', '#b87c52', '#8d5a3a', '#e4b58a'],
  fabric: ['#d94f6a', '#3b82c4', '#e8a33a', '#4aa86a', '#8a5bb5', '#e86c3a'],
};
