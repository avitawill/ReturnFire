// Web Audio engine. Effects are computed once (dsp.ts), some with a recording
// laid over them, then placed in stereo around the nearest player with
// distance muffling and an outdoor echo. Vehicles near a player have running
// engines. Each player has a music channel (a recording when one is shipped,
// a synthesised melody otherwise). Everything passes through one master gain,
// so muting silences all of it.

import type { Side, UnitKind } from '../sim/entities';
import type { SimEvent } from '../sim/events';
import { VEHICLES, type VehicleType } from '../sim/tuning';
import { LOOPS, overlay, renderLoop, renderSfx, TAKES, type Loop, type Sfx } from './dsp';
import { playLaugh } from './laugh';
import { noiseBuffer, SynthMusic } from './synth';

/** Recordings shipped in public/audio (see ASSETS.md). Missing ones fall back to synthesis. */
export const MUSIC_FILES: Partial<Record<VehicleType, string>> = {
  heli: 'valkyries.mp3',
  jeep: 'bumblebee.mp3',
  launcher: 'mountain-king.mp3',
  tank: 'mars.mp3',
};

/** Recordings laid over the computed effects: file, share of synthesis, share of recording. */
export const SFX_FILES: Partial<Record<Sfx, { files: string[]; synth: number; real: number }>> = {
  boom: { files: ['sfx/explosion.mp3', 'sfx/blast.mp3'], synth: 0.75, real: 1 },
  bigBoom: { files: ['sfx/explosion.mp3'], synth: 0.9, real: 1 },
  shell: { files: ['sfx/blast.mp3'], synth: 0.9, real: 0.6 },
  gun: { files: ['sfx/gun-1.mp3', 'sfx/gun-2.mp3', 'sfx/gun-3.mp3'], synth: 0.55, real: 0.95 },
};

export interface Listener {
  side: Side;
  x: number;
  y: number;
  /** Which way this player's view faces on the map. */
  a: number;
}

/** Something with an engine running. */
export interface Motor {
  /** Stable while the thing exists. */
  id: string;
  kind: VehicleType | UnitKind;
  x: number;
  y: number;
  /** Driven by a player on this machine. */
  own: boolean;
}

/** How far sounds carry. */
const REACH = 850;
/** Fewer voices than this keep even phones comfortable. */
const MAX_VOICES = 26;
const MAX_MOTORS = 5;
/** Engines stay under the guns and the music: they never stop, so they tire the ear first. */
const ENGINES = 0.62;

interface MotorSpec {
  loop: Loop;
  gain: number;
  /** Playback rate standing still and flat out. */
  rate: [number, number];
  /** Full speed, in map units per second. */
  top: number;
  tracks?: number;
}
const veh = (t: VehicleType, gain: number, rate: [number, number], tracks?: number): MotorSpec => ({ loop: t, gain, rate, top: VEHICLES[t].speed, tracks });
const MOTORS: Record<VehicleType | UnitKind, MotorSpec> = {
  tank: veh('tank', 0.3, [0.72, 1.3], 0.2),
  launcher: veh('launcher', 0.3, [0.75, 1.3], 0.1),
  jeep: veh('jeep', 0.26, [0.6, 1.55]),
  heli: veh('heli', 0.34, [0.94, 1.08]),
  fpv: veh('fpv', 0.2, [0.85, 1.3]),
  boat: veh('boat', 0.3, [0.62, 1.35]),
  ptank: { loop: 'tank', gain: 0.24, rate: [0.8, 1.3], top: 52, tracks: 0.16 },
  raider: { loop: 'launcher', gain: 0.22, rate: [0.8, 1.35], top: 46, tracks: 0.12 },
  escort: { loop: 'tank', gain: 0.2, rate: [0.85, 1.35], top: 70, tracks: 0.14 },
  boss: { loop: 'tank', gain: 0.42, rate: [0.5, 0.68], top: 26, tracks: 0.3 },
  gunship: { loop: 'heli', gain: 0.26, rate: [0.86, 0.98], top: 120 },
  drone: { loop: 'fpv', gain: 0.12, rate: [0.95, 1.3], top: 140 },
  hunter: { loop: 'fpv', gain: 0.12, rate: [0.9, 1.25], top: 160 },
};

