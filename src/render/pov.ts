// The view from inside a vehicle. It rides on the vehicle's model and swoops
// between the overhead camera and the seat when switched, launched or lost.

import * as THREE from 'three';
import type { Vehicle } from '../sim/entities';
import { adiff, clamp } from '../sim/math';
import { VEHICLES, type VehicleType } from '../sim/tuning';
import { skyMesh } from './env';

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
  // The drone's own camera.
  fpv: { at: [6.8, 3, 0], tilt: 0.22, fov: 84 },
};

/** How far the seat view sees; the haze is solid there. */
export const POV_FAR = 1900;

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _look = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _o = new THREE.Vector3();

export class PovView {
  /** 0 = overhead, 1 = in the seat. */
  blend = 0;
  private pos = new THREE.Vector3();
  private quat = new THREE.Quaternion();
  private fov = 62;
  private id = -1;
  private yaw = 0;
  private roll = 0;

  /** Moves `cam` (already placed by the overhead camera) towards the seat. */
  update(cam: THREE.PerspectiveCamera, dt: number, on: boolean, v: Vehicle | null, model: THREE.Object3D | null, shake: number, calm: boolean) {
    const want = on && v ? 1 : 0;
    this.blend = calm ? want : clamp(this.blend + (want ? dt : -dt) / 0.9, 0, 1);
    if (this.blend === 0) return;
    if (v && model) {
      const seat = SEATS[v.type];
      if (v.id !== this.id) {
        this.id = v.id;
        this.yaw = v.a;
        this.roll = 0;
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

  /** Middle of the ground worth sharp shadows, in front of the seat. */
  focus(cam: THREE.PerspectiveCamera, out: THREE.Vector3, reach: number) {
    cam.getWorldDirection(_o).setY(0).normalize();
    return out.copy(cam.position).addScaledVector(_o, reach).setY(0);
  }
}

/** The sky, only drawn for seat views (the overhead camera never sees it). */
export function povSky(haze: THREE.Color): THREE.Mesh {
  const sky = skyMesh(POV_FAR, haze);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.visible = false;
  return sky;
}
