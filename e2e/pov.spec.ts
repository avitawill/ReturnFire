import { expect, test, type Page } from '@playwright/test';
import { boot, vehicle } from './helpers';

const seat = (page: Page) => page.evaluate(() => (window as any).__mivtza.renderer.seats[0].blend as number);

test('camera views: switch, steer relative to the vehicle, reverse, and switch back', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await boot(page, '?seed=3&quality=low&map=twoShores');
  await page.click('[data-vehicle=jeep]');
  await expect.poll(async () => (await vehicle(page))?.type).toBe('jeep');
  const btn = page.locator('.layer[data-side="0"] [data-action=view]');
  await expect(btn).toHaveAttribute('data-view', 'top');
  await btn.click();
  await expect(btn).toHaveAttribute('data-view', 'chase');
  await expect.poll(() => seat(page)).toBe(1);
  await expect(page.locator('.sight')).toBeVisible();

  // Face south on open ground: "up" must drive south, where the overhead controls would go north.
  await page.evaluate(() => {
    const v = (window as any).__mivtza.state.sides[0].vehicle;
    Object.assign(v, { x: 15.5 * 32, y: 20 * 32, a: Math.PI / 2, ta: Math.PI / 2, left: true, hp: 9999 });
  });
  const a = (await vehicle(page))!;
  await page.keyboard.down('ArrowUp');
  await expect.poll(async () => (await vehicle(page))!.y - a.y).toBeGreaterThan(40);
  await page.keyboard.up('ArrowUp');
  await page.screenshot({ path: info.outputPath('chase.png') });

  const b = (await vehicle(page))!;
  await page.keyboard.down('ArrowDown');
  await expect.poll(async () => (await vehicle(page))!.y - b.y).toBeLessThan(-15);
  await page.keyboard.up('ArrowDown');
  expect((await vehicle(page))!.a).toBeCloseTo(b.a, 1);

  await page.keyboard.down('ArrowRight');
  await expect.poll(async () => (await vehicle(page))!.a - b.a).toBeGreaterThan(0.4);
  await page.keyboard.up('ArrowRight');

  // On into the vehicle, then back to the overhead camera.
  await page.keyboard.press('v');
  await expect(btn).toHaveAttribute('data-view', 'seat');
  await expect.poll(() => page.evaluate(() => (window as any).__mivtza.renderer.seats[0].inside)).toBe(1);
  await page.keyboard.press('v');
  await expect(btn).toHaveAttribute('data-view', 'top');
  await expect.poll(() => seat(page)).toBe(0);
  await expect(page.locator('.sight')).toBeHidden();
  // Sound unlocked with the first click: effects are ready and the jeep's engine runs.
  await expect.poll(() => page.evaluate(() => (window as any).__mivtza.audio.status.motors.some((m: string) => m[0] === 'v')), { timeout: 20000 }).toBe(true);
  expect(errors).toEqual([]);
});
