# Uptime City — CLAUDE.md

Cosy board-game-style city builder (Antwerpen, Brussel, Gent, Nahr al-Tamr, Friedensdaal). Vanilla JS ES modules on one `<canvas>`, **no build step, no backend**; saves live in `localStorage`. Live: https://uptimecity.julietous.workers.dev (Cloudflare Worker `uptimecity`, static assets). README.md holds the player-facing changelog (vN sections) — keep it updated on each release.

## Purpose and customer needs

Draft of 30 Dec 2026, inferred from the docs; not yet confirmed by the owner or tested with users. A change should serve the goal or a need below. If it does not, say so before building it. If it touches "Not for", ask first.

- **Goal:** a calm city builder in recognisable places, with uptime as its own twist.
- **Customer:** cosy-game players, especially Belgians; second, IT people who get the joke.
- **Needs:** an easy start; a city worth looking at; goals without stress; progress that stays.
- **Not for:** accounts or a backend.

## Commands (run from this folder)
- `npm install` once.
- `npm run dev` — `wrangler dev` on http://127.0.0.1:8794 (same serving as production). Avoid `python -m http.server` for tests: it drops module requests under parallel load.
- `npm test` — all Playwright projects; starts its own wrangler server (`reuseExistingServer: false`, so port 8794 must be free; otherwise `$env:UPTIME_TEST_PORT=8797; npm test`).
- `npm run test:logic` — simulation only (`tests/logic`). `npm run test:ui` — `chromium` + `mobile` (Pixel 7, only tests tagged `@mobile`).
- Test output/report go to `%TEMP%\uptime-city-playwright` on purpose: the whole folder is the website and wrangler restarts on any file change inside it.
- Deploy: `npx wrangler deploy` from this folder (only when asked). `.assetsignore` keeps tests, node_modules, configs, README and `.claude` out of the upload — add new non-site files there.

## Architecture
- `index.html` shell + HUD; `css/game.css`. Everything between the HUD and the dialogs sits in `<main id="game">` (the tutorial is added there too), so axe finds no content outside a landmark; the h1 is the name in the HUD, hidden visually on small screens. `404.html` answers unknown addresses with status 404 (`not_found_handling`); the app has no path routing, only `?gfx=`. `_headers` holds the response headers.
- `js/main.js` boot, game loop, input; wires the modules together.
- `js/game.js` **state and rules only — no DOM or canvas**. Exports `S` (state), `D` (derived stats), `newGame/save/load/wipe/hasSave`, `on(fn)` event listeners, `log`. Keep it pure so logic tests can import it directly.
- `js/uptime.js` uptime, incident history, goals: **pure rules** like game.js (called by `tickHour`; state in `S.up`, `S.tally`, `S.goals`). `SERVICES`, `SLA` and `GOALS` are in config.js. `js/status.js` draws the bar and status page, `js/dialog.js` is the shared dialog.
- `js/render.js` (~440 KB) all canvas drawing: tiles, 3D-modelled vehicles, trains, weather/disaster FX, photo mode, camera. Search it rather than reading it whole.
- `js/config.js` buildings, resources, costs, balancing (`GRID`, `HOUR_MS`, `BUILDINGS`, `RESOURCES`, `CUR`).
- `js/maps.js` city maps (`MAPS`, `MAP_ORDER`). `js/ui.js` panels/HUD/market/rule builder. `js/tutorial.js` first-run tutorial. `js/weather.js` live weather from Open-Meteo. `js/sound.js` synthesised ambience (zoom-aware), through the master volume and mute in `render.js`.
- `js/amish.js` Friedensdaal theme: `applyTheme` + `tr()` translate **all** UI text (incl. aria labels, toasts, log, tutorial) to Pennsylvania Dutch. Any new user-visible string must go through `tr()`.
- `assets/symbols/` public-domain flags/arms (credits in `CREDITS.txt`).

## Tests
- Logic tests open a blank page and `import('/js/game.js')` etc. in `page.evaluate` — drive the simulation, not the canvas.
- UI tests cover menu/city picker, HUD, weather (faked via `page.route`, also offline), panels, shortcuts, save across reload, and axe (WCAG AA contrast) scans; `tests/ui/page.spec.ts` covers the first screen, axe best-practice, head tags, 404 and what is served.
- `workers: 3` and 60 s timeout are deliberate (the animated canvas starves CPU).

## Conventions
- Accessibility is a regression area: icon buttons need names, menu is a real dialog with focus handling, 4.5:1 contrast, `prefers-reduced-motion` respected, mobile targets ≥40–44px, 16px inputs at ≤900px.
- Trains only in Antwerpen/Brussel/Gent. Real place/station names are fine; keep factual history accurate.
- Bug fixes get a regression test. Keep README test count and "What's new" in sync.
- Portal entry lives outside this folder (`apps/portal/site/apps.json`) — don't edit it from here.
