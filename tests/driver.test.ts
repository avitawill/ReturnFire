import { describe, expect, it } from 'vitest';
import { Driver } from '../src/input/driver';
import { fromWire, Lockstep, toWire, type NetMsg } from '../src/net/lockstep';
import { createGame, idleIntent, step, type GameState, type Intent } from '../src/sim';
import { adiff } from '../src/sim/math';
import { VEHICLES, type VehicleType } from '../src/sim/tuning';

function launch(type: VehicleType): GameState {
  const s = createGame({ seed: 3, map: 'twoShores' });
  step(s, [{ ...idleIntent(), select: type }, idleIntent()]);
  expect(s.sides[0].vehicle?.type).toBe(type);
  return s;
}

/** Holds a stick position (as seen from the seat) for some ticks. */
function hold(s: GameState, d: Driver, x: number, y: number, ticks: number) {
  for (let i = 0; i < ticks; i++) {
    const it0: Intent = { ...idleIntent(), move: { x, y } };
    step(s, [d.apply(it0, s.sides[0].vehicle, s.tick), idleIntent()]);
  }
  return s.sides[0].vehicle!;
}

describe('steering from the seat', () => {
  it('drives where the vehicle points, whatever its heading', () => {
    const s = launch('heli');
    const v = s.sides[0].vehicle!;
    v.a = 0.6;
    const from = { x: v.x, y: v.y };
    hold(s, new Driver(), 0, -1, 60);
    expect(Math.atan2(v.y - from.y, v.x - from.x)).toBeCloseTo(0.6, 2);
    expect(Math.hypot(v.x - from.x, v.y - from.y)).toBeGreaterThan(VEHICLES.heli.speed * 0.9);
  });

  it('turns on the spot, right is clockwise, and stops turning on release', () => {
    for (const type of ['tank', 'jeep', 'launcher', 'heli'] as const) {
      const s = launch(type);
      const v = s.sides[0].vehicle!;
      const d = new Driver();
      const from = { x: v.x, y: v.y, a: v.a };
      hold(s, d, 1, 0, 40);
      expect(adiff(v.a, from.a)).toBeGreaterThan(0.5);
      hold(s, d, 0, 0, 40);
      const rest = v.a;
      hold(s, d, 0, 0, 30);
      expect(v.a).toBe(rest);
      expect([v.x, v.y]).toEqual([from.x, from.y]);
    }
  });

  it('reverses without turning round, slower than forward', () => {
    const s = launch('heli');
    const v = s.sides[0].vehicle!;
    const from = { x: v.x, a: v.a };
    hold(s, new Driver(), 0, 1, 60);
    expect(v.a).toBeCloseTo(from.a, 5);
    const back = (from.x - v.x) * Math.cos(from.a);
    expect(back).toBeGreaterThan(VEHICLES.heli.speed * 0.4);
    expect(back).toBeLessThan(VEHICLES.heli.speed * 0.7);
  });

  it('from the seat the turret ignores targets behind, from above it does not', () => {
    const aim = (seat: boolean) => {
      const s = launch('tank');
      const v = s.sides[0].vehicle!;
      const gun = s.structs.find((t) => t.side === 1 && t.kind === 'turret')!;
      Object.assign(v, { x: gun.x - 60, y: gun.y, a: Math.PI, ta: Math.PI, left: true, hp: 1e6 });
      s.structs.forEach((t) => t !== gun && t.kind !== 'wall' && t.side === 1 && (t.alive = false));
      s.units = [];
      const d = new Driver();
      for (let i = 0; i < 90; i++) step(s, [seat ? d.apply(idleIntent(), v, s.tick) : idleIntent(), idleIntent()]);
      return Math.abs(adiff(v.ta, Math.PI));
    };
    expect(aim(true)).toBeLessThan(0.01);
    expect(aim(false)).toBeGreaterThan(3);
  });

  it('asking twice for one tick (waiting online) does not turn twice', () => {
    const v = launch('tank').sides[0].vehicle!;
    const d = new Driver();
    const ask = (tick: number) => d.apply({ ...idleIntent(), move: { x: 1, y: 0 } }, v, tick).move;
    const a = ask(5);
    for (let i = 0; i < 50; i++) expect(ask(5)).toEqual(a);
    expect(ask(6)).not.toEqual(a);
  });

  it('survives the wire: gears and fine headings, unchanged for map steering', () => {
    const i: Intent = { ...idleIntent(), move: { x: 0.70716, y: -0.12344 }, gear: 'reverse' };
    const back = fromWire(JSON.parse(JSON.stringify(toWire(i))));
    expect(back.gear).toBe('reverse');
    expect(back.move.x).toBeCloseTo(0.7072, 6);
    expect(back.move.y).toBeCloseTo(-0.1234, 6);
    expect(toWire(idleIntent())).toHaveLength(5);
  });

  it('two online machines stay in sync, and the vehicle settles where it was steered', () => {
    const q: { at: number; to: number; m: NetMsg }[] = [];
    let frame = 0;
    const peers = ([0, 1] as const).map(
      (side) => new Lockstep({ state: createGame({ seed: 3, map: 'twoShores' }), local: side, delay: 10, hashEvery: 30, send: (m) => q.push({ at: frame + 5, to: 1 - side, m: JSON.parse(JSON.stringify(m)) }) }),
    );
    const d = new Driver();
    let rest = NaN;
    for (frame = 1; frame < 400; frame++) {
      while (q.length && q[0].at <= frame) {
        const e = q.shift()!;
        peers[e.to].receive(e.m);
      }
      const p = peers[0];
      const v = p.state.sides[0].vehicle;
      const it0: Intent = v ? d.apply({ ...idleIntent(), move: { x: frame < 160 ? 1 : 0, y: 0 } }, v, p.state.tick) : { ...idleIntent(), select: 'tank' };
      p.tick(it0);
      peers[1].tick(idleIntent());
      if (frame === 300) rest = peers[0].state.sides[0].vehicle!.a;
    }
    expect(peers[0].desyncs + peers[1].desyncs).toBe(0);
    expect(peers[0].state.tick).toBeGreaterThan(300);
    expect(peers[0].state.sides[0].vehicle!.a).toBeCloseTo(rest, 6);
  });
});
