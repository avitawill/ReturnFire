// Visual effects driven by sim events: explosions, smoke, fire, debris,
// muzzle flashes, scorch marks, dust and rocket trails.

import * as THREE from 'three';
import type { GameState } from '../sim/entities';
import type { SimEvent } from '../sim/events';
import { HEIGHT, VEHICLES } from '../sim/tuning';
import { SUN_DIR } from './env';
import type { Terrain } from './terrain';
import { noiseTexture } from './textures';

const G = HEIGHT.ground;

/** 0 = fire (additive), 1 = dark smoke, 2 = light dust/steam, 3 = spark (additive, falls). */
type PK = 0 | 1 | 2 | 3 | 4;
interface Particle {
  x: number;
  y: number;
  h: number;
  vx: number;
  vy: number;
  vh: number;
  life: number;
  max: number;
  r: number;
  k: PK;
  /** Random per particle: picks the puff's shape. */
  s?: number;
}
interface Ring {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  t: number;
  size: number;
}
interface Debris {
  x: number;
  y: number;
  h: number;
  vx: number;
  vy: number;
  vh: number;
  rx: number;
  rz: number;
  sp: number;
  life: number;
  s: number;
}
interface Fire {
  x: number;
  y: number;
  h: number;
  t: number;
  acc: number;
}
interface Shake {
  x: number;
  y: number;
  amount: number;
}

const MAX_P = 900;
const MAX_DEBRIS = 60;

const VERT = /* glsl */ `
  attribute float size;
  attribute vec4 tint;
  attribute vec2 extra; // shape seed, age 0..1
  varying vec4 vTint;
  varying vec2 vExtra;
  varying vec3 vSun;
  uniform float scale;
  uniform vec3 sun;
  void main() {
    vTint = tint;
    vExtra = extra;
    vSun = (viewMatrix * vec4(sun, 0.0)).xyz;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // Capped so a puff right in front of the camera cannot blanket the screen.
    gl_PointSize = min(size * scale / max(-mv.z, 1.0), scale * 0.25);
    gl_Position = projectionMatrix * mv;
    // Test depth as if nearer, so the flat sprite is not sliced off by the ground it sits on.
    vec4 near = projectionMatrix * vec4(mv.xy, min(mv.z + size * 0.6, -12.0), 1.0);
    gl_Position.z = near.z / near.w * gl_Position.w;
  }
`;
const FRAG = /* glsl */ `
  varying vec4 vTint;
  varying vec2 vExtra;
  varying vec3 vSun;
  uniform sampler2D tNoise;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = dot(p, p);
    if (d > 1.0) discard;
    float a0 = vExtra.x * 6.2831;
    vec2 q = mat2(cos(a0), sin(a0), -sin(a0), cos(a0)) * p;
    vec2 uv = q * 0.16 + vec2(vExtra.x * 7.3, vExtra.x * 3.1 + vExtra.y * 0.08);
    float n = texture2D(tNoise, uv).r * 0.65 + texture2D(tNoise, uv * 2.3).r * 0.35;
#ifdef FIRE
    // Hot core, cooling and tearing apart with age; far above white so it blooms.
    float body = smoothstep(0.0, 0.55, (1.0 - sqrt(d)) + (n - 0.5) * 0.9 - vExtra.y * 0.25);
    float heat = body * (0.55 + n * 0.8) * (1.0 - vExtra.y * 0.75);
    vec3 c = mix(vec3(0.7, 0.07, 0.008), vec3(1.9, 0.62, 0.10), smoothstep(0.15, 0.6, heat));
    c = mix(c, vec3(3.0, 1.7, 0.7), smoothstep(0.7, 1.1, heat));
    if (vTint.a < 0.0) { c = vec3(8.0, 4.4, 1.6) * (1.0 - d); body = 1.0 - d; }
    gl_FragColor = vec4(c * vTint.rgb, body * abs(vTint.a));
#else
    // A lumpy, sunlit ball of smoke.
    float a = smoothstep(0.0, 0.6, (1.0 - sqrt(d)) + (n - 0.5) * 1.0);
    vec3 nm = normalize(vec3(p.x, -p.y, sqrt(max(0.0, 1.0 - d))) + vec3(n - 0.5, 0.5 - n, 0.0) * 1.2);
    float l = 0.45 + 0.75 * max(0.0, dot(nm, normalize(vSun))) ;
    gl_FragColor = vec4(vTint.rgb * l * (0.7 + 0.6 * n), vTint.a * a);
#endif
  }
`;

