import { describe, expect, it } from 'vitest';
import { AutoDetail, LOAD_STEPS } from '../src/render/autodetail';

describe('automatic detail', () => {
  it('leaves a smooth game alone, even with a short hiccup', () => {
    const a = new AutoDetail();
    for (const f of [60, 60, 30, 60, 60, 25, 59]) a.sample(f);
    expect(a.level).toBe(0);
  });

  it('sheds load until the game is smooth, then stays', () => {
    const a = new AutoDetail();
    const fps = () => 25 + a.level * 12;
    for (let i = 0; i < 60; i++) a.sample(fps());
    expect(a.level).toBe(2);
  });

  it('gives the detail back when a 30 Hz display is the limit', () => {
    const a = new AutoDetail();
    for (let i = 0; i < 60; i++) a.sample(30);
    expect(a.level).toBe(0);
  });

  it('never goes past the last step', () => {
    const a = new AutoDetail();
    for (let i = 0; i < 200; i++) a.sample(2 * Math.pow(1.5, a.level));
    expect(a.level).toBe(LOAD_STEPS.length - 1);
  });
});
