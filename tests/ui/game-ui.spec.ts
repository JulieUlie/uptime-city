import { test as base, expect, Page, Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** The real weather is faked: 7.4 °C and rain (WMO code 61) in every city. */
async function fakeWeather(page: Page, { down = false } = {}) {
  await page.route('https://api.open-meteo.com/**', (r) =>
    down ? r.abort('internetdisconnected') : r.fulfill({ json: { current: { temperature_2m: 7.4, weather_code: 61, wind_speed_10m: 18, cloud_cover: 90 } } }));
}

const menu = (page: Page) => page.locator('#menu');
const hud = (page: Page, id: string) => page.locator(`#s-${id}`);
/** The game is ready once its build list is drawn (the last step of start-up). */
async function ready(page: Page) {
  await expect(page.locator('#build-list .bcard').first()).toBeVisible();
  await expect(page.locator('#cities .city')).toHaveCount(5);
}
const closeMenu = (page: Page) => page.locator('#menu').evaluate((m: HTMLElement) => { m.hidden = true; });

const test = base.extend<{ city: Page }>({
  // the game, loaded with the weather faked and the first-visit menu out of the way
  city: async ({ page }, use) => {
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);
    await closeMenu(page);
    await use(page);
  },
});

test.describe('First visit', () => {
  test("opens the Mayor's office with the five cities to pick from @mobile", async ({ page }) => {
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);

    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole('heading', { name: 'Uptime City' })).toBeVisible();
    await expect(page.locator('#cities .city')).toHaveCount(5);
    await expect(page.locator('#cities')).toContainText('Antwerpen');
    await expect(page.locator('#cities')).toContainText('Nahr al-Tamr');
  });

  test('picking a city starts it there', async ({ page }) => {
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);

    await page.locator('#cities .city', { hasText: 'Gent' }).click();

    await expect(menu(page)).toBeHidden();
    await expect(hud(page, 'city')).toHaveText('Gent');
  });

  // Regression test: until 17 Nov 2026 the starting houses counted as "already built", so even a
  // first-time visitor was warned "Your current city will be lost".
  test('a brand-new visitor is not warned about losing a city', async ({ page }) => {
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);
    let warned = false;
    page.on('dialog', async (d) => { warned = true; await d.accept(); });

    await page.locator('#cities .city', { hasText: 'Gent' }).click();
    await expect(menu(page)).toBeHidden();

    expect(warned).toBe(false);
  });
});

test.describe('HUD', () => {
  test('shows money, residents, power and the clock @mobile', async ({ city: page }) => {
    await expect(hud(page, 'cash')).toHaveText(/^€[\d,.]+$/);
    await expect(hud(page, 'time')).toHaveText(/^Day \d+ · \d\d:00$/);
    await expect(hud(page, 'power')).toHaveText(/^[+-]?\d+$/);
    await expect(hud(page, 'compute')).toHaveText(/^\d+\/\d+$/);
  });

  test('shows the live weather from Open-Meteo for the city on the board', async ({ city: page }) => {
    const badge = page.locator('#weather');

    await expect(badge).toContainText('Live · Antwerpen');
    await expect(badge).toContainText('Rain · 7°C');
    await expect(badge).toHaveAttribute('title', /Real weather in Antwerpen right now \(wind 18 km\/h\)/);
  });

  test('says "Weather offline" when the weather service cannot be reached', async ({ page }) => {
    await fakeWeather(page, { down: true });
    await page.goto('/');

    await expect(page.locator('#weather')).toContainText('Weather offline');
    await expect(page.locator('#weather')).toHaveAttribute('title', 'Could not reach the weather service.');
  });

  test('time moves on while playing, and Space pauses it', async ({ city: page }) => {
    await page.locator('[data-speed="8"]').click(); // super fast
    const t0 = await hud(page, 'time').textContent();
    await expect(hud(page, 'time')).not.toHaveText(t0!, { timeout: 5000 });

    await page.keyboard.press('Space');
    await expect(page.locator('[data-speed="0"]')).toHaveClass(/\bon\b/);
    const paused = await hud(page, 'time').textContent();
    await page.waitForTimeout(1200);
    await expect(hud(page, 'time')).toHaveText(paused!);
  });
});

