// Survival mode: side 0 defends its bunker against waves of attackers from
// the east. Kills earn credits; credits buy upgrades, repairs, helper units
// and an Armageddon charge. Pure and deterministic like the rest of the sim.

import { isAttacker, Tile, unitFlies, type GameState, type Intent, type ShopItem, type Structure, type SurvivalState, type Unit, type UnitKind } from './entities';
import type { Ctx } from './events';
import { adiff, clamp, dist, turnToward } from './math';
import { rand } from './rng';
import { canStand } from './systems/movement';
import { damageStruct, damageUnit, damageVehicle, explode, isFlying, shoot } from './systems/combat';
import { endGame } from './systems/rules';
import { HEIGHT, SURVIVAL, TILE } from './tuning';

const G = HEIGHT.ground;
const FH = HEIGHT.fly;

/** Turns a freshly created game into a survival game. */
export function setupSurvival(s: GameState) {
  s.mode = 'survival';
  const W = s.world.W;
  // The east side has no base any more: its island is where the attackers come from.
  for (const st of s.structs) {
    if (st.side !== 1) continue;
    st.alive = false;
    for (let y = st.ty; y < st.ty + st.h; y++) for (let x = st.tx; x < st.tx + st.w; x++) s.world.block[y * W + x] = 0;
  }
  s.units = s.units.filter((u) => u.side === 0);
  // Our bunker and its guards can now fall.
  for (const st of s.structs) {
    if (st.side !== 0) continue;
    if (st.kind === 'bunker') Object.assign(st, { indestructible: false, hp: SURVIVAL.bunkerHp, max: SURVIVAL.bunkerHp });
    if (st.kind === 'guard') Object.assign(st, { indestructible: false, hp: SURVIVAL.guardHp, max: SURVIVAL.guardHp });
  }
  // Nobody needs flags here; the jeep has nothing to fetch.
  const east = s.sides[1];
  const sea = seaEntry(s);
  s.survival = {
    wave: 0,
    phase: 'break',
    timer: SURVIVAL.firstBreak,
    queue: [],
    credits: SURVIVAL.startCredits,
    score: 0,
    kills: 0,
    turretLevel: 0,
    nukes: 0,
    spawnX: east.padX,
    spawnY: east.padY,
    seaX: sea[0],
    seaY: sea[1],
  };
}

/** Open water on the east edge, level with the bunker if possible. */
function seaEntry(s: GameState): [number, number] {
  const { W, H, tiles } = s.world;
  const cy = Math.floor(H / 2);
  for (let d = 0; d < H / 2; d++)
    for (const y of [cy + d, cy - d]) {
      if (y < 3 || y >= H - 3) continue;
      const x = W - 2;
      let open = true;
      for (let dy = -2; dy <= 2 && open; dy++) for (let dx = -3; dx <= 0; dx++) if (tiles[(y + dy) * W + x + dx] !== Tile.Water) open = false;
      if (open) return [(x + 0.5) * TILE, (y + 0.5) * TILE];
    }
  return [(W - 2) * TILE, (H / 2) * TILE];
}

const bunkerOf = (s: GameState) => s.structs[s.sides[0].bunkerId - 1];

// ---------------------------------------------------------------- flow fields

interface Fields {
  version: number;
  /** Cost-to-bunker for ground attackers (our structures cost extra: they shoot through). */
  ground: Float32Array;
  /** Cost to the water tile nearest the bunker, for the battleship. */
  sea: Float32Array;
}

const fieldCache = new WeakMap<GameState, Fields>();

