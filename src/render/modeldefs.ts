// Procedural model definitions. `scripts/build-models.ts` runs these once,
// bakes ambient occlusion and writes public/models/models.glb; the game loads that file.
// Units: world pixels (a tile is 32). Forward is +x, up is +y.

import * as THREE from 'three';
import { loft, ModelBuilder, type Surface } from './build';

export interface Palette {
  b: string;
  l: string;
  d: string;
}
export const PALETTES: Record<'0' | '1' | 'wreck', Palette> = {
  '0': { b: '#3b78c4', l: '#8db8ea', d: '#23456f' },
  '1': { b: '#c8432a', l: '#ec8a6c', d: '#742416' },
  wreck: { b: '#2b2a27', l: '#383631', d: '#1a1a19' },
};
export type Variant = keyof typeof PALETTES;

export type MaterialKind = 'satin' | 'matte' | 'glass' | 'foliage';

export interface PartDef {
  /** Node name the runtime looks for: hull, turret, rotor, tailRotor, head, base, glass. */
  name: string;
  geo: THREE.BufferGeometry;
  material: MaterialKind;
  /** Pivot position relative to the model root. */
  at?: [number, number, number];
}

export interface ModelDef {
  id: string;
  parts: PartDef[];
  /** Longest triangle edge when baking ambient occlusion (0 = no baking). */
  bake: number;
  /** Ground vehicles collect dust on their lower parts. */
  dusty?: boolean;
}

const TRACK = '#33363a';
const RUBBER = '#26292b';
const METAL = '#5c6266';
const GUN = '#34383b';
const STONE = '#8d8b7e';
const STONE_L = '#a3a090';
const STONE_D = '#6f6c61';
const CONCRETE = '#9a9c94';
const OPENING = '#0d0f11';
const BONE = '#d9d3c0';
const SAND = '#b09a6a';
const CANVAS = '#6d6a48';
const WOOD = '#7a5836';
const LAMP = '#fff0c0';
const BRASS = '#9a7a3c';

const isWreck = (p: Palette) => p === PALETTES.wreck;

const NAMED: Record<string, Surface> = {
  [TRACK]: 'metal', [METAL]: 'metal', [GUN]: 'metal', [BRASS]: 'metal', [RUBBER]: 'rubber', [STONE]: 'stone', [STONE_L]: 'stone', [STONE_D]: 'stone',
  [CONCRETE]: 'concrete', [SAND]: 'cloth', [CANVAS]: 'cloth', [WOOD]: 'cloth',
};
for (const v of Object.values(PALETTES)) for (const c of [v.b, v.l, v.d]) NAMED[c] = 'paint';
const builder = (fallback: Surface = 'matte') => new ModelBuilder(NAMED, fallback);

/** Small deterministic random sequence. */
function random(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Road wheel facing outwards on side `z`. */
function wheel(b: ModelBuilder, r: number, w: number, x: number, y: number, z: number, hub: string) {
  const o = Math.sign(z);
  b.cyl(r, r, w, 18, RUBBER, x, y, z, 'z');
  b.torus(r - 0.35, 0.45, RUBBER, x, y, z + (o * w) / 2, {}, 18);
  b.cyl(r * 0.66, r * 0.7, 0.4, 14, hub, x, y, z + o * (w / 2 + 0.05), 'z', o < 0 ? { rx: -Math.PI / 2 } : {});
  b.cyl(r * 0.24, r * 0.3, 0.8, 8, METAL, x, y, z + o * (w / 2 + 0.3), 'z', o < 0 ? { rx: -Math.PI / 2 } : {});
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    b.brick(r * 0.2, r * 0.2, 0.3, OPENING, x + Math.cos(a) * r * 0.46, y + Math.sin(a) * r * 0.46, z + o * (w / 2 + 0.2));
  }
}

// ---------------------------------------------------------------- vehicles

function tank(p: Palette): PartDef[] {
  const h = builder();
  const wreck = isWreck(p);
  const tr = wreck ? p.d : TRACK;
  for (const z of [-8.6, 8.6]) {
    const o = Math.sign(z);
    // Track loop with individual links.
    h.prism([[-12.5, 1], [12.5, 1], [16.2, 4.4], [15, 7.2], [-15, 7.2], [-16.2, 4.4]], 4.6, tr, 0, 0, z);
    const link = (x: number, y: number, rz: number) => h.brick(1.1, 0.7, 5.2, tr, x, y, z, { rz });
    for (let k = 0; k < 15; k++) link(-12.6 + k * 1.8, 0.85, 0);
    for (let k = 0; k < 3; k++) {
      link(13.6 + k * 1.15, 1.9 + k * 1.05, 0.74);
      link(-13.6 - k * 1.15, 1.9 + k * 1.05, -0.74);
      link(15.9 - k * 0.4, 5 + k * 0.9, 1.98);
      link(-15.9 + k * 0.4, 5 + k * 0.9, -1.98);
    }
    for (const x of [-10.4, -5.2, 0, 5.2, 10.4]) {
      h.cyl(2.45, 2.45, 0.8, 14, RUBBER, x, 3.5, z + o * 2.5, 'z');
      h.cyl(1.7, 1.7, 0.5, 12, p.d, x, 3.5, z + o * 2.9, 'z');
      h.cyl(0.6, 0.6, 0.5, 8, METAL, x, 3.5, z + o * 3.2, 'z');
    }
    h.cyl(1.9, 1.9, 0.8, 9, METAL, 14, 4.6, z + o * 2.5, 'z');
    h.cyl(1.9, 1.9, 0.8, 9, METAL, -14, 4.6, z + o * 2.5, 'z');
    // Fender and bolted side skirts.
    h.box(32, 0.7, 6.2, p.b, 0, 7.9, z);
    for (let k = 0; k < 4; k++) h.box(6.2, 2.9, 0.5, k % 2 ? p.b : p.d, -10.2 + k * 6.8, 6.5, z + o * 3.3);
    h.box(2.4, 0.5, 5.6, p.d, 16.6, 7.3, z, { rz: -0.6 });
    // Stowage on the fenders.
    h.box(7, 2.2, 3.4, wreck ? p.d : CANVAS, -8.5, 9.3, z + o * 0.8);
    h.box(4.5, 1.7, 3, p.d, 1.5, 9, z + o * 0.9);
    h.cyl(0.35, 0.35, 9, 6, METAL, 5, 8.7, z + o * 1.8, 'x');
    h.torus(1.3, 0.25, METAL, 14.6, 5.9, o * 4, { ry: Math.PI / 2 }, 10);
  }
  h.prism([[-14, 3.6], [10.5, 3.6], [16, 7], [11.5, 10.6], [-13.4, 10.6], [-14.8, 8]], 12.4, p.b, 0, 0, 0);
  // Reactive armour tiles on the glacis.
  for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) h.box(2.4, 0.8, 2.6, p.l, 12.6 + j * 2, 9.9 - j * 1.6, -4.35 + i * 2.9, { rz: -0.67 });
  // Engine deck: raised grille, exhausts, spare track.
  h.box(9.5, 0.8, 10, p.d, -9, 10.8, 0);
  for (let k = 0; k < 7; k++) h.brick(8, 0.35, 0.55, k % 2 ? GUN : OPENING, -9, 11.3, -3.6 + k * 1.2);
  for (const z of [-3.6, 3.6]) {
    h.cyl(1.1, 1.1, 2.6, 10, GUN, -15.2, 8.6, z, 'x');
    h.cyl(0.75, 0.75, 0.3, 10, OPENING, -16.6, 8.6, z, 'x');
  }
  h.box(1, 2.6, 5, tr, -15, 6, 0);
  h.cyl(1.6, 1.6, 3.2, 14, p.d, 7.5, 10.9, 3.4);
  for (const z of [-4.9, 4.9]) {
    h.cyl(1, 1, 1.2, 10, p.d, 14.6, 8.9, z, 'x');
    if (!wreck) h.cyl(0.75, 0.75, 0.3, 10, LAMP, 15.3, 8.9, z, 'x');
  }

  const t = builder();
  t.cyl(6.6, 6.9, 1.2, 24, p.d, 0, 0.3, 0);
  // Wedge-faced turret with bustle.
  t.prism([[-9, -5.6], [2.5, -7.2], [9.6, -3], [9.6, 3], [2.5, 7.2], [-9, 5.6]], 5, p.b, 0, 3.2, 0, { rx: -Math.PI / 2 }, 0.8);
  t.prism([[-7.6, -4.6], [2.2, -5.8], [6.4, -2.4], [6.4, 2.4], [2.2, 5.8], [-7.6, 4.6]], 1.1, p.l, 0, 6, 0, { rx: -Math.PI / 2 });
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) t.box(2.4, 3.2, 0.8, p.l, 7.7 - k * 2.15, 3.3, s * (4.7 + k * 1.25), { ry: s * 0.53 });
    // Smoke grenade launchers.
    for (let k = 0; k < 3; k++) t.cyl(0.55, 0.55, 2.1, 8, GUN, -1.2 - k * 1.3, 4.6, s * 7.2, 'y', { rx: s * 0.9 });
  }
  // Gun: mantlet, sleeve, bore evacuator, muzzle brake.
  t.box(3.6, 3.6, 5.2, p.d, 9.9, 3, 0);
  t.cyl(1.75, 1.95, 3, 14, p.d, 12.8, 3, 0, 'x');
  t.cyl(1.05, 1.25, 16, 12, p.b, 19, 3, 0, 'x');
  t.cyl(1.7, 1.7, 3.2, 14, p.d, 19.5, 3, 0, 'x');
  t.cyl(1.65, 1.65, 2.6, 12, GUN, 27, 3, 0, 'x');
  t.cyl(0.85, 0.85, 0.3, 10, OPENING, 28.4, 3, 0, 'x');
  // Hatches, periscopes, commander's machine gun.
  t.cyl(2.5, 2.7, 1.3, 18, p.d, -2.4, 7, 2.7);
  t.cyl(1.9, 2.1, 0.5, 18, p.l, -2.4, 7.8, 2.7);
  t.cyl(1.9, 2, 0.7, 16, p.d, -1.4, 6.8, -2.9);
  for (let k = 0; k < 5; k++) t.brick(0.9, 0.6, 0.5, OPENING, -2.4 + Math.cos(k * 0.75 - 1.5) * 2.7, 7.4, 2.7 + Math.sin(k * 0.75 - 1.5) * 2.7);
  if (!wreck) {
    t.cyl(0.35, 0.35, 7, 6, GUN, 1.6, 9.6, 2.7, 'x');
    t.box(2.6, 1.2, 0.9, GUN, -1.6, 9.5, 2.7);
    t.box(1.3, 1, 1, BRASS, -1.6, 9.2, 3.8);
    t.cyl(0.13, 0.2, 13, 5, GUN, -7.4, 12, -4.2);
  }
  // Bustle rack with tarps.
  t.box(3.6, 2.8, 8.6, p.d, -10.6, 3.2, 0);
  t.cyl(1.2, 1.2, 8, 10, wreck ? p.d : CANVAS, -10.6, 5.6, 0, 'z');
  for (const z of [-4.2, 0, 4.2]) t.box(4, 0.3, 0.3, METAL, -10.6, 6.9, z);
  return [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'turret', geo: t.build(), material: 'satin', at: [-1, 10.5, 0] },
  ];
}

