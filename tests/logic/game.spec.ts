import { test as base, expect } from '@playwright/test';

/**
 * The simulation (js/game.js) has no DOM or canvas code, so it is loaded straight into an empty page
 * and driven like a library: place, demolish, trade, borrow, tick the clock, save and load.
 * Each test gets its own page, so its own module instance and its own localStorage.
 */
type Run = <T = any>(body: string) => Promise<T>;

const test = base.extend<{ game: Run }>({
  game: async ({ page }, use) => {
    await page.route('**/__blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
    await page.goto('/__blank.html');
    await page.evaluate(async () => {
      const G = await import('/js/game.js');
      const maps = await import('/js/maps.js');
      const cfg = await import('/js/config.js');
      const N = G.S_GRID;
      // helpers on window so each test body can stay short
      Object.assign(window, {
        G, maps, cfg, N,
        // first empty lot from the top left, optionally skipping some
        emptyLot: (skip = 0) => { for (let i = 0; i < N * N; i++) { const x = i % N, y = (i / N) | 0; if (G.isLot(x, y) && !G.S.tiles[i] && skip-- <= 0) return [x, y]; } return null; },
        roadTile: () => { for (let i = 0; i < N * N; i++) { const x = i % N, y = (i / N) | 0; if (G.isRoad(x, y)) return [x, y]; } return null; },
        parkTile: () => { for (let i = 0; i < N * N; i++) { const x = i % N, y = (i / N) | 0; if (G.isPark(x, y)) return [x, y]; } return null; },
      });
      G.newGame('antwerpen');
    });
    await use((body) => page.evaluate(`(async () => { ${body} })()`));
  },
});

test.describe('A new city', () => {
  test('starts in Antwerpen with cash, a few raw materials and a full board', async ({ game }) => {
    const s = await game(`return { map: G.S.map, cash: G.S.cash, stock: G.S.stock, tiles: G.S.tiles.length, N, day: G.S.day, hour: G.S.hour };`);

    expect(s.map).toBe('antwerpen');
    expect(s.cash).toBeGreaterThan(0);
    expect(s.stock).toMatchObject({ copper: 6, silicon: 6, polymer: 2 });
    expect(s.tiles).toBe(s.N * s.N);
    expect(s.day).toBe(1);
  });

  for (const city of ['antwerpen', 'brussel', 'gent', 'oasis', 'amish']) {
    test(`${city}: the board has lots to build on and streets`, async ({ game }) => {
      const info = await game(`G.newGame('${city}'); let lots = 0, roads = 0; for (let i = 0; i < N * N; i++) { const x = i % N, y = (i / N) | 0; if (G.isLot(x, y)) lots++; if (G.isRoad(x, y)) roads++; } return { lots, roads, map: G.S.map };`);
      expect(info.map).toBe(city);
      expect(info.lots).toBeGreaterThan(50);
      expect(info.roads).toBeGreaterThan(20);
    });
  }

  test('the same city always gets the same street plan', async ({ game }) => {
    const sameTwice = await game(`const plan = () => { const t = []; for (let i = 0; i < N * N; i++) t.push(G.isRoad(i % N, (i / N) | 0) ? 1 : 0); return t.join(''); }; G.newGame('gent'); const a = plan(); G.newGame('gent'); return a === plan();`);
    expect(sameTwice).toBe(true);
  });
});

test.describe('Building', () => {
  test('a Gable House on an empty lot costs €120', async ({ game }) => {
    const r = await game(`const [x, y] = emptyLot(); const before = G.S.cash; const err = G.place('gable', x, y); return { err, paid: before - G.S.cash, type: G.S.tiles[x + y * N]?.type };`);

    expect(r).toEqual({ err: null, paid: 120, type: 'gable' });
  });

  const refused: [string, string, string][] = [
    ['on a street', `const [x, y] = roadTile();`, 'Build on an empty lot, not on streets or water'],
    ['in a park', `const [x, y] = parkTile();`, 'Parks are protected. Build on an empty lot'],
    ['on a lot that is taken', `const [x, y] = emptyLot(); G.place('gable', x, y);`, 'There is already a building here'],
    ['without enough money', `const [x, y] = emptyLot(); G.S.cash = 10;`, 'Need €120'],
  ];
  for (const [title, setup, message] of refused) {
    test(`is refused ${title}`, async ({ game }) => {
      const r = await game(`${setup} const cash = G.S.cash; const err = G.place('gable', x, y); return { err, cashKept: G.S.cash === cash };`);
      expect(r).toEqual({ err: message, cashKept: true });
    });
  }

  test('a building that is not unlocked yet is refused', async ({ game }) => {
    const r = await game(`const locked = cfg.BUILD_ORDER.find((k) => !G.S.unlocked.includes(k)); const [x, y] = emptyLot(); return { locked, err: G.place(locked, x, y) };`);
    expect(r.locked).toBeTruthy();
    expect(r.err).toBe('Not unlocked yet');
  });

  test('demolishing your own building refunds 40%', async ({ game }) => {
    const r = await game(`const [x, y] = emptyLot(); G.place('gable', x, y); const before = G.S.cash; const err = G.bulldoze(x, y); return { err, refund: G.S.cash - before, empty: !G.S.tiles[x + y * N] };`);
    expect(r).toEqual({ err: null, refund: 48, empty: true });
  });

  test('landmarks cannot be demolished, and empty lots have nothing to demolish', async ({ game }) => {
    const r = await game(`
      const lm = G.buildingsList().find((b) => cfg.BUILDINGS[b.type].landmark);
      const [x, y] = emptyLot();
      return { landmark: G.bulldoze(lm.x, lm.y), empty: G.bulldoze(x, y) };`);
    expect(r.landmark).toMatch(/is a protected landmark$/);
    expect(r.empty).toBe('Nothing to demolish');
  });

  test('a house is powered once a solar roof feeds the grid by day', async ({ game }) => {
    const r = await game(`
      G.S.cash = 5000; G.S.hour = 12;
      const [sx, sy] = emptyLot(); G.place('solar', sx, sy);
      const [x, y] = emptyLot(); const err = G.place('gable', x, y);
      return { err, power: G.D.power, unpowered: G.D.unpowered.has(x + y * N) };`);
    expect(r.err).toBeNull();
    expect(r.power).toBeGreaterThanOrEqual(0);
    expect(r.unpowered).toBe(false);
  });
});

test.describe('Market', () => {
  test('selling raw materials earns the sell price and lowers it a little', async ({ game }) => {
    const r = await game(`const p = G.sellPrice('copper'); const cash = G.S.cash; const earned = G.sell('copper', 3); return { p, earned, gained: G.S.cash - cash, left: G.S.stock.copper, after: G.S.prices.copper, before: p };`);
    expect(r.earned).toBe(r.p * 3);
    expect(r.gained).toBe(r.earned);
    expect(r.left).toBe(3);
    expect(r.after).toBeLessThan(r.before);
  });

  test('you cannot sell more than you have', async ({ game }) => {
    const r = await game(`G.sell('polymer', 50); return G.S.stock.polymer;`);
    expect(r).toBe(0);
  });

  test('buying costs 25% more than the market price, and needs the money', async ({ game }) => {
    const r = await game(`
      const price = G.S.prices.silicon; const cash = G.S.cash;
      const ok = G.buy('silicon', 2);
      const paid = cash - G.S.cash;
      G.S.cash = 0; const broke = G.buy('silicon', 1);
      return { ok, paid, expected: Math.round(price * 1.25) * 2, broke, stock: G.S.stock.silicon };`);
    expect(r.ok).toBe(true);
    expect(r.paid).toBe(r.expected);
    expect(r.broke).toBe(false);
    expect(r.stock).toBe(8);
  });
});

test.describe('Loans', () => {
  test('a loan adds cash, repaying is capped by the loan and by your cash', async ({ game }) => {
    const r = await game(`
      const cash = G.S.cash;
      G.takeLoan(1000);
      const afterLoan = { loan: G.S.loan, cash: G.S.cash - cash };
      G.repayLoan(5000);
      const afterRepay = { loan: G.S.loan };
      return { afterLoan, afterRepay, nothing: G.repayLoan(10) };`);
    expect(r.afterLoan).toEqual({ loan: 1000, cash: 1000 });
    expect(r.afterRepay.loan).toBe(0);
    expect(r.nothing).toBe('Nothing to repay');
  });
});

test.describe('Time, crafting and disasters', () => {
  test('every hour ticks the clock, and a new day saves the game', async ({ game }) => {
    const r = await game(`
      G.S.hour = 22; localStorage.clear();
      G.tickHour(); const at23 = { day: G.S.day, hour: G.S.hour, saved: G.hasSave() };
      G.tickHour(); const at0 = { day: G.S.day, hour: G.S.hour, saved: G.hasSave() };
      return { at23, at0 };`);
    expect(r.at23).toEqual({ day: 1, hour: 23, saved: false });
    expect(r.at0).toEqual({ day: 2, hour: 0, saved: true });
  });

  test('crafting needs a Maker Workshop first', async ({ game }) => {
    const r = await game(`return G.queueCraft(cfg.RECIPES[0].id);`);
    expect(r).toBe('Build a Maker Workshop first');
  });

  test('a disaster costs its price and is refused when you cannot pay', async ({ game }) => {
    const r = await game(`
      G.S.cash = 1000; const [x, y] = emptyLot();
      const err = G.castDisaster('fire', x, y); const paid = 1000 - G.S.cash;
      G.S.cash = 50; const broke = G.castDisaster('quake', x, y);
      return { err, paid, broke, unknown: G.castDisaster('meteor', x, y) };`);
    expect(r).toEqual({ err: null, paid: 200, broke: 'Need €800', unknown: 'Unknown disaster' });
  });

  test('a flood has to start at the waterfront', async ({ game }) => {
    const r = await game(`
      G.S.cash = 5000;
      for (let i = 0; i < N * N; i++) { const x = i % N, y = (i / N) | 0; let wet = false;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (G.isWater(x + dx, y + dy)) wet = true;
        if (!wet && G.isLot(x, y)) return G.castDisaster('flood', x, y); }
      return 'no dry tile';`);
    expect(r).toBe('A flood has to start at the waterfront');
  });
});

test.describe('Saving', () => {
  test('save and load bring back the same city', async ({ game }) => {
    const r = await game(`
      const [x, y] = emptyLot(); G.place('gable', x, y); G.S.cash = 4321;
      G.save();
      G.newGame('gent');
      const loaded = G.load();
      return { loaded, map: G.S.map, cash: G.S.cash, house: G.S.tiles[x + y * N]?.type };`);
    expect(r).toEqual({ loaded: true, map: 'antwerpen', cash: 4321, house: 'gable' });
  });

  test('a save from another version is ignored', async ({ game }) => {
    const r = await game(`localStorage.setItem('uptime-city-save-v1', JSON.stringify({ v: 2 })); return G.load();`);
    expect(r).toBe(false);
  });

  test('a damaged save is ignored instead of crashing', async ({ game }) => {
    const r = await game(`localStorage.setItem('uptime-city-save-v1', '{not json'); return G.load();`);
    expect(r).toBe(false);
  });

  test('an old save with a tax rate below the new minimum is raised to 21%', async ({ game }) => {
    const r = await game(`G.S.tax = 10; G.save(); return G.load() && G.S.tax;`);
    expect(r).toBe(21);
  });
});

test.describe('Everyday places in the city', () => {
  for (const city of ['antwerpen', 'brussel', 'gent', 'oasis']) {
    test(`${city} opens with everyday places: at least 30 kinds, with a school, a supermarket and a football ground`, async ({ game }) => {
      const r = await game(`
        G.newGame('${city}'); const read = () => G.S.tiles.map((t, i) => t?.type?.startsWith('c_') ? i + t.type : null).filter(Boolean);
        const places = read(), kinds = new Set(G.S.tiles.filter((t) => t?.type?.startsWith('c_')).map((t) => t.type));
        const big = ['c_school', 'c_supermarket', 'c_pitch'].map((k) => { const o = G.S.tiles.findIndex((t) => t?.type === k); return [1, N, N + 1].filter((d) => G.S.tiles[o + d]?.part === o).length; });
        const known = [...kinds].every((k) => cfg.BUILDINGS[k]?.base);
        G.newGame('${city}'); return { kinds: kinds.size, big, known, same: read().join() === places.join() };`);
      expect(r.kinds).toBeGreaterThanOrEqual(30);
      expect(r.big).toEqual([3, 3, 3]);
      expect(r.known).toBe(true);
      expect(r.same).toBe(true);
    });
  }

  test('Friedensdaal keeps its farms: no everyday city places there', async ({ game }) => {
    expect(await game(`G.newGame('amish'); return G.S.tiles.filter((t) => t?.type?.startsWith('c_')).length;`)).toBe(0);
  });

  test('demolishing a two by two place frees all four lots', async ({ game }) => {
    const r = await game(`
      G.newGame('gent'); G.S.cash = 5000; const o = G.S.tiles.findIndex((t) => t?.type === 'c_school'), err = G.bulldoze(o % N, Math.floor(o / N));
      return { err, left: [0, 1, N, N + 1].filter((d) => G.S.tiles[o + d]).length };`);
    expect(r).toEqual({ err: null, left: 0 });
  });
});

// v21 (25 Dec 2026): uptime, the incident history and the city goals (js/uptime.js)
test.describe('Uptime (v21)', () => {
  // a small city that works day and night: wind power, one lamppost, homes; no random incidents
  const SMALL = `
    Math.random = () => 0.999; G.S.cash = 50000; G.S.peakPop = 300; G.recompute();
    const [lx, ly] = emptyLot(200); const put = (t, n = 1) => { const out = []; while (n--) { const [x, y] = emptyLot(200); if (G.place(t, x, y)) throw new Error(t); out.push(x + y * N); } return out; };
    put('wind', 2); const [lamp] = put('lamp'); const homes = put('gable', 5);
    const hours = (n) => { while (n--) G.tickHour(); };
    const hurt = (i) => { G.S.tiles[i].incident = { id: 'bug', since: G.S.day * 24 + G.S.hour }; G.recompute(); };`;

  test('is 100% while everything runs, and counts every building-hour that is lost', async ({ game }) => {
    const r = await game(`${SMALL} hours(4); const before = [...G.S.up.today.all]; hurt(homes[0]); hours(2); return { before, after: G.S.up.today.all, homes: G.S.up.today.res };`);
    expect(r).toEqual({ before: [32, 32], after: [46, 48], homes: [28, 30] });
  });

  test('a building that never had power or Wi-Fi is being connected, not down', async ({ game }) => {
    const r = await game(`${SMALL.replace("put('wind', 2);", '')} hours(3); return { today: G.S.up.today, dark: G.D.unpowered.size };`);
    expect(r).toEqual({ today: {}, dark: 6 });
  });

  test('a day at 99% or more pays a bonus and grows the streak, a bad day ends it', async ({ game }) => {
    const r = await game(`${SMALL}
      hours(16); hours(24); const good = { streak: G.S.up.streak, bonus: G.S.lastDay.lines['Uptime bonus'], pop: G.D.pop, hist: G.S.up.hist.length };
      hurt(homes[0]); hurt(homes[1]); hours(24);
      return { good, bad: { streak: G.S.up.streak, best: G.S.up.best, bonus: G.S.lastDay.lines['Uptime bonus'] ?? 0 } };`);
    expect(r.good).toEqual({ streak: 2, bonus: 60, pop: 60, hist: 2 });
    expect(r.bad).toEqual({ streak: 0, best: 2, bonus: 0 });
  });

  test('a patched incident is filed with how long it took', async ({ game }) => {
    const r = await game(`${SMALL} const U = await import('/js/uptime.js'); hours(2); U.openIncident(G.S, { id: 'bug', i: lamp, b: 'lamp' }); hurt(lamp); hours(3); G.patch(lamp);
      const x = G.S.up.incidents[0]; return { id: x.id, how: x.how, took: x.to - x.from, fixes: G.S.up.fixes, fixHours: G.S.up.fixHours };`);
    expect(r).toEqual({ id: 'bug', how: 'fixed', took: 3, fixes: 1, fixHours: 3 });
  });

  test('an incident ends when its building is demolished', async ({ game }) => {
    const r = await game(`${SMALL} const U = await import('/js/uptime.js'); U.openIncident(G.S, { id: 'bug', i: lamp, b: 'lamp' }); hurt(lamp); hours(1); G.bulldoze(lamp % N, (lamp / N) | 0); hours(1);
      const x = G.S.up.incidents[0]; return { how: x.how, open: x.to == null, fixes: G.S.up.fixes };`);
    expect(r).toEqual({ how: 'gone', open: false, fixes: 0 });
  });

  test('a power cut is one incident, and spoils the night goal', async ({ game }) => {
    const night = await game(`${SMALL} hours(24); return { nights: G.S.up.nights, done: !!G.S.goals.night, cuts: G.S.up.incidents.length };`);
    expect(night).toEqual({ nights: 1, done: true, cuts: 0 });
    const cut = await game(`G.newGame('antwerpen'); ${SMALL.replace("put('wind', 2);", "put('solar', 1);")} hours(26); const x = G.S.up.incidents.filter((y) => y.id === 'power'); return { nights: G.S.up.nights, cuts: x.length, n: x[0].n, over: x[0].to != null };`);
    expect(cut).toEqual({ nights: 0, cuts: 1, n: 4, over: true });
  });
});

test.describe('City goals (v21)', () => {
  test('a goal pays its reward once', async ({ game }) => {
    const r = await game(`G.S.peakPop = 50; const c0 = G.S.cash; G.checkGoals(); const c1 = G.S.cash; G.checkGoals(); return { paid: c1 - c0, again: G.S.cash - c1, day: G.S.goals.pop50, ledger: G.S.ledger.lines.Goals };`);
    expect(r).toEqual({ paid: 150, again: 0, day: 1, ledger: 150 });
  });

  test('every goal counts something, and a new city has reached none', async ({ game }) => {
    const r = await game(`const U = await import('/js/uptime.js'); return { values: cfg.GOALS.map((g) => U.goalValue(g, G.S, G.D)), ids: new Set(cfg.GOALS.map((g) => g.id)).size, n: cfg.GOALS.length, reached: U.goalsReached(G.S, G.D).length };`);
    expect(r.values).toEqual(r.values.map(() => 0));
    expect(r.ids).toBe(r.n);
    expect(r.reached).toBe(0);
  });

  test('a save from before v21 loads, and gets the goals it had already reached at once', async ({ game }) => {
    const r = await game(`G.S.cash = 1000; G.S.peakPop = 200; G.S._frac = 0; delete G.S.up; delete G.S.tally; delete G.S.goals;
      localStorage.setItem('uptime-city-save-v1', JSON.stringify(G.S)); const ok = G.load(); const cash = G.S.cash; G.tickHour();
      return { ok, cash, goals: Object.keys(G.S.goals), today: typeof G.S.up.today };`);
    expect(r).toEqual({ ok: true, cash: 1450, goals: ['pop50', 'pop150'], today: 'object' });
  });

  test('uptime and goals survive saving and loading', async ({ game }) => {
    const r = await game(`G.S.peakPop = 50; G.checkGoals(); G.S.up.streak = 3; G.save(); G.newGame('gent'); const fresh = [G.S.up.streak, Object.keys(G.S.goals).length]; G.load(); return { fresh, back: [G.S.up.streak, Object.keys(G.S.goals)] };`);
    expect(r).toEqual({ fresh: [0, 0], back: [3, ['pop50']] });
  });
});
