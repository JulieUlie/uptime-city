// Boot, game loop, input.
import { GRID, HOUR_MS, BUILDINGS, RESOURCES, CUR } from './config.js';
import * as G from './game.js';
import { initRender, draw, cam, ui, screenToGrid, burst, demolish, disasterFx, unlockAudio, shootDroneAt, resetWorld, fitView, lookAt, cancelFit, follow, followAt, followNext, followName, stopFollow, ZOOM_MAX, photo, togglePhoto, sim, Q, setQuality, isMuted } from './render.js';
import { initSound, tickSound, toggleMute, placeSound } from './sound.js';
import { loadWeather, initWeatherBadge } from './weather.js';
import { MAPS, MAP_ORDER } from './maps.js';
import * as UI from './ui.js';
import { initStatus, renderStatus, celebrate } from './status.js';
import { makeDialog } from './dialog.js';
import { initTutorial, tickTutorial, startTutorial } from './tutorial.js';
import { applyTheme, tr } from './amish.js';

const cv = document.getElementById('city');
let glide = null;   // where a zoom is gliding to
let speed = 1, acc = 0, last = performance.now(), panelTimer = 0;

// ---------- boot ----------
// Panels sit just below the HUD, which wraps onto more rows on small screens: publish its bottom edge.
const hudEl = document.querySelector('.hud');
const setHudBottom = () => document.documentElement.style.setProperty('--hud-bottom', Math.round(hudEl.getBoundingClientRect().bottom) + 'px');
setHudBottom();
if ('ResizeObserver' in window) new ResizeObserver(setHudBottom).observe(hudEl);
else window.addEventListener('resize', setHudBottom);
// the HUD squeeze is measured again when the width changes or a font arrives (Fredoka, and Friedensdaal's IM Fell
// English, are wider than the fallback: measured too early, Jobs was cut off in the valley)
window.addEventListener('resize', () => UI.fitHud(true));
document.fonts?.ready.then(() => UI.fitHud(true));
document.fonts?.addEventListener?.('loadingdone', () => UI.fitHud(true));

if (!G.load()) G.newGame();
applyTheme(G.S.map);   // Friedensdaal: Pennsylvania Dutch and the plain look, before anything is drawn

// ---------- graphics quality ----------
// Full detail by default. TV browsers start at the lightest level, small devices (2 cores or 2 GB) at light, and
// on "Auto" the game steps down a level whenever it keeps running under ~26 frames a second. ?gfx=0|1|2 forces a level.
const TV = /smart-?tv|tizen|web0s|webos|netcast|hbbtv|bravia|\baft[a-z]{2,}|crkey|googletv|android ?tv|viera|vidaa|philipstv|roku|playstation|xbox|nintendo/i.test(navigator.userAgent);
const GFX_KEY = 'uptime-city-gfx';
let gfx = 'auto';
try { gfx = localStorage.getItem(GFX_KEY) || 'auto'; } catch {}
{ const q = new URLSearchParams(location.search).get('gfx'); if (q === '0' || q === '1' || q === '2' || q === 'auto') gfx = q; }
const autoLevel = () => (TV ? 0 : (navigator.hardwareConcurrency || 8) <= 2 || (navigator.deviceMemory || 8) <= 2 ? 1 : 2);
setQuality(gfx === 'auto' ? autoLevel() : +gfx);
const perf = { since: performance.now(), frames: 0, t0: 0, changed: performance.now() };
function watchFrames(now, gap) {
  if (gfx !== 'auto' || Q.level === 0) return;
  if (gap > 250 || now - perf.changed < 4000) { perf.frames = 0; perf.t0 = now; return; }   // hidden tab, or still settling
  perf.frames++;
  if (now - perf.t0 < 2500) return;
  const fps = perf.frames / ((now - perf.t0) / 1000);
  perf.frames = 0; perf.t0 = now;
  if (fps < 26) { setQuality(Q.level - 1); perf.changed = now; syncGfx(); }
}
initRender(cv);
document.getElementById('s-city').textContent = MAPS[G.S.map].name;
UI.initPanel();
initWeatherBadge();
loadWeather(G.S.map, MAPS[G.S.map].name);
document.addEventListener('layout', () => { glide = null; fitView(true); });
UI.renderBuildList();
UI.renderHud();
UI.renderPanel(true);
G.logs.slice().reverse().forEach(UI.pushLog);
let firstVisit = true;
try { firstVisit = !localStorage.getItem('uptime-city-seen'); localStorage.setItem('uptime-city-seen', '1'); } catch {}
// ---------- menu (Mayor's office) ----------
// A real dialog: focus moves into it when it opens and goes back to where it was when it closes.
const menuEl = document.getElementById('menu');
const { open: openMenu, close: closeMenu } = makeDialog(menuEl);
// the status page is a second dialog; "Show" on one of its problems closes it and brings the camera there
const status = initStatus((i) => { glide = null; endFollow(); lookAt(i % GRID, Math.floor(i / GRID), !calm?.matches); UI.setTool(null); UI.showInspector(innerWidth > 900 ? i : null); });   // on a phone the card would cover the building
if (firstVisit) openMenu();

