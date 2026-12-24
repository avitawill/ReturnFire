// Smooth heightfield terrain built from the sim's tile grid. Heights are a
// render concern only; the sim is 2D.

import * as THREE from 'three';
import { Tile, type World } from '../sim/entities';
import { HEIGHT, TILE } from '../sim/tuning';
import { BUMP_GLSL } from './surface';
import { noiseTexture } from './textures';

export const G = HEIGHT.ground;
/** Vertices per tile edge. */
const R = 2;
const TS = TILE / R;

/** What each tile is covered with: grass, sand, dirt, paving (the shader draws each one). */
const COVER: Record<number, [number, number, number, number]> = {
  [Tile.Grass]: [1, 0, 0, 0],
  [Tile.Tree]: [1, 0, 0, 0],
  [Tile.Sand]: [0, 1, 0, 0],
  [Tile.Road]: [0, 0, 1, 0],
  [Tile.Pad]: [0, 0, 0, 1],
  [Tile.Rubble]: [0, 0, 0.6, 0.4],
  [Tile.Water]: [0, 1, 0, 0],
  [Tile.Bridge]: [0, 1, 0, 0],
};
const LAND_STEPS = [0.28, 0.72, 1, 1];
const DEPTH_STEPS = [3.5, 8, 12, 14];

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const hash2 = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

/** Chunk size in tiles, for frustum culling. */
export const CHUNK = 16;

export class Terrain {
  /** One mesh per chunk; all share the vertex buffers. */
  readonly group = new THREE.Group();
  /** Brightness multiplier per vertex (contact shade, scorch marks). */
  private shade: THREE.BufferAttribute;
  private cover: THREE.BufferAttribute;
  material!: THREE.Material;
  /** Shared with the shader: time drives drifting cloud shadows and surf. */
  readonly uniforms = { uTime: { value: 0 } };
  readonly NX: number;
  readonly NZ: number;
  /** Height per vertex. */
  readonly hg: Float32Array;
  /** Height per tile centre. */
  private th: Float32Array;
  private noise: Float32Array;
  private world: World;