function launcher(p: Palette): PartDef[] {
  const h = builder();
  const wreck = isWreck(p);
  for (const z of [-8.4, 8.4]) for (const x of [-11.5, -3.2, 11]) wheel(h, 3.8, 3.4, x, 3.8, z, p.d);
  h.box(34, 2.2, 5, GUN, 0, 6, 0);
  for (const x of [-11.5, -3.2, 11]) h.cyl(0.9, 0.9, 14, 8, GUN, x, 3.8, 0, 'z');
  // Cab: sloped armoured windscreen, doors, mirrors, roof hatch.
  h.prism([[6, 7], [17, 7], [17.4, 11], [14.6, 17.2], [6, 17.2]], 13.6, p.b, 0, 0, 0, {}, 0.7);
  for (const s of [-1, 1]) {
    h.brick(0.4, 5, 5.4, OPENING, 16.15, 13.6, s * 3.1, { rz: 0.42 });
    h.brick(4.2, 3.4, 0.4, OPENING, 11.4, 14.4, s * 6.8);
    h.box(5.6, 7.2, 0.3, p.l, 11.2, 11.4, s * 6.75);
    h.box(0.5, 2, 1.2, GUN, 14.8, 14, s * 8.1);
    h.cyl(0.9, 0.9, 0.8, 10, wreck ? p.d : LAMP, 17.4, 8.8, s * 5, 'x');
    h.box(4.5, 0.6, 3.8, p.d, 11, 8, s * 8.4);
    h.box(13, 0.6, 3.8, p.d, -7.4, 8, s * 8.4);
    // Fuel tank and tool boxes under the bed.
    h.cyl(1.6, 1.6, 4.6, 12, METAL, 4, 5, s * 6.6, 'x');
  }
  h.box(1.4, 2.4, 14.4, GUN, 17.6, 6.4, 0);
  h.cyl(1.8, 1.8, 0.8, 14, p.d, 10, 17.4, -2.8);
  h.cyl(0.9, 0.9, 6, 10, GUN, 5, 14.6, 5.4);
  h.box(23, 1.2, 14, p.b, -6.5, 8.6, 0);
  for (let k = 0; k < 5; k++) h.box(0.7, 0.5, 13.6, p.d, -16 + k * 4.6, 9.3, 0);
  h.cyl(5.4, 6, 1.8, 20, METAL, -7, 10, 0);
  h.box(6, 3, 8, p.d, -7, 11.8, 0);
  // Twelve-tube rocket pod tilted up, facing forward.
  const pod = builder();
  pod.box(16, 7.6, 13.4, p.b, 0, 4.4, 0);
  for (const x of [-6, 0, 6]) pod.box(1.1, 8.4, 14.2, p.d, x, 4.4, 0);
  pod.box(16.8, 0.8, 1.6, p.l, 0, 8.5, 0);
  for (const y of [2, 4.4, 6.8]) for (const z of [-4.8, -1.6, 1.6, 4.8]) {
    pod.cyl(1.35, 1.35, 0.8, 12, GUN, 8.1, y, z, 'x');
    pod.cyl(1.05, 1.05, 0.3, 10, OPENING, 8.5, y, z, 'x');
    pod.cyl(1.1, 1.1, 0.4, 10, OPENING, -8.1, y, z, 'x');
    if (!wreck) pod.cone(0.95, 2.4, 10, '#c4452e', 9.4, y, z, { rz: -Math.PI / 2 });
  }
  const pg = pod.build();
  pg.rotateZ(0.32);
  pg.translate(-7, 12, 0);
  h.add(pg, null, 0, 0, 0);
  for (const z of [-3, 3]) h.cyl(0.7, 0.7, 7, 8, METAL, -2.5, 13.2, z, 'y', { rz: 0.5 });
  return [{ name: 'hull', geo: h.build(), material: 'satin' }];
}

function jeep(p: Palette): PartDef[] {
  const h = builder();
  const wreck = isWreck(p);
  for (const z of [-7, 7]) for (const x of [-7.4, 7.6]) wheel(h, 3.5, 2.8, x, 3.5, z, p.d);
  // Amphibious tub with a raked bow, hood, grille and flared arches.
  h.prism([[-11.6, 3], [8, 3], [12.8, 5.6], [12.2, 8.4], [-11.6, 8.4], [-12, 5]], 11, p.b, 0, 0, 0, {}, 0.6);
  h.prism([[3, 8], [12, 8], [11.6, 9.4], [3.2, 10.4]], 10, p.l, 0, 0, 0);
  for (let k = 0; k < 5; k++) h.box(4, 0.25, 0.6, p.d, 7.8, 10.05, -2.4 + k * 1.2, { rz: -0.12 });
  for (let k = 0; k < 6; k++) h.brick(0.5, 2, 0.7, OPENING, 12.5, 7.4, -2.5 + k);
  for (const s of [-1, 1]) {
    h.cyl(0.95, 0.95, 0.7, 12, METAL, 12.4, 7.7, s * 4.1, 'x');
    if (!wreck) h.cyl(0.75, 0.75, 0.3, 12, LAMP, 12.8, 7.7, s * 4.1, 'x');
    h.prism([[-4.4, 0], [4.4, 0], [3.2, 1.5], [-3.2, 1.5]], 2.8, p.d, 7.6, 6.8, s * 7);
    h.prism([[-4.4, 0], [4.4, 0], [3.2, 1.5], [-3.2, 1.5]], 2.8, p.d, -7.4, 6.8, s * 7);
    h.box(6, 0.5, 1.6, GUN, 0, 4, s * 6.4);
    h.box(10, 1, 0.6, p.d, -5, 9, s * 5.3);
    // Seats.
    h.box(3.4, 1.2, 3.6, CANVAS, -0.4, 8.9, s * 2.6);
    h.box(1, 3.8, 3.6, CANVAS, -2.4, 10.8, s * 2.6, { rz: 0.15 });
    h.box(0.5, 5.8, 0.5, p.d, 2.9, 12.6, s * 5.1, { rz: 0.18 });
    // Roll cage.
    h.cyl(0.4, 0.4, 7.6, 8, GUN, -4.6, 12.4, s * 4.8);
    h.cyl(0.32, 0.32, 8.2, 8, GUN, -8, 12, s * 4.8, 'y', { rz: -0.72 });
    h.cyl(1.1, 1.1, 3.2, 10, CANVAS, -10.4, 10, s * 3);
  }
  h.box(0.5, 0.5, 10.6, p.d, 2.3, 15.4, 0);
  h.box(0.5, 0.5, 10.6, p.d, 3.3, 10.4, 0);
  h.cyl(0.4, 0.4, 10, 8, GUN, -4.6, 16.2, 0, 'z');
  h.torus(1.3, 0.2, GUN, 1.4, 11, 2.6, { ry: Math.PI / 2, rz: 0.3 }, 12);
  h.cyl(0.2, 0.2, 2.4, 6, GUN, 2.3, 10.6, 2.6, 'x', { rz: -1.2 });
  h.box(3.6, 2.4, 6, CANVAS, -8, 9.4, 0);
  // Spare wheel, tow hook, whip antenna, ring-mounted machine gun.
  h.cyl(3, 3, 1.8, 16, RUBBER, -13, 7.2, 0, 'x');
  h.cyl(1.5, 1.5, 2, 12, p.d, -13, 7.2, 0, 'x');
  h.cyl(0.4, 0.5, 3, 8, GUN, -4.6, 17.4, 0);
  h.box(4, 1.3, 1.2, GUN, -3.6, 19, 0);
  h.cyl(0.4, 0.4, 7, 8, GUN, 1.6, 19.1, 0, 'x');
  h.box(1.4, 1.4, 1.2, BRASS, -3.4, 18.9, 1.2);
  if (!wreck) h.cyl(0.1, 0.16, 13, 5, GUN, -11, 15, -4.8);
  const glass = builder();
  glass.box(0.25, 4.4, 9.8, '#bfe0ea', 2.8, 12.9, 0, { rz: 0.18 });
  return [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'glass', geo: glass.build(), material: 'glass' },
  ];
}

