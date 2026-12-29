# Uptime City

A cosy, board-game-style city builder set in Antwerp, Brussels, Ghent, Nahr al-Tamr and Friedensdaal. Build, craft, connect IoT integrations and automate your city.

**Live:** https://uptimecity.julietous.workers.dev

## Structure

```
index.html        Game shell and HUD
404.html          Page for an unknown address
css/game.css      Styles
js/main.js        Boot, game loop and input
js/game.js        Game state and simulation (no DOM or canvas code)
js/render.js      Canvas rendering
js/maps.js        City maps
js/config.js      Buildings, costs and balancing
js/ui.js          Panels and HUD
js/tutorial.js    First-run tutorial
js/fx.js          Effect artwork: smoke, fire, rubble, lightning, twister, saucer
js/uptime.js      Uptime, incident history and city goals (rules only, like game.js)
js/status.js      The uptime bar and the status page
js/dialog.js      Shared dialog behaviour (focus, Tab, closing)
js/weather.js     Weather effects
js/sound.js       Ambient sound and mute
js/amish.js       Friedensdaal: Pennsylvania Dutch text and the plain look
```

The simulation is kept separate from rendering: `game.js` contains only state and rules, and `render.js` draws it. It is vanilla JavaScript on a canvas, with no build step.

## Why it is built this way

- **Simulation apart from drawing:** because `game.js` has no DOM or canvas code, the rules can be tested directly and quickly (`tests/logic/`), and the renderer can change without touching the game.
- **Canvas and vanilla JavaScript:** a tile-based city draws many small objects every frame; one canvas does that cheaply, and there is nothing to build before playing.
- **Saves in the browser:** no accounts or backend are needed, so the game is static and free to host.

## Run locally

```bash
python -m http.server
```

## Tests

**Screen formats (16 Dec 2026, 13 tests in `tests/formats/`):** The Mayor's office, the city with its HUD, the status page (since v21) and the market tab opens on the most used phones (Galaxy S24, iPhone SE, iPhone 15, Pixel 7, iPhone 15 Pro Max), tablets (iPad Mini, iPad upright and sideways) and desktop screens (1366×768 laptop, Full HD at 125% scaling, MacBook Air, Full HD, QHD). Screen by screen from top to bottom, each test checks that nothing scrolls sideways, no heading, button, link or form field is cut off at the edge, and on touch screens every button and field meets the WCAG 2.2 target size (24 px, or far enough from its neighbours). They found one problem, fixed on 16 Dec: the button that opens the city log was 27×22 px on a large iPhone; small icon buttons are now at least 24×24 px.

GitHub Actions (`.github/workflows/tests.yml`) runs the whole suite on every push, against a local copy of the app: the four chapters (logic, ui, formats, perf) side by side, each on a machine of its own.

Playwright tests in TypeScript: `npm install`, then `npm test` (serves the game with `wrangler dev`, like Cloudflare does). The live weather from Open-Meteo is faked in the tests.

- `tests/logic/`: the simulation in `js/game.js`, driven directly: new cities in all four maps, placing and demolishing (with every refusal), power, the market, loans, the clock and autosave, crafting, disasters, saving and loading (also old or damaged saves).
- `tests/ui/`: the first-visit menu and city picker, the HUD and live weather (also offline), time and pause, the build list, tools, panels, keyboard shortcuts, saving across a reload, and axe scans. `page.spec.ts` checks the first screen on a laptop and a phone, axe with best practices, the head, the 404 page, the page without JavaScript, and that only site files are served.

129 tests. They found two issues, both fixed in v10 and now guarded by regression tests: a first-time visitor was warned "Your current city will be lost" when picking a city (the starting houses counted as already built), and some text in the menu and HUD was under the 4.5:1 contrast of WCAG AA. The 13 tests added in v11 guard the v11 refinements below, and the 7 added in v18 guard the zoom buttons and the HUD on laptop screens; the 9 added in v20 guard the sound, the mute button and the ambient life; the 17 added in v21 guard the uptime rules, the goals, old saves and the status page. If port 8794 is taken, run them on another port: `UPTIME_TEST_PORT=8797 npm test`.

## Friedensdaal, the Amish valley

A made-up farming valley in the style of Lancaster County. While it is played, the whole game speaks Pennsylvania Dutch (menu, HUD, buttons, panels, toasts, the log, the tutorial, tooltips and screen-reader labels) and takes a plain look: quilt-patterned bands and stitched edges. Pick another city and everything goes back to English.