class MusicChannel {
  private engine: AudioEngine;
  readonly out: GainNode;
  private src: AudioBufferSourceNode | null = null;
  private srcGain: GainNode | null = null;
  private synth: SynthMusic | null = null;
  current: VehicleType | null = null;

  constructor(engine: AudioEngine, ac: AudioContext, dest: AudioNode, pan: number) {
    this.engine = engine;
    this.out = ac.createGain();
    if (pan && ac.createStereoPanner) {
      const p = ac.createStereoPanner();
      p.pan.value = pan;
      this.out.connect(p);
      p.connect(dest);
    } else this.out.connect(dest);
  }

  async play(type: VehicleType) {
    this.stop();
    this.current = type;
    const ac = this.engine.ac!;
    const buf = await this.engine.musicBuffer(type);
    if (this.current !== type) return;
    if (buf) {
      const s = ac.createBufferSource();
      const g = ac.createGain();
      s.buffer = buf;
      s.loop = true;
      g.gain.setValueAtTime(0.0001, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.8, ac.currentTime + 0.6);
      s.connect(g);
      g.connect(this.out);
      s.start();
      this.src = s;
      this.srcGain = g;
    } else this.synth = new SynthMusic(ac, this.out, type);
  }

  stop() {
    this.current = null;
    this.synth?.stop();
    this.synth = null;
    const ac = this.engine.ac;
    if (this.src && this.srcGain && ac) {
      const s = this.src;
      this.srcGain.gain.setTargetAtTime(0.0001, ac.currentTime, 0.12);
      s.stop(ac.currentTime + 0.6);
    }
    this.src = null;
    this.srcGain = null;
  }

  tick() {
    this.synth?.tick();
  }
}

/** One running engine: its loop, and track clatter for tanks. */
class MotorVoice {
  private src: AudioBufferSourceNode[] = [];
  private gains: GainNode[] = [];
  private muffle: BiquadFilterNode;
  private pan: StereoPannerNode | null;
  private ac: AudioContext;
  private spec: MotorSpec;
  private x: number;
  private y: number;
  /** 0 standing, 1 flat out. */
  private rev = 0;

  constructor(ac: AudioContext, out: AudioNode, spec: MotorSpec, loops: Map<Loop, AudioBuffer>, m: Motor) {
    this.ac = ac;
    this.spec = spec;
    this.x = m.x;
    this.y = m.y;
    this.muffle = ac.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
    if (this.pan) {
      this.muffle.connect(this.pan);
      this.pan.connect(out);
    } else this.muffle.connect(out);
    for (const l of [spec.loop, ...(spec.tracks ? (['tracks'] as const) : [])]) {
      const s = ac.createBufferSource();
      const g = ac.createGain();
      s.buffer = loops.get(l)!;
      s.loop = true;
      g.gain.value = 0;
      s.connect(g);
      g.connect(this.muffle);
      s.start(0, Math.random() * 2);
      this.src.push(s);
      this.gains.push(g);
    }
  }

  update(m: Motor, dt: number, near: { vol: number; pan: number; cut: number }) {
    const t = this.ac.currentTime;
    const { spec } = this;
    const speed = dt > 0 ? Math.hypot(m.x - this.x, m.y - this.y) / dt : 0;
    this.x = m.x;
    this.y = m.y;
    // Averaged, because on fast screens some frames pass without a sim step.
    this.rev += (Math.min(1.5, speed / spec.top) - this.rev) * Math.min(1, dt * 4);
    const rev = Math.min(1, this.rev);
    const [lo, hi] = spec.rate;
    this.src[0].playbackRate.setTargetAtTime(lo + (hi - lo) * rev, t, 0.05);
    this.gains[0].gain.setTargetAtTime(near.vol * ENGINES * spec.gain * (0.62 + 0.38 * rev), t, 0.08);
    if (spec.tracks) {
      this.src[1].playbackRate.setTargetAtTime(0.4 + 0.8 * rev, t, 0.05);
      this.gains[1].gain.setTargetAtTime(near.vol * ENGINES * spec.tracks * rev, t, 0.08);
    }
    this.muffle.frequency.setTargetAtTime(near.cut, t, 0.08);
    this.pan?.pan.setTargetAtTime(near.pan, t, 0.08);
  }