// ---------- game events → visuals ----------
G.on((type, d) => {
  switch (type) {
    case 'log': UI.pushLog(d); break;
    case 'built': burst(d.x, d.y, 'ring'); burst(d.x, d.y, 'dust'); burst(d.x, d.y, 'confetti'); placeSound(); UI.renderBuildList(); break;
    case 'demolished': demolish(d.x, d.y, d.t); UI.renderBuildList(); break;
    case 'disaster': disasterFx(d); UI.renderBuildList(); UI.renderPanel(); UI.showInspector(null); break;
    case 'cleaned': burst(d % GRID, Math.floor(d / GRID), 'dust'); break;
    case 'repaired': burst(d % GRID, Math.floor(d / GRID), 'confetti'); break;
    case 'coins': burst(d.i % GRID, Math.floor(d.i / GRID), 'text', `+${CUR}${d.amt}`); break;
    case 'produced': burst(d.i % GRID, Math.floor(d.i / GRID), 'text', `+${RESOURCES[d.k].icon}`); break;
    case 'unlock': UI.toast(`🎉 New building: ${BUILDINGS[d].name}`, 'ok'); UI.renderBuildList(); break;
    case 'incident': UI.toast('🚨 Incident! Look for the red ! on the map', 'err'); break;
    case 'goal': celebrate(d); placeSound(); break;
    case 'crafted': UI.toast(`🔧 Crafted ${RESOURCES[d].name}`, 'ok'); break;
    case 'ruleFired': UI.flashRule(d); break;
    case 'reset': applyTheme(G.S.map); resetWorld(); loadWeather(G.S.map, MAPS[G.S.map].name); UI.renderBuildList(); UI.renderPanel(true); UI.showInspector(null); document.getElementById('s-city').textContent = MAPS[G.S.map].name; renderCities(); break;
    case 'rules': case 'integration': UI.renderPanel(); break;
  }
});

