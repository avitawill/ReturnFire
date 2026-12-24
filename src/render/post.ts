// The finishing pipeline: the scene is drawn into a multisampled HDR buffer,
// then contact shadows (SSAO), bloom, filmic tone mapping, a light grade and a
// vignette are applied. Every step handles split screen (one rectangle per view).

import * as THREE from 'three';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LEVELS = 5;

const AO_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth;
uniform vec4 rect;   // view rectangle in buffer uv: x, y, w, h
uniform vec2 tanHalf;
uniform vec2 nearFar;
uniform float radius;
float linZ(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  return nearFar.x * nearFar.y / (nearFar.y - d * (nearFar.y - nearFar.x));
}
vec3 viewPos(vec2 uv) {
  float z = linZ(rect.xy + uv * rect.zw);
  return vec3((uv * 2.0 - 1.0) * tanHalf * z, -z);
}
void main() {
  vec3 p = viewPos(vUv);
  vec3 dx = dFdx(p), dy = dFdy(p);
  vec3 n = normalize(cross(dx, dy));
  // Sixteen rotations in a 4x4 tile: the composite's 4x4 blur cancels them exactly.
  ivec2 px = ivec2(gl_FragCoord.xy) & 3;
  float ign = (float(((px.x * 2 + px.y) & 3) * 4 + ((px.y * 3 + px.x) & 3)) + 0.5) / 16.0;
  float occ = 0.0;
  const int N = 12;
  for (int i = 0; i < N; i++) {
    float r = (float(i) + 0.5) / float(N);
    float a = (float(i) * 2.3999632 + ign * 6.2831853);
    vec2 o = vec2(cos(a), sin(a)) * sqrt(r) * radius / -p.z / tanHalf * 0.5;
    vec2 uv = vUv + o;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
    vec3 v = viewPos(uv) - p;
    float d2 = dot(v, v);
    occ += max(0.0, dot(v, n) - 0.4) / (d2 + 6.0) * max(0.0, 1.0 - d2 / (radius * radius * 1.6));
  }
  float ao = clamp(1.0 - occ * 11.0 / float(N), 0.0, 1.0);
  gl_FragColor = vec4(ao, 0.0, 0.0, 1.0);
}`;

const DOWN_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 texel;
uniform float first;
vec3 s(vec2 o) {
  vec3 c = min(texture2D(tMap, vUv + o * texel).rgb, vec3(24.0));
  // Keep only what is brighter than white, with a soft knee.
  if (first > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(0.95, 2.2, l);
    // Karis average: a single hot pixel must not flicker.
    c /= 1.0 + l * 0.15;
  }
  return c;
}
void main() {
  vec3 c = s(vec2(0.0)) * 4.0 + s(vec2(1.0, 1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, -1.0));
  gl_FragColor = vec4(c / 8.0, 1.0);
}`;

