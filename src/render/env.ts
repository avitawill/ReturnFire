// Image-based lighting: a small procedural afternoon sky, prefiltered so metal,
// glass and water reflect something believable.

import * as THREE from 'three';

/** Direction from the ground towards the sun. */
export const SUN_DIR = new THREE.Vector3(-320, 560, 300).normalize();

export function skyEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { sun: { value: SUN_DIR } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
varying vec3 vDir;
uniform vec3 sun;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  vec3 c = mix(vec3(0.80, 0.86, 0.90), vec3(0.16, 0.36, 0.72), pow(up, 0.55));
  // Broken cloud.
  vec2 p = d.xz / (up + 0.18) * 1.6;
  float n = noise(p) * 0.55 + noise(p * 2.1) * 0.3 + noise(p * 4.3) * 0.15;
  c = mix(c, vec3(1.25, 1.2, 1.12), smoothstep(0.5, 0.75, n) * smoothstep(0.02, 0.2, up));
  float s = max(dot(d, sun), 0.0);
  c += vec3(1.0, 0.72, 0.42) * (pow(s, 12.0) * 0.9 + pow(s, 180.0) * 9.0);
  // Warm light bounced off the ground.
  c = mix(c, vec3(0.24, 0.23, 0.15), smoothstep(0.02, -0.12, d.y));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
  const gen = new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(scene, 0.01, 0.1, 100);
  gen.dispose();
  mat.dispose();
  return rt;
}