test.describe('Building and panels', () => {
  test('the build list shows prices, and locked buildings say what unlocks them', async ({ city: page }) => {
    const gable = page.locator('#build-list [data-b="gable"]');
    await expect(gable).toContainText('Gable House');
    await expect(gable).toContainText('120');

    await expect(page.locator('#build-list .bcard.locked').first()).toContainText(/🔒 \d+ residents/);
  });

  test('picking a building selects it as the tool, Escape cancels', async ({ city: page }) => {
    await page.locator('#build-list [data-b="gable"]').click();
    await expect(page.locator('#build-list [data-b="gable"]')).toHaveClass(/\bon\b/);
    await expect(page.locator('#city')).toHaveClass(/placing/);

    await page.keyboard.press('Escape');
    await expect(page.locator('#city')).not.toHaveClass(/placing/);
  });

  test('the side panel switches between its six tabs', async ({ city: page }) => {
    for (const tab of ['finance', 'craft', 'market', 'integrations', 'automate', 'disasters']) {
      await page.locator(`#tabs [data-tab="${tab}"]`).click();
      await expect(page.locator(`#tabs [data-tab="${tab}"]`)).toHaveClass(/\bon\b/);
      await expect(page.locator('#tab-body')).not.toBeEmpty();
    }
  });

  test('B toggles the demolish tool', async ({ city: page }) => {
    await page.keyboard.press('b');
    await expect(page.locator('#tool-bulldoze')).toHaveClass(/\bon\b/);
    await page.keyboard.press('b');
    await expect(page.locator('#tool-bulldoze')).not.toHaveClass(/\bon\b/);
  });
});

test.describe('Saving', () => {
  test('"Save" in the menu confirms, and the city comes back after a reload', async ({ city: page }) => {
    await page.getByRole('button', { name: 'Menu' }).click();
    page.once('dialog', (d) => d.accept());
    await page.locator('#cities .city', { hasText: 'Brussel' }).click();
    await expect(hud(page, 'city')).toHaveText('Brussel');

    await page.locator('#btn-menu').click();
    await page.locator('#m-save').click();
    await expect(page.locator('#toasts')).toContainText('Saved!');
    await page.reload();

    await expect(hud(page, 'city')).toHaveText('Brussel');
  });
});

test.describe('Accessibility', () => {
  // Regression tests: until 17 Nov 2026 the secondary text (#8a7b6c) and the green Continue button
  // were under the 4.5:1 contrast of WCAG AA.
  test('the menu has no detectable WCAG violations', async ({ page }) => {
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);
    await expect(menu(page)).toBeVisible();

    const results = await new AxeBuilder({ page }).include('#menu').withTags(['wcag2a', 'wcag2aa']).analyze();

    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}× ${v.help}`)).toEqual([]);
  });

  test('the HUD has no detectable WCAG violations', async ({ city: page }) => {
    const results = await new AxeBuilder({ page }).include('.hud').withTags(['wcag2a', 'wcag2aa']).analyze();

    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}× ${v.help}`)).toEqual([]);
  });
});

// ---------- v11 (23 Nov 2026): regression tests for the refinements ----------

test.describe('The menu as a dialog', () => {
  test('opens as a named dialog with focus inside, and Escape gives focus back to the menu button', async ({ city: page }) => {
    const menuButton = page.getByRole('button', { name: 'Menu' });
    await menuButton.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Uptime City' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  // Regression test: until v11 the menu was centred with place-items: center and could not scroll, so on
  // a short (landscape) screen its title and its buttons were cut off with no way to reach them.
  test('on a short screen the whole menu can be scrolled into reach', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 420 });
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);

    const top = await page.locator('#menu-title').evaluate((h) => h.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
    await page.locator('#m-close').scrollIntoViewIfNeeded();
    await page.locator('#m-close').click();

    await expect(menu(page)).toBeHidden();
  });

  test('game shortcuts do nothing while the menu is open', async ({ city: page }) => {
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.keyboard.press('b');
    await expect(page.locator('#tool-bulldoze')).not.toHaveClass(/\bon\b/);
  });
});

