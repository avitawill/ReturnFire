// Ambient occlusion baked into vertex colours: triangles are subdivided so the
// shading has somewhere to live, then every vertex casts rays over its hemisphere.
import * as THREE from 'three';
import type { ModelDef } from '../src/render/modeldefs';

const RAYS = 32;
const REACH = 26;

/** Splits triangles at their longest edge until no edge exceeds `max` (shared edges split alike). */
function subdivide(g: THREE.BufferGeometry, max: number): THREE.BufferGeometry {
  const P = g.attributes.position.array;
  const N = g.attributes.normal.array;
  const C = g.attributes.color.array;
  type Vtx = number[]; // x y z nx ny nz r g b a
  const out: number[] = [];
  const get = (i: number): Vtx => [...P.slice(i * 3, i * 3 + 3), ...N.slice(i * 3, i * 3 + 3), ...C.slice(i * 4, i * 4 + 4)] as number[];
  const len = (a: Vtx, b: Vtx) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const mid = (a: Vtx, b: Vtx) => a.map((v, k) => (v + b[k]) / 2);
  const rec = (a: Vtx, b: Vtx, c: Vtx) => {
    const ab = len(a, b);
    const bc = len(b, c);
    const ca = len(c, a);
    const m = Math.max(ab, bc, ca);
    if (m <= max) {
      out.push(...a, ...b, ...c);
      return;
    }
    if (m === ab) {
      const d = mid(a, b);
      rec(a, d, c);
      rec(d, b, c);
    } else if (m === bc) {
      const d = mid(b, c);
      rec(a, b, d);
      rec(a, d, c);
    } else {
      const d = mid(c, a);
      rec(a, b, d);
      rec(d, b, c);
    }
  };
  for (let i = 0; i < P.length / 3; i += 3) rec(get(i), get(i + 1), get(i + 2));
  const n = out.length / 10;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const col = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    pos.set(out.slice(i * 10, i * 10 + 3), i * 3);
    nor.set(out.slice(i * 10 + 3, i * 10 + 6), i * 3);
    col.set(out.slice(i * 10 + 6, i * 10 + 10), i * 4);
  }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  r.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  r.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return r;
}

/** Uniform grid over triangles for short ray queries. */
class Grid {
  private cells = new Map<number, number[]>();
  private S = 4;
  private T: Float32Array;
  constructor(T: Float32Array) {
    this.T = T;
    for (let t = 0; t < T.length / 9; t++) {
      const lo = [0, 0, 0];
      const hi = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.floor(Math.min(T[t * 9 + k], T[t * 9 + 3 + k], T[t * 9 + 6 + k]) / this.S);
        hi[k] = Math.floor(Math.max(T[t * 9 + k], T[t * 9 + 3 + k], T[t * 9 + 6 + k]) / this.S);
      }
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const key = this.key(x, y, z);
        const c = this.cells.get(key);
        if (c) c.push(t);
        else this.cells.set(key, [t]);
      }
    }
  }
  private key(x: number, y: number, z: number) {
    return (x + 128) * 65536 + (y + 128) * 256 + (z + 128);
  }
  /** Distance to the first hit within `max`, or Infinity. */
  cast(o: number[], d: number[], max: number): number {
    const S = this.S;
    let best = Infinity;
    let last = -1;
    for (let s = 0; s < max; s += S * 0.4) {
      if (best < s) break;
      const key = this.key(Math.floor((o[0] + d[0] * s) / S), Math.floor((o[1] + d[1] * s) / S), Math.floor((o[2] + d[2] * s) / S));
      if (key === last) continue;
      last = key;
      const c = this.cells.get(key);
      if (c) for (const t of c) best = Math.min(best, this.hit(t * 9, o, d));
    }
    return best <= max ? best : Infinity;
  }
  private hit(k: number, o: number[], d: number[]): number {
    const T = this.T;
    const e1x = T[k + 3] - T[k], e1y = T[k + 4] - T[k + 1], e1z = T[k + 5] - T[k + 2];
    const e2x = T[k + 6] - T[k], e2y = T[k + 7] - T[k + 1], e2z = T[k + 8] - T[k + 2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-9) return Infinity;
    const inv = 1 / det;
    const tx = o[0] - T[k], ty = o[1] - T[k + 1], tz = o[2] - T[k + 2];
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) return Infinity;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) return Infinity;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    return t > 1e-4 ? t : Infinity;
  }
}