- **Traffic:** grey-top buggies with trotting horses, the orange slow-moving triangle and amber flashers at night; hay wagons behind two Belgian draft horses; kick scooters; people on foot in plain dress (bonnets, kapps, straw hats, suspenders).
- **People at work:** a quilting frolic, a barn raising, wash day, ploughing with mules, hoeing the garden, roadside pie stands, softball at the one-room school, the blacksmith at the anvil.
- **Land:** patchwork fields (corn, wheat shocks, hay, tobacco, ploughed land, pasture with cows) behind rail fences, red covered bridges over the creek, farmhouses with a Grossdaadi Haus, bank barns with silos, no street lights.
- **Buildings:** what you build is drawn as its farm counterpart (a lantern post for the 5G Lamppost, a sawmill, a dairy, silos, an auction barn, a water mill) and the resources become wheat, wood, milk, flour, butter, quilts and buggies.

## What changed on 29 Dec 2026: straight to the cities

- **The Mayor's office opens with the cities:** all five are in view at once, on a laptop and on a phone. The seven tips are under "How to play" in the same window; the tutorial is unchanged.
- **Around it:** a 404 page (an unknown address used to open the game), a touch icon, a link to the other apps in the menu, a message without JavaScript, page headings and landmarks for screen readers, and `nosniff` and referrer headers.

## What's new in v22 (26 Dec 2026): effects and drones in depth

- `js/fx.js` holds the effect artwork: lit smoke, flames, tumbling rubble, sparks, branched lightning, the twister, ground cracks and the turning saucer. `render.js` places them.
- Drones are full models that fly in their real heading; walls have shade at the foot and corners, and windows have reveals and sills. That detail is baked into the sprites, so it costs nothing per frame.

## What's new in v21 (25 Dec 2026): a city with an uptime

- **Uptime:** the game now keeps the number it is named after. Every hour counts for every building you built: running, or down because of an incident, a power cut or missing Wi-Fi. A building that was never connected does not count yet.
- **Status page:** a bar under the HUD shows today's uptime and the next goal. Click it (or press **U**) for the status page: what is down right now, six services with a bar for each of the last 30 days, the average repair time and the incident history.
- **Find the problem:** "Show" brings the camera to the building, "Patch" fixes an incident on the spot. Before, you had to look for the red ! on the board.
- **Uptime bonus:** end a day at 95%, 99% or 99.9% and the residents pay a bonus. Days in a row at 99% build a streak.
- **16 city goals** with a reward, from the first working lamppost to two weeks in a row at 99%.
- Existing cities load as before and are paid at once for the goals they had already reached.
- Works on phones and with the keyboard, and speaks Pennsylvania Dutch in Friedensdaal. Tab now stays inside the Mayor's office and the status page.
- 119 tests (17 new).

## What's new in v20 (23 Dec 2026): a city that moves and sounds

- **Life in the air and on the water:** gulls over the river, pigeons over the city, crows in Friedensdaal and vultures over Nahr al-Tamr; a striped hot-air balloon that drifts across in calm, dry weather; ducks on the park ponds; sun glints by day and rain rings on the water.
- **Evenings:** stars, a moon and now and then a shooting star behind the board, street lamps reflected in the water, fireflies in the parks.
- **Traffic:** cars brake with their brake lights on and indicate before they turn; wheels roll with the road and stand still when the car does.
- **Building:** a new building springs up with a ring of dust and tumbling paper confetti. Smoke, clouds, cloud shadows and fog are soft instead of flat shapes, and leaves come loose from the trees in the wind.
- **Sound:** a quiet city hum with traffic, water, rain, birds, a tram bell and hooves in the valley. It comes closer as you zoom in and fades as you zoom out. The speaker button or **M** mutes everything, and the choice is remembered. Nothing plays before the first click, or in a hidden tab.
- **Zoom:** wheel, keys and buttons glide, and the city opens 8% closer.
- **Faster, same picture:** while zooming, the pictures of the last zoom are shown scaled and then replaced by sharp ones, instead of drawing the whole city live every frame. Zooming all the way in with the wheel takes about a sixth of the time it did. Dusk no longer stalls, the fields come from the picture atlas, and water strokes are drawn in batches.
- Players who ask their device for reduced motion do not get the ambient movement or the zoom glide; the lightest graphics level leaves the ambient life out.
- 102 tests (9 new).

