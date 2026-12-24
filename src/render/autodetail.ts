// Keeps the game smooth: when frames run late the renderer sheds load one step
// at a time. Pure logic, fed with the measured frame rate twice a second.

export const LOAD_STEPS = [
  { scale: 1, ao: true, grass: 1 },
  { scale: 0.85, ao: true, grass: 0.6 },
  { scale: 0.75, ao: false, grass: 0.6 },
  { scale: 0.65, ao: false, grass: 0.25 },
  { scale: 0.5, ao: false, grass: 0 },
] as const;

const SLOW = 48;

export class AutoDetail {
  level = 0;
  private slow = 0;
  private wait = 0;
  /** Frame rate before the last step down, to judge whether it helped. */
  private before = 0;
  private futile = 0;
  private stopped = false;

  /** Feed one half-second frame-rate sample; returns the load step to use. */
  sample(fps: number): number {
    if (this.stopped) return this.level;
    if (this.wait > 0) {
      this.wait--;
      if (this.wait === 0 && this.before) {
        // Displays capped at 30 Hz (battery saver) never speed up: give the detail back.
        this.futile = fps < this.before * 1.08 ? this.futile + 1 : 0;
        if (this.futile >= 2) {
          this.level = Math.max(0, this.level - 2);
          this.stopped = true;
        }
      }
      return this.level;
    }
    this.slow = fps < SLOW ? this.slow + 1 : 0;
    if (this.slow >= 3 && this.level < LOAD_STEPS.length - 1) {
      this.level++;
      this.slow = 0;
      this.before = fps;
      this.wait = 2;
    }
    return this.level;
  }
}