/** Derived from the state (not stored in it), recomputed when structures change. */
function fields(s: GameState): Fields {
  let version = 0;
  for (const st of s.structs) if (st.alive) version = (version * 31 + st.id) | 0;
  const hit = fieldCache.get(s);
  if (hit && hit.version === version) return hit;
  const { W, H, tiles, block } = s.world;
  const N = W * H;
  const bunker = bunkerOf(s);
  const dijkstra = (seeds: number[], cost: (i: number) => number) => {
    const d = new Float32Array(N).fill(Infinity);
    const open: number[] = [];
    for (const i of seeds) {
      d[i] = 0;
      open.push(i);
    }
    // Small grids: a simple bucket-free Dijkstra with a sorted frontier is fast enough.
    while (open.length) {
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (d[open[k]] < d[open[bi]]) bi = k;
      const cur = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      const cx = cur % W;
      const cyy = Math.floor(cur / W);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cyy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny * W + nx;
          const c = cost(ni);
          if (!Number.isFinite(c)) continue;
          const nd = d[cur] + c * (dx && dy ? 1.414 : 1);
          if (nd < d[ni]) {
            if (d[ni] === Infinity) open.push(ni);
            d[ni] = nd;
          }
        }
    }
    return d;
  };
  const seeds: number[] = [];
  for (let y = bunker.ty - 1; y <= bunker.ty + bunker.h; y++)
    for (let x = bunker.tx - 1; x <= bunker.tx + bunker.w; x++) if (x >= 0 && y >= 0 && x < W && y < H) seeds.push(y * W + x);
  const ground = dijkstra(seeds, (i) => {
    if (tiles[i] === Tile.Water) return Infinity;
    if (block[i]) return 8;
    return tiles[i] === Tile.Tree ? 1.5 : 1;
  });
  // The battleship heads for the water tile closest to the bunker.
  let best = -1;
  let bd = Infinity;
  for (let i = 0; i < N; i++) {
    if (tiles[i] !== Tile.Water) continue;
    const d = dist(((i % W) + 0.5) * TILE, (Math.floor(i / W) + 0.5) * TILE, bunker.x, bunker.y);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  // Ships sail under bridges and prefer open water to hugging the coast.
  const wet = (i: number) => tiles[i] === Tile.Water || tiles[i] === Tile.Bridge;
  const sea = dijkstra(best >= 0 ? [best] : [], (i) => {
    if (!wet(i)) return Infinity;
    const x = i % W;
    const y = Math.floor(i / W);
    let coast = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H && !wet((y + dy) * W + x + dx)) coast = 1;
    return 1 + coast * 2;
  });
  const f = { version, ground, sea };
  fieldCache.set(s, f);
  return f;
}

/** Direction (radians) down the field from (x, y), or null at the bottom. */
function downhill(s: GameState, field: Float32Array, x: number, y: number): number | null {
  const W = s.world.W;
  const H = s.world.H;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  let bi = ty * W + tx;
  let bv = field[bi] ?? Infinity;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const v = field[ny * W + nx];
      if (v < bv - 1e-6) {
        bv = v;
        bi = ny * W + nx;
      }
    }
  if (bi === ty * W + tx) return null;
  return Math.atan2((Math.floor(bi / W) + 0.5) * TILE - y, ((bi % W) + 0.5) * TILE - x);
}

// ---------------------------------------------------------------- waves

function waveQueue(wave: number): UnitKind[] {
  const q: UnitKind[] = [];
  const raiders = 2 + wave;
  const gunships = Math.floor((wave - 1) / 2);
  for (let i = 0; i < raiders; i++) {
    q.push('raider');
    if (i < gunships) q.push('gunship');
  }
  for (let i = raiders; i < gunships; i++) q.push('gunship');
  if (wave % SURVIVAL.bossEvery === 0) q.unshift('boss');
  return q;
}

function spawn(c: Ctx, kind: UnitKind) {
  const s = c.s;
  const sv = s.survival!;
  const n = sv.wave - 1;
  let hp: number;
  let x = sv.spawnX + (rand(s) - 0.5) * 60;
  let y = sv.spawnY + (rand(s) - 0.5) * 60;
  let a = Math.PI;
  if (kind === 'boss') {
    const bosses = Math.floor(sv.wave / SURVIVAL.bossEvery) - 1;
    hp = SURVIVAL.boss.hp + SURVIVAL.boss.hpPerBoss * bosses;
    x = sv.seaX;
    y = sv.seaY;
    a = downhill(s, fields(s).sea, x, y) ?? Math.PI;
  } else if (kind === 'gunship') hp = Math.round(SURVIVAL.gunship.hp * (1 + SURVIVAL.gunship.hpPerWave * n));
  else hp = Math.round(SURVIVAL.raider.hp * (1 + SURVIVAL.raider.hpPerWave * n));
  const u: Unit = { id: s.nextId++, side: 1, kind, x, y, a, ta: a, hp, max: hp, cool: 1 + rand(s), hx: x, hy: y, wx: x, wy: y, wt: 0 };
  s.units.push(u);
  c.ev.push({ type: 'unitSpawned', id: u.id, kind, side: 1, x, y });
}

