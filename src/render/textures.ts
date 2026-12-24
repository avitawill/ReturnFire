// Small tileable textures generated at load, shared by every detailed shader.

import * as THREE from 'three';

/** Tileable value noise with lattice period `p` (must divide the texture evenly). */
function lattice(p: number, seed: number) {
  const v = new Float32Array(p * p);
  let s = seed;
  for (let i = 0; i < v.length; i++) {
    s = (s * 16807) % 2147483647;
    v[i] = s / 2147483647;
  }
  return (x: number, y: number) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const f = x - i;
    const g = y - j;
    const u = f * f * (3 - 2 * f);
    const w = g * g * (3 - 2 * g);
    const at = (a: number, b: number) => v[(((b % p) + p) % p) * p + (((a % p) + p) % p)];
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
  };
}

function fbm(base: number, octaves: number, seed: number) {
  const layers = Array.from({ length: octaves }, (_, k) => lattice(base << k, seed + k * 7919));
  return (u: number, v: number) => {
    let a = 0.5;
    let sum = 0;
    let norm = 0;
    layers.forEach((l, k) => {
      sum += a * l(u * (base << k), v * (base << k));
      norm += a;
      a *= 0.55;
    });
    return sum / norm;
  };
}

/** Distance to the nearest / second nearest of p*p jittered points, tileable. */
function cells(p: number, seed: number) {
  const pts = new Float32Array(p * p * 2);
  let s = seed;
  for (let i = 0; i < pts.length; i++) {
    s = (s * 16807) % 2147483647;
    pts[i] = s / 2147483647;
  }
  return (u: number, v: number): [number, number] => {
    const x = u * p;
    const y = v * p;
    let a = 9;
    let b = 9;
    for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++)
      for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
        const k = ((((j % p) + p) % p) * p + (((i % p) + p) % p)) * 2;
        const d = Math.hypot(i + pts[k] - x, j + pts[k + 1] - y);
        if (d < a) [a, b] = [d, a];
        else if (d < b) b = d;
      }
    return [a, b];
  };
}

function finish(t: THREE.DataTexture) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let noise: THREE.DataTexture | null = null;
/** R: soft clouds, G: fine grain, B: pebbles (domes), A: cracks / caustic web (bright lines). */
export function noiseTexture(): THREE.DataTexture {
  if (noise) return noise;
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const soft = fbm(4, 5, 11);
  const fine = fbm(32, 3, 77);
  const peb = cells(24, 5);
  const web = cells(9, 91);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const k = (y * S + x) * 4;
      const [a] = peb(u, v);
      const [c, d] = web(u, v);
      // Stretch contrast: averaged noise bunches up around 0.5.
      data[k] = 255 * Math.min(1, Math.max(0, (soft(u, v) - 0.5) * 1.9 + 0.5));
      data[k + 1] = 255 * Math.min(1, Math.max(0, (fine(u, v) - 0.5) * 1.7 + 0.5));
      data[k + 2] = 255 * Math.max(0, 1 - a * 1.5);
      data[k + 3] = 255 * Math.pow(Math.max(0, 1 - (d - c)), 5);
    }
  noise = finish(new THREE.DataTexture(data, S, S, THREE.RGBAFormat));
  return noise;
}

let waves: THREE.DataTexture | null = null;
/** Choppy sea-surface normals (RG) with the height in B. */
export function waveTexture(): THREE.DataTexture {
  if (waves) return waves;
  const S = 256;
  const h = new Float32Array(S * S);
  const a = fbm(5, 4, 23);
  const b = fbm(7, 4, 131);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      // Ridged noise gives sharp crests and round troughs.
      const n1 = 1 - Math.abs(a(x / S, y / S) * 2 - 1);
      const n2 = 1 - Math.abs(b(x / S, y / S) * 2 - 1);
      h[y * S + x] = (n1 + n2) / 2;
    }
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const at = (i: number, j: number) => h[((j + S) % S) * S + ((i + S) % S)];
      const dx = (at(x + 1, y) - at(x - 1, y)) * 9;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 9;
      const l = Math.hypot(dx, dy, 1);
      const k = (y * S + x) * 4;
      data[k] = (-dx / l * 0.5 + 0.5) * 255;
      data[k + 1] = (-dy / l * 0.5 + 0.5) * 255;
      data[k + 2] = h[y * S + x] * 255;
      data[k + 3] = 255;
    }
  waves = finish(new THREE.DataTexture(data, S, S, THREE.RGBAFormat));
  return waves;
}