// ---------- loop ----------
function frame(now) {
  // the lightest level draws at most 30 frames a second: steady, and it leaves the slow TV processor some air
  if (Q.fps && now - last < 1000 / Q.fps - 3) { requestAnimationFrame(frame); return; }
  watchFrames(now, now - last);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (speed > 0) {
    acc += dt * 1000 * speed;
    let n = 0;
    while (acc >= HOUR_MS && n < 10) { acc -= HOUR_MS; G.tickHour(); n++; }
    G.S._frac = acc / HOUR_MS;
  }
  stepZoom(dt);
  tickSound(dt);
  // one bad frame must never freeze the game: log it and keep the loop running
  try { draw(dt); } catch (e) { console.error('draw', e); }
  UI.animPanel(now / 1000);
  panelTimer += dt;
  if (panelTimer > 0.25) { panelTimer = 0; G.checkGoals(); UI.renderHud(); renderStatus(); UI.renderPanel(); tickTutorial(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// refresh affordability in the build list every couple of seconds
setInterval(() => { UI.renderBuildList(); tickTutorial(); }, 1000);

// ---------- speed ----------
function setSpeed(s) {
  speed = s; sim.speed = s;
  document.querySelectorAll('[data-speed]').forEach((b) => { const on = +b.dataset.speed === s; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
document.querySelectorAll('[data-speed]').forEach((b) => b.onclick = () => setSpeed(+b.dataset.speed));

// ---------- pointer: pan, zoom, hover, click ----------
let drag = null;
const tileAt = (e) => {
  const r = cv.getBoundingClientRect();
  const { gx, gy } = screenToGrid(e.clientX - r.left, e.clientY - r.top);
  const x = Math.floor(gx), y = Math.floor(gy);
  return x >= 0 && y >= 0 && x < GRID && y < GRID ? { x, y } : null;
};
// pinch with two fingers to zoom (towards the middle of the two)
const touches = new Map();
let pinch0 = null;
// wheel, keys and buttons glide to the new zoom; each step adds to where the glide is going
const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)');

const zoomGoal = () => (follow.t ? follow.z : glide ? glide.z : cam.z);
function glideTo(z, sx, sy) {
  z = Math.max(0.25, Math.min(ZOOM_MAX, z));
  if (follow.t || calm?.matches) { glide = null; zoomTo(z, sx, sy); return; }
  cancelFit(); glide = { z, sx, sy };
}
function stepZoom(dt) {
  if (!glide) return;
  if (follow.t) { glide = null; return; }
  const { z, sx, sy } = glide, r = Math.log(z / cam.z);
  if (Math.abs(r) < 0.004) { glide = null; zoomTo(z, sx, sy); } else zoomTo(cam.z * Math.exp(r * (1 - Math.exp(-dt * 13))), sx, sy);
}
function zoomTo(z, sx, sy) {
  z = Math.max(0.25, Math.min(ZOOM_MAX, z));
  if (follow.t) { follow.z = z; return; }                    // following someone: stay on them, just change the zoom
  const wx = sx / cam.z - cam.x, wy = sy / cam.z - cam.y;
  cam.z = z; cam.x = sx / z - wx; cam.y = sy / z - wy;
}
cv.addEventListener('pointerdown', (e) => {
  unlockAudio();
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    const [a, b] = [...touches.values()];
    pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: follow.t ? follow.z : cam.z };
    if (drag) drag.pinch = true;
    return;
  }
  drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }; cv.setPointerCapture(e.pointerId);
});
const dropTouch = (e) => { touches.delete(e.pointerId); if (touches.size < 2) pinch0 = null; };
cv.addEventListener('pointercancel', (e) => { dropTouch(e); drag = null; });
cv.addEventListener('pointermove', (e) => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch0 && touches.size === 2) {
    cancelFit(); glide = null;
    const [a, b] = [...touches.values()], r = cv.getBoundingClientRect();
    zoomTo(pinch0.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch0.d, (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2);
    return;
  }
  { const r = cv.getBoundingClientRect(); ui.mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; }   // for drone sounds
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) { drag.moved = true; cv.classList.add('dragging'); }
    if (drag.moved && !drag.pinch) { cancelFit(); glide = null; endFollow(); cam.x = drag.cx + dx / cam.z; cam.y = drag.cy + dy / cam.z; }
  }
  const t = tileAt(e);
  if (t) {
    let ok = true;
    if (ui.tool?.startsWith('disaster:')) ok = true;
    else if (ui.tool && ui.tool !== 'bulldoze') ok = G.isLot(t.x, t.y) && !G.tile(t.x, t.y);
    if (ui.tool === 'bulldoze') ok = !!G.tile(t.x, t.y);
    ui.hover = { ...t, ok };
  } else ui.hover = null;
});
cv.addEventListener('pointerup', (e) => {
  dropTouch(e);
  cv.classList.remove('dragging');
  const wasDrag = drag?.moved || drag?.pinch, had = !!drag; drag = null;
  if (wasDrag || !had) return;
  // drones overhead can be clicked: they come down and explode (radius 3)
  { const r = cv.getBoundingClientRect(); if (shootDroneAt(e.clientX - r.left, e.clientY - r.top, (x, y) => G.castDisaster('drone', x, y))) { UI.toast('💥 Drone hit! It is coming down…', 'err'); return; } }
  // no tool in hand: a click on someone in the street follows them with the camera
  if (!ui.tool) { const r = cv.getBoundingClientRect(); if (followAt(e.clientX - r.left - r.width / 2 + r.width / 2, e.clientY - r.top)) { syncFollow(); return; } }
  const t = tileAt(e);
  if (!t) { UI.showInspector(null); return; }
  if (ui.tool?.startsWith('disaster:')) {
    const err = G.castDisaster(ui.tool.slice(9), t.x, t.y);
    if (err) UI.toast(err, 'err'); else UI.setTool(null);
    return;
  }
  // rubble on a street: one click clears it
  if (G.hasRubble(t.x + t.y * GRID)) { const err = G.clean(t.x + t.y * GRID); if (err) UI.toast(err, 'err'); return; }
  if (ui.tool === 'bulldoze') { const err = G.bulldoze(t.x, t.y); if (err) UI.toast(err, 'err'); return; }
  if (ui.tool) {
    const err = G.place(ui.tool, t.x, t.y);
    if (err) UI.toast(err, 'err');
    else if (!e.shiftKey && G.canAfford(BUILDINGS[ui.tool])) { /* keep tool for quick repeated placement */ }
    return;
  }
  const i = G.mainIndex(t.x + t.y * GRID);
  if (G.S.tiles[i]) UI.showInspector(i); else UI.showInspector(null);
});
cv.addEventListener('pointerleave', () => { ui.hover = null; ui.mouse = null; });
cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  cancelFit();
  // zoom towards the cursor
  const r = cv.getBoundingClientRect(), sx = e.clientX - r.left - r.width / 2, sy = e.clientY - r.top - r.height / 2;
  glideTo(zoomGoal() * (e.deltaY < 0 ? 1.1 : 0.9), sx, sy);
}, { passive: false });