/** Called once per tick from step() in survival mode. */
export function survivalStep(c: Ctx, intent: Intent) {
  const s = c.s;
  const sv = s.survival!;
  if (intent.buy) purchase(c, intent.buy);
  sv.timer -= c.dt;
  if (sv.phase === 'break') {
    if (sv.timer <= 0) {
      sv.wave++;
      sv.phase = 'fight';
      sv.queue = waveQueue(sv.wave);
      sv.timer = 0;
      c.ev.push({ type: 'waveStart', wave: sv.wave, boss: sv.queue.includes('boss') });
    }
  } else {
    if (sv.queue.length && sv.timer <= 0) {
      spawn(c, sv.queue.shift()!);
      sv.timer = SURVIVAL.spawnGap;
    }
    if (!sv.queue.length && !s.units.some((u) => isAttacker(u.kind) && u.hp > 0)) {
      const bonus = SURVIVAL.clearBonus + SURVIVAL.clearPerWave * sv.wave;
      sv.credits += bonus;
      sv.score += bonus;
      sv.phase = 'break';
      sv.timer = SURVIVAL.breakTime;
      c.ev.push({ type: 'waveCleared', wave: sv.wave, bonus });
    }
  }
  const b = bunkerOf(s);
  if (!b.alive) endGame(c, 1, 'bunkerDestroyed');
}

/** Credits for a kill (whoever made it). Called from damageUnit. */
export function rewardKill(c: Ctx, u: Unit) {
  const sv = c.s.survival;
  if (!sv || !isAttacker(u.kind)) return;
  const r = SURVIVAL.reward[u.kind] ?? 0;
  sv.credits += r;
  sv.score += r;
  sv.kills++;
}

// ---------------------------------------------------------------- shop

export function price(sv: SurvivalState, item: ShopItem): number | null {
  const C = SURVIVAL.costs;
  switch (item) {
    case 'turretUp':
      return sv.turretLevel < C.turretUp.length ? C.turretUp[sv.turretLevel] : null;
    case 'nuke':
      return sv.nukes >= 1 ? null : C.nuke;
    case 'useNuke':
    case 'skip':
      return 0;
    default:
      return C[item];
  }
}

function purchase(c: Ctx, item: ShopItem) {
  const s = c.s;
  const sv = s.survival!;
  if (item === 'skip') {
    if (sv.phase === 'break') sv.timer = 0;
    return;
  }
  if (item === 'useNuke') {
    if (sv.nukes < 1) return;
    sv.nukes--;
    armageddon(c);
    return;
  }
  const cost = price(sv, item);
  if (cost === null || sv.credits < cost) return;
  const sd = s.sides[0];
  const bunker = bunkerOf(s);
  switch (item) {
    case 'turretUp':
      sv.turretLevel++;
      // Upgraded guns also get patched up.
      for (const st of s.structs) if (st.alive && st.side === 0 && (st.kind === 'turret' || st.kind === 'aa' || st.kind === 'guard')) heal(c, st, st.max);
      break;
    case 'repair':
      for (const st of s.structs) {
        if (st.side !== 0 || st.kind === 'bunker' || st.kind === 'tower') continue;
        if (!st.alive) restore(c, st);
        else heal(c, st, st.max);
      }
      break;
    case 'bunker':
      heal(c, bunker, SURVIVAL.bunkerRepair);
      break;
    case 'escort':
    case 'hunter': {
      const hp = SURVIVAL[item].hp;
      const u: Unit = { id: s.nextId++, side: 0, kind: item, x: sd.padX, y: sd.padY, a: 0, ta: 0, hp, max: hp, cool: 0.5, hx: bunker.x, hy: bunker.y, wx: sd.padX, wy: sd.padY, wt: 0 };
      s.units.push(u);
      c.ev.push({ type: 'unitSpawned', id: u.id, kind: item, side: 0, x: u.x, y: u.y });
      break;
    }
    case 'tank':
    case 'heli':
    case 'fpv':
      sd.stock[item]++;
      break;
    case 'nuke':
      sv.nukes++;
      break;
  }
  sv.credits -= cost;
  c.ev.push({ type: 'purchase', item });
}