## What's new in v19 (22 Dec 2026): a city worth zooming in on

- **54 everyday places:** new cities open with fast food (burger diner, pizzeria, kebab, noodles, tacos, ice cream, coffee, chicken, doughnuts, hot dogs, falafel), delis and food shops, restaurants (from a brasserie to a rooftop terrace), gyms, places to play (playground, courts, skate park, pool, dog park, picnic lawn, stage, minigolf, football ground) and public buildings (school, fire station, post office, town hall, supermarket, hotel, cinema, theatre, museum and more). All names are made up. They take the place of some existing houses along the streets, the same ones every time, 34 to 43 kinds per city; Friedensdaal keeps its farms. A saved city keeps the buildings it had.
- **Every building remodelled:** brick, stone, timber, corrugated steel and concrete patterns, roof tiles and slates with ridge and gutter, gravel, felt and green roofs, dormers, chimneys, shutters, lintels, cornices, front doors and glazed shopfronts.
- **Landmarks:** turned domes, bulbs and spires, real arches, a detailed cathedral clock with Roman numerals that is lit at night, and quieter gardens, lots and water.
- **Lights after dark:** houses first drawn by day now light their windows at night.
- **Ferries:** the Sint-Annaveer and DeWaterbus have berths of their own and take turns, so vessels no longer touch or wait for each other forever.
- 93 tests (8 new: every ferry keeps sailing, windows light up after dark, and the everyday places in each city).

## What's new in v18 (22 Dec 2026): controls that stay out of the way

- **Zoom buttons out of the way:** the + and − buttons now sit at the bottom right, just above the city log, and step aside when the log opens. At mid-height on the right edge they covered the Automate and Disasters tabs on 1280×720 and 1366×768 laptops, the open side panel (its Free compute number and Deploy buttons) on every screen, and stayed clickable on top of the Mayor's office.
- **All six numbers in view:** as the city grows (€45,000, 2,345 residents, Day 45) Jobs no longer slides out of the HUD on a laptop. When the numbers do not fit, the extras give way one step at a time: the labels, the title, the weather text, the camera buttons, tighter chips, and in a narrow window the numbers get a row of their own.
- **Clearer icons:** zoom in, zoom out and fit-to-screen are drawn icons with the same stroke, instead of characters that fell back to other fonts (fit showed as a tiny +, and − as a thin dash).
- 85 tests (7 new: on 1280×720, 1366×768 and Full HD at 125% the zoom buttons cover no tab, panel or log and stay under the menu, and all six numbers stay in view as the city grows, in Friedensdaal too).
- **Known issues:** in Antwerpen the Sint-Annaveer and DeWaterbus can still touch at the Steenplein and Sint-Anna pontoons, because their berths lie too close together. The "no two vessels ever overlap" test therefore failed in about one run in three (fixed in v19). The cyclist cadence test failed in about one in six; that was the test, not the game: it compared different cyclists when one came or went (fixed on 24 Dec 2026).

## What's new in v17 (16 Dec 2026): lighter, livelier, more detailed

