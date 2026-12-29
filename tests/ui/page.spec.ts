import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// The first screen, and what every page of the site must have.

const RULES = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'];
const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(RULES).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target)}`);

async function open(page: Page) {
  await page.route('https://api.open-meteo.com/**', (r) =>
    r.fulfill({ json: { current: { temperature_2m: 7.4, weather_code: 61, wind_speed_10m: 18, cloud_cover: 90 } } }));
  await page.goto('/');
  await expect(page.locator('#cities .city')).toHaveCount(5);
}

for (const [device, viewport] of [['a laptop', { width: 1440, height: 900 }], ['a phone', { width: 390, height: 844 }]] as const) {
  test.describe(`On ${device}`, () => {
    test.use({ viewport });

    // Was: eight bullets of explanation came first; on a phone the cities fell below the fold.
    test('all five cities are in view at once', async ({ page }) => {
      await open(page);
      for (const city of await page.locator('#cities .city').all()) await expect(city).toBeInViewport({ ratio: 1 });
    });

    test('axe finds nothing in the menu, its help and the game, best practice included', async ({ page }) => {
      await open(page);
      expect(await violations(page), 'menu').toEqual([]);
      await page.getByText('How to play').click();
      expect(await violations(page), 'help').toEqual([]);
      await page.locator('#cities .city', { hasText: 'Gent' }).click();
      await expect(page.locator('.tutorial')).toBeVisible();
      expect(await violations(page), 'game').toEqual([]);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Uptime City');
      await expect(page.getByRole('main')).toHaveCount(1);
    });
  });
}

test('"How to play" opens the seven tips from the keyboard', async ({ page }) => {
  await open(page);
  await expect(page.locator('.howto li').first()).toBeHidden();
  await page.locator('.help summary').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.howto li')).toHaveCount(7);
  await expect(page.locator('.howto li').last()).toBeVisible();
});

test('the menu links to the other apps', async ({ page }) => {
  await open(page);
  await expect(page.locator('#menu').getByRole('link', { name: 'More apps' })).toHaveAttribute('href', 'https://apps.julietous.workers.dev/');
});

test('the head names the page, its colour and its icons', async ({ page, request }) => {
  await open(page);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://uptimecity.julietous.workers.dev/');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#fdf3dc');
  await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute('content', /\S/);
  const icon = await request.get((await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'))!);
  expect(icon.headers()['content-type']).toBe('image/png');
});

// Was: every unknown address answered 200 with the game itself.
test('an unknown address answers 404 with a page of its own', async ({ page }) => {
  const res = (await page.goto('/no/such/street'))!;
  expect(res.status()).toBe(404);
  expect(res.headers()['x-content-type-options']).toBe('nosniff');
  expect(res.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.getByRole('link', { name: 'Back to the city' }).click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('files that are not part of the site are not served', async ({ request }) => {
  for (const f of ['/CLAUDE.md', '/README.md', '/package.json', '/wrangler.jsonc', '/playwright.config.ts', '/tests/ui/page.spec.ts', '/_headers']) {
    expect((await request.get(f)).status(), f).toBe(404);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the page says what it needs', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.noscript')).toBeVisible();
  });
});