// ---------- keyboard ----------
window.addEventListener('keydown', (e) => {
  unlockAudio();
  if (e.target.matches('input, select, textarea')) return;
  // browser shortcuts (Ctrl+P prints, Ctrl+F finds) are not game shortcuts
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'm' || e.key === 'M') { if (!e.repeat) { toggleMute(); syncSound(); } return; }   // also while the Mayor's office is open
  if (e.key === 'Escape') { if (status.isOpen()) { status.close(); return; } UI.setTool(null); UI.showInspector(null); closeMenu(); return; }
  // while the Mayor's office is open the game behind it does not react to keys
  if (!menuEl.hidden) return;
  if (e.key === 'u') { if (status.isOpen()) status.close(); else status.open(); return; }
  if (status.isOpen()) return;
  if (e.key === ' ') { e.preventDefault(); setSpeed(speed ? 0 : 1); }
  if (e.key === 'f') { endFollow(); glide = null; fitView(true); }
  if (e.key === 'c') { if (followNext()) syncFollow(); }
  // zoom: + and −, and for TV remotes (no scroll wheel) Page Up/Down and the channel buttons (Tizen 427/428, webOS 33/34)
  if (e.key === '+' || e.key === '=' || e.key === 'PageUp' || e.key === 'ChannelUp' || e.keyCode === 427) { e.preventDefault(); zoomStep(1.2); }
  if (e.key === '-' || e.key === 'PageDown' || e.key === 'ChannelDown' || e.keyCode === 428) { e.preventDefault(); zoomStep(1 / 1.2); }
  // arrow keys move the map when no button has focus (with a button focused they move between buttons, as remotes expect)
  const pan = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (pan && (document.activeElement === document.body || document.activeElement === cv)) {
    e.preventDefault(); endFollow(); cancelFit(); const step = 80 / cam.z; cam.x += pan[0] * step; cam.y += pan[1] * step;
  }
  if (e.key === 'p') { togglePhoto(); syncPhoto(); }
  if (e.key === 'b') UI.setTool(ui.tool === 'bulldoze' ? null : 'bulldoze');
  if (e.key === '1') setSpeed(1); if (e.key === '2') setSpeed(3); if (e.key === '3') setSpeed(8);
});