- **Runs on slow devices and TVs:** a Graphics setting in the Mayor's office (Auto, Full detail, Light, Lightest). TV browsers start on Lightest (lower resolution, 30 fps cap, fewer cars and people, still trees); on Auto any device steps down by itself when it drops below about 26 fps. `?gfx=0` forces Lightest. Trees, lamps, wires, shelters and moored boats are drawn once into a picture atlas instead of every frame, and after a reset the atlas fills in a few seconds.
- **Driving:** cars ease in and out of speed, slow down for bends and junctions, take corners on a curve and lean (two-wheelers into the bend). Cyclists pedal forwards at a real cadence and freewheel when they brake; wheels roll with the ground speed.
- **Water:** the current no longer speeds up over time (it raced after a while). Boats ride the swell with pitch and roll; docked and moored boats only bob gently. New modelled motor launches, sailing yachts and motor cruisers.
- **Ferries between real landing stages:** in Antwerpen the Sint-Annaveer crosses between the Steenplein pontoon by Het Steen and the Sint-Anna pontoon on Linkeroever, and DeWaterbus calls at both on its way from the port to Kruibeke. In Gent the watertram calls at Veldstraat, Graslei-Korenlei, Gravensteen and Sint-Baafskathedraal. Pontoons have a gangway, shelter and stop sign. Every vessel reserves the water ahead of it: boats and ferries queue and give way and never overlap.
- **Follow a citizen:** click someone in the street (or press C, or the 🚶 button) and the camera rides along; zoom goes up to 6× (pinch on touch screens, + and − keys).
- **Models:** layered, slightly see-through tree crowns with branches; an Atomium with nine mirror-steel spheres in its real cube layout, tubes and bipods; dressed stone, stained glass and correct overlap for the cathedrals (Sint-Baafs now has its flat-topped tower, the Onze-Lieve-Vrouwekathedraal its unfinished south tower); a detailed hospital and Het Steen.
- **Fixes:** smoke and lights behind buildings no longer show in front of them; the yellow light bands on trams stay on the side facing you; the Brabo hand's plaque says ANTWERPEN.
- **Faster on every device:** cars, buses and trucks on the lighter settings are drawn once per heading and then copied, the photo colour grade and vignette are page layers instead of canvas drawing, and big + and − buttons on the right zoom on a TV remote (also Page Up/Down and the channel buttons).
- **Softer backdrop:** a pale sage-blue sky fading into warm cream.
- **Neighbourhoods:** the city is cut into blocks of about 7×7 lots, each with one character: the old core in red brick with stepped gables, 19th-century streets in light plaster with slate roofs and cornices, workers' streets in dark brick with tiled roofs, and a modern quarter with light render and flat roofs. Offices (glass and plinth), villas (walls and roofs) and workshops follow the neighbourhood too. Houses, flats, shops and offices stay mixed, and one building in six breaks the pattern.
- **Car parks and open spaces:** car parks have a kerb, numbered bays, aisle arrows, parked cars, a pay machine and a blue P sign. Open lots are neat and detailed, mostly forecourts, footpaths, gardens, playgrounds and car parks, with only the odd square: squares of small setts laid in arcs with a granite edge, tree pit, bin and lamp; forecourts of slabs with planted borders and a bike rack; footpaths with tiles, stone edging and a mown verge; front gardens with a curved flower border; playgrounds (swings, slide, spring rider, sand pit). Now and then a building site behind a hoarding or a gravel lot. Friedensdaal keeps its fields.
- **MAS and Het Eilandje:** the museum has red sandstone panels hung with aluminium hands, wavy glass galleries with visitors and a roof terrace; around it a quay of bluestone setts with cast-iron bollards, lamps and a mosaic in the paving at its foot, instead of gardens.
- **Cathedral roof and windows:** slate courses with staggered joints, a lead ridge with iron cresting, three dormers, a stone cornice, and hood moulds and sills around the stained glass.
- 78 tests pass (8 new: ferries and boats never overlap, pedalling cadence, the follow camera, deeper zoom, TV zoom buttons, and a performance chapter in `tests/perf/` that checks the frame rate on a laptop, a phone and a TV browser).

## What's new in v16 (16 Dec 2026): a more detailed city

- **Two-wheelers redone:** city bikes, e-bikes and racers, a roadster motorcycle, a fuel scooter and electric step scooters, with riders that pedal and lean. People on foot carry bags, phones, backpacks or walk a dog.
- **Trams and stops:** a modelled low-floor tram with a pantograph, rails along the street and through the corners, overhead wires on poles, and bus/tram shelters with glass, bench, timetable and someone waiting.
- **Animals and the army:** goats, cows and a donkey cart; a tank with a scanning turret and a Humvee.
- **Buildings:** every house, flat and office is a little different (colour, bays, balconies, shops, entrances, roof plant) and has its own number of floors. Windows reflect sky, clouds, the facade across the street or a dark room, some with a curtain or a blind. Walls get brick bond, render or cladding; pitched roofs tiles or slate. Roof plant no longer overlaps or hangs over the edge.
- **Prison:** concrete panel wall with buttresses, anti-climb pipe and razor wire, tall watchtowers with a searchlight at night, a steel gate with a barrier, and a cell block with barred windows, a stair tower and an admin wing.
- **Water:** the Scheldt flows with the tide: streaks and arrows turn with ebb and flood, gauge posts show the level, and boats rise and fall with it and bob on the waves.
- **Streets:** gentle humps and dips of at most 2 px at bridge ramps, dikes and level crossings; traffic rides over them.
- **View:** the map opens a little closer, and a selected building shows through the buildings in front of it.
- 70 tests pass.

