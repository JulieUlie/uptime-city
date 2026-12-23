// Ambient sound: a quiet city that comes closer as you zoom in. Everything is synthesised (no audio files) and goes
// through the one master volume in render.js, so the mute button silences all of it, disasters and drones included.
import { GRID } from './config.js';
import { weather } from './weather.js';
import { S, mapInfo, isPark } from './game.js';
import { audioBus, isMuted, setMuted, cam, sim, taxis, screenToGrid, inWater, nightFactor, ZOOM_MAX } from './render.js';

const KEY = 'uptime-city-muted';
let A = null, timer = 0, nextBird = 5, nextPass = 4, nextBell = 25;
export const level = { near: 0, traffic: 0, water: 0, green: 0 };   // what the mix is based on, 0 to 1

export function initSound() { try { setMuted(localStorage.getItem(KEY) === '1'); } catch {} }
export function toggleMute() {
  setMuted(!isMuted());
  try { localStorage.setItem(KEY, isMuted() ? '1' : '0'); } catch {}
  return isMuted();
}
// no sound from a tab nobody is looking at
document.addEventListener('visibilitychange', () => { const b = audioBus(); if (b) document.hidden ? b.ac.suspend() : b.ac.resume(); });

// a few seconds of soft noise that loops without a seam
function noiseLoop(ac, secs, brown) {
  const n = Math.floor(ac.sampleRate * secs), f = Math.floor(ac.sampleRate * 0.5), raw = new Float32Array(n + f); let y = 0;
  for (let i = 0; i < raw.length; i++) { const w = Math.random() * 2 - 1; if (brown) { y = (y + 0.02 * w) / 1.02; raw[i] = y * 3.5; } else raw[i] = w * 0.5; }
  const b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = i < f ? raw[i] * Math.sqrt(i / f) + raw[n + i] * Math.sqrt(1 - i / f) : raw[i];
  return b;
}
function build() {
  const bus = audioBus(); if (!bus) return null;
  const { ac, master } = bus, brown = noiseLoop(ac, 7, true), white = noiseLoop(ac, 5, false);
  const layer = (buf, type, freq, q) => { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = buf; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0; s.connect(f); f.connect(g); g.connect(master); s.start(0, Math.random() * 4); return { f, g }; };
  return { ac, master, white, air: layer(brown, 'lowpass', 320, 0.3), road: layer(brown, 'bandpass', 210, 0.5), water: layer(white, 'bandpass', 620, 0.6), rain: layer(white, 'highpass', 2600, 0.3) };
}
// one short soft sound: fn builds it into a gain that is panned and cleaned up again
function once(vol, pan, secs, fn) {
  const { ac, master } = A, g = ac.createGain(), p = ac.createStereoPanner ? ac.createStereoPanner() : null; g.gain.value = vol;
  if (p) { p.pan.value = Math.max(-0.7, Math.min(0.7, pan)); g.connect(p); p.connect(master); } else g.connect(master);
  fn(ac, g, ac.currentTime + 0.02); setTimeout(() => (p || g).disconnect(), secs * 1000 + 300);
}
function tone(ac, out, t, f0, f1, dur, vol, type = 'sine') {
  const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.02, dur * 0.3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.02);
}
const chirp = (ac, out, t) => { const f = 2300 + Math.random() * 900, n = 2 + Math.floor(Math.random() * 3); for (let k = 0; k < n; k++) tone(ac, out, t + k * 0.13, f * (1 + k * 0.03), f * 1.22, 0.07, 1); };
const gull = (ac, out, t) => { for (let k = 0; k < 2; k++) tone(ac, out, t + k * 0.34, 1150, 780, 0.26, 0.7, 'triangle'); };
const cricket = (ac, out, t) => { for (let k = 0; k < 9; k++) tone(ac, out, t + k * 0.055 + (k > 4 ? 0.25 : 0), 4100, 4150, 0.03, 0.6); };
const bell = (ac, out, t) => { for (const d of [0, 0.22]) for (const [f, v] of [[1320, 0.6], [2660, 0.2], [3950, 0.07]]) tone(ac, out, t + d, f, f * 0.998, 0.7, v); };
const hooves = (ac, out, t) => { for (let k = 0; k < 6; k++) tone(ac, out, t + k * 0.21 + (k % 2) * 0.05, 640 - (k % 2) * 90, 330, 0.05, 0.9, 'triangle'); };
function passBy(ac, out, t) {
  const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = A.white; f.type = 'bandpass'; f.Q.value = 0.8;
  f.frequency.setValueAtTime(300, t); f.frequency.linearRampToValueAtTime(560, t + 0.9); f.frequency.linearRampToValueAtTime(260, t + 2.2);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.9); g.gain.linearRampToValueAtTime(0, t + 2.2); s.connect(f); f.connect(g); g.connect(out); s.start(t, Math.random() * 2, 2.3);
}
// a soft wooden "tock" when something is put on the board
export function placeSound() { if (A && !isMuted()) once(0.16, 0, 0.3, (ac, out, t) => { tone(ac, out, t, 420, 210, 0.09, 0.9, 'triangle'); tone(ac, out, t + 0.07, 640, 600, 0.12, 0.35); }); }

