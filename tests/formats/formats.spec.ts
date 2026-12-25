// The Mayor's office and the city fit the most used phones, tablets and desktop screens (see formats.ts).
import { test, expect, type Page } from '@playwright/test';
import { FORMATS, expectFits, watchErrors } from './formats';

async function fakeWeather(page: Page) {
  await page.route('https://api.open-meteo.com/**', r =>
    r.fulfill({ json: { current: { temperature_2m: 7.4, weather_code: 61, wind_speed_10m: 18, cloud_cover: 90 } } }));
}

for (const f of FORMATS) {
  test.describe(f.name, () => {
    test.use(f.use);

    test("Mayor's office, city board, HUD, city status and market fit the screen", async ({ page }) => {
      const errors = watchErrors(page);
      await fakeWeather(page);
      await page.goto('/');
      await expect(page.locator('#build-list .bcard').first()).toBeAttached();
      await expect(page.locator('#cities .city')).toHaveCount(5);
      await expect(page.locator('#menu')).toBeVisible();
      await expectFits(page, f.touch, "Mayor's office");

      await page.locator('#menu').evaluate((m: HTMLElement) => { m.hidden = true; });
      await expect(page.locator('#s-cash')).toBeVisible();
      await expectFits(page, f.touch, 'city');

      await page.locator('#citybar').click();
      await expect(page.locator('#status')).toBeVisible();
      await expectFits(page, f.touch, 'city status');
      await page.locator('#st-close').click();

      await page.locator('#tabs [data-tab="market"]').click();
      await expect(page.locator('.mrow .nm')).toHaveCount(9);
      await expectFits(page, f.touch, 'market tab');
      expect(errors).toEqual([]);
    });
  });
}
