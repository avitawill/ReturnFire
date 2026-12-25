// Sound effects as plain sample data: layered noise, resonances and envelopes,
// computed once when sound is first unlocked. No Web Audio in here, so every
// sound can be rendered and measured outside a browser too.

export type Sfx =
  | 'gun' | 'shell' | 'rocket' | 'dive' | 'boom' | 'bigBoom' | 'impact' | 'rubble'
  | 'crunch' | 'splash' | 'mine' | 'pickup' | 'dock' | 'alarm';
export type Loop = 'tank' | 'launcher' | 'jeep' | 'heli' | 'fpv' | 'boat' | 'tracks' | 'wind';

/** How many different takes of each effect exist, so repeats do not sound like a machine. */
export const TAKES: Record<Sfx, number> = {
  gun: 5, shell: 3, rocket: 3, dive: 1, boom: 4, bigBoom: 3, impact: 5, rubble: 2,
  crunch: 3, splash: 2, mine: 1, pickup: 1, dock: 1, alarm: 1,
};
export const LOOPS: readonly Loop[] = ['tank', 'launcher', 'jeep', 'heli', 'fpv', 'boat', 'tracks', 'wind'];

type Env = (t: number) => number;
type Mode = 'low' | 'band' | 'high';

const TAU = Math.PI * 2;
/** Exponential fall by 60 dB over `d` seconds. */
const fall = (d: number): Env => (t) => Math.exp((-6.9 * t) / d);
/** Quick rise over `a`, then a fall over `d`. */
const hit = (a: number, d: number): Env => (t) => (t < a ? t / a : Math.exp((-6.9 * (t - a)) / d));
/** Moves from `a` to `b`, mostly within `d` seconds. */
const glide = (a: number, b: number, d: number): Env => (t) => b + (a - b) * Math.exp((-3 * t) / d);

class Synth {
  readonly out: Float32Array;
  readonly sr: number;
  private seed: number;

  constructor(sr: number, seconds: number, seed: number) {
    this.sr = sr;
    this.out = new Float32Array(Math.round(sr * seconds));
    this.seed = (seed * 2654435761) >>> 0 || 1;
  }

  rnd = () => {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** Random factor around 1. */
  vary = (by: number) => 1 + (this.rnd() * 2 - 1) * by;

  /** Filtered noise. `f` may move over time. */
  noise(at: number, dur: number, mode: Mode, f: number | Env, q: number, env: Env, gain: number) {
    const { out, sr } = this;
    const i0 = Math.round(at * sr);
    const n = Math.min(out.length - i0, Math.round(dur * sr));
    let low = 0;
    let band = 0;
    let g = 0;
    const k = 1 / q;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if (i % 16 === 0) g = Math.tan((Math.PI * Math.min(sr * 0.45, typeof f === 'number' ? f : f(t))) / sr);
      const x = this.rnd() * 2 - 1;
      const a1 = 1 / (1 + g * (g + k));
      const v1 = a1 * (band + g * (x - low));
      const v2 = low + g * v1;
      band = 2 * v1 - band;
      low = 2 * v2 - low;
      out[i0 + i] += gain * env(t) * (mode === 'low' ? v2 : mode === 'band' ? v1 * k : x - k * v1 - v2);
    }
  }