  stop() {
    const t = this.ac.currentTime;
    for (const g of this.gains) g.gain.setTargetAtTime(0, t, 0.1);
    for (const s of this.src) s.stop(t + 0.6);
    const last = this.pan ?? this.muffle;
    this.src[0].onended = () => last.disconnect();
  }
}

export class AudioEngine {
  ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  /** Echo of the open country. */
  private echo: GainNode | null = null;
  private musicBus: GainNode | null = null;
  /** Dips the music under nearby explosions. */
  private duck: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private takes = new Map<Sfx, AudioBuffer[]>();
  private loops = new Map<Loop, AudioBuffer>();
  private motors = new Map<string, MotorVoice>();
  private wind: GainNode | null = null;
  private voices = 0;
  private lastTake = new Map<Sfx, number>();
  private channels: MusicChannel[] = [];
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private listeners: Listener[] = [];
  private humans: Side[] = [0];
  private gunBudget = 0;
  private lastT = 0;
  muted = false;
  volumes = { master: 0.9, music: 0.55, sfx: 0.8 };
  /** Pending music requests made before the context was unlocked. */
  private pending = new Map<number, VehicleType>();

  constructor() {
    try {
      this.muted = localStorage.getItem('mivtza.muted') === '1';
      const v = JSON.parse(localStorage.getItem('mivtza.volumes') ?? 'null');
      if (v) Object.assign(this.volumes, v);
    } catch {
      /* storage unavailable */
    }
  }

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock() {
    if (this.ac) {
      if (this.ac.state === 'suspended') void this.ac.resume();
      return;
    }
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ac = new AC();
    } catch {
      this.ac = null;
      return;
    }
    const ac = this.ac;
    this.master = ac.createGain();
    // Catches the peaks when a lot blows up at once.
    const limit = squash(ac, -5, 14, 0.002, 0.16);
    this.master.connect(limit);
    limit.connect(ac.destination);
    this.sfxBus = ac.createGain();
    const glue = squash(ac, -17, 3, 0.004, 0.22);
    this.sfxBus.connect(glue);
    glue.connect(this.master);
    this.echo = ac.createGain();
    const verb = ac.createConvolver();
    verb.buffer = outdoors(ac);
    this.echo.connect(verb);
    verb.connect(this.sfxBus);
    this.duck = ac.createGain();
    this.duck.connect(this.master);
    this.musicBus = ac.createGain();
    this.musicBus.connect(this.duck);
    this.noise = noiseBuffer(ac, 1);
    this.applyVolumes();
    this.setPlayers(this.humans);
    for (const [i, t] of this.pending) void this.channels[i]?.play(t);
    this.pending.clear();
    this.prepare(ac);
  }

  /** Computes the effects a few milliseconds at a time, the common ones first. */
  private prepare(ac: AudioContext) {
    const sr = 44100;
    const jobs: (() => void)[] = [];
    const sfx = Object.keys(TAKES) as Sfx[];
    for (let take = 0; take < Math.max(...Object.values(TAKES)); take++)
      for (const k of sfx) if (take < TAKES[k]) jobs.push(() => this.takes.set(k, [...(this.takes.get(k) ?? []), wrap(ac, renderSfx(k, take, sr), sr)]));
    jobs.splice(sfx.length, 0, ...LOOPS.map((l) => () => void this.loops.set(l, wrap(ac, renderLoop(l, sr / 2), sr / 2))));
    const step = () => {
      const job = jobs.shift();
      if (job) {
        job();
        setTimeout(step, 4);
      } else void this.layRecordings(ac);
    };
    step();
  }

  private async layRecordings(ac: AudioContext) {
    for (const [k, o] of Object.entries(SFX_FILES) as [Sfx, NonNullable<(typeof SFX_FILES)[Sfx]>][]) {
      const recs = (await Promise.all(o.files.map((f) => this.file(f)))).filter((b) => b !== null).map((b) => trim(b.getChannelData(0)));
      if (!recs.length) continue;
      const takes = this.takes.get(k)!;
      // Decoded files come at the device's own sample rate.
      const pace = ac.sampleRate / 44100;
      for (let i = 0; i < takes.length; i++) {
        // The same recording a little faster or slower makes another take.
        const rate = (k === 'bigBoom' ? 0.62 : k === 'gun' ? 0.95 : 0.88) + i * 0.07;
        takes[i] = wrap(ac, overlay(takes[i].getChannelData(0), recs[i % recs.length], rate * pace, o.synth, o.real), 44100);
        await new Promise((r) => setTimeout(r, 4));
      }
    }
  }

  /** Which sides are human players; one music channel each (panned in split screen). */
  setPlayers(sides: Side[]) {
    this.humans = sides;
    if (!this.ac || !this.musicBus) return;
    for (const c of this.channels) {
      c.stop();
      c.out.disconnect();
    }
    this.channels = sides.map((_, i) => new MusicChannel(this, this.ac!, this.musicBus!, sides.length > 1 ? (i === 0 ? -0.6 : 0.6) : 0));
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.applyVolumes();
    try {
      localStorage.setItem('mivtza.muted', m ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  setVolumes(v: Partial<AudioEngine['volumes']>) {
    Object.assign(this.volumes, v);
    this.applyVolumes();
    try {
      localStorage.setItem('mivtza.volumes', JSON.stringify(this.volumes));
    } catch {
      /* ignore */
    }
  }

  private applyVolumes() {
    if (!this.ac || !this.master || !this.sfxBus || !this.musicBus) return;
    const t = this.ac.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volumes.master, t, 0.02);
    this.sfxBus.gain.setTargetAtTime(this.volumes.sfx, t, 0.02);
    this.musicBus.gain.setTargetAtTime(this.volumes.music, t, 0.02);
  }

  /** Effective output level, for tests: 0 when muted. */
  get level() {
    return this.muted ? 0 : this.volumes.master;
  }

  /** What is ready and running, for tests. */
  get status() {
    return { sfx: this.takes.size, loops: this.loops.size, motors: [...this.motors.keys()], voices: this.voices };
  }

  private file(name: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(name);
    if (!p) {
      const ac = this.ac!;
      p = fetch(`${import.meta.env.BASE_URL}audio/${name}`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => ac.decodeAudioData(b))
        .catch(() => null);
      this.buffers.set(name, p);
    }
    return p;
  }

  musicBuffer(type: VehicleType): Promise<AudioBuffer | null> {
    const file = MUSIC_FILES[type];
    return file && this.ac ? this.file(file) : Promise.resolve(null);
  }

  /** What each player's music channel is playing (null = silence). */
  musicState(): (VehicleType | null)[] {
    return this.humans.map((_, i) => this.channels[i]?.current ?? this.pending.get(i) ?? null);
  }

  private channelFor(side: Side) {
    return this.humans.indexOf(side);
  }

  playMusic(side: Side, type: VehicleType) {
    const i = this.channelFor(side);
    if (i < 0) return;
    if (!this.ac) this.pending.set(i, type);
    else void this.channels[i]?.play(type);
  }

  stopMusic(side?: Side) {
    for (let i = 0; i < this.humans.length; i++) {
      if (side !== undefined && this.humans[i] !== side) continue;
      this.channels[i]?.stop();
      this.pending.delete(i);
    }
  }

  laugh() {
    if (!this.ac || !this.master || !this.noise) return;
    playLaugh(this.ac, this.sfxBus!, this.noise);
  }

  /** Called once per rendered frame, with everything that has an engine running (none while paused). */
  update(listeners: Listener[], motors: Motor[] = []) {
    this.listeners = listeners;
    for (const c of this.channels) c.tick();
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.gunBudget = Math.min(6, this.gunBudget + dt * 18);
    this.lastT = now;
    this.runMotors(motors, dt);
  }

  private runMotors(all: Motor[], dt: number) {
    const ac = this.ac;
    if (!ac || !this.sfxBus || this.loops.size < LOOPS.length) return;
    const heard = all
      .map((m) => {
        const near = this.place(m.x, m.y);
        return { m, near: m.own ? { ...near, vol: 1, cut: 9000, pan: this.listeners.length > 1 ? near.pan : 0 } : near };
      })
      .filter((h) => h.near.vol > 0.04)
      .sort((a, b) => b.near.vol - a.near.vol)
      .slice(0, MAX_MOTORS);
    for (const [id, v] of this.motors)
      if (!heard.some((h) => h.m.id === id)) {
        v.stop();
        this.motors.delete(id);
      }
    for (const { m, near } of heard) {
      let v = this.motors.get(m.id);
      if (!v) this.motors.set(m.id, (v = new MotorVoice(ac, this.sfxBus, MOTORS[m.kind], this.loops, m)));
      v.update(m, dt, near);
    }
    if (!this.wind) {
      const s = ac.createBufferSource();
      s.buffer = this.loops.get('wind')!;
      s.loop = true;
      s.playbackRate.value = 0.8;
      this.wind = ac.createGain();
      this.wind.gain.value = 0;
      s.connect(this.wind);
      this.wind.connect(this.sfxBus);
      s.start();
    }
    this.wind.gain.setTargetAtTime(all.length ? 0.05 : 0, ac.currentTime, 0.4);
  }

  /** How a sound at (x, y) reaches the nearest player: loudness, direction and muffling. */
  private place(x: number, y: number) {
    let vol = 0;
    let pan = 0;
    let far = 1;
    this.listeners.forEach((l, i) => {
      const dx = x - l.x;
      const dy = y - l.y;
      const d = Math.hypot(dx, dy);
      const v = Math.pow(Math.max(0, 1 - d / REACH), 1.6);
      if (v <= vol) return;
      vol = v;
      far = d / REACH;
      const side = (dy * Math.cos(l.a) - dx * Math.sin(l.a)) / (d + 140);
      // Two players share the speakers: each half of the screen keeps its own side.
      pan = this.listeners.length > 1 ? (i ? 0.5 : -0.5) + side * 0.3 : side * 0.85;
    });
    return { vol, pan, cut: 700 + 17000 * Math.pow(1 - Math.min(1, far), 2.2), far };
  }

  /** Plays an effect at a place on the map, or right here without one. */
  private sfx(k: Sfx, vol: number, at?: { x: number; y: number }, pitch = 1) {
    const ac = this.ac;
    const takes = this.takes.get(k);
    if (!ac || !this.sfxBus || !this.echo || !takes?.length) return;
    const p = at ? this.place(at.x, at.y) : { vol: 1, pan: 0, cut: 20000, far: 0 };
    const loud = vol * p.vol;
    if (loud < 0.025 || (this.voices >= MAX_VOICES && loud < 0.5)) return;
    // Never the same take twice running.
    let i = Math.floor(Math.random() * takes.length);
    if (takes.length > 1 && i === this.lastTake.get(k)) i = (i + 1) % takes.length;
    this.lastTake.set(k, i);
    const s = ac.createBufferSource();
    s.buffer = takes[i];
    s.playbackRate.value = pitch * (0.95 + Math.random() * 0.1);
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = Math.min(p.cut, ac.sampleRate * 0.45);
    f.Q.value = 0.4;
    const g = ac.createGain();
    g.gain.value = loud;
    s.connect(f);
    f.connect(g);
    let last: AudioNode = g;
    if (p.pan && ac.createStereoPanner) {
      const pn = ac.createStereoPanner();
      pn.pan.value = p.pan;
      g.connect(pn);
      last = pn;
    }
    last.connect(this.sfxBus);
    // Distant sounds are mostly echo.
    const send = ac.createGain();
    send.gain.value = at ? 0.16 + p.far * 0.5 : 0.08;
    last.connect(send);
    send.connect(this.echo);
    this.voices++;
    s.onended = () => {
      this.voices--;
      last.disconnect();
      send.disconnect();
    };
    s.start();
  }

  /** Pulls the music down for a moment. */
  private dip(amount: number) {
    if (!this.ac || !this.duck || amount < 0.15) return;
    const t = this.ac.currentTime;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - 0.55 * Math.min(1, amount), t, 0.015);
    g.setTargetAtTime(1, t + 0.25, 0.35);
  }

  onEvents(events: readonly SimEvent[]) {
    for (const e of events) {
      switch (e.type) {
        case 'shot':
          if (e.weapon === 'gun') {
            if (this.gunBudget < 1) break;
            this.gunBudget--;
            this.sfx('gun', 0.42, e);
          } else if (e.weapon === 'shell') this.sfx('shell', 0.72, e);
          else if (e.weapon === 'dive') this.sfx('dive', 0.5, e);
          else this.sfx('rocket', 0.6, e);
          break;
        case 'explosion':
          if (e.quiet) break;
          if (e.size >= 0.8) {
            const big = e.size >= 1.5;
            this.sfx(big ? 'bigBoom' : 'boom', big ? 1 : 0.8, e);
            this.dip(this.place(e.x, e.y).vol * (big ? 1 : 0.6));
          } else if (e.size >= 0.5) this.sfx('impact', 0.5, e);
          break;
        case 'structureDestroyed':
          if (e.kind === 'tower') this.sfx('rubble', 0.95, e);
          else if (e.kind !== 'wall') this.sfx('rubble', 0.45, e, 1.3);
          break;
        case 'treeCrushed':
          this.sfx('crunch', 0.6, e);
          break;
        case 'vehicleHit':
          if (this.humans.includes(e.side)) this.sfx('impact', 0.6, undefined, 0.85);
          break;
        case 'sinking':
          if (this.humans.includes(e.side)) this.sfx('splash', 0.9);
          break;
        case 'mineLaid':
          this.sfx('mine', 0.6, e);
          break;
        case 'flagTaken':
          if (this.humans.includes(e.by)) this.sfx('pickup', 0.7);
          if (this.humans.includes(e.side)) this.sfx('alarm', 0.55);
          break;
        case 'vehicleSpawned':
          this.playMusic(e.side, e.vehicle);
          break;
        case 'vehicleDocked':
          this.stopMusic(e.side);
          if (this.humans.includes(e.side)) this.sfx('dock', 0.8);
          break;
        case 'vehicleLost':
          this.stopMusic(e.side);
          break;
        case 'armageddon':
          this.sfx('bigBoom', 1, undefined, 0.8);
          this.sfx('rubble', 1, undefined, 0.8);
          this.dip(1);
          break;
        case 'waveStart':
          this.sfx('alarm', 0.5);
          break;
        case 'purchase':
          this.sfx('dock', 0.6);
          break;
        case 'gameOver':
          this.stopMusic();
          break;
      }
    }
  }
}

