import type { VehicleType } from './tuning';

export type Side = 0 | 1;
export const SIDES: readonly Side[] = [0, 1];
export const otherSide = (s: Side): Side => (s === 0 ? 1 : 0);

export const Tile = {
  Water: 0,
  Grass: 1,
  Sand: 2,
  Road: 3,
  Bridge: 4,
  Tree: 5,
  Rubble: 6,
  Pad: 7,
} as const;
export type TileId = (typeof Tile)[keyof typeof Tile];

/** A vehicle driven by a player or the AI commander. One per side at a time. */
export interface Vehicle {
  id: number;
  side: Side;
  type: VehicleType;
  x: number;
  y: number;
  /** Hull heading. 0 = east, PI/2 = south (screen down). */
  a: number;
  /** Turret / weapon heading. */
  ta: number;
  hp: number;
  fuel: number;
  ammo: number;
  mines: number;
  cool: number;
  carrying: boolean;
  /** Has driven far enough from the pad that returning to it docks. */
  left: boolean;
  wet: boolean;
  /** Seconds spent sinking, 0 when afloat or on land. */
  sink: number;
  fuelWarned: boolean;
  /** Last steering inputs, kept for the renderer (banking, tilt). */
  steer: number;
  throttle: number;
  prevSecondary: boolean;
  /** Seconds into an FPV dive, 0 when not diving. */
  dive: number;
  /** Seconds until the next missile (boat). */
  cool2: number;
}

export type UnitKind =
  | 'ptank'
  | 'drone'
  // Survival attackers.
  | 'raider'
  | 'gunship'
  | 'boss'
  // Survival allies bought in the shop.
  | 'escort'
  | 'hunter';

/** Units that attack the player's base in survival mode. */
export const ATTACKERS: readonly UnitKind[] = ['raider', 'gunship', 'boss'];
export const isAttacker = (k: UnitKind) => k === 'raider' || k === 'gunship' || k === 'boss';
/** Units that fly (only anti-air-capable weapons hit them). */
export const unitFlies = (k: UnitKind) => k === 'drone' || k === 'gunship' || k === 'hunter';

/** Autonomous defenders: patrol tanks and alarm drones. */
export interface Unit {
  id: number;
  side: Side;
  kind: UnitKind;
  x: number;
  y: number;
  a: number;
  ta: number;
  hp: number;
  max: number;
  cool: number;
  /** Home (patrol centre). */
  hx: number;
  hy: number;
  /** Current wander waypoint and time until a new one. */
  wx: number;
  wy: number;
  wt: number;
}

export type StructKind = 'bunker' | 'guard' | 'turret' | 'aa' | 'tower' | 'wall';

export interface Structure {
  id: number;
  side: Side;
  kind: StructKind;
  tx: number;
  ty: number;
  w: number;
  h: number;
  x: number;
  y: number;
  hp: number;
  max: number;
  indestructible: boolean;
  alive: boolean;
  /** Weapon heading for turrets. */
  a: number;
  cool: number;
  hasFlag: boolean;
}

export type ProjectileKind = 'bullet' | 'shell' | 'rocket';

export interface Projectile {
  id: number;
  side: Side;
  kind: ProjectileKind;
  x: number;
  y: number;
  /** Height above sea level, drifting from muzzle height to target height (render hint). */
  h: number;
  h1: number;
  vx: number;
  vy: number;
  /** Heading and speed, used by homing rockets. */
  a: number;
  sp: number;
  turn: number;
  /** Entity id of the homing target, or -1. */
  target: number;
  life: number;
  dmg: number;
  /** Can hit flying targets. */
  air: boolean;
  /** Explosion size on impact (0 = small puff). */
  big: number;
  /** Fired by a commander vehicle: these hit enemy structures. Defence fire does not. */
  byVehicle: boolean;
}

export interface Mine {
  id: number;
  side: Side;
  x: number;
  y: number;
}

export type FlagState = 'hidden' | 'ground' | 'carried' | 'captured';

export interface Flag {
  /** Owner of the flag. */
  side: Side;
  state: FlagState;
  x: number;
  y: number;
  /** Where the flag returns to if it is lost at sea. */
  hx: number;
  hy: number;
  towerId: number;
  /** Vehicle id while carried, otherwise -1. */
  carrier: number;
}

export interface SideState {
  side: Side;
  stock: Record<VehicleType, number>;
  vehicle: Vehicle | null;
  /** Seconds until a new vehicle may be chosen after a loss. */
  respawn: number;
  /** Enemy is carrying this side's flag: drones scramble. */
  alarm: boolean;
  droneT: number;
  padX: number;
  padY: number;
  /** Where boats launch and dock, and the heading out to sea. */
  dockX: number;
  dockY: number;
  dockA: number;
  /** Heading a fresh vehicle faces when it leaves the pad. */
  spawnA: number;
  bunkerId: number;
  towersLeft: number;
  vehiclesLost: number;
}

export interface World {
  W: number;
  H: number;
  tiles: Uint8Array;
  /** Index + 1 into GameState.structs, 0 when free. */
  block: Int16Array;
}

export type EndReason = 'flagCaptured' | 'noJeeps' | 'bunkerDestroyed';

export interface GameState {
  seed: number;
  mapName: string;
  tick: number;
  time: number;
  rng: number;
  nextId: number;
  world: World;
  structs: Structure[];
  units: Unit[];
  projectiles: Projectile[];
  mines: Mine[];
  flags: [Flag, Flag];
  sides: [SideState, SideState];
  winner: Side | -1;
  endReason: EndReason | null;
  /** 'ctf' (capture the flag) or 'survival' (defend the bunker against waves). */
  mode: 'ctf' | 'survival';
  survival: SurvivalState | null;
}

export interface MoveIntent {
  /** World-aligned stick: +x east, +y south. Magnitude 0..1. */
  x: number;
  y: number;
}

/** What one side wants to do this tick. Produced by input devices or the AI. */
export interface Intent {
  move: MoveIntent;
  fire: boolean;
  /** Secondary action (lay a mine, fire a missile). Mines are edge-triggered inside the sim. */
  secondary: boolean;
  /** Vehicle to launch when the side has none in the field. */
  select: VehicleType | null;
  /** Survival shop purchase or action this tick, if any. */
  buy?: ShopItem | null;
  /**
   * Set when steering from inside the vehicle: `move` is then the heading to hold,
   * and weapons that aim themselves only pick targets in front.
   */
  gear?: Gear;
}

/** Drive along the heading, back away from it, or turn on the spot. */
export type Gear = 'forward' | 'reverse' | 'pivot';

export const idleIntent = (): Intent => ({ move: { x: 0, y: 0 }, fire: false, secondary: false, select: null });

export type ShopItem =
  | 'turretUp'
  | 'repair'
  | 'bunker'
  | 'escort'
  | 'hunter'
  | 'tank'
  | 'heli'
  | 'fpv'
  | 'nuke'
  | 'useNuke'
  | 'skip';

export interface SurvivalState {
  wave: number;
  phase: 'break' | 'fight';
  /** Seconds left in the break, or until the next spawn during a fight. */
  timer: number;
  /** Attackers still to spawn this wave, in order. */
  queue: UnitKind[];
  credits: number;
  /** Total score (credits ever earned). */
  score: number;
  kills: number;
  /** Defence upgrade level (0..3). */
  turretLevel: number;
  /** Armageddon charges held (max 1). */
  nukes: number;
  /** Where attackers come from (the east base pad) and where ships enter. */
  spawnX: number;
  spawnY: number;
  seaX: number;
  seaY: number;
}
