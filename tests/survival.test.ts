import { describe, expect, it } from 'vitest';
import { createGame, hashState, idleIntent, isAttacker, step, DT, type GameState, type Intent, type ShopItem, type SimEvent } from '../src/sim';

const idle = (): [Intent, Intent] => [idleIntent(), idleIntent()];
function run(s: GameState, seconds: number, intents: () => [Intent, Intent] = idle) {
  const ev: SimEvent[] = [];
  for (let i = 0; i < seconds / DT && s.winner === -1; i++) ev.push(...step(s, intents()));
  return ev;
}
function buy(s: GameState, item: ShopItem) {
  const it = idle();
  it[0].buy = item;
  return step(s, it);
}

describe('survival mode', () => {
  it('sets up a lone base: no enemy base, a destructible bunker, starting credits', () => {
    const s = createGame({ seed: 2, mode: 'survival' });
    expect(s.mode).toBe('survival');
    expect(s.structs.filter((t) => t.side === 1 && t.alive)).toHaveLength(0);
    const bunker = s.structs[s.sides[0].bunkerId - 1];
    expect(bunker.indestructible).toBe(false);
    expect(s.survival!.credits).toBeGreaterThan(0);
  });

  it('waves come, the defences earn credits, and an idle player eventually loses the bunker', () => {
    const s = createGame({ seed: 2, mode: 'survival' });
    const ev = run(s, 60 * 40);
    const waves = ev.filter((e) => e.type === 'waveStart').length;
    expect(waves).toBeGreaterThanOrEqual(3);
    expect(s.survival!.kills).toBeGreaterThan(3);
    expect(ev.some((e) => e.type === 'waveCleared')).toBe(true);
    expect(s.winner).toBe(1);
    expect(s.endReason).toBe('bunkerDestroyed');
  });

  it('a boss battleship arrives on wave 5', () => {
    const s = createGame({ seed: 2, mode: 'survival' });
    s.survival!.wave = 4;
    s.survival!.timer = 0;
    const ev = run(s, 3);
    expect(ev.some((e) => e.type === 'waveStart' && e.wave === 5 && e.boss)).toBe(true);
    expect(s.units.some((u) => u.kind === 'boss')).toBe(true);
  });

  it('the shop: upgrades, repairs, helpers, vehicles, and refuses what you cannot afford', () => {
    const s = createGame({ seed: 2, mode: 'survival' });
    const sv = s.survival!;
    sv.credits = 1000;
    buy(s, 'turretUp');
    expect(sv.turretLevel).toBe(1);
    buy(s, 'escort');
    buy(s, 'hunter');
    expect(s.units.some((u) => u.kind === 'escort' && u.side === 0)).toBe(true);
    expect(s.units.some((u) => u.kind === 'hunter' && u.side === 0)).toBe(true);
    const tanks = s.sides[0].stock.tank;
    buy(s, 'tank');
    expect(s.sides[0].stock.tank).toBe(tanks + 1);
    // Destroy a gun turret, then rebuild it.
    const gun = s.structs.find((t) => t.side === 0 && t.kind === 'turret')!;
    gun.alive = false;
    s.world.block[gun.ty * s.world.W + gun.tx] = 0;
    const ev = buy(s, 'repair');
    expect(gun.alive).toBe(true);
    expect(ev.some((e) => e.type === 'structureRestored' && e.id === gun.id)).toBe(true);
    sv.credits = 5;
    buy(s, 'escort');
    expect(s.units.filter((u) => u.kind === 'escort')).toHaveLength(1);
    expect(sv.credits).toBe(5);
  });

  it('Armageddon wipes out every attacker once; the boss only loses part of its armour', () => {
    const s = createGame({ seed: 2, mode: 'survival' });
    const sv = s.survival!;
    sv.wave = 4;
    sv.timer = 0;
    run(s, 12);
    expect(s.units.filter((u) => isAttacker(u.kind)).length).toBeGreaterThan(2);
    sv.credits = 1000;
    buy(s, 'nuke');
    expect(sv.nukes).toBe(1);
    buy(s, 'nuke');
    expect(sv.nukes).toBe(1);
    const ev = buy(s, 'useNuke');
    run(s, 0.1);
    expect(ev.some((e) => e.type === 'armageddon')).toBe(true);
    const left = s.units.filter((u) => isAttacker(u.kind));
    expect(left.every((u) => u.kind === 'boss')).toBe(true);
    expect(left[0].hp).toBeLessThan(left[0].max);
    expect(sv.nukes).toBe(0);
  });

  it('is deterministic', () => {
    const a = createGame({ seed: 5, mode: 'survival' });
    const b = createGame({ seed: 5, mode: 'survival' });
    run(a, 120);
    run(b, 120);
    expect(hashState(a)).toBe(hashState(b));
  });
});