function squash(ac: AudioContext, threshold: number, ratio: number, attack: number, release: number) {
  const c = ac.createDynamicsCompressor();
  c.threshold.value = threshold;
  c.ratio.value = ratio;
  c.knee.value = 6;
  c.attack.value = attack;
  c.release.value = release;
  return c;
}

function wrap(ac: AudioContext, d: Float32Array, sr: number): AudioBuffer {
  const b = ac.createBuffer(1, d.length, sr);
  b.getChannelData(0).set(d);
  return b;
}

/** Drops the silence MP3 encoders put in front, and evens out the level. */
function trim(d: Float32Array): Float32Array {
  let max = 1e-6;
  for (const v of d) max = Math.max(max, Math.abs(v));
  let i = 0;
  while (i < d.length && Math.abs(d[i]) < max * 0.06) i++;
  return d.slice(Math.max(0, i - 16)).map((v) => v / max);
}

/** A generated echo: a few reflections off hills and walls, then a dark, wide tail. */
function outdoors(ac: AudioContext): AudioBuffer {
  const sr = ac.sampleRate;
  const n = Math.floor(sr * 1.9);
  const b = ac.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const c = 0.5 * Math.exp(-t * 2.2) + 0.03;
      lp += ((Math.random() * 2 - 1) * Math.exp(-t * 3.4) * Math.min(1, t / 0.05) - lp) * c;
      d[i] = lp;
    }
    for (const [at, g] of [[0.071, 0.5], [0.133, 0.34], [0.24, 0.26], [0.39, 0.16]]) {
      const j = Math.floor((at + ch * 0.011) * sr);
      for (let i = 0; i < 90; i++) d[j + i] += g * Math.exp(-i / 22) * (Math.random() * 1.4 - 0.4);
    }
  }
  return b;
}
