import { describe, expect, it } from 'vitest';
import { createGame, idleIntent, step, DT, Tile, type GameState, type Intent, type SimEvent } from '../src/sim';
import { AiCommander } from '../src/sim/ai/commander';
import { newNav, steerTo } from '../src/sim/ai/nav';
import { MAP_NAMES } from '../src/sim/maps';
import { PLAYER, STOCK, TILE, VEHICLES } from '../src/sim/tuning';
import { findPath, openSea, tileAt } from '../src/sim/world';

const cases = [...MAP_NAMES.map((m) => ({ map: m as string, seed: 1 })), ...[1, 2, 3, 4, 5, 6, 7, 8].map((seed) => ({ map: 'random', seed }))];

function launch(map = 'twoShores') {
  const s = createGame({ seed: 3, map });
  step(s, [{ ...idleIntent(), select: 'boat' }, idleIntent()]);
  return s;
}
const run = (s: GameState, seconds: number, it: (s: GameState) => Partial<Intent>) => {
  const log: SimEvent[] = [];
  for (let i = 0; i < seconds / DT && s.winner === -1; i++) log.push(...step(s, [{ ...idleIntent(), ...it(s) }, idleIntent()]));
  return log;
};
const boat = (s: GameState) => s.sides[0].vehicle!;

describe('docks', () => {
  it.each(cases)('$map (seed $seed): mirrored, in open water, joined by sea, with towers in reach', ({ map, seed }) => {
    const s = createGame({ seed, map });
    const { W, H } = s.world;
    const [a, b] = s.sides;
    expect(b.dockX).toBe(W * TILE - a.dockX);
    expect(b.dockY).toBe(H * TILE - a.dockY);
    expect(Math.cos(b.dockA)).toBeCloseTo(-Math.cos(a.dockA));
    for (const sd of [a, b]) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) expect(tileAt(s.world, sd.dockX + dx * TILE, sd.dockY + dy * TILE)).toBe(Tile.Water);
    // Close enough to the base to be part of it.
    expect(Math.hypot(a.dockX - a.padX, a.dockY - a.padY)).toBeLessThan(16 * TILE);
    expect(findPath(s.world, a.dockX, a.dockY, b.dockX, b.dockY, 'boat', { maxNodes: 20000 })).not.toBeNull();
    const sea = openSea(s.world);
    const reached = s.structs.filter((t) => t.kind === 'tower' && t.side === 1 && sea.some((w, i) => w && Math.hypot(((i % W) + 0.5) * TILE - t.x, (Math.floor(i / W) + 0.5) * TILE - t.y) < PLAYER.boatMissile.range));
    expect(reached.length).toBeGreaterThanOrEqual(2);
  });
});

describe('missile boat', () => {
  it('launches from the dock, never leaves the water and does not sink', () => {
    const s = launch();
    expect(boat(s).x).toBe(s.sides[0].dockX);
    // Straight at the island: it stops at the beach.
    run(s, 12, () => ({ move: { x: 1, y: 0 } }));
    expect(tileAt(s.world, boat(s).x, boat(s).y)).toBe(Tile.Water);
    expect(boat(s).sink).toBe(0);
    expect(boat(s).hp).toBe(VEHICLES.boat.hp);
  });

  it('cannot pass a bridge', () => {
    const s = launch();
    const { W, tiles } = s.world;
    const i = tiles.findIndex((t, k) => t === Tile.Bridge && tiles[k - W] === Tile.Water && tiles[k - 2 * W] === Tile.Water);
    const v = boat(s);
    v.x = ((i % W) + 0.5) * TILE;
    v.y = (Math.floor(i / W) - 1.5) * TILE;
    v.a = Math.PI / 2;
    run(s, 3, () => ({ move: { x: 0, y: 1 } }));
    expect(v.y).toBeLessThan(Math.floor(i / W) * TILE);
  });

  it('fires a limited number of homing missiles while the button is held, and brings down a coastal tower', () => {
    const s = launch();
    const v = boat(s);
    const t = s.structs.find((x) => x.kind === 'tower' && x.side === 1)!;
    // Moor off the tower, wherever the terrain puts it, with nothing else about.
    for (const o of s.structs) if (o.side === 1 && o !== t && o.kind !== 'tower') o.alive = false;
    s.units = [];
    v.x = t.x - 250;
    v.y = t.y + 40;
    v.a = 0;
    v.left = true;
    s.world.block.fill(0);
    for (let y = t.ty; y < t.ty + t.h; y++) for (let x = t.tx; x < t.tx + t.w; x++) s.world.block[y * s.world.W + x] = s.structs.indexOf(t) + 1;
    const log = run(s, 14, () => ({ secondary: true }));
    expect(log.filter((e) => e.type === 'shot' && e.weapon === 'rocket' && e.byVehicle)).toHaveLength(VEHICLES.boat.mines);
    expect(v.mines).toBe(0);
    expect(t.alive).toBe(false);
  });

  it('its gun turns to targets by itself, but only within reach', () => {
    const s = launch();
    const v = boat(s);
    step(s, [idleIntent(), { ...idleIntent(), select: 'jeep' }]);
    const foe = s.sides[1].vehicle!;
    foe.x = v.x;
    foe.y = v.y - 120;
    const hp = foe.hp;
    run(s, 2, () => ({ fire: true }));
    expect(foe.hp).toBeLessThan(hp);
  });

  it('docks at the pier to rearm, and the pad does nothing for it', () => {
    const s = launch();
    const sd = s.sides[0];
    const v = boat(s);
    v.left = true;
    v.x = sd.padX;
    v.y = sd.padY;
    step(s, [idleIntent(), idleIntent()]);
    expect(sd.vehicle).toBe(v);
    v.x = sd.dockX;
    v.y = sd.dockY + 90;
    const nav = newNav();
    run(s, 8, (g) => (g.sides[0].vehicle ? { move: steerTo(g, g.sides[0].vehicle, nav, sd.dockX, sd.dockY, 4) } : {}));
    expect(sd.vehicle).toBeNull();
    expect(sd.stock.boat).toBe(STOCK.boat);
  });
});

describe('AI and boats', () => {
  it.each(['twoShores', 'archipelago', 'atoll', 'lagoon'])('sails one to the enemy coast and shells a tower on %s', (map) => {
    let felled = 0;
    for (const seed of [1, 2, 3]) {
      const s = createGame({ seed, map });
      const ai = new AiCommander(1, 'hard', seed);
      // Only boats, so every sortie is one.
      s.sides[1].stock = { heli: 0, tank: 0, launcher: 0, fpv: 0, jeep: 1, boat: 9 };
      let ran = 0;
      while (s.winner === -1 && s.time < 240) {
        const it = ai.intent(s);
        if (it.select) it.select = 'boat';
        step(s, [idleIntent(), it]);
        ran++;
      }
      expect(ran).toBeGreaterThan(0);
      felled += 6 - s.sides[0].towersLeft;
    }
    expect(felled).toBeGreaterThanOrEqual(3);
  });

  it('answers a boat shelling its towers from the water or the air', () => {
    const s = launch();
    const v = boat(s);
    const t = s.structs.find((x) => x.kind === 'tower' && x.side === 1)!;
    v.x = t.x - 200;
    v.y = t.y;
    const it = new AiCommander(1, 'hard', 1).intent(s);
    expect(['boat', 'heli']).toContain(it.select);
  });
});