  constructor(world: World, flat: Uint8Array, plain = false) {
    this.world = world;
    const { W, H } = world;
    this.NX = W * R + 1;
    this.NZ = H * R + 1;
    this.th = tileHeights(world, flat);
    this.noise = new Float32Array(this.NX * this.NZ);
    this.hg = new Float32Array(this.NX * this.NZ);
    const pos = new Float32Array(this.NX * this.NZ * 3);
    this.shade = new THREE.BufferAttribute(new Float32Array(this.NX * this.NZ), 1);
    this.cover = new THREE.BufferAttribute(new Uint8Array(this.NX * this.NZ * 4), 4, true);
    for (let vj = 0; vj < this.NZ; vj++)
      for (let vi = 0; vi < this.NX; vi++) {
        const k = vj * this.NX + vi;
        const x = vi * TS;
        const z = vj * TS;
        this.noise[k] = (Math.sin(x * 0.013 + Math.sin(z * 0.021) * 1.7) + Math.sin(z * 0.017 + x * 0.009)) * 0.5 + (hash2(vi, vj) - 0.5) * 0.5;
        const h = this.sampleTileHeight(x, z);
        this.hg[k] = h;
        pos[k * 3] = x;
        pos[k * 3 + 1] = h;
        pos[k * 3 + 2] = z;
        this.paint(vi, vj);
      }
    // Normals from the full grid, so chunk seams shade identically.
    const full = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3);
    full.setAttribute('position', posAttr);
    full.setIndex(new THREE.BufferAttribute(this.indices(0, 0, this.NX - 1, this.NZ - 1), 1));
    full.computeVertexNormals();
    const normal = full.getAttribute('normal');
    const mat: THREE.Material = plain ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 1 });
    if (plain) mat.defines = { ...mat.defines, PLAIN: 1 };
    this.material = mat;
    patchGroundShader(mat, this.uniforms);
    const step = CHUNK * R;
    for (let cj = 0; cj < this.NZ - 1; cj += step)
      for (let ci = 0; ci < this.NX - 1; ci += step) {
        const i1 = Math.min(ci + step, this.NX - 1);
        const j1 = Math.min(cj + step, this.NZ - 1);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', posAttr);
        g.setAttribute('normal', normal);
        g.setAttribute('shade', this.shade);
        g.setAttribute('cover', this.cover);
        g.setIndex(new THREE.BufferAttribute(this.indices(ci, cj, i1, j1), 1));
        const cx = ((ci + i1) / 2) * TS;
        const cz = ((cj + j1) / 2) * TS;
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 0, cz), Math.hypot((i1 - ci) * TS, (j1 - cj) * TS) / 2 + 20);
        g.boundingBox = new THREE.Box3(new THREE.Vector3(ci * TS, -20, cj * TS), new THREE.Vector3(i1 * TS, 20, j1 * TS));
        const m = new THREE.Mesh(g, mat);
        m.receiveShadow = true;
        m.name = 'terrain';
        this.group.add(m);
      }
  }

  /** Triangle indices for the vertex rectangle [i0, i1] x [j0, j1]. */
  private indices(i0: number, j0: number, i1: number, j1: number): Uint32Array {
    const idx = new Uint32Array((i1 - i0) * (j1 - j0) * 6);
    let q = 0;
    for (let vj = j0; vj < j1; vj++)
      for (let vi = i0; vi < i1; vi++) {
        const a = vj * this.NX + vi;
        const b = a + 1;
        const cc = a + this.NX;
        const d = cc + 1;
        // Alternate the diagonal to avoid a visible grain.
        if ((vi + vj) & 1) {
          idx[q++] = a; idx[q++] = cc; idx[q++] = b;
          idx[q++] = b; idx[q++] = cc; idx[q++] = d;
        } else {
          idx[q++] = a; idx[q++] = cc; idx[q++] = d;
          idx[q++] = a; idx[q++] = d; idx[q++] = b;
        }
      }
    return idx;
  }

  /** Bilinear interpolation of tile-centre heights. */
  private sampleTileHeight(x: number, z: number): number {
    const { W, H } = this.world;
    const fx = x / TILE - 0.5;
    const fz = z / TILE - 0.5;
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fz);
    const u = fx - i0;
    const v = fz - j0;
    const at = (i: number, j: number) => (i < 0 || j < 0 || i >= W || j >= H ? -DEPTH_STEPS[3] : this.th[j * W + i]);
    return (at(i0, j0) * (1 - u) + at(i0 + 1, j0) * u) * (1 - v) + (at(i0, j0 + 1) * (1 - u) + at(i0 + 1, j0 + 1) * u) * v;
  }

  /** Works out ground cover and shade for one vertex. */
  private paint(vi: number, vj: number) {
    const { W, H, tiles } = this.world;
    const x = vi * TS;
    const z = vj * TS;
    const e = TILE * 0.49;
    const w = [0, 0, 0, 0];
    // Contact shading: ground next to trees and buildings is a little darker.
    let occ = 0;
    for (let a = 0; a < 4; a++) {
      const tx = Math.floor((x + (a & 1 ? e : -e)) / TILE);
      const tz = Math.floor((z + (a & 2 ? e : -e)) / TILE);
      const inside = tx >= 0 && tz >= 0 && tx < W && tz < H;
      const i = tz * W + tx;
      const c = COVER[inside ? tiles[i] : Tile.Water];
      for (let k = 0; k < 4; k++) w[k] += c[k] / 4;
      if (inside && (this.world.block[i] || tiles[i] === Tile.Tree)) occ++;
    }
    const k = vj * this.NX + vi;
    // Beaches follow the smooth heightfield rather than the tile grid.
    const h = this.hg[k];
    if (h < G * 0.85) {
      const t = 1 - smooth(G * 0.45, G * 0.85, h);
      for (let q = 0; q < 4; q++) w[q] = w[q] * (1 - t) + (q === 1 ? t : 0);
    }
    this.cover.setXYZW(k, w[0], w[1], w[2], w[3]);
    this.shade.setX(k, (1 - occ * 0.07) * (0.93 + 0.07 * this.noise[k]));
  }

  /** Height texture (one texel per vertex) for the water shader. */
  heightTexture(): THREE.DataTexture {
    const d = new Uint16Array(this.hg.length);
    for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(this.hg[i]);
    const t = new THREE.DataTexture(d, this.NX, this.NZ, THREE.RedFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.unpackAlignment = 2;
    t.needsUpdate = true;
    return t;
  }

  /** Grass cover (0..1) at a world position. */
  grassAt(x: number, y: number): number {
    const i = Math.round(x / TS);
    const j = Math.round(y / TS);
    return i < 0 || j < 0 || i >= this.NX || j >= this.NZ ? 0 : this.cover.getX(j * this.NX + i);
  }

  /** Ground height at a world position. Bridges report deck height. */
  heightAt(x: number, y: number): number {
    const { W, H, tiles } = this.world;
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    if (tx >= 0 && ty >= 0 && tx < W && ty < H && tiles[ty * W + tx] === Tile.Bridge) return G;
    const fx = Math.min(Math.max(x / TS, 0), this.NX - 1.001);
    const fy = Math.min(Math.max(y / TS, 0), this.NZ - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const k = j * this.NX + i;
    const hg = this.hg;
    return (hg[k] * (1 - u) + hg[k + 1] * u) * (1 - v) + (hg[k + this.NX] * (1 - u) + hg[k + this.NX + 1] * u) * v;
  }

  /** Re-colour the vertices of one tile after it changed (tree crushed, rubble). */
  repaint(tile: number) {
    const { W } = this.world;
    const tx = tile % W;
    const ty = Math.floor(tile / W);
    for (let vj = ty * R; vj <= ty * R + R; vj++) for (let vi = tx * R; vi <= tx * R + R; vi++) this.paint(vi, vj);
    this.cover.needsUpdate = true;
    this.shade.needsUpdate = true;
  }

  /** Darken the ground around a point (explosion scorch). */
  scorch(x: number, y: number, r: number) {
    const ca = this.shade;
    for (let j = Math.max(0, Math.floor((y - r) / TS)); j <= Math.min(this.NZ - 1, Math.ceil((y + r) / TS)); j++)
      for (let i = Math.max(0, Math.floor((x - r) / TS)); i <= Math.min(this.NX - 1, Math.ceil((x + r) / TS)); i++) {
        const k = j * this.NX + i;
        if (this.hg[k] < 0.5) continue;
        const d = Math.hypot(i * TS - x, j * TS - y);
        if (d > r) continue;
        ca.setX(k, ca.getX(k) * (0.5 + 0.5 * (d / r)));
      }
    ca.needsUpdate = true;
  }
}

/**
 * Height per tile centre: land rises with distance from the shore, the sea
 * deepens with distance from land. Flat tiles (roads, pads, under structures)
 * sit exactly at ground level; other inland tiles undulate a little.
 */
function tileHeights(world: World, flat: Uint8Array): Float32Array {
  const { W, H, tiles } = world;
  const N = W * H;
  const isLand = (i: number) => tiles[i] !== Tile.Water && tiles[i] !== Tile.Bridge;
  const dist = new Int8Array(N).fill(-1);
  // Multi-source BFS from every land/sea boundary, 8-connected.
  let frontier: number[] = [];
  for (let i = 0; i < N; i++) {
    const x = i % W;
    const y = Math.floor(i / W);
    let edge = false;
    for (let dy = -1; dy <= 1 && !edge; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (isLand(ny * W + nx) !== isLand(i)) {
          edge = true;
          break;
        }
      }
    if (edge) {
      dist[i] = 1;
      frontier.push(i);
    }
  }
  for (let d = 2; d <= 4 && frontier.length; d++) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % W;
      const y = Math.floor(i / W);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (dist[j] !== -1 || isLand(j) !== isLand(i)) continue;
          dist[j] = d;
          next.push(j);
        }
    }
    frontier = next;
  }
  const th = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const d = dist[i] === -1 ? 4 : dist[i];
    if (isLand(i)) {
      const t = tiles[i];
      if (flat[i] || t === Tile.Road || t === Tile.Pad) th[i] = G;
      else {
        const x = i % W;
        const y = Math.floor(i / W);
        const bump = d >= 3 ? (Math.sin(x * 0.55 + y * 0.2) + Math.sin(y * 0.47 - x * 0.31)) * 1.4 : 0;
        th[i] = G * LAND_STEPS[d - 1] + bump;
      }
    } else th[i] = -DEPTH_STEPS[d - 1];
  }
  // Two blur passes near the shore round off the tile staircase; flat tiles keep their height.
  for (let pass = 0; pass < 2; pass++) {
    const src = th.slice();
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (flat[i] || tiles[i] === Tile.Road || tiles[i] === Tile.Pad || tiles[i] === Tile.Bridge) continue;
        if (dist[i] === -1 || dist[i] > 2) continue;
        let sum = src[i] * 4;
        let wsum = 4;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const w = dx && dy ? 1 : 2;
            sum += src[i + dy * W + dx] * w;
            wsum += w;
          }
        const v = sum / wsum;
        // Never let blur push land under water or sea above it: the sim's coastline stays put.
        th[i] = isLand(i) ? Math.max(0.6, v) : Math.min(-0.8, v);
      }
  }
  return th;
}