function heli(p: Palette): PartDef[] {
  const h = builder();
  // Attack helicopter: slim fuselage tapering into the tail boom.
  h.add(loft([[13.4, -1.6, 0.5, 0.5], [12.4, -1.6, 1.9, 1.8, 0.2], [9, -1.4, 3.2, 3, 0.4], [4, -0.8, 4.2, 3.9, 0.5], [-3, 0, 5.4, 4.6, 0.5], [-8, 1, 4.6, 4, 0.4], [-13, 2, 2.6, 2.2, 0.2], [-22, 2.8, 1.6, 1.3], [-29, 3.6, 1.1, 0.9]], 20), p.b, 0, 0, 0);
  h.add(loft([[8, -4.2, 0.8, 1.8, 0.5], [2, -4.9, 1.2, 3.2, 0.5], [-7, -4.6, 1.2, 3.2, 0.5], [-11, -2.6, 0.6, 1.8, 0.5]], 14), p.d, 0, 0, 0);
  // Twin engines with intakes and exhausts.
  for (const s of [-1, 1]) {
    h.add(loft([[4.4, 5, 1.5, 1.5, 0.3], [2, 5.2, 2, 1.9, 0.3], [-5, 5, 2, 1.9, 0.3], [-9, 4.4, 1.3, 1.2]], 14), p.l, 0, 0, s * 3);
    h.cyl(1.2, 1.2, 0.5, 12, OPENING, 4.5, 5, s * 3, 'x');
    h.cyl(1.2, 1, 2.4, 12, GUN, -9.6, 4.6, s * 3.4, 'x', { ry: s * 0.35 });
    h.cyl(0.8, 0.8, 0.3, 10, OPENING, -10.9, 4.6, s * 3.9, 'x', { ry: s * 0.35 });
    // Stub wing with a rocket pod and missiles.
    h.prism([[-3.4, 0], [3, 0], [1.6, 8.6], [-2.4, 8.6]], 0.9, p.d, -1, -0.8, s * 3.2, { rx: (s * Math.PI) / 2 });
    h.cyl(1.6, 1.6, 7, 14, GUN, -0.8, -2.9, s * 8.2, 'x');
    h.cone(1.6, 1.8, 14, GUN, 3.6, -2.9, s * 8.2, { rz: -Math.PI / 2 });
    for (let k = 0; k < 6; k++) h.cyl(0.32, 0.32, 0.4, 6, OPENING, 3.1, -2.9 + Math.sin(k) * 0.95, s * 8.2 + Math.cos(k) * 0.95, 'x');
    for (const z of [10.6, 12]) {
      h.cyl(0.55, 0.55, 6.4, 8, BONE, -0.8, -1.8, s * z, 'x');
      h.cone(0.55, 1.3, 8, '#c4452e', 3, -1.8, s * z, { rz: -Math.PI / 2 });
      h.box(1, 1.7, 0.12, GUN, -3.4, -1.8, s * z);
    }
    h.box(3.4, 0.6, 3.4, p.d, -0.8, -0.9, s * 11.3);
    // Main wheels.
    h.cyl(0.4, 0.5, 5, 8, GUN, 1.5, -6.8, s * 4.2, 'y', { rx: -s * 0.35 });
    h.cyl(1.7, 1.7, 1.1, 14, RUBBER, 1.5, -8.8, s * 5.1, 'z');
    h.box(5, 0.35, 5, p.d, -26, 3.6, s * 2.6);
  }
  h.cyl(1.1, 1.1, 0.7, 12, RUBBER, -25, -0.4, 0, 'z');
  h.cyl(0.25, 0.25, 3, 6, GUN, -24.6, 1.2, 0, 'y', { rz: 0.3 });
  // Swept fin.
  h.prism([[-31.4, 3], [-25.6, 3], [-29, 11.4], [-32, 11.4]], 1, p.d, 0, 0, 0);
  h.prism([[-31.4, 8], [-28, 8], [-29, 11.4], [-32, 11.4]], 1.15, p.l, 0, 0, 0);
  // Rotor mast housing, chin gun, sensor ball.
  h.add(loft([[3, 7, 0.8, 1.4, 0.3], [0, 7.4, 1.6, 1.9, 0.3], [-6, 7, 1.2, 1.6, 0.3], [-10, 5.6, 0.5, 0.8]], 12), p.b, 0, 0, 0);
  h.sphere(1.5, GUN, 11, -4, 0);
  h.cyl(0.4, 0.4, 5.5, 8, GUN, 13.6, -4.6, 0, 'x');
  h.sphere(1.1, OPENING, 13, -1.4, 0, {}, 12, 8);
  const glass = builder();
  // Tandem canopy.
  glass.add(loft([[11.6, 0.2, 0.5, 0.8, 0.3], [9.6, 1.2, 1.7, 1.9, 0.4], [6.4, 1.8, 2, 2.2, 0.4], [5.6, 2.2, 1.9, 2.2, 0.4]], 16), '#bfe6f5', 0, 0, 0);
  glass.add(loft([[6.4, 2.6, 1.6, 2, 0.4], [4.8, 3.6, 2.2, 2.4, 0.4], [1, 4, 2.2, 2.4, 0.4], [0, 3.6, 1.6, 2, 0.4]], 16), '#bfe6f5', 0, 0, 0);
  const rotor = builder();
  rotor.cyl(1, 1.3, 2.2, 12, GUN, 0, -0.8, 0);
  rotor.cyl(2, 2, 0.8, 14, METAL, 0, 0.2, 0);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    rotor.box(5, 0.6, 1, METAL, Math.cos(a) * 3, 0.3, Math.sin(a) * 3, { ry: -a });
    rotor.box(18, 0.28, 2, GUN, Math.cos(a) * 14, 0.3, Math.sin(a) * 14, { ry: -a });
    rotor.box(1.6, 0.3, 2, '#d8b23c', Math.cos(a) * 22.4, 0.3, Math.sin(a) * 22.4, { ry: -a });
  }
  const tail = builder();
  tail.box(8, 1, 0.25, GUN, 0, 0, 0);
  tail.box(1, 8, 0.25, GUN, 0, 0, 0);
  tail.cyl(0.7, 0.7, 0.8, 8, METAL, 0, 0, 0, 'z');
  const parts: PartDef[] = [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'glass', geo: glass.build(), material: 'glass' },
  ];
  if (!isWreck(p)) {
    parts.push({ name: 'rotor', geo: rotor.build(), material: 'matte', at: [-1, 10.4, 0] });
    parts.push({ name: 'tailRotor', geo: tail.build(), material: 'matte', at: [-30, 8.4, 1.3] });
  }
  return parts;
}

