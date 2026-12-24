// The laughing skull shown when a vehicle is lost and on defeat.

import * as THREE from 'three';
import { jawOpen, LAUGH_LENGTH } from '../audio/laugh';

/** Ellipsoid: centre, radii. */
type Blob = [number, number, number, number, number, number];
const both = (list: Blob[]): Blob[] => list.flatMap(([x, y, z, a, b, c]) => (x ? [[x, y, z, a, b, c], [-x, y, z, a, b, c]] : [[x, y, z, a, b, c]]) as Blob[]);
/** Braincase, brow, face, cheekbones, upper jaw. */
const CRANIUM = both([[0, 0.42, -0.12, 0.92, 0.95, 1.1], [0, -0.2, 0.36, 0.52, 0.6, 0.58], [0.36, 0.42, 0.74, 0.33, 0.1, 0.2], [0.53, -0.13, 0.5, 0.2, 0.14, 0.26], [0.68, -0.08, 0.12, 0.12, 0.1, 0.4], [0, -0.62, 0.62, 0.36, 0.2, 0.3], [0, 0.02, 0.86, 0.09, 0.22, 0.12]]);
/** Eye sockets, nose, temples, hollows below the cheekbones. */
const SOCKETS = both([[0.35, 0.12, 0.95, 0.23, 0.21, 0.36], [0.075, -0.24, 0.98, 0.085, 0.17, 0.24], [1.02, 0.18, 0.42, 0.22, 0.32, 0.34], [0.58, -0.5, 0.62, 0.17, 0.22, 0.34]]);
const JAW = both([[0, -0.5, 0.66, 0.3, 0.15, 0.2], [0.24, -0.42, 0.5, 0.2, 0.15, 0.3], [0.43, -0.3, 0.2, 0.13, 0.17, 0.34], [0.55, -0.02, -0.02, 0.1, 0.36, 0.17]]);