function heal(c: Ctx, st: Structure, amount: number) {
  if (!st.alive || st.indestructible) return;
  st.hp = Math.min(st.max, st.hp + amount);
  c.ev.push({ type: 'structureDamaged', id: st.id, hp: st.hp, max: st.max });
}

/** Rebuilds a destroyed structure, if nothing stands on its footprint. */
function restore(c: Ctx, st: Structure) {
  const s = c.s;
  const W = s.world.W;
  const v = s.sides[0].vehicle;
  for (const u of [...s.units, ...(v ? [v] : [])])
    if (u.x >= st.tx * TILE - 12 && u.x <= (st.tx + st.w) * TILE + 12 && u.y >= st.ty * TILE - 12 && u.y <= (st.ty + st.h) * TILE + 12) return;
  for (let y = st.ty; y < st.ty + st.h; y++)
    for (let x = st.tx; x < st.tx + st.w; x++) {
      if (s.world.block[y * W + x]) return;
    }
  st.alive = true;
  st.hp = st.max;
  for (let y = st.ty; y < st.ty + st.h; y++)
    for (let x = st.tx; x < st.tx + st.w; x++) {
      s.world.block[y * W + x] = st.id;
      s.world.tiles[y * W + x] = Tile.Grass;
    }
  c.ev.push({ type: 'structureRestored', id: st.id, kind: st.kind, side: st.side, x: st.x, y: st.y });
}

function armageddon(c: Ctx) {
  c.ev.push({ type: 'armageddon' });
  for (const u of c.s.units) {
    if (!isAttacker(u.kind) || u.hp <= 0) continue;
    damageUnit(c, u, u.kind === 'boss' ? u.max * SURVIVAL.nukeBossShare : u.hp + 1);
    explode(c, u.x, u.y, 1.8, unitFlies(u.kind) ? G + FH : G + 8);
  }
}

// ---------------------------------------------------------------- unit behaviour

type Foe = { x: number; y: number; flies: boolean; hit(d: number): void } | null;

/** Nearest thing an attacker may shoot: the player's vehicle, an ally, or (if structs) a structure. */
function targetForAttacker(c: Ctx, u: Unit, range: number, air: boolean, structs: boolean): Foe {
  const s = c.s;
  let best: Foe = null;
  let bd = range;
  const v = s.sides[0].vehicle;
  if (v && v.sink === 0 && (air || !isFlying(v))) {
    const d = dist(v.x, v.y, u.x, u.y);
    if (d < bd) {
      bd = d;
      best = { x: v.x, y: v.y, flies: isFlying(v), hit: (dm) => damageVehicle(c, v, dm) };
    }
  }
  for (const o of s.units) {
    if (o.side !== 0 || o.hp <= 0 || (!air && unitFlies(o.kind))) continue;
    const d = dist(o.x, o.y, u.x, u.y);
    if (d < bd) {
      bd = d;
      best = { x: o.x, y: o.y, flies: unitFlies(o.kind), hit: (dm) => damageUnit(c, o, dm) };
    }
  }
  if (structs)
    for (const st of s.structs) {
      if (!st.alive || st.side !== 0) continue;
      // Walls only matter when they are in the way; prefer guns and the bunker.
      const d = dist(st.x, st.y, u.x, u.y) + (st.kind === 'wall' ? 120 : 0) - (st.kind === 'bunker' ? 40 : 0);
      if (d < bd) {
        bd = d;
        best = { x: st.x, y: st.y, flies: false, hit: (dm) => damageStruct(c, st, dm) };
      }
    }
  return best;
}

function fire(c: Ctx, u: Unit, a: number, o: { speed: number; life: number; dmg: number; kind: 'bullet' | 'shell'; h0: number; h1: number; air: boolean; big: number; structs: boolean }) {
  shoot(c, {
    side: u.side, kind: o.kind, x: u.x + Math.cos(a) * 18, y: u.y + Math.sin(a) * 18, h0: o.h0, h1: o.h1,
    vx: Math.cos(a) * o.speed, vy: Math.sin(a) * o.speed, a, sp: o.speed, turn: 0, target: -1,
    life: o.life, dmg: o.dmg, air: o.air, big: o.big, byVehicle: o.structs,
  });
  c.ev.push({ type: 'shot', side: u.side, weapon: o.kind === 'shell' ? 'shell' : 'gun', x: u.x, y: u.y, h: o.h0, a, byVehicle: false });
}