function drone(p: Palette): PartDef[] {
  const h = builder();
  h.add(loft([[7, 0, 0.8, 1.6, 0.5], [4.5, 0.2, 2.1, 3.6, 0.5], [-4, 0.2, 2.4, 3.8, 0.5], [-7, 0, 1.2, 2.2, 0.5]], 16), p.b, 0, 0, 0);
  h.box(6, 0.8, 4, p.l, -1, 2.5, 0);
  h.sphere(1.7, OPENING, 5, -2, 0);
  h.box(7, 1.6, 1.2, GUN, 0, -2.6, 2.4);
  h.box(7, 1.6, 1.2, GUN, 0, -2.6, -2.4);
  const rotor = builder();
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    h.cyl(0.6, 0.8, 11, 8, p.d, Math.cos(a) * 6.5, 0.6, Math.sin(a) * 6.5, 'x', { ry: -a, rz: -Math.PI / 2 });
    h.cyl(1.4, 1.7, 2.4, 12, GUN, Math.cos(a) * 12, 0.9, Math.sin(a) * 12);
    h.torus(5.4, 0.35, p.d, Math.cos(a) * 12, 2.2, Math.sin(a) * 12, { rx: Math.PI / 2 }, 24);
    rotor.box(9.6, 0.2, 1, GUN, Math.cos(a) * 12, 0, Math.sin(a) * 12, { ry: -a + 0.8 });
  }
  return [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'rotor', geo: rotor.build(), material: 'matte', at: [0, 2.6, 0] },
  ];
}

/** FPV strike drone: an X-frame quadcopter carrying a warhead under its nose. */
function fpv(p: Palette): PartDef[] {
  const h = builder();
  h.box(9.5, 1, 5, GUN, 0, 0, 0);
  h.box(8, 0.7, 4, p.b, 0, 2.6, 0);
  for (const x of [-3, 3]) for (const z of [-1.7, 1.7]) h.cyl(0.25, 0.25, 2.6, 6, BRASS, x, 1.3, z);
  h.box(6, 2, 3, '#3a3f2c', -0.6, 4, 0);
  h.box(1, 2.2, 3.4, p.l, -0.6, 4.1, 0);
  h.brick(2.2, 2.2, 2.4, OPENING, 5, 1.6, 0);
  h.cyl(0.7, 0.8, 0.8, 10, METAL, 6.4, 1.7, 0, 'x');
  h.cyl(0.16, 0.16, 6, 5, RUBBER, -5, 5, 0, 'y', { rz: 0.5 });
  h.sphere(0.6, p.l, -6.4, 7.6, 0);
  // Shaped-charge warhead slung underneath, pointing forward.
  h.cyl(1.7, 1.2, 7, 14, '#5d6b45', 1, -2.4, 0, 'x', { rz: Math.PI / 2 });
  h.cone(1.7, 3.6, 14, '#5d6b45', 6.3, -2.4, 0, { rz: -Math.PI / 2 });
  h.cyl(0.4, 0.4, 2, 8, BRASS, 8.6, -2.4, 0, 'x');
  h.cyl(1.75, 1.75, 0.7, 14, '#c9442f', 3.4, -2.4, 0, 'x');
  const rotor = builder();
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    h.box(9, 0.8, 1.3, GUN, Math.cos(a) * 4.8, 0.2, Math.sin(a) * 4.8, { ry: -a });
    h.cyl(1.2, 1.3, 1.9, 12, p.b, Math.cos(a) * 8.5, 1.2, Math.sin(a) * 8.5);
    for (const da of [0.7, -0.9]) rotor.box(7.4, 0.2, 0.9, '#d06a2c', Math.cos(a) * 8.5, 0, Math.sin(a) * 8.5, { ry: -a + da });
  }
  return [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'rotor', geo: rotor.build(), material: 'matte', at: [0, 2.5, 0] },
  ];
}

/** Missile boat: a planing hull, a wheelhouse, a gun on the foredeck and two missile racks aft. */
function boat(p: Palette): PartDef[] {
  const h = builder('paint');
  const wreck = isWreck(p);
  const DECK = wreck ? p.d : '#6f7a7e';
  const GREY = wreck ? p.b : '#8b979c';
  const GREY_L = wreck ? p.l : '#a7b2b5';
  // Hull lofted from bow to transom: a sharp flared bow over a deep V.
  const plan: [number, number][] = [[-21, -7], [-8, -8], [8, -7], [17, -4], [25, 0], [17, 4], [8, 7], [-8, 8], [-21, 7]];
  const at = (k: number, w: number, dx = 0): [number, number][] => plan.map(([x, z]) => [x * k + dx, z * w]);
  const lay = (s: [number, number][], y: number, t: number, c: string, o = {}) => h.prism(s, t, c, 0, y, 0, { rx: -Math.PI / 2, ...o });
  lay(at(0.8, 0.5, -2.6), -1.6, 3, p.d);
  lay(at(0.9, 0.78, -1.4), 0.8, 2.6, p.d);
  lay(at(0.97, 0.94, -0.4), 3, 2.4, p.b);
  lay(plan, 5, 2, p.b);
  lay(at(1.012, 1.03), 5.7, 0.7, p.l);
  lay(at(0.95, 0.88), 6.2, 0.5, DECK);
  // Spray rails, bow number panels and rubbing strake.
  for (const s of [-1, 1]) {
    h.box(26, 0.7, 0.9, p.l, -6, 2.6, s * 6.9);
    h.box(7, 1.7, 0.4, '#e9e4d2', 11.4, 4.7, s * 5.9, { ry: s * 0.32 });
    // Guard rails round the bow.
    for (const [x, z] of [[4, 6.4], [9.5, 5.6], [14.5, 4.2], [19, 2.4]]) h.cyl(0.16, 0.16, 2.6, 5, METAL, x, 7.7, s * z);
    h.box(15.6, 0.2, 0.2, METAL, 11.8, 8.9, s * 4.5, { ry: s * 0.26 });
    // Launch rails aft, two canisters a side, angled up and slightly out.
    const rack = builder('paint');
    for (const dy of [0, 3.5]) {
      rack.box(14, 3.1, 3.1, dy ? GREY_L : GREY, 0, dy, 0);
      rack.box(0.7, 3.5, 3.5, p.d, 5.4, dy, 0);
      rack.box(0.7, 3.5, 3.5, p.d, -5.4, dy, 0);
      rack.brick(0.3, 2.4, 2.4, OPENING, 7, dy, 0);
      if (!wreck) rack.cone(0.95, 1.9, 10, '#c4452e', 7.7, dy, 0, { rz: -Math.PI / 2 });
    }
    const g = rack.build();
    g.rotateZ(0.26);
    g.rotateY(-s * 0.12);
    g.translate(-12, 9.6, s * 5);
    h.add(g, null, 0, 0, 0);
    h.box(8, 2.2, 1.2, GUN, -12.6, 7.3, s * 5);
    // Outdrives, exhausts and a life ring.
    h.box(4.4, 4.6, 2.6, GUN, -22.6, 3.4, s * 3.8);
    h.cyl(1.6, 1.6, 0.6, 12, METAL, -24.4, 0.4, s * 3.8, 'x');
    h.cyl(0.8, 0.8, 1.2, 10, OPENING, -21.4, 5.4, s * 5.6, 'x');
    h.torus(1.3, 0.42, wreck ? p.d : '#e2672f', -1.4, 10.6, s * 4.75, {}, 14);
  }
  // Wheelhouse with raked windscreen, side windows, roof and flying bridge.
  h.prism([[-6.6, 6.4], [6.6, 6.4], [3.6, 12.6], [-6, 12.6]], 9, GREY, 0, 0, 0, {}, 0.5);
  for (const z of [-2.8, 0, 2.8]) h.brick(0.4, 3, 2.3, OPENING, 4.95, 10.2, z, { rz: 0.45 });
  for (const s of [-1, 1]) for (const x of [-3.6, 0.6]) h.brick(3, 2.4, 0.3, OPENING, x, 10.5, s * 4.5);
  h.box(12, 0.7, 10, GREY_L, -1.4, 12.9, 0);
  h.box(0.6, 2.4, 8, p.b, 3.4, 14.2, 0, { rz: 0.3 });
  for (const s of [-1, 1]) h.box(6, 1.6, 0.5, p.b, 0.2, 13.9, s * 4);
  // Mast: radar bar, dome, lights, aerials.
  for (const s of [-1, 1]) h.cyl(0.35, 0.45, 9, 6, GUN, -5.4, 17, s * 1.7, 'y', { rx: -s * 0.14 });
  h.box(1.4, 0.6, 3.4, GUN, -5.4, 21.2, 0);
  h.cyl(1.7, 1.9, 1.6, 14, wreck ? p.d : BONE, -5.4, 22.3, 0);
  if (!wreck) {
    h.cyl(0.12, 0.18, 10, 5, GUN, -7.4, 18, -3.8);
    h.cyl(0.5, 0.5, 0.7, 8, LAMP, 4.2, 13.6, 0, 'x');
  }
  // Engine hatch, bollards, anchor winch.
  h.box(7, 0.8, 5.4, p.d, -16, 6.9, 0);
  for (let k = 0; k < 4; k++) h.brick(1, 0.3, 4.4, OPENING, -18.4 + k * 1.7, 7.4, 0);
  h.cyl(0.8, 0.8, 1.8, 10, GUN, 19.4, 7, 0, 'z');
  // Remote gun mount on the foredeck.
  const t = builder();
  t.cyl(2.7, 3, 1.2, 18, p.d, 0, 0.4, 0);
  t.prism([[-2.8, 0], [2.6, 0], [3, 1.7], [1.4, 3.2], [-2.4, 3.2]], 4, p.b, 0, 1, 0, {}, 0.4);
  for (const z of [-0.8, 0.8]) t.cyl(0.4, 0.45, 8, 8, GUN, 6, 2.7, z, 'x');
  t.box(1.8, 1.5, 1.4, BRASS, -0.6, 2.4, 2.4);
  t.sphere(0.8, OPENING, 1.2, 4.4, -1, {}, 10, 6);
  return [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'turret', geo: t.build(), material: 'satin', at: [11, 6.4, 0] },
  ];
}

