// Steering from inside the vehicle: left and right turn it, up drives, down
// reverses. The sim only knows headings on the map, so this keeps the heading
// the player is steering towards and turns it into an ordinary intent.

import type { Intent, Vehicle } from '../sim/entities';
import { adiff, clamp } from '../sim/math';
import { DT, PLAYER, VEHICLES, type VehicleType } from '../sim/tuning';

/** Turn rates in radians per second: calmer than the sim's limits, which would make the view spin. */
const RATE: Record<VehicleType, number> = { heli: 1.9, tank: 1.45, launcher: 1.25, jeep: 2, fpv: 2.2, boat: 1.5 };
/** The steered heading may run ahead of the vehicle by this much (online, inputs land a little late). */
const LEAD = 0.8;

export class Driver {
  private id = -1;
  private tick = -1;
  private yaw = 0;
  private rate = 0;

  /** Rewrites `it.move` from "relative to the vehicle" to the sim's map directions. */
  apply(it: Intent, v: Vehicle | null, tick: number): Intent {
    if (!v) {
      this.id = -1;
      it.move = { x: 0, y: 0 };
      return it;
    }
    if (v.id !== this.id) {
      this.id = v.id;
      this.yaw = v.a;
      this.rate = 0;
    }
    const dead = (n: number) => (Math.abs(n) < PLAYER.deadzone ? 0 : n);
    const turn = dead(it.move.x);
    const drive = -dead(it.move.y);
    // Waiting for the other player asks again for the same tick: steer only once.
    if (tick !== this.tick) {
      this.tick = tick;
      this.rate += (turn * RATE[v.type] - this.rate) * 0.25;
      if (!turn && Math.abs(this.rate) < 0.02) this.rate = 0;
      const max = VEHICLES[v.type].turn * 0.9 * DT;
      this.yaw = v.a + clamp(adiff(this.yaw + clamp(this.rate * DT, -max, max), v.a), -LEAD, LEAD);
    }
    const turning = this.rate !== 0 || Math.abs(adiff(this.yaw, v.a)) > 0.002;
    if (!drive && !turning) {
      it.move = { x: 0, y: 0 };
      it.gear = 'pivot';
      return it;
    }
    const m = drive ? Math.max(0.2, Math.min(1, Math.abs(drive))) : 1;
    it.move = { x: Math.cos(this.yaw) * m, y: Math.sin(this.yaw) * m };
    it.gear = drive > 0 ? 'forward' : drive < 0 ? 'reverse' : 'pivot';
    return it;
  }
}