function drive(c: Ctx, u: Unit, want: number, speed: number, turn: number, radius: number) {
  const df = adiff(want, u.a);
  u.a += clamp(df, -turn * c.dt, turn * c.dt);
  const f = Math.max(0, Math.cos(df)) * speed * c.dt;
  const nx = u.x + Math.cos(u.a) * f;
  const ny = u.y + Math.sin(u.a) * f;
  if (canStand(c, nx, u.y, radius, 'ptank')) u.x = nx;
  if (canStand(c, u.x, ny, radius, 'ptank')) u.y = ny;
}

function raider(c: Ctx, u: Unit) {
  const R = SURVIVAL.raider;
  const lvl = 1 + 0.06 * (c.s.survival!.wave - 1);
  const tgt = targetForAttacker(c, u, R.range, false, true);
  u.cool -= c.dt;
  if (tgt) {
    const a = Math.atan2(tgt.y - u.y, tgt.x - u.x);
    u.ta = turnToward(u.ta, a, 4 * c.dt);
    if (u.cool <= 0 && Math.abs(adiff(a, u.ta)) < 0.15) {
      u.cool = R.rate;
      fire(c, u, u.ta, { speed: R.shellSpeed, life: R.life, dmg: R.dmg * lvl, kind: 'shell', h0: G + 14, h1: G + 14, air: false, big: 0.5, structs: true });
    }
  } else u.ta = turnToward(u.ta, u.a, 2 * c.dt);
  // Keep rolling toward the bunker unless something is right in front.
  const dir = downhill(c.s, fields(c.s).ground, u.x, u.y);
  if (dir !== null && !(tgt && dist(tgt.x, tgt.y, u.x, u.y) < 120)) drive(c, u, dir, R.speed, R.turn, R.radius);
}

function gunship(c: Ctx, u: Unit) {
  const Gs = SURVIVAL.gunship;
  const b = bunkerOf(c.s);
  const tgt = targetForAttacker(c, u, 420, true, true) ?? { x: b.x, y: b.y, flies: false, hit: () => {} };
  const d = dist(tgt.x, tgt.y, u.x, u.y);
  const a = Math.atan2(tgt.y - u.y, tgt.x - u.x);
  u.a = turnToward(u.a, a, Gs.turn * c.dt);
  if (d > Gs.hold) {
    u.x += Math.cos(u.a) * Gs.speed * c.dt;
    u.y += Math.sin(u.a) * Gs.speed * c.dt;
  }
  u.ta = u.a;
  u.cool -= c.dt;
  if (d < Gs.range && u.cool <= 0 && Math.abs(adiff(a, u.a)) < 0.25) {
    u.cool = Gs.rate;
    fire(c, u, u.a, { speed: Gs.bulletSpeed, life: Gs.life, dmg: Gs.dmg, kind: 'bullet', h0: G + FH - 4, h1: tgt.flies ? G + FH : G + 8, air: true, big: 0, structs: true });
  }
}

function boss(c: Ctx, u: Unit) {
  const B = SURVIVAL.boss;
  const bunker = bunkerOf(c.s);
  if (dist(u.x, u.y, bunker.x, bunker.y) > B.stopDist) {
    const dir = downhill(c.s, fields(c.s).sea, u.x, u.y);
    if (dir !== null) {
      // Follow the sea route tile by tile (it only ever leads into water); the hull turns to match.
      u.a = turnToward(u.a, dir, 0.9 * c.dt);
      u.x += Math.cos(dir) * B.speed * c.dt;
      u.y += Math.sin(dir) * B.speed * c.dt;
    }
  }
  const tgt = targetForAttacker(c, u, B.range, false, true);
  u.cool -= c.dt;
  if (tgt) {
    const a = Math.atan2(tgt.y - u.y, tgt.x - u.x);
    u.ta = turnToward(u.ta, a, 1.5 * c.dt);
    if (u.cool <= 0 && Math.abs(adiff(a, u.ta)) < 0.12) {
      u.cool = B.rate;
      fire(c, u, u.ta, { speed: B.shellSpeed, life: B.life, dmg: B.dmg, kind: 'shell', h0: G + 18, h1: G + 10, air: false, big: 1.1, structs: true });
    }
  }
}

