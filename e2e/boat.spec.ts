import { expect, test } from '@playwright/test';
import { boot, vehicle } from './helpers';

test('missile boat: launch from the dock, sail, fire missiles, dock again', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await boot(page, '?seed=3&quality=low&map=twoShores');
  await page.screenshot({ path: info.outputPath('bay.png') });
  await page.click('[data-vehicle=boat]');
  await expect.poll(async () => (await vehicle(page))?.type).toBe('boat');
  const dock = await page.evaluate(() => {
    const sd = (window as any).__mivtza.state.sides[0];
    return { x: sd.dockX as number, y: sd.dockY as number };
  });
  const v0 = (await vehicle(page))!;
  expect([v0.x, v0.y]).toEqual([dock.x, dock.y]);

  await page.keyboard.down('ArrowDown');
  await expect.poll(async () => (await vehicle(page))!.y - dock.y).toBeGreaterThan(80);
  await page.keyboard.up('ArrowDown');

  const missiles = () => page.evaluate(() => (window as any).__mivtza.state.sides[0].vehicle.mines as number);
  const before = await missiles();
  await page.keyboard.down('KeyM');
  await expect.poll(missiles).toBeLessThan(before);
  await page.keyboard.up('KeyM');
  await page.screenshot({ path: info.outputPath('missile.png') });

  // Back onto the berth.
  await page.keyboard.down('ArrowUp');
  await expect.poll(() => vehicle(page), { timeout: 20_000 }).toBeNull();
  await page.keyboard.up('ArrowUp');
  await expect(page.locator('[data-vehicle=boat]')).toBeVisible();
  expect(errors).toEqual([]);
});