const UP_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 texel;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(tMap, vUv + vec2(-1.0, 0.0) * texel * 2.0).rgb;
  c += texture2D(tMap, vUv + vec2(1.0, 0.0) * texel * 2.0).rgb;
  c += texture2D(tMap, vUv + vec2(0.0, 1.0) * texel * 2.0).rgb;
  c += texture2D(tMap, vUv + vec2(0.0, -1.0) * texel * 2.0).rgb;
  c += texture2D(tMap, vUv + vec2(1.0, 1.0) * texel).rgb * 2.0;
  c += texture2D(tMap, vUv + vec2(-1.0, 1.0) * texel).rgb * 2.0;
  c += texture2D(tMap, vUv + vec2(1.0, -1.0) * texel).rgb * 2.0;
  c += texture2D(tMap, vUv + vec2(-1.0, -1.0) * texel).rgb * 2.0;
  gl_FragColor = vec4(c / 12.0, 1.0);
}`;

const FINAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAO;
uniform vec4 rect;
uniform vec2 aoTexel;
uniform float useAO;
uniform float exposure;
vec3 aces(vec3 x) {
  // Stephen Hill's fit of the ACES RRT+ODT (same curve three.js uses).
  const mat3 A = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 B = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  x = A * (x / 0.6);
  x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081);
  return clamp(B * x, 0.0, 1.0);
}
void main() {
  vec2 uv = rect.xy + vUv * rect.zw;
  vec3 c = texture2D(tScene, uv).rgb;
  if (useAO > 0.5) {
    float ao = 0.0;
    for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++)
      ao += texture2D(tAO, uv + (vec2(float(x), float(y)) - 1.5) * aoTexel).r;
    ao /= 16.0;
    // Bright things (fire, highlights) are light sources: do not darken them.
    float l = dot(c, vec3(0.3, 0.6, 0.1));
    c *= mix(ao, 1.0, smoothstep(0.9, 2.0, l));
  }
  c += texture2D(tBloom, uv).rgb * 0.32;
  c = aces(c * exposure);
  // Grade: cool shadows, warm lights, a touch more punch.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.16);
  c *= mix(vec3(0.95, 0.99, 1.06), vec3(1.025, 1.0, 0.965), smoothstep(0.05, 0.6, l));
  vec2 q = vUv - 0.5;
  c *= 1.0 - smoothstep(0.18, 0.75, dot(q, q) * 1.5) * 0.5;
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  // Dither away banding in the sea and smoke.
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

/** One view's rectangle in device pixels, origin bottom-left. */
export interface PostView {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Null for views without depth effects (the skull). */
  camera: THREE.PerspectiveCamera | null;
}

export class PostPipeline {
  readonly target: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget | null = null;
  private mips: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mAO: THREE.ShaderMaterial;
  private mDown: THREE.ShaderMaterial;
  private mUp: THREE.ShaderMaterial;
  private mFinal: THREE.ShaderMaterial;
  exposure = 1;
  /** Contact shadows can be switched off to save time. */
  aoOn = true;

  constructor(samples: number, withAO: boolean) {
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples });
    this.target.scissorTest = true;
    if (withAO) {
      this.target.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
      this.ao = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
      this.ao.scissorTest = true;
    }
    for (let i = 0; i < LEVELS; i++) this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    const mk = (frag: string, uniforms: Record<string, unknown>, blending: THREE.Blending = THREE.NoBlending) => {
      const u: Record<string, THREE.IUniform> = {};
      for (const k in uniforms) u[k] = { value: uniforms[k] };
      return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: u, depthTest: false, depthWrite: false, blending, toneMapped: false });
    };
    this.mAO = mk(AO_FRAG, { tDepth: null, rect: new THREE.Vector4(), tanHalf: new THREE.Vector2(), nearFar: new THREE.Vector2(), radius: 15 });
    this.mDown = mk(DOWN_FRAG, { tMap: null, texel: new THREE.Vector2(), first: 0 });
    this.mUp = mk(UP_FRAG, { tMap: null, texel: new THREE.Vector2() }, THREE.AdditiveBlending);
    this.mFinal = mk(FINAL_FRAG, { tScene: null, tBloom: null, tAO: null, rect: new THREE.Vector4(), aoTexel: new THREE.Vector2(), useAO: 0, exposure: 1 });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mFinal);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  setSize(w: number, h: number) {
    if (this.target.width === w && this.target.height === h) return;
    this.target.setSize(w, h);
    this.ao?.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.mips.forEach((m, i) => m.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
  }

  /** Points rendering at one view's rectangle of the HDR buffer. */
  begin(r: THREE.WebGLRenderer, v: PostView) {
    this.target.viewport.set(v.x, v.y, v.w, v.h);
    this.target.scissor.set(v.x, v.y, v.w, v.h);
    r.setRenderTarget(this.target);
  }

  private pass(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    r.setRenderTarget(to);
    r.render(this.scene, this.cam);
  }

  /** Runs the effects and writes every view to the canvas. */
  finish(r: THREE.WebGLRenderer, views: PostView[]) {
    const { width: W, height: H } = this.target;
    const autoClear = r.autoClear;
    r.autoClear = false;
    if (this.ao && this.aoOn) {
      const u = this.mAO.uniforms;
      u.tDepth.value = this.target.depthTexture;
      for (const v of views) {
        if (!v.camera) continue;
        u.rect.value.set(v.x / W, v.y / H, v.w / W, v.h / H);
        const t = Math.tan((v.camera.fov * Math.PI) / 360);
        u.tanHalf.value.set(t * v.camera.aspect, t);
        u.nearFar.value.set(v.camera.near, v.camera.far);
        this.ao.viewport.set(v.x / 2, v.y / 2, v.w / 2, v.h / 2);
        this.ao.scissor.copy(this.ao.viewport);
        this.pass(r, this.mAO, this.ao);
      }
    }
    let src: THREE.WebGLRenderTarget = this.target;
    for (let i = 0; i < LEVELS; i++) {
      this.mDown.uniforms.tMap.value = src.texture;
      this.mDown.uniforms.texel.value.set(1 / src.width, 1 / src.height);
      this.mDown.uniforms.first.value = i === 0 ? 1 : 0;
      this.pass(r, this.mDown, this.mips[i]);
      src = this.mips[i];
    }
    for (let i = LEVELS - 1; i > 0; i--) {
      this.mUp.uniforms.tMap.value = this.mips[i].texture;
      this.mUp.uniforms.texel.value.set(0.5 / this.mips[i].width, 0.5 / this.mips[i].height);
      this.pass(r, this.mUp, this.mips[i - 1]);
    }
    const f = this.mFinal.uniforms;
    f.tScene.value = this.target.texture;
    f.tBloom.value = this.mips[0].texture;
    f.tAO.value = this.ao?.texture ?? null;
    if (this.ao) f.aoTexel.value.set(1 / this.ao.width, 1 / this.ao.height);
    f.exposure.value = this.exposure;
    r.setRenderTarget(null);
    const pr = r.getPixelRatio();
    for (const v of views) {
      f.rect.value.set(v.x / W, v.y / H, v.w / W, v.h / H);
      f.useAO.value = this.ao && this.aoOn && v.camera ? 1 : 0;
      r.setViewport(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissor(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      this.pass(r, this.mFinal, null);
    }
    r.autoClear = autoClear;
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.ao?.dispose();
    for (const m of this.mips) m.dispose();
    for (const m of [this.mAO, this.mDown, this.mUp, this.mFinal]) m.dispose();
    this.quad.geometry.dispose();
  }
}
