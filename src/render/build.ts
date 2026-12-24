// Builds models from primitives, merged into a single geometry with vertex
// colours (one draw call per moving part). The colour's alpha channel is not
// transparency: it says what the surface is made of (see SURFACE), so a single
// shader can draw paint, steel, rubber, stone, sandbags and so on.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applySurfaceShader } from './surface';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _c = new THREE.Color();

export const SURFACE = { matte: 0, paint: 1, metal: 2, rubber: 3, stone: 4, concrete: 5, cloth: 6, foliage: 7 } as const;
export type Surface = keyof typeof SURFACE;
/** Alpha value encoding a surface kind. */
export const surfaceAlpha = (s: Surface) => (SURFACE[s] + 0.5) / 8;

export interface PartOpts {
  /** Euler rotation (radians). */
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  /** What it is made of (default: looked up from the colour, else the builder's default). */
  s?: Surface;
}

/** Box with chamfered edges whose normals blend across the chamfer, so edges catch the light. */
export function chamferBox(w: number, h: number, d: number, c = Math.min(0.55, Math.min(w, h, d) * 0.16)): THREE.BufferGeometry {
  const H = [w / 2, h / 2, d / 2];
  const pos: number[] = [];
  const nor: number[] = [];
  // Corner vertex belonging to the face on `axis`.
  const vert = (sg: number[], axis: number) => {
    const p = [0, 1, 2].map((k) => sg[k] * (k === axis ? H[k] : H[k] - c));
    const n = [0, 0, 0];
    n[axis] = sg[axis];
    return { p, n };
  };
  type V = ReturnType<typeof vert>;
  const tri = (a: V, b: V, e: V) => {
    // Wind so the face points away from the centre.
    const [ax, ay, az] = a.p;
    const u = [b.p[0] - ax, b.p[1] - ay, b.p[2] - az];
    const v = [e.p[0] - ax, e.p[1] - ay, e.p[2] - az];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const out = n[0] * (a.n[0] + b.n[0] + e.n[0]) + n[1] * (a.n[1] + b.n[1] + e.n[1]) + n[2] * (a.n[2] + b.n[2] + e.n[2]);
    for (const q of out > 0 ? [a, b, e] : [a, e, b]) {
      pos.push(...q.p);
      nor.push(...q.n);
    }
  };
  const quad = (a: V, b: V, e: V, f: V) => {
    tri(a, b, e);
    tri(a, e, f);
  };
  const S = [-1, 1];
  for (let ax = 0; ax < 3; ax++) {
    const u = (ax + 1) % 3;
    const v = (ax + 2) % 3;
    const sg = (a: number, b: number, e: number) => {
      const r = [0, 0, 0];
      r[ax] = a;
      r[u] = b;
      r[v] = e;
      return r;
    };
    for (const s of S) quad(vert(sg(s, -1, -1), ax), vert(sg(s, 1, -1), ax), vert(sg(s, 1, 1), ax), vert(sg(s, -1, 1), ax));
    // Edges parallel to `ax`, between faces u and v.
    for (const a of S) for (const b of S) quad(vert(sg(-1, a, b), u), vert(sg(1, a, b), u), vert(sg(1, a, b), v), vert(sg(-1, a, b), v));
  }
  for (const x of S) for (const y of S) for (const z of S) tri(vert([x, y, z], 0), vert([x, y, z], 1), vert([x, y, z], 2));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/**
 * Smooth body through elliptical cross-sections along x:
 * [x, centre y, half height, half width, squareness 0..1].
 */
export function loft(sections: [number, number, number, number, number?][], seg = 16): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = sections.length;
  for (const [x, cy, hh, hw, sq = 0] of sections)
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const e = 1 - sq * 0.65;
      const sp = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), e);
      pos.push(x, cy + sp(Math.sin(a)) * hh, sp(Math.cos(a)) * hw);
    }
  for (let i = 0; i < n - 1; i++)
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k;
      const b = i * seg + ((k + 1) % seg);
      idx.push(a, a + seg, b, b, a + seg, b + seg);
    }
  for (const [i, flip] of [[0, false], [n - 1, true]] as const) {
    const [x, cy] = sections[i];
    const c = pos.length / 3;
    pos.push(x, cy, 0);
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k;
      const b = i * seg + ((k + 1) % seg);
      idx.push(c, flip ? b : a, flip ? a : b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Orient outwards whatever direction the sections run in.
  const p = (k: number) => new THREE.Vector3().fromArray(pos, idx[k] * 3);
  let vol = 0;
  for (let k = 0; k < idx.length; k += 3) vol += p(k).dot(p(k + 1).cross(p(k + 2)));
  if (vol < 0) for (let k = 0; k < idx.length; k += 3) [idx[k], idx[k + 1]] = [idx[k + 1], idx[k]];
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class ModelBuilder {
  private parts: THREE.BufferGeometry[] = [];
  /** Surface by colour, for palettes and named materials. */
  private lookup: Record<string, Surface>;
  private fallback: Surface;

  constructor(lookup: Record<string, Surface> = {}, fallback: Surface = 'matte') {
    this.lookup = lookup;
    this.fallback = fallback;
  }

  /** Adds a geometry. Pass `color: null` to keep an existing (RGBA) colour attribute. */
  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation | null, x: number, y: number, z: number, o: PartOpts = {}): this {
    const geo = g.index ? g.toNonIndexed() : g.clone();
    geo.deleteAttribute('uv');
    _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    _q.setFromEuler(_e);
    _m.compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1));
    geo.applyMatrix4(_m);
    if (color !== null || !geo.attributes.color) {
      _c.set(color ?? '#ffffff');
      const a = surfaceAlpha(o.s ?? this.lookup[String(color)] ?? this.fallback);
      const n = geo.attributes.position.count;
      const col = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) col.set([_c.r, _c.g, _c.b, a], i * 4);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    }
    this.parts.push(geo);
    g.dispose();
    return this;
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, o?: PartOpts) {
    return this.add(chamferBox(w, h, d), color, x, y, z, o);
  }

  /** Plain box for tiny or hidden parts, where a chamfer would be wasted. */
  brick(w: number, h: number, d: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, o?: PartOpts) {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, o);
  }

  /** Cylinder along Y unless `axis` says otherwise. */
  cyl(r1: number, r2: number, h: number, seg: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, axis: 'y' | 'x' | 'z' = 'y', o: PartOpts = {}) {
    const rot: PartOpts = axis === 'x' ? { rz: -Math.PI / 2 } : axis === 'z' ? { rx: Math.PI / 2 } : {};
    return this.add(new THREE.CylinderGeometry(r1, r2, h, seg), color, x, y, z, { ...rot, ...o });
  }

  sphere(r: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, o: PartOpts = {}, ws = 16, hs = 10, half = false) {
    return this.add(new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI), color, x, y, z, o);
  }

  cone(r: number, h: number, seg: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, o: PartOpts = {}) {
    return this.add(new THREE.ConeGeometry(r, h, seg), color, x, y, z, o);
  }

  torus(r: number, t: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, o: PartOpts = {}, seg = 16) {
    return this.add(new THREE.TorusGeometry(r, t, 6, seg), color, x, y, z, o);
  }

  /** Extruded 2D outline (in the XY plane), extruded along Z, centred, with bevelled edges. */
  prism(shape: [number, number][], depth: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, o: PartOpts = {}, bevel = 0.4) {
    const s = new THREE.Shape(shape.map(([a, b]) => new THREE.Vector2(a, b)));
    const bv = Math.min(bevel, depth * 0.25);
    const g = new THREE.ExtrudeGeometry(s, { depth: depth - bv * 2, bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelOffset: -bv, bevelSegments: 1 });
    g.translate(0, 0, -depth / 2 + bv);
    return this.add(g, color, x, y, z, o);
  }

  get empty() {
    return this.parts.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = this.parts.length ? mergeGeometries(this.parts, false) : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere();
    return g;
  }
}

const RICH = {
  matte: applySurfaceShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })) as THREE.Material,
  satin: applySurfaceShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })) as THREE.Material,
  glass: new THREE.MeshStandardMaterial({ color: '#16262c', roughness: 0.06, metalness: 0.5, envMapIntensity: 1.6 }) as THREE.Material,
};
const plainSurface = applySurfaceShader(new THREE.MeshLambertMaterial({ vertexColors: true }), true);
const PLAIN = { matte: plainSurface, satin: plainSurface, glass: new THREE.MeshPhongMaterial({ color: '#27404a', shininess: 90 }) };

/**
 * Shared materials keyed by kind. The surface shader reads what each vertex is
 * made of. Look them up when building a mesh: they depend on the quality setting.
 */
export const MATERIALS = { ...RICH };

/** Cheap flat shading for slow devices. Applies to meshes built afterwards. */
export function usePlainMaterials(plain: boolean) {
  Object.assign(MATERIALS, plain ? PLAIN : RICH);
}

export function mesh(g: THREE.BufferGeometry, mat: THREE.Material = MATERIALS.matte, shadows = true): THREE.Mesh {
  const m = new THREE.Mesh(g, mat);
  m.castShadow = shadows;
  m.receiveShadow = shadows;
  return m;
}
