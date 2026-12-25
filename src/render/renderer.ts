// Owns the WebGL renderer and the scene. Builds everything from a GameState,
// reacts to sim events, and draws one viewport per player.

import * as THREE from 'three';
import type { GameState, Side } from '../sim/entities';
import type { SimEvent } from '../sim/events';
import { TILE, VEHICLES } from '../sim/tuning';
import { ActorView } from './actors';
import { LOAD_STEPS } from './autodetail';
import { FollowCamera } from './camera';
import { Effects } from './effects';
import { usePlainMaterials } from './build';
import { POV_FAR, PovView, povSky, type View } from './pov';
import { sightPoint } from '../sim/systems/aim';
import { SUN_DIR, skyEnvironment } from './env';
import { PostPipeline, type PostView } from './post';
import { ReticleView } from './reticle';
import { SkullScene } from './skull';
import { WorldView } from './worldview';

export type Quality = 'low' | 'medium' | 'high';

interface QualityPreset {
  shadows: boolean;
  shadowMap: number;
  maxDpr: number;
  flashes: boolean;
  /** Particle budget. */
  density: number;
  /** Grass and scenery. */
  scenery: number;
  /** HDR pipeline: MSAA samples, or 0 to draw straight to the canvas. */
  samples: number;
  /** Screen-space contact shadows. */
  ao: boolean;
}

export const QUALITY: Record<Quality, QualityPreset> = {
  high: { shadows: true, shadowMap: 4096, maxDpr: 2, flashes: true, density: 1, scenery: 1, samples: 4, ao: true },
  medium: { shadows: true, shadowMap: 2048, maxDpr: 1.5, flashes: true, density: 0.8, scenery: 0.45, samples: 4, ao: false },
  low: { shadows: false, shadowMap: 512, maxDpr: 1, flashes: false, density: 0.5, scenery: 0, samples: 0, ao: false },
};

export interface ViewSpec {
  /** Whose vehicle this view follows. */
  side: Side;
  /** Seconds since the laughing skull appeared in this view, or null. */
  skull?: number | null;
  /** Which camera (default: overhead). */
  view?: View;
  /** Viewport in CSS pixels, origin top-left. */
  x: number;
  y: number;
  w: number;
  h: number;
}

