// Melodies for vehicles without a recording, and shared noise. (Effects are in dsp.ts.)

import type { VehicleType } from '../sim/tuning';

export function noiseBuffer(ac: BaseAudioContext, seconds = 1): AudioBuffer {
  const n = Math.floor(ac.sampleRate * seconds);
  const b = ac.createBuffer(1, n, ac.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

// ---------------------------------------------------------------- melodies

const NOTE: Record<string, number> = {};
'C,C#,D,D#,E,F,F#,G,G#,A,A#,B'.split(',').forEach((n, i) => {
  for (let o = 1; o < 7; o++) NOTE[n + o] = 440 * Math.pow(2, (i - 9) / 12 + o - 4);
});
const BEE = 'E5 D#5 D5 C#5 C5 F5 E5 D#5 E5 D#5 D5 C#5 C5 C#5 D5 D#5 ';
const BEE2 = 'A5 G#5 G5 F#5 F5 A#5 A5 G#5 A5 G#5 G5 F#5 F5 F#5 G5 G#5 ';

type Section = 'brass' | 'strings' | 'low';

interface Tune {
  /** Seconds per beat unit. */
  u: number;
  /** Section playing each voice. */
  play: Section[];
  /** Drum under every note of the first voice. */
  drum?: boolean;
  /** Add an octave-up voice. */
  oct?: boolean;
  /** Accelerate each loop (Mountain King) down to `min`. */
  acc?: number;
  min?: number;
  voices: string[];
}

/** The prototype's arrangements of the four themes (public-domain compositions). */
export const TUNES: Record<VehicleType, Tune> = {
  heli: { u: 0.16, play: ['brass'], oct: true, voices: ['B3:1.5 F#3:.5 B3:1 D4:3 B3:3 D4:1.5 B3:.5 D4:1 F#4:3 D4:3 F#4:1.5 D4:.5 F#4:1 A4:3 A3:3 D4:1.5 A3:.5 D4:1 F#4:6 0:3'] },
  launcher: { u: 0.22, acc: 0.92, min: 0.085, play: ['low'], voices: ['B2 C#3 D3 E3 F#3 D3 F#3:2 F3 C#3 F3:2 E3 C3 E3:2 B2 C#3 D3 E3 F#3 D3 F#3 B3 A3 F#3 D3 F#3 A3:4'] },
  jeep: { u: 0.075, play: ['strings'], voices: [(BEE + BEE + BEE2 + BEE2).trim()] },
  tank: { u: 0.13, drum: true, play: ['low', 'brass'], voices: ['G2 G2 G2 G2:3 G2:3 G2:1.5 G2:1.5 G2:3', 'G3:30 D4:30 C#4:30'] },
  // "The Sailor's Hornpipe" (traditional, 18th century).
  boat: {
    u: 0.115,
    play: ['strings', 'low'],
    drum: true,
    voices: [
      'G5 G4 G4 D5:.5 C5:.5 B4 G5 G5 B5:.5 G5:.5 A5 A4 A4 E5:.5 D5:.5 C5 A5 A5 C6:.5 A5:.5 ' +
        'G5:.5 B5:.5 A5:.5 G5:.5 F#5:.5 A5:.5 G5:.5 F#5:.5 E5:.5 D5:.5 C5:.5 B4:.5 C5 E5:.5 C5:.5 ' +
        'B4:.5 D5:.5 C5:.5 A4:.5 G4 G4 G4 D4 G4:2',
      'G2 D3 G2 D3 G2 D3 G2 D3 D3 A2 D3 A2 D3 A2 D3 A2 G2 D3 D3 A2 C3 G2 C3 G2 G2 D3 G2 D3 G2 D2 G2:2',
    ],
  },
  // Rossini, William Tell Overture: the finale gallop (public domain).
  fpv: {
    u: 0.11,
    play: ['brass', 'low'],
    drum: true,
    voices: [
      'E4:.5 E4:.5 E4 E4:.5 E4:.5 E4 E4:.5 E4:.5 A4 B4 C#5 E4:.5 E4:.5 E4 E4:.5 A4:.5 C#5 B4 G#4 E4 ' +
        'E4:.5 E4:.5 E4 E4:.5 E4:.5 E4 E4:.5 E4:.5 A4 B4 C#5 A4:.5 C#5:.5 E5 D5 C#5 B4 A4:2',
      'A2 E3 A2 E3 A2 E3 A2 E3 E2 B2 E2 B2 E2 B2 E2 B2 A2 E3 A2 E3 A2 E3 A2 E3 E2 B2 A2 E3 A2:2',
    ],
  },
};

/** A scheduler that plays a synthesised tune into `out` until stopped. */
export class SynthMusic {
  private ac: AudioContext;
  private out: AudioNode;
  private tune: Tune;
  private hall: ConvolverNode;
  private u: number;
  private voices: { n: [number, number][]; i: number; at: number }[];

  constructor(ac: AudioContext, out: AudioNode, type: VehicleType) {
    this.ac = ac;
    this.out = out;
    this.tune = TUNES[type];
    this.hall = ac.createConvolver();
    this.hall.buffer = hall(ac);
    const wet = ac.createGain();
    wet.gain.value = 0.5;
    this.hall.connect(wet);
    wet.connect(out);
    this.u = this.tune.u;
    this.voices = this.tune.voices.map((s) => ({
      n: s.split(' ').map((x) => {
        const [name, len] = x.split(':');
        return [NOTE[name] || 0, +(len || 1)] as [number, number];
      }),
      i: 0,
      at: ac.currentTime + 0.3,
    }));
  }

  stop() {
    // Notes already scheduled ring out.
    setTimeout(() => this.hall.disconnect(), 2500);
  }

  /** Schedule notes up to 0.3 s ahead. Call every frame. */
  tick() {
    const now = this.ac.currentTime;
    this.voices.forEach((v, vi) => {
      if (v.at < now) v.at = now + 0.05;
      while (v.at < now + 0.3) {
        const [f, len] = v.n[v.i];
        const d = len * this.u;
        if (f) {
          const how = this.tune.play[vi] ?? 'strings';
          this.tone(f, v.at, d, how);
          if (this.tune.oct) this.tone(f * 2, v.at, d, 'strings');
          if (this.tune.drum && vi === 0) this.timpani(v.at, len >= 1 ? 0.16 : 0.09);
        }
        v.at += d;
        if (++v.i >= v.n.length) {
          v.i = 0;
          if (vi === 0 && this.tune.acc) this.u = Math.max(this.tune.min ?? 0.05, this.u * this.tune.acc);
        }
      }
    });
  }

  /** One note: three slightly detuned players, a filter that opens with the attack, late vibrato. */
  private tone(f: number, t: number, d: number, how: Section) {
    const ac = this.ac;
    const s = SECTIONS[how];
    const end = t + Math.max(0.05, d * s.hold);
    const g = ac.createGain();
    const fl = ac.createBiquadFilter();
    fl.type = 'lowpass';
    fl.Q.value = 0.6;
    fl.frequency.setValueAtTime(f * 1.5, t);
    fl.frequency.linearRampToValueAtTime(Math.min(7000, f * s.bright), t + s.attack * 1.6);
    fl.frequency.setTargetAtTime(Math.min(5000, f * s.bright * 0.6), t + s.attack * 1.6, 0.12);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(s.gain, t + s.attack);
    g.gain.setTargetAtTime(s.gain * 0.75, t + s.attack, 0.1);
    g.gain.setTargetAtTime(0, end, 0.045);
    fl.connect(g);
    g.connect(this.out);
    g.connect(this.hall);
    const stop = end + 0.3;
    for (const det of [-s.spread, 0, s.spread]) {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      if (d > 0.5) {
        const vib = ac.createOscillator();
        const depth = ac.createGain();
        vib.frequency.value = 5.2 + det * 0.03;
        depth.gain.setValueAtTime(0, t);
        depth.gain.linearRampToValueAtTime(9, t + 0.6);
        vib.connect(depth);
        depth.connect(o.detune);
        vib.start(t);
        vib.stop(stop);
      }
      o.connect(fl);
      o.start(t);
      o.stop(stop);
    }
  }

  private timpani(t: number, vol: number) {
    const ac = this.ac;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.setValueAtTime(118, t);
    o.frequency.exponentialRampToValueAtTime(82, t + 0.06);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.4);
    o.connect(g);
    g.connect(this.out);
    g.connect(this.hall);
    o.start(t);
    o.stop(t + 0.42);
  }
}

const SECTIONS: Record<Section, { gain: number; attack: number; hold: number; bright: number; spread: number }> = {
  brass: { gain: 0.06, attack: 0.03, hold: 0.82, bright: 7, spread: 5 },
  strings: { gain: 0.045, attack: 0.02, hold: 0.9, bright: 5, spread: 11 },
  low: { gain: 0.075, attack: 0.018, hold: 0.6, bright: 9, spread: 8 },
};

/** A concert hall's tail. */
function hall(ac: BaseAudioContext): AudioBuffer {
  const n = Math.floor(ac.sampleRate * 1.8);
  const b = ac.createBuffer(2, n, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      lp += ((Math.random() * 2 - 1) * Math.exp(-5.5 * u) - lp) * (0.45 - 0.3 * u);
      d[i] = lp;
    }
  }
  return b;
}