// what is around the middle of the view? called a few times a second
function listen() {
  const { gx, gy } = screenToGrid(cam.w / 2, cam.h / 2), n = Math.log(Math.max(1, cam.z / cam.fit)) / Math.log(ZOOM_MAX / cam.fit);
  level.near = Math.max(0, Math.min(1, n));
  const reach = 9 - 5.5 * level.near; let cars = 0, tram = null, pan = 0;
  for (const t of taxis) { if (!t.rp || t.kind === 'walker' || t.kind === 'plain' || t.kind === 'goat' || t.kind === 'patrol') continue; const d = Math.hypot(t.rp.gx - gx, t.rp.gy - gy); if (d < reach) { cars += (t.v ?? 1) * (1 - d / reach); pan = (t.rp.gx - gx - t.rp.gy + gy) / reach; } }
  for (const t of taxis) if (t.kind === 'tram' && Math.hypot(t.px - gx, t.py - gy) < reach) tram = t;
  let wet = 0, green = 0, all = 0; const R = Math.round(reach * 0.6);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const X = Math.floor(gx) + x, Y = Math.floor(gy) + y; if (X < 0 || Y < 0 || X >= GRID || Y >= GRID) continue; all++; if (inWater(X, Y)) wet++; else if (isPark(X, Y)) green++; }
  level.traffic = sim.speed ? Math.min(1, cars / 3.2) : 0; level.water = all ? Math.min(1, wet / all * 2.2) : 0; level.green = all ? Math.min(1, green / all * 2.5) : 0;
  return { tram, pan, cars };
}
export function tickSound(dt) {
  if (!audioBus()) return;                    // nothing plays before the first click or key press (browsers insist)
  if (!A) A = build();
  timer -= dt; if (timer > 0 || isMuted()) return; timer = 0.25;
  const { tram, pan, cars } = listen(), z = level.near, t = A.ac.currentTime, set = (l, v) => l.g.gain.setTargetAtTime(v, t, 0.6), farm = mapInfo().farm, night = nightFactor(S.hour);
  // far away: a hum you hardly notice. Close by: tyres, water and birds you can place
  set(A.air, (0.08 + 0.17 * z) * (farm ? 0.6 : 1) * (1 - 0.35 * night) + Math.min(0.06, (weather.wind || 0) / 700));
  set(A.road, farm ? 0 : level.traffic * (0.04 + 0.85 * z) * (1 - 0.3 * night)); A.road.f.frequency.setTargetAtTime(190 + 170 * z, t, 0.8);
  set(A.water, level.water * (0.01 + 0.1 * z) * (0.75 + 0.25 * Math.sin(t * 0.7)));
  set(A.rain, ({ drizzle: 0.02, rain: 0.04, storm: 0.055 }[weather.kind] || 0) * (0.6 + 0.4 * z));
  const dry = !['rain', 'storm', 'snow'].includes(weather.kind), rnd = (a, b) => a + Math.random() * (b - a);
  if ((nextBird -= 0.25) < 0) {
    nextBird = rnd(7, 18) - z * 3; const v = 0.012 + 0.045 * z, p = rnd(-0.6, 0.6);
    if (dry && night < 0.3) level.water > 0.45 && !mapInfo().desert && Math.random() < 0.5 ? once(v * 0.7, p, 1, gull) : once(v * (0.6 + 0.6 * level.green), p, 1, chirp);
    else if (dry && night > 0.7 && (level.green > 0.15 || farm)) once(v * 0.35, p, 1, cricket);
  }
  if (sim.speed && z > 0.25 && cars > 0.5 && (nextPass -= 0.25) < 0) { nextPass = rnd(4, 10); once((farm ? 0.09 : 0.1) * z, pan, 2.6, farm ? hooves : passBy); }
  if (sim.speed && tram && z > 0.3 && (nextBell -= 0.25) < 0) { nextBell = rnd(35, 80); once(0.05 * z, pan, 1.4, bell); }
}