const EXPOSURE = 0.85;
const UP = new THREE.Vector3(0, 1, 0);
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _t = new THREE.Vector3();
const _f = new THREE.Vector3();
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private sun: THREE.DirectionalLight;
  private state: GameState | null = null;
  world: WorldView | null = null;
  actors: ActorView | null = null;
  effects: Effects | null = null;
  reticles: ReticleView | null = null;
  private reticleSides: Side[] = [];
  readonly cameras: FollowCamera[] = [];
  private seats: PovView[] = [];
  private sky: THREE.Mesh;
  private haze = new THREE.Color('#aebfc4');
  private clear = new THREE.Color('#9db9c4');
  /** Where each side's crosshair falls in its view (0..1 from the top left), in seat views. */
  readonly sights: ({ x: number; y: number; locked: boolean } | null)[] = [null, null];
  private preset: QualityPreset;
  private post: PostPipeline | null = null;
  private envMap: THREE.WebGLRenderTarget | null = null;
  private reducedMotion: boolean;
  quality: Quality;
  private skullScene: SkullScene | null = null;

  constructor(canvas: HTMLCanvasElement, quality: Quality, reducedMotion: boolean) {
    this.quality = quality;
    this.preset = QUALITY[quality];
    this.reducedMotion = reducedMotion;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setScissorTest(true);
    this.renderer.shadowMap.enabled = this.preset.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Filmic response: bright highlights roll off instead of clipping (explosions, sand).
    // With the HDR pipeline on, three skips this and the final pass does the same.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = EXPOSURE;
    if (this.preset.samples) {
      this.post = new PostPipeline(this.preset.samples, this.preset.ao);
      this.post.exposure = EXPOSURE;
    }
    const sky = new THREE.Color('#9db9c4');
    this.scene.background = sky;
    this.scene.fog = new THREE.Fog(sky, 600, 2000);
    // Sky light comes from the environment map; the sun is warm and lowish for long shadows.
    // Slow devices get a plain two-colour sky light instead.
    usePlainMaterials(quality === 'low');
    if (quality === 'low') this.scene.add(new THREE.HemisphereLight(0xc4dcf2, 0x6b6a48, 1.9));
    else {
      this.envMap = skyEnvironment(this.renderer);
      this.scene.environment = this.envMap.texture;
      this.scene.environmentIntensity = 0.75;
    }
    this.sky = povSky(this.haze);
    this.scene.add(this.sky);
    this.sun = new THREE.DirectionalLight(0xffdcae, 4.2);
    this.sun.castShadow = this.preset.shadows;
    this.sun.shadow.mapSize.set(this.preset.shadowMap, this.preset.shadowMap);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.7;
    this.sun.shadow.radius = 1.6;
    this.scene.add(this.sun, this.sun.target);
  }

  /** Current load step (0 = the preset's full detail). */
  private load = 0;
  private css = { w: 0, h: 0 };

  /** Sheds or restores detail (see autodetail.ts). */
  setLoad(level: number) {
    if (level === this.load) return;
    this.load = level;
    const l = LOAD_STEPS[level];
    if (this.post) this.post.aoOn = l.ao;
    this.world?.setGrass(l.grass);
    if (this.css.w) this.resize(this.css.w, this.css.h);
  }

  /** Sculpts the skull ahead of time, so its first laugh does not stutter. */
  prepareSkull() {
    this.skullScene ??= new SkullScene();
  }

  /** (Re)build the scene for a new game. */
  setState(state: GameState) {
    if (this.world) this.scene.remove(this.world.group);
    if (this.actors) this.scene.remove(this.actors.group);
    if (this.effects) this.scene.remove(this.effects.group);
    this.state = state;
    this.world = new WorldView(state, this.preset.scenery, this.quality === 'low');
    this.world.setGrass(LOAD_STEPS[this.load].grass);
    this.actors = new ActorView(state, this.world.terrain);
    this.actors.setBarSides(this.enemiesOf(this.reticleSides));
    this.effects = new Effects(state, this.world.terrain, {
      flashes: this.preset.flashes,
      density: this.preset.density,
      reducedMotion: this.reducedMotion,
    });
    this.reticles = new ReticleView(this.world.terrain);
    this.reticles.setSides(this.reticleSides);
    this.scene.add(this.world.group, this.actors.group, this.effects.group, this.reticles.group);
    const W = state.world.W * TILE;
    const H = state.world.H * TILE;
    this.cameras.length = 0;
    this.seats = [new PovView(), new PovView()];
    this.sights[0] = this.sights[1] = null;
    for (const side of [0, 1] as Side[]) {
      const sd = state.sides[side];
      this.cameras.push(new FollowCamera(sd.padX, sd.padY, W, H));
    }
  }

  /** Opponents of the local players: their vehicles get a health bar. */
  private enemiesOf(local: Side[]): Side[] {
    return ([0, 1] as Side[]).filter((s) => local.includes(s === 0 ? 1 : 0));
  }

  /** Sides played on this machine: they get an aiming reticle. */
  setLocalSides(sides: Side[]) {
    this.reticleSides = sides;
    this.reticles?.setSides(sides);
    this.actors?.setBarSides(this.enemiesOf(sides));
  }

  onEvents(events: readonly SimEvent[]) {
    for (const e of events) {
      this.world?.onEvent(e);
      this.actors?.onEvent(e);
      this.effects?.onEvent(e);
    }
  }

  /** Size the drawing buffer to the canvas' CSS size. */
  resize(cssW: number, cssH: number) {
    this.css = { w: cssW, h: cssH };
    const dpr = Math.min(this.preset.maxDpr, window.devicePixelRatio || 1) * LOAD_STEPS[this.load].scale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cssW, cssH, false);
    this.post?.setSize(this.renderer.domElement.width, this.renderer.domElement.height);
  }

  /** Advance animations by `dt` real seconds and draw every view. */
  draw(dt: number, time: number, views: ViewSpec[], orbit: boolean) {
    const s = this.state;
    if (!s || !this.world || !this.actors || !this.effects) return;
    this.world.update(dt, time);
    this.actors.update(dt, time);
    this.effects.update(dt);
    this.reticles?.update(s, time);
    const size = this.renderer.getSize(new THREE.Vector2());
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    const pr = this.renderer.getPixelRatio();
    const done: PostView[] = [];
    /** Draws one view into the HDR buffer, or straight to the canvas without one. */
    const drawView = (v: ViewSpec, scene: THREE.Scene, camera: THREE.PerspectiveCamera, ao: boolean) => {
      const y = size.y - v.y - v.h;
      if (this.post) {
        const pv = { x: Math.round(v.x * pr), y: Math.round(y * pr), w: Math.round(v.w * pr), h: Math.round(v.h * pr), camera: ao ? camera : null };
        this.post.begin(this.renderer, pv);
        done.push(pv);
      } else {
        this.renderer.setViewport(v.x, y, v.w, v.h);
        this.renderer.setScissor(v.x, y, v.w, v.h);
      }
      this.renderer.render(scene, camera);
    };
    for (const v of views) {
      if (v.skull != null) {
        this.skullScene ??= new SkullScene();
        this.skullScene.pose(v.skull, v.w / Math.max(1, v.h));
        drawView(v, this.skullScene.scene, this.skullScene.camera, false);
        continue;
      }
      const cam = this.cameras[v.side];
      cam.resize(v.w, v.h);
      cam.orbit = orbit;
      const veh = s.sides[v.side].vehicle;
      const target = veh ? { x: veh.x, y: veh.y, a: veh.a, fly: VEHICLES[veh.type].fly } : null;
      const shake = this.effects.shakeAt(cam.x, cam.y);
      const { tx, tz, D } = cam.update(dt, target, shake);
      const seat = this.seats[v.side];
      seat.update(cam.camera, dt, s, orbit ? 'top' : (v.view ?? 'top'), veh, this.actors.vehicleRoot(v.side), shake, this.reducedMotion);
      const k = seat.blend;
      const fog = this.scene.fog as THREE.Fog;
      fog.near = lerp(D * 1.25, 420, k);
      fog.far = lerp(D * 3.4, POV_FAR, k);
      fog.color.lerpColors(this.clear, this.haze, k);
      this.sky.visible = k > 0;
      this.sky.position.copy(cam.camera.position);
      // Snap the shadow frustum to whole texels, or shadow edges crawl as the camera moves.
      const ext = lerp(D * 0.98, 380, k);
      const texel = (ext * 2) / this.preset.shadowMap;
      _r.crossVectors(UP, SUN_DIR).normalize();
      _u.crossVectors(SUN_DIR, _r);
      _t.set(tx, 0, tz - 30);
      if (k > 0) _t.lerp(seat.focus(cam.camera, _f, 270), k);
      const a = _t.dot(_r);
      const b = _t.dot(_u);
      _t.addScaledVector(_r, Math.round(a / texel) * texel - a).addScaledVector(_u, Math.round(b / texel) * texel - b);
      if (this.preset.shadows) {
        const sc = this.sun.shadow.camera;
        sc.left = -ext;
        sc.right = ext;
        sc.top = ext;
        sc.bottom = -ext;
        sc.near = 50;
        sc.far = 2400;
        sc.updateProjectionMatrix();
      }
      this.sun.position.copy(_t).addScaledVector(SUN_DIR, 1200);
      this.sun.target.position.copy(_t);
      this.sun.target.updateMatrixWorld();
      this.effects.setViewScale(cam.pixelScale(v.h) * this.renderer.getPixelRatio());
      const marker = this.reticles?.marker(v.side);
      const marked = marker?.visible ?? false;
      if (marker && k > 0.5) marker.visible = false;
      drawView(v, this.scene, cam.camera, true);
      if (marker) marker.visible = marked;
      let sight: { x: number; y: number; locked: boolean } | null = null;
      if (k === 1 && veh && v.view && v.view !== 'top' && veh.sink === 0) {
        const p = sightPoint(s, veh);
        _f.set(p.x, p.h, p.y).project(cam.camera);
        // Right underneath the vehicle counts as behind the eye: show it at the bottom.
        const seen = _f.z < 1;
        sight = { x: seen ? _f.x * 0.5 + 0.5 : 0.5, y: seen ? 0.5 - _f.y * 0.5 : 1, locked: p.locked };
      }
      this.sights[v.side] = sight;
    }
    this.post?.finish(this.renderer, done);
  }

  dispose() {
    this.post?.dispose();
    this.envMap?.dispose();
    this.renderer.dispose();
  }
}