## What changed in v15 (14 Dec 2026): buttons and cards

- **One rule for depth:** only things you can click cast the small ink shadow. Build cards, icon buttons, the Demolish chip and the speed buttons lift a little under the mouse and press flat when clicked; a picked build card stays pressed, a locked one lies flat.
- **Unavailable buttons** (for example "Craft" without the resources) are a flat, dashed tile in paper colours instead of a faded colour that looked broken.
- **Panel tabs** are as wide as their labels, so "Integrations" and "Automate" no longer run into each other on a phone.
- **Disaster cards** show their description as plain text, and the fifth city in the menu takes the whole row.
- 57 tests pass (70 since the screen formats of 16 Dec).

## What's new in v14 (4 Dec 2026): trains

- **Trains where they belong:** NMBS double-deckers behind an HLE 18 loco run through Antwerpen, Brussel and Gent (not in the desert town or the Amish valley). They stop at the stations, reverse at the end of the line, and wait at level crossings with St Andrew's crosses, blinking lights and booms that stop the traffic. Overhead wires, a tunnel portal under Brussels and a rail bridge over the Gent water.
- **Historic stations:** Antwerpen-Centraal with its glass train hall, Brussel-Noord as the 1846 palace on the Rogierplein, Brussel-Zuid as Auguste Payen built it in 1869, and Gent-Sint-Pieters with its 1913 clock tower.
- **Rivers and canals bend:** half tiles cut the corners, so water curves instead of stepping.
- **3D road vehicles:** cars, taxis, police cars, ambulances, fire engines, lorries and buses are real little 3D models, built the same way as the gunship. Their faces are lit by their normals and painted back to front. They have wheel arches, turning rims, glass with pillars, mirrors, light bars, chequer bands, roller-shutter lockers and a turntable ladder on the fire engine.
- **Renamed maps and their own lettering:** Gnadedaal is now Friedensdaal (Fraktur headings and board labels, old woodtype serif in the HUD) and Oasis Bay is now Nahr al-Tamr (Reem Kufi).
- **More detail in nature:** ground shadows, shaded leaf clusters and trunks on every tree, leaflets on the palms and gullies on the mountains.

## What changed in v12 (30 Nov 2026): mobile polish

`viewport-fit=cover`, `100dvh`, no double-tap zoom on the city and buttons, and at 900px and below 16px rule-builder fields, a safe-area-aware build strip, 40px+ speed, icon and tab buttons and a 44px inspector close button.

## What's new in v11

A polish release:

- **Menu on short screens:** the Mayor's office can now scroll. On a short or landscape screen its title and buttons used to be cut off with no way to reach them.
- **Menu as a real dialog:** it is announced as a dialog, takes keyboard focus when it opens and hands it back when it closes; game shortcuts pause while it is open.
- **Market:** every resource gets its full name on its own line (they were cut to "Sili…", "Cop…" next to the price chart).
- **Screen readers:** the icon-only buttons (menu, speed, photo mode, fit, city log, hide panel) have real names, the speed buttons and photo mode say whether they are on, and the rule builder, tax slider and market buttons are labelled.
- **Keyboard:** one clear focus ring on everything; the side panel and the city log can be scrolled with the keyboard; Ctrl/Cmd shortcuts such as Ctrl+P (print) no longer toggle photo mode.
- **Reduced motion:** with "reduce motion" on in the system, pulses, blinking and sliding stop.
- **Live weather:** a slow answer for the previous city can no longer overwrite the weather of the city you just switched to (or keep refreshing the old city).
- **Contrast:** market prices, ledger amounts, the red buttons and the grey hint text now reach 4.5:1 (WCAG AA); locked buildings are greyed out without fading their text. Axe now scans all six side panels and the build list.
- **Weather badge:** while the live weather is on its way it says "Loading…" instead of "Weather offline".
- **Small fixes:** "Save" in the menu wrote the save twice; the tutorial no longer says the build list is "on the left" (on phones it is at the bottom).

## Deployment

Static assets on Cloudflare Workers: `npx wrangler deploy`.

## Credits

The city flags and coats of arms come from Wikimedia Commons and are in the public domain. See `assets/symbols/CREDITS.txt`.