/** Sculpts a solid by wrapping a sphere onto smoothly merged ellipsoids, minus others. */
function sculpt(centre: THREE.Vector3, add: Blob[], cut: Blob[]): THREE.BufferGeometry {
  const dist = (p: THREE.Vector3, [x, y, z, a, b, c]: Blob) => (Math.sqrt(((p.x - x) / a) ** 2 + ((p.y - y) / b) ** 2 + ((p.z - z) / c) ** 2) - 1) * Math.min(a, b, c);
  const smin = (a: number, b: number, k: number) => {
    const h = Math.max(0, k - Math.abs(a - b)) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  const body = (p: THREE.Vector3) => add.reduce((d, e) => smin(d, dist(p, e), 0.16), 9);
  const solid = (p: THREE.Vector3) => cut.reduce((d, e) => -smin(-d, dist(p, e), 0.07), body(p));
  const g = new THREE.SphereGeometry(1, 112, 80);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const dir = new THREE.Vector3();
  const p = new THREE.Vector3();
  const light = new THREE.Color('#d8c9a2');
  const dark = new THREE.Color('#1a0a06');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).normalize();
    // March inwards from outside until the surface.
    let t = 1.7;
    for (let k = 0; k < 32 && t > 0.02; k++) {
      const d = solid(p.copy(centre).addScaledVector(dir, t));
      if (d < 0.004) break;
      t -= Math.max(0.006, d * 0.85);
    }
    p.copy(centre).addScaledVector(dir, Math.max(0.02, t));
    // Hollows go dark; old bone is mottled.
    const depth = Math.min(1, Math.max(0, -body(p) * 5.5));
    const mottle = 0.9 + 0.07 * Math.sin(p.x * 9 + Math.sin(p.y * 7) * 2) * Math.sin(p.z * 8 + p.y * 5) + 0.04 * Math.sin(p.x * 31 + p.y * 23) * Math.sin(p.z * 27);
    c.copy(light).multiplyScalar(mottle).lerp(dark, depth);
    pos.setXYZ(i, p.x, p.y, p.z);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

let shapes: { cranium: THREE.BufferGeometry; jaw: THREE.BufferGeometry } | null = null;
/** Sculpted once and kept: changing the quality setting makes a new scene. */
const skullShapes = () => (shapes ??= { cranium: sculpt(new THREE.Vector3(0, 0.05, 0.1), CRANIUM, SOCKETS), jaw: sculpt(new THREE.Vector3(0, -0.36, 0.3), JAW, []) });

export class SkullScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  private skull = new THREE.Group();
  private jaw = new THREE.Group();
  private eyes: THREE.Mesh[] = [];

  constructor() {
    const s = this.scene;
    s.background = new THREE.Color('#0a0304');
    // A smouldering red glow behind the head.
    const back = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 20),
      new THREE.ShaderMaterial({
        depthWrite: false,
        vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec2 vP; void main() { float d = length(vP * vec2(0.8, 1.0)); gl_FragColor = vec4(vec3(0.20, 0.022, 0.012) * exp(-d * d * 0.13) + vec3(0.004, 0.001, 0.001), 1.0); }',
      }),
    );
    back.position.z = -5;
    s.add(back);
    s.add(new THREE.HemisphereLight(0x8a93a8, 0x3a0d06, 0.55));
    const light = (c: number, k: number, x: number, y: number, z: number) => {
      const l = new THREE.DirectionalLight(c, k);
      l.position.set(x, y, z);
      s.add(l);
    };
    light(0xffe6c0, 3.4, -3, 4, 3.2);
    light(0xff5530, 2.6, 3.2, -1.6, -0.6);
    light(0xff6a3a, 0.8, -1, -4, 1.6);
    const bone = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58 });
    const tooth = new THREE.MeshStandardMaterial({ color: '#d9cba4', roughness: 0.35 });
    // Far above white, so the eyes bloom.
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 1.1, 0.25) });
    const sk = this.skull;
    s.add(sk);
    sk.add(new THREE.Mesh(skullShapes().cranium, bone));
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 12), glow);
      eye.position.set(sx * 0.35, 0.1, 0.72);
      sk.add(eye);
      this.eyes.push(eye);
    }
    const teeth = (par: THREE.Object3D, y: number, z: number, h: number, w: number) => {
      for (let i = 0; i < 10; i++) {
        const a = (i - 4.5) * 0.185;
        const t = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), tooth);
        t.scale.set(Math.abs(i - 4.5) < 1 ? 0.105 : 0.088, h, 0.09);
        t.position.set(Math.sin(a) * w, y, z + Math.cos(a) * 0.36);
        t.rotation.y = a;
        par.add(t);
      }
    };
    teeth(sk, -0.8, 0.56, 0.27, 0.36);
    this.jaw.position.set(0, -0.7, -0.1);
    sk.add(this.jaw);
    this.jaw.add(new THREE.Mesh(skullShapes().jaw, bone));
    teeth(this.jaw, -0.27, 0.62, 0.24, 0.34);
  }

  /** Pose for time `t` since the skull appeared, in a viewport of aspect `asp`. */
  pose(t: number, asp: number) {
    // The laugh starts 0.25 s after the skull appears; the jaw follows its syllables.
    const open = t - 0.25 < LAUGH_LENGTH ? jawOpen(t - 0.25) : 0;
    this.jaw.rotation.x = open * 0.42;
    this.skull.rotation.set(-0.08 - open * 0.1, Math.sin(t * 0.9) * 0.4, Math.sin(t * 0.6) * 0.08);
    // Rises into view during the first second.
    this.skull.position.y = open * 0.06 + Math.min(0, (t - 1) * 1.6) * -1.2;
    const e = 0.6 + 0.4 * Math.sin(t * 9);
    for (const o of this.eyes) o.scale.setScalar(0.8 + e * 0.5);
    this.camera.aspect = asp;
    this.camera.updateProjectionMatrix();
    // Leave room below for the end-screen sheet; narrower views need more distance.
    const d = asp < 0.75 ? 11 : asp < 1.2 ? 10 : 7;
    this.camera.position.set(0, 0, d);
    this.camera.lookAt(0, asp < 1.2 ? -1.3 : -0.9, 0);
  }
}
