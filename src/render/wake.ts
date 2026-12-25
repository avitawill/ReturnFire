// Foam left behind a boat: a ribbon through its recent positions that spreads,
// breaks up and fades. Two arms from the bow and a churned lane from the propellers.

import * as THREE from 'three';
import { noiseTexture } from './textures';

const POINTS = 72;
/** Seconds between samples and until the foam is gone. */
const EVERY = 0.05;
const AGE = 3.4;

interface Sample {
  x: number;
  y: number;
  a: number;
  /** Speed 0..1 when it was made. */
  k: number;
  age: number;
}

export class Wake {
  readonly mesh: THREE.Mesh;
  private trail: Sample[] = [];
  private acc = 0;
  private pos = new Float32Array(POINTS * 2 * 3);
  private foam = new Float32Array(POINTS * 2 * 3);
  private geo = new THREE.BufferGeometry();

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    // Across the ribbon (-1..1), age (0..1), strength.
    this.geo.setAttribute('foam', new THREE.BufferAttribute(this.foam, 3));
    const idx: number[] = [];
    for (let i = 0; i < POINTS - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    this.geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ color: '#f4fbff', transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.tNoise = { value: noiseTexture() };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 foam;\nvarying vec3 vFoam;\nvarying vec2 vAt;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFoam = foam;\nvAt = position.xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;\nvarying vec3 vFoam;\nvarying vec2 vAt;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  float u = abs(vFoam.x);
  float t = vFoam.y;
  float n = texture2D(tNoise, vAt * 0.021).r * 0.6 + texture2D(tNoise, vAt * 0.057).r * 0.4;
  float arms = smoothstep(0.5, 0.82, u) * smoothstep(1.0, 0.86, u) * (1.0 - t);
  float churn = smoothstep(0.42, 0.0, u * (0.45 + t * 1.4)) * pow(1.0 - t, 1.4);
  float f = max(arms, churn) * 1.25;
  diffuseColor.a *= smoothstep(0.62 - f * 0.62, 0.86 - f * 0.5, n) * min(1.0, f * 1.6) * vFoam.z * 0.9;
}`,
        );
    };
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  /** `at` is the boat (null when there is none); the foam it left fades by itself. */
  update(dt: number, at: { x: number; y: number; a: number; speed: number } | null) {
    for (const s of this.trail) s.age += dt;
    while (this.trail.length && this.trail[this.trail.length - 1].age > AGE) this.trail.pop();
    this.acc += dt;
    if (at) {
      const s = { x: at.x + Math.cos(at.a) * 13, y: at.y + Math.sin(at.a) * 13, a: at.a, k: at.speed, age: 0 };
      // A new boat starts a new wake.
      if (this.trail.length && Math.hypot(this.trail[0].x - s.x, this.trail[0].y - s.y) > 90) this.trail.length = 0;
      if (this.acc >= EVERY || this.trail.length < 2) {
        this.acc = 0;
        this.trail.unshift(s);
        if (this.trail.length > POINTS) this.trail.length = POINTS;
      } else this.trail[0] = s;
    }
    const n = this.trail.length;
    this.mesh.visible = n > 2;
    if (n <= 2) return;
    for (let i = 0; i < POINTS; i++) {
      const s = this.trail[Math.min(i, n - 1)];
      const t = Math.min(1, s.age / AGE);
      const w = 3 + 44 * Math.pow(t, 0.75) * (0.4 + 0.6 * s.k);
      for (const o of [-1, 1]) {
        const j = (i * 2 + (o + 1) / 2) * 3;
        this.pos[j] = s.x - Math.sin(s.a) * w * o;
        this.pos[j + 1] = 0.7;
        this.pos[j + 2] = s.y + Math.cos(s.a) * w * o;
        this.foam[j] = o;
        this.foam[j + 1] = t;
        this.foam[j + 2] = s.k;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.foam.needsUpdate = true;
  }
}