/** Team variants share a shape, so they share the result. */
const shared = new Map<string, Map<string, number>>();
const DUST = new THREE.Color('#8d7753');

export function bake(m: ModelDef) {
  if (!m.bake) return;
  const spin = (n: string) => n === 'rotor' || n === 'tailRotor';
  const tris: number[] = [];
  for (const p of m.parts) {
    if (spin(p.name)) continue;
    const a = p.geo.attributes.position.array;
    const at = p.at ?? [0, 0, 0];
    for (let i = 0; i < a.length; i += 3) tris.push(a[i] + at[0], a[i + 1] + at[1], a[i + 2] + at[2]);
  }
  const grid = new Grid(new Float32Array(tris));
  const flies = /^(heli|drone|fpv)/.test(m.id) || m.id.startsWith('boss');
  for (const p of m.parts) {
    if (spin(p.name) || p.material === 'glass') continue;
    const g = (p.geo = subdivide(p.geo, m.bake));
    const at = p.at ?? [0, 0, 0];
    const P = g.attributes.position.array;
    const N = g.attributes.normal.array;
    const C = g.attributes.color.array;
    const id = m.id.endsWith('wreck') || m.id.startsWith('bunker') ? m.id : m.id.slice(0, -2);
    if (!shared.has(id)) shared.set(id, new Map());
    const cache = shared.get(id)!;
    for (let i = 0; i < P.length / 3; i++) {
      const n = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
      const w = [P[i * 3] + at[0], P[i * 3 + 1] + at[1], P[i * 3 + 2] + at[2]];
      const key = [...w, ...n].map((v) => Math.round(v * 50)).join();
      let ao = cache.get(key);
      if (ao === undefined) {
        const o = w.map((v, k) => v + n[k] * 0.12);
        // Cosine-weighted directions around the normal (Fibonacci spiral).
        let sum = 0;
        for (let r = 0; r < RAYS; r++) {
          const z = 1 - (2 * (r + 0.5)) / RAYS;
          const a = r * 2.3999632;
          const q = Math.sqrt(1 - z * z);
          let d = [n[0] + Math.cos(a) * q, n[1] + z, n[2] + Math.sin(a) * q];
          const l = Math.hypot(d[0], d[1], d[2]) || 1;
          d = d.map((v) => v / l);
          let t = grid.cast(o, d, REACH);
          // The ground also hides part of the sky (and bounces some light back).
          if (!flies && d[1] < 0) t = Math.min(t, Math.max(0, -o[1] / d[1]) + 9);
          sum += Math.min(1, t / REACH);
        }
        ao = 0.22 + 0.78 * Math.pow(sum / RAYS, 0.9);
        cache.set(key, ao);
      }
      const dust = m.dusty && !m.id.endsWith('wreck') ? Math.max(0, Math.min(1, (9 - w[1]) / 8)) * (0.35 + 0.25 * Math.sin(w[0] * 0.8) * Math.sin(w[2] * 1.3 + w[0] * 0.3)) : 0;
      C[i * 4] = (C[i * 4] * (1 - dust) + DUST.r * dust) * ao;
      C[i * 4 + 1] = (C[i * 4 + 1] * (1 - dust) + DUST.g * dust) * ao;
      C[i * 4 + 2] = (C[i * 4 + 2] * (1 - dust) + DUST.b * dust) * ao;
    }
  }
}
