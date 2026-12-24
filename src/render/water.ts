// The sea: depth-tinted, reflective water with two layers of drifting waves,
// surf that rolls onto the beaches and whitecaps offshore.

import * as THREE from 'three';
import { TILE } from '../sim/tuning';
import type { Terrain } from './terrain';
import { noiseTexture, waveTexture } from './textures';

export class Water {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;
  private heights: THREE.DataTexture;

  constructor(terrain: Terrain, worldW: number, worldH: number, plain = false) {
    this.heights = terrain.heightTexture();
    const step = worldW / (terrain.NX - 1);
    this.uniforms = {
      uTime: { value: 0 },
      tHeight: { value: this.heights },
      tWave: { value: waveTexture() },
      tNoise: { value: noiseTexture() },
      /** World to height-texture uv: scale, then half a texel. */
      uGrid: { value: new THREE.Vector4(1 / step, 1 / step, terrain.NX, terrain.NZ) },
    };
    const span = Math.max(worldW, worldH) * 6;
    const look = { color: '#ffffff', transparent: true, depthWrite: false };
    const mat: THREE.Material = plain ? new THREE.MeshPhongMaterial({ ...look, shininess: 90, specular: '#8a8f86' }) : new THREE.MeshStandardMaterial({ ...look, roughness: 0.1 });
    if (plain) mat.defines = { ...mat.defines, PLAIN: 1 };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vSea;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = (modelMatrix * vec4(position, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec2 vSea;
uniform float uTime;
uniform sampler2D tHeight;
uniform sampler2D tWave;
uniform sampler2D tNoise;
uniform vec4 uGrid;
vec3 seaN;
float seaFoam;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec2 p = vSea;
  vec2 huv = (p * uGrid.xy + 0.5) / uGrid.zw;
  vec2 inside = step(vec2(0.0), huv) * step(huv, vec2(1.0));
  // The seabed mesh stops at the map border: fade to opaque deep water before it.
  vec2 rim = min(p, (uGrid.zw - 1.0) / uGrid.xy - p);
  float open = inside.x * inside.y * smoothstep(0.0, 110.0, min(rim.x, rim.y));
  float bed = mix(-18.0, texture2D(tHeight, huv).r, open);
  float depth = max(0.0, -bed);
  vec3 a = texture2D(tWave, p * 0.0046 + vec2(uTime * 0.013, uTime * 0.008)).rgb;
  vec3 b = texture2D(tWave, p.yx * 0.0113 + vec2(-uTime * 0.017, uTime * 0.021)).rgb;
#ifdef PLAIN
  vec3 c = b;
#else
  vec3 c = texture2D(tWave, p * 0.031 + vec2(uTime * 0.04, -uTime * 0.03)).rgb;
#endif
  float calm = smoothstep(0.0, 5.0, depth);
  vec2 n = ((a.xy - 0.5) * 0.9 + (b.xy - 0.5) * 0.7 + (c.xy - 0.5) * 0.35) * mix(0.25, 0.55, calm);
  seaN = normalize(vec3(n.x, 1.0, n.y));
  // Colour by depth: clear turquoise shallows to deep blue-green.
  vec3 shallow = vec3(0.060, 0.330, 0.320);
  vec3 deep = vec3(0.004, 0.052, 0.088);
  float k = 1.0 - exp(-depth * 0.20);
  float crest = a.b * 0.6 + b.b * 0.4;
  vec3 col = mix(shallow, deep, k) * (0.72 + 0.55 * crest);
  float alpha = mix(1.0, mix(0.22, 0.95, 1.0 - exp(-depth * 0.32)), smoothstep(0.0, 0.5, open));
  // Surf: bands that travel towards the beach and break up into lace.
  vec4 nz = texture2D(tNoise, p * 0.013 + vec2(uTime * 0.006, 0.0));
#ifdef PLAIN
  float lace = nz.a;
#else
  float lace = texture2D(tNoise, p * 0.021 + (b.xy - 0.5) * 0.10 + uTime * 0.004).a;
#endif
  float phase = depth * 1.15 + uTime * 0.85 + nz.r * 5.0;
  float band = pow(0.5 + 0.5 * sin(phase), 5.0) * (1.0 - smoothstep(1.0, 6.5, depth));
  float edge = 1.0 - smoothstep(0.0, 0.9 + 0.5 * sin(uTime * 0.8 + nz.r * 9.0), depth);
  seaFoam = clamp(edge * 0.95 + band * smoothstep(0.30, 0.75, lace + nz.g * 0.45) * 0.85, 0.0, 1.0);
#ifndef PLAIN
  // Whitecaps on the open sea.
  float gusts = texture2D(tNoise, p * 0.0011 + uTime * 0.0015).r;
  float cap = smoothstep(0.80, 0.93, crest + (gusts - 0.62) * 0.35) * smoothstep(0.45, 0.8, nz.g + c.b * 0.25) * calm;
  seaFoam = max(seaFoam, cap * 0.35);
#endif
  col = mix(col, vec3(0.80, 0.86, 0.86), seaFoam);
  diffuseColor = vec4(col, max(alpha, seaFoam * 0.92));
}`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.13, 0.9, seaFoam);')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(seaN, 0.0)).xyz);');
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(span, span), mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(worldW / 2, 0, worldH / 2);
    this.mesh.renderOrder = 1;
    this.mesh.receiveShadow = true;
  }

  update(time: number) {
    this.uniforms.uTime.value = time;
  }

  dispose() {
    this.heights.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export const SEA_FLOOR = '#0c2c33';
export const worldSpan = (W: number, H: number) => Math.max(W, H) * TILE * 6;