/** Nearest attacker within `range` of (x, y). */
function nearestAttacker(s: GameState, x: number, y: number, range: number, air: boolean): Unit | null {
  let best: Unit | null = null;
  let bd = range;
  for (const u of s.units) {
    if (!isAttacker(u.kind) || u.hp <= 0 || (!air && unitFlies(u.kind))) continue;
    const d = dist(u.x, u.y, x, y);
    if (d < bd) {
      bd = d;
      best = u;
    }
  }
  return best;
}

function escort(c: Ctx, u: Unit) {
  const E = SURVIVAL.escort;
  const tgt = nearestAttacker(c.s, u.hx, u.hy, E.leash, false);
  u.cool -= c.dt;
  if (tgt) {
    const d = dist(tgt.x, tgt.y, u.x, u.y);
    const a = Math.atan2(tgt.y - u.y, tgt.x - u.x);
    u.ta = turnToward(u.ta, a, 4 * c.dt);
    if (d < E.range && u.cool <= 0 && Math.abs(adiff(a, u.ta)) < 0.15) {
      u.cool = E.rate;
      fire(c, u, u.ta, { speed: E.shellSpeed, life: E.life, dmg: E.dmg * (1 + 0.2 * c.s.survival!.turretLevel), kind: 'shell', h0: G + 14, h1: G + 14, air: false, big: 0.6, structs: false });
    }
    if (d > E.range * 0.7) drive(c, u, a, E.speed, E.turn, E.radius);
  } else {
    u.ta = turnToward(u.ta, u.a, 2 * c.dt);
    if (dist(u.x, u.y, u.hx, u.hy) > 140) drive(c, u, Math.atan2(u.hy - u.y, u.hx - u.x), E.speed, E.turn, E.radius);
  }
}

function hunter(c: Ctx, u: Unit) {
  const Hn = SURVIVAL.hunter;
  const tgt = nearestAttacker(c.s, u.hx, u.hy, Hn.leash, true);
  const gx = tgt ? tgt.x : u.hx + Math.cos(c.s.time * 0.6) * 120;
  const gy = tgt ? tgt.y : u.hy + Math.sin(c.s.time * 0.6) * 120;
  const d = dist(gx, gy, u.x, u.y);
  const a = Math.atan2(gy - u.y, gx - u.x);
  u.a = turnToward(u.a, a, Hn.turn * c.dt);
  if (d > (tgt ? Hn.hold : 10)) {
    u.x += Math.cos(u.a) * Hn.speed * c.dt;
    u.y += Math.sin(u.a) * Hn.speed * c.dt;
  }
  u.ta = u.a;
  u.cool -= c.dt;
  if (tgt && d < Hn.range && u.cool <= 0 && Math.abs(adiff(a, u.a)) < 0.25) {
    u.cool = Hn.rate;
    fire(c, u, u.a, { speed: Hn.bulletSpeed, life: Hn.life, dmg: Hn.dmg * (1 + 0.2 * c.s.survival!.turretLevel), kind: 'bullet', h0: G + FH - 4, h1: unitFlies(tgt.kind) ? G + FH : G + 8, air: true, big: 0, structs: false });
  }
}

/** Runs one survival unit. Returns false for kinds this module does not own. */
export function survivalUnit(c: Ctx, u: Unit): boolean {
  switch (u.kind) {
    case 'raider':
      raider(c, u);
      return true;
    case 'gunship':
      gunship(c, u);
      return true;
    case 'boss':
      boss(c, u);
      return true;
    case 'escort':
      escort(c, u);
      return true;
    case 'hunter':
      hunter(c, u);
      return true;
  }
  return false;
}

/** Turret damage and fire-rate multipliers from upgrades (1 outside survival). */
export function turretBoost(s: GameState): { dmg: number; rate: number } {
  const L = s.survival?.turretLevel ?? 0;
  return { dmg: 1 + SURVIVAL.turretDmgPerLevel * L, rate: 1 / (1 + SURVIVAL.turretRatePerLevel * L) };
}