/** The survival boss: a battleship with two gun turrets (only the forward one turns). */
function battleship(p: Palette): PartDef[] {
  const h = builder('paint');
  const GREY = '#66707a';
  const GREY_L = '#7f8a92';
  const DECK = '#7d6f55';
  const plan: [number, number][] = [[-50, -9], [-44, -12.5], [20, -13], [42, -8], [57, 0], [42, 8], [20, 13], [-44, 12.5], [-50, 9]];
  const keel: [number, number][] = plan.map(([x, z]) => [x * 0.93 - 1.5, z * 0.8]);
  const lay = (s: [number, number][], y: number, t: number, c: string, o = {}) => h.prism(s, t, c, 0, y, 0, { rx: -Math.PI / 2, ...o });
  lay(keel, -2, 5, p.d);
  lay(plan, 3, 6, GREY);
  lay(plan.map(([x, z]) => [x * 1.004, z * 1.02]), 1.1, 1.1, p.b);
  lay(plan.map(([x, z]) => [x * 0.97, z * 0.93]), 6.3, 0.6, DECK, { s: 'cloth' });
  // Rails and portholes.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 13; k++) h.cyl(0.18, 0.18, 2.4, 5, METAL, -44 + k * 5.2, 7.6, s * 12.2);
    h.box(64, 0.2, 0.2, METAL, -12.5, 8.7, s * 12.2);
    for (let k = 0; k < 11; k++) h.cyl(0.6, 0.6, 0.4, 8, OPENING, -40 + k * 5.6, 4, s * 12.95, 'z');
    // Secondary guns and lifeboats.
    for (const x of [-24, 4]) {
      h.cyl(2.3, 2.6, 2.4, 14, GREY_L, x, 7.8, s * 9.6);
      h.cyl(0.5, 0.5, 6, 8, GUN, x + 3.4, 8.8, s * 9.6, 'x', { ry: -s * 0.4 });
    }
    h.add(loft([[-4, 0, 0.6, 0.5], [-2.5, 0, 1.2, 1.2], [2.5, 0, 1.2, 1.2], [4, 0, 0.6, 0.5]], 10), BONE, -13, 9.4, s * 9.8, { s: 'paint' });
  }
  // Stepped superstructure, bridge with a window band, funnels, radar mast.
  h.box(34, 5, 15, GREY, -10, 9, 0);
  h.box(24, 5, 12, GREY_L, -8, 14, 0);
  h.box(12, 6, 11, GREY, -1, 19, 0);
  h.brick(12.6, 1.6, 11.6, OPENING, -1, 20.4, 0);
  h.box(13.6, 0.8, 13, GREY_L, -1, 22.4, 0);
  for (const x of [-12, -20]) {
    h.cyl(3, 3.5, 12, 18, GREY, x, 18, 0, 'y', { rz: 0.1 });
    h.cyl(3.15, 3.15, 1.8, 18, p.b, x - 0.4, 22, 0, 'y', { rz: 0.1 });
    h.cyl(2.5, 2.5, 0.4, 16, OPENING, x - 0.6, 24.1, 0, 'y', { rz: 0.1 });
  }
  h.cyl(0.5, 0.9, 20, 8, GUN, -4, 31, 0);
  for (const s of [-1, 1]) h.cyl(0.3, 0.3, 14, 6, GUN, -5.5, 28, s * 1.6, 'y', { rx: s * 0.14 });
  h.box(0.6, 0.6, 12, GUN, -4, 34, 0);
  h.box(1, 3.4, 8, METAL, -3, 38, 0);
  h.cyl(1.7, 2, 2, 14, GREY_L, -1, 24, 0);
  h.box(1, 0.8, 7, METAL, -1, 25.4, 0);
  h.box(6, 0.3, 20, p.b, -30, 6.8, 0);
  // Aft gun (fixed), anchor gear.
  h.cyl(6, 6.4, 1.4, 20, GREY_L, -36, 7.4, 0);
  h.prism([[-6, -5], [4, -5.6], [6, -3], [6, 3], [4, 5.6], [-6, 5]], 4, GREY, -36, 10, 0, { rx: -Math.PI / 2, ry: 0 });
  for (const z of [-2, 2]) h.cyl(0.9, 1.1, 12, 10, GUN, -46, 10.4, z, 'x');
  h.cyl(1.4, 1.4, 1.6, 12, METAL, 44, 7.4, 0);
  h.box(0.4, 0.4, 0.4, METAL, 0, 0, 0);
  const t = builder('paint');
  t.cyl(7, 7.4, 1.6, 24, GREY_L, 0, 0.6, 0);
  t.prism([[-8, -6], [5, -6.8], [8, -3.6], [8, 3.6], [5, 6.8], [-8, 6]], 5, GREY, 0, 4, 0, { rx: -Math.PI / 2 }, 0.7);
  t.box(8, 0.6, 7, p.b, -1, 6.8, 0);
  t.box(2, 1.4, 14.6, GUN, -3, 5, 0);
  for (const z of [-3.4, 0, 3.4]) {
    t.cyl(1.5, 1.7, 3, 12, GREY_L, 9, 4.4, z, 'x');
    t.cyl(0.95, 1.15, 17, 12, GUN, 17, 4.4, z, 'x');
    t.cyl(0.7, 0.7, 0.3, 10, OPENING, 25.6, 4.4, z, 'x');
  }
  return [
    { name: 'hull', geo: h.build(), material: 'satin' },
    { name: 'turret', geo: t.build(), material: 'satin', at: [24, 7, 0] },
  ];
}

// ---------------------------------------------------------------- structures

/** Square frustum (pyramid stump) via a 4-sided cylinder turned 45 degrees. */
function frustum(b: ModelBuilder, halfBottom: number, halfTop: number, h: number, colour: string, x: number, y: number, z: number) {
  const g = new THREE.CylinderGeometry(halfTop * Math.SQRT2, halfBottom * Math.SQRT2, h, 4).toNonIndexed();
  g.computeVertexNormals();
  b.add(g, colour, x, y, z, { ry: Math.PI / 4 });
}

/** A sandbag: a squashed superellipsoid, slightly slumped. */
function sandbag(b: ModelBuilder, x: number, y: number, z: number, ry: number, l = 7.4, tint = 0) {
  const c = ['#b09a6a', '#a58f60', '#bba678'][tint % 3];
  b.add(loft([[-l / 2, 0, 0.7, 1.2, 0.4], [-l * 0.3, 0, 1.6, 2.3, 0.4], [l * 0.3, 0, 1.6, 2.3, 0.4], [l / 2, 0, 0.7, 1.2, 0.4]], 6), c, x, y, z, { ry, s: 'cloth' });
}

