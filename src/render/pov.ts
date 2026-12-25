// Views that turn with the vehicle: a chase camera behind and above it, and
// the seat inside it. Both swoop to and from the overhead camera when switched,
// launched or lost.

import * as THREE from 'three';
import type { GameState, Vehicle } from '../sim/entities';
import { adiff, clamp } from '../sim/math';
import { VEHICLES, type VehicleType } from '../sim/tuning';
import { structAt } from '../sim/world';
import { skyMesh } from './env';

/** Overhead, behind the vehicle, or inside it. */
export type View = 'top' | 'chase' | 'seat';
export const VIEWS: readonly View[] = ['top', 'chase', 'seat'];

interface Seat {
  /** Eye position on the model: forward, up, right. */
  at: [number, number, number];
  /** Downward tilt in radians. */
  tilt: number;
  fov: number;
}

const SEATS: Record<VehicleType, Seat> = {
  // Standing in the left hatch, with the main gun ahead and the machine gun at the right.
  tank: { at: [-6.5, 25.5, -2.6], tilt: 0.13, fov: 62 },
  // Above the cab.
  launcher: { at: [8.2, 21.6, 0], tilt: 0.12, fov: 62 },
  // Behind the roll-bar machine gun.
  jeep: { at: [-11, 24, 0], tilt: 0.15, fov: 66 },
  // Pilot's seat, under the rotor.
  heli: { at: [6.6, 6.2, 0], tilt: 0.24, fov: 68 },
  // On the flying bridge, over the foredeck.
  boat: { at: [-1.5, 21, 0], tilt: 0.16, fov: 66 },
  // The drone's own camera.
  fpv: { at: [6.8, 3, 0], tilt: 0.22, fov: 84 },
};

/** Chase camera: distance behind, height above, and how far ahead of the vehicle it looks. */
const CHASE: Record<VehicleType, { back: number; up: number; ahead: number }> = {
  tank: { back: 122, up: 80, ahead: 96 },
  launcher: { back: 126, up: 82, ahead: 96 },
  jeep: { back: 110, up: 72, ahead: 98 },
  heli: { back: 128, up: 62, ahead: 150 },
  boat: { back: 126, up: 74, ahead: 112 },
  fpv: { back: 84, up: 44, ahead: 130 },
};
const CHASE_FOV = 60;
/** How fast the chase camera swings round behind the vehicle. */
const SWING = 4.5;

/** How far the turning views see; the haze is solid there. */
export const POV_FAR = 1900;

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _look = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _o = new THREE.Vector3();
const _c = new THREE.Vector3();
const _cq = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

export class PovView {
  /** 0 = overhead, 1 = with the vehicle. */
  blend = 0;
  /** 0 = behind the vehicle, 1 = in its seat. */
  inside = 0;
  /** Where the chase camera stands, as a heading. */
  private swing = 0;
  /** Extra height while something tall is in the way. */
  private lift = 0;
  private pos = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private fov = 62;
  private id = -1;
  private yaw = 0;
  private roll = 0;