  /** A tone whose pitch may move; `shape` adds harmonics (0 = pure). */
  tone(at: number, dur: number, f: number | Env, env: Env, gain: number, shape = 0) {
    const { out, sr } = this;
    const i0 = Math.round(at * sr);
    const n = Math.min(out.length - i0, Math.round(dur * sr));
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * (typeof f === 'number' ? f : f(t))) / sr;
      const s = Math.sin(ph);
      out[i0 + i] += gain * env(t) * (shape ? Math.tanh(s * (1 + shape * 4)) : s);
    }
  }

  /** Struck metal: partials that are not in tune with each other. */
  metal(at: number, base: number, dur: number, gain: number) {
    [1, 2.32, 3.87, 5.21, 7.13].forEach((m, i) => {
      this.tone(at, dur, base * m * this.vary(0.03), hit(0.0008, (dur * this.vary(0.3)) / (1 + i * 0.6)), gain / (1 + i * 0.8));
    });
  }

  /** Scattered small hits: falling stones, dirt, splinters. */
  debris(from: number, to: number, count: number, lo: number, hi: number, gain: number) {
    for (let i = 0; i < count; i++) {
      const u = this.rnd() ** 1.6;
      const f = lo * (hi / lo) ** this.rnd();
      const d = 0.015 + (0.08 * this.rnd() * lo) / f;
      this.noise(from + (to - from) * u, d * 1.6, 'band', f, 2.5, hit(0.001, d * 1.4), gain * (1 - u * 0.75) * this.vary(0.6));
    }
  }

  /** Soft clipping: glues the layers together and adds weight on small speakers. */
  drive(k: number) {
    const o = this.out;
    for (let i = 0; i < o.length; i++) o[i] = Math.tanh(o[i] * k);
  }

  /** Scales to a peak and fades the last bit out, so nothing ends in a click. */
  done(peak: number, fade = 0.05): Float32Array {
    const o = this.out;
    // Remove rumble below hearing, which only eats headroom.
    let lp = 0;
    const c = (TAU * 22) / this.sr;
    let max = 1e-6;
    for (let i = 0; i < o.length; i++) {
      lp += (o[i] - lp) * c;
      o[i] -= lp;
      max = Math.max(max, Math.abs(o[i]));
    }
    const n = Math.round(fade * this.sr);
    for (let i = 0; i < o.length; i++) o[i] *= (peak / max) * Math.min(1, (o.length - 1 - i) / n);
    return o;
  }
}

