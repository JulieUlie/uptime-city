// Performance chapter: the city must stay smooth on a laptop, a phone and a TV browser without anyone testing by hand.
// Each test starts Antwerpen (the busiest map), lets the picture atlas fill, then counts frames for 4 seconds.
// Limits are deliberately below what a real device gets: the test browser has no graphics card.
import { test, expect, devices, type Page } from '@playwright/test';

const TV_UA = 'Mozilla/5.0 (Linux; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/85.0 TV Safari/537.36';
const DEVICES = [
  { name: 'laptop 1366x768', use: { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 }, minFps: 20 },
  { name: 'phone (Pixel 7)', use: (({ defaultBrowserType, ...u }) => u)(devices['Pixel 7']), minFps: 15 },
  { name: 'TV browser 1080p', use: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, userAgent: TV_UA }, minFps: 15, level: 0 },
];

async function fps(page: Page) {
  return page.evaluate(async () => {
    let n = 0; const t0 = performance.now();
    await new Promise<void>((r) => { const f = () => { n++; if (performance.now() - t0 < 4000) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); });
    return n / ((performance.now() - t0) / 1000);
  });
}

test.describe.configure({ mode: 'serial' });
for (const d of DEVICES) {
  test.describe(d.name, () => {
    test.use(d.use);
    test(`runs Antwerpen smoothly (at least ${d.minFps} fps)`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://api.open-meteo.com/**', (r) => r.fulfill({ json: { current: { temperature_2m: 12, weather_code: 1, wind_speed_10m: 10, cloud_cover: 20 } } }));
      await page.addInitScript(() => localStorage.setItem('uptime-city-seen', '1'));
      await page.goto('/');
      await page.evaluate(async () => { const G = await import('/js/game.js'); G.wipe('antwerpen'); G.S.hour = 12; });
      await page.waitForTimeout(8000);
      const level = await page.evaluate(async () => (await import('/js/render.js')).Q.level);
      if (d.level != null) expect(level, 'TV browsers start on the lightest setting').toBe(d.level);
      const f = await fps(page);
      console.log(`${d.name}: ${f.toFixed(1)} fps at graphics level ${level}`);
      expect(f).toBeGreaterThanOrEqual(d.minFps);
      expect(errors).toEqual([]);
    });
  });
}