  /** Moves `cam` (already placed by the overhead camera) towards the chosen view. */
  update(cam: THREE.PerspectiveCamera, dt: number, s: GameState, view: View, v: Vehicle | null, model: THREE.Object3D | null, shake: number, calm: boolean) {
    const want = view !== 'top' && v ? 1 : 0;
    this.blend = calm ? want : clamp(this.blend + (want ? dt : -dt) / 0.9, 0, 1);
    if (view !== 'top') {
      const seat = view === 'seat' ? 1 : 0;
      this.inside = calm || this.blend === 0 ? seat : clamp(this.inside + (seat ? dt : -dt) / 0.6, 0, 1);
    }
    if (this.blend === 0) return;
    if (v && model) {
      const seat = SEATS[v.type];
      if (v.id !== this.id) {
        this.id = v.id;
        this.yaw = this.swing = v.a;
        this.roll = this.lift = 0;
      }
      // Lean into turns.
      const rate = clamp(adiff(v.a, this.yaw) / Math.max(dt, 1e-3), -3, 3);
      this.yaw = v.a;
      const lean = calm ? 0 : VEHICLES[v.type].fly ? 0.13 : 0.018;
      this.roll += (rate * lean - this.roll) * Math.min(1, dt * 5);
      model.updateMatrixWorld();
      this.pos.set(...seat.at).applyMatrix4(model.matrixWorld);
      // Jolts from nearby blasts.
      const j = calm ? 0 : Math.min(shake, 14);
      const r = () => (Math.random() - 0.5) * j;
      this.pos.x += r() * 0.05;
      this.pos.y = Math.max(3, this.pos.y + r() * 0.08);
      // Models face +x and cameras look along -z.
      _look.setFromEuler(_e.set(-seat.tilt + r() * 0.0022, -Math.PI / 2, -this.roll + r() * 0.003));
      this.quat.copy(model.quaternion).multiply(_look);
      this.fov = seat.fov;
      if (this.inside < 1) {
        this.chase(dt, s, v, model.position.y, r);
        const m = this.inside * this.inside * (3 - 2 * this.inside);
        this.pos.lerpVectors(_c, this.pos, m);
        this.quat.slerpQuaternions(_cq, this.quat, m);
        this.fov = CHASE_FOV + (seat.fov - CHASE_FOV) * m;
      }
    }
    const k = this.blend * this.blend * (3 - 2 * this.blend);
    _p.copy(cam.position);
    _q.copy(cam.quaternion);
    cam.position.lerpVectors(_p, this.pos, k);
    cam.quaternion.slerpQuaternions(_q, this.quat, k);
    // Tall screens need a wider lens to see anything at the sides.
    const fov = cam.aspect < 1 ? Math.min(96, this.fov + 18) : this.fov;
    cam.fov += (fov - cam.fov) * k;
    cam.near = 10 - 8.8 * k;
    cam.far = 6000 + (POV_FAR + 100 - 6000) * k;
    cam.updateProjectionMatrix();
  }

  /** Works out the chase camera's place (`_c`) and direction (`_cq`). */
  private chase(dt: number, s: GameState, v: Vehicle, y: number, r: () => number) {
    const c = CHASE[v.type];
    this.swing += adiff(v.a, this.swing) * Math.min(1, dt * SWING);
    const ca = Math.cos(this.swing);
    const sa = Math.sin(this.swing);
    // A fortress between the camera and the vehicle: look over it.
    let blocked = false;
    for (let d = 30; d <= c.back + 20 && !blocked && !VEHICLES[v.type].fly; d += 12) {
      const st = structAt(s, v.x - ca * d, v.y - sa * d);
      blocked = !!st && st.alive && st.kind === 'tower';
    }
    this.lift += ((blocked ? 1 : 0) - this.lift) * Math.min(1, dt * 3);
    const back = c.back * (1 - 0.3 * this.lift);
    _c.set(v.x - ca * back + r() * 0.12, y + c.up * (1 + 0.75 * this.lift) + r() * 0.12, v.y - sa * back + r() * 0.12);
    const ahead = c.ahead * (1 - 0.5 * this.lift);
    _m.lookAt(_c, _o.set(v.x + ca * ahead, y + 8, v.y + sa * ahead), UP);
    _cq.setFromRotationMatrix(_m);
  }

  /** Middle of the ground worth sharp shadows, in front of the seat. */
  focus(cam: THREE.PerspectiveCamera, out: THREE.Vector3, reach: number) {
    cam.getWorldDirection(_o).setY(0).normalize();
    return out.copy(cam.position).addScaledVector(_o, reach).setY(0);
  }
}

/** The sky, only drawn for views that turn with the vehicle (the overhead camera never sees it). */
export function povSky(haze: THREE.Color): THREE.Mesh {
  const sky = skyMesh(POV_FAR, haze);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.visible = false;
  return sky;
}