function tower(p: Palette): PartDef[] {
  const b = builder('stone');
  // Battered plinth, main keep, string courses, parapet.
  b.box(62, 3, 62, STONE_D, 0, 1.5, 0);
  frustum(b, 29.5, 26.5, 24, STONE, 0, 14, 0);
  b.box(56, 1.6, 56, STONE_L, 0, 26.4, 0);
  b.box(52, 13, 52, STONE_L, 0, 33, 0);
  b.box(55, 1.8, 55, STONE_D, 0, 39.2, 0);
  for (let i = -3; i <= 3; i++)
    for (const s of [-1, 1]) {
      // Corbels and merlons.
      b.brick(1.8, 3, 2.4, STONE_D, i * 6.4, 37.2, s * 26.6);
      b.brick(2.4, 3, 1.8, STONE_D, s * 26.6, 37.2, i * 6.4);
      if (i % 2) continue;
      b.box(6, 5.4, 3, STONE, i * 6.4, 42.6, s * 25.6);
      b.box(3, 5.4, 6, STONE, s * 25.6, 42.6, i * 6.4);
      b.brick(6.8, 0.8, 3.8, STONE_L, i * 6.4, 45.6, s * 25.6);
      b.brick(3.8, 0.8, 6.8, STONE_L, s * 25.6, 45.6, i * 6.4);
    }
  for (const cx of [-26, 26]) for (const cz of [-26, 26]) {
    b.cyl(6, 7.4, 42, 18, STONE, cx, 21, cz);
    b.cyl(7.4, 6, 3, 18, STONE_D, cx, 42.6, cz);
    b.cyl(7.4, 7.4, 2.4, 18, STONE_L, cx, 45, cz);
    for (let k = 0; k < 6; k++) b.brick(3, 3, 2, STONE, cx + Math.cos((k * Math.PI) / 3) * 6.2, 47.4, cz + Math.sin((k * Math.PI) / 3) * 6.2, { ry: (-k * Math.PI) / 3 + Math.PI / 2 });
    // Conical team-coloured roofs, tile by tile in rings.
    for (let k = 0; k < 4; k++) b.cyl(4.8 - k * 1.25, 6.4 - k * 1.25, 3, 16, k % 2 ? p.d : p.b, cx, 48.4 + k * 2.7, cz);
    b.sphere(0.8, BRASS, cx, 59, cz, {}, 8, 6);
  }
  // Gate with iron-bound doors, arrow slits with lit interiors, banners.
  for (const s of [-1, 1]) {
    b.box(15, 17, 2.4, STONE_D, 0, 9, s * 28.4);
    b.box(11, 14, 1.2, WOOD, 0, 8, s * 29.6);
    for (const y of [4, 11]) b.box(11.4, 1.1, 1.5, GUN, 0, y, s * 29.7);
    b.brick(0.4, 14, 1.4, OPENING, 0, 8, s * 29.7);
    for (const w of [-15, 15]) {
      b.brick(3.6, 8.6, 1, STONE_D, w, 33, s * 26);
      b.brick(1.7, 6.8, 1.2, OPENING, w, 33, s * 26.1);
      b.brick(1, 8.6, 3.6, STONE_D, s * 26, 33, w);
      b.brick(1.2, 6.8, 1.7, OPENING, s * 26.1, 33, w);
    }
    b.box(9, 15, 0.5, p.b, 0, 30.5, s * 27.9, { s: 'cloth' });
    b.box(9, 2.6, 0.6, p.l, 0, 30.5, s * 28, { s: 'cloth' });
    b.cyl(0.4, 0.4, 11, 6, BRASS, 0, 38, s * 28, 'x');
    b.box(0.5, 13, 9, p.b, s * 27.6, 31, 0, { s: 'cloth' });
    b.box(0.6, 2.6, 9, p.l, s * 27.7, 31, 0, { s: 'cloth' });
  }
  // Roof: planked deck, inner turret with flag, supplies.
  b.brick(47, 1, 47, '#75695a', 0, 39.8, 0, { s: 'concrete' });
  b.box(22, 7, 22, STONE, 0, 43, 0);
  b.box(24.4, 1.6, 24.4, STONE_L, 0, 47, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) b.box(4, 3, 4, STONE, x * 9.8, 49, z * 9.8);
  b.box(5, 4, 5, WOOD, 17, 42, 15);
  b.box(4, 3, 4, WOOD, 17, 41.6, 9.6);
  b.cyl(2, 2, 4.6, 12, p.d, -17, 42.4, 14, 'y');
  b.cyl(2, 2, 4.6, 12, p.b, -17, 42.4, 9.6, 'y');
  b.cyl(0.5, 0.7, 24, 8, BONE, 0, 58, 0, 'y', { s: 'metal' });
  // Flag with a ripple.
  for (let k = 0; k < 6; k++) b.box(2.6, 8, 0.5, k < 2 ? p.l : p.b, 1.7 + k * 2.3, 65.2 - k * 0.12, Math.sin(k * 1.1) * 0.8, { ry: Math.cos(k * 1.1) * -0.35, s: 'cloth' });
  return [{ name: 'base', geo: b.build(), material: 'matte' }];
}

function bunker(p: Palette, side: '0' | '1'): PartDef[] {
  const b = builder('concrete');
  const dir = side === '0' ? 1 : -1;
  b.box(64, 3, 64, CONCRETE, 0, 1.5, 0);
  // Corrugated hangar: ribbed half-cylinder along x, thick end walls, open blast door facing the pad.
  const SKIN = '#8f988f';
  for (let k = 0; k < 27; k++) {
    const g = new THREE.CylinderGeometry(k % 2 ? 26.6 : 25.9, k % 2 ? 26.6 : 25.9, 2, 28, 1, true, 0, Math.PI);
    b.add(g, SKIN, -26 + k * 2, 3, 0, { rz: Math.PI / 2, s: 'metal' });
  }
  const arch = (r: number): [number, number][] => Array.from({ length: 17 }, (_, i) => [Math.cos((i / 16) * Math.PI) * r, Math.sin((i / 16) * Math.PI) * r]);
  b.prism(arch(27.6), 2, CONCRETE, -27 * dir, 3, 0, { ry: Math.PI / 2 }, 0.6);
  b.prism(arch(28), 3, CONCRETE, 27 * dir, 3, 0, { ry: Math.PI / 2 }, 0.6);
  // Door recess, hazard frame, interior glow, sliding doors.
  b.brick(1.2, 20, 31, OPENING, 28.4 * dir, 13, 0);
  for (const s of [-1, 1]) {
    b.box(1.4, 20, 5.5, p.b, 29.2 * dir, 13, s * 13.4);
    for (let k = 0; k < 4; k++) b.box(0.5, 1, 5, p.d, 30 * dir, 6 + k * 4.6, s * 13.4);
    b.cyl(1.2, 1.2, 1, 12, '#ffcf6a', 29.4 * dir, 25, s * 9, 'x');
    b.box(6, 6, 10, CONCRETE, 29 * dir, 6, s * 22);
    for (let j = 0; j < 2; j++) for (let k = 0; k < 4; k++) sandbag(b, (29 + (j ? 0.4 : 0)) * dir, 4.4 + j * 2.6 + 6, s * (18 + k * 3.2), 0.1 * k, 6.4, k + j);
  }
  b.box(2, 3.4, 34, p.b, 29.2 * dir, 24.2, 0);
  for (let k = 0; k < 8; k++) b.brick(2.2, 3.6, 2, k % 2 ? OPENING : '#d8a62c', 29.2 * dir, 24.2, -14 + k * 4, { s: 'paint' });
  // Roof vents, generator, fuel drums, radar.
  for (const x of [-14, 2]) {
    b.cyl(2.4, 2.8, 4, 14, METAL, x * dir, 30.4, 0);
    b.cyl(3.4, 3.4, 0.9, 14, p.d, x * dir, 32.6, 0);
  }
  b.box(10, 7, 6, p.d, -20 * dir, 6.5, 29);
  for (let k = 0; k < 5; k++) b.brick(0.6, 5, 0.4, OPENING, (-23 + k * 1.6) * dir, 6.6, 32.2);
  for (let k = 0; k < 4; k++) {
    b.cyl(2, 2, 5, 14, k % 2 ? p.b : '#9a5a2c', (-6 + k * 4.4) * dir, 5.4, 30, 'y', { s: 'paint' });
    b.torus(2.05, 0.2, GUN, (-6 + k * 4.4) * dir, 5.4, 30, { rx: Math.PI / 2 }, 14);
  }
  b.box(5, 22, 5, CONCRETE, -26 * dir, 14, -26);
  for (let k = 0; k < 4; k++) b.box(0.4, 18, 0.4, METAL, (-26 + (k & 1 ? 1.6 : -1.6)) * dir, 34, -26 + (k & 2 ? 1.6 : -1.6));
  for (let k = 0; k < 4; k++) b.box(4, 0.35, 4, METAL, -26 * dir, 27 + k * 4.6, -26);
  const dish = new THREE.SphereGeometry(8, 20, 8, 0, Math.PI * 2, 0, 0.85);
  b.add(dish, '#d5dadb', -26 * dir, 52, -26, { rz: 2.3 * dir, s: 'paint' });
  b.add(new THREE.SphereGeometry(7.8, 20, 8, 0, Math.PI * 2, 0, 0.85).scale(1, 1, -1), '#aeb6b8', -26 * dir, 52, -26, { rz: 2.3 * dir, s: 'paint' });
  b.cyl(0.25, 0.25, 8, 6, METAL, -29.5 * dir, 49, -26, 'y', { rz: 2.3 * dir });
  b.box(18, 0.4, 1.4, p.l, 20 * dir, 3.2, 31);
  b.box(18, 0.4, 1.4, p.l, 20 * dir, 3.2, -31);
  return [{ name: 'base', geo: b.build(), material: 'matte' }];
}

