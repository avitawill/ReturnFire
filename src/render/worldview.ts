// Static scenery built once from the initial state: terrain, sea, trees,
// bridges, structures. Changes arrive as sim events.

import * as THREE from 'three';
import { Tile, type GameState, type Side, type Structure } from '../sim/entities';
import type { SimEvent } from '../sim/events';
import { TILE } from '../sim/tuning';
import { MATERIALS, ModelBuilder, mesh } from './build';
import { FOLIAGE, PALETTES, flagModel, grassGeometry, structureGeometry, treeGeometries } from './models';
import { windUniforms } from './surface';
import { CHUNK, G, Terrain } from './terrain';
import { SEA_FLOOR, Water, worldSpan } from './water';


const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

const hash2 = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

function compose(x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, ry = 0) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, ry), new THREE.Vector3(sx, sy, sz));
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadows = true) {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  if (!list.length) im.setMatrixAt(0, ZERO);
  for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
  im.castShadow = shadows;
  im.receiveShadow = shadows;
  im.computeBoundingSphere();
  return im;
}

interface StructSlot {
  base: THREE.InstancedMesh;
  head?: THREE.InstancedMesh;
  index: number;
  headY: number;
}

interface Collapse {
  obj: THREE.Object3D;
  t: number;
}

export class WorldView {
  readonly group = new THREE.Group();
  readonly terrain: Terrain;
  readonly sea: Water;
  /** Tree tiles per chunk, and the instanced meshes drawing them (one per species). */
  private treeChunks = new Map<number, { tiles: Set<number>; meshes: THREE.InstancedMesh[] }>();
  private slots = new Map<number, StructSlot>();
  /** Destroyed structures: their slot and rubble, so they can be rebuilt. */
  private dead = new Map<number, { slot: StructSlot; rubble: THREE.Mesh }>();
  private collapsing: Collapse[] = [];
  private state: GameState;
  private plain: boolean;
  /** Fallen-flag markers on destroyed towers etc. are owned by ActorView; this is static. */
  readonly homeFlags: THREE.Object3D[] = [];