/** Renders take number `take` of an effect. */
export function renderSfx(k: Sfx, take: number, sr: number): Float32Array {
  const seed = 1 + take * 7919 + k.length * 131 + k.charCodeAt(0) * 17;
  const make = (seconds: number) => new Synth(sr, seconds, seed);
  switch (k) {
    case 'gun': {
      const s = make(0.45);
      const p = s.vary(0.07);
      s.noise(0, 0.02, 'high', 2600, 0.8, hit(0.0004, 0.02), 1.3);
      s.noise(0, 0.12, 'band', glide(1900 * p, 520, 0.05), 0.8, hit(0.0006, 0.1), 1.5);
      s.tone(0, 0.14, glide(210 * p, 62, 0.05), hit(0.001, 0.12), 1.1);
      // Echo off the ground and the action cycling.
      s.noise(0.02, 0.42, 'low', glide(1500, 300, 0.2), 0.7, hit(0.01, 0.38), 0.34);
      s.metal(0.045, 1500 * p, 0.05, 0.05);
      s.drive(1.9);
      return s.done(0.9);
    }
    case 'shell': {
      const s = make(1.9);
      const p = s.vary(0.06);
      s.noise(0, 0.03, 'high', 1800, 0.7, hit(0.0004, 0.03), 1.6);
      s.noise(0, 0.5, 'low', glide(5200, 260, 0.16), 0.8, hit(0.001, 0.42), 2);
      s.tone(0, 0.7, glide(135 * p, 36, 0.14), hit(0.002, 0.62), 1.9);
      s.noise(0.03, 1.8, 'low', glide(900, 130, 0.7), 0.7, hit(0.03, 1.6), 0.8);
      // Breech and shell case.
      s.metal(0.42, 640 * p, 0.16, 0.05);
      s.metal(0.6, 1450 * p, 0.12, 0.025);
      s.drive(2.1);
      return s.done(0.95);
    }
    case 'rocket': {
      const s = make(1.9);
      const p = s.vary(0.08);
      const swell: Env = (t) => Math.min(1, t / 0.05) * Math.exp(-t * 2.3);
      s.noise(0, 0.12, 'low', glide(2600, 300, 0.05), 0.8, hit(0.001, 0.12), 1.1);
      s.tone(0, 0.25, glide(120, 45, 0.1), hit(0.002, 0.24), 0.9);
      s.noise(0.01, 1.85, 'band', (t) => (700 + 2300 * Math.exp(-((t - 0.16) ** 2) / 0.03) + 500 * Math.exp(-t)) * p, 0.7, swell, 1.5);
      // The motor tearing at the air.
      let flick = 1;
      let hold = 0;
      s.noise(0.02, 1.8, 'low', glide(1100, 260, 0.8), 0.7, (t) => {
        if (hold-- <= 0) {
          hold = sr / 90;
          flick = 0.45 + s.rnd() * 0.75;
        }
        return swell(t) * flick;
      }, 1.5);
      s.drive(1.5);
      return s.done(0.8, 0.2);
    }
    case 'dive': {
      const s = make(1);
      const rise: Env = (t) => 1 + 1.15 * t * t;
      for (const [f, g] of [[212, 0.5], [219, 0.5], [427, 0.35], [644, 0.22], [1290, 0.1]] as const)
        s.tone(0, 1, (t) => f * rise(t), (t) => Math.min(1, t / 0.06), g, 0.5);
      s.noise(0, 1, 'band', (t) => 900 + 3200 * t, 1.1, (t) => 0.2 + t * 0.9, 0.9);
      s.drive(1.1);
      return s.done(0.6);
    }
    case 'boom':
    case 'bigBoom': {
      const big = k === 'bigBoom';
      const len = big ? 3.8 : 2;
      const s = make(len);
      const p = s.vary(0.12);
      const z = big ? 1.7 : 1;
      s.noise(0, 0.04, 'high', 1500, 0.7, hit(0.0005, 0.04), 1.3);
      // The fireball: bright at first, closing down to a roar.
      s.noise(0, 0.9 * z, 'low', glide(6500 * p, 210, 0.2 * z), 0.75, hit(0.002, 0.75 * z), 2.2);
      s.tone(0, 0.9 * z, glide((big ? 92 : 118) * p, big ? 27 : 34, 0.2 * z), hit(0.004, 0.8 * z), 2);
      if (big) s.noise(0.11, 1.3, 'low', glide(2400, 160, 0.35), 0.8, hit(0.012, 1.1), 1.5);
      s.noise(0.05, len - 0.05, 'low', glide(700, 95, 0.9 * z), 0.7, hit(0.06, len * 0.92), 1);
      s.drive(1.9);
      s.debris(0.16, len * 0.75, big ? 60 : 26, 500, 4200, 0.2);
      return s.done(0.97, 0.3);
    }
    case 'impact': {
      const s = make(0.5);
      const p = s.vary(0.22);
      s.noise(0, 0.05, 'band', 3100 * p, 0.8, hit(0.0004, 0.045), 1.2);
      s.metal(0, 390 * p, 0.24, 0.34);
      s.tone(0, 0.1, glide(190, 80, 0.04), hit(0.001, 0.1), 0.8);
      s.debris(0.03, 0.3, 5, 1500, 5000, 0.12);
      s.drive(1.4);
      return s.done(0.75);
    }
    case 'rubble': {
      const s = make(3.4);
      s.noise(0, 3.3, 'low', glide(420, 110, 1.5), 0.7, (t) => Math.min(1, t / 0.12) * Math.exp(-t * 1.35), 2.2);
      for (let i = 0; i < 9; i++) {
        const at = 0.1 + i * 0.19 * s.vary(0.4);
        s.tone(at, 0.25, glide(120 * s.vary(0.3), 42, 0.08), hit(0.003, 0.22), 0.75 - i * 0.06);
        s.noise(at, 0.2, 'low', glide(1800, 300, 0.08), 0.8, hit(0.002, 0.18), 0.7 - i * 0.05);
      }
      s.drive(1.5);
      s.debris(0.05, 3, 120, 350, 3200, 0.24);
      return s.done(0.92, 0.4);
    }
    case 'crunch': {
      const s = make(0.9);
      const p = s.vary(0.15);
      s.noise(0, 0.05, 'band', 1300 * p, 1.4, hit(0.0006, 0.05), 1.4);
      s.tone(0, 0.09, glide(260 * p, 110, 0.04), hit(0.001, 0.09), 0.8);
      s.debris(0.02, 0.4, 16, 700, 3000, 0.6);
      // Leaves.
      s.noise(0.05, 0.8, 'high', 3600, 0.7, (t) => Math.min(1, t / 0.08) * Math.exp(-t * 6) * (0.6 + 0.4 * Math.sin(t * 95)), 0.3);
      s.drive(1.3);
      return s.done(0.75, 0.15);
    }
    case 'splash': {
      const s = make(1.8);
      s.tone(0, 0.3, glide(150, 55, 0.1), hit(0.004, 0.28), 0.9);
      s.noise(0, 1.1, 'band', glide(2600, 650, 0.4), 0.6, hit(0.012, 0.9), 1.6);
      s.noise(0.18, 1.4, 'high', 2800, 0.7, hit(0.15, 1.1), 0.2);
      for (let i = 0; i < 26; i++) {
        const f = 260 + s.rnd() * 900;
        s.tone(0.25 + s.rnd() * 1.2, 0.07, (t) => f * (1 + t * 9), hit(0.004, 0.06), 0.14 * s.rnd());
      }
      return s.done(0.8, 0.3);
    }
    case 'mine': {
      const s = make(0.6);
      s.metal(0, 520, 0.09, 0.4);
      s.noise(0, 0.03, 'band', 1800, 1, hit(0.0005, 0.03), 0.9);
      s.tone(0, 0.1, glide(150, 70, 0.05), hit(0.001, 0.09), 0.9);
      s.metal(0.13, 780, 0.07, 0.35);
      s.noise(0.13, 0.03, 'band', 2600, 1, hit(0.0005, 0.03), 0.7);
      // Armed.
      s.tone(0.32, 0.12, 1180, (t) => Math.min(1, t / 0.006, Math.max(0, 0.1 - t) / 0.02), 0.2);
      return s.done(0.6);
    }
    case 'pickup': {
      // A short brass-like fanfare: fifth, then the octave held.
      const s = make(1.5);
      const brass = (at: number, f: number, dur: number, g: number) => {
        const e: Env = (t) => Math.min(1, t / 0.025) * (t < dur ? 1 - 0.25 * Math.min(1, t / 0.1) : 0.75 * Math.exp((t - dur) * -14));
        for (let h = 1; h <= 7; h++)
          s.tone(at, dur + 0.4, f * h * (1 + 0.0006 * h), (t) => e(t) * Math.min(1, (t * 24) / h) , (g / h ** 1.25) * (h === 1 ? 0.8 : 1));
      };
      brass(0, 392, 0.09, 0.5);
      brass(0.12, 392, 0.06, 0.45);
      brass(0.22, 523.25, 0.55, 0.5);
      brass(0.22, 659.25, 0.55, 0.38);
      brass(0.22, 783.99, 0.55, 0.34);
      return s.done(0.55, 0.2);
    }
    case 'dock': {
      // Clamps close, then compressed air.
      const s = make(1.3);
      s.tone(0, 0.25, glide(120, 48, 0.08), hit(0.002, 0.24), 1.1);
      s.metal(0, 310, 0.3, 0.32);
      s.noise(0, 0.06, 'band', 1500, 0.8, hit(0.0006, 0.05), 0.9);
      s.metal(0.17, 460, 0.2, 0.22);
      s.noise(0.24, 0.95, 'high', 2500, 0.7, hit(0.03, 0.8), 0.28);
      s.drive(1.2);
      return s.done(0.65, 0.2);
    }
    case 'alarm': {
      // A klaxon: two horns a little apart, sweeping up twice.
      const s = make(2.2);
      for (const at of [0, 1]) {
        const e: Env = (t) => Math.min(1, t / 0.05, Math.max(0, 0.86 - t) / 0.09);
        const f: Env = (t) => 300 + 170 * Math.min(1, t / 0.45);
        for (const [m, g] of [[1, 0.5], [1.008, 0.4], [1.5, 0.22], [2, 0.14]] as const) s.tone(at, 0.88, (t) => f(t) * m, e, g, 0.35);
      }
      return s.done(0.5);
    }
  }
}

