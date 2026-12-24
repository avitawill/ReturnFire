// Shader additions for models: surface detail (grime, mortar joints, scratches,
// sandbag weave) with matching roughness, metalness and bumps, and wind for
// foliage. Works on MeshStandardMaterial with RGBA vertex colours whose alpha
// holds the surface kind (see SURFACE in build.ts).

import * as THREE from 'three';
import { noiseTexture } from './textures';

/** Shared by everything that moves with time. */
export const windUniforms = {
  uTime: { value: 0 },
  /** Vehicles pushing the grass aside: x, z, radius. */
  uPush: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
};

/** Perturbs a view-space normal from a height value (Mikkelsen bump mapping). */
export const BUMP_GLSL = /* glsl */ `
vec3 bumpNormal(vec3 pos, vec3 n, float h, float k) {
  vec3 sx = dFdx(pos), sy = dFdy(pos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2) * k / max(abs(det), 1e-6);
  // Limit the slope: a jump between two pixels must not turn the surface away from the light.
  float l = length(g);
  return normalize(n - g * min(1.0, 0.55 / max(l, 1e-4)));
}`;

export function applySurfaceShader<T extends THREE.Material>(mat: T, plain = false): T {
  if (plain) mat.defines = { ...mat.defines, PLAIN: 1 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tNoise = { value: noiseTexture() };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nvarying vec3 vObjN;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vObj = position;
vObjN = normal;
#ifdef USE_INSTANCING
  vObj += vec3(instanceMatrix[3].x, 0.0, instanceMatrix[3].z) * 0.37;
#endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vObj;
varying vec3 vObjN;
uniform sampler2D tNoise;
float sRough;
float sMetal;
float sBump;
${BUMP_GLSL}
vec4 triNoise(vec3 p, vec3 w) {
  return texture2D(tNoise, p.zy) * w.x + texture2D(tNoise, p.xz) * w.y + texture2D(tNoise, p.xy) * w.z;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  int kind = int(floor(vColor.a * 8.0));
  diffuseColor.a = opacity;
#ifdef PLAIN
  sRough = 0.85;
  sMetal = 0.0;
  sBump = 0.0;
#else
  vec3 w = pow(abs(normalize(vObjN)), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec4 big = triNoise(vObj * 0.011, w);
  vec4 sml = triNoise(vObj * 0.05, w);
  sRough = 0.9;
  sMetal = 0.0;
  sBump = 0.0;
  vec3 dust = vec3(0.30, 0.24, 0.16);
  if (kind == 1) {
    // Military paint: faded patches, streaks, chips down to bare metal, dust near the ground.
    diffuseColor.rgb *= 0.82 + 0.36 * big.r;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33))), 0.12 + 0.18 * sml.r);
    float chip = smoothstep(0.80, 0.90, sml.g * 0.7 + big.g * 0.4);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.29, 0.27), chip * 0.55);
    sRough = 0.40 + 0.25 * sml.r;
    sMetal = 0.15 + chip * 0.5;
    sBump = sml.g * 0.10;
  } else if (kind == 2) {
    diffuseColor.rgb *= 0.75 + 0.5 * sml.r;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.11, 0.06), smoothstep(0.6, 0.85, big.r) * 0.35);
    sRough = 0.34 + 0.3 * sml.g;
    sMetal = 0.7;
    sBump = sml.g * 0.08;
  } else if (kind == 3) {
    diffuseColor.rgb = mix(diffuseColor.rgb, dust, 0.12 + 0.35 * sml.r);
    sBump = sml.b * 0.25;
  } else if (kind == 4) {
    // Coursed stone blocks with recessed joints.
    vec2 q = w.y > 0.5 ? vObj.xz : (w.x > w.z ? vObj.zy : vObj.xy);
    q += (sml.rg - 0.5) * 0.5;
    vec2 b = q / vec2(9.0, 4.6);
    b.x += 0.5 * mod(floor(b.y), 2.0);
    vec2 id = floor(b);
    vec2 e = abs(fract(b) - 0.5) * vec2(9.0, 4.6);
    float joint = min(4.5 - e.x, 2.3 - e.y);
    float fw = fwidth(q.x) + fwidth(q.y);
    float face = smoothstep(0.1, 0.55 + fw, joint);
    float rnd = fract(sin(dot(id, vec2(41.3, 289.1))) * 43758.5);
    float fade = 1.0 - smoothstep(0.8, 2.5, fw);
    diffuseColor.rgb *= mix(1.0, (0.80 + 0.36 * rnd), fade) * (0.75 + 0.5 * sml.r);
    diffuseColor.rgb *= vec3(1.0) + (rnd - 0.5) * vec3(0.10, 0.02, -0.08) * fade;
    diffuseColor.rgb *= mix(1.0, 0.45 + 0.55 * face, fade);
    // Damp and moss creeping up from the ground.
    float moss = smoothstep(16.0, 0.0, vObj.y) * smoothstep(0.35, 0.75, big.r);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.15, 0.06), moss * 0.45);
    sBump = (face * 0.7 + sml.g * 0.35) * fade;
    sRough = 0.88;
  } else if (kind == 5) {
    // Poured concrete: blotches and rain streaks on the sides.
    float streak = texture2D(tNoise, vec2((vObj.x + vObj.z) * 0.06, vObj.y * 0.006)).r;
    diffuseColor.rgb *= 0.74 + 0.4 * big.r + 0.12 * sml.g;
    diffuseColor.rgb *= 1.0 - (1.0 - w.y) * smoothstep(0.5, 0.8, streak) * 0.3;
    diffuseColor.rgb *= 1.0 - smoothstep(0.86, 1.0, big.a) * 0.25;
    sBump = sml.g * 0.2;
    sRough = 0.85;
  } else if (kind == 6) {
    diffuseColor.rgb *= 0.72 + 0.5 * sml.r;
    sBump = sml.g * 0.3 + sml.b * 0.15;
    sRough = 1.0;
  } else {
    diffuseColor.rgb *= 0.85 + 0.3 * sml.r;
    sBump = sml.g * 0.12;
  }