  /** `density` 0..1 scales grass and scenery; 0 leaves only what matters to play. */
  constructor(state: GameState, density = 1, plain = false) {
    this.state = state;
    this.plain = plain;
    const w = state.world;
    const flat = new Uint8Array(w.W * w.H);
    for (let i = 0; i < flat.length; i++) flat[i] = w.block[i] ? 1 : 0;
    this.terrain = new Terrain(w, flat, plain);
    this.group.add(this.terrain.group);

    // Sea: translucent animated plane over the sloping seabed, plus a far floor.
    const span = worldSpan(w.W, w.H);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(span, span), new THREE.MeshBasicMaterial({ color: SEA_FLOOR }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((w.W * TILE) / 2, -16, (w.H * TILE) / 2);
    this.group.add(floor);
    this.sea = new Water(this.terrain, w.W * TILE, w.H * TILE, plain);
    this.group.add(this.sea.mesh);

    this.buildTreesAndBridges();
    this.buildDocks();
    if (density > 0) {
      this.buildScatter();
      this.buildGrass(density);
    }
    this.buildStructures();
    this.buildPads();
  }

  private buildTreesAndBridges() {
    const { W, H, tiles } = this.state.world;
    const deck: THREE.Matrix4[] = [];
    const rail: THREE.Matrix4[] = [];
    const pile: THREE.Matrix4[] = [];
    const water = (x: number, y: number) => x < 0 || y < 0 || x >= W || y >= H || tiles[y * W + x] === Tile.Water;
    for (let i = 0; i < W * H; i++) {
      const tx = i % W;
      const ty = Math.floor(i / W);
      const x = (tx + 0.5) * TILE;
      const z = (ty + 0.5) * TILE;
      if (tiles[i] === Tile.Tree) {
        const ck = this.chunkOf(tx, ty);
        if (!this.treeChunks.has(ck)) this.treeChunks.set(ck, { tiles: new Set(), meshes: [] });
        this.treeChunks.get(ck)!.tiles.add(i);
      }
      if (tiles[i] === Tile.Bridge) {
        deck.push(compose(x, G - 1.5, z));
        pile.push(compose(x, G - 11, z));
        if (water(tx, ty - 1)) rail.push(compose(x, G + 3, z - 15));
        if (water(tx, ty + 1)) rail.push(compose(x, G + 3, z + 15));
        if (water(tx - 1, ty)) rail.push(compose(x - 15, G + 3, z, 1, 1, 1, Math.PI / 2));
        if (water(tx + 1, ty)) rail.push(compose(x + 15, G + 3, z, 1, 1, 1, Math.PI / 2));
      }
    }
    for (const ck of this.treeChunks.keys()) this.rebuildTrees(ck);
    const N = { plank: 'cloth' as const };
    const PLANK = '#8a6a45';
    const deckG = new ModelBuilder({}, N.plank);
    for (let k = 0; k < 6; k++) deckG.box(TILE - 0.4, 1.6, 5, ['#8d6d48', '#7d5f3d', '#96764f'][k % 3], 0, 0.6 + (k % 2) * 0.15, -13.3 + k * 5.33);
    for (const o of [-11, 11]) deckG.box(TILE, 2.4, 2.6, '#5a4329', 0, -1.4, o);
    const railG = new ModelBuilder({}, N.plank);
    railG.box(TILE, 1.4, 1.2, PLANK, 0, 3.4, 0).box(TILE, 1, 1, '#6f5334', 0, 0.6, 0);
    for (const o of [-10.5, 0, 10.5]) railG.box(1.8, 8, 1.8, '#5f472c', o, 0.6, 0);
    const pileG = new ModelBuilder({}, N.plank);
    for (const x of [-11, 11]) for (const z of [-11, 11]) pileG.cyl(1.8, 2.2, 18, 10, '#4d3a25', x, 0, z);
    pileG.box(26, 1.6, 1.6, '#4d3a25', 0, 5, -11).box(26, 1.6, 1.6, '#4d3a25', 0, 5, 11);
    this.group.add(instanced(deckG.build(), MATERIALS.matte, deck));
    this.group.add(instanced(railG.build(), MATERIALS.matte, rail));
    this.group.add(instanced(pileG.build(), MATERIALS.matte, pile));
  }

  /** Boulders and pebbles on beaches, stones and flowers inland (no gameplay effect). */
  private buildScatter() {
    const { W, H, tiles, block } = this.state.world;
    const b = new ModelBuilder({}, 'concrete');
    // Rounded, lumpy rocks: a displaced icosphere.
    const rocks = [1, 2, 3].map((seed) => {
      const g = new THREE.IcosahedronGeometry(1, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        _v.fromBufferAttribute(p, i);
        const k = 0.86 + 0.16 * Math.sin(_v.x * 3.1 + seed * 2) * Math.cos(_v.z * 2.7 - seed) + 0.1 * Math.sin(_v.y * 5 + _v.x * 4 + seed);
        p.setXYZ(i, _v.x * k, _v.y * k, _v.z * k);
      }
      // Smooth: the displaced unit sphere's own directions are close enough to normals.
      g.setAttribute('normal', g.attributes.position.clone());
      g.normalizeNormals();
      return g;
    });
    const petal = new THREE.OctahedronGeometry(1, 0);
    for (let ty = 1; ty < H - 1; ty++)
      for (let tx = 1; tx < W - 1; tx++) {
        const i = ty * W + tx;
        if (block[i]) continue;
        const t = tiles[i];
        const n = hash2(tx * 1.31, ty * 2.17);
        const x = (tx + 0.2 + hash2(ty, tx * 3.1) * 0.6) * TILE;
        const z = (ty + 0.2 + hash2(tx * 5.7, ty) * 0.6) * TILE;
        const gy = this.terrain.heightAt(x, z);
        if (t === Tile.Sand && n < 0.2) {
          // A boulder with a couple of smaller companions.
          for (let k = 0; k < 3; k++) {
            const s = (3.5 + n * 24) * (k ? 0.3 + 0.15 * k : 1);
            const ox = k ? Math.cos(n * 90 + k * 2) * (5 + n * 22) : 0;
            const oz = k ? Math.sin(n * 90 + k * 2) * (5 + n * 22) : 0;
            b.add(rocks[(tx + k) % 3].clone(), ['#8f897a', '#a39c8a', '#7c776b'][(ty + k) % 3], x + ox, gy + s * 0.18, z + oz, { sx: s, sy: s * 0.7, sz: s * 0.85, ry: n * 40 + k });
          }
        } else if (t === Tile.Grass && n < 0.07) {
          const s = 1.6 + n * 40;
          b.add(rocks[tx % 3].clone(), '#8b887c', x, gy + s * 0.15, z, { sx: s, sy: s * 0.65, sz: s * 0.9, ry: n * 60 });
        } else if (t === Tile.Grass && n > 0.86) {
          // A patch of wild flowers.
          const c = ['#e8d9d0', '#e3b93c', '#c8503a', '#9c7fc4'][Math.floor(n * 1000) % 4];
          for (let k = 0; k < 7; k++) {
            const a = k * 2.4 + n * 50;
            const d = 2 + k * 1.5;
            const px = x + Math.cos(a) * d;
            const pz = z + Math.sin(a) * d;
            b.add(petal.clone(), c, px, this.terrain.heightAt(px, pz) + 4.6 + (k % 3), pz, { sx: 0.95, sy: 0.6, sz: 0.95, ry: k, s: 'foliage' });
          }
        }
      }
    if (b.empty) return;
    const m = mesh(b.build(), MATERIALS.matte);
    this.group.add(m);
  }

  private grass: { mesh: THREE.InstancedMesh; full: number }[] = [];

  /** Shows a share (0..1) of the planted grass. */
  setGrass(share: number) {
    for (const g of this.grass) {
      g.mesh.count = Math.round(g.full * share);
      g.mesh.visible = g.mesh.count > 0;
    }
  }

  /** Instanced grass, culled per chunk; it sways and parts around vehicles. */
  private buildGrass(density: number) {
    const { W, H, tiles, block } = this.state.world;
    const geo = grassGeometry();
    const per = Math.round(15 * density);
    const m = new THREE.Matrix4();
    const lush = new THREE.Color('#7f9a3a');
    const dry = new THREE.Color('#b5a558');
    const S = CHUNK / 2;
    for (let cy = 0; cy < H; cy += S)
      for (let cx = 0; cx < W; cx += S) {
        const mats: THREE.Matrix4[] = [];
        const cols: THREE.Color[] = [];
        for (let ty = cy; ty < Math.min(H, cy + S); ty++)
          for (let tx = cx; tx < Math.min(W, cx + S); tx++) {
            const i = ty * W + tx;
            if ((tiles[i] !== Tile.Grass && tiles[i] !== Tile.Tree) || block[i]) continue;
            // Meadows and thin patches.
            const lushness = 0.5 + 0.5 * Math.sin(tx * 0.45 + Math.sin(ty * 0.37) * 2) * Math.cos(ty * 0.31);
            const n = Math.round(per * (0.35 + 0.65 * lushness));
            for (let k = 0; k < n; k++) {
              const x = (tx + hash2(i + k * 7.13, k)) * TILE;
              const z = (ty + hash2(k * 3.7, i + k)) * TILE;
              const h = hash2(x, z);
              if (this.terrain.grassAt(x, z) < 0.45 + h * 0.4) continue;
              const s = 0.65 + h * 0.55 + lushness * 0.25;
              mats.push(m.compose(_v.set(x, this.terrain.heightAt(x, z) - 0.2, z), _q.setFromAxisAngle(UP, h * 40), _s.set(s * 1.15, s, s * 1.15)).clone());
              cols.push(lush.clone().lerp(dry, Math.min(1, hash2(tx, ty) * 0.35 + h * 0.45)).multiplyScalar(0.85 + h * 0.3));
            }
          }
        if (!mats.length) continue;
        // Shuffled, so showing only some of them thins the grass evenly.
        const order = mats.map((_, k) => k).sort((a, b) => hash2(a, 3) - hash2(b, 3));
        const im = instanced(geo, FOLIAGE.grass, order.map((k) => mats[k]));
        im.castShadow = false;
        order.forEach((o, k) => im.setColorAt(k, cols[o]));
        this.group.add(im);
        this.grass.push({ mesh: im, full: mats.length });
      }
  }

  private chunkOf(tx: number, ty: number) {
    return Math.floor(ty / CHUNK) * 1000 + Math.floor(tx / CHUNK);
  }

  /** (Re)build the trees of one chunk. */
  private rebuildTrees(ck: number) {
    const ch = this.treeChunks.get(ck);
    if (!ch) return;
    for (const m of ch.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    ch.meshes = [];
    const { W, H, tiles } = this.state.world;
    const species: THREE.Matrix4[][] = [[], [], []];
    const beach = (tx: number, ty: number) => {
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = tx + dx;
          const y = ty + dy;
          if (x >= 0 && y >= 0 && x < W && y < H && tiles[y * W + x] === Tile.Sand) return true;
        }
      return false;
    };
    for (const i of ch.tiles) {
      const tx = i % W;
      const ty = Math.floor(i / W);
      const n = hash2(tx, ty);
      const sc = 0.8 + n * 0.5;
      const x = (tx + 0.5) * TILE + (n - 0.5) * 9;
      const z = (ty + 0.5) * TILE + (hash2(ty, tx) - 0.5) * 9;
      const gy = this.terrain.heightAt(x, z) - 0.5;
      // Palms by the beach; inland pines dominate, with some broadleaf trees.
      const kind = beach(tx, ty) ? 2 : hash2(tx * 3.1, ty * 1.7) < 0.38 ? 1 : 0;
      species[kind].push(compose(x, gy, z, sc, sc * (0.9 + n * 0.25), sc, n * 6));
    }
    const geos = treeGeometries();
    species.forEach((list, k) => {
      if (!list.length) return;
      const m = instanced(geos[k], this.plain ? FOLIAGE.plainTree : FOLIAGE.tree, list);
      this.group.add(m);
      ch.meshes.push(m);
    });
  }

  private buildStructures() {
    const groups = new Map<string, Structure[]>();
    for (const st of this.state.structs) {
      // Split by region so off-screen buildings are culled.
      const k = `${st.kind}${st.side}:${Math.floor(st.x / 480)}:${Math.floor(st.y / 480)}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(st);
    }
    for (const list of groups.values()) {
      const { kind, side } = list[0];
      const geo = structureGeometry(kind, side);
      const mats = list.map((st) => compose(st.x, G, st.y));
      const mat = MATERIALS.matte;
      const base = instanced(geo.base, mat, mats);
      this.group.add(base);
      let head: THREE.InstancedMesh | undefined;
      if (geo.head) {
        head = instanced(geo.head, MATERIALS.satin, list.map((st) => compose(st.x, G + (geo.headY ?? 10), st.y, 1, 1, 1, -st.a)));
        this.group.add(head);
      }
      list.forEach((st, index) => {
        base.setColorAt(index, _c.set(kind === 'wall' ? ['#ffffff', '#ece8df', '#dfe2e2'][index % 3] : '#ffffff'));
        const slot = { base, head, index, headY: geo.headY ?? 10 };
        if (!st.alive) {
          // Already destroyed (scene rebuilt mid-match), or never built (survival's empty east base).
          base.setMatrixAt(index, ZERO);
          head?.setMatrixAt(index, ZERO);
          if (!(this.state.mode === 'survival' && st.side === 1)) this.dead.set(st.id, { slot, rubble: this.addRubble(st) });
          return;
        }
        this.slots.set(st.id, slot);
      });
      if (base.instanceColor) base.instanceColor.needsUpdate = true;
    }
  }

  private buildPads() {
    for (const side of [0, 1] as Side[]) {
      const sd = this.state.sides[side];
      const p = PALETTES[side];
      const b = new ModelBuilder({}, 'concrete');
      for (const dz of [-28, 28]) b.box(58, 1.2, 2, p.l, 0, 0, dz);
      for (const dx of [-28, 28]) b.box(2, 1.2, 58, p.l, dx, 0, 0);
      b.box(30, 0.6, 4, p.l, 0, 0, 0);
      const m = mesh(b.build(), MATERIALS.matte, false);
      m.receiveShadow = true;
      m.position.set(sd.padX, G + 0.6, sd.padY);
      this.group.add(m);
      const f = flagModel(p.l);
      const dir = side === 0 ? -1 : 1;
      f.root.position.set(sd.padX + 40 * dir, G, sd.padY + 50 * dir);
      this.group.add(f.root);
      this.homeFlags.push(f.root);
    }
  }

  /** A jetty from the beach to where the boats lie, with buoys marking the berth. */
  private buildDocks() {
    const { W, H, tiles } = this.state.world;
    for (const side of [0, 1] as Side[]) {
      const sd = this.state.sides[side];
      const p = PALETTES[side];
      // Nearest dry land.
      let lx = sd.dockX;
      let ly = sd.dockY;
      let bd = Infinity;
      for (let i = 0; i < W * H; i++) {
        if (tiles[i] === Tile.Water || tiles[i] === Tile.Bridge) continue;
        const x = ((i % W) + 0.5) * TILE;
        const y = (Math.floor(i / W) + 0.5) * TILE;
        const d = Math.hypot(x - sd.dockX, y - sd.dockY);
        if (d < bd) {
          bd = d;
          lx = x;
          ly = y;
        }
      }
      // Built along +x from the berth to the shore, then turned into place.
      const b = new ModelBuilder({}, 'cloth');
      const near = 17;
      const far = bd + 6;
      for (let x = near + 5; x < far; x += 5) b.box(4.6, 1.5, 15, ['#8d6d48', '#7d5f3d', '#96764f'][Math.round(x / 5) % 3], x, 0.1 * (Math.round(x) % 2), 0);
      // The head runs along the moored boat.
      for (let k = 0; k < 12; k++) b.box(11, 1.5, 4.6, ['#96764f', '#8d6d48', '#7d5f3d'][k % 3], near, 0.05, -27.5 + k * 5);
      for (const z of [-28, -10, 10, 28]) {
        b.cyl(1.7, 2, 20, 10, '#4d3a25', near - 5, -5, z);
        b.cyl(1.9, 1.9, 0.8, 10, p.l, near - 5, 5.2, z);
        b.torus(2.4, 0.9, '#26292b', near - 6, 0.4, z + 3, { ry: Math.PI / 2 }, 12);
      }
      for (let x = near + 14; x < far; x += 18) for (const z of [-7, 7]) b.cyl(1.4, 1.8, 18, 8, '#4d3a25', x, -7, z);
      b.box(6, 5, 5, '#6d6a48', near + 1, 3.2, -20).box(4.4, 4, 4.4, '#7a5836', near + 1, 2.8, -14).cyl(1.7, 1.7, 5, 12, '#a33d2a', near + 1, 3.2, 20);
      b.cyl(0.4, 0.5, 14, 8, '#34383b', near + 3, 7, 26).box(3.4, 0.6, 1, '#34383b', near + 1.6, 14, 26).box(1.8, 0.7, 1.4, '#fff0c0', near + 0.2, 13.5, 26);
      const m = mesh(b.build(), MATERIALS.matte, true);
      m.receiveShadow = true;
      m.position.set(sd.dockX, G - 1.2, sd.dockY);
      m.rotation.y = -Math.atan2(ly - sd.dockY, lx - sd.dockX);
      this.group.add(m);
      const buoys = new ModelBuilder({}, 'paint');
      for (const z of [-34, 34]) buoys.cyl(2.6, 3.2, 3, 14, p.b, -22, 1, z).cone(2.2, 5, 12, p.l, -22, 5, z).sphere(0.9, '#fff0c0', -22, 7.8, z, {}, 10, 6);
      const o = mesh(buoys.build(), MATERIALS.satin, true);
      o.position.set(sd.dockX, 0, sd.dockY);
      o.rotation.y = m.rotation.y;
      this.group.add(o);
    }
  }

  /** Per-frame animation of turret heads, sea, collapses. */
  update(dt: number, time: number) {
    this.terrain.uniforms.uTime.value = time;
    windUniforms.uTime.value = time;
    this.sea.update(time);
    // Grass parts around ground vehicles and flattens under rotor wash.
    [0, 1].forEach((side) => {
      const v = this.state.sides[side as Side].vehicle;
      windUniforms.uPush.value[side].set(v?.x ?? 0, v?.y ?? 0, v ? 24 : 0.01);
    });
    for (const st of this.state.structs) {
      if (!st.alive) continue;
      const slot = this.slots.get(st.id);
      if (!slot?.head) continue;
      _q.setFromAxisAngle(UP, -st.a);
      _m.compose(_v.set(st.x, G + slot.headY, st.y), _q, _s.set(1, 1, 1));
      slot.head.setMatrixAt(slot.index, _m);
      slot.head.instanceMatrix.needsUpdate = true;
    }
    for (let i = this.collapsing.length - 1; i >= 0; i--) {
      const c = this.collapsing[i];
      c.t += dt;
      c.obj.position.y -= 42 * dt;
      c.obj.rotation.z += 0.22 * dt;
      c.obj.rotation.x += 0.1 * dt;
      if (c.t > 1.25) {
        this.group.remove(c.obj);
        this.collapsing.splice(i, 1);
      }
    }
  }

  onEvent(e: SimEvent) {
    if (e.type === 'treeCrushed') {
      const W = this.state.world.W;
      const ck = this.chunkOf(e.tile % W, Math.floor(e.tile / W));
      const ch = this.treeChunks.get(ck);
      if (ch?.tiles.delete(e.tile)) this.rebuildTrees(ck);
      this.terrain.repaint(e.tile);
    } else if (e.type === 'structureDamaged') {
      const slot = this.slots.get(e.id);
      if (!slot) return;
      const f = 1 - 0.55 * (1 - Math.max(0, e.hp) / e.max);
      slot.base.setColorAt(slot.index, _c.setRGB(f, f, f));
      slot.base.instanceColor!.needsUpdate = true;
    } else if (e.type === 'structureRestored') {
      this.restore(e.id);
    } else if (e.type === 'structureDestroyed') {
      const st = this.state.structs[e.id - 1];
      const slot = this.slots.get(e.id);
      if (!slot || !st) return;
      if (st.kind === 'tower') {
        const geo = structureGeometry('tower', st.side);
        const m = mesh(geo.base, MATERIALS.matte);
        m.position.set(st.x, G, st.y);
        this.group.add(m);
        this.collapsing.push({ obj: m, t: 0 });
      }
      slot.base.setMatrixAt(slot.index, ZERO);
      slot.base.instanceMatrix.needsUpdate = true;
      if (slot.head) {
        slot.head.setMatrixAt(slot.index, ZERO);
        slot.head.instanceMatrix.needsUpdate = true;
      }
      this.slots.delete(e.id);
      this.dead.set(e.id, { slot, rubble: this.addRubble(st) });
      const W = this.state.world.W;
      for (let y = st.ty; y < st.ty + st.h; y++) for (let x = st.tx; x < st.tx + st.w; x++) this.terrain.repaint(y * W + x);
    }
  }

  /** Survival: a destroyed structure is rebuilt. */
  private restore(id: number) {
    const st = this.state.structs[id - 1];
    const d = this.dead.get(id);
    if (!st || !d) return;
    this.dead.delete(id);
    this.group.remove(d.rubble);
    d.rubble.geometry.dispose();
    const { slot } = d;
    slot.base.setMatrixAt(slot.index, new THREE.Matrix4().makeTranslation(st.x, G, st.y));
    slot.base.setColorAt(slot.index, _c.set('#ffffff'));
    slot.base.instanceMatrix.needsUpdate = true;
    if (slot.base.instanceColor) slot.base.instanceColor.needsUpdate = true;
    this.slots.set(id, slot);
    const W = this.state.world.W;
    for (let y = st.ty; y < st.ty + st.h; y++) for (let x = st.tx; x < st.tx + st.w; x++) this.terrain.repaint(y * W + x);
  }

  private addRubble(st: Structure): THREE.Mesh {
    const b = new ModelBuilder({}, 'concrete');
    const n = st.w * st.h * 9;
    let seed = st.id * 9301;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let k = 0; k < n; k++) {
      const a = 3 + rnd() * 8;
      b.box(a, 2 + rnd() * 5, 3 + rnd() * 7, ['#8d8a7e', '#5b5952', '#3a3733', '#746f62'][k % 4],
        (rnd() - 0.5) * st.w * TILE * 0.85, G + 1 + rnd() * 2, (rnd() - 0.5) * st.h * TILE * 0.85,
        { rx: rnd(), ry: rnd() * 3, rz: rnd() * 0.6 });
    }
    // Bent reinforcement bars.
    for (let k = 0; k < st.w * st.h * 2; k++) b.cyl(0.25, 0.25, 10, 5, '#4a3626', (rnd() - 0.5) * st.w * TILE * 0.7, G + 4, (rnd() - 0.5) * st.h * TILE * 0.7, 'y', { rx: rnd() * 2 - 1, rz: rnd() * 2 - 1, s: 'metal' });
    const m = mesh(b.build());
    m.position.set(st.x, 0, st.y);
    this.group.add(m);
    return m;
  }
}
