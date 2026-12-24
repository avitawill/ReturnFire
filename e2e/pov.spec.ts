import { expect, test, type Page } from '@playwright/test';
import { boot, vehicle } from './helpers';

const seat = (page: Page) => page.evaluate(() => (window as any).__mivtza.renderer.seats[0].blend as number);

test('seat view: switch, steer relative to the vehicle, reverse, and switch back', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await boot(page, '?seed=3&quality=low&map=twoShores');
  await page.click('[data-vehicle=jeep]');
  await expect.poll(async () => (await vehicle(page))?.type).toBe('jeep');
  const btn = page.locator('.layer[data-side="0"] [data-action=view]');
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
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
  await page.screenshot({ path: info.outputPath('seat.png') });

  const b = (await vehicle(page))!;
  await page.keyboard.down('ArrowDown');
  await expect.poll(async () => (await vehicle(page))!.y - b.y).toBeLessThan(-15);
  await page.keyboard.up('ArrowDown');
  expect((await vehicle(page))!.a).toBeCloseTo(b.a, 1);

  await page.keyboard.down('ArrowRight');
  await expect.poll(async () => (await vehicle(page))!.a - b.a).toBeGreaterThan(0.4);
  await page.keyboard.up('ArrowRight');

  await page.keyboard.press('v');
  await expect.poll(() => seat(page)).toBe(0);
  await expect(page.locator('.sight')).toBeHidden();
  expect(errors).toEqual([]);
});
