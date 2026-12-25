// Read-only aim prediction for the HUD reticle: where a drone's dive would
// end, or where the helicopter's guns would hit. Uses the same contact rules
// as the real thing (diveContact, projectile hits) so the reticle never lies.

import { otherSide, type GameState, type Vehicle } from '../entities';
import { dist } from '../math';
import { FPV, HEIGHT, PLAYER, PROJECTILE, VEHICLES } from '../tuning';
import { structAt } from '../world';
import { missileTarget, nearestTarget, targetHeight } from './combat';

export interface AimPoint {
  x: number;
  y: number;
  /** Something hostile is in the way (the shot or dive would hit it). */
  locked: boolean;
  /** Path from the vehicle to the point, for drawing a guide line. */
  fromX: number;
  fromY: number;
}

const STEP = 6;

/** What a seat view's crosshair sits on, for every vehicle. `h` is its height. */
export function sightPoint(s: GameState, v: Vehicle): { x: number; y: number; h: number; locked: boolean } {
  const G = HEIGHT.ground;
  const nose = aimPoint(s, v);
  if (nose) return { x: nose.x, y: nose.y, h: nose.locked ? G + 10 : G, locked: nose.locked };
  if (v.type === 'boat') {
    // The missiles are what the player aims; out of missiles, the gun.
    const tg = v.mines > 0 ? missileTarget(s, v) : nearestTarget(s, v.side, v.x, v.y, PLAYER.boatGun.range, true, v.a);
    if (tg) return { x: tg.e.x, y: tg.e.y, h: targetHeight(tg), locked: true };
    const r = v.mines > 0 ? PLAYER.boatMissile.range : PLAYER.boatGun.range;
    return { x: v.x + Math.cos(v.a) * r, y: v.y + Math.sin(v.a) * r, h: G + 6, locked: false };
  }
  if (v.type === 'jeep') {
    const p = gunAim(s, v);
    return { x: p.x, y: p.y, h: G + 9, locked: p.locked };
  }
  // The tank's turret and the launcher's rockets pick the nearest target themselves.
  const tank = v.type === 'tank';
  const tg = nearestTarget(s, v.side, v.x, v.y, tank ? PLAYER.tankAimRange : PLAYER.rocket.range, !tank, v.a);
  if (tg && !tank) return { x: tg.e.x, y: tg.e.y, h: targetHeight(tg), locked: true };
  const ca = Math.cos(v.ta);
  const sa = Math.sin(v.ta);
  const range = tank ? PLAYER.tankShell.speed * PLAYER.tankShell.life : 300;
  const foe = otherSide(v.side);
  for (let d = 16; d <= range; d += STEP) {
    const x = v.x + ca * d;
    const y = v.y + sa * d;
    const st = structAt(s, x, y);
    if ((st && st.alive && st.side === foe) || (tg && dist(tg.e.x, tg.e.y, x, y) < 16)) return { x, y, h: G + 12, locked: true };
  }
  return { x: v.x + ca * range, y: v.y + sa * range, h: G + 12, locked: false };
}

/** Reticle for vehicles that aim with their nose: the drone and the helicopter. */
export function aimPoint(s: GameState, v: Vehicle): AimPoint | null {
  if (v.type === 'fpv') return fpvAim(s, v);
  if (v.type === 'heli') return gunAim(s, v);
  return null;
}

function fpvAim(s: GameState, v: Vehicle): AimPoint {
  const foe = otherSide(v.side);
  // Distance the dive still covers (all of it, if it has not started yet).
  const left = FPV.diveSpeed * Math.max(0, FPV.diveTime - v.dive);
  const ca = Math.cos(v.a);
  const sa = Math.sin(v.a);
  const ev = s.sides[foe].vehicle;
  for (let d = 0; d <= left; d += STEP) {
    const x = v.x + ca * d;
    const y = v.y + sa * d;
    const st = structAt(s, x, y);
    if (st && st.alive && st.side === foe) return { x, y, locked: true, fromX: v.x, fromY: v.y };
    for (const u of s.units) if (u.side === foe && u.hp > 0 && dist(u.x, u.y, x, y) < (u.kind === 'boss' ? 46 : 18)) return { x, y, locked: true, fromX: v.x, fromY: v.y };
    if (ev && ev.sink === 0 && dist(ev.x, ev.y, x, y) < VEHICLES[ev.type].radius + 10) return { x, y, locked: true, fromX: v.x, fromY: v.y };
  }
  return { x: v.x + ca * left, y: v.y + sa * left, locked: false, fromX: v.x, fromY: v.y };
}

function gunAim(s: GameState, v: Vehicle): AimPoint {
  const foe = otherSide(v.side);
  const g = v.type === 'jeep' ? PLAYER.jeepGun : PLAYER.heliGun;
  const range = g.speed * g.life;
  const ca = Math.cos(v.a);
  const sa = Math.sin(v.a);
  const ev = s.sides[foe].vehicle;
  const x0 = v.x + ca * g.muzzle;
  const y0 = v.y + sa * g.muzzle;
  for (let d = 0; d <= range; d += STEP) {
    const x = x0 + ca * d;
    const y = y0 + sa * d;
    for (const u of s.units)
      if (u.side === foe && u.hp > 0 && dist(u.x, u.y, x, y) < PROJECTILE.hitRadius * (u.kind === 'boss' ? 3 : 1)) return { x, y, locked: true, fromX: v.x, fromY: v.y };
    if (ev && ev.sink === 0 && dist(ev.x, ev.y, x, y) < VEHICLES[ev.type].radius + 4)
      return { x, y, locked: true, fromX: v.x, fromY: v.y };
    const st = structAt(s, x, y);
    if (st && st.alive && st.side === foe) return { x, y, locked: true, fromX: v.x, fromY: v.y };
  }
  return { x: x0 + ca * range, y: y0 + sa * range, locked: false, fromX: v.x, fromY: v.y };
}