function gunBase(b: ModelBuilder) {
  b.cyl(15.2, 15.8, 2, 24, CONCRETE, 0, 1, 0);
  b.cyl(11.6, 14.2, 7.4, 12, CONCRETE, 0, 5.4, 0);
  b.cyl(11.8, 11.8, 1.2, 24, METAL, 0, 9.4, 0);
  for (let k = 0; k < 12; k++) b.cyl(0.55, 0.55, 0.8, 6, GUN, Math.cos((k * Math.PI) / 6) * 10.6, 10.2, Math.sin((k * Math.PI) / 6) * 10.6);
  b.box(3, 5.5, 5, GUN, -13, 4.6, 0, { rz: -0.3 });
}

function turret(p: Palette, guard: boolean): PartDef[] {
  const b = builder('concrete');
  gunBase(b);
  if (guard)
    for (let j = 0; j < 2; j++)
      for (let k = 0; k < 13; k++) {
        const a = ((k + j * 0.5) * Math.PI * 2) / 13;
        if (Math.cos(a) < -0.9) continue;
        sandbag(b, Math.cos(a) * 14.8, 3.4 + j * 2.8, Math.sin(a) * 14.8, -a + Math.PI / 2, 7.4, k + j);
      }
  const h = builder('paint');
  // Armoured cupola: domed shell with a ring, hatch, sight and spare plates.
  h.cyl(9, 9.3, 1.6, 28, p.d, 0, 0.4, 0);
  h.add(loft([[0, 0, 8.6, 8.6], [2.6, 0, 8.2, 8.2], [4.8, 0, 6.9, 6.9], [6.4, 0, 4.6, 4.6], [7, 0, 2.4, 2.4]], 28), p.b, 0, 0.8, 0, { rz: Math.PI / 2 });
  h.cyl(2.7, 2.9, 0.9, 18, p.d, -1.6, 7.9, 0);
  h.cyl(0.5, 0.5, 1.6, 8, GUN, -1.6, 9, 1.4);
  h.brick(1.6, 1.4, 1.6, OPENING, 3.6, 7.6, -3);
  for (const s of [-1, 1]) h.box(5, 3.4, 0.7, p.l, 1.5, 3.4, s * 8.3, { ry: -s * 0.16, rx: -s * 0.3 });
  h.box(4, 3.4, 5.4, p.d, -8.2, 2.8, 0);
  if (guard) {
    // Twin barrels behind a gun shield.
    h.box(1.3, 8.6, 15, p.l, 8.8, 3.8, 0, { rz: 0.16 });
    h.brick(1.5, 3, 8.4, OPENING, 9.1, 3.6, 0, { rz: 0.16 });
    for (const z of [-2.3, 2.3]) {
      h.cyl(1.7, 1.9, 5, 14, p.d, 10.5, 3.6, z, 'x');
      h.cyl(1, 1.15, 14, 12, GUN, 18, 3.6, z, 'x');
      h.cyl(1.5, 1.5, 2.6, 12, GUN, 25, 3.6, z, 'x');
      h.cyl(0.75, 0.75, 0.3, 10, OPENING, 26.4, 3.6, z, 'x');
    }
    h.box(4, 2.6, 2.4, BRASS, 5, 6.4, 5);
  } else {
    h.box(4.4, 4.8, 6.4, p.d, 7.4, 3.4, 0);
    h.cyl(2, 2.3, 4, 14, p.d, 11, 3.5, 0, 'x');
    h.cyl(1.25, 1.5, 14, 12, GUN, 18, 3.5, 0, 'x');
    h.cyl(2.1, 2.1, 3, 12, GUN, 25, 3.5, 0, 'x');
    h.cyl(1, 1, 0.3, 10, OPENING, 26.6, 3.5, 0, 'x');
  }
  return [
    { name: 'base', geo: b.build(), material: 'matte' },
    { name: 'head', geo: h.build(), material: 'satin', at: [0, 10, 0] },
  ];
}

function aa(p: Palette): PartDef[] {
  const b = builder('concrete');
  gunBase(b);
  const h = builder('paint');
  h.cyl(7, 7.4, 1.6, 24, p.d, 0, 0.4, 0);
  for (const s of [-1, 1]) {
    h.prism([[-4.5, 0], [4.5, 0], [2.6, 10], [-2.6, 10]], 2, p.b, 0, 1, s * 5.2);
    h.cyl(1.7, 1.7, 0.8, 12, METAL, 0, 9, s * 6.5, 'z');
  }
  h.box(6, 4, 7, p.d, -4, 3.4, 0);
  // Tracking radar on the back.
  h.cyl(0.6, 0.6, 7, 8, GUN, -7.6, 7, 0);
  h.box(1, 4.6, 7.4, p.l, -7.6, 12, 0, { rz: 0.35 });
  const pod = builder('paint');
  pod.box(13, 1.4, 14, p.d, 0, 0.2, 0);
  for (const z of [-5, -1.7, 1.7, 5])
    for (const y of [2.6, 5.8]) {
      pod.cyl(1.5, 1.5, 13, 12, p.b, 0, y, z, 'x');
      pod.cyl(1.62, 1.62, 1, 12, p.l, 5.4, y, z, 'x');
      pod.cyl(1.25, 1.25, 0.3, 10, OPENING, -6.6, y, z, 'x');
      pod.cyl(1, 1, 3, 10, BONE, 7, y, z, 'x', { s: 'paint' });
      pod.cone(1, 3.2, 10, '#c4452e', 10, y, z, { rz: -Math.PI / 2, s: 'paint' });
    }
  const pg = pod.build();
  pg.rotateZ(0.5);
  pg.translate(0, 8, 0);
  h.add(pg, null, 0, 0, 0);
  return [
    { name: 'base', geo: b.build(), material: 'matte' },
    { name: 'head', geo: h.build(), material: 'satin', at: [0, 10, 0] },
  ];
}

function wall(): PartDef[] {
  const b = builder('concrete');
  const R = random(77);
  // Concrete barrier block, crowned with a double row of slumped sandbags.
  b.box(32, 2.4, 32, '#7f8179', 0, 1.2, 0);
  const g = new THREE.CylinderGeometry(14.4 * Math.SQRT2, 15.9 * Math.SQRT2, 12, 4).toNonIndexed();
  g.computeVertexNormals();
  b.add(g, CONCRETE, 0, 8, 0, { ry: Math.PI / 4 });
  b.brick(29.4, 0.9, 29.4, '#a9aaa1', 0, 13.8, 0);
  for (const s of [-1, 1]) {
    b.brick(7, 6, 0.6, '#868880', s * 8, 7.6, 15.4, { rx: -0.12 });
    b.brick(7, 6, 0.6, '#868880', s * 8, 7.6, -15.4, { rx: 0.12 });
  }
  for (let k = 0; k < 4; k++) for (let j = 0; j < 4; j++) sandbag(b, -10.8 + j * 7.2, 15.6, -10 + k * 6.6, (R() - 0.5) * 0.3, 7.2, Math.floor(R() * 3));
  for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) if (R() < 0.75) sandbag(b, -7.2 + j * 7.2, 18, -6.6 + k * 6.6, (R() - 0.5) * 0.4 + (k === 1 ? Math.PI / 2 : 0), 7.2, Math.floor(R() * 3));
  return [{ name: 'base', geo: b.build(), material: 'matte' }];
}

// ---------------------------------------------------------------- vegetation

/** Collects small leaf blades: soft outward normals, brighter towards the outside. */
class Leaves {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];

  /** Diamond-shaped leaf from `a` along `dir`, `len` long and `wid` wide. */
  leaf(a: THREE.Vector3, dir: THREE.Vector3, side: THREE.Vector3, len: number, wid: number, n: THREE.Vector3, c0: THREE.Color, c1: THREE.Color, droop = 0) {
    const mid = a.clone().addScaledVector(dir, len * 0.45);
    const tip = a.clone().addScaledVector(dir, len);
    tip.y -= droop;
    const l = mid.clone().addScaledVector(side, wid / 2);
    const r = mid.clone().addScaledVector(side, -wid / 2);
    const cm = c0.clone().lerp(c1, 0.5);
    for (const [v, c] of [[a, c0], [l, cm], [r, cm], [l, cm], [tip, c1], [r, cm]] as [THREE.Vector3, THREE.Color][]) {
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(c.r, c.g, c.b, 7.5 / 8);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4));
    return g;
  }
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function pine(): PartDef[] {
  const b = builder('foliage');
  const R = random(4711);
  b.cyl(0.4, 2.3, 32, 9, '#5b442e', 0, 16, 0);
  const lv = new Leaves();
  const dark = new THREE.Color('#1c3a20');
  const light = new THREE.Color('#5d8a45');
  const tiers = 9;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = 8 + f * 27;
    const rad = 13.5 * Math.pow(1 - f, 0.85) + 1.6;
    const n = Math.round(15 - f * 7);
    for (let k = 0; k < n; k++) {
      const a = ((k + R() * 0.6 + t * 0.5) / n) * Math.PI * 2;
      const out = V(Math.cos(a), 0, Math.sin(a));
      const len = rad * (0.82 + R() * 0.3);
      const side = V(-out.z, 0, out.x);
      const dir = out.clone().setY(-0.32 - R() * 0.15).normalize();
      const nm = out.clone().setY(0.9).normalize();
      const tip = light.clone().multiplyScalar(0.85 + R() * 0.35);
      const at = V(0, y + 2.5 + R(), 0);
      lv.leaf(at, dir, side, len, len * 0.42, nm, dark, tip, 0.8);
      // Side twigs break up the outline.
      for (const s of [-1, 1]) lv.leaf(at.clone().addScaledVector(dir, len * 0.45), dir.clone().addScaledVector(side, s * 0.75).normalize(), out.clone().multiplyScalar(-s).addScaledVector(side, 0.7).normalize(), len * 0.45, len * 0.2, nm, dark, tip, 0.5);
    }
  }
  b.add(lv.geometry(), null, 0, 0, 0);
  return [{ name: 'base', geo: b.build(), material: 'foliage' }];
}