test.describe('Keyboard and screen readers', () => {
  test('the icon-only buttons have names, and the speed buttons say which one is pressed', async ({ city: page }) => {
    for (const name of ['Menu', 'Pause', 'Normal speed', 'Fast', 'Super fast', 'Photo mode', 'Fit the board to the screen', 'Follow a citizen']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(1);
    }
    await expect(page.getByRole('button', { name: 'Normal speed' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Fast', exact: true }).click();

    await expect(page.getByRole('button', { name: 'Fast', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Normal speed' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('the city log toggle says whether it shows or hides the log', async ({ city: page }) => {
    const toggle = page.locator('#console-toggle');
    await expect(toggle).toHaveAccessibleName('Show the city log');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await toggle.click();

    await expect(toggle).toHaveAccessibleName('Hide the city log');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  // Regression test: until v11 Ctrl+P (print) also switched photo mode on, and Ctrl+F (find) refitted the board.
  test('browser shortcuts with Ctrl do not trigger game shortcuts', async ({ city: page }) => {
    const photoButton = page.getByRole('button', { name: 'Photo mode' });
    await expect(photoButton).toHaveAttribute('aria-pressed', 'true'); // photo mode is on by default

    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true })));
    await expect(photoButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveClass(/\bphoto\b/);

    await page.keyboard.press('p');
    await expect(photoButton).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('body')).not.toHaveClass(/\bphoto\b/);
  });

  // Regression test: until v11 the market prices, ledger amounts and the red buttons (buying a disaster,
  // Demolish while on) used the plain red and green of the board: 3:1 to 3.6:1 against their background.
  test('the six side panels and the build list have no detectable WCAG violations', async ({ city: page }) => {
    const build = await new AxeBuilder({ page }).include('#build').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(build.violations.map((v) => `build ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    for (const tab of ['market', 'automate', 'craft', 'integrations', 'disasters', 'finance']) {
      await page.locator(`#tabs [data-tab="${tab}"]`).click();
      await expect(page.locator('#tab-body')).toHaveAttribute('data-tab', tab);
      await expect(page.locator('#panel')).not.toHaveClass(/\bclosed\b/);
      const results = await new AxeBuilder({ page }).include('#panel').withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(results.violations.map((v) => `${tab} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    }
  });

  test('with reduced motion the live weather dot does not keep blinking', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await fakeWeather(page);
    await page.goto('/');
    await ready(page);

    await expect(page.locator('#weather .live-dot')).toHaveCSS('animation-iteration-count', '1');
  });
});

test.describe('Market', () => {
  // Regression test: until v11 the resource names were squeezed next to the chart and cut to "Sili…", "Cop…".
  test('every resource name is shown in full @mobile', async ({ city: page }) => {
    await page.locator('#tabs [data-tab="market"]').click();
    const names = page.locator('.mrow .nm');
    await expect(names).toHaveCount(9);

    const cut = await names.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
    expect(cut).toEqual([]);
  });
});

test.describe('Fixes', () => {
  // Regression test: until v11 "Save" in the menu wrote the save twice (once for the text, once for the colour).
  test('"Save" writes the city once', async ({ city: page }) => {
    await page.getByRole('button', { name: 'Pause' }).click(); // no autosave in between
    await page.evaluate(() => {
      const w = window as any; w.__saves = 0;
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) { if (k === 'uptime-city-save-v1') w.__saves++; return orig.call(this, k, v); };
    });
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.locator('#m-save').click();

    await expect(page.locator('#toasts')).toContainText('Saved!');
    expect(await page.evaluate(() => (window as any).__saves)).toBe(1);
  });

  // Regression test: until v11 a slow weather answer for the old city, arriving after the player had
  // switched cities, painted the old city's weather (and kept refreshing the old city every 10 minutes).
  test('a late weather answer for the previous city does not overwrite the new one', async ({ page }) => {
    // Antwerpen's answer is held back (the route is only answered later); Gent answers snow at once
    let antwerpen: Route | undefined;
    await page.route('https://api.open-meteo.com/**', (r) => {
      if (new URL(r.request().url()).searchParams.get('latitude') === '51.2194') { antwerpen = r; return; }
      return r.fulfill({ json: { current: { temperature_2m: -2, weather_code: 71, wind_speed_10m: 5, cloud_cover: 100 } } });
    });
    await page.goto('/');
    await ready(page);
    await expect.poll(() => !!antwerpen).toBe(true);

    await page.locator('#cities .city', { hasText: 'Gent' }).click();
    await expect(page.locator('#weather')).toContainText('Snow · -2°C');
    await antwerpen!.fulfill({ json: { current: { temperature_2m: 9, weather_code: 61, wind_speed_10m: 10, cloud_cover: 90 } } });
    await page.waitForTimeout(500);

    await expect(page.locator('#weather')).toContainText('Live · Gent');
    await expect(page.locator('#weather')).toContainText('Snow · -2°C');
  });

  // Regression test: until v11 the badge said "Weather offline" while the first answer was still on its way.
  test('while the weather is on its way the badge says Loading, not offline', async ({ page }) => {
    let pending: Route | undefined;
    await page.route('https://api.open-meteo.com/**', (r) => { pending = r; });
    await page.goto('/');
    await ready(page);

    await expect(page.locator('#weather')).toContainText('Loading…');
    await expect(page.locator('#weather')).not.toContainText('offline');

    await expect.poll(() => !!pending).toBe(true);
    await pending!.fulfill({ json: { current: { temperature_2m: 7.4, weather_code: 61, wind_speed_10m: 18, cloud_cover: 90 } } });
    await expect(page.locator('#weather')).toContainText('Rain · 7°C');
  });
});

test.describe('Water, traffic and camera (v17)', () => {
  const render = (page: Page) => page.evaluate(() => import('/js/render.js').then(() => true));

  // Ferries sail between their real landing stages and wait for each other; boats queue: no two hulls ever overlap.
  test('in Antwerpen the ferries call at Steenplein and Sint-Anna and no two vessels ever overlap', async ({ city: page }) => {
    await render(page);
    const docks = await page.evaluate(async () => { const R: any = await import('/js/render.js'); return R.sim.water().docks.map((d: any) => d.name); });
    expect(docks).toEqual(expect.arrayContaining(['Steenplein', 'Sint-Anna']));
    await page.getByRole('button', { name: 'Super fast' }).click();
    const worst = await page.evaluate(async () => {
      const R: any = await import('/js/render.js'); let n = 0;
      for (let k = 0; k < 40; k++) { await new Promise((r) => setTimeout(r, 200)); n = Math.max(n, R.sim.waterOverlaps()); }
      return n;
    });
    expect(worst).toBe(0);
  });

  // Regression test: a ferry that waits for the other must never wait for ever (each needed the other's berth).
  test('every ferry in Antwerpen keeps sailing from stage to stage', async ({ city: page }) => {
    await render(page);
    await page.getByRole('button', { name: 'Super fast' }).click();
    const legs = () => page.evaluate(async () => { const R: any = await import('/js/render.js'); return R.sim.water().ferries.map((f: any) => f.leg); });
    const start = await legs();
    expect(start.length).toBe(2);
    const moved = start.map(() => false);
    await expect.poll(async () => { (await legs()).forEach((l: number, i: number) => { if (l !== start[i]) moved[i] = true; }); return moved; }, { timeout: 40_000 }).toEqual([true, true]);
  });

  test('houses drawn by day light their windows after dark', async ({ city: page }) => {
    // count warm lamplight pixels in the same view, first by day and then at 23:00 (the pictures of the houses are cached)
    const { day, night } = await page.evaluate(async () => {
      const R = await import('/js/render.js'), G = await import('/js/game.js');
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const warm = () => {
        const c = document.querySelector('canvas') as HTMLCanvasElement, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] > 170 && d[i + 2] > 80 && d[i + 2] < 180) n++;
        return n / (d.length / 4);
      };
      R.sim.speed = 0; G.S.hour = 12; R.cancelFit();
      const q = R.toScreen(16, 20); R.cam.x = -q.x; R.cam.y = -q.y; R.cam.z = 1.6;
      await wait(3000); const day = warm();
      // the pictures are replaced a few per frame, so a slow machine needs longer; the clock is held at 23:00 meanwhile
      let night = 0;
      for (let k = 0; k < 40 && night <= 0.012; k++) { G.S.hour = 23; await wait(1000); night = warm(); }
      return { day, night };
    });
    expect(day).toBeLessThan(0.001);
    expect(night).toBeGreaterThan(0.012);
  });

  // Regression test: until v17 the pedals' angle was time x speed, so it raced whenever a cyclist sped up or
  // braked (and turned backwards). Now it is integrated per frame: it only moves on, at a rider's cadence.
  test('cyclists pedal at a steady, realistic cadence', async ({ city: page }) => {
    await render(page);
    const riders = await page.evaluate(async () => {
      const R: any = await import('/js/render.js');
      // Each rider is followed as itself, not by its place in the list: that shifts when a cyclist comes or goes.
      const seen = new Map<any, { t: number; ca: number }[]>();
      const sample = () => { for (const t of R.taxis) if (t.kind === 'bike' && t.ca != null) seen.set(t, [...(seen.get(t) ?? []), { t: performance.now(), ca: t.ca }]); };
      const until = performance.now() + 25_000; // a cyclist who stays in the street for 2 seconds
      const long = () => [...seen.values()].filter((l) => l[l.length - 1].t - l[0].t >= 2000);
      while (performance.now() < until && !long().length) { await new Promise((r) => setTimeout(r, 250)); sample(); }
      // the angle moves on once per drawn frame, so the pace is taken over the whole ride, not between two samples
      return long().map((l) => ({
        smallest: Math.min(...l.slice(1).map((p, k) => p.ca - l[k].ca)),
        pace: (l[l.length - 1].ca - l[0].ca) / ((l[l.length - 1].t - l[0].t) / 1000),
      }));
    });
    expect(riders.length).toBeGreaterThan(0);
    // never backwards, never faster than about 80 rpm (8.4 rad/s)
    for (const r of riders) { expect(r.smallest).toBeGreaterThanOrEqual(0); expect(r.pace).toBeLessThan(8.5); }
  });

  test('C follows a citizen with the camera, and Stop ends it', async ({ city: page }) => {
    // a fixed graphics level: on "Auto" a slow machine can step down in the middle of this test, which starts the
    // traffic afresh and so ends the following by itself
    await page.goto('/?gfx=1');
    await ready(page);
    await closeMenu(page);
    await render(page);
    await page.waitForTimeout(1500);
    await page.keyboard.press('c');
    await expect(page.locator('#follow-badge')).toBeVisible();
    await expect(page.locator('#follow-who')).toContainText('Following');
    await expect(page.getByRole('button', { name: 'Follow a citizen' })).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#follow-stop').click();
    await expect(page.locator('#follow-badge')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Follow a citizen' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('the side zoom buttons and remote keys zoom without a scroll wheel (TV)', async ({ city: page }) => {
    const z = () => page.evaluate(async () => (await import('/js/render.js')).cam.z);
    const z0 = await z();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    // the zoom glides to its goal (v20), so wait until it has arrived
    await expect.poll(z).toBeGreaterThan(z0 * 1.24);
    const z1 = await z();
    await page.locator('body').focus(); await page.keyboard.press('PageDown');
    await expect.poll(z).toBeLessThan(z1);
  });

  test('the scroll wheel zooms in further than before (up to 6x)', async ({ city: page }) => {
    const box = (await page.locator('#cv, canvas').first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let k = 0; k < 40; k++) await page.mouse.wheel(0, -100);
    const z = () => page.evaluate(async () => { const R: any = await import('/js/render.js'); return R.cam.z; });
    await expect.poll(z).toBeGreaterThan(5);
    expect(await z()).toBeLessThanOrEqual(6);
  });
});

// Regression tests (v18, 21 Dec 2026): the zoom buttons sat at mid-height on the right edge, over the tab rail on a
// 1280×720 or 1366×768 laptop, over the open side panel on every screen, and on the dialog's layer above the Mayor's
// office; and once the numbers grew, "Jobs" scrolled out of the HUD on a 1280 or 1366 px laptop.
test.describe('HUD and zoom buttons on laptop screens (v18)', () => {
  for (const [width, height] of [[1280, 720], [1366, 641], [1536, 737]]) {
    test.describe(`${width}×${height}`, () => {
      test.use({ viewport: { width, height } });

      test('the zoom buttons cover no tab, panel or log, and stay under the menu', async ({ city: page }) => {
        const covered = () => page.evaluate(() => {
          const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          const zoom = ['#btn-zoom-in', '#btn-zoom-out'].map(s => document.querySelector(s)!.getBoundingClientRect());
          return Array.from(document.querySelectorAll('#tabs button, #panel:not(.closed), #console, .hud, .build'))
            .filter(e => zoom.some(z => hit(z, e.getBoundingClientRect())))
            .map(e => e.id || e.className || e.textContent!.trim());
        });
        await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
        expect(await covered(), 'panel shut, log shut').toEqual([]);

        await page.locator('#tabs [data-tab="market"]').click();
        await expect(page.locator('#panel')).not.toHaveClass(/closed/);
        expect(await covered(), 'panel open').toEqual([]);

        await page.getByRole('button', { name: 'Show the city log' }).click();
        await expect(page.locator('#console')).not.toHaveClass(/collapsed/);
        expect(await covered(), 'panel and log open').toEqual([]);

        await page.locator('#panel-close').click();
        await expect(page.locator('#panel')).toHaveClass(/closed/);
        expect(await covered(), 'log open').toEqual([]);

        // with the Mayor's office open its backdrop is on top: a click there cannot reach the zoom button
        await page.getByRole('button', { name: 'Menu' }).click();
        await expect(menu(page)).toBeVisible();
        const box = (await page.locator('#btn-zoom-in').boundingBox())!;
        const reachable = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('#btn-zoom-in'),
          [box.x + box.width / 2, box.y + box.height / 2]);
        expect(reachable).toBe(false);
      });

      test('all six numbers stay in view as the city grows', async ({ city: page }) => {
        // fills the HUD with a young and a big city's numbers and reports any stat that is not fully in view
        const hidden = (values: Record<string, string>) => page.evaluate(async (values) => {
          const UI: any = await import('/js/ui.js');
          for (const [id, text] of Object.entries(values)) document.getElementById(id)!.textContent = text;
          UI.fitHud();
          const box = document.querySelector('.stats')!.getBoundingClientRect();
          return Array.from(document.querySelectorAll('.stats .stat'))
            .filter(s => { const r = s.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1; })
            .map(s => s.getAttribute('title'));
        }, values);
        expect(await hidden({}), 'a new city').toEqual([]);
        expect(await hidden({ 's-cash': '€45,000', 's-pop': '2,345', 's-power': '+64', 's-compute': '12/20', 's-jobs': '820/960', 's-time': 'Day 45 · 23:00' }), 'a growing city').toEqual([]);
        expect(await hidden({ 's-cash': '€123,456', 's-pop': '12,345', 's-power': '+120', 's-compute': '24/40', 's-jobs': '1234/1500', 's-time': 'Day 123 · 23:00' }), 'a big city').toEqual([]);
      });
    });
  }

  // the valley's words are longer ("Daag", IM Fell English), and the HUD was measured before they were in place
  test.describe('Friedensdaal at 1280×720', () => {
    test.use({ viewport: { width: 1280, height: 720 } });

    test('all six numbers stay in view in Friedensdaal too', async ({ city: page }) => {
      page.on('dialog', d => d.accept());
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.locator('#cities .city', { hasText: 'Friedensdaal' }).click();
      await expect(page.locator('body')).toHaveClass(/amish/);
      await expect(page.locator('#s-time')).toHaveText(/^Daag /);
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => page.evaluate(() => { const s = document.querySelector('.stats')!; return s.scrollWidth - s.clientWidth; })).toBeLessThanOrEqual(1);
    });
  });
});

// v20 (23 Dec 2026): ambient sound with a mute button, and small life in the city
test.describe('Sound (v20)', () => {
  const volume = (page: Page) => page.evaluate(async () => { const R: any = await import('/js/render.js'); return R.audioBus()?.master.gain.value ?? null; });
  const mute = (page: Page) => page.getByRole('button', { name: 'Mute all sound' });

  test('nothing plays before the first click, and M and the button mute everything', async ({ city: page }) => {
    expect(await volume(page)).toBeNull();
    await page.mouse.click(700, 700);
    await expect.poll(() => volume(page)).toBeGreaterThan(0.3);

    await page.keyboard.press('m');
    await expect(mute(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => volume(page)).toBeLessThan(0.001);

    await mute(page).click();
    await expect(mute(page)).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => volume(page)).toBeGreaterThan(0.3);
  });

  test('stays muted after a reload', async ({ city: page }) => {
    await page.keyboard.press('m');
    await page.reload();
    await ready(page);
    await expect(mute(page)).toHaveAttribute('aria-pressed', 'true');
    await closeMenu(page);
    await page.mouse.click(700, 700);
    expect(await volume(page)).toBeLessThan(0.001);
  });

  test('M typed in a text field does not mute', async ({ city: page }) => {
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'typing'; i.style.cssText = 'position:fixed;top:0;left:0;z-index:99'; document.body.append(i); i.focus(); });
    await page.keyboard.press('m');
    await expect(page.locator('#typing')).toHaveValue('m');
    await expect(mute(page)).toHaveAttribute('aria-pressed', 'false');
  });

  test('the city sounds closer when zoomed in', async ({ city: page }) => {
    const near = () => page.evaluate(async () => { const s = '/js/sound.js'; return (await import(s)).level.near; });
    await page.mouse.click(700, 700);
    await expect.poll(near).toBeLessThan(0.05);
    for (let k = 0; k < 8; k++) await page.keyboard.press('+');
    await expect.poll(near).toBeGreaterThan(0.5);
  });

  test('the mute button is in reach on a phone too @mobile', async ({ city: page }) => {
    await expect(mute(page)).toBeInViewport();
  });
});

test.describe('Ambient life (v20)', () => {
  const clock = (page: Page) => page.evaluate(async () => { const R: any = await import('/js/render.js'); return R.sim.life().clock; });

  test('moves with the game and stands still when it is paused', async ({ city: page }) => {
    const a = await clock(page);
    await expect.poll(() => clock(page)).toBeGreaterThan(a);
    await page.getByRole('button', { name: 'Pause' }).click();
    const b = await clock(page); await page.waitForTimeout(400);
    expect(await clock(page)).toBe(b);
  });

  test('after zooming every picture is drawn sharp again', async ({ city: page }) => {
    await page.keyboard.press('+'); await page.keyboard.press('+');
    await page.waitForTimeout(600);
    await expect.poll(() => page.evaluate(async () => { const R: any = await import('/js/render.js'); const b = R.sim.bakeStats(); return b.baked > 100 && b.soft === 0; }), { timeout: 20_000 }).toBe(true);
  });

  test.describe('with reduced motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });
    test('stays away, and zooming jumps instead of gliding', async ({ city: page }) => {
      await page.waitForTimeout(500);
      expect(await clock(page)).toBe(0);
      const z = await page.evaluate(async () => { const R: any = await import('/js/render.js'); const a = R.cam.z; document.getElementById('btn-zoom-in')!.click(); return R.cam.z / a; });
      expect(z).toBeCloseTo(1.25, 2);
    });
  });
});

// v21 (25 Dec 2026): the bar with the uptime and the next goal, and the status page behind it
test.describe('City status (v21)', () => {
  const bar = (page: Page) => page.locator('#citybar');
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'City status' });
  /** Two wind turbines, a lamppost and a home; the lamppost then gets a firmware bug. Time stands still. */
  const withIncident = (page: Page) => page.evaluate(async () => {
    (document.querySelector('[data-speed="0"]') as HTMLElement).click();
    const G: any = await import('/js/game.js'), U: any = await import('/js/uptime.js'), N = G.S_GRID;
    G.S.cash = 9000; G.S.peakPop = 200; G.recompute();
    const at: number[] = [];
    for (const type of ['wind', 'wind', 'lamp', 'gable']) for (let i = N * 20; i < N * N; i++) if (G.isLot(i % N, (i / N) | 0) && !G.S.tiles[i]) { G.place(type, i % N, (i / N) | 0); at.push(i); break; }
    G.S.tiles[at[2]].incident = { id: 'bug', since: G.S.day * 24 + G.S.hour };
    U.openIncident(G.S, { id: 'bug', i: at[2], b: 'lamp' }); G.recompute();
    return at[2];
  });

  test('the bar shows the next goal and opens the status page; Escape gives focus back @mobile', async ({ city: page }) => {
    await expect(bar(page)).toContainText('Get one lamppost working');
    await bar(page).click();
    await expect(dialog(page)).toBeFocused();
    await expect(dialog(page)).toContainText('Nothing is running yet');
    await expect(dialog(page).locator('.st-svc')).toHaveCount(6);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(bar(page)).toBeFocused();
  });

  test('U opens and closes it, and Tab stays inside', async ({ city: page }) => {
    await page.keyboard.press('u');
    await expect(dialog(page)).toBeVisible();
    for (let k = 0; k < 6; k++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement!.closest('#status'))).toBe(true);
    await page.keyboard.press('u');
    await expect(dialog(page)).toBeHidden();
  });

  test('an incident is on the bar, Show brings the camera there and Patch fixes it', async ({ city: page }) => {
    const i = await withIncident(page);
    await expect(bar(page)).toContainText('1 down');
    await bar(page).click();
    await expect(dialog(page)).toContainText('Firmware bug');
    await dialog(page).getByRole('button', { name: 'Show' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('#inspector')).toContainText('5G Lamppost');
    const off = () => page.evaluate(async (i) => { const R: any = await import('/js/render.js'); const p = R.toScreen(i % 40 + 0.5, Math.floor(i / 40) + 0.5); return Math.hypot(p.x + R.cam.x, p.y + R.cam.y); }, i);
    await expect.poll(off).toBeLessThan(20);

    await page.keyboard.press('u');
    await dialog(page).getByRole('button', { name: /Patch for/ }).click();
    await expect(dialog(page)).toContainText('All systems running');
    await expect(dialog(page).locator('#st-history')).toContainText('fixed at once');
  });

  test('a reached goal is announced and the bar moves on to the next one', async ({ city: page }) => {
    await page.evaluate(async () => { const G: any = await import('/js/game.js'); G.D.covered.add(1); });
    await expect(page.locator('#toasts')).toContainText('Get one lamppost working: +€100');
    await expect(bar(page)).toContainText('House 50 residents');
  });

  test('the bar covers no panel, and the page and bar have no detectable WCAG violations', async ({ city: page }) => {
    await withIncident(page);
    const covers = () => page.evaluate(() => { const a = document.querySelector('#citybar')!.getBoundingClientRect();
      return ['.hud', '#build', '#panel', '#console', '.zoom-side'].filter((s) => { const b = document.querySelector(s)!.getBoundingClientRect(); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }); });
    expect(await covers(), 'panel shut').toEqual([]);
    await page.locator('#tabs [data-tab="market"]').click();
    await expect(page.locator('#panel')).not.toHaveClass(/closed/);
    expect(await covers(), 'panel open').toEqual([]);
    await bar(page).click();
    await expect(dialog(page)).toContainText('Firmware bug');
    for (const part of ['#citybar', '#status']) {
      const results = await new AxeBuilder({ page }).include(part).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    }
  });

  test('speaks Pennsylvania Dutch in Friedensdaal, with nothing left in English', async ({ city: page }) => {
    await page.evaluate(async () => { const G: any = await import('/js/game.js'); G.newGame('amish'); });
    await withIncident(page);
    await expect(bar(page)).toContainText('1 schtill');
    await bar(page).click();
    const box = page.getByRole('dialog', { name: 'Wie es im Daal geht' });
    await expect(box).toContainText('1 Gebei schteht schtill');
    await expect(box).toContainText('Kewwer im Weeze');
    expect((await box.innerText()).match(/\b(the|and|building|goals?|days?|power|homes|services|today|fixed|open)\b/gi)).toBeNull();
  });
});