/**
 * Draws the ground: grass, sand, dirt and paving, each with its own texture,
 * bumps and roughness, blended with ragged edges. Adds wet sand at the
 * waterline, seabed caustics and drifting cloud shadows.
 */
function patchGroundShader(mat: THREE.Material, uniforms: { uTime: { value: number } }) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { tNoise: { value: noiseTexture() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float shade;\nattribute vec4 cover;\nvarying vec3 vGround;\nvarying float vShade;\nvarying vec4 vCover;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvShade = shade;\nvCover = cover;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGround;
varying float vShade;
varying vec4 vCover;
uniform float uTime;
uniform sampler2D tNoise;
float gRough;
float gBump;
${BUMP_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec2 p = vGround.xz;
  float h = vGround.y;
#ifdef PLAIN
  // Slow devices: two lookups, flat covers, soft edges.
  vec4 n = texture2D(tNoise, p * 0.017);
  vec4 w = max(vCover + vec4(n.g - 0.5, 0.0, 0.0, 0.0) * step(0.02, vCover.x) * step(vCover.x, 0.98), 0.0);
  w = max(w - max(max(w.x, w.y), max(w.z, w.w)) + 0.3, 0.0);
  w /= w.x + w.y + w.z + w.w;
  vec3 c = (mix(vec3(0.10, 0.15, 0.03), vec3(0.19, 0.22, 0.05), n.r) * w.x + vec3(0.58, 0.46, 0.28) * w.y + vec3(0.30, 0.22, 0.135) * w.z + vec3(0.28) * w.w) * (0.72 + 0.5 * n.g);
  c *= vShade * (1.0 - 0.4 * (1.0 - smoothstep(0.6, 2.2, h)));
  c = mix(c, vec3(0.04, 0.07, 0.06), smoothstep(2.0, 9.0, -h) * 0.8);
  diffuseColor.rgb = c;
#else
  // The same tile at three unrelated scales hides the repetition.
  vec4 far = texture2D(tNoise, p * 0.00093);
  vec4 big = texture2D(tNoise, p.yx * 0.0041);
  // Two turned copies break up the visible tiling of the middle scale.
  vec4 mid = mix(texture2D(tNoise, p * 0.017), texture2D(tNoise, mat2(0.8, 0.6, -0.6, 0.8) * p * 0.0121), smoothstep(0.35, 0.65, big.g));
  vec4 sml = texture2D(tNoise, p.yx * 0.071);

  // Grass: lush and dry patches, mown-looking clumps, bare spots.
  vec3 grass = mix(vec3(0.075, 0.130, 0.026), vec3(0.200, 0.235, 0.050), big.r);
  grass = mix(grass, vec3(0.290, 0.240, 0.095), smoothstep(0.55, 0.95, far.r * 0.6 + mid.r * 0.5) * 0.55);
  grass *= 0.55 + 0.6 * mid.g + 0.35 * sml.g;
  // Sand: ripples and shell specks.
  float ripple = sin(p.x * 0.16 + p.y * 0.42 + big.r * 14.0) * 0.5 + 0.5;
  vec3 sand = mix(vec3(0.50, 0.38, 0.215), vec3(0.66, 0.53, 0.33), mid.r);
  sand *= 0.86 + 0.10 * ripple + 0.16 * sml.g;
  sand = mix(sand, vec3(0.82, 0.76, 0.64), smoothstep(0.90, 0.97, sml.b) * 0.5);
  // Dirt road: packed earth, gravel, darker damp patches.
  float stones = smoothstep(0.45, 0.8, sml.b);
  vec3 dirt = mix(vec3(0.215, 0.150, 0.088), vec3(0.370, 0.285, 0.180), mid.r * 0.7 + big.r * 0.4);
  dirt = mix(dirt, vec3(0.42, 0.38, 0.31) * (0.6 + 0.6 * mid.g), stones * 0.55);
  dirt *= 0.8 + 0.35 * sml.g;
  // Paving: concrete slabs with dark joints and stains.
  vec2 sl = abs(fract(p / 16.0) - 0.5) * 16.0;
  float jw = fwidth(p.x) + fwidth(p.y);
  float slab = smoothstep(0.15, 0.5 + jw, 8.0 - max(sl.x, sl.y));
  vec3 pave = vec3(0.30, 0.305, 0.29) * (0.72 + 0.4 * mid.r + 0.2 * sml.g) * (0.5 + 0.5 * slab);
  pave *= 1.0 - smoothstep(0.88, 1.0, mid.a) * 0.4;

  // Ragged, height-aware blending instead of soft fades.
  vec4 w = vCover;
  float rag = (mid.g * 0.5 + sml.g * 0.3 + big.r * 0.2 - 0.5) * 1.5;
  w += vec4(rag, -rag * 0.4, -rag * 0.3 + stones * 0.12, 0.0) * step(0.02, w) * (1.0 - step(0.98, w));
  float m = max(max(w.x, w.y), max(w.z, w.w));
  w = max(w - (m - 0.22), 0.0);
  w /= w.x + w.y + w.z + w.w;
  vec3 c = grass * w.x + sand * w.y + dirt * w.z + pave * w.w;
  gRough = 0.95 * w.x + 0.9 * w.y + 0.92 * w.z + 0.75 * w.w;
  gBump = (mid.g * 1.3 + sml.g * 0.8) * w.x + (ripple * 0.35 + sml.g * 0.35) * w.y + (stones * 0.8 + sml.g * 0.4 + mid.g * 0.5) * w.z + (slab * 0.5 + sml.g * 0.1) * w.w;

  // Scorch marks: charred, with ragged edges.
  float burn = smoothstep(0.80, 0.45, vShade + (mid.r - 0.5) * 0.25);
  c *= min(vShade, 1.0);
  c = mix(c, vec3(0.022, 0.018, 0.015) * (0.6 + sml.g), burn * 0.8);

  // Detail finer than a pixel only makes noise.
  gBump *= 1.0 - 0.75 * smoothstep(0.22, 0.6, fwidth(p.x) + fwidth(p.y) * 0.5);
  // Where materials meet the height jumps; keep that out of the bumps.
  gBump *= smoothstep(0.7, 1.0, max(max(w.x, w.y), max(w.z, w.w)));

  // Wet sand at the waterline, then the seabed with moving caustics.
  float swash = sin(uTime * 0.8 + big.r * 9.0) * 0.35;
  float wet = 1.0 - smoothstep(0.6, 2.2, h + swash);
  c *= mix(vec3(1.0), vec3(0.50, 0.47, 0.44), wet);
  gRough = mix(gRough, 0.28, wet * step(0.0, h));
  gBump *= 1.0 - wet * 0.7;
  float deep = clamp(-h / 9.0, 0.0, 1.0);
  c = mix(c, vec3(0.05, 0.09, 0.07) * (0.5 + big.r), smoothstep(0.25, 0.9, deep + (mid.r - 0.5) * 0.4) * 0.8);
  float ca = texture2D(tNoise, p * 0.012 + vec2(uTime * 0.010, uTime * 0.006)).a * texture2D(tNoise, p.yx * 0.015 - vec2(uTime * 0.008, uTime * 0.012)).a;
  c += vec3(0.9, 1.0, 0.85) * ca * 1.6 * smoothstep(0.0, 1.5, -h) * (1.0 - deep) * 0.35;

  // Cloud shadows drifting across the islands.
  float cl = texture2D(tNoise, p * 0.00045 + vec2(uTime * 0.0022, uTime * 0.0009)).r;
  c *= 1.0 - smoothstep(0.52, 0.78, cl) * 0.34;
  diffuseColor.rgb = c;
#endif
}`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#ifndef PLAIN\nnormal = bumpNormal(-vViewPosition, normal, gBump, 1.0);\n#endif');
  };
}