class ParticleCloud {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private size: Float32Array;
  private tint: Float32Array;
  private extra: Float32Array;
  readonly material: THREE.ShaderMaterial;

  constructor(additive: boolean) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_P * 3);
    this.size = new Float32Array(MAX_P);
    this.tint = new Float32Array(MAX_P * 4);
    this.extra = new Float32Array(MAX_P * 2);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('extra', new THREE.BufferAttribute(this.extra, 2).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { scale: { value: 400 }, sun: { value: SUN_DIR }, tNoise: { value: noiseTexture() } },
      defines: additive ? { FIRE: 1 } : {},
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 4 : 3;
  }

  write(list: Particle[], pick: (p: Particle) => boolean) {
    let n = 0;
    for (const q of list) {
      if (!pick(q) || n >= MAX_P) continue;
      const t = Math.max(0, q.life / q.max);
      this.pos[n * 3] = q.x;
      this.pos[n * 3 + 1] = q.h;
      this.pos[n * 3 + 2] = q.y;
      let r: number;
      let gc: number;
      let b: number;
      let a: number;
      let sz: number;
      if (q.k === 0) {
        r = gc = b = 1;
        a = Math.min(1, t * 2);
        sz = q.r * (1.9 + (1 - t) * 2.3);
      } else if (q.k === 3) {
        // Negative alpha marks a spark for the shader.
        r = gc = b = 1;
        a = -Math.min(1, t * 2);
        sz = q.r;
      } else if (q.k === 1) {
        // Fresh smoke is black with soot and greys as it thins.
        r = 0.05 + 0.13 * (1 - t);
        gc = r * 0.97;
        b = r * 0.93;
        a = 0.8 * Math.min(1, t * 1.5) * Math.min(1, (1 - t) * 8 + 0.3);
        sz = q.r * (2.2 + (1 - t) * 4.2);
      } else if (q.k === 4) {
        // Sea spray.
        r = gc = b = 1.5;
        a = 0.8 * t;
        sz = q.r * (1.2 + (1 - t) * 1.8);
      } else {
        r = 0.62;
        gc = 0.55;
        b = 0.44;
        a = 0.42 * t;
        sz = q.r * (2 + (1 - t) * 3.4);
      }
      this.extra[n * 2] = q.s ?? 0;
      this.extra[n * 2 + 1] = 1 - t;
      this.size[n] = sz * 2;
      this.tint[n * 4] = r;
      this.tint[n * 4 + 1] = gc;
      this.tint[n * 4 + 2] = b;
      this.tint[n * 4 + 3] = a;
      n++;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.size as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.tint as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.extra as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Shock ring with a bright leading edge fading inwards (additive, so black is invisible). */
const RING = (() => {
  const g = new THREE.RingGeometry(0.5, 1, 56, 6).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const r = (Math.hypot(p.getX(i), p.getZ(i)) - 0.5) / 0.5;
    c.fill(r > 0.99 ? 0 : r * r * r, i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
})();

export interface EffectsOptions {
  /** Dynamic point lights for explosion flashes. */
  flashes: boolean;
  /** Particle budget multiplier (0..1). */
  density: number;
  reducedMotion: boolean;
}

export class Effects {
  readonly group = new THREE.Group();
  private parts: Particle[] = [];
  private debris: Debris[] = [];
  private fires: Fire[] = [];
  private shakes: Shake[] = [];
  private fire = new ParticleCloud(true);
  private smoke = new ParticleCloud(false);
  private debrisMesh: THREE.InstancedMesh;
  private lights: THREE.PointLight[] = [];
  private state: GameState;
  private terrain: Terrain;
  private opts: EffectsOptions;
  private rings: Ring[] = [];
  private trailAcc = 0;
  /** Time-scale request (slow motion on tower collapse). Read and cleared by the app. */
  slowMo = 0;

  constructor(state: GameState, terrain: Terrain, opts: EffectsOptions) {
    this.state = state;
    this.terrain = terrain;
    this.opts = opts;
    this.group.add(this.smoke.points, this.fire.points);
    this.debrisMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.62, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }), MAX_DEBRIS);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.frustumCulled = false;
    const c = new THREE.Color();
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisMesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      this.debrisMesh.setColorAt(i, c.set(i % 3 ? '#6f6c62' : i % 2 ? '#8d8a7c' : '#3d3c38'));
    }
    this.group.add(this.debrisMesh);
    if (opts.flashes)
      for (let i = 0; i < 2; i++) {
        const l = new THREE.PointLight('#ffb060', 0, 320, 2);
        this.lights.push(l);
        this.group.add(l);
      }
  }

  setOptions(o: Partial<EffectsOptions>) {
    Object.assign(this.opts, o);
  }

  /** Point-sprite size scale for the current viewport (pixels per world unit at distance 1). */
  setViewScale(scale: number) {
    this.fire.material.uniforms.scale.value = scale;
    this.smoke.material.uniforms.scale.value = scale;
  }

  private add(p: Particle) {
    p.s = Math.random();
    if (this.parts.length < MAX_P * 2) this.parts.push(p);
  }

  boom(x: number, y: number, s: number, h: number, quiet = false) {
    const D = this.opts.density;
    const R = Math.random;
    const n = Math.max(2, Math.floor((5 + s * 9) * D));
    for (let i = 0; i < n; i++) {
      const a = R() * 6.28;
      const v = (15 + R() * 60) * s;
      this.add({ x, y, h, vh: (15 + R() * 60) * s, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.25 + R() * 0.45 * s, max: 0.25 + 0.45 * s, r: (3.5 + R() * 6.5) * s, k: 0 });
    }
    // A rolling column of smoke outlives the fireball.
    const m = Math.floor((s >= 0.5 ? 3 + s * 6 : 1) * D);
    for (let i = 0; i < m; i++) {
      const a = R() * 6.28;
      const v = (8 + R() * 34) * s;
      const life = (0.8 + R() * 1.2) * Math.max(0.6, s);
      this.add({ x, y, h: h + R() * 6 * s, vh: (22 + R() * 38) * s, vx: Math.cos(a) * v + 7, vy: Math.sin(a) * v - 4, life, max: life, r: (4 + R() * 5) * s, k: 1 });
    }
    // Sparks.
    for (let i = 0; i < Math.floor((3 + s * 14) * D); i++) {
      const a = R() * 6.28;
      const v = (60 + R() * 190) * Math.sqrt(s);
      const life = 0.35 + R() * 0.6;
      this.add({ x, y, h, vh: (50 + R() * 170) * Math.sqrt(s), vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, r: 0.6 + R() * 0.9, k: 3 });
    }
    if (s >= 0.8) {
      if (!quiet) {
        this.flash(x, y, h);
        this.ring(x, y, h, s);
      }
      if (h < G + 25 && !quiet) {
        this.terrain.scorch(x, y, 26 * s);
        this.spawnDebris(x, y, Math.floor(s * 5), h);
        // Dust kicked outwards along the ground.
        for (let i = 0; i < Math.floor(12 * D); i++) {
          const a = (i / 12) * 6.28 + R();
          const v = (55 + R() * 45) * s;
          this.add({ x, y, h: G + 3, vh: 6 + R() * 12, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.9 + R() * 0.7, max: 1.6, r: (5 + R() * 4) * s, k: 2 });
        }
      }
      if (!quiet && !this.opts.reducedMotion) this.shakes.push({ x, y, amount: s * 5 });
    }
  }

  /** Expanding shock ring. */
  private ring(x: number, y: number, h: number, size: number) {
    const mesh = new THREE.Mesh(RING, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.1, 0.6), vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    mesh.position.set(x, Math.max(h, G + 2), y);
    mesh.scale.setScalar(0.01);
    mesh.renderOrder = 4;
    this.group.add(mesh);
    this.rings.push({ mesh, t: 0, size });
  }

  puff(x: number, y: number, h: number) {
    for (let i = 0; i < 4; i++) this.add({ x, y, h, vh: 20, vx: (Math.random() - 0.5) * 50, vy: (Math.random() - 0.5) * 50, life: 0.4, max: 0.4, r: 4, k: 2 });
  }

  private flash(x: number, y: number, h: number) {
    if (!this.lights.length) return;
    let b = this.lights[0];
    for (const l of this.lights) if (l.intensity < b.intensity) b = l;
    b.position.set(x, h + 30, y);
    b.intensity = 5 * 2000;
  }

  private spawnDebris(x: number, y: number, n: number, h: number) {
    for (let i = 0; i < n && this.debris.length < MAX_DEBRIS; i++) {
      const a = Math.random() * 6.28;
      const v = 40 + Math.random() * 120;
      this.debris.push({ x, y, h, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vh: 120 + Math.random() * 200, rx: Math.random() * 6, rz: Math.random() * 6, sp: (Math.random() - 0.5) * 12, life: 2.6 + Math.random(), s: 2 + Math.random() * 5 });
    }
  }

  /** Camera shake amount for a view looking at (x, y); decays over time. */
  shakeAt(x: number, y: number): number {
    let s = 0;
    for (const k of this.shakes) if (Math.hypot(k.x - x, k.y - y) < 500) s = Math.max(s, k.amount);
    return s;
  }

  onEvent(e: SimEvent) {
    switch (e.type) {
      case 'explosion':
        this.boom(e.x, e.y, e.size, e.h, e.quiet);
        break;
      case 'shot':
        if (e.weapon === 'shell') {
          this.add({ x: e.x, y: e.y, h: e.h, vh: 0, vx: 0, vy: 0, life: 0.12, max: 0.12, r: 8, k: 0 });
          for (let i = 0; i < 4; i++) this.add({ x: e.x, y: e.y, h: e.h, vh: 6 + Math.random() * 10, vx: (Math.random() - 0.5) * 50, vy: (Math.random() - 0.5) * 50, life: 0.7, max: 0.7, r: 3.5, k: 2 });
        } else if (e.weapon === 'gun') this.add({ x: e.x, y: e.y, h: e.h, vh: 0, vx: 0, vy: 0, life: 0.06, max: 0.06, r: 3, k: 0 });
        break;
      case 'treeCrushed':
        this.puff(e.x, e.y, G + 8);
        break;
      case 'structureDestroyed':
        if (e.kind === 'tower') {
          this.spawnDebris(e.x, e.y, 22, G + 25);
          // A ring of dust rolls out from the base as the walls come down.
          for (let i = 0; i < 28; i++) {
            const a = (i / 28) * Math.PI * 2;
            const v = 40 + Math.random() * 50;
            this.add({ x: e.x + Math.cos(a) * 26, y: e.y + Math.sin(a) * 26, h: G + 4 + Math.random() * 10, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vh: 8 + Math.random() * 14, life: 2.2 + Math.random(), max: 3, r: 10 + Math.random() * 6, k: 2 });
          }
          for (let i = 0; i < 10; i++)
            this.add({ x: e.x + (Math.random() - 0.5) * 40, y: e.y + (Math.random() - 0.5) * 40, h: G + 20 + Math.random() * 30, vx: 0, vy: 0, vh: 25 + Math.random() * 20, life: 2.5, max: 2.5, r: 14, k: 1 });
          this.fires.push({ x: e.x, y: e.y, h: G + 6, t: 14, acc: 0 });
          if (!this.opts.reducedMotion) this.slowMo = 1;
        }
        break;
      case 'unitDestroyed':
        if (e.kind === 'ptank') this.fires.push({ x: e.x, y: e.y, h: G + 8, t: 9, acc: 0 });
        break;
      case 'vehicleLost':
        if (e.cause === 'destroyed' && !VEHICLES[e.vehicle].fly) this.fires.push({ x: e.x, y: e.y, h: G + 8, t: 7, acc: 0 });
        break;
    }
  }

  update(dt: number) {
    const s = this.state;
    // Rocket trails and driving dust.
    this.trailAcc += dt;
    const emit = this.trailAcc > 1 / 30;
    if (emit) {
      this.trailAcc = 0;
      for (const b of s.projectiles)
        if (b.kind === 'rocket') {
          this.add({ x: b.x, y: b.y, h: b.h, vh: 4, vx: 0, vy: 0, life: 0.9, max: 0.9, r: 2.8, k: 2 });
          this.add({ x: b.x, y: b.y, h: b.h, vh: 0, vx: 0, vy: 0, life: 0.1, max: 0.1, r: 3, k: 0 });
        }
      for (const sd of s.sides) {
        const v = sd.vehicle;
        if (v && VEHICLES[v.type].sea && v.throttle > 0.4 && Math.random() < 0.4 + 0.6 * this.opts.density) {
          // The bow throws spray to both sides.
          const ca = Math.cos(v.a);
          const sa = Math.sin(v.a);
          for (const o of [-1, 1, -1, 1]) {
            const out = 26 + Math.random() * 26;
            const on = 60 + Math.random() * 40;
            this.add({ x: v.x + ca * 13 - sa * 5 * o, y: v.y + sa * 13 + ca * 5 * o, h: 2, vx: ca * on - sa * out * o, vy: sa * on + ca * out * o, vh: 22 + Math.random() * 22, life: 0.42, max: 0.42, r: 0.7 + Math.random() * 0.8, k: 4 });
          }
          continue;
        }
        if (!v || VEHICLES[v.type].fly || VEHICLES[v.type].sea || v.wet || v.throttle < 0.2) continue;
        if (Math.random() < 0.45 * this.opts.density)
          this.add({ x: v.x - Math.cos(v.a) * 12, y: v.y - Math.sin(v.a) * 12, h: Math.max(1, this.terrain.heightAt(v.x, v.y)) + 3, vh: 14, vx: 0, vy: 0, life: 0.6, max: 0.6, r: 3.5, k: 2 });
      }
      for (const sd of s.sides) {
        const v = sd.vehicle;
        if (v && v.sink > 0 && Math.random() < 0.6) this.add({ x: v.x + (Math.random() - 0.5) * 20, y: v.y + (Math.random() - 0.5) * 20, h: 2, vh: 20, vx: 0, vy: 0, life: 0.5, max: 0.5, r: 4, k: 2 });
      }
    }
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const q = this.parts[i];
      q.life -= dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.h += q.vh * dt;
      if (q.k === 3) q.vh -= 380 * dt;
      else if (q.k === 4) q.vh -= 130 * dt;
      const damp = Math.pow(0.94, dt * 60);
      q.vx *= damp;
      q.vy *= damp;
      if (q.life <= 0) this.parts.splice(i, 1);
    }
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.vh -= 420 * dt;
      d.h += d.vh * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rx += d.sp * dt;
      d.rz += d.sp * 0.7 * dt;
      d.life -= dt;
      const gh = Math.max(0, this.terrain.heightAt(d.x, d.y));
      if (d.h < gh) {
        d.h = gh;
        d.vh = -d.vh * 0.35;
        d.vx *= 0.55;
        d.vy *= 0.55;
        d.sp *= 0.5;
      }
      if (d.life <= 0) this.debris.splice(i, 1);
    }
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.t -= dt;
      f.acc += dt;
      const step = 0.1 / Math.max(0.25, this.opts.density);
      while (f.acc > step) {
        f.acc -= step;
        const ox = (Math.random() - 0.5) * 26;
        const oy = (Math.random() - 0.5) * 26;
        if (f.t > 3) this.add({ x: f.x + ox, y: f.y + oy, h: f.h, vh: 30 + Math.random() * 30, vx: 0, vy: 0, life: 0.5, max: 0.5, r: 5 + Math.random() * 4, k: 0 });
        this.add({ x: f.x + ox, y: f.y + oy, h: f.h + 10, vh: 45 + Math.random() * 25, vx: 12, vy: -6, life: 1.6, max: 1.6, r: 6 + Math.random() * 5, k: 1 });
      }
      if (f.t <= 0) this.fires.splice(i, 1);
    }
    for (let i = this.shakes.length - 1; i >= 0; i--) {
      this.shakes[i].amount -= dt * 20;
      if (this.shakes[i].amount <= 0) this.shakes.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = r.t / 0.4;
      r.mesh.scale.setScalar(Math.max(0.01, 62 * r.size * (1 - Math.pow(1 - Math.min(1, k), 3))));
      r.mesh.material.opacity = 0.45 * Math.max(0, 1 - k);
      if (k >= 1) {
        this.group.remove(r.mesh);
        r.mesh.material.dispose();
        this.rings.splice(i, 1);
      }
    }
    for (const l of this.lights) l.intensity = Math.max(0, l.intensity - dt * 8 * 2000);

    // Far puffs first, so near ones cover them.
    this.parts.sort((a, b) => a.y - b.y);
    this.fire.write(this.parts, (p) => p.k === 0 || p.k === 3);
    this.smoke.write(this.parts, (p) => p.k === 1 || p.k === 2 || p.k === 4);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = this.debris[i];
      if (!d) {
        m.makeScale(0, 0, 0);
      } else {
        const sc = d.s * Math.min(1, d.life);
        q.setFromEuler(e.set(d.rx, 0, d.rz));
        m.compose(new THREE.Vector3(d.x, d.h + d.s * 0.4, d.y), q, new THREE.Vector3(sc, sc, sc));
      }
      this.debrisMesh.setMatrixAt(i, m);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }
}
