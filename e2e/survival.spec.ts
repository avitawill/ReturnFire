import { expect, test, type Page } from '@playwright/test';
import { boot, vehicle } from './helpers';

const sv = (page: Page) => page.evaluate(() => ({ ...(window as any).__mivtza.state.survival }));

test('survival: menu, shop purchase and Armageddon', async ({ page }, info) => {
  await boot(page, '?menu&seed=3&quality=low');
  await page.click('[data-action=survival]');
  await page.click('[data-vehicle=tank]');
  await expect.poll(async () => (await vehicle(page))?.type).toBe('tank');
  await expect(page.locator('.sv-info')).toBeVisible();

  // Buy an FPV drone from the shop: credits go down, stock goes up.
  const before = await sv(page);
  await page.click('[data-action=shop]');
  await expect(page.locator('.sv-shop')).toBeVisible();
  await page.screenshot({ path: info.outputPath('shop.png') });
  await page.click('.sv-shop [data-item=fpv]');
  await expect.poll(async () => (await sv(page)).credits).toBe(before.credits - 15);
  await page.click('[data-action=shop]');

  // Start the wave, then wipe it out.
  await page.evaluate(() => {
    const s = (window as any).__mivtza.state.survival;
    s.timer = 0.1;
    s.nukes = 1;
  });
  await expect.poll(async () => (await sv(page)).phase).toBe('fight');
  await expect.poll(() => page.evaluate(() => (window as any).__mivtza.state.units.filter((u: any) => u.side === 1).length), { timeout: 20000 }).toBeGreaterThan(1);
  await page.click('[data-action=useNuke]');
  await expect.poll(async () => (await sv(page)).nukes).toBe(0);
  const kills = (await sv(page)).kills;
  expect(kills).toBeGreaterThan(1);
  await page.screenshot({ path: info.outputPath('after-nuke.png') });
});