function broadleaf(): PartDef[] {
  const b = builder('foliage');
  const R = random(1234);
  b.cyl(1.3, 2.7, 14, 9, '#6a5138', 0, 7, 0);
  for (const [a, t] of [[0.4, 0.6], [2.5, 0.55], [4.4, 0.65]]) b.cyl(0.6, 1.1, 10, 7, '#6a5138', Math.cos(a) * 3.2, 15, Math.sin(a) * 3.2, 'y', { rz: -Math.cos(a) * t, rx: Math.sin(a) * t });
  const lv = new Leaves();
  const blobs: [number, number, number, number][] = [[0, 24, 0, 9.5], [6.5, 20, 3, 7], [-6, 19.5, 4, 7], [1, 19, -7, 7], [-3, 27, -2, 6.5], [4, 27.5, 2, 5.5]];
  const dark = new THREE.Color('#1e3617');
  const light = new THREE.Color('#7a9b3e');
  const centre = V(0, 19, 0);
  for (const [x, y, z, r] of blobs) {
    b.add(new THREE.IcosahedronGeometry(r * 0.8, 1), '#22391a', x, y, z, { sy: 0.85 });
    const n = Math.round(r * 13);
    for (let k = 0; k < n; k++) {
      const u = R() * 2 - 1;
      const a = R() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const d = V(Math.cos(a) * s, u, Math.sin(a) * s);
      if (d.y < -0.55) continue;
      const at = V(x, y, z).addScaledVector(d, r * (0.78 + R() * 0.12));
      const side = V(R() - 0.5, R() - 0.5, R() - 0.5).cross(d).normalize();
      const dir = d.clone().multiplyScalar(0.55).add(side.clone().cross(d)).setY(d.y * 0.4 - 0.2).normalize();
      const nm = at.clone().sub(centre).normalize().add(d).normalize();
      const h = Math.min(1, Math.max(0, (at.y - 12) / 20));
      const tip = light.clone().multiplyScalar(0.55 + h * 0.6 + R() * 0.2);
      lv.leaf(at, dir, side, 4 + R() * 1.6, 2.7, nm, dark.clone().lerp(tip, 0.45), tip);
    }
  }
  b.add(lv.geometry(), null, 0, 0, 0);
  return [{ name: 'base', geo: b.build(), material: 'foliage' }];
}

function palm(): PartDef[] {
  const b = builder('foliage');
  const R = random(99);
  // Curved, ringed trunk.
  let x = 0;
  const N = 11;
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1);
    x = t * t * 6;
    b.cyl(1.25 - t * 0.35, 1.7 - t * 0.4, 3.2, 10, k % 2 ? '#86704f' : '#786344', x, 1.4 + k * 2.9, 0, 'y', { rz: -t * 0.4 });
  }
  const top = V(x + 0.4, 32.4, 0);
  for (let k = 0; k < 5; k++) b.sphere(1.3, '#5d4426', top.x + Math.cos(k * 1.3) * 1.6, top.y - 1.4, Math.sin(k * 1.3) * 1.6, {}, 8, 6);
  const lv = new Leaves();
  const dark = new THREE.Color('#2f4d1f');
  const light = new THREE.Color('#8aa845');
  for (let k = 0; k < 13; k++) {
    const a = (k / 13) * Math.PI * 2 + R() * 0.3;
    const out = V(Math.cos(a), 0, Math.sin(a));
    const side = V(-out.z, 0, out.x);
    const L = 15 + R() * 4;
    const up = k % 3 === 0 ? 0.75 : 0.35;
    // The rib rises, then droops; leaflets hang off both sides.
    const rib = (t: number) => top.clone().addScaledVector(out, L * t).add(V(0, L * (up * t - (0.55 + up * 0.55) * t * t), 0));
    for (let j = 1; j <= 9; j++) {
      const t = j / 9;
      const at = rib(t * 0.96);
      const w = 5.2 * Math.sin(Math.PI * (0.18 + t * 0.75));
      for (const s of [-1, 1]) {
        const dir = side.clone().multiplyScalar(s).addScaledVector(out, 0.7).setY(-0.35).normalize();
        lv.leaf(at, dir, out, w, 1.7, V(out.x * 0.35 + side.x * s * 0.2, 0.9, out.z * 0.35 + side.z * s * 0.2).normalize(), dark, light.clone().multiplyScalar(0.8 + R() * 0.3), 0.6);
      }
    }
  }
  b.add(lv.geometry(), null, 0, 0, 0);
  return [{ name: 'base', geo: b.build(), material: 'foliage' }];
}

/** A tuft of grass blades (origin at the root, lit like the ground it grows from). */
function grass(): PartDef[] {
  const R = random(31);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  for (let k = 0; k < 9; k++) {
    const a = R() * Math.PI * 2;
    const d = Math.sqrt(R()) * 3.6;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const h = 3.4 + R() * 3;
    const f = R() * Math.PI;
    const wx = Math.cos(f) * 0.5;
    const wz = Math.sin(f) * 0.5;
    const lx = (R() - 0.5) * 3;
    const lz = (R() - 0.5) * 3;
    pos.push(x - wx, 0, z - wz, x + wx, 0, z + wz, x + lx, h, z + lz);
    nor.push(0, 1, 0, 0, 1, 0, lx * 0.12, 1, lz * 0.12);
    // White-ish: the instance colour supplies the hue; roots stay dark.
    const v = 0.85 + R() * 0.3;
    col.push(0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5, 1, 1.25 * v, 1.2 * v, v, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col.map((c) => Math.min(1, c * 0.75)), 4));
  return [{ name: 'base', geo: g, material: 'foliage' }];
}

export function allModels(): ModelDef[] {
  const out: ModelDef[] = [];
  const variants: Variant[] = ['0', '1', 'wreck'];
  for (const v of variants) {
    const p = PALETTES[v];
    out.push({ id: `tank.${v}`, parts: tank(p), bake: 8, dusty: true });
    out.push({ id: `launcher.${v}`, parts: launcher(p), bake: 8, dusty: true });
    out.push({ id: `jeep.${v}`, parts: jeep(p), bake: 7, dusty: true });
    out.push({ id: `heli.${v}`, parts: heli(p), bake: 7 });
    out.push({ id: `boat.${v}`, parts: boat(p), bake: 6 });
  }
  for (const v of ['0', '1'] as const) {
    const p = PALETTES[v];
    out.push({ id: `drone.${v}`, parts: drone(p), bake: 6 });
    out.push({ id: `fpv.${v}`, parts: fpv(p), bake: 6 });
    out.push({ id: `boss.${v}`, parts: battleship(p), bake: 12 });
    out.push({ id: `tower.${v}`, parts: tower(p), bake: 17 });
    out.push({ id: `bunker.${v}`, parts: bunker(p, v), bake: 12 });
    out.push({ id: `turret.${v}`, parts: turret(p, false), bake: 7 });
    out.push({ id: `guard.${v}`, parts: turret(p, true), bake: 8 });
    out.push({ id: `aa.${v}`, parts: aa(p), bake: 8 });
    out.push({ id: `wall.${v}`, parts: wall(), bake: 16 });
  }
  out.push({ id: 'tree.pine', parts: pine(), bake: 0 });
  out.push({ id: 'tree.broadleaf', parts: broadleaf(), bake: 0 });
  out.push({ id: 'tree.palm', parts: palm(), bake: 0 });
  out.push({ id: 'grass', parts: grass(), bake: 0 });
  return out;
}