#endif
}`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sMetal;')
      // Seen from close up (seat view) the relief would break into blocks, so it eases off.
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#ifndef PLAIN\nnormal = bumpNormal(-vViewPosition, normal, sBump * smoothstep(0.02, 0.3, length(fwidth(vObj))), 1.6);\n#endif');
  };
  mat.customProgramCacheKey = () => (plain ? 'surface-plain' : 'surface');
  return mat;
}

/** Leaves and grass: wind sway, both faces lit like the outside, light glowing through. */
export function applyFoliageShader<T extends THREE.Material>(mat: T, grass: boolean): T {
  mat.side = THREE.DoubleSide;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, windUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uPush[4];')
      .replace(
        '#include <project_vertex>',
        `
{
  vec3 o = instanceMatrix[3].xyz;
  float gust = 0.6 + 0.4 * sin(uTime * 0.7 + o.x * 0.006 + o.z * 0.004);
  float hgt = position.y;
  ${
    grass
      ? `float bend = hgt * hgt * 0.035;
  transformed.xz += bend * gust * vec2(sin(uTime * 2.6 + o.x * 0.05 + o.z * 0.03) + 0.7, cos(uTime * 2.1 + o.z * 0.05) * 0.6);
  vec3 wp = (instanceMatrix * vec4(transformed, 1.0)).xyz;
  for (int i = 0; i < 4; i++) {
    vec2 d = wp.xz - uPush[i].xy;
    float l = length(d);
    float k = (1.0 - smoothstep(uPush[i].z * 0.55, uPush[i].z, l));
    wp.xz += d / max(l, 0.5) * k * hgt * 0.6;
    wp.y -= k * hgt * 0.7;
  }
  transformed = wp;`
      : `float bend = max(0.0, hgt - 6.0) * 0.03;
  transformed.xz += bend * gust * vec2(sin(uTime * 1.5 + o.x * 0.03) + 0.5, cos(uTime * 1.2 + o.z * 0.03) * 0.7);
  // Leaves flutter a little on their own.
  transformed += normal * sin(uTime * 4.0 + dot(position, vec3(1.3, 0.7, 1.9)) + o.x) * 0.22 * step(6.0, hgt);
  transformed = (instanceMatrix * vec4(transformed, 1.0)).xyz;`
  }
}
vec4 mvPosition = viewMatrix * modelMatrix * vec4(transformed, 1.0);
gl_Position = projectionMatrix * mvPosition;`,
      )
      // The instance transform is already applied above.
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a = 1.0;')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
  };
  mat.customProgramCacheKey = () => (grass ? 'grass' : 'foliage');
  return mat;
}