/** Seconds of each loop. Long enough not to be heard repeating. */
const LOOP_LEN = 3;

/** Renders a loop whose end runs into its start without a seam. */
export function renderLoop(k: Loop, sr: number): Float32Array {
  const n = Math.round(sr * LOOP_LEN);
  const out = new Float32Array(n);
  const s = new Synth(sr, 0.001, 77 + k.length * 31 + k.charCodeAt(0));
  /** Adds a damped ring at `at` seconds, wrapping round the end. */
  const ring = (at: number, f: number, d: number, g: number, bend = 0) => {
    const i0 = Math.round(at * sr);
    const m = Math.min(n, Math.round(d * sr));
    let ph = 0;
    for (let i = 0; i < m; i++) {
      const t = i / sr;
      ph += (TAU * f * (1 + bend * Math.exp(-t * 40))) / sr;
      out[(i0 + i) % n] += g * Math.min(1, i / 24) * Math.exp((-6.9 * t) / d) * Math.sin(ph);
    }
  };
  /** Continuous noise, crossfaded into itself. */
  const bed = (mode: Mode, f: number | Env, q: number, g: number, env: Env = () => 1) => {
    const x = Math.round(sr * 0.4);
    const b = new Synth(sr, LOOP_LEN + 0.4, 991 + f.toString().length * 7 + Math.round(g * 1000));
    b.noise(0, LOOP_LEN + 0.4, mode, f, q, () => 1, g);
    for (let i = 0; i < n; i++) {
      const u = i / x;
      const v = u < 1 ? b.out[i] * Math.sqrt(u) + b.out[n + i] * Math.sqrt(1 - u) : b.out[i];
      out[i] += v * env(i / sr);
    }
  };
  /** A steady tone rounded to whole cycles, so it joins up. */
  const hum = (f: number, g: number, wob = 0, wobHz = 1) => {
    const c = Math.round(f * LOOP_LEN);
    const wc = Math.round(wobHz * LOOP_LEN);
    const ph = s.rnd() * TAU;
    for (let i = 0; i < n; i++) {
      const u = (i / n) * TAU;
      out[i] += g * Math.sin(u * c + ph + wob * Math.sin(u * wc));
    }
  };
  /** Cylinders firing: each thumps the exhaust and rattles the block a little differently. */
  const engine = (rate: number, cyl: number, body: number, thump: number, rattle: number) => {
    const count = Math.round((rate * LOOP_LEN) / cyl) * cyl;
    const strength = Array.from({ length: cyl }, () => s.vary(0.3));
    for (let i = 0; i < count; i++) {
      const at = ((i + (s.rnd() - 0.5) * 0.08) / count) * LOOP_LEN;
      const a = strength[i % cyl] * s.vary(0.12);
      const t = (at + LOOP_LEN) % LOOP_LEN;
      ring(t, body * s.vary(0.03), 0.09, thump * a, 0.5);
      ring(t, body * 2.7 * s.vary(0.05), 0.045, thump * 0.42 * a);
      ring(t, 610 * s.vary(0.12), 0.02, rattle * a);
      ring(t, 1500 * s.vary(0.18), 0.009, rattle * 0.55 * a);
    }
  };
  switch (k) {
    case 'tank':
      engine(34, 12, 62, 0.8, 0.12);
      hum(34 / 2, 0.12);
      bed('low', 260, 0.7, 0.5);
      hum(910, 0.012, 2, 0.7);
      break;
    case 'launcher':
      engine(27, 6, 74, 0.85, 0.2);
      bed('low', 330, 0.7, 0.45);
      // Turbo.
      hum(1480, 0.014, 3, 0.4);
      bed('band', 1500, 5, 0.05);
      break;
    case 'jeep':
      engine(58, 4, 104, 0.7, 0.13);
      hum(58, 0.12);
      hum(116, 0.08);
      bed('low', 520, 0.7, 0.3);
      break;
    case 'heli': {
      // Blade slap about 12 times a second over a turbine.
      const beats = 12 * LOOP_LEN;
      for (let i = 0; i < beats; i++) {
        const at = (i / beats) * LOOP_LEN;
        const a = i % 2 ? 0.86 : 1;
        ring(at, 58, 0.11, 0.9 * a, 0.9);
        ring(at + 0.004, 128, 0.05, 0.4 * a, 0.6);
      }
      const slap: Env = (t) => {
        const u = (t * 12) % 1;
        return 0.16 + Math.min(1, u / 0.06) * Math.exp(-u * 5.5);
      };
      bed('band', 420, 0.7, 1.5, slap);
      bed('band', 1500, 0.8, 0.28, slap);
      hum(1760, 0.012, 1.5, 0.7);
      hum(2637, 0.008, 1.5, 1);
      bed('band', 2100, 3, 0.05);
      break;
    }
    case 'boat':
      // Two big marine diesels a little out of step, over the rush of the bow wave.
      engine(42, 6, 78, 0.6, 0.16);
      hum(84, 0.1);
      hum(87, 0.07);
      bed('low', 420, 0.7, 0.35);
      bed('band', 1100, 0.6, 0.3, (t) => 0.7 + 0.3 * Math.sin((TAU * 3 * t) / LOOP_LEN));
      bed('high', 3200, 0.6, 0.05);
      break;
    case 'fpv':
      // Four small propellers that never quite agree.
      for (const f of [196, 203, 211, 218])
        for (const [h, g] of [[1, 0.2], [2, 0.26], [3, 0.16], [4, 0.13], [6, 0.06], [9, 0.03]] as const) hum(f * h, g * 0.6, 0.5 * h, 0.7 + (f % 5) * 0.33);
      bed('band', 2600, 0.8, 0.22);
      break;
    case 'tracks':
      for (let i = 0; i < 42; i++) {
        const at = ((i + (s.rnd() - 0.5) * 0.2) / 42) * LOOP_LEN;
        const t = (at + LOOP_LEN) % LOOP_LEN;
        ring(t, 240 * s.vary(0.15), 0.04, 0.5 * s.vary(0.4));
        ring(t, 1250 * s.vary(0.2), 0.03, 0.16 * s.vary(0.6));
        ring(t, 2900 * s.vary(0.2), 0.02, 0.08 * s.vary(0.6));
      }
      bed('band', 480, 0.6, 0.5);
      break;
    case 'wind':
      bed('band', 340, 0.5, 0.8, (t) => 0.7 + 0.3 * Math.sin((t / LOOP_LEN) * TAU));
      bed('low', 160, 0.7, 0.7);
      bed('high', 3800, 0.7, 0.035, (t) => 0.6 + 0.4 * Math.sin((t / LOOP_LEN) * TAU + 2));
      break;
  }
  let max = 1e-6;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += out[i] / n;
  for (let i = 0; i < n; i++) {
    out[i] = Math.tanh((out[i] - mean) * 1.2);
    max = Math.max(max, Math.abs(out[i]));
  }
  for (let i = 0; i < n; i++) out[i] *= 0.8 / max;
  return out;
}

/** Lays a recording (played at `rate`) over a synthesised take: real grit on top of a controlled punch. */
export function overlay(take: Float32Array, rec: Float32Array, rate: number, synth: number, real: number): Float32Array {
  const n = Math.max(take.length, Math.floor((rec.length - 1) / rate));
  const out = new Float32Array(n);
  let max = 1e-6;
  for (let i = 0; i < n; i++) {
    const p = i * rate;
    const j = Math.floor(p);
    const r = j + 1 < rec.length ? rec[j] + (rec[j + 1] - rec[j]) * (p - j) : 0;
    out[i] = Math.tanh((i < take.length ? take[i] * synth : 0) + r * real);
    max = Math.max(max, Math.abs(out[i]));
  }
  for (let i = 0; i < n; i++) out[i] *= 0.97 / max;
  return out;
}