// ---------- buttons ----------
document.getElementById('tool-bulldoze').onclick = () => UI.setTool(ui.tool === 'bulldoze' ? null : 'bulldoze');
// following a citizen: the camera button lights up and a little badge says who, with a button to stop
const followBadge = document.getElementById('follow-badge'), followBtn = document.getElementById('btn-follow');
function syncFollow() {
  const on = !!follow.t;
  followBtn.classList.toggle('on', on); followBtn.setAttribute('aria-pressed', on);
  followBadge.hidden = !on;
  if (on) document.getElementById('follow-who').textContent = tr('Following ' + followName(follow.t));
}
function endFollow() { if (follow.t) { stopFollow(); syncFollow(); } }
followBtn.onclick = () => { if (follow.t) endFollow(); else if (followNext()) syncFollow(); };
document.getElementById('follow-next').onclick = () => { if (followNext()) syncFollow(); };
document.getElementById('follow-stop').onclick = endFollow;
setInterval(() => { if (!follow.t && !followBadge.hidden) syncFollow(); }, 500);   // they went home, or a new city
const syncPhoto = () => { const b = document.getElementById('btn-photo'); document.body.classList.toggle('photo', photo.on); b.classList.toggle('on', photo.on); b.setAttribute('aria-pressed', photo.on); };
syncPhoto();
// mute: one button (and M) for every sound in the game, remembered for next time
const soundBtn = document.getElementById('btn-sound');
const syncSound = () => soundBtn.setAttribute('aria-pressed', isMuted());
initSound(); syncSound();
soundBtn.onclick = () => { unlockAudio(); toggleMute(); syncSound(); };
document.getElementById('btn-photo').onclick = () => { togglePhoto(); syncPhoto(); };
document.getElementById('btn-fit').onclick = () => { glide = null; fitView(true); };
function zoomStep(f) { glideTo(zoomGoal() * f, 0, 0); }
document.getElementById('btn-zoom-in').onclick = () => zoomStep(1.25);
document.getElementById('btn-zoom-out').onclick = () => zoomStep(1 / 1.25);
document.getElementById('btn-menu').onclick = openMenu;
document.getElementById('m-close').onclick = () => { closeMenu(); initTutorial(); };
document.getElementById('m-tut').onclick = () => { closeMenu(); startTutorial(); };
if (!firstVisit) initTutorial();
const gfxSel = document.getElementById('m-gfx');
function syncGfx() { gfxSel.value = gfx === 'auto' ? 'auto' : String(Q.level); }
syncGfx();
gfxSel.onchange = () => {
  gfx = gfxSel.value;
  try { localStorage.setItem(GFX_KEY, gfx); } catch {}
  setQuality(gfx === 'auto' ? autoLevel() : +gfx);
  perf.changed = performance.now();
};
document.getElementById('m-save').onclick = () => { const ok = G.save(); UI.toast(ok ? '💾 Saved!' : 'Could not save in this browser', ok ? 'ok' : 'err'); };
const CITY_ICONS = { antwerpen: '⚓', brussel: '⚛️', gent: '🏰', oasis: '🐐', amish: '🐴' };
function renderCities() {
  const box = document.getElementById('cities');
  box.innerHTML = MAP_ORDER.map((id) => `<button class="city ${G.S.map === id ? 'current' : ''}" data-city="${id}"><div class="band" style="background:${MAPS[id].color}"></div><span class="ic">${CITY_ICONS[id]}</span><b>${MAPS[id].name}</b><small>${MAPS[id].tagline}</small></button>`).join('');
  box.querySelectorAll('.city').forEach((b) => b.onclick = () => {
    // only what the player built counts: landmarks and the starting houses (base) are part of every new city
    const started = G.buildingsList().some((x) => !BUILDINGS[x.type].landmark && !BUILDINGS[x.type].base) || G.S.day > 1;
    if (started && !confirm(tr(`Start a new city in ${MAPS[b.dataset.city].name}? Your current city will be lost.`))) return;
    G.wipe(b.dataset.city); closeMenu(); initTutorial();
  });
}
renderCities();
document.getElementById('console-toggle').onclick = (e) => {
  const c = document.getElementById('console'), btn = e.currentTarget;
  const open = !c.classList.toggle('collapsed');
  btn.textContent = open ? '▾' : '▴';
  const label = open ? 'Hide the city log' : 'Show the city log';
  btn.title = label; btn.setAttribute('aria-label', label); btn.setAttribute('aria-expanded', open);
};
window.addEventListener('beforeunload', () => G.save());

// dust storms announce themselves
window.addEventListener('duststorm', (e) => UI.toast(e.detail === 'start' ? '🌪️ A dust storm is rolling in…' : '🌤️ The dust storm has passed', e.detail === 'start' ? 'err' : 'ok'));
