import { describe, expect, it } from 'vitest';
import { LOOPS, overlay, renderLoop, renderSfx, TAKES, type Sfx } from '../src/audio/dsp';

const SR = 22050;
const peak = (d: Float32Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (d: Float32Array) => Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length);
/** Share of the energy below `hz`. */
function lowShare(d: Float32Array, hz: number) {
  let lp = 0;
  let low = 0;
  let all = 0;
  const c = 1 - Math.exp((-2 * Math.PI * hz) / SR);
  for (const v of d) {
    lp += (v - lp) * c;
    low += lp * lp;
    all += v * v;
  }
  return low / all;
}

describe('sound effects', () => {
  it('every take is clean: finite, audible, never clipped, and ends in silence', () => {
    for (const k of Object.keys(TAKES) as Sfx[])
      for (let i = 0; i < TAKES[k]; i++) {
        const d = renderSfx(k, i, SR);
        expect(d.every(Number.isFinite), k).toBe(true);
        expect(peak(d), k).toBeLessThanOrEqual(1);
        expect(rms(d), k).toBeGreaterThan(0.03);
        expect(Math.abs(d[d.length - 1]), k).toBeLessThan(0.001);
      }
  });

  it('takes of the same effect differ, and the same take is always the same', () => {
    const a = renderSfx('boom', 0, SR);
    expect(renderSfx('boom', 0, SR)).toEqual(a);
    expect(renderSfx('boom', 1, SR)).not.toEqual(a);
  });

  it('big explosions are longer and deeper than bullets', () => {
    expect(renderSfx('bigBoom', 0, SR).length).toBeGreaterThan(renderSfx('gun', 0, SR).length * 4);
    expect(lowShare(renderSfx('bigBoom', 0, SR), 150)).toBeGreaterThan(lowShare(renderSfx('gun', 0, SR), 150));
  });

  it('loops join up without a click', () => {
    for (const k of LOOPS) {
      const d = renderLoop(k, SR);
      expect(d.every(Number.isFinite), k).toBe(true);
      expect(peak(d), k).toBeLessThanOrEqual(0.81);
      let step = 0;
      for (let i = 1; i < d.length; i++) step = Math.max(step, Math.abs(d[i] - d[i - 1]));
      expect(Math.abs(d[0] - d[d.length - 1]), k).toBeLessThanOrEqual(step);
    }
  });

  it('a recording is laid over a take without clipping', () => {
    const o = overlay(renderSfx('gun', 0, SR), renderSfx('shell', 0, SR), 0.8, 1, 1);
    expect(peak(o)).toBeLessThanOrEqual(0.971);
    expect(o.length).toBeGreaterThan(renderSfx('shell', 0, SR).length);
  });
});
