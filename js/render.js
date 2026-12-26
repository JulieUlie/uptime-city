// Canvas renderer: a toy board-game city in isometric view.
import { GRID, TILE_W, TILE_H, BUILDINGS, DISASTERS } from './config.js';
import { weather } from './weather.js';
import { puffSprite, PUFFS, flameSprite, chunk, spark, isHot, makeBolt, drawBolt, twister, crack, saucer } from './fx.js';
import { ferriesOf, marinaOf, railOf, landmarksOf } from './maps.js';
import { S, D, isRoad, isWater, isPark, isLot, buildingsList, efficiency, mapInfo, terrain } from './game.js';

// HH is a let: while a building is drawn it is shrunk by TALL and the drawing is stretched back,
// so footprints stay the same but everything that rises from the ground gets TALL x higher.
const HW = TILE_W / 2, HH0 = TILE_H / 2;
let HH = HH0;
const TALL = 1.4;
// level of detail: when zoomed out, skip details nobody can see anyway
let lod = false;
let cv, ctx, W = 0, H = 0, dpr = 1;
export const cam = { x: 0, y: 0, z: 1, fit: 1, w: 0, h: 0 };   // fit: the zoom that shows the whole board; w, h: the canvas on the page
export const sim = { speed: 1 };
let frameDt = 0.016;
export const ui = { hover: null, tool: null, selected: null };
const particles = [];
// Smoke, exhaust and sparks given off while an object is drawn take that object's depth, so they are painted in the
// depth order with everything else: a building in front hides the smoke of what stands behind it.
let curD = null;
particles.push = function (...ps) { if (curD != null) for (const p of ps) if (p.d == null) p.d = curD; return Array.prototype.push.apply(this, ps); };
export const taxis = [];
const boats = [];
let time = 0;

const BANDS = ['#8b5a2b', '#7cc6e8', '#e87aa8', '#f29e4c', '#e05a5a', '#f2c94c', '#3fa77c', '#2f5fa8'];
const PASTELS = ['#f2a65a', '#f7c873', '#e98b7b', '#9fd3c7', '#f4b6c2', '#c9b6e4', '#a8d08d', '#f6e7a1'];

// ---------- helpers ----------
export function toScreen(gx, gy) { return { x: (gx - gy) * HW, y: (gx + gy) * HH }; }
export function screenToGrid(sx, sy) {
  const wx = (sx - W / 2) / cam.z - cam.x, wy = (sy - H / 2) / cam.z - cam.y;
  return { gx: (wx / HW + wy / HH) / 2, gy: (wy / HH - wx / HW) / 2 };
}
function shade(hex, f) {
  let r, g, b;
  if (hex[0] === 'r') [r, g, b] = hex.match(/\d+/g).map(Number);          // shade of a shade: rgb(...) in, rgb(...) out
  else { const n = parseInt(hex.slice(1), 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  if (f < 0) { r *= 1 + f; g *= 1 + f; b *= 1 + f; } else { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
// soft, photo-like edges instead of cartoon ink lines
const INK = 'rgba(42,34,28,0.42)';
function poly(pts, fill, stroke = INK, lw = 0.7) {
  if (stroke === '#3b2f2a') { stroke = INK; lw *= 0.6; }
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.stroke(); }
}
const hash = (n) => { n = (n ^ 61) ^ (n >>> 16); n *= 9; n ^= n >>> 4; n *= 0x27d4eb2d; return (n ^ (n >>> 15)) >>> 0; };

// box on a tile: centre (cx, cy) of footprint, footprint fraction f, base z0, height h
function box(cx, cy, f, z0, h, col) {
  const t = [cx, cy - HH * f], r = [cx + HW * f, cy], b = [cx, cy + HH * f], l = [cx - HW * f, cy];
  const up = (p, z) => [p[0], p[1] - z];
  const z1 = z0 + h;
  const fg = (k) => { if (lod) return shade(col, k); const g = ctx.createLinearGradient(0, cy - z1, 0, cy + HH * f - z0); g.addColorStop(0, shade(col, k + 0.07)); g.addColorStop(1, shade(col, k - 0.08)); return g; };
  poly([up(l, z0), up(b, z0), up(b, z1), up(l, z1)], fg(-0.18));
  poly([up(b, z0), up(r, z0), up(r, z1), up(b, z1)], fg(-0.05));
  poly([up(t, z1), up(r, z1), up(b, z1), up(l, z1)], shade(col, 0.15));
  if (!lod && h >= 18 && f >= 0.25) {
    ctx.strokeStyle = 'rgba(0,0,0,0.09)'; ctx.lineWidth = 0.8; ctx.beginPath();
    for (let zz = z0 + 11; zz < z1 - 4; zz += 11) { const A = up(l, zz), Bq = up(b, zz), C = up(r, zz); ctx.moveTo(A[0], A[1]); ctx.lineTo(Bq[0], Bq[1]); ctx.lineTo(C[0], C[1]); }
    ctx.stroke();
    // darker plinth at street level and a light cornice under the roof
    if (z0 === 0) poly([up(l, 0), up(b, 0), up(r, 0), up(r, 2.5), up(b, 2.5), up(l, 2.5)], 'rgba(40,30,20,0.18)', null);
    if (!Q.flat) {
      // the street keeps light away from the foot of a wall, and the shaded wall gets darker towards its far edge
      if (z0 === 0) for (const [p, q] of [[l, b], [b, r]]) {
        const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], sl = (q[1] - p[1]) / (q[0] - p[0]), n = [sl, -1], d = 10 / (1 + sl * sl);
        const ao = ctx.createLinearGradient(m[0], m[1], m[0] + n[0] * d, m[1] + n[1] * d); ao.addColorStop(0, 'rgba(26,20,16,0.34)'); ao.addColorStop(1, 'rgba(26,20,16,0)');
        poly([p, q, up(q, 14), up(p, 14)], ao, null);
      }
      const far = ctx.createLinearGradient(l[0], 0, b[0], 0); far.addColorStop(0, 'rgba(24,26,44,0.2)'); far.addColorStop(0.7, 'rgba(24,26,44,0)');
      poly([up(l, z0), up(b, z0), up(b, z1), up(l, z1)], far, null);
      ctx.strokeStyle = 'rgba(255,248,230,0.4)'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(b[0], b[1] - z0 - 2.5); ctx.lineTo(b[0], b[1] - z1); ctx.stroke();   // the corner nearest to you catches the light
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.2; ctx.beginPath();
    const A = up(l, z1 - 1), Bq = up(b, z1 - 1), C = up(r, z1 - 1); ctx.moveTo(A[0], A[1]); ctx.lineTo(Bq[0], Bq[1]); ctx.lineTo(C[0], C[1]); ctx.stroke();
  }
  return { t: up(t, z1), r: up(r, z1), b: up(b, z1), l: up(l, z1), lb: up(l, z0), bb: up(b, z0), rb: up(r, z0), z1 };
}
// Dressed stone for churches and towers (B: what box() returned): thin mortar courses with staggered joints on
// both visible faces, a lit front arris and shaded side arrises, weathering darker towards the foot. Baked with the
// building, so it costs nothing per frame.
function masonry(B, step = 2.4) {
  if (lod || Q.flat) return;
  const L = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const H = B.bb[1] - B.b[1];
  if (H < 6) return;
  const n = Math.floor(H / step);
  ctx.lineWidth = 0.16; ctx.strokeStyle = 'rgba(70,52,34,0.2)'; ctx.beginPath();
  for (let k = 1; k < n; k++) {
    const u = k / n, A = L(B.lb, B.l, u), C = L(B.bb, B.b, u), D = L(B.rb, B.r, u);
    ctx.moveTo(A[0], A[1]); ctx.lineTo(C[0], C[1]); ctx.lineTo(D[0], D[1]);
    // head joints, every other course shifted half a block
    const u2 = (k + 1) / n;
    for (const [P, Q2] of [[A, C], [C, D]]) for (let j = (k % 2 ? 0.5 : 1); j < 6; j += 1) {
      const t = j / 6, p = L(P, Q2, t), dz = (u2 - u) * H;
      ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - dz);
    }
  }
  ctx.stroke();
  const wg = ctx.createLinearGradient(0, B.bb[1], 0, B.b[1]);
  wg.addColorStop(0, 'rgba(60,50,35,0.16)'); wg.addColorStop(0.3, 'rgba(60,50,35,0.04)'); wg.addColorStop(1, 'rgba(255,255,255,0.05)');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.moveTo(B.lb[0], B.lb[1]); ctx.lineTo(B.bb[0], B.bb[1]); ctx.lineTo(B.rb[0], B.rb[1]); ctx.lineTo(B.r[0], B.r[1]); ctx.lineTo(B.b[0], B.b[1]); ctx.lineTo(B.l[0], B.l[1]); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 0.5;
  ctx.strokeStyle = 'rgba(255,250,235,0.55)'; ctx.beginPath(); ctx.moveTo(B.bb[0], B.bb[1]); ctx.lineTo(B.b[0], B.b[1]); ctx.stroke();
  ctx.strokeStyle = 'rgba(40,30,20,0.35)'; ctx.beginPath(); ctx.moveTo(B.lb[0], B.lb[1]); ctx.lineTo(B.l[0], B.l[1]); ctx.moveTo(B.rb[0], B.rb[1]); ctx.lineTo(B.r[0], B.r[1]); ctx.stroke();
}
// a spire's two visible faces (apex ap over the corners l, b, r): slate or stone ribs and courses, lit on the right
function spireRibs(l, b, r, ap, n = 6) {
  if (lod || Q.flat) return;
  ctx.lineWidth = 0.2; ctx.strokeStyle = 'rgba(50,40,30,0.3)'; ctx.beginPath();
  for (const [a, c] of [[l, b], [b, r]]) for (let k = 1; k < n; k++) { const u = k / n, p = [a[0] + (c[0] - a[0]) * u, a[1] + (c[1] - a[1]) * u]; ctx.moveTo(p[0], p[1]); ctx.lineTo(ap[0], ap[1]); }
  for (let k = 1; k < 10; k++) { const u = k / 10, f = (p) => [p[0] + (ap[0] - p[0]) * u, p[1] + (ap[1] - p[1]) * u], A = f(l), B2 = f(b), C = f(r); ctx.moveTo(A[0], A[1]); ctx.lineTo(B2[0], B2[1]); ctx.lineTo(C[0], C[1]); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,250,235,0.5)'; ctx.lineWidth = 0.45; ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(ap[0], ap[1]); ctx.stroke();
}
// window on the right face (u along face 0..1, v height px from base)
function winR(cx, cy, f, z, u, w, v, h, lit) {
  const bx = cx + HW * f * u, by = cy + HH * f - HH * f * u - z - v;
  const pts = [[bx, by], [bx + HW * f * w, by - HH * f * w], [bx + HW * f * w, by - HH * f * w - h], [bx, by - h]];
  windowPoly(pts, lit);
}
function winL(cx, cy, f, z, u, w, v, h, lit) {
  const bx = cx - HW * f + HW * f * u, by = cy + HH * f * u - z - v;
  const pts = [[bx, by], [bx + HW * f * w, by + HH * f * w], [bx + HW * f * w, by + HH * f * w - h], [bx, by - h]];
  windowPoly(pts, lit);
}
const lights = [];
lights.push = function (...items) {
  if (ghost) {
    const op = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'source-over';
    for (const L of items) {
      if (L.glow) ctx.drawImage(glowSprite(L.col, L.a), L.x - L.r, L.y - L.r, L.r * 2, L.r * 2);
      else poly(L, L.fill || '#ffd97a', null);
    }
    ctx.globalCompositeOperation = op;
  }
  return Array.prototype.push.apply(this, items);
};
// every pane catches something different: clear or overcast sky, a warm evening sky, the facade across the
// street, a dark room behind the glass; some have a curtain drawn or a blind half down, and a sun glint
const GLASS = [
  ['#e4f3fa', '#8fbdd6', '#4f7d99'],   // clear sky
  ['#e4f3fa', '#8fbdd6', '#4f7d99'],
  ['#f0f2f2', '#c3ccd2', '#7d8a94'],   // overcast
  ['#8aa3b3', '#3e5566', '#25323d'],   // dark room
  ['#f6e6cf', '#c9b9a8', '#6f7f8f'],   // warm sky
  ['#dcecf4', '#9fb8c6', '#7d6a5a'],   // facade across the street in the lower half
  ['#cfe6f2', '#6f9ec0', '#2f5878'],   // deep blue
];
const CURTAINS = ['#c94a3c', '#e8dcc0', '#3d6b4f', '#d9b26a', '#7d5aa8', '#f2efe8'];
// lamp light behind the glass: mostly warm, a few bright kitchens, now and then the blue of a television
const LAMPLIGHT = ['#ffd58a', '#ffc870', '#ffe2a8', '#f8b862', '#ffd58a', '#ffedc8', '#f3c27a', '#b9d3f2'];
const Q2flat = () => Q.flat;   // inside windowPoly the name Q is taken by the pane's own coordinates
function windowPoly(pts, lit) {
  const [a, b, c, d] = pts, h = a[1] - d[1];
  const r = hash(((a[0] * 7.3) | 0) * 131 + ((a[1] * 3.1) | 0) * 71 + ((b[0] * 5.7) | 0) * 13);
  if (lit) pts.fill = LAMPLIGHT[(r >>> 14) % LAMPLIGHT.length];
  if (lod) { if (lit) lights.push(pts); return; }   // zoomed out: unlit windows are invisible anyway
  const kind = r % GLASS.length, G3 = GLASS[kind];
  const g = ctx.createLinearGradient(0, d[1], 0, a[1]);
  g.addColorStop(0, G3[0]); g.addColorStop(0.45, G3[1]);
  if (kind === 5) { g.addColorStop(0.55, G3[1]); g.addColorStop(0.56, '#a8907a'); }
  g.addColorStop(1, G3[2]);
  poly(pts, g, 'rgba(250,246,236,0.95)', 0.9);
  const Q = (u, v) => [a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v];   // u across, v up
  if (h > 3.5) {
    if (kind === 2 || kind === 0) { ctx.fillStyle = 'rgba(255,255,255,0.4)'; const p = Q(0.35 + ((r >>> 3) % 4) * 0.1, 0.72); ctx.beginPath(); ctx.ellipse(p[0], p[1], Math.abs(b[0] - a[0]) * 0.22, h * 0.08, 0, 0, 7); ctx.fill(); }   // a cloud
    if (((r >>> 5) & 3) === 0) { const side = (r >>> 7) & 1, u0 = side ? 0.68 : 0, u1 = side ? 1 : 0.32;                  // curtain
      poly([Q(u0, 0.04), Q(u1, 0.04), Q(u1, 0.96), Q(u0, 0.96)], CURTAINS[(r >>> 8) % CURTAINS.length], null); }
    else if (((r >>> 5) & 7) === 1) poly([Q(0, 0.62), Q(1, 0.62), Q(1, 0.98), Q(0, 0.98)], '#e6dcc6', null);           // blind half down
    if ((r >>> 11) & 1) { ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 0.5; ctx.beginPath(); const p = Q(0.15, 0.55), q = Q(0.45, 0.9); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }   // sun glint
  }
  if (h > 3.5 && !Q2flat()) {
    // the pane lies back in the wall: the lintel and one side throw a shadow on it
    poly([Q(0, 0.8), Q(1, 0.8), Q(1, 1), Q(0, 1)], 'rgba(18,24,34,0.4)', null);
    poly([Q(0, 0), Q(0.13, 0), Q(0.13, 0.8), Q(0, 0.8)], 'rgba(18,24,34,0.24)', null);
  }
  if (h > 5) {
    // mullion and transom
    ctx.strokeStyle = 'rgba(250,246,236,0.85)'; ctx.lineWidth = 0.6; ctx.beginPath();
    ctx.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); ctx.lineTo((c[0] + d[0]) / 2, (c[1] + d[1]) / 2);
    ctx.moveTo(d[0] + (a[0] - d[0]) * 0.35, d[1] + (a[1] - d[1]) * 0.35); ctx.lineTo(c[0] + (b[0] - c[0]) * 0.35, c[1] + (b[1] - c[1]) * 0.35);
    ctx.stroke();
  }
  // stone sill
  ctx.strokeStyle = 'rgba(60,50,40,0.55)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(a[0] - 0.5, a[1] + 0.8); ctx.lineTo(b[0] + 0.5, b[1] + 0.8); ctx.stroke();
  if (h > 3.5) { ctx.strokeStyle = 'rgba(255,252,242,0.85)'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(a[0] - 0.4, a[1] + 0.35); ctx.lineTo(b[0] + 0.4, b[1] + 0.35); ctx.stroke(); }
  // the light shines through the two panes, so the frame and the middle post stay visible after dark
  if (lit) for (const [u0, u1] of [[0.09, 0.46], [0.54, 0.91]]) lights.push(Object.assign([Q(u0, 0.07), Q(u1, 0.07), Q(u1, 0.93), Q(u0, 0.93)], { fill: pts.fill }));
}

// ---------- particles ----------
export function burst(gx, gy, kind, text) {
  const p = toScreen(gx + 0.5, gy + 0.5);
  if (kind === 'confetti') {
    for (let i = 0; i < 34; i++) (ghost ? [] : particles).push({ x: p.x, y: p.y - 20, vx: (Math.random() - 0.5) * 4.4, vy: -Math.random() * 4 - 1.4, life: 1.3 + Math.random() * 0.5, col: PASTELS[i % PASTELS.length], kind: 'paper', g: 0.075, drag: 0.965, sp: 9 + Math.random() * 8, ph: Math.random() * 7 });
  } else if (kind === 'ring') {
    if (!ghost) particles.push({ x: p.x, y: p.y, vx: 0, vy: 0, g: 0, life: 0.55, life0: 0.55, r: HW * 1.5, col: '#fff8e6', kind: 'ring' });
  } else if (kind === 'text') {
    (ghost ? [] : particles).push({ x: p.x, y: p.y - 30, vx: 0, vy: -0.5, life: 1.4, text, kind: 'text', g: 0 });
  } else if (kind === 'dust') {
    for (let i = 0; i < 14; i++) (ghost ? [] : particles).push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 2, vy: -Math.random() * 1.2, life: 0.9, col: '#cbb89a', kind: 'puff', g: 0.01, r: 4 + Math.random() * 4 });
  }
}

// ---------- traffic ----------
// real-world paint mix: lots of white, black, grey and silver, a few colourful ones
const CAR_PAINT = ['#f1f1ee', '#ecebe6', '#1e1f22', '#2a2c30', '#8e9399', '#b8bcc1', '#5d6168', '#24395e', '#3a5f9a', '#8b1e22', '#c0392b', '#4b5d3a', '#7a5c3e', '#d9b44a', '#e67e22', '#2e8b7a'];
const carColour = () => CAR_PAINT[Math.floor(Math.random() * CAR_PAINT.length)];
function initTraffic() {
  // the boats of before give back their water (this also runs mid-game, when the graphics quality changes)
  for (const [c, o] of wslots) if (!o.ferry) wslots.delete(c);
  taxis.length = 0; boats.length = 0; slots.clear();
  const roads = [], water = [];
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (isRoad(x, y)) roads.push([x, y]);
    if (isWater(x, y)) water.push([x, y]);
  }
  // maps with their own fleet (Nahr al-Tamr) have no ordinary private cars, only what the fleet lists
  const nT = mapInfo().fleet ? 0 : Math.round(Q.traffic * Math.min(22, Math.floor(roads.length / 7)));
  const used = new Set();
  const spawnTile = () => {
    for (let k = 0; k < 30; k++) { const r = roads[Math.floor(Math.random() * roads.length)]; if (!used.has(r[1] * GRID + r[0])) { used.add(r[1] * GRID + r[0]); return r; } }
    return roads[Math.floor(Math.random() * roads.length)];
  };
  for (let i = 0; i < nT; i++) {
    const [x, y] = spawnTile();
    taxis.push(mover(x, y, isRoad, 0.9 + Math.random() * 0.7, carColour()));
  }
  // public transport, deliveries and cyclists
  const fleet = mapInfo().fleet || [
    // public transport: De Lijn livery (yellow buses, white trams with a yellow band)
    ['bus', 3, 0.55, '#f2c230'],
    ['tram', 3, 0.5, '#f4f2ec'],
    ['truck', 3, 0.6, null],
    ['bike', mapInfo().bikes || 7, 0.42, null], ['walker', mapInfo().walkers || 12, 0.2, null],
    ['moto', 3, 1.1, null], ['vespa', 2, 0.85, null], ['escooter', 2, 0.55, null], ['taxi', 3, 0.9, null],
    ['police', 1, 1.0, '#f4f4f2'], ['ambulance', 1, 1.0, '#f2d230'], ['fire', 1, 0.8, '#c8202f'],
  ];
  for (const [kind, n0, sp, col] of fleet) for (let i = 0, n = n0 && Math.max(1, Math.round(n0 * Q.traffic)); i < n && roads.length; i++) {
    const [x, y] = spawnTile();
    const m = mover(x, y, isRoad, sp + Math.random() * 0.15, col || carColour());
    m.kind = kind; m.lane = kind === 'tank' ? 0.5 : kind === 'bike' || kind === 'scooter' || kind === 'escooter' ? 0.37 : kind === 'goat' || kind === 'patrol' || kind === 'plain' || kind === 'walker' ? 0.43 : kind === 'cart' ? 0.32 : kind === 'buggy' || kind === 'wagon' ? 0.24 : 0.2; m.seed = Math.random() * 7;
    if (kind === 'bike') { m.variant = Math.floor(Math.random() * 3); if (m.variant === 1) m.sp += 0.2; }
    if (kind === 'taxi') { m.col = '#1e1f22'; m.model = 0; }
    if (kind === 'police' || kind === 'ambulance') m.model = kind === 'police' ? 0 : 2;
    taxis.push(m);
  }
  const nB = mapInfo().farm ? 0 : Math.min(5, Math.floor(water.length / 12));   // no boats in an Amish valley
  for (let i = 0; i < nB; i++) {
    const [x, y] = water[Math.floor(Math.random() * water.length)];
    boats.push(mover(x, y, isWater, 0.35 + Math.random() * 0.25, null, i));
  }
}
// ferries sail between their landing stages (see the water traffic section below)
let ferries = [];
// moored yachts along the pontoon in the marina
let marina = null;
function initMarina() {
  const m = marinaOf(S.map, GRID);
  if (!m) { marina = null; return; }
  const ym = (m.y0 + m.y1 + 1) / 2, yachts = [];
  let k = 0;
  for (let x = m.x0 + 0.6; x < m.x1 + 0.7; x += 0.62) for (const side of [-1, 1]) {
    k++;
    if (hash(k * 13 + 5) % 5 === 0) continue;               // a few empty berths
    const sail = hash(k * 7) % 2 === 0;
    yachts.push({ gx: x + 0.5, gy: ym + side * 0.62 + 0.5, side, sail, finger: true, seed: k,
      hull: ['#f6f5f1', '#f6f5f1', '#ecebe6', '#1e2a44', '#f6f5f1'][hash(k) % 5] });
  }
  marina = { x0: m.x0, x1: m.x1, ym, yachts };
}
// moored yachts: a sloop (mast, boom with the furled mainsail under its cover, stays) or a motor cruiser, built on the
// rig, rocking gently at the pontoon. The bow points away from the pontoon.
// a long ship along the grid x axis: hull, deck, superstructure. k 0: lightship West-Hinder (red hull, white name,
// lantern mast); k 1: river cruise ship (white, blue band, two decks of windows)
let eilKey = '', eilList = [];
// berths along the quay by the MAS: water tiles in a row of three whose side touches the quay; [x, y, k, side]
// side -1: the quay is on the low-y side, +1: on the high-y side. The ship lies against it.
function eilSpots() {
  if (S.map !== 'antwerpen') return [];
  let mi = -1; S.tiles.forEach((t, i) => { if (t && t.type === 'mas') mi = i; });
  const key = mi + ':' + (marina ? marina.yachts.length : 0); if (key === eilKey) return eilList; eilKey = key; eilList = [];
  if (mi < 0) return eilList; const mx = mi % GRID, my = (mi / GRID) | 0, cand = [];
  for (let y = my - 9; y <= my + 9; y++) for (let x = mx - 9; x <= mx + 9; x++) for (const sd of [-1]) {
    if (![-1, 0, 1].every((d) => wet(x + d, y) && !wet(x + d, y + sd)) || !wet(x - 2, y) || !wet(x + 2, y) || ![-2, -1, 0, 1, 2].every((d) => wet(x + d, y - sd))) continue;
    if (marina && marina.yachts.some((q) => Math.abs(q.gx - x - 0.5) < 1.8 && Math.abs(q.gy - y - 0.5) < 1)) continue;
    if (x + y <= mx + my + 1 && Math.abs((x - y) - (mx - my)) <= 4) continue;   // never hidden behind the MAS tower
    cand.push([x, y, sd, Math.abs(x - mx) + Math.abs(y - my)]);
  }
  cand.sort((p, q) => p[3] - q[3]);
  for (const c of cand) if (eilList.length < 2 && !eilList.some((p) => p[1] === c[1] && Math.abs(p[0] - c[0]) < 3 || Math.abs(p[0] - c[0]) + Math.abs(p[1] - c[1]) < 2)) eilList.push([c[0], c[1], eilList.length, c[2]]);
  return eilList;
}
// k 0: lightship West-Hinder (red hull, white name, lantern mast, white deckhouse); k 1: white river cruise ship with a
// blue band, two decks of windows, a wheelhouse and a funnel. Moored against the quay with bow and stern lines,
// springs and fenders, as in the aerial photos.
function eilandShip(gx, gy, k, sd) {
  const L = k ? 1.2 : 0.95, W = k ? 0.24 : 0.2, P = (x, y, z) => { const p = toScreen(x, y); return [p.x, p.y - z]; };
  const hullC = k ? '#f4f3ee' : '#b3242a', hz = k ? 5 : 6, nY = gy + W, fY = gy - W;
  // hull: sheer rising to the bow, a pointed bow, a rounded stern
  const side = (y, z0, z1) => [P(gx - L, y, z0), P(gx + L - 0.2, y, z0), P(gx + L + 0.12, gy, z1 + 1.5), P(gx + L - 0.2, y, z1 + 1), P(gx - L, y, z1)];
  ctx.fillStyle = 'rgba(10,30,50,0.3)'; ctx.beginPath(); for (const p of [P(gx - L, nY + 0.05, -1), P(gx + L, nY + 0.05, -1), P(gx + L + 0.15, gy, -1)]) ctx.lineTo(p[0], p[1]); ctx.fill();
  poly(side(nY, -1, hz), shade(hullC, -0.04));
  poly([P(gx - L, fY, -1), P(gx - L, nY, -1), P(gx - L, nY, hz), P(gx - L, fY, hz)], shade(hullC, -0.22));
  poly([P(gx - L, fY, hz), P(gx + L - 0.2, fY, hz + 1), P(gx + L + 0.12, gy, hz + 1.5), P(gx + L - 0.2, nY, hz + 1), P(gx - L, nY, hz)], k ? '#dcd8cc' : '#bfa57c');
  // boot-top and waterline, rubbing strake
  const ln = (y, z, c, w) => { const q = P(gx - L, y, z), r = P(gx + L - 0.2, y, z + 0.6); ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(r[0], r[1]); ctx.stroke(); };
  ln(nY, 0, k ? '#2a3550' : '#2b2b2e', 0.9); ln(nY, hz - 0.8, k ? '#2d5d9a' : '#8e1c20', 0.6);
  if (!lod) { ctx.fillStyle = k ? '#2d5d9a' : '#f2e9d8'; for (let m = 0; m < 9; m++) { const p = P(gx - L + 0.15 + m * (2 * L - 0.5) / 9, nY, hz - 2.6); ctx.beginPath(); ctx.arc(p[0], p[1], 0.35, 0, 7); ctx.fill(); } }
  // deck railing
  if (!lod) { ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 0.25; const q = P(gx - L, nY, hz + 1.6), r = P(gx + L - 0.2, nY, hz + 2.6); ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(r[0], r[1]); ctx.stroke(); }
  const deckBox = (x0, x1, w, z0, h, c, win) => {
    poly([P(x0, gy - w, z0 + h), P(x1, gy - w, z0 + h), P(x1, gy + w, z0 + h), P(x0, gy + w, z0 + h)], shade(c, 0.1));
    poly([P(x0, gy + w, z0), P(x1, gy + w, z0), P(x1, gy + w, z0 + h), P(x0, gy + w, z0 + h)], c);
    poly([P(x1, gy + w, z0), P(x1, gy - w, z0), P(x1, gy - w, z0 + h), P(x1, gy + w, z0 + h)], shade(c, -0.12));
    if (win && !lod) { const n = Math.round((x1 - x0) * 9); ctx.fillStyle = win; for (let m = 0; m < n; m++) { const p = P(x0 + 0.06 + m * (x1 - x0 - 0.1) / n, gy + w, z0 + h * 0.3); ctx.fillRect(p[0], p[1] - h * 0.45, 1.4, h * 0.45); } }
  };
  if (k) {
    deckBox(gx - L + 0.1, gx + L - 0.4, W * 0.85, hz, 3.6, '#f7f6f2', '#3e5f7a');
    deckBox(gx - L + 0.25, gx + L - 0.6, W * 0.8, hz + 3.6, 3.2, '#f7f6f2', '#3e5f7a');
    deckBox(gx + L - 0.95, gx + L - 0.6, W * 0.6, hz + 6.8, 2.6, '#f2f1ec', '#22303c');   // wheelhouse
    deckBox(gx - L + 0.4, gx - L + 0.55, 0.06, hz + 6.8, 3, '#2d5d9a');                     // funnel
  } else {
    deckBox(gx - 0.55, gx + 0.25, W * 0.7, hz + 1, 4, '#f2eee4', '#2b3440');
    deckBox(gx - 0.1, gx + 0.2, W * 0.5, hz + 5, 2.4, '#f2eee4', '#2b3440');
    if (!lod) { ctx.fillStyle = '#fff'; ctx.font = 'bold 2.2px sans-serif'; const p = P(gx - L + 0.25, nY, hz - 2.2); ctx.save(); ctx.translate(p[0], p[1]); ctx.transform(1, HH / HW, 0, 1, 0, 0); ctx.fillText('WEST-HINDER', 0, 0); ctx.restore(); }
    const m = P(gx + 0.45, gy, hz); ctx.strokeStyle = '#7a1c1c'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(m[0], m[1]); ctx.lineTo(m[0], m[1] - 20); ctx.stroke();
    ctx.fillStyle = '#3a3a3e'; ctx.fillRect(m[0] - 2, m[1] - 22.5, 4, 0.8); ctx.fillStyle = '#ffeaa0'; ctx.fillRect(m[0] - 1.6, m[1] - 25.5, 3.2, 3); ctx.fillStyle = '#c33'; ctx.beginPath(); ctx.moveTo(m[0] - 2, m[1] - 25.5); ctx.lineTo(m[0], m[1] - 27.5); ctx.lineTo(m[0] + 2, m[1] - 25.5); ctx.fill();
    const m2 = P(gx - L + 0.2, gy, hz); ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(m2[0], m2[1]); ctx.lineTo(m2[0], m2[1] - 11); ctx.stroke();
  }
  if (!lod) {
    // anchors in the hawse pipes at the bow, with a bit of chain
    for (const yy of [nY]) { const p = P(gx + L - 0.32, yy, hz - 1.6); ctx.strokeStyle = '#2a2c30'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(p[0], p[1] - 1.4); ctx.lineTo(p[0], p[1] + 0.8); ctx.moveTo(p[0] - 1, p[1]); ctx.quadraticCurveTo(p[0], p[1] + 1.4, p[0] + 1, p[1]); ctx.stroke(); ctx.fillStyle = '#55585e'; ctx.beginPath(); ctx.arc(p[0], p[1] - 1.8, 0.5, 0, 7); ctx.fill(); }
    // lifeboats in their davits: two on the near side
    for (const u of k ? [-0.6, 0.15] : [-0.45, 0.05]) {
      const z0 = k ? hz + 3.9 : hz + 1.4, y0 = nY - 0.02, b0 = P(gx + u, y0, z0), b1 = P(gx + u + 0.32, y0, z0 + 0.5);
      ctx.strokeStyle = '#4a4d52'; ctx.lineWidth = 0.4; ctx.beginPath(); for (const b of [b0, b1]) { ctx.moveTo(b[0], b[1] + 1.5); ctx.lineTo(b[0], b[1] - 2.6); ctx.lineTo(b[0] + 0.8, b[1] - 3); } ctx.stroke();
      ctx.fillStyle = '#e8762b'; ctx.beginPath(); ctx.moveTo(b0[0] - 0.4, b0[1] - 1.2); ctx.lineTo(b1[0] + 0.4, b1[1] - 1.2); ctx.lineTo(b1[0] - 0.2, b1[1] + 0.5); ctx.lineTo(b0[0] + 0.2, b0[1] + 0.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#f4f2ec'; ctx.beginPath(); ctx.moveTo(b0[0] - 0.4, b0[1] - 1.2); ctx.lineTo(b1[0] + 0.4, b1[1] - 1.2); ctx.lineTo(b1[0] + 0.2, b1[1] - 2); ctx.lineTo(b0[0] - 0.2, b0[1] - 2); ctx.closePath(); ctx.fill();
    }
    // life rings on the rail, a flag at the stern
    ctx.strokeStyle = '#e04a2a'; ctx.lineWidth = 0.5; for (const u of [-0.15, 0.55]) { const p = P(gx + u, nY, hz + 1.2); ctx.beginPath(); ctx.ellipse(p[0], p[1], 0.7, 0.8, 0, 0, 7); ctx.stroke(); }
    const fs0 = P(gx - L + 0.05, gy, hz); ctx.strokeStyle = '#d8d8d8'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(fs0[0], fs0[1]); ctx.lineTo(fs0[0], fs0[1] - 6); ctx.stroke();
    ctx.fillStyle = '#1a1a1a'; ctx.fillRect(fs0[0] - 3, fs0[1] - 6, 1, 2); ctx.fillStyle = '#f5d000'; ctx.fillRect(fs0[0] - 2, fs0[1] - 6, 1, 2); ctx.fillStyle = '#e1262c'; ctx.fillRect(fs0[0] - 1, fs0[1] - 6, 1, 2);
    // bollards and hatches on the foredeck, a gangway to the quay
    ctx.fillStyle = '#3a3d42'; for (const u of [L - 0.5, L - 0.65]) { const p = P(gx + u, gy, hz + 1); ctx.fillRect(p[0] - 0.4, p[1] - 0.8, 0.8, 0.8); }
    const h0 = P(gx + L - 0.9, gy, hz + 1.1); ctx.fillStyle = k ? '#9aa4ad' : '#6b5a3e'; ctx.fillRect(h0[0] - 1.2, h0[1] - 0.6, 2.4, 1.2);
    const g0 = P(gx - 0.2, fY, hz + 1), g1 = P(gx - 0.2, fY - 0.28, 1.6); ctx.strokeStyle = '#c9c4b8'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(g0[0], g0[1]); ctx.lineTo(g1[0], g1[1]); ctx.stroke();
    // fenders hanging along the quay side, visible over the far gunwale
    ctx.fillStyle = '#2a2a2a'; for (let m = 0; m < 5; m++) { const p = P(gx - L + 0.3 + m * 0.38, fY - 0.03, hz - 0.2); ctx.fillRect(p[0] - 0.45, p[1] - 0.6, 0.9, 2.2); }
    if (k) { // sun deck: loungers and a parasol
      for (let m = 0; m < 4; m++) { const p = P(gx - L + 0.5 + m * 0.25, gy, hz + 6.8); ctx.fillStyle = '#2d5d9a'; ctx.fillRect(p[0] - 0.9, p[1] - 0.4, 1.8, 0.6); }
      const pa = P(gx + 0.2, gy, hz + 6.8); ctx.strokeStyle = '#888'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pa[0], pa[1] - 3.5); ctx.stroke(); ctx.fillStyle = '#e8e2d0'; ctx.beginPath(); ctx.ellipse(pa[0], pa[1] - 3.6, 2.2, 0.8, 0, 0, 7); ctx.fill();
    } else { // radar on the bridge roof, the foghorn
      const r = P(gx + 0.05, gy, hz + 7.4); ctx.fillStyle = '#e8e4da'; ctx.fillRect(r[0] - 1.6, r[1] - 0.5, 3.2, 0.5); ctx.fillStyle = '#c9a227'; ctx.fillRect(r[0] + 1.6, r[1] - 1.4, 1, 0.8);
    }
  }
  // mooring: bollards on the quay edge, bow/stern lines and two springs, fenders between hull and quay
  const qy = gy + sd * 0.5, hy = sd > 0 ? nY : fY;
  ctx.strokeStyle = '#e8dcc0'; ctx.lineWidth = 0.35;
  for (const [hx, bx] of [[gx + L - 0.1, gx + L + 0.35], [gx - L + 0.05, gx - L - 0.35], [gx + 0.3, gx - 0.15], [gx - 0.3, gx + 0.15]]) {
    const a = P(hx, hy, hz + 0.8), c = P(bx, qy + sd * 0.06, 1.8); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo((a[0] + c[0]) / 2, Math.max(a[1], c[1]) + 1.2, c[0], c[1]); ctx.stroke();
    ctx.fillStyle = '#2a2c30'; ctx.fillRect(c[0] - 0.7, c[1] - 0.4, 1.4, 2.2); ctx.beginPath(); ctx.ellipse(c[0], c[1] - 0.4, 1, 0.5, 0, 0, 7); ctx.fill();
  }
  if (sd > 0) { ctx.fillStyle = '#2a2a2a'; for (let m = 0; m < 4; m++) { const p = P(gx - L + 0.35 + m * 0.45, nY + 0.02, hz - 2); ctx.fillRect(p[0] - 0.5, p[1], 1, 2.4); } }
}
function yacht(y) {
  const lift = waterLift(y.gx, y.gy), rd = ride(y.gx, y.gy, 0, y.side, y.seed, 0.15);   // tied up: only a slow, gentle bob
  const pose = { gx: y.gx, gy: y.gy, dx: 0, dy: y.side, sink: WD - lift - rd.rise, pitch: rd.pitch, roll: rd.roll };
  const R = rig(y.gx, y.gy, { seed: y.seed }, pose);
  const WL = [[-9, -3], [-2, -3.4], [4, -2.8], [8.6, 0], [4, 2.8], [-2, 3.4], [-9, 3]];
  const DK = [[-9.8, -3.6], [-2, -4.0], [4.4, -3.4], [10.6, 0], [4.4, 3.4], [-2, 4.0], [-9.8, 3.6]];
  const ZD = 3.2;
  for (let i = 0; i < WL.length - 1; i++) {
    const a = WL[i], c = WL[i + 1], A = DK[i], C = DK[i + 1], ex = c[0] - a[0], ey = c[1] - a[1];
    const n = [ey, -ex, 0.4 * Math.hypot(ex, ey)];
    R.face([[a[0], a[1], 0], [c[0], c[1], 0], [C[0], C[1], 0.6], [A[0], A[1], 0.6]], n, '#8f2a22', { layer: 1 });
    R.face([[a[0], a[1], 0.6], [c[0], c[1], 0.6], [C[0], C[1], ZD], [A[0], A[1], ZD]], n, y.hull, { layer: 1 });
  }
  R.face([[-9, -3, 0], [-9, 3, 0], [-9.8, 3.6, ZD], [-9.8, -3.6, ZD]], [-1, 0, 0.2], y.hull, { layer: 1 });
  R.face(DK.map(([x, v]) => [x, v * 0.97, ZD + 0.05]), [0, 0, 1], '#c9a87a', { layer: 1 });
  for (let i = 0; i < DK.length - 1; i++) R.line([DK[i][0], DK[i][1], ZD + 0.4], [DK[i + 1][0], DK[i + 1][1], ZD + 0.4], '#9aa0a6', 0.3, { layer: 2, keep: true });
  if (y.sail) {
    // low coachroof with portlights, cockpit, mast, boom with the sail cover, fore- and backstay
    R.box(-4, 3, -2.2, 2.2, ZD, ZD + 2, '#f4f2ec', { layer: 1 });
    for (const v of [-1, 1]) for (let k = 0; k < 3; k++) R.face([[-3.2 + k * 2, v * 2.22, ZD + 0.8], [-2.2 + k * 2, v * 2.22, ZD + 0.8], [-2.2 + k * 2, v * 2.22, ZD + 1.4], [-3.2 + k * 2, v * 2.22, ZD + 1.4]], [0, v, 0], '#3f5566', { layer: 2, flat: true, bias: 0.02 });
    R.box(-8.6, -4.2, -2.4, 2.4, ZD - 0.9, ZD + 0.02, '#a88a62', { layer: 1 });
    R.box(1.2, 1.8, -0.3, 0.3, ZD + 2, ZD + 27, '#d8d8d8', { layer: 2 });
    R.box(-6.8, 1.4, -0.55, 0.55, ZD + 4.4, ZD + 5.6, '#2f5fa8', { layer: 2 });
    R.line([1.5, 0, ZD + 27], [10.4, 0, ZD + 0.4], 'rgba(200,204,210,0.8)', 0.18, { layer: 2 });
    R.line([1.5, 0, ZD + 27], [-9.6, 0, ZD + 0.4], 'rgba(200,204,210,0.8)', 0.18, { layer: 2 });
    for (const v of [-1, 1]) R.line([1.5, 0, ZD + 16], [1.5, v * 3.8, ZD + 0.4], 'rgba(200,204,210,0.6)', 0.15, { layer: 2 });
  } else {
    // motor cruiser: saloon with a long window band, flybridge with a rail and a little canopy
    R.box(-6.5, 3, -2.9, 2.9, ZD, ZD + 3.6, '#f4f2ec', { layer: 1 });
    for (const v of [-1, 1]) R.face([[-6, v * 2.92, ZD + 1.6], [2.4, v * 2.92, ZD + 1.6], [2.4, v * 2.92, ZD + 3.0], [-6, v * 2.92, ZD + 3.0]], [0, v, 0], '#2f4a5e', { layer: 2, flat: true, bias: 0.02 });
    R.face([[3, -2.9, ZD + 3.6], [3, 2.9, ZD + 3.6], [4.6, 2.6, ZD], [4.6, -2.6, ZD]], [1, 0, 0.6], '#4f7d99', { layer: 1, flat: true });
    R.box(-6, 0.5, -2.4, 2.4, ZD + 3.6, ZD + 4, '#e3e1da', { layer: 2 });
    if (!lod) { for (const [x, v] of [[-6, -2.3], [-6, 2.3], [0.4, -2.3], [0.4, 2.3]]) R.line([x, v, ZD + 4], [x, v, ZD + 5.6], '#c9ccd1', 0.25, { layer: 2 }); R.line([-6, -2.3, ZD + 5.6], [0.4, -2.3, ZD + 5.6], '#c9ccd1', 0.25, { layer: 2 }); R.line([-6, 2.3, ZD + 5.6], [0.4, 2.3, ZD + 5.6], '#c9ccd1', 0.25, { layer: 2 }); }
    R.box(-4.5, -1.6, -1.6, 1.6, ZD + 6.4, ZD + 6.8, '#2b3a4a', { layer: 2 });
  }
  if (!lod) for (const x of [-6, 1]) R.ball([x, 4.1, 1.6], 0.7, '#f4f2ec', { layer: 2 });   // fenders on the pontoon side
  R.draw();
  if (y.sail && night()) glow(R.P(1.5, 0, ZD + 27), 4, '255,60,50', 0.9);
  if (!y.sail && night()) glow(R.P(-2, 0, ZD + 2.3), 7, LIGHT.warm, 0.5);
}
// ---------- water traffic: ferries between landing stages, boats that queue ----------
// Everything afloat reserves the half-tile cells its hull covers and the water just ahead of it, and slows down
// smoothly (to a stop if need be) when that water is taken: two vessels never overlap, they wait for each other.
// Ferries sail fixed routes between real landing stages; river boats roam but keep clear of pontoons, berths and
// moored boats, and give ferries a wide berth.
const wslots = new Map();
const mooredTiles = new Set();               // Gent's moored tour boats (filled while the scenery is laid out)                    // cell -> vessel
let dockCells = new Set();                   // cells boats keep out of (pontoons, berths, moored boats)
const CELL = 2;                              // cells per tile
const cellAt = (x, y) => { const cx = Math.floor(x * CELL), cy = Math.floor(y * CELL); return cx < 0 || cy < 0 || cx >= GRID * CELL || cy >= GRID * CELL ? -1 : cx + cy * GRID * CELL; };
const HD = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
const FERRY = {
  veer: { half: 0.62, beam: 0.24, vmax: 0.5, acc: 0.16, dwell: 7 },
  waterbus: { half: 0.7, beam: 0.24, vmax: 0.75, acc: 0.18, dwell: 5, off: 9 },
  watertram: { half: 0.36, beam: 0.16, vmax: 0.32, acc: 0.14, dwell: 5 },
};
let docks = [];
// Chaikin corner cutting: a smooth line through the waypoints that keeps its ends
function smoothLine(pts, n = 3) {
  for (let k = 0; k < n; k++) {
    const o = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
    o.push(pts[pts.length - 1]); pts = o;
  }
  return pts;
}
function makeLeg(pts, from, to) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, L: cum[cum.length - 1], from, to };
}
function legAt(g, s) {
  s = Math.max(0, Math.min(g.L, s));
  let i = 1; while (i < g.cum.length - 1 && g.cum[i] < s) i++;
  const a = g.pts[i - 1], b = g.pts[i], l = g.cum[i] - g.cum[i - 1] || 1, u = (s - g.cum[i - 1]) / l;
  return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, dx: (b[0] - a[0]) / l, dy: (b[1] - a[1]) / l };
}
// the legs of a route, out and back: berth → pull away from the quay → waypoints → line up → berth
function routeLegs(F) {
  const stops = [], vias = [];
  for (const p of F.route) { if (Array.isArray(p)) vias[stops.length - 1] = [...(vias[stops.length - 1] || []), p]; else stops.push(p); }
  // hd = heading when it comes in to a stop on the way out, out = heading when it leaves (it turns at the berth);
  // on the way back both are reversed. A berth is approached and left along the pontoon, pulling off it sideways.
  const flip = { n: 's', s: 'n', e: 'w', w: 'e' };
  const away = (st) => (st.quay ? HD[flip[st.quay]] : [0, 0]);
  const at = (P, h, k, a, j) => [P.at[0] + h[0] * k + a[0] * j, P.at[1] + h[1] * k + a[1] * j];
  const leg = (A, B, via, back) => {
    const ha = HD[back ? flip[A.hd] : A.out || A.hd], hb = HD[back ? flip[B.out || B.hd] : B.hd], aa = away(A), ab = away(B);
    const p = [A.at];
    if (!A.off) p.push(at(A, ha, 0.45, aa, 0), at(A, ha, 1.4, aa, 0.6));
    p.push(...via);
    if (!B.off) p.push(at(B, hb, -1.4, ab, 0.6), at(B, hb, -0.45, ab, 0));
    p.push(B.at);
    return makeLeg(smoothLine(p), A, B);
  };
  const legs = [];
  for (let i = 0; i < stops.length - 1; i++) legs.push(leg(stops[i], stops[i + 1], vias[i] || [], false));
  for (let i = stops.length - 1; i > 0; i--) legs.push(leg(stops[i], stops[i - 1], (vias[i - 1] || []).slice().reverse(), true));
  return legs;
}
function canalLegs(F) {
  const legs = [], S0 = F.stops, c = F.canal;
  const piece = (i, j) => { const p = i < j ? c.slice(i, j + 1) : c.slice(j, i + 1).reverse(); return smoothLine(p, 2); };
  for (let k = 0; k < S0.length - 1; k++) legs.push(makeLeg(piece(S0[k].i, S0[k + 1].i), { stop: S0[k].name }, { stop: S0[k + 1].name }));
  for (let k = S0.length - 1; k > 0; k--) legs.push(makeLeg(piece(S0[k].i, S0[k - 1].i), { stop: S0[k].name }, { stop: S0[k - 1].name }));
  return legs;
}
// Where the routes of two ferries cross or run together only one of them sails at a time: a ferry asks for its turn
// at its berth, or in open water just before that stretch, and hands it on once it has berthed or is clear of it.
// The wait is always at a spot no other ferry's route touches, so they cannot block each other.
let reach = { holder: null, queue: [] };
const hullLine = (g, s, half) => { const p = legAt(g, s); return [-1, -0.5, 0, 0.5, 1].map((u) => [p.x + p.dx * half * u, p.y + p.dy * half * u]); };
function initReach() {
  reach = { holder: null, queue: [] };
  const STEP = 0.2;
  for (const f of ferries) for (const g of f.legs) { g.hulls = []; for (let s = 0; s < g.L + STEP; s += STEP) g.hulls.push(hullLine(g, s, f.spec.half)); }
  for (const f of ferries) for (const g of f.legs) {
    g.zone = null; let a = -1, b = -1;
    g.hulls.forEach((A, i) => {
      const hit = ferries.some((o) => o !== f && o.legs.some((h) => { const lim = (f.spec.beam + o.spec.beam + 0.15) ** 2; return h.hulls.some((B) => A.some((p) => B.some((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 < lim))); }));
      if (hit) { if (a < 0) a = i; b = i; }
    });
    if (a < 0) continue;
    const z0 = a * STEP - 1.5, z1 = b * STEP + 0.3;
    g.zone = [z0 < 2 ? 0 : z0, z1 > g.L - 2 ? g.L : z1];   // close to a berth: wait at the berth itself
  }
  for (const f of ferries) for (const g of f.legs) delete g.hulls;
}
// how far a ferry may sail on this leg without its turn (all the way once it has it)
function reachLimit(f, g, look) {
  if (!g.zone) return g.L;
  if (f.s >= g.zone[1]) { if (reach.holder === f) reach.holder = null; return g.L; }
  if (reach.holder !== f && f.s + look >= g.zone[0]) {
    if (!reach.queue.includes(f)) reach.queue.push(f);
    if (!reach.holder && reach.queue[0] === f) { reach.queue.shift(); reach.holder = f; }
  }
  return reach.holder === f ? g.L : g.zone[0];
}
function initFerry() {
  ferries = []; wslots.clear(); dockCells = new Set();
  const D = ferriesOf(S.map, GRID);
  docks = D.docks.slice();
  for (const F of D.ferries) {
    const legs = F.canal ? canalLegs(F) : routeLegs(F), spec = FERRY[F.kind];
    const f = { ferry: true, kind: F.kind, spec, legs, leg: Math.floor(Math.random() * legs.length), s: 0, v: 0, wait: 2 + Math.random() * 3, cells: new Set(), ang: 0, seed: ferries.length + 1, blocked: 0 };
    const p = legAt(legs[f.leg], 0); f.ang = Math.atan2(p.dy, p.dx); f.fx = p.x; f.fy = p.y;
    if (F.canal) for (const st of F.stops) {
      // a small landing stage on the quay side of the canal at every stop
      const [x, y] = F.canal[st.i], t = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => !isWater(Math.floor(x + dx), Math.floor(y + dy)));
      if (t) docks.push({ name: st.name, jetty: true, x0: x - 0.5 + (t[0] > 0 ? 0.8 : t[0] < 0 ? 0 : 0.15), x1: x - 0.5 + (t[0] > 0 ? 1 : t[0] < 0 ? 0.2 : 0.85), y0: y - 0.5 + (t[1] > 0 ? 0.8 : t[1] < 0 ? 0 : 0.15), y1: y - 0.5 + (t[1] > 0 ? 1 : t[1] < 0 ? 0.2 : 0.85) });
    }
    ferries.push(f);
    // the fairway and the berths stay clear of roaming boats
    for (const g of legs) for (let s = 0; s <= g.L; s += 0.25) { const p = legAt(g, s); for (const o of [-1, 0, 1]) { const c = cellAt(p.x - p.dy * o * spec.beam, p.y + p.dx * o * spec.beam); if (c >= 0 && (s < 1.6 || s > g.L - 1.6)) dockCells.add(c); } }
  }
  // and so does the water a ferry swings round in at a berth
  for (const f of ferries) for (const g of f.legs) if (!g.from.off && g.from.at) { const R = f.spec.half + f.spec.beam, [bx, by] = g.pts[0]; for (let y = -R; y <= R; y += 0.1) for (let x = -R; x <= R; x += 0.1) if (Math.hypot(x, y) <= R) { const c = cellAt(bx + x, by + y); if (c >= 0) dockCells.add(c); } }
  initReach();
  for (const d of docks) for (let y = d.y0 - 0.25; y <= d.y1 + 0.25; y += 0.25) for (let x = d.x0 - 0.25; x <= d.x1 + 0.25; x += 0.25) { const c = cellAt(x, y); if (c >= 0) dockCells.add(c); }
  if (marina) for (let y = marina.ym - 1.4; y <= marina.ym + 1.6; y += 0.5) for (let x = marina.x0; x <= marina.x1 + 1; x += 0.5) { const c = cellAt(x, y); if (c >= 0) dockCells.add(c); }
  // the moored lightship and cruise ship by the MAS: boats keep clear of their berths
  eilKey = ''; for (const [x, y, k, sd] of eilSpots()) { const gy = y + 0.5 + sd * 0.12, L = (k ? 1.2 : 0.95) + 0.5; for (let yy = gy - 0.8; yy <= gy + 0.8; yy += 0.25) for (let xx = x + 0.5 - L; xx <= x + 0.5 + L; xx += 0.25) { const c = cellAt(xx, yy); if (c >= 0) dockCells.add(c); } }
  mooredTiles.clear();
}
// cells a ferry's hull covers at s on its leg, from stern to bow plus `ahead` tiles of water in front
function hullCells(f, g, s, ahead, out) {
  const { half, beam } = f.spec;
  for (let u = s - half; u <= s + half + ahead; u += 0.2) {
    const p = legAt(g, u);
    for (const o of [-1, 0, 1]) { const c = cellAt(p.x - p.dy * o * beam, p.y + p.dx * o * beam); if (c >= 0) out.push([c, u]); }
  }
  return out;
}
function stepFerry(f, dt) {
  const g = f.legs[f.leg], sp = f.spec;
  if (f.wait > 0) f.wait -= dt;
  if (f.s === 0 && f.v === 0) {
    // swing round at the berth to face the way out, slowly (bow thruster), the shorter way round
    const p = legAt(g, 0); let da = Math.atan2(p.dy, p.dx) - f.ang;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    f.ang += Math.sign(da) * Math.min(Math.abs(da), dt * 0.55);
    if (f.wait <= 0 && Math.abs(da) > 0.01) f.wait = 0.001;   // it leaves once it has turned, never with a jump
  }
  // reserve the hull and the water ahead (the braking distance plus a margin); stop short of the first taken cell
  const look = f.wait > 0 ? 0 : f.v * f.v / (2 * sp.acc) + sp.beam + 0.6;
  const want = hullCells(f, g, f.s, look, []), mine = new Set();
  let limit = g.L;
  for (const [c, u] of want) {
    const o = wslots.get(c);
    if (o && o !== f) { if (o.ferry) continue; limit = Math.min(limit, u - sp.half - sp.beam - 0.15); break; }   // ferries take turns instead
    wslots.set(c, f); mine.add(c);
  }
  for (const c of f.cells) if (!mine.has(c) && wslots.get(c) === f) wslots.delete(c);
  f.cells = mine;
  if (f.wait > 0) return;
  const turn = reachLimit(f, g, look); if (turn < limit) limit = turn;
  // accelerate gently, brake for the berth (and for anything in the way)
  const room = Math.max(0, limit - f.s), vStop = Math.sqrt(2 * sp.acc * room);
  const target = Math.min(sp.vmax, vStop);
  f.v = f.v < target ? Math.min(target, f.v + sp.acc * dt) : target;
  f.s = Math.min(limit < g.L ? Math.max(f.s, limit) : g.L, f.s + f.v * dt);
  f.blocked = limit < g.L && limit < turn && f.v < 0.02 ? f.blocked + dt : 0;
  if (f.blocked > 8) {                       // boxed in: let go of the water ahead for a moment so others can move
    const hull = new Set(hullCells(f, g, f.s, 0, []).map(([c]) => c));   // but never of the water under its own hull
    for (const c of f.cells) if (!hull.has(c)) { wslots.delete(c); f.cells.delete(c); }
    f.blocked = 0; f.wait = 1.5;
  }
  const p = legAt(g, f.s); f.ang = Math.atan2(p.dy, p.dx); f.fx = p.x; f.fy = p.y;
  if (f.s >= g.L - 0.001) {                  // berthed: passengers off and on, then the next leg
    if (reach.holder === f) reach.holder = null;
    f.leg = (f.leg + 1) % f.legs.length; f.s = 0; f.v = 0;
    f.wait = g.to.off ? sp.off : sp.dwell * (0.8 + Math.random() * 0.4);
    if (g.to.off) { for (const c of f.cells) wslots.delete(c); f.cells.clear(); }
  }
}
function ferryPose(f, dt) {
  stepFerry(f, dt);
  const g = f.legs[f.leg], p = legAt(g, f.s);
  // off the board at the end of a route: fades out there and in again on the way back
  const offA = g.from.off ? f.s : 9, offB = g.to.off ? g.L - f.s : 9, gone = g.from.off && f.wait > 0;
  const alpha = gone ? 0 : Math.max(0, Math.min(1, Math.min(offA, offB) / 1.5));
  return { gx: p.x, gy: p.y, dx: Math.cos(f.ang), dy: Math.sin(f.ang), f, alpha, docked: f.wait > 0 || f.v < 0.05 };
}
function drawFerry(pose) {
  if (pose.alpha <= 0) return;
  const a0 = ctx.globalAlpha; ctx.globalAlpha = a0 * pose.alpha;
  try { (FERRY_MODEL[pose.f.kind] || FERRY_MODEL.veer)(pose); } finally { ctx.globalAlpha = a0; }
}
function wakeLines(W0, K, sp, len, beam) {
  if (sp <= 0.02) return;
  const w = (x, y) => W0(x / K, y / K, 0), a = Math.min(1, sp * 1.6);
  ctx.strokeStyle = `rgba(255,255,255,${0.55 * a})`; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
  for (const v of [-1, 1]) { ctx.beginPath(); const A = w(-len, v * beam), M = w(-len - 10, v * (beam + 3)), B = w(-len - 22 * a, v * (beam + 8)); ctx.moveTo(A[0], A[1]); ctx.quadraticCurveTo(M[0], M[1], B[0], B[1]); ctx.stroke(); }
  ctx.strokeStyle = `rgba(255,255,255,${0.7 * a})`; ctx.lineWidth = 0.8;
  for (const v of [-1, 1]) { ctx.beginPath(); const A = w(len + 1, 0), B = w(len - 6, v * (beam + 2.5)); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); }
  ctx.lineCap = 'butt';
}
// a hull plan pushed up from the waterline: plan [[x, y], ...] clockwise, sides lit by their normal
function hullBands(R, WL, DK, bands) {
  for (const [z0, z1, col] of bands) for (let i = 0; i < WL.length; i++) {
    const j = (i + 1) % WL.length, lerp = (k, z) => [WL[k][0] + (DK[k][0] - WL[k][0]) * z / bands.top, WL[k][1] + (DK[k][1] - WL[k][1]) * z / bands.top, z];
    const ex = WL[j][0] - WL[i][0], ey = WL[j][1] - WL[i][1];
    R.face([lerp(i, z0), lerp(j, z0), lerp(j, z1), lerp(i, z1)], [ey, -ex, 0.3 * Math.hypot(ex, ey)], col, { layer: 1 });
  }
}
const FERRY_MODEL = {
  // the Sint-Annaveer: a compact passenger and bike ferry with an open deck fore and aft, a glazed saloon
  // amidships and the wheelhouse on top of it
  veer(pose) {
    const lift = waterLift(pose.gx, pose.gy), rd = ride(pose.gx, pose.gy, pose.dx, pose.dy, 3, pose.docked ? 0.2 : 0.8);
    const P0 = { ...pose, sink: WD - lift - rd.rise, pitch: rd.pitch, roll: rd.roll }, R = rig(pose.gx, pose.gy, { seed: 3 }, P0), K = R.K;
    wakeLines(frameAng(pose, 1, 1, WD - lift - rd.rise), K, pose.f.v, 22, 6);
    const WL = [[-21, -6.6], [12, -6.6], [19, -3.2], [21.5, 0], [19, 3.2], [12, 6.6], [-21, 6.6]], DK = [[-22, -7.4], [12, -7.4], [20, -3.6], [23, 0], [20, 3.6], [12, 7.4], [-22, 7.4]];
    const B = [[0, 1, '#8f2a22'], [1, 4.2, '#24406a'], [4.2, 5, '#f1f1ee']]; B.top = 5; hullBands(R, WL, DK, B);
    R.face(DK.map(([x, y]) => [x, y * 0.98, 5.05]), [0, 0, 1], '#9aa3ab', { layer: 1 });
    // saloon: white walls, a band of windows all round, doors; wheelhouse with a wraparound window; mast
    R.box(-11, 7, -5.2, 5.2, 5, 11, '#f4f2ec', { layer: 1 });
    for (const v of [-1, 1]) for (let k = 0; k < 6; k++) R.face([[-10.3 + k * 2.9, v * 5.22, 7.2], [-8 + k * 2.9, v * 5.22, 7.2], [-8 + k * 2.9, v * 5.22, 10], [-10.3 + k * 2.9, v * 5.22, 10]], [0, v, 0], '#3f6077', { layer: 2, flat: true, bias: 0.02 });
    for (const x of [-11, 7]) R.face([[x, -4, 7.2], [x, 4, 7.2], [x, 4, 10], [x, -4, 10]], [Math.sign(x), 0, 0], '#3f6077', { layer: 2, flat: true, bias: 0.02 });
    R.box(-12, 8, -5.8, 5.8, 11, 11.6, '#e3e1da', { layer: 2 });
    R.box(-3, 4, -3, 3, 11.6, 15.6, '#f4f2ec', { layer: 2 });
    R.face([[4.02, -2.8, 12.8], [4.02, 2.8, 12.8], [4.02, 2.8, 15], [4.02, -2.8, 15]], [1, 0, 0], '#2f4a5e', { layer: 2, flat: true, bias: 0.03 });
    for (const v of [-1, 1]) R.face([[-2.5, v * 3.02, 12.8], [3.5, v * 3.02, 12.8], [3.5, v * 3.02, 15], [-2.5, v * 3.02, 15]], [0, v, 0], '#2f4a5e', { layer: 2, flat: true, bias: 0.03 });
    R.box(-3.4, 4.4, -3.4, 3.4, 15.6, 16.2, '#24406a', { layer: 2 });
    R.box(-0.6, 0, -0.3, 0.3, 16.2, 21, '#3a3d42', { layer: 2 });
    if (!lod) {
      // railings round the open decks, bikes parked aft, a few people waiting at the bow
      for (const [a, b] of [[[-21.5, -7, 5], [-11, -7, 5]], [[-21.5, 7, 5], [-11, 7, 5]], [[7, -7, 5], [12, -7, 5]], [[7, 7, 5], [12, 7, 5]], [[12, -7, 5], [20, -3.5, 5]], [[12, 7, 5], [20, 3.5, 5]]]) {
        R.line([a[0], a[1], 7.4], [b[0], b[1], 7.4], '#c9ccd1', 0.35, { layer: 2 });
        for (let u = 0; u <= 1.001; u += 0.25) R.line([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, 5], [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, 7.4], '#c9ccd1', 0.25, { layer: 2 });
      }
      for (let k = 0; k < 4; k++) { const x = -19 + k * 2.2; const c = ['#2f6fb0', '#1e1f22', '#c0392b', '#3d6b4f'][k]; R.line([x, -2.6, 7.2], [x, 2.4, 7.4], c, 0.45, { layer: 2 }); for (const v of [-2.8, 2.6]) R.line([x, v, 5.1], [x, v, 7.6], '#1e1f22', 0.9, { layer: 2 }); }
      for (let k = 0; k < 3; k++) R.ball([10 + k * 2.4, (k - 1) * 2.6, 7.6], 1.0, ['#e0b48a', '#c68c5e', '#8d5a3b'][k], { layer: 2, cap: k === 1 ? 'cap' : 'hair', capCol: ['#3b2f2a', '#c0392b', '#1e1f22'][k] });
    }
    R.draw();
    if (night()) { glow(R.P(-0.3, 0, 21), 4, '255,250,235', 0.9); glow(R.P(0, 5.8, 11.5), 3, '80,230,120', 0.9); glow(R.P(0, -5.8, 11.5), 3, '255,60,50', 0.9); glow(R.P(-2, 0, 9), 12, LIGHT.warm, 0.55); }
  },
  // DeWaterbus: a fast catamaran, two slim hulls under one long glazed cabin, the wheelhouse raised at the front
  waterbus(pose) {
    const lift = waterLift(pose.gx, pose.gy), rd = ride(pose.gx, pose.gy, pose.dx, pose.dy, 5, pose.docked ? 0.2 : 0.6);
    const P0 = { ...pose, sink: WD - lift - rd.rise, pitch: rd.pitch, roll: rd.roll }, R = rig(pose.gx, pose.gy, { seed: 5 }, P0), K = R.K;
    wakeLines(frameAng(pose, 1, 1, WD - lift - rd.rise), K, pose.f.v, 24, 7);
    for (const v of [-1, 1]) {
      const c = v * 5.2, WL = [[-23, c - 1.4], [20, c - 1.4], [24, c], [20, c + 1.4], [-23, c + 1.4]], DK = [[-24, c - 1.8], [21, c - 1.8], [25.5, c], [21, c + 1.8], [-24, c + 1.8]];
      const B = [[0, 1, '#3a3d42'], [1, 4, '#f1f1ee']]; B.top = 4; hullBands(R, WL, DK, B);
    }
    R.box(-24, 21, -7, 7, 4, 5.2, '#e3e1da', { layer: 1 });
    R.box(-21, 13, -6.2, 6.2, 5.2, 11.4, '#f4f2ec', { layer: 1 });
    R.face([[13, -6.2, 5.2], [17, -5.4, 5.2], [17, 5.4, 5.2], [13, 6.2, 5.2]], [0, 0, 1], '#e3e1da', { layer: 1 });
    R.face([[13, -6.2, 11.4], [13, 6.2, 11.4], [17, 5.4, 5.2], [17, -5.4, 5.2]], [1, 0, 0.7], '#2f4a5e', { layer: 1, flat: true });
    for (const v of [-1, 1]) {
      R.face([[-20, v * 6.22, 7], [12, v * 6.22, 7], [12, v * 6.22, 10.4], [-20, v * 6.22, 10.4]], [0, v, 0], '#2f4a5e', { layer: 2, flat: true, bias: 0.02 });
      R.side(-22, 12.5, 5.6, 6.4, v * 6.24, '#1f8a8a', { flat: true, bias: 0.03 });
      if (!lod) for (let x = -16; x < 12; x += 4) R.line([x, v * 6.25, 7], [x, v * 6.25, 10.4], 'rgba(230,232,236,0.85)', 0.35, { layer: 2, bias: 0.04 });
    }
    R.box(-22, 14, -6.8, 6.8, 11.4, 12.1, '#e3e1da', { layer: 2 });
    R.box(4, 12, -3.6, 3.6, 12.1, 15.4, '#f4f2ec', { layer: 2 });
    R.face([[12.02, -3.4, 13], [12.02, 3.4, 13], [12.02, 3.4, 15], [12.02, -3.4, 15]], [1, 0, 0], '#2f4a5e', { layer: 2, flat: true, bias: 0.03 });
    R.box(7.4, 8, -0.3, 0.3, 15.4, 19.5, '#3a3d42', { layer: 2 });
    R.draw();
    if (night()) { glow(R.P(7.7, 0, 19.5), 4, '255,250,235', 0.9); glow(R.P(-4, 0, 9), 14, LIGHT.warm, 0.6); glow(R.P(25, 0, 4), 6, LIGHT.head, 0.6); }
  },
  // the Ghent watertram: a long open launch under a flat canopy on posts, benches with passengers
  watertram(pose) {
    const lift = waterLift(pose.gx, pose.gy), rd = ride(pose.gx, pose.gy, pose.dx, pose.dy, 7, pose.docked ? 0.15 : 0.35);
    const P0 = { ...pose, sink: WD - lift - rd.rise, pitch: rd.pitch, roll: rd.roll }, R = rig(pose.gx, pose.gy, { seed: 7 }, P0), K = R.K;
    wakeLines(frameAng(pose, 1, 1, WD - lift - rd.rise), K, pose.f.v, 13, 4);
    const WL = [[-12, -3.6], [8, -3.6], [11.5, -1.6], [12.5, 0], [11.5, 1.6], [8, 3.6], [-12, 3.6]], DK = [[-12.6, -4.2], [8, -4.2], [12.2, -1.9], [13.5, 0], [12.2, 1.9], [8, 4.2], [-12.6, 4.2]];
    const B = [[0, 0.7, '#2b2d31'], [0.7, 3, '#2f5e3a'], [3, 3.6, '#e8e4da']]; B.top = 3.6; hullBands(R, WL, DK, B);
    R.face(DK.map(([x, y]) => [x, y * 0.97, 3.65]), [0, 0, 1], '#b08a5a', { layer: 1 });
    for (let k = 0; k < 4; k++) { const x = -9 + k * 4.4; for (const v of [-1, 1]) { R.box(x - 1.2, x + 1.2, v * 3.4 - 0.9 * v - 0.9, v * 3.4 - 0.9 * v + 0.9, 3.6, 5.2, '#8b5a2b', { layer: 1 }); if (!lod && (k + (v > 0 ? 1 : 0)) % 3) R.ball([x, v * 2.4, 7.4], 0.95, ['#e0b48a', '#c68c5e', '#8d5a3b', '#f0c9a0'][(k + v + 4) % 4], { layer: 2, cap: 'hair', capCol: ['#3b2f2a', '#6b4a2b', '#1e1f22', '#c8a060'][(k * 3 + v + 4) % 4] }); } }
    for (const [x, v] of [[-11.5, -3.5], [-11.5, 3.5], [6.5, -3.5], [6.5, 3.5], [-2.5, -3.5], [-2.5, 3.5]]) R.box(x - 0.2, x + 0.2, v - 0.2, v + 0.2, 3.6, 10, '#3a3d42', { layer: 2 });
    R.box(-12.4, 7.4, -4.1, 4.1, 10, 10.5, '#e9e6de', { layer: 2 });
    R.side(-12, 7, 10.05, 10.45, 4.12, '#2f5e3a', { flat: true, bias: 0.03 });
    R.ball([9, 0, 6.2], 0.9, '#e0b48a', { layer: 2, cap: 'cap', capCol: '#1e2a44' });
    R.draw();
    if (night()) { glow(R.P(-2, 0, 9.6), 10, LIGHT.warm, 0.5); glow(R.P(12.5, 0, 3.5), 4, LIGHT.head, 0.6); }
  },
};
// landing stages: a pontoon that rises and falls with the water, a gangway up to the quay, a shelter and the stop sign
// A long pontoon is depth-sorted in short pieces (u0..u1 along it), so a ferry or a car beside one end is drawn
// in front of or behind the right part of it; the gangway, shelter and sign are one more item (part 'furn').
function dockItems(d, items) {
  const long = d.y1 - d.y0 > d.x1 - d.x0, L = long ? d.y1 - d.y0 : d.x1 - d.x0, n = Math.max(1, Math.ceil(L / 0.5));
  for (let k = 0; k < n; k++) {
    const u0 = k / n, u1 = (k + 1) / n, gx = long ? (d.x0 + d.x1) / 2 : d.x0 + L * (u0 + u1) / 2, gy = long ? d.y0 + L * (u0 + u1) / 2 : (d.y0 + d.y1) / 2;
    items.push({ d: gx + gy - 0.1, gx, gy, fn: () => drawDock(d, u0, u1) });
  }
  const gx = (d.x0 + d.x1) / 2, gy = (d.y0 + d.y1) / 2;
  items.push({ d: gx + gy + 0.05, gx, gy, fn: () => drawDock(d, 'furn') });
}
function drawDock(d, u0, u1) {
  const lift = waterLift((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2), z = -(WD - lift) + 1.6;
  const at = (x, y, h = 0) => { const p = toScreen(x, y); return [p.x, p.y - z - h]; };
  const long = d.y1 - d.y0 > d.x1 - d.x0;
  if (u0 !== 'furn') {
    const x0 = long ? d.x0 : d.x0 + (d.x1 - d.x0) * u0, x1 = long ? d.x1 : d.x0 + (d.x1 - d.x0) * u1;
    const y0 = long ? d.y0 + (d.y1 - d.y0) * u0 : d.y0, y1 = long ? d.y0 + (d.y1 - d.y0) * u1 : d.y1;
    const top = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
    const down = (q) => [q[0], q[1] + 2.2];
    poly([top[3], top[2], down(top[2]), down(top[3])], '#5b5f66', null);
    poly([top[1], top[2], down(top[2]), down(top[1])], '#4a4e55', null);
    poly(top, d.jetty ? '#8a6a44' : '#7d848c', null);
    // outline only on the outer edges of the whole pontoon
    ctx.strokeStyle = INK; ctx.lineWidth = 0.7; ctx.beginPath();
    const seg = (a, b) => { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); };
    if (long) { seg(top[0], top[3]); seg(top[1], top[2]); seg(down(top[1]), down(top[2])); seg(down(top[3]), down(top[2])); if (u0 === 0) seg(top[0], top[1]); if (u1 >= 1) { seg(top[3], top[2]); seg(top[2], down(top[2])); } }
    else { seg(top[0], top[1]); seg(top[3], top[2]); seg(down(top[3]), down(top[2])); if (u0 === 0) seg(top[0], top[3]); if (u1 >= 1) { seg(top[1], top[2]); seg(top[2], down(top[2])); } }
    ctx.stroke();
    if (lod) return;
    // edge rail on the water side, posts every so often
    ctx.strokeStyle = '#c9ccd1'; ctx.lineWidth = 0.35;
    const rail = long ? [[d.x0 + 0.03, y0], [d.x0 + 0.03, y1]] : [[x0, d.y1 - 0.03], [x1, d.y1 - 0.03]];
    ctx.beginPath(); const r0 = at(...rail[0], 2.6), r1 = at(...rail[1], 2.6); ctx.moveTo(r0[0], r0[1]); ctx.lineTo(r1[0], r1[1]); ctx.stroke();
    for (let u = 0; u <= 1.001; u += 0.5) { const x = rail[0][0] + (rail[1][0] - rail[0][0]) * u, y = rail[0][1] + (rail[1][1] - rail[0][1]) * u, a = at(x, y), b = at(x, y, 2.6); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    return;
  }
  if (lod) return;
  // gangway up to the quay (a sloping bridge with handrails)
  const mx = (d.x0 + d.x1) / 2, my = (d.y0 + d.y1) / 2;
  const qx = long ? (isWater(Math.floor(d.x1 + 0.3), Math.floor(my)) ? d.x0 - 0.35 : d.x1 + 0.35) : mx, qy = long ? my : (isWater(Math.floor(mx), Math.floor(d.y1 + 0.3)) ? d.y0 - 0.35 : d.y1 + 0.35);
  const ex = long ? (qx > mx ? d.x1 : d.x0) : mx, ey = long ? my : (qy > my ? d.y1 : d.y0);
  const g0 = at(ex, ey), q = toScreen(qx, qy), g1 = [q.x, q.y];
  const w = long ? [0, 0.12] : [0.12, 0], s0 = toScreen(w[0], w[1]), s = [s0.x - toScreen(0, 0).x, s0.y - toScreen(0, 0).y];
  poly([[g0[0] - s[0], g0[1] - s[1]], [g0[0] + s[0], g0[1] + s[1]], [g1[0] + s[0], g1[1] + s[1]], [g1[0] - s[0], g1[1] - s[1]]], '#9aa0a6', 'rgba(30,26,22,0.5)', 0.3);
  // shelter and the stop sign with its name
  if (!d.jetty) {
    const sx = d.x0 + (d.x1 - d.x0) * 0.5, sy = d.y0 + (d.y1 - d.y0) * 0.7;
    const b0 = at(sx - 0.1, sy - 0.3), b1 = at(sx - 0.1, sy - 0.3, 9);
    ctx.fillStyle = 'rgba(190,220,232,0.55)'; ctx.fillRect(b0[0] - 3, b1[1], 6, b0[1] - b1[1]);
    ctx.fillStyle = '#2b2d31'; ctx.fillRect(b0[0] - 3.4, b1[1] - 1, 6.8, 1.2);
  }
  const p0 = at(mx, my), p1 = at(mx, my, 11);
  ctx.strokeStyle = '#8a8d92'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
  ctx.font = '700 2.2px Nunito, sans-serif';
  const tw = Math.max(8, ctx.measureText(d.name).width + 2);
  ctx.fillStyle = '#1e2a44'; ctx.fillRect(p1[0] - tw / 2, p1[1] - 3.4, tw, 3.4);
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(d.name, p1[0], p1[1] - 1.6);
  if (night()) glow(at(mx, my, 10), 7, LIGHT.warm, 0.5);
}
// roaming boats: one tile at a time, the next tile reserved before the bow reaches it, waiting (and then trying
// another way) when it is taken; they keep out of berths, pontoons and moored boats and keep clear of ferries
function boatTileFree(x, y, b, from) {
  if (!isWater(x, y)) return false;
  for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
    const c = cellAt(x + ox, y + oy);
    if (c < 0 || dockCells.has(c)) return false;
    const o = wslots.get(c); if (o && o !== b) return false;
  }
  if (mooredTiles.has(x + y * GRID)) return false;
  for (const f of ferries) {
    // clear of ferries, but not hemmed in: a boat may pass one that lies waiting, and always sail away from one
    const d = Math.hypot(f.fx - x - 0.5, f.fy - y - 0.5);
    if (d < 1.7 && !(f.s > 0 && f.v < 0.02) && !(from && d > Math.hypot(f.fx - from[0] - 0.5, f.fy - from[1] - 0.5))) return false;
  }
  return true;
}
function boatTile(x, y, b, on) {
  for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
    const c = cellAt(x + ox, y + oy); if (c < 0) continue;
    if (on) wslots.set(c, b); else if (wslots.get(c) === b) wslots.delete(c);
  }
}
function pickBoatTile(b, me, avoidBack) {
  const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [b.px + dx, b.py + dy]).filter(([x, y]) => (x === b.ox && y === b.oy) || boatTileFree(x, y, me, [b.px, b.py]));   // the tile behind is still its own
  let fwd = opts.filter(([x, y]) => !(x === b.ox && y === b.oy));
  if (!fwd.length && !avoidBack) fwd = opts;
  if (!fwd.length) return null;
  const straight = fwd.find(([x, y]) => x - b.px === b.px - b.ox && y - b.py === b.py - b.oy);
  return straight && Math.random() < 0.6 ? straight : fwd[Math.floor(Math.random() * fwd.length)];
}
function stepBoat(b, dt) {
  if (!b.init) {
    b.init = true; b.v = 0; b.waitT = 0; b.hasQ = false;
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const c = cellAt(b.px + dx + 0.25, b.py + dy + 0.25), o = c >= 0 && wslots.get(c); return o && o !== b; });
    if (near || !boatTileFree(b.px, b.py, b)) { b.hidden = true; return; }   // spawned in a berth, or on or right beside another vessel: sits this one out
    boatTile(b.px, b.py, b, true); b.t = 1; b.nx = b.px; b.ny = b.py; b.ox = -1;
  }
  if (b.hidden || !dt) return;
  // between px and nx (both held); half-way along, it reserves the tile after that, or slows to wait at nx
  if (!b.hasQ && b.t >= 0.4) {
    const q = pickBoatTile({ px: b.nx, py: b.ny, ox: b.px, oy: b.py }, b, (b.waitT += dt) < 5);
    if (q) { [b.qx, b.qy] = q; boatTile(b.qx, b.qy, b, true); b.hasQ = true; b.waitT = 0; }
  }
  const target = b.hasQ ? 1 : Math.max(0, Math.min(1, (1 - b.t) / 0.45));
  b.v += (target - b.v) * Math.min(1, dt * (target < b.v ? 5 : 1.2));
  b.t = Math.min(b.hasQ ? 2 : 1, b.t + b.sp * b.v * dt);
  if (b.rel && b.t >= 0.5) { boatTile(b.rel[0], b.rel[1], b, false); b.rel = null; }
  if (b.t >= 1 && b.hasQ) {
    if (b.rel) boatTile(b.rel[0], b.rel[1], b, false);
    // turning back: the tile behind is the one it sails into, so it keeps that
    const back = b.qx === b.px && b.qy === b.py;
    b.rel = !back && (b.px !== b.nx || b.py !== b.ny) ? [b.px, b.py] : null;   // the stern is still over it until half-way
    b.t -= 1; b.ox = b.px; b.oy = b.py; b.px = b.nx; b.py = b.ny; b.nx = b.qx; b.ny = b.qy; b.hasQ = false;
    if (b.ox === b.px && b.oy === b.py) b.ox = -1;
  }
}
// oriented box: u along the heading, v across; v0 shifts it sideways
function obox(pt, u0, u1, z0, z1, col, vw = 1, v0 = 0) {
  const c = [[u0, v0 - vw], [u1, v0 - vw], [u1, v0 + vw], [u0, v0 + vw]];
  const mid = pt((u0 + u1) / 2, v0, z0);
  for (let k = 0; k < 4; k++) {
    const [ua, va] = c[k], [ub, vb] = c[(k + 1) % 4];
    const A = pt(ua, va, z0), B = pt(ub, vb, z0);
    const mx = (A[0] + B[0]) / 2 - mid[0], my = (A[1] + B[1]) / 2 - mid[1];
    if (my < 0) continue;
    poly([pt(ua, va, z0), pt(ub, vb, z0), pt(ub, vb, z1), pt(ua, va, z1)], shade(col, mx > 0 ? -0.05 : -0.18));
  }
  poly(c.map(([u, v]) => pt(u, v, z1)), shade(col, 0.12));
}
let streetLamps = [];
function initLamps() {
  streetLamps = [];
  const road = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID && terrain[x + y * GRID] === 1;
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!road(x, y) || (x + y) % 2) continue;  // every other street tile
    // stand on the sidewalk, on the first side that borders something other than street
    const sides = [[0, -1, 0.5, 0.07], [-1, 0, 0.07, 0.5], [0, 1, 0.5, 0.93], [1, 0, 0.93, 0.5]];
    const s2 = sides.find(([dx, dy]) => !road(x + dx, y + dy) && !(terrain[(x + dx) + (y + dy) * GRID] === 4));
    if (s2) streetLamps.push({ gx: x + s2[2], gy: y + s2[3], lx: x + 0.5, ly: y + 0.5 });
  }
  if (mapInfo().farm) streetLamps = [];   // no electric street lights in an Amish valley
  // small street trees on the sidewalks in between
  streetTrees = [];
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!road(x, y) || (x + y) % 2 === 0 || hash(x * 31 + y * 7) % 3 === 0) continue;
    const sides = [[0, -1, 0.5, 0.06], [-1, 0, 0.06, 0.5], [0, 1, 0.5, 0.94], [1, 0, 0.94, 0.5]];
    const s2 = sides.find(([dx, dy]) => !road(x + dx, y + dy) && terrain[(x + dx) + (y + dy) * GRID] !== 4 && terrain[(x + dx) + (y + dy) * GRID] !== 2);
    if (s2) streetTrees.push({ gx: x + s2[2], gy: y + s2[3], seed: x * 97 + y });
  }
}
let streetTrees = [];
// soft shadow on the ground under a tree or bush (sun from the upper left)
// Trees sway in the wind. While a tree is baked into the atlas the sway is off; the copy is then sheared
// each frame so the crown moves and the foot stays put (see swayBlit). [dx, h]: sideways offset at height h.
let swayOff = false;
const swayAt = (seed, f, d, a, b) => { if (swayOff) return 0; const w = weather.wind || 0; return Math.sin(time * (f + w / d) + seed) * (a + w / b); };
const palmSway = (seed, s) => [swayAt(seed, 1.2, 15, 1, 10), 22 * s];
const streetTreeSway = (t) => mapInfo().desert ? palmSway(t.seed, 0.5) : [swayAt(t.seed, 1.5, 12, 0.8, 10), 13 * (0.55 + (hash(t.seed) % 20) / 100)];
const parkTreeSway = (seed) => mapInfo().desert ? palmSway(seed, 0.85 + (hash(seed) % 30) / 100) : [swayAt(seed, 1.2, 15, 0.8, 12), 24 * (1 + (hash(seed) % 30) / 100)];
const treeSway = (seed) => mapInfo().desert ? palmSway(seed, 0.75 + (hash(seed) % 30) / 100) : [swayAt(seed, 1.5, 12, 1.2, 8), 16 * (0.8 + (hash(seed) % 40) / 100)];
// A leafy crown built up in layers: branches from the top of the trunk out into the crown, then clumps of leaves
// from the shaded back (dark) to the sunlit front and top (light). Every layer is a little see-through, so the
// branches and the layer behind show through the thin parts, and loose leaves speckle the edge. Seeded, so a tree
// always looks the same; trees are baked once into the picture atlas, so the detail costs nothing per frame.
function crown(x, y, rx, ry, col, seed, o = {}) {
  let r = (hash(seed * 7 + 3) % 2147483646) + 1;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const ty = o.trunkTop ?? y + ry * 0.85;
  // branches
  ctx.strokeStyle = o.bark || '#5e4128'; ctx.lineCap = 'round';
  const nb = o.branches ?? 5;
  for (let k = 0; k < nb; k++) {
    const a = -Math.PI / 2 + (k - (nb - 1) / 2) * 0.6 + (rnd() - 0.5) * 0.3, ex = x + Math.cos(a) * rx * 0.78, ey = y + Math.sin(a) * ry * 0.7;
    ctx.lineWidth = Math.max(0.45, rx * 0.085); ctx.beginPath(); ctx.moveTo(x, ty); ctx.quadraticCurveTo(x + (ex - x) * 0.25, ty - (ty - ey) * 0.6, ex, ey); ctx.stroke();
    ctx.lineWidth = Math.max(0.3, rx * 0.04); ctx.beginPath(); ctx.moveTo(x + (ex - x) * 0.6, ty - (ty - ey) * 0.75); ctx.lineTo(ex + (rnd() - 0.5) * rx * 0.5, ey - ry * 0.25); ctx.stroke();
  }
  ctx.lineCap = 'butt';
  // leaf layers: shade, opacity, how far out the clumps reach, how many clumps
  const L = Q.flat ? [[-0.3, 0.92, 1, 6], [0.02, 0.86, 0.75, 5], [0.22, 0.8, 0.45, 3]]
    : [[-0.36, 0.86, 1.0, 13], [-0.18, 0.76, 0.92, 11], [0.02, 0.7, 0.74, 9], [0.16, 0.66, 0.52, 6], [0.3, 0.6, 0.3, 4]];
  for (const [sh, a, spread, n] of L) {
    const lift = (sh + 0.34) / 0.66;                     // lighter layers sit higher and towards the light (left)
    const ox = -lift * rx * 0.2, oy = -lift * ry * 0.28;
    ctx.fillStyle = shade(col, sh); ctx.globalAlpha = a; ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const ang = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * spread;
      const cx = x + ox + Math.cos(ang) * rx * d * 0.6, cy = y + oy + Math.sin(ang) * ry * d * 0.6;
      const rr = (0.24 + rnd() * 0.14) * Math.min(rx, ry) * (0.7 + spread * 0.35);
      ctx.moveTo(cx + rr, cy); ctx.arc(cx, cy, rr, 0, 7);
    }
    ctx.fill();
  }
  // loose leaves round the edge and a few bright ones on top
  if (!lod && !Q.flat) {
    const dots = Math.round(10 + rx * 1.4);
    for (let k = 0; k < dots; k++) {
      const ang = rnd() * Math.PI * 2, d = 0.62 + rnd() * 0.26, top = Math.sin(ang) < -0.2;
      ctx.globalAlpha = 0.8; ctx.fillStyle = shade(col, top ? 0.3 : -0.25);
      const lx = x + Math.cos(ang) * rx * d, ly = y + Math.sin(ang) * ry * d, w = Math.max(0.5, rx * 0.09);
      ctx.beginPath(); ctx.ellipse(lx, ly, w, w * 0.6, ang, 0, 7); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
function groundShadow(x, y, rx) { ctx.fillStyle = 'rgba(25,35,20,0.22)'; ctx.beginPath(); ctx.ellipse(x + rx * 0.25, y + 0.8, rx, rx * 0.42, 0, 0, 7); ctx.fill(); }
// tropical palm for desert maps: curved ringed trunk, drooping fronds, a bunch of dates
function palm(px, py, s, seed) {
  const sway = swayAt(seed, 1.2, 15, 1, 10);
  const h = 22 * s, lean = ((seed % 7) - 3) * 0.9;
  const tx = px + lean + sway, ty = py - h;
  groundShadow(px + 3 * s, py, 9 * s);
  ctx.strokeStyle = '#8a6a44'; ctx.lineWidth = 2.2 * s; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(px, py); ctx.quadraticCurveTo(px + lean * 0.2, py - h * 0.6, tx, ty); ctx.stroke();
  ctx.strokeStyle = '#6a4e30'; ctx.lineWidth = 0.9 * s; ctx.beginPath(); ctx.moveTo(px + 0.8 * s, py); ctx.quadraticCurveTo(px + lean * 0.2 + 0.8 * s, py - h * 0.6, tx + 0.8 * s, ty); ctx.stroke();
  ctx.strokeStyle = '#6e5234'; ctx.lineWidth = 0.5;
  for (let k = 1; k < 6; k++) { const u = k / 6, x = px + (tx - px) * u * u, y = py - h * u; ctx.beginPath(); ctx.moveTo(x - 1.1 * s, y); ctx.lineTo(x + 1.1 * s, y); ctx.stroke(); }
  for (let k = 0; k < 7; k++) {
    const a = k / 7 * Math.PI * 2 + seed, L = (9 + (k % 3) * 2) * s, ex = tx + Math.cos(a) * L, ey = ty + Math.sin(a) * L * 0.45 + 4 * s;
    ctx.strokeStyle = k % 2 ? '#4f8a3a' : '#5f9c44'; ctx.lineWidth = 2.4 * s;
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx + Math.cos(a) * L * 0.6, ty - 3 * s + Math.sin(a) * L * 0.2, ex, ey); ctx.stroke();
    if (!lod) {   // leaflets along the frond, drooping
      ctx.strokeStyle = k % 2 ? '#3d7230' : '#4a8236'; ctx.lineWidth = 0.7 * s;
      for (let j = 2; j < 6; j++) { const u = j / 6, fx = tx + (ex - tx) * u, fy = ty + (ey - ty) * u - 2 * s * (1 - u) * u * 4; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx - Math.sin(a) * 2.2 * s, fy + 2.4 * s); ctx.moveTo(fx, fy); ctx.lineTo(fx + Math.sin(a) * 2.2 * s, fy + 2.4 * s); ctx.stroke(); }
    }
  }
  ctx.lineCap = 'butt';
  ctx.fillStyle = '#a0572e'; ctx.beginPath(); ctx.arc(tx + 1, ty + 2, 1.3 * s, 0, 7); ctx.fill();
}
function streetTree(t) {
  if (mapInfo().desert) return palm(toScreen(t.gx, t.gy).x, toScreen(t.gx, t.gy).y, 0.5, t.seed);
  const p = toScreen(t.gx, t.gy), s = 0.55 + (hash(t.seed) % 20) / 100;
  ctx.fillStyle = '#6b4a2b'; ctx.fillRect(p.x - 0.8, p.y - 9 * s, 1.6, 9 * s);
  const sway = swayAt(t.seed, 1.5, 12, 0.8, 10);
  groundShadow(p.x, p.y, 4.5 * s);
  const sc = (mapInfo().farm ? ['#3f6e34', '#4a7a3a', '#3a6630'] : ['#4f8a3c', '#5a9444', '#4a8238'])[hash(t.seed) % 3];
  crown(p.x + sway, p.y - 14 * s, 6.2 * s, 6.4 * s, sc, t.seed, { trunkTop: p.y - 8 * s, bark: '#6b4a2b', branches: 4 });
}
function streetLamp(L) {
  const p = toScreen(L.gx, L.gy), q = toScreen(L.lx, L.ly);
  const H = 17;
  ctx.strokeStyle = '#3a3d42'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - H); ctx.lineTo(p.x + (q.x - p.x) * 0.35, p.y - H + (q.y - p.y) * 0.35 - 1); ctx.stroke();
  const hx = p.x + (q.x - p.x) * 0.35, hy = p.y - H + (q.y - p.y) * 0.35;
  ctx.fillStyle = night() ? '#fff1c8' : '#5a5e66'; ctx.fillRect(hx - 1.5, hy - 1, 3, 1.6);
  if (night()) {
    // warm pool of light on the street, kept small so it does not look like a building
    lights.push({ glow: true, x: q.x, y: q.y, r: 22, col: '255,205,120', a: 0.28 });
    lights.push({ glow: true, x: hx, y: hy, r: 5, col: '255,236,190', a: 0.9 });
  }
}
export const resetWorld = () => { worldGen++; if (dust.on) endDust(); gunshipEngine(false); outposts.length = 0; gunship = null; nextRun = 40; wrecks.length = 0; effects.length = 0; ufos.length = 0; shake.t = 0; initTraffic(); initMarina(); initFerry(); initLamps(); };

// ---------- demolition: the screen shakes, a fireball goes off, the building pancakes down in a cascade of rubble ----------
const wrecks = [];                       // buildings that are still collapsing (already gone from the game state)
const shake = { t: 0, dur: 0.7, amp: 0 };
const WRECK_T = 1.5;                     // seconds from bang to gone
// delay: seconds the building keeps standing before it blows (used to make disasters roll through a district)
export function demolish(gx, gy, t, delay = 0, quiet = false) {
  wrecks.push({ b: { ...t, x: gx, y: gy, i: -1, wreck: true, born: 1, damaged: false }, t: -delay, seed: hash(t.id || 1), quiet, boomed: false });
  stepWrecks(0);
}
function boom(w) {
  const { b } = w, k = b.size || 1;
  w.boomed = true;
  shake.t = shake.dur; shake.amp = Math.max(shake.t > 0 ? shake.amp : 0, 7 + k * 3);
  if (w.quiet) return;                    // zapped by a death ray: no fireball, the beam is the show
  const p = toScreen(b.x + k / 2, b.y + k / 2);
  const FIRE = ['#fff2b0', '#ffd34d', '#ff9a3c', '#e8502a'];
  // flash, a pressure ring over the ground, then the fireball
  particles.push({ x: p.x, y: p.y - 26, vx: 0, vy: 0, g: 0, life: 0.3, life0: 0.3, r: 74 * k, kind: 'flash' }, { x: p.x, y: p.y, vx: 0, vy: 0, g: 0, life: 0.5, life0: 0.5, r: HW * 2.1 * k, col: '#f3e6cc', kind: 'ring' });
  for (let i = 0; i < 9; i++) particles.push({ x: p.x + (Math.random() - 0.5) * 34 * k, y: p.y - Math.random() * 12, vx: (Math.random() - 0.5) * 0.4, vy: -0.4, life: 0.8 + Math.random() * 0.3, kind: 'flame', g: -0.006, r: 10 + Math.random() * 9 });
  for (let i = 0; i < 16; i++) particles.push({ x: p.x + (Math.random() - 0.5) * 16, y: p.y - 24 - Math.random() * 20, vx: (Math.random() - 0.5) * 6, vy: -Math.random() * 5 - 0.5, life: 1, col: ['#8a7a66', '#b9a88c', '#a0573f', '#6e6259'][i % 4], kind: 'dot', g: 0.24 });
  for (let i = 0; i < 10; i++) particles.push({ x: p.x + (Math.random() - 0.5) * 22 * k, y: p.y - 20 - Math.random() * 30, vx: (Math.random() - 0.5) * 2.4, vy: -Math.random() * 1.6, life: 0.55, col: FIRE[i % 4], kind: 'puff', g: -0.02, r: 7 + Math.random() * 7 });
  // sparks flying out
  for (let i = 0; i < 34; i++) particles.push({ x: p.x, y: p.y - 30, vx: (Math.random() - 0.5) * 7, vy: -Math.random() * 6 - 1, life: 0.9, col: FIRE[i % 4], kind: 'dot', g: 0.22 });
  // a dark smoke column that lingers
  for (let i = 0; i < 12; i++) particles.push({ x: p.x + (Math.random() - 0.5) * 26 * k, y: p.y - 10 - Math.random() * 40, vx: (Math.random() - 0.5) * 0.6, vy: -0.4 - Math.random() * 0.8, life: 1.7, col: i % 2 ? '#5d5a57' : '#8a847b', kind: 'puff', g: -0.004, r: 6 + Math.random() * 6 });
}
function drawWreck(w) {
  const b = w.b, k = b.size || 1, p = toScreen(b.x + k / 2, b.y + k / 2);
  if (w.t < 0) { drawBuilding(b); return; }   // still standing, its turn hasn't come yet
  const u = Math.min(1, w.t / WRECK_T);
  const fall = u < 0.18 ? 0 : Math.pow((u - 0.18) / 0.82, 1.7);   // short tremble, then everything gives way
  const dir = w.seed % 2 ? 1 : -1;
  ctx.save();
  ctx.globalAlpha = 1 - Math.max(0, (u - 0.82) / 0.18);
  const jx = (u < 0.18 ? 2.2 : 1.2 * (1 - fall)) * Math.sin(time * 70 + w.seed);
  ctx.translate(p.x + jx, p.y);
  ctx.rotate(fall * 0.14 * dir);
  ctx.transform(1, 0, fall * 0.25 * dir, 1, 0, 0);                  // the top leans over as it goes
  ctx.scale(1, Math.max(0.03, 1 - fall));                            // floors stack down onto each other
  ctx.translate(-p.x, -p.y);
  drawBuilding(b);
  ctx.restore();
  if (ghost || u < 0.18 || u > 0.95) return;
  // cascade: chunks of wall break off the falling top and tumble down, dust rolls out at street level
  const top = p.y - 70 * (1 - fall) * Math.min(1.6, k);
  const RUB = ['#8a7a66', '#b9a88c', '#6e6259', '#d8d2c4', '#a0573f'];
  for (let i = 0; i < 3; i++) particles.push({ x: p.x + (Math.random() - 0.5) * HW * 0.9 * k, y: top + Math.random() * 20, vx: (Math.random() - 0.5) * 2.2, vy: Math.random() * 0.6, life: 0.7, col: RUB[(Math.random() * RUB.length) | 0], kind: 'dot', g: 0.32 });
  if (Math.random() < 0.6) particles.push({ x: p.x + (Math.random() - 0.5) * HW * 1.4 * k, y: p.y + (Math.random() - 0.5) * HH * k, vx: (Math.random() - 0.5) * 2.4, vy: -Math.random() * 0.4, life: 1.1, col: '#cbb89a', kind: 'puff', g: 0, r: 5 + Math.random() * 6 });
}
function stepWrecks(dt) {
  for (let i = wrecks.length - 1; i >= 0; i--) {
    const w = wrecks[i]; w.t += dt;
    if (w.t >= 0 && !w.boomed) boom(w);
    if (w.t >= WRECK_T) { wrecks.splice(i, 1); burst(w.b.x + ((w.b.size || 1) - 1) / 2, w.b.y + ((w.b.size || 1) - 1) / 2, 'dust'); }
  }
}

// ---------- mountains (terrain) ----------
// Mountain tiles are grouped greedily into 3x3, 2x2 and 1x1 blocks, each drawn as one rock shape.
// Height depends on where it stands: the far upper-right of the board (high x, low y) gets the giants,
// everything nearer the viewer stays low so it never hides the city behind it.
let mtnCache = null;
function mountainBlocks() {
  if (mtnCache && mtnCache.map === S.map) return mtnCache.list;
  const used = new Uint8Array(GRID * GRID), list = [];
  const isM = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID && terrain[x + y * GRID] === 5 && !used[x + y * GRID];
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!isM(x, y)) continue;
    let k = 1;
    for (const s of [3, 2]) { let ok = true; for (let j = 0; j < s && ok; j++) for (let i = 0; i < s && ok; i++) ok = isM(x + i, y + j); if (ok) { k = s; break; } }
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) used[x + i + (y + j) * GRID] = 1;
    const seed = hash(x * 131 + y * 17 + 5);
    const back = Math.max(0, Math.min(1, ((x + k / 2) - (y + k / 2)) / GRID * 1.4 + 0.25));   // 1 = far upper-right
    const front = (x + y) / (2 * GRID);                                                      // 1 = closest to the viewer
    const hf = Math.max(0.18, back * back * 1.6 - front * 0.35);
    list.push({ x, y, k, seed, hf, shape: ['peak', 'twin', 'mesa', 'ridge', 'peak'][seed % 5] });
  }
  mtnCache = { map: S.map, list };
  return list;
}
function drawMountain(m) {
  const p = toScreen(m.x + m.k / 2, m.y + m.k / 2), W = HW * m.k * 0.98, D = HH * m.k * 0.98;
  const H = (34 + (m.seed % 4) * 9) * m.k * m.hf * (m.shape === 'mesa' ? 0.55 : 1);
  const L = '#b0744a', R = '#8e5a37', T = '#c98e5e', E = 'rgba(60,35,20,0.45)';
  const x = p.x, y = p.y;
  poly([[x - W, y], [x, y - D], [x + W, y], [x, y + D]], '#b98a5c', null);   // rocky foot
  const cap = (cx, h, w) => { if (h > 40) poly([[cx - w * 0.14, y - h * 0.84], [cx, y - h], [cx + w * 0.16, y - h * 0.82], [cx, y - h * 0.88]], '#ead2a8', null); };
  const strata = (cx, h, w) => { ctx.strokeStyle = 'rgba(70,40,20,0.3)'; ctx.lineWidth = 0.6; for (let k = 1; k < 4; k++) { const z = y - h * k / 4; ctx.beginPath(); ctx.moveTo(cx - w * (1 - k / 4) * 0.85, z + 2); ctx.lineTo(cx + w * (1 - k / 4) * 0.85, z + 3); ctx.stroke(); } };
  const peak = (cx, h, w, c1 = L, c2 = R) => {
    poly([[cx - w, y], [cx - w * 0.35, y - h * 0.5], [cx, y - h], [cx, y + D * 0.25]], c1, E, 0.8);
    poly([[cx, y - h], [cx + w * 0.4, y - h * 0.55], [cx + w, y], [cx, y + D * 0.25]], c2, E, 0.8);
    strata(cx, h, w);
    if (!lod) {   // gullies running down from the summit, and loose scree
      ctx.strokeStyle = 'rgba(70,40,20,0.35)'; ctx.lineWidth = 0.7;
      for (const g of [-0.55, -0.25, 0.3, 0.6]) { ctx.beginPath(); ctx.moveTo(cx + w * g * 0.25, y - h * 0.8); ctx.quadraticCurveTo(cx + w * g * 0.6, y - h * 0.4, cx + w * g * 0.85, y - h * 0.08); ctx.stroke(); }
      ctx.fillStyle = 'rgba(255,235,200,0.18)'; ctx.beginPath(); ctx.moveTo(cx, y - h); ctx.lineTo(cx - w * 0.35, y - h * 0.5); ctx.lineTo(cx - w * 0.15, y - h * 0.45); ctx.closePath(); ctx.fill();
    }
    cap(cx, h, w);
  };
  if (m.shape === 'peak') peak(x + W * 0.05, H, W * 0.92);
  else if (m.shape === 'twin') { peak(x + W * 0.3, H, W * 0.7); peak(x - W * 0.3, H * 0.72, W * 0.65, T, L); }
  else if (m.shape === 'ridge') { peak(x + W * 0.45, H * 0.7, W * 0.5); peak(x, H, W * 0.6); peak(x - W * 0.45, H * 0.6, W * 0.5, T, L); }
  else {
    // mesa: steep sides, flat table top, layered red rock
    const tw = W * 0.55;
    poly([[x - W * 0.9, y], [x - tw, y - H], [x, y - H + D * 0.3], [x, y + D * 0.2]], L, E, 0.8);
    poly([[x, y - H + D * 0.3], [x + tw, y - H], [x + W * 0.9, y], [x, y + D * 0.2]], R, E, 0.8);
    poly([[x - tw, y - H], [x, y - H - D * 0.35], [x + tw, y - H], [x, y - H + D * 0.3]], T, E, 0.8);
    ctx.strokeStyle = 'rgba(120,50,25,0.45)'; ctx.lineWidth = 1;
    for (const f of [0.3, 0.55, 0.8]) { ctx.beginPath(); ctx.moveTo(x - W * 0.9 + (W * 0.9 - tw) * f, y - H * f); ctx.lineTo(x, y - H * f + D * 0.25); ctx.lineTo(x + W * 0.9 - (W * 0.9 - tw) * f, y - H * f); ctx.stroke(); }
  }
  // a few boulders and a goat path
  for (let k = 0; k < 2 + m.k; k++) { const a = k * 1.7 + m.seed, bx = x + Math.cos(a) * W * 0.75, by = y + Math.sin(a) * D * 0.6; ctx.fillStyle = k % 2 ? R : L; ctx.beginPath(); ctx.ellipse(bx, by, 2.5, 1.6, 0, 0, 7); ctx.fill(); }
}

// ---------- drone sound: a synthesised propeller hum (Web Audio, no files) ----------
// It fades in while the mouse is over a drone or the camera is zoomed in with drones in view.
let droneAudio = null, muted = false;
export const audioBus = () => droneAudio;
export const isMuted = () => muted;
// mute silences everything the game plays, at once but without a click in the speakers
export function setMuted(on) {
  muted = on; if (!droneAudio) return;
  const { ac, master } = droneAudio; master.gain.cancelScheduledValues(ac.currentTime); master.gain.setTargetAtTime(on ? 0 : MASTER_VOLUME, ac.currentTime, 0.04);
}
export const inWater = (x, y) => inWet(x, y);
const MASTER_VOLUME = 0.35;   // overall loudness of all sound effects (1 = full)
export function unlockAudio() {
  // browsers only allow sound after a click or key press, so this runs on the first pointer down
  if (droneAudio) { if (droneAudio.ac.state === 'suspended' && !document.hidden) droneAudio.ac.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  // every sound in the game goes through this one master volume
  const ac = new AC(), master = ac.createGain(); master.gain.value = muted ? 0 : MASTER_VOLUME; master.connect(ac.destination);
  const out = ac.createGain(); out.gain.value = 0; out.connect(master);
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 2; lp.connect(out);
  const oscs = [[96, 'sawtooth', 0.35], [97.3, 'sawtooth', 0.3], [192.5, 'square', 0.08], [48, 'triangle', 0.4]].map(([f, type, g]) => {
    const o = ac.createOscillator(), gg = ac.createGain(); o.type = type; o.frequency.value = f; gg.gain.value = g; o.connect(gg); gg.connect(lp); o.start(); return o;
  });
  // slow wobble in pitch, like a propeller drifting with the wind
  const lfo = ac.createOscillator(), lg = ac.createGain(); lfo.frequency.value = 0.7; lg.gain.value = 3; lfo.connect(lg); oscs.forEach((o) => lg.connect(o.frequency)); lfo.start();
  droneAudio = { ac, out, lp, master };
}
// short synthesised sound effects (need the audio context that unlockAudio() made on the first click)
function noiseBurst(ac, dur) {
  const b = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
  const src = ac.createBufferSource(); src.buffer = b; return src;
}
function sfx(build) { unlockAudio(); if (!droneAudio) return; const { ac, master } = droneAudio, out = ac.createGain(); out.connect(master); build(ac, out, ac.currentTime); }
// the cannon: a sharp crack with a deep thump under it, then a short echo
export function playCannon() {
  sfx((ac, out, t) => {
    out.gain.setValueAtTime(0.55, t);
    const n = noiseBurst(ac, 0.45), hp = ac.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1400; hp.Q.value = 0.7;
    n.connect(hp); hp.connect(out); n.start(t);
    const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.35);
    g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.55);
    const e = noiseBurst(ac, 0.6), lp = ac.createBiquadFilter(), eg = ac.createGain(); lp.type = 'lowpass'; lp.frequency.value = 500; eg.gain.value = 0.25;
    e.connect(lp); lp.connect(eg); eg.connect(out); e.start(t + 0.22);
  });
}
// the crash on the ground: a long rumbling explosion
export function playBoom(size = 1) {
  sfx((ac, out, t) => {
    out.gain.setValueAtTime(0.7 * size, t);
    const n = noiseBurst(ac, 1.6), lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1200, t); lp.frequency.exponentialRampToValueAtTime(120, t + 1.4);
    n.connect(lp); lp.connect(out); n.start(t);
    const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(25, t + 1);
    g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.2); o.connect(g); g.connect(out); o.start(t); o.stop(t + 1.3);
  });
}
function droneVolume(level) {
  if (!droneAudio) return;
  const { ac, out, lp } = droneAudio, v = Math.max(0, Math.min(1, level)) * 0.18;
  out.gain.setTargetAtTime(v, ac.currentTime, 0.25);
  lp.frequency.setTargetAtTime(500 + level * 900, ac.currentTime, 0.3);   // closer = brighter
}

// ---------- drones: grey fixed-wing military drones circling slowly over maps that list them ----------
const drones = [];
// a screen direction as a unit step on the grid, so a flying model can point any way round
function headingOf(dir) {
  const sx = Math.cos(dir) / HW, sy = Math.sin(dir) / HH, x = sx + sy, y = sy - sx, l = Math.hypot(x, y) || 1;
  return { dx: x / l, dy: y / l };
}
// surveillance drone: slim body with a bulged nose, long straight wings, V-tail, camera ball and a pusher propeller
function droneModel(pose, d) {
  const R = rig(0, 0, d, { ...pose, roll: 0.12 * Math.sign(d.sp) }), C = '#a4abb3', n = 8;
  const st = [[-9, 0.5, 0.2], [-6, 0.95, 0.1], [0, 1.15, 0], [4, 1.35, 0.25], [7, 1.3, 0.35], [9, 0.75, 0.1], [9.9, 0.15, -0.1]];   // x, radius, height
  for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < n; k++) {
    const a = k / n * 6.283, b = (k + 1) / n * 6.283, m = (a + b) / 2, p = (s, q) => [s[0], Math.cos(q) * s[1], s[2] + Math.sin(q) * s[1]];
    R.face([p(st[i], a), p(st[i + 1], a), p(st[i + 1], b), p(st[i], b)], [(st[i][1] - st[i + 1][1]) * 0.4, Math.cos(m), Math.sin(m)], C, { edge: false, lift: 0.12 * Math.sin(m) });
  }
  for (const s of [-1, 1]) {
    R.face([[1.4, s * 0.9, 0.5], [0.5, s * 14, 1.1], [-0.7, s * 14, 1.1], [-1.4, s * 0.9, 0.5]], [0, 0, 1], C, { two: true, lift: 0.12 });
    R.face([[-0.7, s * 1, 0.52], [-0.5, s * 13.6, 1.12], [-0.7, s * 14, 1.1], [-1.4, s * 0.9, 0.5]], [0, 0, 1], '#7c848d', { layer: 2, two: true });   // ailerons
    R.face([[-6.6, s * 0.5, 0.5], [-8, s * 3.6, 3.2], [-9.3, s * 3.6, 3.2], [-8.8, s * 0.4, 0.5]], [0, -s * 0.7, 0.7], C, { two: true });
  }
  const pr = time * 26;
  R.line([-9.4, Math.cos(pr) * 1.9, 0.2 + Math.sin(pr) * 1.9], [-9.4, -Math.cos(pr) * 1.9, 0.2 - Math.sin(pr) * 1.9], 'rgba(40,42,46,0.8)', 0.4);
  R.ball([6.2, 0, -1.4], 0.9, '#3c4148'); R.ball([6.7, 0, -1.6], 0.35, '#8fc6e8', { bias: 0.2 });
  R.draw();
}
function drawDrones() {
  if (!mapInfo().drones) { drones.length = 0; droneVolume(0); return; }
  let level = 0;
  const c = toScreen(GRID / 2, GRID / 2), span = GRID * HW;
  while (drones.length < mapInfo().drones) drones.push({ a: Math.random() * 6.28, r: 0.35 + Math.random() * 0.45, sp: (0.05 + Math.random() * 0.04) * (Math.random() < 0.5 ? -1 : 1), z: 150 + Math.random() * 60 });
  for (const d of drones) {
    if (d.down > time) continue;                       // shot down: a replacement arrives after 10 s
    if (d.down) { d.down = 0; d.a = Math.random() * 6.28; d.rT = d.r; d.r = 1.6; }   // ...flying in from beyond the board edge
    if (d.rT) { d.r += (d.rT - d.r) * Math.min(1, frameDt * 0.8); if (Math.abs(d.r - d.rT) < 0.01) { d.r = d.rT; d.rT = 0; } }
    d.a += d.sp * frameDt * (sim.speed || 0.3);
    const gx = c.x + Math.cos(d.a) * span * d.r, gy = c.y + Math.sin(d.a) * span * d.r * 0.5;   // wide orbit over the board
    const x = gx, y = gy - d.z, dir = Math.atan2(Math.cos(d.a) * 0.5 * Math.sign(d.sp), -Math.sin(d.a) * Math.sign(d.sp));
    // faint shadow on the ground
    ctx.fillStyle = 'rgba(0,0,0,0.08)'; ctx.beginPath(); ctx.ellipse(gx, gy, 10, 3, 0, 0, 7); ctx.fill();
    const pose = { gx: (x / HW + y / HH) / 2, gy: (y / HH - x / HW) / 2, ...headingOf(dir) };
    droneModel(pose, d);
    droneLights(x, y, pose, d);

    // how loud: hovering right over it, or zoomed in with it on screen (nearer the middle = louder)
    const sx = W / 2 + (x + cam.x) * cam.z, sy = H / 2 + (y + cam.y) * cam.z;
    d.sx = sx; d.sy = sy; d.x = x; d.y = y; d.gx = gx; d.gy = gy;
    if (ui.mouse) { const dm = Math.hypot(ui.mouse.x - sx, ui.mouse.y - sy); if (dm < 40 * Math.max(1, cam.z)) level = Math.max(level, 1 - dm / (60 * Math.max(1, cam.z))); }
    if (cam.z > 1.1 && sx > 0 && sy > 0 && sx < W && sy < H) level = Math.max(level, Math.min(1, (cam.z - 1.1) / 1.1) * (1 - Math.hypot(sx - W / 2, sy - H / 2) / Math.hypot(W / 2, H / 2)));
  }
  droneVolume(level); sim.droneLevel = level; sim.drones = drones;   // handy for checking from the console
}

// aircraft lights like the real thing: steady red on the left wingtip, green on the right, white on the tail,
// a white anti-collision strobe double-flashing on both wingtips and a slow red beacon on the belly.
// Drawn small by day; at night each also adds a glow so it shines through the dark overlay.
function droneLights(x, y, pose, d) {
  const P = rig(0, 0, d, { ...pose, roll: 0.12 * Math.sign(d.sp) }).P, at = (u, v, z) => P(u, v, z);   // same transform as the drone body
  const dot = (p, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fill(); };
  const dark = night();
  const port = at(0, -14, 1.2), star = at(0, 14, 1.2), tail = at(-9.3, 0, 0.6);
  dot(port, 0.9, '#ff3b30'); dot(star, 0.9, '#2fe36a'); dot(tail, 0.7, '#fffbe8');
  if (dark) { glow(port, 5, '255,59,48', 0.85); glow(star, 5, '47,227,106', 0.85); glow(tail, 4, '255,250,230', 0.7); }
  // strobe: two quick flashes every 1.2 s, each drone on its own rhythm
  const ph = (time + d.a * 3) % 1.2;
  if (ph < 0.05 || (ph > 0.15 && ph < 0.2)) {
    dot(port, 1.4, '#ffffff'); dot(star, 1.4, '#ffffff');
    if (dark) { glow(port, 11, '255,255,255', 1); glow(star, 11, '255,255,255', 1); }
  }
  // belly beacon: slow red pulse
  if (Math.sin(time * 6 + d.a * 10) > 0.6) { dot([x, y + 1], 1.1, '#ff4a3d'); if (dark) glow([x, y + 1], 7, '255,74,61', 0.9); }
}

// click on a drone: it bursts into flames, tumbles down onto the spot under it and explodes there.
// onImpact(tileX, tileY) is called when it hits the ground so the game can apply the blast.
const fallers = [];
export function shootDroneAt(mx, my, onImpact) {
  if (!mapInfo().drones) return false;
  const hit = drones.find((d) => !(d.down > time) && d.sx != null && Math.hypot(d.sx - mx, d.sy - my) < 18 * Math.max(1, cam.z));
  if (!hit) return false;
  hit.down = time + 10;
  playCannon();
  for (let i = 0; i < 16; i++) particles.push({ x: hit.x, y: hit.y, vx: (Math.random() - 0.5) * 4, vy: (Math.random() - 0.5) * 3, life: 0.6, col: ['#fff2b0', '#ffd34d', '#ff9a3c'][i % 3], kind: 'dot', g: 0.1 });
  fallers.push({ x0: hit.x, y0: hit.y, gx: hit.gx, gy: hit.gy, t: 0, spin: (Math.random() < 0.5 ? -1 : 1), onImpact });
  return true;
}
function drawFallers() {
  for (let i = fallers.length - 1; i >= 0; i--) {
    const f = fallers[i]; f.t += frameDt;
    const u = Math.min(1, f.t / 0.9), e = u * u;                                   // accelerates as it drops
    const x = f.x0 + (f.gx - f.x0) * u, y = f.y0 + (f.gy - f.y0) * e;
    particles.push({ x, y, vx: (Math.random() - 0.5) * 0.4, vy: -0.3, life: 0.8, col: Math.random() < 0.5 ? '#ff9a3c' : '#4d4a47', kind: 'puff', g: -0.01, r: 3 + Math.random() * 3 });
    ctx.save(); ctx.translate(x, y); ctx.rotate(f.t * 9 * f.spin); ctx.fillStyle = '#55595e';
    ctx.fillRect(-8, -1.2, 16, 2.4); ctx.fillRect(-1.5, -9, 3, 18); ctx.restore();   // tumbling wreck
    if (u >= 1) {
      fallers.splice(i, 1);
      const sx = W / 2 + (f.gx + cam.x) * cam.z, sy = H / 2 + (f.gy + cam.y) * cam.z;
      const g = screenToGrid(sx, sy);
      f.onImpact(Math.max(0, Math.min(GRID - 1, Math.floor(g.gx))), Math.max(0, Math.min(GRID - 1, Math.floor(g.gy))));
    }
  }
}

// ---------- enemy outposts in the mountains + the gunship that bombs them ----------
// Purely scenery: a few small camps sit on the mountain ranges, far from the town. Every 2.5 minutes a
// four-engine gunship flies over, circles one camp and bombs it. The town and its buildings are never hit.
// A wrecked camp smokes for a while, then a new one is set up on another mountain.
const outposts = [];
const RUN_EVERY = 150;                    // seconds between bombing runs
let nextRun = 40, gunship = null;
function outpostSpots() {
  const list = mountainBlocks().filter((m) => m.k >= 2);
  return list.length ? list : mountainBlocks();
}
function newOutpost(exclude = []) {
  const spots = outpostSpots().filter((m) => !exclude.includes(m) && !outposts.some((o) => o.m === m));
  if (!spots.length) return null;
  const m = spots[Math.floor(Math.random() * spots.length)];
  return { m, seed: Math.floor(Math.random() * 1e6), state: 'up', t: 0 };
}
sim.bombNow = () => { nextRun = 0; };   // for testing from the console
sim.gunshipState = () => ({ flying: !!gunship, t: gunship ? +gunship.t.toFixed(1) : null, sound: !!gsAudio, camps: outposts.map((o) => o.state) });
function stepOutposts(dt) {
  if (!mapInfo().outposts) { outposts.length = 0; gunship = null; return; }
  if (outposts.length && outposts[0].map !== S.map) outposts.length = 0;
  while (outposts.length < mapInfo().outposts) { const o = newOutpost(); if (!o) break; o.map = S.map; outposts.push(o); }
  for (let i = outposts.length - 1; i >= 0; i--) {
    const o = outposts[i]; o.t += dt;
    if (o.state === 'ruin' && o.t > 50) { const n = newOutpost([o.m]); outposts.splice(i, 1); if (n) { n.map = S.map; outposts.push(n); } }
  }
  nextRun -= dt;
  if (nextRun <= 0 && !gunship) {
    nextRun = RUN_EVERY;
    const targets = outposts.filter((o) => o.state === 'up');
    if (targets.length) startRun(targets[Math.floor(Math.random() * targets.length)]);
  }
}
function outpostPos(o) {
  const m = o.m, p = toScreen(m.x + m.k / 2, m.y + m.k / 2);
  // mesas: on the flat top; everything else: on the lower front slope
  if (m.shape === 'mesa') { const H = (34 + (m.seed % 4) * 9) * m.k * m.hf * 0.55; return { x: p.x, y: p.y - H - HH * m.k * 0.05 }; }
  return { x: p.x + HW * m.k * 0.15, y: p.y + HH * m.k * 0.35 };
}
function drawOutpost(o) {
  const { x, y } = outpostPos(o), s = 0.9;
  if (o.state === 'ruin') {
    // scorched ground, broken poles and smoke
    // wide scorched blast area with a darker crater in the middle
    ctx.fillStyle = 'rgba(30,22,16,0.4)'; ctx.beginPath(); ctx.ellipse(x, y, 34 * s, 15 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(20,14,10,0.6)'; ctx.beginPath(); ctx.ellipse(x, y, 16 * s, 7 * s, 0, 0, 7); ctx.fill();
    // snapped poles, torn canvas and scattered sandbags all over it
    ctx.strokeStyle = '#3a3330'; ctx.lineWidth = 1.1;
    for (let k = 0; k < 9; k++) { const a = k * 0.7 + o.seed, r = 8 + (k % 3) * 7; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.45); ctx.lineTo(x + Math.cos(a) * r + 3, y + Math.sin(a) * r * 0.45 - 5); ctx.stroke(); }
    for (let k = 0; k < 7; k++) { const a = k * 1.1 + o.seed * 0.3, r = 12 + (k % 4) * 5; ctx.fillStyle = k % 2 ? '#8d7e60' : '#5a5040'; ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.45, 2.2, 1.2, a, 0, 7); ctx.fill(); }
    // embers glowing in the crater for the first while
    if (o.t < 20) { ctx.fillStyle = Math.sin(time * 9 + o.seed) > 0 ? '#ff8a3c' : '#e8502a'; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(x + Math.cos(k * 1.7) * 6, y + Math.sin(k * 1.7) * 2.5, 1, 0, 7); ctx.fill(); } }
    // a tall column of thick smoke that rises high, drifts with the wind and thins out over time
    if (o.smokeFor == null) o.smokeFor = 10 + Math.random() * 10;           // each wreck smokes for 10 to 20 seconds
    const fade = Math.max(0, 1 - o.t / o.smokeFor), wind = 0.25 + (weather.wind || 0) / 60;
    if (!ghost && fade > 0) for (let k = 0; k < 3; k++) if (Math.random() < 0.6 * fade) particles.push({ x: x + (Math.random() - 0.5) * 14, y: y - 4, vx: wind * (0.5 + Math.random()), vy: -1.4 - Math.random() * 0.8, life: 3.2, col: Math.random() < 0.5 ? '#3f3c39' : '#5e5853', kind: 'puff', g: -0.006, r: 6 + Math.random() * 6 });
    return;
  }
  // sandbag ring
  ctx.fillStyle = '#b8a27a'; ctx.strokeStyle = 'rgba(70,55,35,0.6)'; ctx.lineWidth = 0.4;
  for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2, bx = x + Math.cos(a) * 15 * s, by = y + Math.sin(a) * 6.5 * s; ctx.beginPath(); ctx.ellipse(bx, by - 1, 2.4, 1.3, a, 0, 7); ctx.fill(); ctx.stroke(); }
  // two canvas tents
  for (const [dx, dy, col] of [[-6, -1, '#7d7356'], [4, 1.5, '#6b6248']]) {
    const tx = x + dx * s, ty = y + dy * s;
    poly([[tx - 5, ty], [tx, ty - 6], [tx + 1.5, ty + 1.5]], shade(col, 0.1), 'rgba(40,30,20,0.5)', 0.4);
    poly([[tx, ty - 6], [tx + 5, ty - 1], [tx + 1.5, ty + 1.5]], shade(col, -0.12), 'rgba(40,30,20,0.5)', 0.4);
    ctx.fillStyle = '#2b2620'; ctx.beginPath(); ctx.moveTo(tx - 0.2, ty - 2.5); ctx.lineTo(tx + 1.4, ty + 1.2); ctx.lineTo(tx - 1.2, ty + 0.4); ctx.closePath(); ctx.fill();
  }
  // wooden lookout tower
  const wx = x + 10 * s, wy = y - 2 * s;
  ctx.strokeStyle = '#5a3d22'; ctx.lineWidth = 0.7;
  for (const dx of [-2, 2]) { ctx.beginPath(); ctx.moveTo(wx + dx, wy); ctx.lineTo(wx + dx * 0.6, wy - 14); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(wx - 2, wy - 4); ctx.lineTo(wx + 1.6, wy - 9); ctx.moveTo(wx + 2, wy - 4); ctx.lineTo(wx - 1.6, wy - 9); ctx.stroke();
  ctx.fillStyle = '#7a5230'; ctx.fillRect(wx - 3, wy - 17, 6, 3); ctx.fillStyle = '#6b6248'; ctx.beginPath(); ctx.moveTo(wx - 3.6, wy - 17); ctx.lineTo(wx, wy - 20); ctx.lineTo(wx + 3.6, wy - 17); ctx.closePath(); ctx.fill();
  // plain dark pennant on a pole, crates, and a campfire with a thin smoke trail
  const fx = x - 12 * s, fy = y - 1;
  ctx.strokeStyle = '#3a3330'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - 13); ctx.stroke();
  ctx.fillStyle = '#2b2b2a'; ctx.beginPath(); ctx.moveTo(fx, fy - 13); ctx.lineTo(fx + 5 + Math.sin(time * 4 + o.seed), fy - 11.5); ctx.lineTo(fx, fy - 10); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#6b5a3a'; ctx.fillRect(x - 1, y + 2, 3, 2.4); ctx.fillRect(x + 2.2, y + 2.6, 2.4, 2);
  ctx.fillStyle = Math.sin(time * 12 + o.seed) > 0 ? '#ffb347' : '#ff7a2f'; ctx.beginPath(); ctx.arc(x - 1, y - 0.5, 1, 0, 7); ctx.fill();
  if (night()) glow([x - 1, y - 1], 12, LIGHT.warm, 0.6);
  if (!ghost && Math.random() < 0.08) particles.push({ x: x - 1, y: y - 2, vx: 0.1, vy: -0.4, life: 1.6, col: '#bdb6aa', kind: 'puff', g: -0.002, r: 2 });
}
// the gunship: comes in from the edge, circles the camp while it bombs, then leaves the other way
function startRun(o) {
  const c = outpostPos(o), side = Math.random() < 0.5 ? -1 : 1;
  gunship = { o, c, t: 0, side, R: 190, hits: 0, nextGun: 0, from: { x: c.x + side * 1500, y: c.y - 700 }, to: { x: c.x - side * 1500, y: c.y - 760 } };
  gunshipEngine(true);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('gunship', { detail: 'inbound' }));
}
// one static speech bubble after the gunship leaves: a single canvas draw, no animation, gone after a few seconds
let cheer = null;
function drawCheer() {
  if (!cheer) return;
  if (time > cheer.until) { cheer = null; return; }
  const { x, y } = cheer, w = 78, h = 24;
  ctx.fillStyle = '#fffdf4'; ctx.strokeStyle = '#2a2620'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - h, w, h, 8); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 4, y - 1); ctx.lineTo(x, y + 5); ctx.lineTo(x + 4, y - 1); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#2a2620'; ctx.font = '600 13px Fredoka'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('Woo-hoo! 🎉', x, y - h / 2);
}
function drawGunship() {
  const g = gunship; if (!g) return;
  g.t += frameDt;
  const IN = 4, ORBIT = 7, OUT = 3.5, alt = 330, SC = 5;   // SC: drawn five times bigger than the original
  let x, y, ang, roll = 0;
  const orbitPos = (u) => { const a = u * Math.PI * 2 * g.side + Math.PI; return { x: g.c.x + Math.cos(a) * g.R, y: g.c.y - alt + Math.sin(a) * g.R * 0.45, a }; };
  if (g.t < IN) { const u = g.t / IN, e = orbitPos(0); x = g.from.x + (e.x - g.from.x) * u; y = g.from.y + (e.y - g.from.y) * u; ang = Math.atan2(e.y - g.from.y, e.x - g.from.x); }
  else if (g.t < IN + ORBIT) {
    const u = (g.t - IN) / ORBIT, q = orbitPos(u); x = q.x; y = q.y; ang = q.a + g.side * Math.PI / 2;
    // firing: tracer from the left side down to the camp, explosions on the ground
    if (Math.random() < 0.35) {
      const tx = g.c.x + (Math.random() - 0.5) * 24, ty = g.c.y + (Math.random() - 0.5) * 8;
      ctx.strokeStyle = 'rgba(255,220,120,0.85)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x, y + 12); ctx.lineTo(tx, ty); ctx.stroke();
      lights.push({ glow: true, x: tx, y: ty, r: 24, col: '255,170,60', a: 0.7 });
      for (let k = 0; k < 6; k++) particles.push({ x: tx, y: ty - 3, vx: (Math.random() - 0.5) * 4, vy: -Math.random() * 3, life: 0.6, col: ['#fff2b0', '#ffd34d', '#ff9a3c'][k % 3], kind: 'dot', g: 0.2 });
      particles.push({ x: tx, y: ty - 6, vx: 0, vy: -0.6, life: 1.4, col: '#5d5a57', kind: 'puff', g: -0.004, r: 6 });
      if (time > g.nextGun) { g.nextGun = time + 0.5 + Math.random() * 0.7; gunshipGun(); shake.t = 0.35; shake.dur = 0.35; shake.amp = 4; }
      g.hits++;
    }
    if (g.o.state === 'up' && u > 0.6) { g.o.state = 'ruin'; g.o.t = 0; playBoom(1); shake.t = shake.dur = 0.8; shake.amp = 8;
      const F = ['#fff2b0', '#ffd34d', '#ff9a3c', '#e8502a'];
      for (let k = 0; k < 45; k++) particles.push({ x: g.c.x + (Math.random() - 0.5) * 60, y: g.c.y - Math.random() * 45, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 2.5, life: 1.2, col: F[k % 4], kind: 'puff', g: -0.02, r: 10 + Math.random() * 14 });   // fireball
      for (let k = 0; k < 60; k++) particles.push({ x: g.c.x, y: g.c.y - 10, vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 9 - 2, life: 1.5, col: k % 3 ? '#5a5040' : '#ff9a3c', kind: 'dot', g: 0.3 });                     // debris flying out
      for (let k = 0; k < 25; k++) particles.push({ x: g.c.x + (Math.random() - 0.5) * 40, y: g.c.y - 20 - Math.random() * 30, vx: (Math.random() - 0.5) * 1.2, vy: -2 - Math.random() * 2, life: 3.5, col: k % 2 ? '#3f3c39' : '#6e6862', kind: 'puff', g: -0.01, r: 12 + Math.random() * 12 });   // rising mushroom of smoke
      shake.amp = 14; }
  } else if (g.t < IN + ORBIT + OUT) {
    // leaving: two barrel rolls on the way out
    const u = (g.t - IN - ORBIT) / OUT, e = 1 - (1 - u) ** 3, s0 = orbitPos(1);   // e: ease-out, so it punches away from the camp at full speed and coasts out
    x = s0.x + (g.to.x - s0.x) * e; y = s0.y + (g.to.y - s0.y) * e; ang = Math.atan2(g.to.y - s0.y, g.to.x - s0.x);
    // one full 360° barrel roll, held back until the plane is well clear of the camp (first 35% of the exit is straight flight)
    // the roll runs quickly over 30% of the exit and eases in and out, so it turns like a pilot pulling it on purpose
    const ROLL_START = 0.25, ROLL_END = 0.6;
    const k = Math.min(1, Math.max(0, (u - ROLL_START) / (ROLL_END - ROLL_START)));
    roll = k * k * (3 - 2 * k) * Math.PI * 2;
  }
  else {
    // gone: the crew cheers, confetti rains over the camp
    gunship = null; gunshipEngine(false);
    const F = ['#fff2b0', '#ffd34d', '#ff4a3d', '#5b8def', '#3fb6a8'];
    for (let k = 0; k < 16; k++) particles.push({ x: g.c.x + (Math.random() - 0.5) * 80, y: g.c.y - 80 - Math.random() * 60, vx: (Math.random() - 0.5) * 2, vy: Math.random() * 1.5, life: 2.6, col: F[k % F.length], kind: 'dot', g: 0.05 });
    cheer = { x: g.c.x, y: g.c.y - 110, until: time + 4 };   // one speech bubble over the camp, drawn on the canvas, no DOM popup
    return;
  }
  // the aircraft: long grey fuselage, high straight wing with four propellers, tail fin, blinking lights
  gunshipEngineLevel(x, y, g.t < IN ? 1.05 : g.t > IN + ORBIT ? 0.93 : 1);
  // its shadow sliding over the ground far below
  ctx.fillStyle = 'rgba(0,0,0,0.07)'; ctx.beginPath(); ctx.ellipse(x, y + alt, 60, 20, 0, 0, 7); ctx.fill();
  // ---- airframe: a real 3D model. Body axes: X nose-ward, Y the left flank (toward the camera), Z up.
  // It rolls around X, is projected from a camera above the left flank, and faces are painted back to front.
  const E = 0.9, cE = Math.cos(E), sE = Math.sin(E), cr = Math.cos(roll), sr = Math.sin(roll);
  const rot = (p) => [p[0], p[1] * cr - p[2] * sr, p[1] * sr + p[2] * cr];
  const toScreen = (p) => [p[0], -(p[1] * sE + p[2] * cE)];   // X to the right, the body tilts up on screen
  const depth = (p) => -p[1] * cE + p[2] * sE;                  // larger = closer to the camera
  const LIGHT = (() => { const v = [0.3, -0.6, 0.75], m = Math.hypot(...v); return v.map((c) => c / m); })();
  const SAND = [181, 159, 110], OLIVE = [96, 104, 70], DARK = [40, 36, 30], STEEL = [150, 150, 146];
  const items = [];
  // one flat or curved patch with its outward normal in body space; two-sided patches are never culled
  const patch = (pts, nBody, base, two = false) => {
    const R = pts.map(rot), n = rot(nBody), facing = -n[1] * cE + n[2] * sE;
    if (!two && facing <= 0) return;                          // back-facing: the camera cannot see it
    const lam = Math.abs(n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
    const b = 0.28 + 0.72 * (two ? lam : Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]));
    const fill = `rgb(${base.map((c) => Math.min(255, c * b) | 0).join(',')})`;
    items.push({ d: R.reduce((s, p) => s + depth(p), 0) / R.length, draw() {
      ctx.beginPath(); R.forEach((p, i) => { const [sx, sy] = toScreen(p); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = 'rgba(24,20,14,0.55)'; ctx.lineWidth = 0.3; ctx.stroke();
    } });
  };
  // a thin line in 3D (gun barrels, blades)
  const stick = (a, b, col, w) => {
    const A = rot(a), B = rot(b);
    items.push({ d: (depth(A) + depth(B)) / 2, draw() {
      const [ax, ay] = toScreen(A), [bx, by] = toScreen(B);
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    } });
  };
  // a tube along X, built from rings of points: used for the fuselage and the engine nacelles
  const tube = (xs, rs, cy, cz, sides, base) => {
    for (let i = 0; i < xs.length - 1; i++) for (let k = 0; k < sides; k++) {
      const t0 = (k / sides) * Math.PI * 2, t1 = ((k + 1) / sides) * Math.PI * 2, tm = (t0 + t1) / 2;
      const ring = (j, t) => [xs[j], cy + rs[j] * Math.cos(t), cz + rs[j] * Math.sin(t)];
      patch([ring(i, t0), ring(i, t1), ring(i + 1, t1), ring(i + 1, t0)], [0, Math.cos(tm), Math.sin(tm)], base);
    }
  };
  // fuselage: tapered nose, fat middle, tapered tail
  tube([-26, -18, -8, 4, 14, 22, 27], [2.2, 3.8, 4.6, 4.7, 4.4, 3.2, 1.2], 0, 0, 10, SAND);
  // belly: the olive lower half of the same body
  tube([-26, -8, 14, 27], [2.2, 4.6, 4.4, 1.2], 0, 0, 6, OLIVE);
  // high straight wing on both sides, and the tailplane
  for (const s of [-1, 1]) {
    patch([[6, s * 1.2, 4.6], [-1, s * 30, 4.6], [-7, s * 30, 4.6], [-5, s * 1.2, 4.6]], [0, 0, 1], [150, 130, 88], true);
    patch([[-18, s * 1.2, 2.2], [-24, s * 11, 2.2], [-28, s * 11, 2.2], [-26, s * 1.2, 2.2]], [0, 0, 1], [150, 130, 88], true);
  }
  // vertical tail fin
  patch([[-18, 0, 4.5], [-28, 0, 4.5], [-28, 0, 11], [-22, 0, 11]], [0, 1, 0], [120, 110, 80], true);
  // the left flank: gun ports with barrels that poke out toward the camera
  for (const gx of [-22, -15, -8]) {
    patch([[gx, -4.9, -0.9], [gx + 4, -4.9, -0.9], [gx + 4, -4.9, 0.9], [gx, -4.9, 0.9]], [0, -1, 0], DARK);
    stick([gx + 2, -4.9, 0], [gx + 2, -8.4, 0], '#4a4a46', 1.6);
  }
  // four turboprops on the wing: nacelles, props turning, a hot glow at the back
  const pulse = 0.55 + 0.45 * Math.sin(time * 9), spin = time * 40;
  for (const [vi, v] of [-21, -11, 11, 21].entries()) {
    tube([-1, 9], [2.6, 2.6], v, 3, 8, STEEL);
    const a = spin + vi * 0.7, ca = Math.cos(a), sa = Math.sin(a);
    stick([10, v - ca * 5, 3 - sa * 5], [10, v + ca * 5, 3 + sa * 5], 'rgba(235,235,225,0.8)', 0.7);
  }
  items.sort((p, q) => p.d - q.d);   // back to front
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.scale(SC, SC);
  for (const it of items) it.draw();
  // engine glow, drawn over the nacelles
  for (const v of [-21, -11, 11, 21]) {
    const [gx, gy] = toScreen(rot([-1, v, 3]));
    const glow = ctx.createRadialGradient(gx, gy, 0.5, gx, gy, 7);
    glow.addColorStop(0, 'rgba(255,200,110,' + (0.8 * pulse).toFixed(2) + ')'); glow.addColorStop(1, 'rgba(255,90,30,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(gx, gy, 7, 0, 7); ctx.fill();
  }
  ctx.restore();
  // hot exhaust tints the air just behind the engines
  ctx.globalCompositeOperation = 'lighter';
  for (const v of [-21, -11, 11, 21]) { const hx = x + Math.cos(ang + Math.PI) * 6 * SC, hy = y + Math.sin(ang + Math.PI) * 6 * SC; ctx.fillStyle = 'rgba(255,140,60,' + (0.12 * pulse).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(hx, hy + v * 0.15, 4 + pulse * 2, 0, 7); ctx.fill(); }
  ctx.globalCompositeOperation = 'source-over';
  if (Math.sin(time * 5) > 0.5) { ctx.fillStyle = '#ff4a3d'; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); }
  // heat haze and exhaust from the four engines
  if (Math.random() < 0.5) { const a = ang + Math.PI, off = (Math.random() < 0.5 ? -1 : 1) * (11 + Math.random() * 10) * SC; particles.push({ x: x + Math.cos(a) * 4 * SC - Math.sin(ang) * off, y: y + Math.sin(a) * 4 * SC + Math.cos(ang) * off, vx: Math.cos(a) * 0.6, vy: Math.sin(a) * 0.6, life: 0.8, col: 'rgba(90,90,95,0.35)', kind: 'puff', g: 0, r: 3 }); }
}

// gunship sound: four turboprops as detuned low saws through a filter, plus a whooshing prop wash.
// Loudness follows how close it is to the middle of the screen; pitch rises as it comes in and drops as it leaves.
let gsAudio = null;
function gunshipEngine(on) {
  unlockAudio(); if (!droneAudio) return;
  const ac = droneAudio.ac;
  if (on && !gsAudio) {
    const out = ac.createGain(); out.gain.value = 0; out.connect(droneAudio.master);
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650; lp.Q.value = 1.2; lp.connect(out);
    const oscs = [[58, 0.32], [58.9, 0.3], [87.5, 0.18], [116.6, 0.12], [29.2, 0.4]].map(([f, g]) => {
      const o = ac.createOscillator(), gg = ac.createGain(); o.type = 'sawtooth'; o.frequency.value = f; gg.gain.value = g; o.connect(gg); gg.connect(lp); o.start(); return o;
    });
    const n = ac.createBufferSource(), b = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    n.buffer = b; n.loop = true; const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 300; bp.Q.value = 0.6; const ng = ac.createGain(); ng.gain.value = 0.35;
    n.connect(bp); bp.connect(ng); ng.connect(out); n.start();
    // propeller beat: a fast throb on the whole engine sound
    const lfo = ac.createOscillator(), lg = ac.createGain(); lfo.frequency.value = 11; lg.gain.value = 0.25; lfo.connect(lg); lg.connect(out.gain); lfo.start();
    gsAudio = { out, oscs, n, lfo, base: oscs.map((o) => o.frequency.value) };
  } else if (!on && gsAudio) {
    const g = gsAudio; gsAudio = null;
    g.out.gain.setTargetAtTime(0, ac.currentTime, 0.6);
    setTimeout(() => { try { g.oscs.forEach((o) => o.stop()); g.n.stop(); g.lfo.stop(); g.out.disconnect(); } catch (e) {} }, 3000);
  }
}
function gunshipEngineLevel(x, y, pitch) {
  if (!gsAudio || !droneAudio) return;
  const ac = droneAudio.ac, sx = W / 2 + (x + cam.x) * cam.z, sy = H / 2 + (y + cam.y) * cam.z;
  const dist = Math.hypot(sx - W / 2, sy - H / 2) / Math.hypot(W, H);
  const v = Math.max(0.08, 1 - dist * 1.3) * 0.55;                 // really loud when it is over the middle
  gsAudio.out.gain.setTargetAtTime(v, ac.currentTime, 0.3);
  gsAudio.oscs.forEach((o, i) => o.frequency.setTargetAtTime(gsAudio.base[i] * pitch, ac.currentTime, 0.8));
}
// its guns: the big howitzer boom, the double thump of the 40 mm cannon, or the buzz of the 25 mm gatling
function gunshipGun() {
  const r = Math.random();
  if (r < 0.3) { playBoom(1.2); setTimeout(() => playBoom(0.5), 140); return; }
  if (r < 0.7) { playCannon(); setTimeout(playCannon, 260); setTimeout(() => playBoom(0.35), 420); return; }
  sfx((ac, out, t) => {
    out.gain.setValueAtTime(0.5, t);
    const n = noiseBurst(ac, 0.9), bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 1.4;
    const am = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain(); lfo.type = 'square'; lfo.frequency.value = 34; lg.gain.value = 0.5; am.gain.value = 0.5;
    lfo.connect(lg); lg.connect(am.gain); n.connect(bp); bp.connect(am); am.connect(out); n.start(t); lfo.start(t); lfo.stop(t + 0.9);
  });
}

// ---------- dust storms (desert maps): every few minutes a wall of dust blows across the board ----------
const dust = { next: 75 + Math.random() * 60, t: 0, dur: 0, on: false, dir: 1, audio: null, streaks: [] };
sim.dustNow = () => { dust.next = 0; };   // for testing from the console
function dustLevel() {
  if (!dust.on) return 0;
  const u = dust.t / dust.dur;
  return Math.min(1, u / 0.18, (1 - u) / 0.22);                     // rolls in, holds, clears
}
function stepDust(dt) {
  if (!mapInfo().desert) { if (dust.on) endDust(); return; }
  if (!dust.on) {
    dust.next -= dt;
    if (dust.next <= 0) {
      dust.on = true; dust.t = 0; dust.dur = 35 + Math.random() * 25; dust.dir = Math.random() < 0.5 ? -1 : 1;
      dust.streaks = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), l: 30 + Math.random() * 90, s: 0.5 + Math.random() }));
      window.dispatchEvent(new CustomEvent('duststorm', { detail: 'start' }));
      dustSound(true);
    }
    return;
  }
  dust.t += dt;
  if (dust.t >= dust.dur) endDust();
  else if (dust.audio) dust.audio.out.gain.setTargetAtTime(0.22 * dustLevel(), droneAudio.ac.currentTime, 0.5);
}
function endDust() {
  dust.on = false; dust.next = 180 + Math.random() * 120;              // next one in 3 to 5 minutes
  dustSound(false);
  window.dispatchEvent(new CustomEvent('duststorm', { detail: 'end' }));
}
function dustSound(on) {
  unlockAudio(); if (!droneAudio) return;
  const ac = droneAudio.ac;
  if (on && !dust.audio) {
    const out = ac.createGain(); out.gain.value = 0; out.connect(droneAudio.master);
    const n = ac.createBufferSource(), b = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    n.buffer = b; n.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 450; bp.Q.value = 0.8;
    const lfo = ac.createOscillator(), lg = ac.createGain(); lfo.frequency.value = 0.15; lg.gain.value = 250; lfo.connect(lg); lg.connect(bp.frequency); lfo.start();   // gusts
    n.connect(bp); bp.connect(out); n.start();
    dust.audio = { out, n, lfo };
  } else if (!on && dust.audio) {
    const a = dust.audio; dust.audio = null;
    a.out.gain.setTargetAtTime(0, ac.currentTime, 1);
    setTimeout(() => { try { a.n.stop(); a.lfo.stop(); a.out.disconnect(); } catch (e) {} }, 5000);
  }
}
function drawDust() {
  const k = dustLevel(); if (!k) return;
  ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // the haze: thick tan at the bottom, lighter higher up
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, `rgba(196,160,104,${0.35 * k})`); g.addColorStop(1, `rgba(176,136,82,${0.62 * k})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // rolling billows
  ctx.fillStyle = `rgba(214,184,132,${0.22 * k})`;
  for (let i = 0; i < 6; i++) { const x = ((time * 60 * dust.dir + i * 260) % (W + 400) + W + 400) % (W + 400) - 200, y = H * (0.2 + 0.13 * i); ctx.beginPath(); ctx.ellipse(x, y, 200, 60, 0, 0, 7); ctx.fill(); }
  // streaks of blown sand
  ctx.strokeStyle = `rgba(236,214,170,${0.5 * k})`; ctx.lineWidth = 1;
  for (const s2 of dust.streaks) {
    s2.x += dust.dir * s2.s * frameDt * 0.9; if (s2.x > 1.1) s2.x = -0.1; if (s2.x < -0.1) s2.x = 1.1;
    const x = s2.x * W, y = s2.y * H + Math.sin(time * 2 + s2.l) * 6;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - dust.dir * s2.l, y + 3); ctx.stroke();
  }
  ctx.restore();
}

// ---------- disasters ----------
const effects = [];                      // area effects that keep spawning particles for a while
const ufos = [];
export function disasterFx({ id, x, y, destroyed }) {
  const dz = DISASTERS[id], c = toScreen(x + 0.5, y + 0.5), R = dz.radius;
  const amp = { quake: 18, storm: 8, flood: 6, fire: 5, aliens: 9, drone: 12 }[id] || 8;
  shake.t = shake.dur = id === 'quake' ? 2.2 : 1.1; shake.amp = amp;
  effects.push({ id, c, R, t: 0, dur: id === 'aliens' ? 5 : id === 'quake' ? 2.2 : 3 });
  if (id === 'drone') {
    playBoom(1);
    const FIRE = ['#fff2b0', '#ffd34d', '#ff9a3c', '#e8502a'];
    for (let i = 0; i < 18; i++) particles.push({ x: c.x + (Math.random() - 0.5) * 30, y: c.y - 10 - Math.random() * 30, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 2, life: 0.7, col: FIRE[i % 4], kind: 'puff', g: -0.02, r: 8 + Math.random() * 10 });
    for (let i = 0; i < 40; i++) particles.push({ x: c.x, y: c.y - 15, vx: (Math.random() - 0.5) * 9, vy: -Math.random() * 7 - 1, life: 1, col: FIRE[i % 4], kind: 'dot', g: 0.25 });
    for (let i = 0; i < 14; i++) particles.push({ x: c.x + (Math.random() - 0.5) * 40, y: c.y - Math.random() * 40, vx: (Math.random() - 0.5) * 0.6, vy: -0.6 - Math.random(), life: 2, col: i % 2 ? '#4d4a47' : '#7b756e', kind: 'puff', g: -0.004, r: 7 + Math.random() * 7 });
  }
  if (id === 'aliens') {
    // three saucers swoop in, each takes a share of the targets and zaps them one by one
    const n = 3, groups = [[], [], []];
    destroyed.slice().sort((a, b) => a.d - b.d).forEach((d, j) => groups[j % n].push(d));
    for (let s = 0; s < n; s++) {
      const a = (s / n) * Math.PI * 2;
      const u = { home: { x: c.x + Math.cos(a) * R * HW * 0.8, y: c.y + Math.sin(a) * R * HH * 0.8 - 120 }, t: -s * 0.25, beams: [], seed: s };
      groups[s].forEach((d, j) => { const delay = 1.4 + s * 0.25 + j * 0.7; u.beams.push({ at: delay, x: d.x, y: d.y, k: d.t.size || 1 }); demolish(d.x, d.y, d.t, delay + 0.35, true); });
      u.dur = 2.2 + s * 0.25 + groups[s].length * 0.7 + 1.2;
      ufos.push(u);
    }
    return;
  }
  // everything else rolls outward from the centre: the closest buildings fall first
  for (const d of destroyed) demolish(d.x, d.y, d.t, 0.25 + d.d * (id === 'quake' ? 0.12 : 0.18) + Math.random() * 0.2);
}
function stepEffects(dt) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i]; e.t += dt;
    if (e.t > e.dur) { effects.splice(i, 1); continue; }
    const f = 1 - e.t / e.dur, rx = e.R * HW * 1.41, ry = e.R * HH * 1.41;
    const rnd = () => { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()); return { x: e.c.x + Math.cos(a) * r * rx, y: e.c.y + Math.sin(a) * r * ry }; };
    if (e.id === 'fire') {
      for (let k = 0; k < 3; k++) { const p = rnd(); particles.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 0.3, vy: -0.25 - Math.random() * 0.3, life: 0.75, kind: 'flame', g: -0.004, r: 6 + Math.random() ** 2 * 20 }); }
      if (Math.random() < 0.6) { const p = rnd(); particles.push({ x: p.x, y: p.y - 14, vx: (Math.random() - 0.5) * 1.2, vy: -1.6 - Math.random() * 1.6, life: 0.9, col: '#ff9a3c', kind: 'dot', g: 0.01 }); }
      if (Math.random() < 0.5) { const p = rnd(); particles.push({ x: p.x, y: p.y - 30, vx: 0.3, vy: -0.7, life: 1.5, col: '#5d5a57', kind: 'puff', g: -0.004, r: 7 }); }
    } else if (e.id === 'storm') {
      // a twister that wanders across the area, spinning debris around it
      const cx = e.c.x + Math.sin(e.t * 1.3) * rx * 0.5, cy = e.c.y + Math.cos(e.t * 0.9) * ry * 0.5;
      twister(ctx, cx, cy, e.t, Math.min(1, e.t * 2, f * 4));
      for (let k = 0; k < 2; k++) { const a = Math.random() * 6.28; particles.push({ x: cx + Math.cos(a) * 14, y: cy + Math.sin(a) * 5, vx: Math.cos(a) * 1.4, vy: -0.25, life: 0.7, col: k ? '#b9a88c' : '#cbb89a', kind: 'puff', g: 0, r: 5 + Math.random() * 6 }); }
      if (Math.random() < 0.4) particles.push({ x: cx, y: cy - 20, vx: (Math.random() - 0.5) * 6, vy: -Math.random() * 4, life: 0.8, col: '#8a7a66', kind: 'dot', g: 0.15 });
    } else if (e.id === 'flood') {
      // the water runs out over the ground, with a foam edge and rings travelling through it
      const run = Math.min(1, e.t / 0.8), grown = run * (2 - run);
      ctx.save(); ctx.translate(e.c.x, e.c.y); ctx.scale(1, ry / rx); ctx.globalAlpha = Math.min(1, e.t * 2) * Math.min(1, f * 1.6);
      const wet = ctx.createRadialGradient(0, 0, 0, 0, 0, rx * grown); wet.addColorStop(0, 'rgba(30,86,138,0.5)'); wet.addColorStop(0.7, 'rgba(52,122,182,0.42)'); wet.addColorStop(0.93, 'rgba(120,184,222,0.5)'); wet.addColorStop(1, 'rgba(236,248,255,0.12)');
      const edge = (r, w) => { ctx.beginPath(); for (let k = 0; k <= 60; k++) { const a = k / 60 * 6.283, q = r * (1 + w * Math.sin(a * 7 + e.t * 2.4) + w * 0.6 * Math.sin(a * 13 - e.t * 3.1)); k ? ctx.lineTo(Math.cos(a) * q, Math.sin(a) * q) : ctx.moveTo(Math.cos(a) * q, Math.sin(a) * q); } ctx.closePath(); };
      edge(rx * grown, 0.022); ctx.fillStyle = wet; ctx.fill(); ctx.strokeStyle = 'rgba(244,251,255,0.8)'; ctx.lineWidth = 2.6; ctx.stroke();
      for (let k = 0; k < 4; k++) { const u = (e.t * 0.5 + k / 4) % 1; edge(rx * grown * u, 0.03); ctx.strokeStyle = `rgba(224,243,255,${0.42 * (1 - u)})`; ctx.lineWidth = 1.4; ctx.stroke(); }
      ctx.restore();
      if (Math.random() < 0.8) { const p = rnd(); particles.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5), vy: -0.3, life: 0.6, col: '#9fd0f0', kind: 'puff', g: 0, r: 3 + Math.random() * 3 }); }
    } else if (e.id === 'quake') {
      for (let k = 0; k < 2; k++) { const p = rnd(); particles.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 2, vy: -Math.random(), life: 0.9, col: '#cbb89a', kind: 'puff', g: 0, r: 4 + Math.random() * 5 }); }
      // cracks in the ground spreading out from the epicentre
      ctx.save();
      const go = Math.min(1, e.t * 1.5);
      for (let k = 0; k < 7; k++) {
        const a = k * 0.9 + 0.4, at = (r, off = 0) => { const j = a + (Math.sin(r * 13 + k * 2) * 0.1 + Math.sin(r * 31 + k * 5) * 0.045) * Math.min(1, r * 3) + off; return [e.c.x + Math.cos(j) * rx * r, e.c.y + Math.sin(j) * ry * r]; };
        // three lengths of falling width, so a crack tapers out; two forks leave it on the way
        for (let q = 0; q < 3; q++) { const r0 = q / 3, r1 = Math.min(go, (q + 1) / 3); if (r1 > r0) crack(ctx, Array.from({ length: 17 }, (_, i) => at(r0 + (r1 - r0) * i / 16)), 3.4 - q, 0.85 * f); }
        for (const [r0, s] of [[0.32, 1], [0.58, -1]]) if (go > r0) { const len = Math.min(0.26, go - r0); crack(ctx, Array.from({ length: 6 }, (_, i) => at(r0 + len * i / 5, s * (len * i / 5) * 1.5)), 1.4, 0.8 * f); }
      }
      ctx.restore();
    }
  }
}
function drawUfos() {
  for (let i = ufos.length - 1; i >= 0; i--) {
    const u = ufos[i]; u.t += frameDt;
    if (u.t > u.dur) { ufos.splice(i, 1); continue; }
    if (u.t < 0) continue;
    // swoop in from high above, hover with a wobble, then zoom off
    const tin = Math.min(1, u.t / 1.2), tout = Math.max(0, (u.t - (u.dur - 1)) / 1);
    const ease = (v) => v * v * (3 - 2 * v);
    let x = u.home.x + (1 - ease(tin)) * -260 + ease(tout) * 420, y = u.home.y - (1 - ease(tin)) * 300 - ease(tout) * 260;
    y += Math.sin(u.t * 3 + u.seed) * 4;
    // drift towards the current target
    const beam = u.beams.find((b) => u.t >= b.at && u.t < b.at + 0.65);
    if (beam) { const p = toScreen(beam.x + beam.k / 2, beam.y + beam.k / 2); x += (p.x - x) * 0.35; }
    if (beam) {
      const p = toScreen(beam.x + beam.k / 2, beam.y + beam.k / 2), a = Math.min(1, (u.t - beam.at) / 0.15);
      const g = ctx.createLinearGradient(x, y, p.x, p.y);
      g.addColorStop(0, `rgba(140,255,120,${0.85 * a})`); g.addColorStop(1, `rgba(140,255,120,${0.35 * a})`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - 5, y + 4); ctx.lineTo(x + 5, y + 4); ctx.lineTo(p.x + 18 * beam.k, p.y); ctx.lineTo(p.x - 18 * beam.k, p.y); ctx.closePath(); ctx.fill();
      if (Math.random() < 0.6) particles.push({ x: p.x + (Math.random() - 0.5) * 30, y: p.y - Math.random() * 40, vx: 0, vy: -1.2, life: 0.5, col: '#b6ff9c', kind: 'dot', g: -0.02 });
      lights.push({ glow: true, x: p.x, y: p.y - 10, r: 40, col: '140,255,120', a: 0.6 });
    }
    saucer(ctx, x, y, u.t, u.seed);
  }
}
// rubble on the streets: a heap of broken stones with a red-and-white barrier
function drawRubble(i) {
  const x = i % GRID, y = Math.floor(i / GRID), p = toScreen(x + 0.5, y + 0.5), s = hash(i);
  const COL = ['#8a7a66', '#a39580', '#6e6259', '#c2b49a', '#a0573f'];
  for (let k = 0; k < 7; k++) {
    const dx = ((s >> (k * 3)) % 9 - 4) * 2.4, dy = ((s >> (k * 2 + 1)) % 5 - 2) * 1.6, r = 2.5 + ((s >> k) % 3);
    poly([[p.x + dx - r, p.y + dy], [p.x + dx - r * 0.3, p.y + dy - r * 1.2], [p.x + dx + r, p.y + dy - r * 0.4], [p.x + dx + r * 0.6, p.y + dy + r * 0.5]], COL[(s >> k) % COL.length], INK, 0.5);
  }
  ctx.strokeStyle = '#e05a5a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p.x - 12, p.y + 4); ctx.lineTo(p.x - 12, p.y - 6); ctx.moveTo(p.x + 12, p.y + 4); ctx.lineTo(p.x + 12, p.y - 6); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.fillRect(p.x - 13, p.y - 9, 26, 4);
  ctx.fillStyle = '#e05a5a'; for (let k = 0; k < 4; k++) ctx.fillRect(p.x - 13 + k * 7, p.y - 9, 3.5, 4);
}
function mover(x, y, ok, sp, col, lane = 0) { return { px: x, py: y, nx: x, ny: y, ox: -1, oy: -1, t: 1, sp, ok, col, lane, axis: 'x', dir: 1 }; }
function stepMover(m, dt) {
  m.t += m.sp * dt;
  if (m.t < 1) return;
  m.t = 0; m.ox = m.px; m.oy = m.py; m.px = m.nx; m.py = m.ny;
  const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [m.px + dx, m.py + dy]).filter(([x, y]) => m.ok(x, y));
  let fwd = opts.filter(([x, y]) => !(x === m.ox && y === m.oy));
  if (!fwd.length) fwd = opts;
  if (!fwd.length) return;
  const straight = fwd.find(([x, y]) => x - m.px === m.px - m.ox && y - m.py === m.py - m.oy);
  const [nx, ny] = straight && Math.random() < 0.65 ? straight : fwd[Math.floor(Math.random() * fwd.length)];
  m.nx = nx; m.ny = ny;
  m.axis = nx !== m.px ? 'x' : 'y'; m.dir = Math.sign((nx - m.px) || (ny - m.py));
}
// ---------- road traffic: vehicles queue instead of driving through each other ----------
// Every vehicle reserves "slots" in a shared map: a slot is a tile plus the direction it is driven in
// (so the two lanes of a straight street are separate), or the whole tile at a junction, bend or
// dead end, so only one vehicle is ever in a crossing or corner. A vehicle holds the slot it is in and the one it drives
// into, and tries to reserve the one after that once it is a third of the way along. If that slot is
// taken it brakes smoothly to a stop at the tile centre and waits. One map lookup per vehicle per
// frame: no pairwise checks. Deadlock: a vehicle that has waited a while picks another way out
// (a U-turn included); in the very rare case that nothing frees up for 20 s it squeezes through.
const slots = new Map();
const FOOT = { patrol: 1, goat: 1, plain: 1, walker: 1 };          // people and animals on the pavement only queue among themselves
const LONG = { bus: 1, truck: 1, fire: 1, tank: 1, wagon: 1, buggy: 1 };
sim.traffic = { forced: 0, reroutes: 0 };
// one vehicle at a time on any tile that is not a plain straight piece: crossings, T-junctions,
// bends (the two lanes cross there) and dead ends (where vehicles turn around)
function isJunction(x, y) {
  const e = isRoad(x + 1, y), w = isRoad(x - 1, y), s = isRoad(x, y + 1), n = isRoad(x, y - 1);
  return !((e && w && !s && !n) || (s && n && !e && !w));
}
function slotKey(m, fx, fy, tx, ty) {
  const base = (ty * GRID + tx) * 5 + (FOOT[m.kind] ? GRID * GRID * 5 : 0);
  if (isJunction(tx, ty)) return base + 4;
  const dx = tx - fx, dy = ty - fy;
  return base + (dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3);
}
function claim(k, m) { const o = slots.get(k); if (o && o !== m) return false; slots.set(k, m); return true; }
function free(k, m) { if (k >= 0 && slots.get(k) === m) slots.delete(k); }
// pick the tile after n (coming from p): mostly straight on, never back unless it is a dead end;
// avoid = a tile to skip (the blocked choice when rerouting), uturn = allow going back
function nextTile(m, avoid, uturn) {
  const { px, py, nx, ny } = m;
  const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [nx + dx, ny + dy]).filter(([x, y]) => isRoad(x, y));
  let fwd = opts.filter(([x, y]) => !(x === px && y === py) && !(avoid && x === avoid[0] && y === avoid[1]));
  if (!fwd.length && uturn) fwd = opts.filter(([x, y]) => x === px && y === py);
  if (!fwd.length) fwd = avoid ? [] : opts;
  if (!fwd.length) return null;
  const straight = fwd.find(([x, y]) => x - nx === nx - px && y - ny === ny - py);
  return straight && !avoid && Math.random() < 0.65 ? straight : fwd[Math.floor(Math.random() * fwd.length)];
}
function stepTraffic(m, dt) {
  if (!dt) return;
  if (m.kn === undefined) { m.kn = slotKey(m, m.px, m.py, m.nx, m.ny); m.kp = m.kq = m.kt = -1; m.v = 0; m.wait = 0; claim(m.kn, m); }
  // plan and reserve the slot after the next one
  if (!m.q && m.t >= 0.35) { m.q = nextTile(m); m.kq = -1; }
  if (m.q && m.kq < 0) {
    const k = slotKey(m, m.nx, m.ny, m.q[0], m.q[1]);
    if (claim(k, m)) { m.kq = k; m.wait = 0; }
  }
  // speed: cruise when the way is reserved, slower through a bend or a turn (two-wheelers a little less so,
  // people not at all), and brake to stand still at the tile centre when the way ahead is taken.
  // Pulling away and slowing for a corner are eased; a stop ahead brakes on distance, so it never overshoots.
  const stop = m.kq >= 0 || !m.q && m.t < 0.35 ? 1 : Math.max(0.05, (1 - m.t) / 0.4);
  const corner = FOOT[m.kind] ? 1 : TWO[m.kind] ? 0.72 : LONG[m.kind] || m.kind === 'tram' ? 0.5 : 0.6;
  const bend = (turnsAt(m, 'n') && m.t > 0.2) || (turnsAt(m, 'p') && m.t < 0.5);
  const cruise = bend ? corner : 1;
  m.v += (cruise - m.v) * Math.min(1, dt * (cruise < m.v ? 3.2 : 1.4));
  if (stop < m.v) m.v = stop;
  m.t = Math.min(m.kq >= 0 ? 9 : 1, m.t + m.sp * m.v * dt);
  // let go of the tile behind once the vehicle is clear of it (long ones and trams hold on longer)
  if (m.kp >= 0 && m.kind !== 'tram' && m.t >= (LONG[m.kind] ? 0.8 : 0.55)) { free(m.kp, m); m.kp = -1; }
  if (m.kt >= 0 && m.t >= 0.4) { free(m.kt, m); m.kt = -1; }
  if (m.t >= 1 && m.kq < 0) {
    // standing still, waiting for the slot ahead
    m.wait += dt;
    if (m.q && m.wait > 2 + (m.seed || 0) % 1.5) {
      const alt = nextTile(m, m.q, m.wait > 5);
      if (alt) { m.q = alt; sim.traffic.reroutes++; }
      if (m.wait > 5) m.wait = 2;               // keep trying other ways every few seconds
      m.stuck = (m.stuck || 0) + dt;
    }
    if ((m.stuck || 0) > 20 && m.q) { const k = slotKey(m, m.nx, m.ny, m.q[0], m.q[1]); slots.set(k, m); m.kq = k; m.stuck = 0; sim.traffic.forced++; }
    if (!m.q) m.q = nextTile(m);
    return;
  }
  if (m.t < 1) return;
  // move on to the next tile
  m.t -= 1; m.stuck = 0;
  if (m.kind === 'tram') { free(m.kt, m); m.kt = m.kp; } else free(m.kp, m);
  m.kp = m.kn; m.kn = m.kq; m.kq = -1;
  m.ox = m.px; m.oy = m.py; m.px = m.nx; m.py = m.ny; [m.nx, m.ny] = m.q; m.q = null;
  m.axis = m.nx !== m.px ? 'x' : 'y'; m.dir = Math.sign((m.nx - m.px) || (m.ny - m.py));
}
// debug from the console: how many pairs of road vehicles overlap right now
sim.overlaps = () => {
  // where they are drawn (on their curved line through bends) when they have been drawn, else on the tile grid
  const pos = taxis.filter((t) => !FOOT[t.kind]).map((t) => t.rp || moverPos(t, t.lane || 0.2));
  let n = 0;
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) if (Math.hypot(pos[i].gx - pos[j].gx, pos[i].gy - pos[j].gy) < 0.3) n++;
  return n;
};
// vessels whose hulls overlap (ferries: their length along the heading; boats and moored ones about half a tile)
sim.waterOverlaps = () => {
  const hulls = [];
  for (const f of ferries) { const p = ferryPose(f, 0); if (p.alpha > 0) hulls.push({ x: p.gx, y: p.gy, dx: p.dx, dy: p.dy, h: f.spec.half, w: f.spec.beam }); }
  for (const b of boats) if (!b.hidden && b.init) { const p = curvePose(b, b.t, 0); hulls.push({ x: p.gx, y: p.gy, dx: p.dx, dy: p.dy, h: 0.3, w: 0.14 }); }
  if (marina) for (const y of marina.yachts) hulls.push({ x: y.gx, y: y.gy, dx: 0, dy: 1, h: 0.28, w: 0.1 });
  for (const [x, y, k, sd] of eilSpots()) hulls.push({ x: x + 0.5, y: y + 0.5 + sd * 0.12, dx: 1, dy: 0, h: k ? 1.2 : 0.95, w: k ? 0.24 : 0.2 });
  let n = 0;
  // sample points along each hull's centre line; two hulls overlap when any two samples are closer than their beams
  const pts = hulls.map((H) => [-1, -0.5, 0, 0.5, 1].map((u) => [H.x + H.dx * H.h * u, H.y + H.dy * H.h * u]));
  for (let i = 0; i < hulls.length; i++) for (let j = i + 1; j < hulls.length; j++) {
    const lim = hulls[i].w + hulls[j].w;
    if (pts[i].some((a) => pts[j].some((b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < lim))) n++;
  }
  return n;
};
sim.water = () => ({ ferries, docks, boats });
// which pictures could not be baked (drawn live every frame), for checking performance from the console
sim.bakeStats = () => { const dyn = {}; for (const [id, r] of bakes) if (r.dyn) { const b = typeof id === 'number' ? S.tiles[id] : null; const k = b ? b.type : String(id).replace(/[\d.,-]+$/, ''); dyn[k] = (dyn[k] || 0) + 1; } let soft = oldBakes ? oldBakes.size : 0; for (const r of bakes.values()) if (r.w && r.s !== SC) soft++; return { baked: bakes.size, dyn, soft }; };
// Does the route bend at the tile it starts from (p, coming from o) or the one it drives into (n, going on to q)?
const TWO = { bike: 1, moto: 1, vespa: 1, escooter: 1, scooter: 1 };
function turnsAt(m, at) {
  if (at === 'n') { const q = m.q; if (!q) return false; const ax = m.nx - m.px, ay = m.ny - m.py, bx = q[0] - m.nx, by = q[1] - m.ny; return ax * bx + ay * by === 0; }
  if (m.ox < 0) return false;
  const ax = m.px - m.ox, ay = m.py - m.oy, bx = m.nx - m.px, by = m.ny - m.py; return ax * bx + ay * by === 0;
}
// Pose of a road user: position, heading, the slope it drives on and how far it leans. Through a bend it follows a
// quarter arc from the middle of one tile edge to the next (the lane offset makes the outer lane the wider arc), so
// nothing pivots on the spot. Two-wheelers lean into the bend, cars and buses roll a little out of it.
function drivePose(m, laneW, dt) {
  if (dt > 0) {
    const v = m.v ?? 1;
    m.wa = (m.wa ?? (m.seed || 0) * 5) + dt * m.sp * v * Math.hypot(HW, HH) / 2.35;
    if (v < 0.08 || v < (m.pv ?? 0) - 0.002) m.brake = time + 0.18;
    if (v > 0.06 && v >= (m.pv ?? 0) - 1e-4) m.ca = (m.ca ?? (m.seed || 0) * 3) + dt * (4.2 + 3.7 * Math.min(1, v));
    m.pv = v;
  }
  const tq = Math.min(1, m.t);
  let a, c, b, s = -1;
  if (tq >= 0.5 && turnsAt(m, 'n')) { a = [(m.px + m.nx) / 2, (m.py + m.ny) / 2]; c = [m.nx, m.ny]; b = [(m.nx + m.q[0]) / 2, (m.ny + m.q[1]) / 2]; s = tq - 0.5; }
  else if (tq < 0.5 && turnsAt(m, 'p')) { a = [(m.ox + m.px) / 2, (m.oy + m.py) / 2]; c = [m.px, m.py]; b = [(m.px + m.nx) / 2, (m.py + m.ny) / 2]; s = tq + 0.5; }
  let x, y, dx, dy, lean = 0;
  if (s >= 0) {
    const v = 1 - s;
    x = v * v * a[0] + 2 * v * s * c[0] + s * s * b[0]; y = v * v * a[1] + 2 * v * s * c[1] + s * s * b[1];
    dx = 2 * v * (c[0] - a[0]) + 2 * s * (b[0] - c[0]); dy = 2 * v * (c[1] - a[1]) + 2 * s * (b[1] - c[1]);
    const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const cross = (c[0] - a[0]) * (b[1] - c[1]) - (c[1] - a[1]) * (b[0] - c[0]);
    lean = Math.sign(cross) * Math.sin(Math.PI * s) * (TWO[m.kind] ? 0.32 : FOOT[m.kind] ? 0 : -0.05) * Math.min(1, (m.v ?? 1) * 1.3);
  } else {
    dx = m.nx - m.px; dy = m.ny - m.py; x = m.px + dx * tq; y = m.py + dy * tq;
  }
  const gx = x + 0.5 - dy * laneW, gy = y + 0.5 + dx * laneW;
  // ease over small jumps (a waiting vehicle that picks another way out of a junction), snap over big ones
  const r = m.rp;
  if (r && dt > 0 && Math.hypot(r.gx - gx, r.gy - gy) < 0.4) {
    const k = Math.min(1, dt * 14);
    r.gx += (gx - r.gx) * k; r.gy += (gy - r.gy) * k;
    let hx = r.dx + (dx - r.dx) * k, hy = r.dy + (dy - r.dy) * k; const hl = Math.hypot(hx, hy);
    if (hl > 0.2) { r.dx = hx / hl; r.dy = hy / hl; } else { r.dx = dx; r.dy = dy; }
    r.lean += (lean - r.lean) * Math.min(1, dt * 6);
  } else if (!r || dt > 0) m.rp = { gx, gy, dx, dy, lean };
  const p = m.rp;
  // the frame the models are built in: x forward (flipped by t.dir like the axis frames), v towards the camera
  const fw = m.dir > 0 ? 1 : -1, cam = -p.dy + p.dx >= 0 ? 1 : -1;
  const vx = -p.dy * cam, vy = p.dx * cam;
  // slope along the way (px of lift per tile) for the nose-up / nose-down pitch
  const slope = (roadLift(p.gx + p.dx * 0.2, p.gy + p.dy * 0.2) - roadLift(p.gx - p.dx * 0.2, p.gy - p.dy * 0.2)) / 0.4;
  m.drive = { bx: p.dx * fw, by: p.dy * fw, vx, vy, slope, lean: p.lean * (vx * (-p.dy) + vy * p.dx) };
  return p;
}
function moverPos(m, laneW) {
  const dx = m.nx - m.px, dy = m.ny - m.py;
  return { gx: m.px + dx * m.t + 0.5 - dy * laneW, gy: m.py + dy * m.t + 0.5 + dx * laneW };
}

// ---------- setup ----------
// ---------- graphics quality ----------
// 2 = full detail (the default), 1 = light, 0 = lightest (TV browsers, very slow devices). main.js picks the level
// (by hand in the Mayor's office, or automatically: it steps down when frames run slow). Light levels draw at a
// lower resolution, leave out hairline outlines and small detail, run fewer cars and people, and the lightest
// level also caps the frame rate at 30 and keeps trees still.
export const Q = { level: 2, flat: false, lod: false, scale: 2, traffic: 1, fps: 0, sway: true };
const QUALITY = [
  { flat: true, lod: true, scale: 0.75, traffic: 0.4, fps: 30, sway: false },
  { flat: true, lod: true, scale: 1, traffic: 0.65, fps: 0, sway: true },
  { flat: false, lod: false, scale: 2, traffic: 1, fps: 0, sway: true },
];
function resize() {
  dpr = Math.min(Q.scale, window.devicePixelRatio || 1);
  W = cam.w = cv.clientWidth; H = cam.h = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
}
export function setQuality(level) {
  level = Math.max(0, Math.min(2, level | 0));
  // the CSS colour filter on the whole canvas is re-applied every frame by the GPU: full detail only
  document.body.classList.toggle('lite', level < 2);
  const traffic = Q.traffic;
  Object.assign(Q, QUALITY[level], { level });
  if (!cv) return;
  resize();
  if (Q.traffic !== traffic) initTraffic();
}
export function initRender(canvas) {
  cv = canvas; ctx = cv.getContext('2d');
  window.addEventListener('resize', () => { resize(); fitView(false); }); resize();
  fitView(false);
  initTraffic(); initMarina(); initFerry(); initLamps();
}

// ---------- camera: fit the whole board into the free space between the panels ----------
let camTarget = null;
export const cancelFit = () => { camTarget = null; };
// glide to one tile (the status page's "Show" button)
export function lookAt(gx, gy, animate = true) {
  const p = toScreen(gx + 0.5, gy + 0.5), t = { z: Math.max(cam.z, 2.2), x: -p.x, y: -(p.y - 12) };
  follow.t = null;
  if (animate) camTarget = t; else { Object.assign(cam, t); camTarget = null; }
}
// ---------- follow cam: the camera rides along with one citizen (someone walking, a cyclist, any road user) ----------
export const ZOOM_MAX = 6;
export const follow = { t: null, z: 0 };
const CITIZEN = { walker: 1, bike: 1, escooter: 1, scooter: 1, vespa: 1, moto: 1 };
export const followName = (t) => ({ walker: 'someone out walking', bike: 'a cyclist', escooter: 'someone on an e-scooter', scooter: 'someone on a scooter', vespa: 'someone on a Vespa', moto: 'a motorcyclist' })[t?.kind] || 'a citizen';
export function stopFollow() { follow.t = null; }
// a click near someone on the street starts following them (returns false when nobody is there)
export function followAt(sx, sy) {
  let best = null, bd = 16;
  for (const t of taxis) {
    if (!CITIZEN[t.kind] || !t.rp) continue;
    const p = toScreen(t.rp.gx, t.rp.gy), x = W / 2 + (p.x + cam.x) * cam.z, y = H / 2 + (p.y - 5 + cam.y) * cam.z;
    const d = Math.hypot(x - sx, y - sy) / Math.max(1, cam.z * 0.6);
    if (d < bd) { bd = d; best = t; }
  }
  if (best) startFollow(best);
  return !!best;
}
// the next citizen to follow: someone else on screen if possible, else anyone
export function followNext() {
  const all = taxis.filter((t) => CITIZEN[t.kind] && t.rp);
  if (!all.length) return false;
  const i = all.indexOf(follow.t);
  startFollow(i >= 0 ? all[(i + 1 + Math.floor(Math.random() * Math.min(5, all.length - 1))) % all.length] : all[Math.floor(Math.random() * all.length)]);
  return true;
}
function startFollow(t) { follow.t = t; follow.z = Math.max(cam.z, 3.2); camTarget = null; }
function followCam(dt) {
  const t = follow.t;
  if (!t) return;
  if (!taxis.includes(t) || !t.rp) { follow.t = null; return; }    // the city was reset or they went home
  const p = toScreen(t.rp.gx, t.rp.gy), k = 1 - Math.pow(0.02, Math.min(0.1, dt)), kz = 1 - Math.pow(0.1, Math.min(0.1, dt));
  cam.z += (follow.z - cam.z) * kz;
  cam.x += (-p.x - cam.x) * k; cam.y += (-(p.y - 8) - cam.y) * k;
}
export function fitView(animate = true) {
  const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  const hud = r('.hud'), build = r('#build'), panel = r('#panel');
  let L = 0, R = W, T = hud ? hud.bottom : 0, B = H;
  if (W > 900) { if (build) L = build.right; if (panel) R = panel.left; }
  else { if (panel) T = Math.max(T, panel.bottom); if (build) B = build.top; }
  const pad = 14;
  const a = -M, b = GRID + M;
  const minX = toScreen(a, b).x, maxX = toScreen(b, a).x;
  const minY = toScreen(a, a).y - RIM - 60, maxY = toScreen(b, b).y - RIM + SLAB + 10;
  // a little closer than a perfect fit (x1.35): the board fills the view and its far corners run just past the edges
  const z = Math.max(0.25, Math.min(2.4, 1.35 * Math.min((R - L - pad * 2) / (maxX - minX), (B - T - pad * 2) / (maxY - minY))));
  const t = { z, x: ((L + R) / 2 - W / 2) / z - (minX + maxX) / 2, y: ((T + B) / 2 - H / 2) / z - (minY + maxY) / 2 };
  if (animate) camTarget = t; else { Object.assign(cam, t); camTarget = null; }
  cam.fit = z;
}

// ---------- frame ----------
export function draw(dt) {
  time += dt; standMs = Math.max(BAKE_MS, Math.min(40, dt * 350));
  // full quality keeps every detail down to a very far zoom; the light levels always leave out the small stuff
  lod = Q.lod || cam.z * dpr < 0.6;
  followCam(dt);
  if (camTarget) {
    const k = 1 - Math.pow(0.002, dt);
    cam.z += (camTarget.z - cam.z) * k; cam.x += (camTarget.x - cam.x) * k; cam.y += (camTarget.y - cam.y) * k;
    if (Math.abs(camTarget.z - cam.z) < 0.002 && Math.abs(camTarget.x - cam.x) < 0.5) { Object.assign(cam, camTarget); camTarget = null; }
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // sky gradient depends on time of day
  const hr = S.hour + (S._frac || 0);
  const night = nightFactor(hr);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  const gloom = weather.gloom || 0;
  // a soft, warm backdrop: pale sage-blue sky fading into the cream of the table light, no hard bands
  g.addColorStop(0, mix(mix('#d6e9e6', '#a9b1b8', gloom), '#1d2547', night));
  g.addColorStop(0.55, mix(mix('#f1eedf', '#d3d1ca', gloom), '#262b52', night));
  g.addColorStop(1, mix(mix('#f6e4c4', '#d9d2c4', gloom), '#2c2f55', night));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  drawClouds(night, dt);

  // screen shake after a demolition, fading out
  let sx = 0, sy = 0;
  if (shake.t > 0) {
    shake.t = Math.max(0, shake.t - dt);
    const a = shake.amp * (shake.t / shake.dur) ** 1.5;
    sx = (Math.random() - 0.5) * 2 * a; sy = (Math.random() - 0.5) * 2 * a;
  }
  // whole device pixels, so cached pictures can be copied without resampling
  SC = dpr * cam.z; TX = Math.round(dpr * (W / 2 + cam.x * cam.z + sx)); TY = Math.round(dpr * (H / 2 + cam.y * cam.z + sy));
  ctx.setTransform(SC, 0, 0, SC, TX, TY);
  lights.length = 0;
  if (SC !== prevSC) zoomAt = time;
  stepWrecks(Math.min(0.05, dt));
  const G = groundLayers();
  if (G) {
    blitGround(G, 0);
    drawGround('waves');
    drawWaterLife(night);
    blitGround(G, 1);
    drawShadows(night * 1 + (1 - night) * (weather.sunBlock || 0));
    blitGround(G, 2);
  } else {
    drawTable();
    drawGround();
    drawLotDecor();
    drawParks();
    parkFence();
    drawShadows(night * 1 + (1 - night) * (weather.sunBlock || 0));
    drawFrame();
  }
  drawCoverage();
  frameDt = Math.min(0.05, dt);
  stepParticles(dt);
  drawObjects();
  drawLinks();
  stepEffects(Math.min(0.05, dt));
  drawParticles();
  drawSkyLife(dt, night);
  drawUfos();
  drawDrones();
  drawGunship();
  drawCheer();
  drawFallers();
  drawHover();
  drawWeather(dt, night);
  stepDust(Math.min(0.1, dt)); drawDust();
  postFX(night);

  if (night > 0.02) {
    // dim the world, then paint lights on top so they glow
    ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = `rgba(22,26,70,${0.5 * night})`; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    ctx.globalAlpha = Math.min(1, night * 1.4);
    if (lcv) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(lcv, 0, 0); ctx.restore(); }
    for (const pts of lights) {
      if (pts.glow) {
        ctx.drawImage(glowSprite(pts.col, pts.a), pts.x - pts.r, pts.y - pts.r, pts.r * 2, pts.r * 2);
      } else poly(pts, pts.fill || '#ffd97a', null);
    }
    ctx.globalAlpha = 1;
  }
  if (sim.gallery) drawGallery(sim.gallery);
  prevSC = SC;
}

// model gallery for checking the 3D models up close, from the console: sim.gallery = { items: ['car0', 'taxi', 'bus'], z: 5 }
// an item is a VEHICLES kind, car0..car2 for the three car bodies, or a key of GALLERY_EXTRA (objects, people, animals)
const GALLERY_EXTRA = {};
GALLERY_EXTRA.sloop = (t) => yacht({ gx: 0, gy: 0, side: 1, seed: t.seed * 10, hull: '#f4f2ec', sail: true });
GALLERY_EXTRA.cruiser = (t) => yacht({ gx: 0, gy: 0, side: 1, seed: t.seed * 10, hull: '#2f4f7a', sail: false });
function drawGallery(G) {
  const items = G.items || Object.keys(VEHICLES), cols = G.cols || Math.ceil(Math.sqrt(items.length * W / H)), rows = Math.ceil(items.length / cols);
  const sk = ctx.canvas.width / W, cw = W / cols, ch = H / rows, keepLod = lod; lod = false;
  ctx.save(); ctx.setTransform(sk, 0, 0, sk, 0, 0); ctx.fillStyle = G.bg || '#cfd6c4'; ctx.fillRect(0, 0, W, H);
  items.forEach((k, i) => {
    const cx = cw * (i % cols + 0.5), cy = ch * (Math.floor(i / cols) + 0.62), z = G.z || 4;
    ctx.setTransform(sk * z, 0, 0, sk * z, sk * cx, sk * cy);
    // a road tile under it, so scale reads right
    ctx.fillStyle = '#8a8c8f'; ctx.beginPath(); ctx.moveTo(0, -HH); ctx.lineTo(HW, 0); ctx.lineTo(0, HH); ctx.lineTo(-HW, 0); ctx.closePath(); ctx.fill();
    const t = { kind: k, axis: G.axis || 'x', dir: G.dir || 1, col: G.col || '#5b8def', seed: i * 1.7 + 0.3, v: 1, ...(G.t || {}), ...((G.ts && G.ts[i]) || {}) };
    if (/^car\d$/.test(k)) { t.model = +k[3]; t.kind = 'car'; car(0, 0, t); }
    else if (k.startsWith('b:')) { const st = k.slice(2), def = Object.values(BUILDINGS).find((d) => d.style === st) || { style: st }, sd = Math.floor(t.seed * 1000); tall({ x: 0, y: 0 }, () => STYLES[st](0, 0, def, sd, !!G.lit, { i: -1, id: sd }), 1, BG_TALL); }
    else if (GALLERY_EXTRA[k]) GALLERY_EXTRA[k](t);
    else if (VEHICLES[k]) VEHICLES[k](0, 0, t);
    ctx.setTransform(sk, 0, 0, sk, 0, 0); ctx.fillStyle = '#2a2b2f'; ctx.font = '600 12px system-ui'; ctx.fillText(k, cw * (i % cols) + 8, ch * Math.floor(i / cols) + 16);
  });
  ctx.restore(); lod = keepLod;
}

export function nightFactor(hr) {
  if (hr >= 7 && hr < 18) return 0;
  if (hr >= 18 && hr < 21) return (hr - 18) / 3;
  if (hr >= 5 && hr < 7) return 1 - (hr - 5) / 2;
  return 1;
}
function mix(a, b, t) {
  const num = (s) => s[0] === '#' ? parseInt(s.slice(1), 16) : s.match(/\d+/g).reduce((n, v) => (n << 8) + +v, 0);
  const A = num(a), B = num(b);
  const c = (s) => Math.round(((A >> s) & 255) * (1 - t) + ((B >> s) & 255) * t);
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

// ---------- sky behind the board: soft clouds, and stars, a moon and now and then a shooting star after dark ----------
const CALM = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;   // no extra movement for who asks for less
const clouds = Array.from({ length: 6 }, (_, i) => ({ x: (i + Math.random() * 0.7) / 6 * 1.4 - 0.2, y: 0.06 + Math.random() * 0.3, s: 0.7 + Math.random() * 0.8, v: 0.004 + Math.random() * 0.006, k: i % 3 }));
const cloudArt = new Map();
// a cloud built up from soft puffs: bright on top, a cool shade underneath
function cloudSprite(k, grey) {
  const key = k + (grey ? 'g' : 'w'); let c = cloudArt.get(key); if (c) return c;
  c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  const blob = (x, y, r, col, a) => { const gr = g.createRadialGradient(x, y, r * 0.15, x, y, r); gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(0.6, `rgba(${col},${a * 0.62})`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };
  const P = Array.from({ length: 15 }, (_, i) => { const u = (i + 0.5) / 15, h = hash(k * 91 + i * 7 + 3); return [30 + u * 196, 76 - Math.sin(u * Math.PI) * (12 + h % 26), 18 + Math.sin(u * Math.PI) * 20 + (h >> 5) % 8]; });
  for (const [x, y, r] of P) blob(x, y + 9, r, grey ? '122,130,144' : '190,203,218', 0.55);
  for (const [x, y, r] of P) blob(x, y, r * 0.92, grey ? '176,182,192' : '255,255,255', 0.8);
  cloudArt.set(key, c); return c;
}
const stars = Array.from({ length: 80 }, (_, i) => ({ x: Math.random(), y: Math.random() * 0.75, s: 0.6 + Math.random() * 1.1, ph: Math.random() * 7, f: 0.6 + Math.random() * 1.6 }));
const shooting = { next: 9, t: 1, x: 0, y: 0 };
let moonArt = null;
function drawNightSky(night, dt) {
  const a = Math.max(0, night - 0.25) / 0.75 * (1 - (weather.gloom || 0)); if (a <= 0) return;
  ctx.fillStyle = '#fdf8e4';
  for (const q of stars) { ctx.globalAlpha = a * (CALM ? 0.8 : 0.55 + 0.45 * Math.sin(time * q.f + q.ph)); ctx.fillRect(q.x * W, q.y * H, q.s, q.s); }
  if (!moonArt) {
    moonArt = document.createElement('canvas'); moonArt.width = moonArt.height = 160; const g = moonArt.getContext('2d');
    const h = g.createRadialGradient(80, 80, 20, 80, 80, 80); h.addColorStop(0, 'rgba(255,244,205,0.5)'); h.addColorStop(0.35, 'rgba(255,244,205,0.16)'); h.addColorStop(1, 'rgba(255,244,205,0)'); g.fillStyle = h; g.fillRect(0, 0, 160, 160);
    const m = g.createRadialGradient(72, 70, 4, 80, 80, 28); m.addColorStop(0, '#fffdf2'); m.addColorStop(1, '#efe2b4'); g.fillStyle = m; g.beginPath(); g.arc(80, 80, 26, 0, 7); g.fill();
    g.fillStyle = 'rgba(196,180,132,0.35)'; for (const [x, y, r] of [[72, 74, 5], [88, 70, 3.4], [84, 88, 6], [69, 90, 3], [95, 84, 2.6]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
  }
  ctx.globalAlpha = a; const mx = W > 900 ? W * 0.235 : W * 0.16, my = H * 0.2; ctx.drawImage(moonArt, mx - 70, my - 70, 140, 140);
  if (!CALM) {
    const Z = shooting; Z.next -= dt;
    if (Z.next < 0) { Z.next = 14 + Math.random() * 22; Z.t = 0; Z.x = W * (0.2 + Math.random() * 0.6); Z.y = H * (0.08 + Math.random() * 0.14); Z.d = Math.random() < 0.5 ? -1 : 1; }
    if (Z.t < 1) {
      Z.t += dt / 0.8; const u = Math.min(1, Z.t), x = Z.x + Z.d * u * 240, y = Z.y + u * 90, g = ctx.createLinearGradient(x, y, x - Z.d * 80, y - 30);
      g.addColorStop(0, 'rgba(255,255,245,1)'); g.addColorStop(1, 'rgba(255,255,245,0)'); ctx.globalAlpha = a * Math.sin(u * Math.PI); ctx.strokeStyle = g; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Z.d * 80, y - 30); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}
function drawClouds(night, dt = 0.016) {
  drawNightSky(night, dt);
  const gl = weather.gloom || 0, a = 0.95 - night * 0.72;
  for (const c of clouds) {
    c.x += c.v * Math.min(0.1, dt) * (1 + (weather.wind || 0) / 10); if (c.x > 1.2) c.x = -0.25;
    const w = 190 * c.s, h = w / 2, x = c.x * W - w / 2, y = c.y * H - h / 2 + (CALM ? 0 : Math.sin(time * 0.25 + c.s * 9) * 3);
    if (gl < 1) { ctx.globalAlpha = a * (1 - gl * 0.8); ctx.drawImage(cloudSprite(c.k, false), x, y, w, h); }
    if (gl > 0) { ctx.globalAlpha = a * gl; ctx.drawImage(cloudSprite(c.k, true), x, y, w, h); }
  }
  ctx.globalAlpha = 1;
}

// ---------- board geometry ----------
// The board is a thick wooden slab. The city sits in a shallow tray (z = 0), the Monopoly
// frame of property spaces is raised RIM px above it, and the water is sunk WD px below the quays.
const M = 2.2;       // depth of the property-space frame, in tiles
const RIM = 7;       // frame height above street level (px)
const SLAB = 28;     // board thickness (px)
const WD = 6;        // water surface below street level (px)
const at = (gx, gy, z = 0) => { const p = toScreen(gx, gy); return [p.x, p.y - z]; };
// Draw in "board plane" coordinates (1 unit = 1 tile), lifted z px
function planeZ(z, fn) { ctx.save(); ctx.translate(0, -z); ctx.transform(HW, HH, -HW, HH, 0, 0); fn(); ctx.restore(); }
const plane = (fn) => planeZ(0, fn);
const wet = (x, y) => { const t = terrain[x + y * GRID]; return t === 2 || t === 4 || (t === 6 && railWet(x, y)); };   // 6: rail, wet under a rail bridge
const inGrid = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID;
// Bends in rivers and canals: where the water turns a corner, the outer corner of the turning tile is half land,
// cut along the diagonal, so the bank runs at 45 degrees instead of stepping round a square. Only between plain
// land (lots, parks, rock), never against a street, and never on a bridge. Returns 'ne' | 'nw' | 'se' | 'sw' | ''.
const bankLand = (x, y) => { if (!inGrid(x, y)) return false; const t = terrain[x + y * GRID]; return t === 0 || t === 3 || t === 5; };
const inWet = (x, y) => inGrid(x, y) && wet(x, y);
export function bendCut(x, y) {
  if (!inGrid(x, y) || terrain[x + y * GRID] !== 2) return '';
  for (const [c, dx, dy] of [['ne', 1, -1], ['nw', -1, -1], ['se', 1, 1], ['sw', -1, 1]])
    if (bankLand(x, y + dy) && bankLand(x + dx, y) && bankLand(x + dx, y + dy) && inWet(x, y - dy) && inWet(x - dx, y)) return c;
  return '';
}
// the land half of a cut tile, in board-plane units
const CUT_TRI = { ne: [[0, 0], [1, 0], [1, 1]], nw: [[1, 0], [0, 0], [0, 1]], se: [[1, 0], [1, 1], [0, 1]], sw: [[0, 0], [0, 1], [1, 1]] };

// subtle speckle texture so grass, asphalt and paper don't look flat
let noisePat = null;
function noise() {
  if (noisePat) return noisePat;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${0.03 + Math.random() * 0.06})` : `rgba(255,255,255,${0.04 + Math.random() * 0.07})`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  noisePat = ctx.createPattern(c, 'repeat');
  noisePat.setTransform(new DOMMatrix().scale(1 / 48));
  return noisePat;
}

// ---------- text that always fits its box ----------
const widthCache = new Map(), fitCache = new Map();
const clearText = () => { widthCache.clear(); fitCache.clear(); };
if (document.fonts) { document.fonts.ready.then(clearText); document.fonts.addEventListener?.('loadingdone', clearText); }
// board lettering follows the map: Fraktur in the Amish valley, Kufi in the desert town
const FONTS = { amish: '400 100px UnifrakturMaguntia, Fredoka, serif', desert: '700 100px "Reem Kufi", Fredoka, sans-serif', std: '700 100px Fredoka, Nunito, sans-serif' };
let fontAsked = '';
function labelFont() {
  const m = mapInfo(), f = m?.lang === 'pdc' ? FONTS.amish : m?.desert ? FONTS.desert : FONTS.std;
  if (f !== fontAsked && document.fonts) { fontAsked = f; document.fonts.load(f).then(() => { clearText(); invalidateCaches(); }); }
  return f;
}
// Fraktur is never set in capitals
const shown = (t) => fontAsked === FONTS.amish ? t.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : t;
function textW(t) {
  const font = labelFont(), k = font + '|' + t;
  let w = widthCache.get(k);
  if (w == null) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.font = font; w = ctx.measureText(shown(t)).width / 100; ctx.restore();
    widthCache.set(k, w);
  }
  return w; // width at font size 1
}
// Dutch street-name endings where a long compound word may be hyphenated
const SUFFIXES = ['NIEUWSTRAAT', 'STEENWEG', 'STRAAT', 'SPORTBAAN', 'PLEIN', 'MARKT', 'LAAN', 'BAAN', 'POORT', 'KAAI', 'BRUG', 'BERG', 'LEI', 'RUI', 'DAM', 'HOL', 'OEVER'];
function breaks(text) {
  const out = [];
  for (let i = 1; i < text.length; i++) {
    if (text[i] === ' ') out.push([text.slice(0, i), text.slice(i + 1)]);
    if (text[i - 1] === '-') out.push([text.slice(0, i), text.slice(i)]);
  }
  for (const s of SUFFIXES) {
    let k = text.lastIndexOf(s);
    if (k >= 3 && /[A-ZÀ-Ý]/.test(text[k - 1]) && text.length - k >= 3) out.push([text.slice(0, k) + '-', text.slice(k)]);
  }
  return out;
}
// returns { lines, size } so the text fills at most maxW x maxH (in current units)
function fitText(text, maxW, maxH, maxSize) {
  const key = `${labelFont()}|${text}|${maxW}|${maxH}|${maxSize}`;
  let f = fitCache.get(key);
  if (f) return f;
  const LH = 1.08;
  if (text.includes('\n')) {
    const lines = text.split('\n');
    f = { lines, size: Math.min(maxSize, maxW / Math.max(...lines.map(textW)), maxH / (lines.length * LH)) };
  } else {
    f = { lines: [text], size: Math.min(maxSize, maxW / textW(text), maxH / LH) };
    for (const [a, b] of breaks(text)) {
      const s = Math.min(maxSize, maxW / Math.max(textW(a), textW(b)), maxH / (2 * LH));
      if (s > f.size * 1.12) f = { lines: [a, b], size: s };
    }
  }
  fitCache.set(key, f);
  return f;
}
function drawText(text, cx, cy, maxW, maxH, maxSize, col = '#3b2f2a') {
  const f = fitText(text, maxW, maxH, maxSize);
  ctx.save(); ctx.translate(cx, cy); ctx.scale(f.size / 100, f.size / 100);
  ctx.font = labelFont(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = col;
  f.lines.forEach((t, i) => ctx.fillText(shown(t), 0, (i - (f.lines.length - 1) / 2) * 108));
  ctx.restore();
}

// ---------- the wooden board ----------
function drawTable() {
  const a = -M, b = GRID + M;
  const N = at(a, a, RIM), E = at(b, a, RIM), S_ = at(b, b, RIM), Wc = at(a, b, RIM);
  const dn = (p, d) => [p[0], p[1] + d];
  // soft shadow on the table under the board
  ctx.save();
  ctx.shadowColor = 'rgba(40,30,20,0.38)'; ctx.shadowBlur = 46 * cam.z * dpr; ctx.shadowOffsetY = 22 * cam.z * dpr;
  poly([dn(N, SLAB), dn(E, SLAB), dn(S_, SLAB), dn(Wc, SLAB)], '#8a6a45', null);
  ctx.restore();
  // visible wooden sides with grain
  const side = (p, q, c1, c2) => {
    const g = ctx.createLinearGradient(0, Math.min(p[1], q[1]), 0, Math.max(p[1], q[1]) + SLAB);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    poly([p, q, dn(q, SLAB), dn(p, SLAB)], g, '#3b2f2a', 1.4);
    ctx.strokeStyle = 'rgba(70,40,15,0.18)'; ctx.lineWidth = 1;
    for (let k = 1; k < 5; k++) {
      const o = 5 + k * 5 + (k % 2) * 1.5;
      ctx.beginPath(); ctx.moveTo(p[0], p[1] + o); ctx.lineTo(q[0], q[1] + o + (k % 2 ? 1.5 : -1.5)); ctx.stroke();
    }
  };
  side(Wc, S_, '#b4834e', '#7d5530');
  side(S_, E, '#cc9a62', '#956636');
  // printed paper edge on top of the wood
  poly([Wc, S_, dn(S_, 3), dn(Wc, 3)], '#efe4c6', '#3b2f2a', 1);
  poly([S_, E, dn(E, 3), dn(S_, 3)], '#f7eed6', '#3b2f2a', 1);
}

// ---------- city ground ----------
// part: 'base' = water, 'waves' = the moving glints on it, 'rest' = quays, land and bridges; default all
// Het Eilandje round the MAS and the Willemdok marina is all paved quay: no grass there
let nmKey = -2, nmX = 0, nmY = 0;
function nearMas(x, y) {
  if (S.map !== 'antwerpen') return false;
  if (nmKey === -2 || !S.tiles[nmKey] || S.tiles[nmKey].type !== 'mas') { nmKey = -1; S.tiles.forEach((t, i) => { if (t && t.type === 'mas') nmKey = i; }); nmX = nmKey % GRID; nmY = (nmKey / GRID) | 0; }
  return nmKey >= 0 && Math.max(Math.abs(x - nmX), Math.abs(y - nmY)) <= 9;
}
// large soft patches of light and shade, laid across the tiles so no tile edge shows
function softPatches(area, dark, light, every, seed) {
  ctx.save(); ctx.clip(area);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const h = hash(x * 53 + y * 197 + seed); if (h % every) continue;
    const cx = x + (h >>> 4) % 100 / 100, cy = y + (h >>> 11) % 100 / 100, r = 1.3 + (h >>> 18) % 100 / 60, c = (h >>> 3) & 1 ? dark : light;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, `rgba(${c})`); g.addColorStop(1, `rgba(${c.replace(/[^,]*$/, '0')})`);
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  }
  ctx.restore();
}
function drawGround(part) {
  // 1 · water, sunk below the quays
  if (part !== 'rest') planeZ(-WD, () => {
    if (part !== 'waves') {
    const water = new Path2D();
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (!wet(x, y)) continue;
      ctx.fillStyle = '#367095'; ctx.fillRect(x, y, 1.02, 1.02); water.rect(x, y, 1, 1);
    }
    softPatches(water, '18,58,92,0.3', '92,160,190,0.22', 3, 5);
    // quay walls throw a shadow on the water
    ctx.fillStyle = 'rgba(10,40,70,0.22)';
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (!wet(x, y)) continue;
      const cut = bendCut(x, y);
      if (cut === 'nw') { ctx.beginPath(); ctx.moveTo(x + 1, y); ctx.lineTo(x, y + 1); ctx.lineTo(x + 0.16, y + 1); ctx.lineTo(x + 1, y + 0.16); ctx.fill(); continue; }
      if (cut === 'ne' && !wet(x - 1, y)) ctx.fillRect(x, y, 0.22, 1);
      if (cut) continue;
      if (y === 0 || !wet(x, y - 1)) ctx.fillRect(x, y, 1, 0.22);
      if (x === 0 || !wet(x - 1, y)) ctx.fillRect(x, y, 0.22, 1);
    }
    // bridge decks shade the water below them
    ctx.fillStyle = 'rgba(10,40,70,0.25)';
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (terrain[x + y * GRID] === 4 || (terrain[x + y * GRID] === 6 && railWet(x, y))) ctx.fillRect(x + 0.05, y + 0.2, 0.95, 0.9);
    // marina pontoons: one long jetty with short fingers
    }
    if (part === 'base') return;
    // little waves and glints
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (terrain[x + y * GRID] !== 2 || isFlowing(x, y) || !tileInView(x, y)) continue;
      const h = hash(x * 31 + y * 17);
      const ph = (time * 0.11 + (h % 100) / 100) % 1;
      const xx = x + 0.2 + (h % 5) / 10, yy = y + 0.25 + ph * 0.5;
      inkAt(Math.sin(ph * Math.PI) * 0.9, xx, yy, xx + 0.15, yy - 0.08, xx + 0.3, yy);
    }
    inkFlush('rgba(255,255,255,0.6)', 0.04);
  });
  if (part === 'waves' || part === undefined) planeZ(-WD + (S.map === 'antwerpen' ? tideNow().level * 2 : 0), drawFlow);
  // the marina pontoons float: drawn at the water level of this moment, so they rise and fall with the tide like the boats
  if ((part === 'waves' || part === undefined) && marina) planeZ(-WD + (S.map === 'antwerpen' ? tideNow().level * 2 : 0) + 0.8, () => {
  if (marina) {
    const { x0, x1 } = marina, ym = marina.ym + 0.25;   // boats stand a quarter tile lower on screen than their plane point
    ctx.fillStyle = '#b7a27e'; ctx.fillRect(x0 + 0.1, ym - 0.08, x1 - x0 + 0.8, 0.16);
    ctx.fillStyle = 'rgba(60,45,30,0.35)'; ctx.fillRect(x0 + 0.1, ym + 0.08, x1 - x0 + 0.8, 0.04);
    // gangway from the pontoon to the nearest quay along it, deck planks, and the piles that hold it in place
    { const yi = Math.floor(ym); let lx = x0; while (lx > x0 - 4 && wet(lx - 1, yi) && wet(lx - 1, yi - 1)) lx--;
      if (lx < x0 + 0.1) { ctx.fillStyle = '#a8946e'; ctx.fillRect(lx, ym - 0.05, x0 + 0.1 - lx, 0.1); ctx.fillStyle = 'rgba(60,45,30,0.4)'; ctx.fillRect(lx, ym + 0.05, x0 + 0.1 - lx, 0.025); } }
    if (!lod) { ctx.strokeStyle = 'rgba(90,70,45,0.45)'; ctx.lineWidth = 0.008; ctx.beginPath(); for (let px = x0 + 0.1; px < x1 + 0.9; px += 0.05) { ctx.moveTo(px, ym - 0.08); ctx.lineTo(px, ym + 0.08); } ctx.stroke();
      ctx.fillStyle = '#4a3c2c'; for (let px = x0 + 0.3; px < x1 + 0.9; px += 1) for (const dy of [-0.1, 0.1]) { ctx.beginPath(); ctx.arc(px, ym + dy, 0.035, 0, 7); ctx.fill(); } }
    ctx.fillStyle = '#b7a27e';
    for (const y of marina.yachts) if (y.finger) ctx.fillRect(y.gx - 0.5 - 0.03 + (y.side > 0 ? 0.2 : -0.2), Math.min(ym, y.gy - 0.25), 0.06, Math.abs(y.gy - 0.25 - ym));
  }
  });
  if (part === 'base' || part === 'waves') return;
  // 2 · stone quay walls on the visible (north / west) banks
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!wet(x, y)) continue;
    const cut = bendCut(x, y);
    if (cut === 'nw') { poly([at(x + 1, y), at(x, y + 1), at(x, y + 1, -WD), at(x + 1, y, -WD)], '#bdae8e', '#6f6350', 0.6); continue; }
    if (cut === 'ne') { if (x > 0 && !wet(x - 1, y)) poly([at(x, y), at(x, y + 1), at(x, y + 1, -WD), at(x, y, -WD)], '#c7b898', '#6f6350', 0.6); continue; }
    if (cut === 'sw') { if (y > 0 && !wet(x, y - 1)) poly([at(x, y), at(x + 1, y), at(x + 1, y, -WD), at(x, y, -WD)], '#b3a383', '#6f6350', 0.6); continue; }
    if (y > 0 && !wet(x, y - 1)) poly([at(x, y), at(x + 1, y), at(x + 1, y, -WD), at(x, y, -WD)], '#b3a383', '#6f6350', 0.6);
    if (x > 0 && !wet(x - 1, y)) poly([at(x, y), at(x, y + 1), at(x, y + 1, -WD), at(x, y, -WD)], '#c7b898', '#6f6350', 0.6);
  }
  // 3 · land: lots, parks, streets, bridges
  plane(() => {
    const land = new Path2D(), lawn = new Path2D();
    // desert maps: sand and dusty brown instead of grass, palm groves a dry olive green, sandy asphalt
    const desert = mapInfo().desert;
    const farm = mapInfo().farm;
    const LOT = desert ? ['#d9b77f', '#d2ad74', '#ddbd88', '#c9a066'] : farm ? ['#86b45e', '#80ae58', '#8cba63'] : ['#8fb46a', '#89ae64', '#94b970'];
    const PARK = desert ? ['#a8a45e', '#9d9a55'] : ['#7fb25a', '#7aad55'];
    const ROAD = desert ? '#8f8577' : farm ? '#77746d' : '#7e818a';
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      const t = terrain[x + y * GRID], h = hash(x * 97 + y * 41);
      if (t === 0) {
        ctx.fillStyle = nearMas(x, y) ? '#8f9396' : LOT[0]; if (!nearMas(x, y)) lawn.rect(x, y, 1, 1); ctx.fillRect(x, y, 1.01, 1.01);   // the MAS stands on the paved quay
        land.rect(x, y, 1, 1);
      } else if (t === 3) {
        ctx.fillStyle = farm ? CROP_GROUND[cropAt(x, y)] : nearMas(x, y) ? '#8f9396' : PARK[0]; if (!farm && !nearMas(x, y)) lawn.rect(x, y, 1, 1); ctx.fillRect(x, y, 1.01, 1.01);
        land.rect(x, y, 1, 1);
      } else if (t === 5) {
        ctx.fillStyle = ['#b98a5c', '#b3845a', '#c09163'][h % 3]; ctx.fillRect(x, y, 1.01, 1.01);   // rocky ground under the mountains
        land.rect(x, y, 1, 1);
      } else if (t === 1) {
        ctx.fillStyle = ROAD; ctx.fillRect(x, y, 1.01, 1.01);
        land.rect(x, y, 1, 1);
      }
    }
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      const cut = bendCut(x, y);
      if (!cut) continue;
      const bx = x + (cut[1] === 'e' ? 1 : -1), by = y, t = terrain[bx + by * GRID], h = hash(bx * 97 + by * 41);
      ctx.fillStyle = nearMas(bx, by) ? '#8f9396' : t === 3 ? (farm ? CROP_GROUND[cropAt(bx, by)] : PARK[0]) : t === 5 ? ['#b98a5c', '#b3845a', '#c09163'][h % 3] : LOT[0];
      const tri = new Path2D(), cx = x + 0.5, cy = y + 0.5;
      CUT_TRI[cut].forEach(([u, v], i) => { const px = cx + (u - 0.5) * 1.02, py = cy + (v - 0.5) * 1.02; i ? tri.lineTo(px, py) : tri.moveTo(px, py); });
      tri.closePath(); ctx.fill(tri); land.addPath(tri);
    }
    // railway strips: grass under the ballast (over water the bridge deck is drawn instead)
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (terrain[x + y * GRID] === 6 && !railWet(x, y)) { ctx.fillStyle = LOT[0]; ctx.fillRect(x, y, 1.01, 1.01); land.rect(x, y, 1, 1); lawn.rect(x, y, 1, 1); }
    softPatches(lawn, desert ? '150,108,58,0.2' : '66,104,44,0.24', desert ? '240,214,164,0.24' : '186,206,128,0.22', 2, 11);
    ctx.fillStyle = noise(); ctx.fill(land);
    // lot markers so players can see where they may build: clear while they are building, a hint otherwise
    ctx.strokeStyle = `rgba(255,255,255,${ui.tool ? 0.36 : 0.07})`; ctx.lineWidth = 0.03;
    ctx.beginPath();
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (terrain[x + y * GRID] === 0) ctx.rect(x + 0.06, y + 0.06, 0.88, 0.88);
    ctx.stroke();
    // sidewalks along every street edge that doesn't continue as street
    const SW = 0.13;
    const road = (x, y) => inGrid(x, y) && isRoad(x, y);
    ctx.fillStyle = '#d7d0c0';
    const curb = new Path2D();
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (terrain[x + y * GRID] !== 1) continue;
      const n = road(x, y - 1), s = road(x, y + 1), w = road(x - 1, y), e = road(x + 1, y);
      if (!n) { ctx.fillRect(x, y, 1, SW); curb.moveTo(x, y + SW); curb.lineTo(x + 1, y + SW); }
      if (!s) { ctx.fillRect(x, y + 1 - SW, 1, SW); curb.moveTo(x, y + 1 - SW); curb.lineTo(x + 1, y + 1 - SW); }
      if (!w) { ctx.fillRect(x, y, SW, 1); curb.moveTo(x + SW, y); curb.lineTo(x + SW, y + 1); }
      if (!e) { ctx.fillRect(x + 1 - SW, y, SW, 1); curb.moveTo(x + 1 - SW, y); curb.lineTo(x + 1 - SW, y + 1); }
      // inside corners of crossings
      if (n && w && !road(x - 1, y - 1)) ctx.fillRect(x, y, SW, SW);
      if (n && e && !road(x + 1, y - 1)) ctx.fillRect(x + 1 - SW, y, SW, SW);
      if (s && w && !road(x - 1, y + 1)) ctx.fillRect(x, y + 1 - SW, SW, SW);
      if (s && e && !road(x + 1, y + 1)) ctx.fillRect(x + 1 - SW, y + 1 - SW, SW, SW);
    }
    ctx.strokeStyle = '#8f897c'; ctx.lineWidth = 0.025; ctx.stroke(curb);
    // bridge decks: run edge to edge along the street, railings on the open sides
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (terrain[x + y * GRID] !== 4) continue;
      const x0 = road(x - 1, y) ? 0 : 0.1, x1 = road(x + 1, y) ? 1 : 0.9, y0 = road(x, y - 1) ? 0 : 0.1, y1 = road(x, y + 1) ? 1 : 0.9;
      ctx.fillStyle = '#9c8463'; ctx.fillRect(x + x0, y + y0, x1 - x0, y1 - y0);
      ctx.fillStyle = '#7e818a'; ctx.fillRect(x + x0 + (x0 ? 0.08 : 0), y + y0 + (y0 ? 0.08 : 0), x1 - x0 - (x0 ? 0.08 : 0) - (x1 < 1 ? 0.08 : 0), y1 - y0 - (y0 ? 0.08 : 0) - (y1 < 1 ? 0.08 : 0));
      ctx.strokeStyle = INK; ctx.lineWidth = 0.03; ctx.beginPath();
      if (x0) { ctx.moveTo(x + x0, y + y0); ctx.lineTo(x + x0, y + y1); }
      if (x1 < 1) { ctx.moveTo(x + x1, y + y0); ctx.lineTo(x + x1, y + y1); }
      if (y0) { ctx.moveTo(x + x0, y + y0); ctx.lineTo(x + x1, y + y0); }
      if (y1 < 1) { ctx.moveTo(x + x0, y + y1); ctx.lineTo(x + x1, y + y1); }
      ctx.stroke();
    }
    // lane markings: dashed line between connected road tiles
    ctx.strokeStyle = 'rgba(255,248,214,0.9)'; ctx.lineWidth = 0.045; ctx.setLineDash([0.18, 0.16]);
    ctx.beginPath();
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (!isRoad(x, y)) continue;
      if (road(x + 1, y)) { ctx.moveTo(x + 0.5, y + 0.5); ctx.lineTo(x + 1.5, y + 0.5); }
      if (road(x, y + 1)) { ctx.moveTo(x + 0.5, y + 0.5); ctx.lineTo(x + 0.5, y + 1.5); }
    }
    ctx.stroke(); ctx.setLineDash([]);
    // zebra crossings next to junctions
    const deg = (x, y) => road(x + 1, y) + road(x - 1, y) + road(x, y + 1) + road(x, y - 1);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (terrain[x + y * GRID] !== 1 || deg(x, y) !== 2) continue;
      const hz = road(x - 1, y) && road(x + 1, y), vt = road(x, y - 1) && road(x, y + 1);
      for (let k = 0; k < 5; k++) {
        const o = SW + 0.04 + k * 0.15;
        if (hz && deg(x + 1, y) >= 3) ctx.fillRect(x + 0.74, y + o, 0.18, 0.08);
        if (hz && deg(x - 1, y) >= 3) ctx.fillRect(x + 0.08, y + o, 0.18, 0.08);
        if (vt && deg(x, y + 1) >= 3) ctx.fillRect(x + o, y + 0.74, 0.08, 0.18);
        if (vt && deg(x, y - 1) >= 3) ctx.fillRect(x + o, y + 0.08, 0.08, 0.18);
      }
    }
    reliefShade();
    if (!mapInfo().fleet) tramRails(road);
    drawRailBed();
  });
  drawRailBridgeEdges();
  // 4 · bridge deck edges seen from the front
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (terrain[x + y * GRID] !== 4) continue;
    const rd = (xx, yy) => inGrid(xx, yy) && isRoad(xx, yy);
    if (!rd(x, y + 1)) { const x0 = rd(x - 1, y) ? 0 : 0.1, x1 = rd(x + 1, y) ? 1 : 0.9; poly([at(x + x0, y + 0.9), at(x + x1, y + 0.9), at(x + x1, y + 0.9, -3), at(x + x0, y + 0.9, -3)], '#7c6649', '#3b2f2a', 0.6); }
    if (!rd(x + 1, y)) { const y0 = rd(x, y - 1) ? 0 : 0.1, y1 = rd(x, y + 1) ? 1 : 0.9; poly([at(x + 0.9, y + y0), at(x + 0.9, y + y1), at(x + 0.9, y + y1, -3), at(x + 0.9, y + y0, -3)], '#8d7556', '#3b2f2a', 0.6); }
  }
}

// ---------- empty lots are never bare: lawns with shrubs, gardens, footpaths, back lanes, little squares ----------
// (purely decorative: it disappears as soon as you build on the lot)
const FLOWERS = ['#e05a5a', '#f2c94c', '#f4b6c2', '#ffffff', '#c9b6e4', '#f29e4c'];
// ---------- city parks: lawns, gravel paths, a pond, flower beds, benches and some trees ----------
function parkKind(x, y) {
  if (mapInfo().farm) return 'field';
  const h = hash(x * 7 + y * 131) % 10;
  return h < 3 ? 'tree' : h < 4 ? 'pond' : h < 5 ? 'flowers' : h < 7 ? 'bench' : 'lawn';
}
function drawParks() {
  const park = (x, y) => inGrid(x, y) && isPark(x, y);
  const road = (x, y) => inGrid(x, y) && isRoad(x, y);
  plane(() => {
    if (mapInfo().farm) { fieldRows(); return; }
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (!park(x, y)) continue;
      // mown stripes
      ctx.fillStyle = (x + y) % 2 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)';
      for (let k = 0; k < 4; k += 2) ctx.fillRect(x + k * 0.25, y, 0.25, 1);
      const kind = parkKind(x, y);
      if (kind === 'pond') {
        ctx.fillStyle = '#5aa0c8'; ctx.beginPath(); ctx.ellipse(x + 0.5, y + 0.55, 0.32, 0.24, 0.3, 0, 7); ctx.fill();
        ctx.strokeStyle = '#c9b996'; ctx.lineWidth = 0.05; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(x + 0.4, y + 0.5, 0.15, 0.02);
      } else if (kind === 'flowers') {
        ctx.fillStyle = '#7a5a3a'; ctx.beginPath(); ctx.ellipse(x + 0.5, y + 0.5, 0.26, 0.26, 0, 0, 7); ctx.fill();
        for (let k = 0; k < 12; k++) { const a = k * 0.52, r = 0.08 + (k % 3) * 0.06; ctx.fillStyle = FLOWERS[k % FLOWERS.length]; ctx.fillRect(x + 0.5 + Math.cos(a) * r - 0.03, y + 0.5 + Math.sin(a) * r - 0.03, 0.06, 0.06); }
      }
    }
    // gravel paths: through the middle of park tiles, connecting to neighbouring park tiles and to the streets
    ctx.fillStyle = '#e2d6b6';
    const W = 0.14;
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      if (!park(x, y) || parkKind(x, y) === 'pond') continue;
      const h = hash(x * 3 + y * 5);
      const links = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => road(x + dx, y + dy) || (park(x + dx, y + dy) && parkKind(x + dx, y + dy) !== 'pond' && (h + dx + dy * 2) % 3 !== 0));
      if (!links.length) continue;
      ctx.beginPath(); ctx.arc(x + 0.5, y + 0.5, W / 2 + 0.02, 0, 7); ctx.fill();
      for (const [dx, dy] of links) {
        if (dx) ctx.fillRect(dx > 0 ? x + 0.5 : x, y + 0.5 - W / 2, 0.5, W);
        else ctx.fillRect(x + 0.5 - W / 2, dy > 0 ? y + 0.5 : y, W, 0.5);
      }
    }
  });
}
// big park trees of different kinds: oak, plane, poplar, conifer, birch, willow
function parkTree(gx, gy, seed) {
  if (mapInfo().desert) { const q = toScreen(gx, gy); return palm(q.x, q.y, 0.85 + (hash(seed) % 30) / 100, seed); }
  const p = toScreen(gx, gy), kind = seed % 6, s = 1 + (hash(seed) % 30) / 100;
  const sway = swayAt(seed, 1.2, 15, 0.8, 12);
  const farm = mapInfo().farm, deep = (c) => farm && c[0] === '#' ? shade(c, -0.12) : c;
  const blob = (dx, dy, r, col) => {
    col = deep(col);
    if (col[0] === '#' && r > 3) { ctx.fillStyle = shade(col, -0.28); ctx.beginPath(); ctx.arc(p.x + dx + sway + r * 0.12, p.y + dy + r * 0.14, r, 0, 7); ctx.fill(); }
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x + dx + sway - r * 0.06, p.y + dy - r * 0.06, r * 0.94, 0, 7); ctx.fill();
  };
  const trunk = (h, w = 2.4, col = '#5e4128') => { ctx.fillStyle = col; ctx.fillRect(p.x - w / 2, p.y - h, w, h); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(p.x, p.y - h, w / 2, h); };
  groundShadow(p.x, p.y, (kind === 2 ? 5 : 9) * s);
  if (kind === 0 || kind === 1) {
    // oak / plane tree: wide crown made of several blobs
    trunk(14 * s, 3);
    const g = kind ? ['#3f7a34', '#4e8c3e', '#6aa64c'] : ['#466f2e', '#557f36', '#73a04a'];
    crown(p.x + sway, p.y - 25 * s, 15 * s, 12 * s, deep(g[1]), seed, { trunkTop: p.y - 14 * s, bark: '#5e4128', branches: 6 });
  } else if (kind === 2) {
    // Lombardy poplar: tall and narrow
    trunk(8 * s, 2);
    ctx.fillStyle = '#4a7f38'; ctx.beginPath(); ctx.ellipse(p.x + sway, p.y - 26 * s, 4.5 * s, 20 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#6aa04c'; ctx.beginPath(); ctx.ellipse(p.x - 1.5 + sway, p.y - 30 * s, 2 * s, 13 * s, 0, 0, 7); ctx.fill();
  } else if (kind === 3) {
    // conifer: layered cones
    trunk(5 * s, 2);
    for (let k = 0; k < 4; k++) {
      const yb = p.y - (5 + k * 7) * s, w = (11 - k * 2.3) * s;
      ctx.fillStyle = k % 2 ? '#2f5e3a' : '#36694a';
      ctx.beginPath(); ctx.moveTo(p.x - w + sway * 0.5, yb); ctx.lineTo(p.x + w + sway * 0.5, yb); ctx.lineTo(p.x + sway, yb - 11 * s); ctx.closePath(); ctx.fill();
    }
  } else if (kind === 4) {
    // weeping willow, near water: drooping curtain
    trunk(12 * s, 3);
    crown(p.x + sway, p.y - 20 * s, 11 * s, 8 * s, deep('#4f7a32'), seed, { trunkTop: p.y - 12 * s, branches: 5 });
    ctx.strokeStyle = 'rgba(93,138,60,0.8)'; ctx.lineWidth = 1.2;
    for (let k = -4; k <= 4; k++) { const sx = p.x + k * 2.4 * s + sway; ctx.beginPath(); ctx.moveTo(sx, p.y - 22 * s); ctx.quadraticCurveTo(sx + k * 0.8, p.y - 12 * s, sx + k * 0.6 + sway, p.y - 4 * s); ctx.stroke(); }
  } else {
    // birch: white trunk, light airy crown
    trunk(16 * s, 2, '#ece8e0');
    ctx.fillStyle = '#2b2b2b'; for (let k = 0; k < 4; k++) ctx.fillRect(p.x - 1, p.y - (3 + k * 4) * s, 1.4, 0.8);
    crown(p.x + sway, p.y - 23 * s, 8 * s, 9 * s, deep('#8cbf5a'), seed, { trunkTop: p.y - 15 * s, bark: '#ece8e0', branches: 4 });
  }
}
// a low black railing around every park, with an opening wherever a park path meets the street
function parkFence() {
  const park = (x, y) => inGrid(x, y) && isPark(x, y);
  const road = (x, y) => inGrid(x, y) && isRoad(x, y);
  const H = 3.2;
  ctx.strokeStyle = mapInfo().farm ? '#7a5a3a' : '#2b2d31'; ctx.lineWidth = mapInfo().farm ? 0.8 : 0.6;   // farms: wooden rail fences
  const run = (ax, ay, bx, by) => {
    const A = toScreen(ax, ay), B = toScreen(bx, by);
    ctx.beginPath(); ctx.moveTo(A.x, A.y - H); ctx.lineTo(B.x, B.y - H); ctx.moveTo(A.x, A.y - H * 0.45); ctx.lineTo(B.x, B.y - H * 0.45); ctx.stroke();
    const n = 4;
    for (let k = 0; k <= n; k++) { const px = A.x + (B.x - A.x) * k / n, py = A.y + (B.y - A.y) * k / n; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - H - 0.6); ctx.stroke(); }
  };
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!park(x, y)) continue;
    const edges = [[0, -1, x, y, x + 1, y], [-1, 0, x, y, x, y + 1], [0, 1, x, y + 1, x + 1, y + 1], [1, 0, x + 1, y, x + 1, y + 1]];
    for (const [dx, dy, ax, ay, bx, by] of edges) {
      if (park(x + dx, y + dy)) continue;
      const gate = road(x + dx, y + dy) && parkKind(x, y) !== 'pond';
      if (!gate) { run(ax, ay, bx, by); continue; }
      // leave a gate in the middle for the path
      run(ax, ay, ax + (bx - ax) * 0.38, ay + (by - ay) * 0.38);
      run(ax + (bx - ax) * 0.62, ay + (by - ay) * 0.62, bx, by);
    }
  }
}
function parkBench(x, y) {
  const p = toScreen(x + 0.3, y + 0.62);
  ctx.fillStyle = '#7a5235'; ctx.fillRect(p.x - 4, p.y - 3, 8, 1.6); ctx.fillRect(p.x - 4, p.y - 6, 8, 1.2);
  ctx.fillStyle = '#3a3d42'; ctx.fillRect(p.x - 3.5, p.y - 1.4, 1, 1.6); ctx.fillRect(p.x + 2.5, p.y - 1.4, 1, 1.6);
  // a lamp post next to it
  const q = toScreen(x + 0.7, y + 0.3);
  ctx.strokeStyle = '#2f3237'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x, q.y - 13); ctx.stroke();
  ctx.fillStyle = night() ? '#fff1c8' : '#f4f2ec'; ctx.beginPath(); ctx.arc(q.x, q.y - 14, 1.6, 0, 7); ctx.fill();
  if (night()) lights.push({ glow: true, x: q.x, y: q.y - 14, r: 12, col: '255,220,150', a: 0.5 });
}
// what an empty lot shows: about half paved (squares, lanes, car parks, courtyards), half green
// 0/1 lawn, 2 footpath, 3 garden, 4 square, 5 brick lane, 6 meadow, 7 car park, 8 courtyard,
// 9 gravel lot, 10 building site behind a hoarding, 11 old concrete, 12 playground. The city is kept fairly neat:
// mostly paved squares, lanes, courtyards, gardens and car parks, now and then a building site or a gravel lot.
const LOT_KINDS = [8, 2, 3, 7, 12, 8, 2, 7, 3, 10, 2, 12, 8, 9, 4, 2];
const FARM_LOTS = [0, 1, 3, 6, 6, 0, 3, 1];   // a farm valley: lawns, gardens and meadows, no car parks or squares
const lotKind = (h) => (mapInfo().farm ? FARM_LOTS[h % FARM_LOTS.length] : LOT_KINDS[h % LOT_KINDS.length]);
// 14 vegetable plot, 15 grove of young trees, 16 pond with reeds.
const OPEN_LOTS = [15, 1, 14, 6, 15, 0, 16, 6, 14, 1, 15, 0, 12, 6, 1, 15], DRY_LOTS = [0, 1, 9, 0, 1, 11, 0, 12];
// what really stands on an empty lot: a path that leads nowhere is a garden or a lawn, and a square or forecourt with
// no building beside it is open green
function lotAt(x, y, h, pathKind) {
  const farm = mapInfo().farm, pool = mapInfo().desert ? DRY_LOTS : OPEN_LOTS, k = lotKind(h), o = pool[(h >>> 6) % pool.length];
  if ((k === 2 || k === 5) && !pathKind.has(x + y * GRID)) return farm ? 0 : (h >>> 5) & 1 ? 3 : o;
  if ((k === 4 || k === 8 || k === 7) && !nextToBuilding(x, y)) return farm ? 1 : k === 7 && (h >>> 5) & 1 ? 7 : o;
  if (k === 12 && (h >>> 5) % 3) return o;
  if (k === 3 && !farm && (h >>> 9) % 3 === 0) return o;
  return k;
}
// little squares only appear against buildings, never on their own in a field
function nextToBuilding(x, y) {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (inGrid(xx, yy) && S.tiles[xx + yy * GRID]) return true; }
  return false;
}
function drawLotDecor() {
  const road = (x, y) => inGrid(x, y) && isRoad(x, y);
  const empty = [];
  const treeAt = new Set(S.trees);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const i = x + y * GRID;
    if (terrain[i] === 0 && !S.tiles[i] && !treeAt.has(i)) empty.push([x, y, hash(x * 131 + y * 71)]);
  }
  // paths (footpaths and brick back lanes) must always lead somewhere: each path tile links to the
  // neighbouring streets and paths; a path tile with no link at all becomes a lawn instead.
  const pathKind = new Map();
  for (const [x, y, h] of empty) { const k = lotKind(h); if (k === 2 || k === 5) pathKind.set(x + y * GRID, k); }
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const links = (x, y) => DIRS.filter(([dx, dy]) => road(x + dx, y + dy) || pathKind.has(x + dx + (y + dy) * GRID));
  // drop paths that are not connected (directly or through other paths) to a street
  const reach = new Set(), queue = [];
  for (const i of pathKind.keys()) { const x = i % GRID, y = (i / GRID) | 0; if (DIRS.some(([dx, dy]) => road(x + dx, y + dy))) { reach.add(i); queue.push(i); } }
  while (queue.length) { const i = queue.pop(), x = i % GRID, y = (i / GRID) | 0; for (const [dx, dy] of DIRS) { const j = x + dx + (y + dy) * GRID; if (pathKind.has(j) && !reach.has(j) && inGrid(x + dx, y + dy)) { reach.add(j); queue.push(j); } } }
  for (const i of [...pathKind.keys()]) if (!reach.has(i)) pathKind.delete(i);
  // Het Eilandje: the MAS stands on a paved quay between the Willemdok and the Bonapartedok, with the
  // Hanzestedenplaats square (Luc Tuymans' mosaic in the paving) at its foot; no gardens or playgrounds there
  let masI = -1; S.tiles.forEach((t, i) => { if (t && t.type === 'mas') masI = i; });
  const quay = (x, y) => nearMas(x, y);
  const quayKind = (x, y, kind) => (quay(x, y) ? 13 : kind);
  // flat parts in the board plane
  plane(() => {
    for (const [x, y, h] of empty) {
      const kind = quayKind(x, y, lotAt(x, y, h, pathKind));
      if (kind === 13) {
        // bluestone setts in rows, a granite quay edge where it meets the water, and (next to the MAS) the dark mosaic
        ctx.fillStyle = '#8f9396'; ctx.fillRect(x, y, 1, 1);
        if (!lod) { ctx.strokeStyle = 'rgba(50,55,60,0.35)'; ctx.lineWidth = 0.006; ctx.beginPath();
          for (let k = 0; k <= 16; k++) { ctx.moveTo(x, y + k / 16); ctx.lineTo(x + 1, y + k / 16); for (let m = 0; m < 10; m++) { const xx = x + (m + (k % 2) * 0.5) / 10; if (xx < x + 1) { ctx.moveTo(xx, y + k / 16); ctx.lineTo(xx, y + (k + 1) / 16); } } }
          ctx.stroke(); }
        const mi = masI % GRID, mj = (masI / GRID) | 0;
        if (Math.abs(x - mi) + Math.abs(y - mj) === 1 && !lod) { for (let k = 0; k < 120; k++) { const q = hash(x * 31 + y * 7 + k); const v = 70 + (q % 90); ctx.fillStyle = 'rgba(' + v + ',' + v + ',' + (v + 6) + ',0.55)'; ctx.fillRect(x + 0.15 + ((k % 12) * 0.058), y + 0.15 + (((k / 12) | 0) * 0.07), 0.052, 0.062); } }
        ctx.fillStyle = '#c9c4b8'; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (wet(x + dx, y + dy)) { if (dx) ctx.fillRect(dx > 0 ? x + 0.92 : x, y, 0.08, 1); else ctx.fillRect(x, dy > 0 ? y + 0.92 : y, 1, 0.08); }
      } else if (kind === 2 || kind === 5) {
        // footpath (2) or brick back lane (5): a segment from the middle to every linked side (dead ends allowed)
        const w = kind === 5 ? 0.3 : 0.2, col = kind === 5 ? '#a8775a' : '#d6cdbb', L = links(x, y);
        // mown verge either side, then the path with a stone edging, and its paving pattern
        const seg = (f) => { f(x + 0.5 - w / 2, y + 0.5 - w / 2, w, w); for (const [dx, dy] of L) { if (dx) f(dx > 0 ? x + 0.5 : x, y + 0.5 - w / 2, 0.5, w); else f(x + 0.5 - w / 2, dy > 0 ? y + 0.5 : y, w, 0.5); } };
        ctx.fillStyle = 'rgba(70,110,50,0.25)'; seg((a, b, c, d) => ctx.fillRect(a - 0.06, b - 0.06, c + 0.12, d + 0.12));
        ctx.fillStyle = '#ece6d8'; seg((a, b, c, d) => ctx.fillRect(a - 0.02, b - 0.02, c + 0.04, d + 0.04));
        ctx.fillStyle = col; seg((a, b, c, d) => ctx.fillRect(a, b, c, d));
        if (!lod) {
          ctx.save(); ctx.beginPath(); seg((a, b, c, d) => ctx.rect(a, b, c, d)); ctx.clip();
          ctx.strokeStyle = kind === 5 ? 'rgba(90,50,30,0.45)' : 'rgba(120,110,95,0.4)'; ctx.lineWidth = 0.008; ctx.beginPath();
          if (kind === 5) { for (let k = -10; k < 20; k++) { const o = k * 0.05; ctx.moveTo(x + o, y); ctx.lineTo(x + o + 1, y + 1); ctx.moveTo(x + o + 0.025, y + 1); ctx.lineTo(x + o + 1.025, y); } }   // herringbone-ish brick
          else { for (let k = 0; k <= 10; k++) { ctx.moveTo(x + k * 0.1, y); ctx.lineTo(x + k * 0.1, y + 1); ctx.moveTo(x, y + k * 0.1); ctx.lineTo(x + 1, y + k * 0.1); } }        // square concrete tiles
          ctx.stroke(); ctx.restore();
        }
      } else if (kind === 3) {
        // garden: low hedge around a flower bed
        // a front garden: low hedge, and a curved border of flowers in the grass (no bare soil squares)
// a gap in the hedge on one side for the gate, a stepping-stone path, and one of four beds
        const v = (h >>> 4) % 4, gate = (h >>> 8) & 1;
        ctx.strokeStyle = ['#3f7a34', '#4c8440', '#3b7040'][(h >>> 10) % 3]; ctx.lineWidth = 0.07; ctx.lineJoin = 'round'; ctx.beginPath();
        if (gate) { ctx.moveTo(x + 0.58, y + 0.88); ctx.lineTo(x + 0.88, y + 0.88); ctx.lineTo(x + 0.88, y + 0.12); ctx.lineTo(x + 0.12, y + 0.12); ctx.lineTo(x + 0.12, y + 0.88); ctx.lineTo(x + 0.42, y + 0.88); }
        else { ctx.moveTo(x + 0.88, y + 0.42); ctx.lineTo(x + 0.88, y + 0.12); ctx.lineTo(x + 0.12, y + 0.12); ctx.lineTo(x + 0.12, y + 0.88); ctx.lineTo(x + 0.88, y + 0.88); ctx.lineTo(x + 0.88, y + 0.58); }
        ctx.stroke();
        ctx.fillStyle = '#d3cab8'; for (let k = 0; k < 3; k++) { const o = 0.94 - k * 0.11; ctx.beginPath(); ctx.ellipse(x + (gate ? 0.5 : o), y + (gate ? o : 0.5), 0.045, 0.045, 0, 0, 7); ctx.fill(); }
        const bloom = (u, w, k) => { ctx.fillStyle = FLOWERS[(h + (k % 3) * 2) % FLOWERS.length]; ctx.beginPath(); ctx.arc(x + u, y + w, 0.024, 0, 7); ctx.fill(); };
        ctx.fillStyle = '#5b8a3f';
        if (v === 0) {                                                            // a round bed
          ctx.beginPath(); ctx.arc(x + 0.46, y + 0.46, 0.17, 0, 7); ctx.fill();
          if (!lod) for (let k = 0; k < 16; k++) { const a = k * 2.4, q = 0.035 * Math.sqrt(k); bloom(0.46 + Math.cos(a) * q, 0.46 + Math.sin(a) * q, k); }
        } else if (v === 1) {                                                     // borders along two hedges
          ctx.fillRect(x + 0.17, y + 0.17, 0.62, 0.13); ctx.fillRect(x + 0.17, y + 0.17, 0.13, 0.6);
          if (!lod) for (let k = 0; k < 9; k++) { bloom(0.21 + k * 0.065, 0.21 + (k % 2) * 0.05, k); bloom(0.21 + (k % 2) * 0.05, 0.3 + k * 0.05, k + 1); }
        } else if (v === 2) {                                                     // a terrace with a table
          ctx.fillStyle = '#cbbfa9'; ctx.fillRect(x + 0.2, y + 0.2, 0.4, 0.34); ctx.fillStyle = '#8a6a48'; ctx.beginPath(); ctx.arc(x + 0.4, y + 0.37, 0.07, 0, 7); ctx.fill();
          ctx.fillStyle = '#5a4634'; for (const [u, w] of [[0.28, 0.37], [0.52, 0.37], [0.4, 0.26], [0.4, 0.48]]) ctx.fillRect(x + u - 0.025, y + w - 0.025, 0.05, 0.05);
          if (!lod) for (let k = 0; k < 7; k++) bloom(0.24 + k * 0.08, 0.74 + (k % 2) * 0.04, k);
        } else if (!lod) for (let k = 0; k < 9; k++) { const q = hash(h + k * 31); bloom(0.22 + q % 50 / 100, 0.22 + (q >>> 7) % 50 / 100, k); }   // a lawn with loose flowers
      } else if (kind === 14) {
        // vegetable plot: dug beds with rows of greens, trodden paths between them
        ctx.fillStyle = '#b7a27c'; ctx.fillRect(x + 0.1, y + 0.1, 0.8, 0.8);
        const rows = (h >>> 9) & 1;
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = ['#7d5d42', '#86664a'][k % 2]; const o = 0.14 + k * 0.19; if (rows) ctx.fillRect(x + o, y + 0.14, 0.14, 0.72); else ctx.fillRect(x + 0.14, y + o, 0.72, 0.14);
          if (!lod) for (let m = 0; m < 8; m++) { const u = o + 0.07, w = 0.19 + m * 0.089; ctx.fillStyle = [['#5f9a42', '#74ad50'], ['#8ab04c', '#c9543f'], ['#4a8a52', '#5f9a5f'], ['#7f9a4a', '#e2a23c']][(k + (h >>> 5)) % 4][m % 3 === 1 ? 1 : 0]; ctx.beginPath(); ctx.arc(x + (rows ? u : w), y + (rows ? w : u), 0.034, 0, 7); ctx.fill(); }
        }
      } else if (kind === 15) {
        // grove: rough grass with leaf litter; the trees stand up later
        ctx.fillStyle = 'rgba(58,92,40,0.22)'; for (let k = 0; k < 4; k++) { const q = hash(h + k * 13); ctx.beginPath(); ctx.ellipse(x + 0.3 + q % 40 / 100, y + 0.3 + (q >>> 7) % 40 / 100, 0.24, 0.17, q % 3, 0, 7); ctx.fill(); }
      } else if (kind === 16) {
        // pond: a muddy rim, water, lily pads
        ctx.fillStyle = '#8f8a5c'; ctx.beginPath(); ctx.ellipse(x + 0.5, y + 0.5, 0.36, 0.28, h % 3, 0, 7); ctx.fill();
        ctx.fillStyle = '#4a86a4'; ctx.beginPath(); ctx.ellipse(x + 0.5, y + 0.5, 0.32, 0.24, h % 3, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgba(220,240,248,0.35)'; ctx.beginPath(); ctx.ellipse(x + 0.44, y + 0.44, 0.13, 0.05, h % 3, 0, 7); ctx.fill();
        ctx.fillStyle = '#5f9a4a'; for (let k = 0; k < 4; k++) { const q = hash(h + k * 7); ctx.beginPath(); ctx.arc(x + 0.42 + q % 24 / 100, y + 0.44 + (q >>> 6) % 18 / 100, 0.03, 0.4, 5.9); ctx.fill(); }
      } else if (kind === 4) {
        // little square: paving with a lighter border
        // paved square: a granite border, a field of small setts in arcs (Belgian 'kasseien'), a round tree pit
        ctx.fillStyle = '#9fa0a2'; ctx.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
        ctx.fillStyle = '#cfc6b4'; ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        if (!lod) {
          ctx.save(); ctx.beginPath(); ctx.rect(x + 0.08, y + 0.08, 0.84, 0.84); ctx.clip();
          ctx.strokeStyle = 'rgba(120,110,95,0.35)'; ctx.lineWidth = 0.006;
          for (let r = 0.05; r < 1.4; r += 0.05) { ctx.beginPath(); ctx.arc(x + 0.5, y + 1.15, r, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); }
          ctx.restore();
        }
        ctx.fillStyle = '#7a5a3a'; ctx.beginPath(); ctx.arc(x + 0.68, y + 0.35, 0.09, 0, 7); ctx.fill();
        ctx.strokeStyle = '#55585e'; ctx.lineWidth = 0.015; ctx.beginPath(); ctx.arc(x + 0.68, y + 0.35, 0.1, 0, 7); ctx.stroke();
      } else if (kind === 7) {
        // car park: kerbed asphalt with patches, two rows of painted, numbered bays, a drive aisle with arrows and a
        // green strip at the end; the parked cars, the pay machine and the P sign stand up later
        ctx.fillStyle = '#d3cdbf'; ctx.fillRect(x + 0.03, y + 0.03, 0.94, 0.94);
        ctx.fillStyle = '#6f727a'; ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.fillStyle = 'rgba(40,42,48,0.35)'; ctx.fillRect(x + 0.2 + (h % 5) / 10, y + 0.45, 0.22, 0.12); ctx.fillRect(x + 0.6, y + 0.1 + (h % 3) / 10, 0.12, 0.08);
        ctx.fillStyle = 'rgba(30,30,30,0.18)'; ctx.beginPath(); ctx.ellipse(x + 0.3, y + 0.25, 0.06, 0.03, 0.4, 0, 7); ctx.fill();
        // two rows of three bays (cars are about a quarter of a lot wide), a narrow aisle with arrows between them
        ctx.fillStyle = 'rgba(250,250,245,0.9)';
        // a car is over half a lot long, so a lot holds one bay per row (parallel to the street, like a forecourt)
        for (const bx of [0.12, 0.88]) { ctx.fillRect(x + bx, y + 0.08, 0.014, 0.32); ctx.fillRect(x + bx, y + 0.6, 0.014, 0.32); }
        ctx.fillRect(x + 0.06, y + 0.08, 0.88, 0.012); ctx.fillRect(x + 0.06, y + 0.91, 0.88, 0.012);
        if (!lod) { ctx.font = '0.07px sans-serif'; ctx.fillText(String(1 + (h % 40)), x + 0.16, y + 0.38); ctx.fillText(String(2 + (h % 40)), x + 0.16, y + 0.66); }
        ctx.fillStyle = 'rgba(250,250,245,0.75)';
        for (const ax of [0.3, 0.62]) { ctx.beginPath(); ctx.moveTo(x + ax, y + 0.47); ctx.lineTo(x + ax + 0.08, y + 0.5); ctx.lineTo(x + ax, y + 0.53); ctx.closePath(); ctx.fill(); ctx.fillRect(x + ax - 0.08, y + 0.49, 0.08, 0.02); }
      } else if (kind === 9) {
        // gravel wasteland: loose gravel, weeds, a puddle and a path trodden diagonally across
        ctx.fillStyle = ['#b3a991', '#a89f88', '#bab09a'][h % 3]; ctx.fillRect(x + 0.02, y + 0.02, 0.96, 0.96);
        if (!lod) for (let k = 0; k < 60; k++) { const q = hash(h * 7 + k); ctx.fillStyle = q & 1 ? 'rgba(90,80,65,0.35)' : 'rgba(240,235,220,0.4)'; ctx.fillRect(x + 0.04 + (q % 92) / 100, y + 0.04 + ((q >> 8) % 92) / 100, 0.018, 0.018); }
        ctx.strokeStyle = 'rgba(120,100,75,0.55)'; ctx.lineWidth = 0.09; ctx.beginPath(); ctx.moveTo(x + 0.02, y + 0.2 + (h % 4) / 10); ctx.quadraticCurveTo(x + 0.5, y + 0.55, x + 0.98, y + 0.85 - (h % 3) / 10); ctx.stroke();
        ctx.fillStyle = 'rgba(110,140,160,0.55)'; ctx.beginPath(); ctx.ellipse(x + 0.7, y + 0.3, 0.1, 0.06, 0.3, 0, 7); ctx.fill();
        for (let k = 0; k < 14; k++) { const q = hash(h * 13 + k); ctx.fillStyle = ['#6f8a3c', '#829a46', '#5b7a35'][q % 3]; ctx.beginPath(); ctx.arc(x + 0.06 + (q % 88) / 100, y + 0.06 + ((q >> 7) % 88) / 100, 0.025 + (q % 3) * 0.01, 0, 7); ctx.fill(); }
      } else if (kind === 10) {
        // building site: churned sand and mud, tyre tracks, a foundation slab with rebar
        ctx.fillStyle = '#b89a6e'; ctx.fillRect(x + 0.02, y + 0.02, 0.96, 0.96);
        ctx.fillStyle = 'rgba(110,80,50,0.35)'; for (let k = 0; k < 6; k++) { const q = hash(h + k * 5); ctx.beginPath(); ctx.ellipse(x + 0.15 + (q % 70) / 100, y + 0.15 + ((q >> 6) % 70) / 100, 0.08, 0.05, q % 3, 0, 7); ctx.fill(); }
        ctx.strokeStyle = 'rgba(80,60,40,0.4)'; ctx.lineWidth = 0.03; ctx.beginPath(); ctx.moveTo(x + 0.05, y + 0.75); ctx.lineTo(x + 0.6, y + 0.9); ctx.moveTo(x + 0.05, y + 0.82); ctx.lineTo(x + 0.6, y + 0.97); ctx.stroke();
        ctx.fillStyle = '#b9b6ad'; ctx.fillRect(x + 0.3, y + 0.2, 0.45, 0.4); ctx.strokeStyle = 'rgba(60,60,60,0.5)'; ctx.lineWidth = 0.015; ctx.strokeRect(x + 0.3, y + 0.2, 0.45, 0.4);
        ctx.strokeStyle = 'rgba(150,70,40,0.7)'; ctx.lineWidth = 0.01; ctx.beginPath(); for (let k = 1; k < 5; k++) { ctx.moveTo(x + 0.3 + k * 0.09, y + 0.2); ctx.lineTo(x + 0.3 + k * 0.09, y + 0.6); } ctx.stroke();
      } else if (kind === 11) {
        // old concrete: slabs with joints, cracks with weeds, stains and a puddle
        ctx.fillStyle = ['#a7a59f', '#b2afa6', '#9d9b95'][h % 3]; ctx.fillRect(x + 0.02, y + 0.02, 0.96, 0.96);
        ctx.strokeStyle = 'rgba(60,60,58,0.45)'; ctx.lineWidth = 0.015; ctx.beginPath(); for (let k = 1; k < 3; k++) { ctx.moveTo(x + 0.02 + k * 0.32, y + 0.02); ctx.lineTo(x + 0.02 + k * 0.32, y + 0.98); ctx.moveTo(x + 0.02, y + 0.02 + k * 0.32); ctx.lineTo(x + 0.98, y + 0.02 + k * 0.32); } ctx.stroke();
        ctx.strokeStyle = 'rgba(40,40,38,0.6)'; ctx.lineWidth = 0.012; ctx.beginPath();
        for (let c = 0; c < 3; c++) { const q = hash(h * 3 + c); let px = x + 0.1 + (q % 80) / 100, py = y + 0.1 + ((q >> 7) % 80) / 100; ctx.moveTo(px, py); for (let k = 0; k < 4; k++) { px += ((hash(q + k) % 21) - 10) / 100; py += ((hash(q + k * 7) % 21) - 10) / 100; ctx.lineTo(px, py); } }
        ctx.stroke();
        ctx.fillStyle = 'rgba(70,60,50,0.2)'; ctx.beginPath(); ctx.ellipse(x + 0.4, y + 0.6, 0.15, 0.08, 0.2, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgba(120,150,170,0.5)'; ctx.beginPath(); ctx.ellipse(x + 0.65 + (h % 2) / 10, y + 0.75, 0.09, 0.05, 0.1, 0, 7); ctx.fill();
        for (let k = 0; k < 8; k++) { const q = hash(h * 11 + k); ctx.fillStyle = '#6f8a3c'; ctx.fillRect(x + 0.02 + ((q % 2) + 1) * 0.32 - 0.012, y + 0.05 + (q % 90) / 100, 0.025, 0.025); }
      } else if (kind === 8) {
        // paved courtyard / forecourt with a planter
        // forecourt: large pale slabs in a running bond, a planted border along two sides, a bike rack and a bin
        ctx.fillStyle = '#c9c1b0'; ctx.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
        if (!lod) { ctx.strokeStyle = 'rgba(110,100,85,0.35)'; ctx.lineWidth = 0.008; ctx.beginPath();
          for (let k = 1; k < 8; k++) { const yy = y + 0.04 + k * 0.115; ctx.moveTo(x + 0.04, yy); ctx.lineTo(x + 0.96, yy); for (let m = 0; m < 4; m++) { const xx = x + 0.04 + (m + (k % 2) * 0.5) * 0.23; ctx.moveTo(xx, yy); ctx.lineTo(xx, yy - 0.115); } }
          ctx.stroke(); }
        ctx.fillStyle = '#5f8a45'; ctx.fillRect(x + 0.04, y + 0.04, 0.1, 0.92); ctx.fillRect(x + 0.04, y + 0.04, 0.92, 0.1);
      } else if (kind === 12) {
        // playground: soft red safety surface in a timber edge, sand pit, a path round it
        ctx.fillStyle = '#d6cdbb'; ctx.fillRect(x + 0.04, y + 0.04, 0.92, 0.92);
        ctx.fillStyle = '#8a5a3a'; ctx.fillRect(x + 0.1, y + 0.1, 0.8, 0.8);
        ctx.fillStyle = ['#b9705c', '#7f9a78', '#7d93a3'][(h >>> 8) % 3]; ctx.fillRect(x + 0.12, y + 0.12, 0.76, 0.76);
        ctx.fillStyle = ['#5d87a0', '#c98a52', '#d8b765'][(h >>> 8) % 3]; ctx.beginPath(); ctx.arc(x + 0.7, y + 0.7, 0.14, 0, 7); ctx.fill();
        ctx.fillStyle = '#e8d39a'; ctx.fillRect(x + 0.16, y + 0.6, 0.26, 0.24);
      } else if (kind === 6) {
        // meadow: taller, darker grass with wildflowers
        ctx.fillStyle = 'rgba(70,110,50,0.16)'; for (let k = 0; k < 5; k++) { const q = hash(h + k * 23); ctx.beginPath(); ctx.ellipse(x + 0.28 + q % 44 / 100, y + 0.28 + (q >>> 7) % 44 / 100, 0.27, 0.2, q % 3, 0, 7); ctx.fill(); }
        if (!lod) for (let k = 0; k < 7; k++) { const q = hash(h + k * 17); ctx.fillStyle = FLOWERS[q % FLOWERS.length]; ctx.fillRect(x + 0.1 + (q % 80) / 100, y + 0.1 + ((q >> 7) % 80) / 100, 0.05, 0.05); }
      }
    }
  });
  // small upright things: shrubs, a bench and a young tree on the squares
  for (const [x, y, h] of empty) {
    const kind = quayKind(x, y, lotAt(x, y, h, pathKind));
    if (kind === 13) {
      // cast-iron bollards along the quay edge, a lamp and now and then a bench facing the dock
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (wet(x + dx, y + dy)) for (const u of [0.25, 0.75]) {
        const q = toScreen(x + (dx ? (dx > 0 ? 0.94 : 0.06) : u), y + (dy ? (dy > 0 ? 0.94 : 0.06) : u));
        ctx.fillStyle = '#2a2c30'; ctx.fillRect(q.x - 0.7, q.y - 2.2, 1.4, 2.2); ctx.beginPath(); ctx.ellipse(q.x, q.y - 2.3, 1, 0.5, 0, 0, 7); ctx.fill();
      }
      if (h % 3 === 0) { const lp = toScreen(x + 0.5, y + 0.5); ctx.strokeStyle = '#2f3237'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(lp.x, lp.y); ctx.lineTo(lp.x, lp.y - 13); ctx.stroke(); ctx.fillStyle = '#f4f2ec'; ctx.beginPath(); ctx.arc(lp.x, lp.y - 13.5, 1.2, 0, 7); ctx.fill(); }
      continue;
    }
    if (kind === 0 || kind === 1 || kind === 2) {
      const n = 2 + (h >> 3) % 3;
      for (let k = 0; k < n; k++) {
        const q = hash(h + k * 29), gx = x + 0.18 + (q % 64) / 100, gy = y + 0.18 + ((q >> 6) % 64) / 100;
        if (kind === 2 && (Math.abs(gy - y - 0.5) < 0.18 || Math.abs(gx - x - 0.5) < 0.18)) continue;  // keep shrubs off the path
        shrub(gx, gy, 2.6 + (q % 3), q);
      }
    } else if (kind === 4) {
      const p = toScreen(x + 0.35, y + 0.6);
      ctx.fillStyle = '#7a5235'; ctx.fillRect(p.x - 4, p.y - 3, 8, 1.6); ctx.fillRect(p.x - 4, p.y - 6, 8, 1.2);
      ctx.fillRect(p.x - 3.5, p.y - 1.4, 1, 1.6); ctx.fillRect(p.x + 2.5, p.y - 1.4, 1, 1.6);
      shrub(x + 0.68, y + 0.35, 4.2, h, true);
      const bn = toScreen(x + 0.2, y + 0.25); ctx.fillStyle = '#2f6b4a'; ctx.fillRect(bn.x - 1, bn.y - 3, 2, 3); ctx.fillStyle = '#244f38'; ctx.fillRect(bn.x - 1.1, bn.y - 3.3, 2.2, 0.5);
      const lp = toScreen(x + 0.85, y + 0.85); ctx.strokeStyle = '#2f3237'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(lp.x, lp.y); ctx.lineTo(lp.x, lp.y - 12); ctx.stroke(); ctx.fillStyle = '#f4f2ec'; ctx.beginPath(); ctx.arc(lp.x, lp.y - 12.5, 1.2, 0, 7); ctx.fill();
    } else if (kind === 8) {
      const br = toScreen(x + 0.7, y + 0.75); ctx.strokeStyle = '#7a7d84'; ctx.lineWidth = 0.4; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(br.x - 4 + k * 2.4, br.y - 1.2 + k * 1.2, 1.1, Math.PI, 0); ctx.stroke(); }
      shrub(x + 0.09, y + 0.5, 2.2, h + 2); shrub(x + 0.5, y + 0.09, 2.2, h + 4);
    } else if (kind === 12) {
      // swing frame, a slide with a ladder, a spring rider; a bench for the parents
      const sw = toScreen(x + 0.3, y + 0.3); ctx.strokeStyle = '#2e5a8a'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(sw.x - 6, sw.y + 1); ctx.lineTo(sw.x - 4, sw.y - 9); ctx.lineTo(sw.x + 4, sw.y - 13); ctx.lineTo(sw.x + 6, sw.y - 3); ctx.stroke();
      ctx.strokeStyle = '#3a3d42'; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.moveTo(sw.x - 1.5, sw.y - 10.4); ctx.lineTo(sw.x - 1.5, sw.y - 4); ctx.moveTo(sw.x + 1.5, sw.y - 11.8); ctx.lineTo(sw.x + 1.5, sw.y - 5); ctx.stroke(); ctx.fillStyle = '#d98b2a'; ctx.fillRect(sw.x - 2.2, sw.y - 4.6, 4.4, 0.8);
      const sl = toScreen(x + 0.7, y + 0.35); box(sl.x - 3, sl.y, 0.06, 0, 8, '#e0b13a'); ctx.fillStyle = '#c94a3c'; ctx.beginPath(); ctx.moveTo(sl.x - 1, sl.y - 8); ctx.lineTo(sl.x + 6, sl.y - 1); ctx.lineTo(sl.x + 7.5, sl.y - 1.8); ctx.lineTo(sl.x + 0.5, sl.y - 9); ctx.closePath(); ctx.fill();
      const sr = toScreen(x + 0.5, y + 0.75); ctx.strokeStyle = '#55585e'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(sr.x, sr.y); ctx.lineTo(sr.x, sr.y - 2); ctx.stroke(); ctx.fillStyle = '#3d9a5a'; ctx.beginPath(); ctx.ellipse(sr.x, sr.y - 3, 2, 1.3, 0, 0, 7); ctx.fill();
      shrub(x + 0.88, y + 0.12, 3, h + 5, true);
    } else if (kind === 15) {
      const n = 2 + (h >>> 7) % 2;
      for (let k = 0; k < n; k++) { const q = hash(h + k * 37); shrub(x + [0.28, 0.72, 0.4][k] + q % 10 / 100, y + [0.3, 0.5, 0.78][k] + (q >>> 5) % 10 / 100, 3.6 + q % 3 * 0.7, q, true); }
    } else if (kind === 14 && !lod) {
      if ((h >>> 11) & 1) { const sd = toScreen(x + 0.2, y + 0.2); box(sd.x, sd.y, 0.13, 0, 6, '#9a7350'); poly([[sd.x - 4.6, sd.y - 6], [sd.x, sd.y - 3.6], [sd.x + 4.6, sd.y - 6], [sd.x, sd.y - 9.6]], '#6a5a4c', INK, 0.3); }
      else shrub(x + 0.14, y + 0.14, 2.4, h);
    } else if (kind === 16) {
      ctx.strokeStyle = '#6f8a42'; ctx.lineWidth = 0.45; for (let k = 0; k < 9; k++) { const q = hash(h + k * 19), p = toScreen(x + 0.2 + q % 14 / 100, y + 0.4 + (q >>> 6) % 28 / 100); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + (q % 3 - 1) * 0.6, p.y - 4 - q % 2); ctx.stroke(); }
      shrub(x + 0.82, y + 0.24, 2.8, h + 3);
    } else if (kind === 3 && !lod) {
      shrub(x + 0.2, y + 0.2, 2.2, h); shrub(x + 0.8, y + 0.8, 2.2, h + 1);
    } else if (kind === 9 || kind === 11) {
      // weed clumps, and now and then a buddleia bush on the wasteland
      for (let k = 0; k < (kind === 9 ? 3 : 2); k++) { const q = hash(h + k * 41); shrub(x + 0.15 + (q % 70) / 100, y + 0.15 + ((q >> 6) % 70) / 100, 1.4 + (q % 2), q); }
      if (kind === 9 && h % 3 === 0) shrub(x + 0.8, y + 0.2, 3.2, h + 9);
    } else if (kind === 10) {
      // site cabin at the back, a pallet of bricks and a skip, and a hoarding with an orange band along the front
      const c3 = toScreen(x + 0.2, y + 0.25); box(c3.x, c3.y, 0.16, 0, 7, '#f4f2ec'); ctx.fillStyle = '#5a7f98'; ctx.fillRect(c3.x + 1, c3.y - 5.5, 3, 2);
      const c1 = toScreen(x + 0.3, y + 0.75); box(c1.x, c1.y, 0.12, 0, 3, '#b5523b');
      const c2 = toScreen(x + 0.72, y + 0.7); box(c2.x, c2.y, 0.14, 0, 3.4, '#e0b13a');
      const fence = (a, b) => { const A = toScreen(a[0], a[1]), B = toScreen(b[0], b[1]); poly([[A.x, A.y], [B.x, B.y], [B.x, B.y - 5], [A.x, A.y - 5]], '#e8e4da', 'rgba(60,60,60,0.5)', 0.3); ctx.fillStyle = '#d98b2a'; ctx.beginPath(); ctx.moveTo(A.x, A.y - 4.2); ctx.lineTo(B.x, B.y - 4.2); ctx.lineTo(B.x, B.y - 3.4); ctx.lineTo(A.x, A.y - 3.4); ctx.fill(); };
      fence([x + 0.98, y + 0.02], [x + 0.98, y + 0.98]); fence([x + 0.02, y + 0.98], [x + 0.6, y + 0.98]);
    } else if (kind === 7) {
      // parked cars in some bays, a pay machine and a blue P sign; a tree on the green strip
      for (let k = 0; k < 2; k++) {
        if (hash(h + k) % 4 === 0) continue;
        const row = k, gx = x + 0.5, gy = y + (row ? 0.82 : 0.18);
        car(gx, gy, { kind: 'car', axis: 'x', dir: row ? -1 : 1, col: CAR_PAINT[hash(h * 3 + k) % CAR_PAINT.length], model: hash(h + k * 9) % 3, seed: k });
      }
      const m = toScreen(x + 0.96, y + 0.5); ctx.fillStyle = '#3a3d42'; ctx.fillRect(m.x - 0.7, m.y - 4, 1.4, 4); ctx.fillStyle = '#7fa2b6'; ctx.fillRect(m.x - 0.5, m.y - 3.6, 1, 0.8);
      const sg = toScreen(x + 0.06, y + 0.5); ctx.strokeStyle = '#55585e'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(sg.x, sg.y); ctx.lineTo(sg.x, sg.y - 9); ctx.stroke();
      ctx.fillStyle = '#1f5fa8'; ctx.fillRect(sg.x - 2, sg.y - 13, 4, 4); ctx.fillStyle = '#fff'; ctx.font = 'bold 3.4px sans-serif'; ctx.fillText('P', sg.x - 1.1, sg.y - 9.8);
    }
  }
}
function shrub(gx, gy, r, seed, trunk = false) {
  const p = toScreen(gx, gy);
  if (trunk) { ctx.fillStyle = '#6b4a2b'; ctx.fillRect(p.x - 0.7, p.y - 7, 1.4, 7); }
  const y = trunk ? p.y - 9 : p.y - r * 0.6;
  ctx.fillStyle = 'rgba(20,40,20,0.2)'; ctx.beginPath(); ctx.ellipse(p.x + 1, p.y + 0.5, r, r * 0.45, 0, 0, 7); ctx.fill();
  // leafy, in layers like the trees (no branches showing on a low bush)
  crown(p.x, y, r * 1.15, r, ['#3f7a34', '#4a8a3c', '#567f36', '#3b6e3a'][seed % 4], seed, { branches: trunk ? 3 : 0, trunkTop: p.y - 7, bark: '#6b4a2b' });
}

// ---------- the raised Monopoly frame ----------
function drawFrame() {
  const a = -M, b = GRID + M;
  // inner walls of the tray, visible along the north and west edges
  for (let i = 0; i < GRID; i++) {
    const zn = wet(i, 0) ? -WD : 0, zw = wet(0, i) ? -WD : 0;
    poly([at(i, 0, RIM), at(i + 1, 0, RIM), at(i + 1, 0, zn), at(i, 0, zn)], wet(i, 0) ? '#b3a383' : '#d2c09a', null);
    poly([at(0, i, RIM), at(0, i + 1, RIM), at(0, i + 1, zw), at(0, i, zw)], wet(0, i) ? '#c7b898' : '#e0cfa9', null);
  }
  planeZ(RIM, () => {
    const frame = new Path2D(); frame.rect(a, a, b - a, b - a); frame.rect(0, 0, GRID, GRID);
    ctx.fillStyle = '#f5edd5'; ctx.fill(frame, 'evenodd');
    ctx.fillStyle = noise(); ctx.fill(frame, 'evenodd');
    ctx.lineWidth = 0.05; ctx.strokeStyle = INK; ctx.strokeRect(a, a, b - a, b - a); ctx.strokeRect(0, 0, GRID, GRID);
    // property spaces, going round the board from START like the real game
    const seg = GRID / 8, ST = mapInfo().streets;
    let n = 0;
    const space = (x, y, w, h, rot) => {
      const name = ST[n % ST.length].toUpperCase(), band = BANDS[Math.floor(n / 4) % BANDS.length];
      const price = Math.round((60 + n * 11) / 20) * 20; n++;
      ctx.strokeStyle = INK; ctx.lineWidth = 0.035; ctx.strokeRect(x, y, w, h);
      ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.rotate(rot);
      const L = Math.max(w, h), D = Math.min(w, h), BH = 0.46, pad = 0.16;
      // colour band on the inner side (towards the city), name in the middle, price at the outer edge
      ctx.fillStyle = band; ctx.fillRect(-L / 2, -D / 2, L, BH);
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(-L / 2, -D / 2, L, BH * 0.35);
      ctx.strokeRect(-L / 2, -D / 2, L, BH);
      const top = -D / 2 + BH + 0.08, bottom = D / 2 - 0.44;
      drawText(name, 0, (top + bottom) / 2, L - pad * 2, bottom - top, 0.44);
      drawText(`€${price}`, 0, D / 2 - 0.24, L - pad * 2, 0.26, 0.26, '#6b5a4c');
      ctx.restore();
    };
    for (let i = 0; i < 8; i++) space(GRID - (i + 1) * seg, GRID, seg, M, 0);           // south (from START, westwards)
    for (let i = 0; i < 8; i++) space(-M, GRID - (i + 1) * seg, M, seg, Math.PI / 2);   // west
    for (let i = 0; i < 8; i++) space(i * seg, -M, seg, M, Math.PI);                     // north
    for (let i = 0; i < 8; i++) space(GRID, i * seg, M, seg, -Math.PI / 2);             // east
    const corner = (x, y, label, col, rot) => {
      ctx.fillStyle = col; ctx.fillRect(x, y, M, M);
      ctx.fillStyle = noise(); ctx.fillRect(x, y, M, M);
      ctx.strokeStyle = INK; ctx.lineWidth = 0.035; ctx.strokeRect(x, y, M, M);
      ctx.save(); ctx.translate(x + M / 2, y + M / 2); ctx.rotate(rot);
      drawText(label.toUpperCase(), 0, 0, M * 1.12, M * 0.62, 0.5);
      ctx.restore();
    };
    const C = mapInfo().corners;
    corner(a, a, C[0], '#cfe8d0', Math.PI * 0.75);
    corner(GRID, a, C[1], '#f6d6d6', -Math.PI * 0.75);
    corner(GRID, GRID, C[2], '#f9e6a8', -Math.PI / 4);
    corner(a, GRID, C[3], '#cfe0f2', Math.PI / 4);
  });
  // crisp top edge of the tray walls
  ctx.strokeStyle = INK; ctx.lineWidth = 1;
  ctx.beginPath(); const p0 = at(GRID, 0, RIM), p1 = at(0, 0, RIM), p2 = at(0, GRID, RIM);
  ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
}

// ---------- sun shadows (direction follows the time of day) ----------
const SHADOW = {
  mountain: [0.98, 80], hospital: [0.6, 44], police: [0.62, 28], library: [0.66, 32], bank: [0.68, 44], prison: [0.9, 24], plaza: [0, 0], billboard: [0.3, 40], monument: [0.34, 32], crane: [0.42, 64], containers: [0.6, 18], kiosk: [0.34, 12], flag: [0.04, 46], handje: [0.3, 18], comic: [0.5, 46], bikerack: [0, 0], apt: [0.7, 44], office: [0.6, 90], villa: [0.5, 18], industry: [0.85, 18], flat: [0.72, 85], row: [0.6, 38], gable: [0.55, 42], brown: [0.62, 41], solar: [0.62, 14], lamp: [0.08, 50], factory: [0.72, 28], shop: [0.6, 22],
  workshop: [0.66, 26], wind: [0.06, 62], warehouse: [0.8, 36], sky: [0.68, 112], lofts: [0.66, 88], station: [0.86, 38],
  cathedral: [0.6, 80], plant: [0.76, 52], castle: [0.72, 36], guild: [0.75, 40], mas: [0.56, 90], atomium: [0.4, 70],
  statue: [0.4, 14], palace: [0.86, 28], tower: [0.35, 100], arch: [0.6, 40], berlaymont: [0.6, 56], park: [0, 0],
};
function hull(pts) {
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function sunVector() {
  const hr = S.hour + (S._frac || 0);
  const t = Math.max(0, Math.min(1, (hr - 6) / 14));
  return [-0.15 - t * 0.85, 0.3 - Math.sin(t * Math.PI) * 0.12];
}
function drawShadows(night) {
  const day = 1 - night;
  if (day < 0.05) return;
  const [vx, vy] = sunVector();
  const key = Math.round(vx * 600) + '|' + Math.round(vy * 600) + '|' + S.map + worldGen + '|' + cityRev();
  if (shadowMem.key !== key) Object.assign(shadowMem, { key }, shadowPaths(vx, vy));
  ctx.fillStyle = `rgba(24,34,58,${0.24 * day})`; ctx.fill(shadowMem.path, 'nonzero');
  ctx.fillStyle = `rgba(24,34,58,${0.2 * day})`; ctx.fill(shadowMem.tp);
}
const shadowMem = { key: '' };
function cityRev() {
  let h = groundRev();
  for (const b of buildingsList()) h = Math.imul(h ^ (b.i * 31 + (b.size || 1) + b.type.length * 7 + b.type.charCodeAt(b.type.length - 1)), 0x9e3779b1) >>> 0;
  return h;
}
function shadowPaths(vx, vy) {
  const path = new Path2D();
  for (const b of buildingsList()) {
    const [f, h] = SHADOW[BUILDINGS[b.type].style] || [0.6, 30];
    if (!h) continue;
    const k = b.size || 1, p = toScreen(b.x + k / 2, b.y + k / 2), fx = HW * Math.max(f, 0.12) * k, fy = HH * Math.max(f, 0.12) * k, ox = vx * h * TALL * k, oy = vy * h * TALL * k;
    const d = [[p.x, p.y - fy], [p.x + fx, p.y], [p.x, p.y + fy], [p.x - fx, p.y]];
    const hl = hull(d.concat(d.map(([x, y]) => [x + ox, y + oy])));
    path.moveTo(hl[0][0], hl[0][1]); for (let i = 1; i < hl.length; i++) path.lineTo(hl[i][0], hl[i][1]); path.closePath();
  }
  // trees
  const tp = new Path2D();
  const treeShadow = (gx, gy) => { const p = toScreen(gx, gy); tp.moveTo(p.x + vx * 16 + 8, p.y + vy * 16); tp.ellipse(p.x + vx * 16, p.y + vy * 16, 8, 4, 0, 0, Math.PI * 2); };
  for (const i of S.trees) if (!S.tiles[i]) treeShadow(i % GRID + 0.5, Math.floor(i / GRID) + 0.5);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (isPark(x, y) && parkKind(x, y) === 'tree') { treeShadow(x + 0.3, y + 0.3); treeShadow(x + 0.35, y + 0.35); if (hash(x * 7 + y * 131) % 4 === 0) treeShadow(x + 0.75, y + 0.72); }
  return { path, tp };
}

function drawCoverage() {
  if (!ui.tool || !(ui.tool === 'lamp' || ui.showCoverage)) return;
  plane(() => {
    ctx.fillStyle = 'rgba(63,182,168,0.22)';
    D.covered.forEach((i) => ctx.fillRect(i % GRID, Math.floor(i / GRID), 1, 1));
  });
}

// ---------- render caches ----------
// Things that do not move are drawn once into offscreen canvases at the current zoom and copied
// every frame: the board in three ground layers, and every building in a texture atlas. The camera
// translation is snapped to whole device pixels so copies land exactly where the drawing would.
// Anything that reads the clock (tNow) or dice (Math.random) while being baked is animated and
// stays live; clocks that show the game hour (hourNow) are rebaked when the hour changes.
let TX = 0, TY = 0, SC = 1, prevSC = 0;  // current device transform: x' = SC * x + TX
let bakeT = null;                        // set while a picture is baked: records what makes it change
function tNow() { if (bakeT) bakeT.dyn = true; return time; }
function hourNow() { if (bakeT) bakeT.hour = true; return S.hour; }
let worldGen = 0;                        // bumped when the world is rebuilt or fonts arrive
export const invalidateCaches = () => { worldGen++; };
if (document.fonts) { document.fonts.ready.then(invalidateCaches); document.fonts.addEventListener?.('loadingdone', invalidateCaches); }

// draw a cached canvas region 1:1 onto device pixels
function blitAt(c, src, sx, sy, w, h, dx, dy) {
  const m = c.getTransform();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(src, sx, sy, w, h, dx, dy, w, h);
  c.setTransform(m);
}

// Bounds of everything drawn on a context, in device pixels (so baked pictures can be cropped tight).
// Unknown shapes (Path2D) make the bounds unusable, and that picture then stays live.
function boundsTracker(g) {
  const B = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, bad: false };
  let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
  let m = null;
  const T = () => (m = g.getTransform());
  const pt = (x, y) => {
    const X = m.a * x + m.c * y + m.e, Y = m.b * x + m.d * y + m.f;
    if (X < px0) px0 = X; if (X > px1) px1 = X; if (Y < py0) py0 = Y; if (Y > py1) py1 = Y;
  };
  const box = (x0, y0, x1, y1) => { pt(x0, y0); pt(x1, y0); pt(x1, y1); pt(x0, y1); };
  const commit = (pad) => {
    if (px0 > px1) return;
    B.x0 = Math.min(B.x0, px0 - pad); B.y0 = Math.min(B.y0, py0 - pad); B.x1 = Math.max(B.x1, px1 + pad); B.y1 = Math.max(B.y1, py1 + pad);
  };
  const scale = () => Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
  const strokePad = () => g.lineWidth * scale() * (g.lineJoin === 'miter' ? 5 : 0.5) + 1;
  const wrap = (name, fn) => { const orig = g[name]; g[name] = function (...a) { fn(...a); return orig.apply(g, a); }; };
  wrap('beginPath', () => { px0 = py0 = Infinity; px1 = py1 = -Infinity; });
  wrap('moveTo', (x, y) => { T(); pt(x, y); });
  wrap('lineTo', (x, y) => { T(); pt(x, y); });
  wrap('quadraticCurveTo', (a, b, x, y) => { T(); pt(a, b); pt(x, y); });
  wrap('bezierCurveTo', (a, b, c, d, x, y) => { T(); pt(a, b); pt(c, d); pt(x, y); });
  wrap('arcTo', (a, b, c, d) => { T(); pt(a, b); pt(c, d); });
  wrap('arc', (x, y, r) => { T(); box(x - r, y - r, x + r, y + r); });
  wrap('ellipse', (x, y, rx, ry) => { T(); const r = Math.max(rx, ry); box(x - r, y - r, x + r, y + r); });
  wrap('rect', (x, y, w, h) => { T(); box(x, y, x + w, y + h); });
  wrap('roundRect', (x, y, w, h) => { T(); box(x, y, x + w, y + h); });
  const paint = (stroke) => (p) => {
    if (p && typeof p === 'object') { B.bad = true; return; }   // Path2D
    T(); commit(stroke ? strokePad() : 1);
  };
  wrap('fill', paint(false));
  wrap('stroke', paint(true));
  const rectPaint = (stroke) => (x, y, w, h) => {
    const s0 = [px0, py0, px1, py1]; px0 = py0 = Infinity; px1 = py1 = -Infinity;
    T(); box(x, y, x + w, y + h); commit(stroke ? strokePad() : 1);
    [px0, py0, px1, py1] = s0;
  };
  wrap('fillRect', rectPaint(false));
  wrap('strokeRect', rectPaint(true));
  wrap('drawImage', (img, ...a) => {
    const [x, y, w, h] = a.length >= 8 ? a.slice(4) : a.length >= 4 ? a : [a[0], a[1], img.width, img.height];
    const c = a.length < 8 && img.crop;    // pictures that know which part of them is painted
    if (c) rectPaint(false)(x + c.x0 / img.width * w, y + c.y0 / img.height * h, (c.x1 - c.x0) / img.width * w, (c.y1 - c.y0) / img.height * h);
    else rectPaint(false)(x, y, w, h);
  });
  const text = (stroke) => (t, x, y) => {
    const tm = g.measureText(t);
    rectPaint(stroke)(x - tm.actualBoundingBoxLeft - 2, y - tm.actualBoundingBoxAscent - 2, tm.actualBoundingBoxLeft + tm.actualBoundingBoxRight + 4, tm.actualBoundingBoxAscent + tm.actualBoundingBoxDescent + 4);
  };
  wrap('fillText', text(false));
  wrap('strokeText', text(true));
  g.bounds = B;
  g.resetBounds = () => { B.x0 = B.y0 = Infinity; B.x1 = B.y1 = -Infinity; B.bad = false; px0 = py0 = Infinity; px1 = py1 = -Infinity; };
  return g;
}

// texture atlas: a few big canvases, filled shelf by shelf; cleared when the zoom changes or it runs full
const ATLAS = 2048, MAX_PAGES = 6, SCR_MAX = 2048;
const atlas = { pages: [], scale: 0, full: false, resetAt: -9 };
// baking costs time: spread it over frames (what misses the budget is drawn live once more), so zooming never stalls
// Baking a picture costs about as much as drawing it live once, so after a reset (new city, zoom, quality change)
// the first seconds bake a lot per frame: a slow TV is then fast after a short warm-up instead of drawing
// everything live for minutes. Later only the odd new picture is baked, a little per frame.
const BAKE_MS = 8, BAKE_WARM_MS = 120;
let standMs = BAKE_MS;   // time per frame for replacing stand-ins: a third of the frame, so a slow device is not kept waiting for them
let bakeWait = 0;   // stand-ins still waiting for a fresh picture
let bakeMiss = 0, bakeHeavy = false;   // many pictures waiting (dusk, a new hour): bake with the warm-up budget too
let bakeSpent = 0;
const bakes = new Map();                 // item id -> baked record
// While the zoom changes, the pictures of the last resting zoom are shown scaled instead of drawing the whole city live
// every frame. Once the zoom rests they stay on as stand-ins and are replaced by sharp ones, a few per frame.
let oldBakes = null, oldPages = null, zoomAt = -9;
const zoomBusy = () => SC !== prevSC || time - zoomAt < 0.12;
function dropOld() { if (oldPages) for (const p of oldPages) p.cv.width = p.cv.height = 0; oldBakes = oldPages = null; }
function atlasReset(scale) {
  if (Q.level > 0 && atlas.scale && atlas.scale !== scale && bakes.size) {
    dropOld(); oldBakes = new Map(bakes); oldPages = atlas.pages; atlas.pages = [];
  }
  for (const p of atlas.pages) { p.g.setTransform(1, 0, 0, 1, 0, 0); p.g.clearRect(0, 0, ATLAS, ATLAS); p.x = p.y = p.rowH = 0; }
  atlas.scale = scale; atlas.full = false; atlas.resetAt = time; bakes.clear();
}
function atlasAlloc(w, h) {
  if (w > ATLAS || h > ATLAS) return null;
  for (let i = 0; ; i++) {
    let p = atlas.pages[i];
    if (!p) {
      if (i >= MAX_PAGES) { atlas.full = true; return null; }
      const c = document.createElement('canvas'); c.width = c.height = ATLAS;
      p = { cv: c, g: c.getContext('2d'), x: 0, y: 0, rowH: 0 };
      atlas.pages.push(p);
    }
    if (p.x + w > ATLAS) { p.y += p.rowH + 1; p.x = 0; p.rowH = 0; }
    if (p.y + h > ATLAS) continue;
    const r = { p, x: p.x, y: p.y };
    p.x += w + 1; p.rowH = Math.max(p.rowH, h);
    return r;
  }
}
let scr = null;
function scratch(w, h) {
  if (!scr) scr = boundsTracker(document.createElement('canvas').getContext('2d'));
  const c = scr.canvas;
  if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
  scr.setTransform(1, 0, 0, 1, 0, 0); scr.globalCompositeOperation = 'source-over'; scr.globalAlpha = 1;
  scr.clearRect(0, 0, w, h); scr.resetBounds();
  return scr;
}
// draw fn into the scratch canvas (world coordinates, current zoom) and copy the result into the atlas
function bakeRun(fn, box, asGhost) { 
  const [hw, up, dn, px, py] = box;
  const bw = Math.ceil(2 * hw * SC) + 4, bh = Math.ceil((up + dn) * SC) + 4;
  const OX = Math.round(-(px - hw) * SC) + 2, OY = Math.round(-(py - up) * SC) + 2;
  const g = scratch(bw, bh);
  g.setTransform(SC, 0, 0, SC, OX, OY);
  if (asGhost) g.globalCompositeOperation = 'destination-out';
  const main = ctx, n0 = lights.length, rnd = Math.random, wasGhost = ghost;
  const T = { dyn: false, hour: false };
  ctx = g; bakeT = T; ghost = asGhost; swayOff = true;
  Math.random = function () { T.dyn = true; return rnd(); };
  const push0 = particles.push;
  particles.push = () => 0;               // a bake must not spawn smoke (animated buildings are drawn live anyway)
  try { fn(); } finally { ctx = main; bakeT = null; ghost = wasGhost; swayOff = false; Math.random = rnd; particles.push = push0; }
  const L = lights.splice(n0);
  const B = g.bounds;
  const rec = { dyn: T.dyn, hour: T.hour, lights: L, w: 0, h: 0 };
  if (T.dyn) return rec;
  if (B.bad || B.x0 < 0 || B.y0 < 0 || B.x1 > bw || B.y1 > bh) { rec.dyn = true; return rec; }   // can't crop it safely
  if (B.x0 >= B.x1) return rec;           // drew nothing
  const x0 = Math.floor(B.x0), y0 = Math.floor(B.y0), w = Math.ceil(B.x1) - x0, h = Math.ceil(B.y1) - y0;
  const a = atlasAlloc(w, h);
  if (!a) { rec.dyn = true; rec.full = true; return rec; }
  a.p.g.drawImage(g.canvas, x0, y0, w, h, a.x, a.y, w, h);
  Object.assign(rec, { s: SC, page: a.p.cv, ax: a.x, ay: a.y, w, h, dx: x0 - OX, dy: y0 - OY });
  return rec;
}
// returns the baked record for an item (or null when it has to be drawn live this frame)
function baked(it, nightOn) {
  const bk = it.bake;
  if (Q.level === 0 ? SC !== prevSC : zoomBusy()) {   // zooming: don't bake pictures that are stale next frame
    const r = Q.level > 0 ? bakes.get(bk.id) || oldBakes?.get(bk.id) : null;
    return r && !r.dyn && r.state === bk.state ? r : null;
  }
  if (atlas.scale !== SC) atlasReset(SC);
  let rec = bakes.get(bk.id);
  // a picture made by day has no lit windows: after dark it is made again (and shown as it is until its turn comes)
  const dark = it.occ && nightOn ? (nightFactor(S.hour) > 0.2 ? 2 : 1) : 0;
  const same = rec && rec.key === bk.key && (rec.hour == null || rec.hour === S.hour);
  // the stand-in while a picture waits for its turn: the same thing at the last zoom, or as it looked an hour ago
  let stand = rec && !rec.dyn && rec.state === bk.state ? rec : null;
  if (!rec && oldBakes) { const o = oldBakes.get(bk.id); if (o && !o.dyn && o.state === bk.state) stand = o; }
  if (same && (rec.dyn || rec.dark >= dark)) return rec.dyn ? null : rec;
  if (atlas.full) {
    // panned around at a close zoom until the atlas ran full: start over (at most every few seconds) with what is in view
    if (time - atlas.resetAt < 3) return null;
    atlasReset(SC);
  }
  if (stand) { if (bakeSpent > standMs) { bakeWait++; return stand; } }
  else if (bakeSpent > (bakeHeavy || time - atlas.resetAt < 12 ? BAKE_WARM_MS : BAKE_MS)) { bakeMiss++; return null; }
  const t0 = performance.now();
  const k = bk.k, box = [HW * k + 60, 260 * k + 80, HH * k + 40, bk.x, bk.y];
  if (2 * box[0] * SC > SCR_MAX || (box[1] + box[2]) * SC > SCR_MAX) { bakes.set(bk.id, { key: bk.key, state: bk.state, dyn: true, hour: null }); return null; }
  rec = bakeRun(bk.body, box, false);
  rec.key = bk.key; rec.state = bk.state; rec.hour = rec.hour ? S.hour : null; rec.dark = dark;
  if (!rec.dyn && nightOn && it.occ) {
    // the same picture drawn into the night light layer: erases what it hides and adds its own lit windows
    const n = lights.length; let pushed = false;
    const gh = bakeRun(() => { bk.body(); pushed = lights.length > n; }, box, true);
    if (gh.dyn) rec.dyn = true;
    else if (pushed && gh.w) rec.ghost = gh;
    if (gh.full) rec.full = true;
  }
  bakeSpent += performance.now() - t0;
  if (rec.full) { bakes.delete(bk.id); return null; }
  bakes.set(bk.id, rec);
  return rec.dyn ? null : rec;
}
// Copies happen in device space; the world transform is put back only when live drawing needs it.
const devOn = new Set();
function devSpace(c) { if (!devOn.has(c)) { c.setTransform(1, 0, 0, 1, 0, 0); devOn.add(c); } }
function worldSpace(c) { if (devOn.delete(c)) c.setTransform(SC, 0, 0, SC, TX, TY); }
function swayBlit(c, r, bk) {
  if (!r.w) return;
  const [dx, h] = bk.sway();
  if (!Q.sway || Math.abs(dx) * SC < 0.05) return blitRec(c, r);
  devSpace(c);
  const q = SC / r.s, k = -dx / h, by = TY + bk.y * SC;          // x' = x + k (y - foot): the foot stays, the crown moves dx
  c.setTransform(1, 0, k, 1, -k * by, 0);
  c.drawImage(r.page, r.ax, r.ay, r.w, r.h, TX + r.dx * q, TY + r.dy * q, r.w * q, r.h * q);
  c.setTransform(1, 0, 0, 1, 0, 0);
}
// static things (trees, lamps, wires, shelters, signs): baked like the buildings; key = what the picture depends on
let DKEY = '', DSTATE = '';
function still(it, id, sway) {
  const p = toScreen(it.gx, it.gy);
  it.bake = { id, k: 1, x: p.x, y: p.y, body: it.fn, key: DKEY, state: DSTATE, sway };
  return it;
}
// Atlas pictures are copied in whichever space the canvas is in: switching the transform for every picture (thousands per
// frame) was the biggest single cost on TVs. In world space the destination maps back onto the same device pixels.
const blitRec = (c, r) => {
  if (!r.w) return;
  if (devOn.has(c)) { const q = SC / r.s; c.drawImage(r.page, r.ax, r.ay, r.w, r.h, TX + r.dx * q, TY + r.dy * q, r.w * q, r.h * q); }
  else { const k = 1 / r.s; c.drawImage(r.page, r.ax, r.ay, r.w, r.h, r.dx * k, r.dy * k, r.w * k, r.h * k); }
};

// fingerprint of everything the ground layers show (lots in use, trees, terrain)
function groundRev() {
  let h = 0;
  const T = S.tiles;
  for (let i = 0; i < T.length; i++) if (T[i]) h = Math.imul(h ^ (i + 1), 0x9e3779b1) >>> 0;
  for (const i of S.trees) h = Math.imul(h ^ (i + 7919), 0x85ebca6b) >>> 0;
  for (let i = 0; i < terrain.length; i++) h = (h * 31 + terrain[i]) >>> 0;
  return h;
}
// ground layers: 0 = table + water, 1 = quays, land, lot decor, parks, 2 = the raised frame
const ground = { key: '', ox0: 0, oy0: 0, w: 0, h: 0, cvs: [] };
const GROUND_PAD = 256;                  // extra device pixels around the view so small pans need no redraw
function groundLayers() {
  const a = -M, b = GRID + M, P = 120;
  const bx0 = Math.floor((toScreen(a, b).x - P) * SC), bx1 = Math.ceil((toScreen(b, a).x + P) * SC);
  const by0 = Math.floor((toScreen(a, a).y - RIM - P) * SC), by1 = Math.ceil((toScreen(b, b).y + SLAB + P) * SC);
  // visible part of the board, relative to the board origin (device pixels)
  const vx0 = Math.max(bx0, -TX), vy0 = Math.max(by0, -TY), vx1 = Math.min(bx1, cv.width - TX), vy1 = Math.min(by1, cv.height - TY);
  if (vx0 >= vx1 || vy0 >= vy1) return null;
  const look = `${S.map}|${worldGen}|${groundRev()}|${ui.tool ? 1 : 0}`, key = SC + '|' + look;
  const G = ground;
  if (G.key === key && vx0 >= G.ox0 && vy0 >= G.oy0 && vx1 <= G.ox0 + G.w && vy1 <= G.oy0 + G.h) return G;
  if (Q.level === 0) { if (SC !== prevSC) return null; }   // zooming: draw directly until the zoom settles
  else if (zoomBusy() && G.look === look) {
    // zooming: the layers of the last resting zoom, scaled, as long as they reach the edges of the view
    const q = SC / G.sc, e = 1;
    if (q < 2.5 && vx0 >= G.ox0 * q - e && vy0 >= G.oy0 * q - e && vx1 <= (G.ox0 + G.w) * q + e && vy1 <= (G.oy0 + G.h) * q + e) return G;
  }
  const ox0 = Math.max(bx0, vx0 - GROUND_PAD), oy0 = Math.max(by0, vy0 - GROUND_PAD);
  const w = Math.min(bx1, vx1 + GROUND_PAD) - ox0, h = Math.min(by1, vy1 + GROUND_PAD) - oy0;
  const main = ctx, steps = [() => { drawTable(); drawGround('base'); }, () => { drawGround('rest'); drawLotDecor(); drawParks(); parkFence(); }, drawFrame];
  try {
    steps.forEach((fn, i) => {
      let c = G.cvs[i];
      if (!c) c = G.cvs[i] = document.createElement('canvas').getContext('2d');
      if (c.canvas.width !== w || c.canvas.height !== h) { c.canvas.width = w; c.canvas.height = h; } else { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h); }
      c.setTransform(SC, 0, 0, SC, -ox0, -oy0);
      ctx = c; fn();
    });
  } finally { ctx = main; }
  Object.assign(G, { key, look, sc: SC, ox0, oy0, w, h });
  return G;
}
const blitGround = (G, i) => {
  if (G.sc === SC) return blitAt(ctx, G.cvs[i].canvas, 0, 0, G.w, G.h, TX + G.ox0, TY + G.oy0);
  const k = 1 / G.sc; ctx.drawImage(G.cvs[i].canvas, 0, 0, G.w, G.h, G.ox0 * k, G.oy0 * k, G.w * k, G.h * k);
};

// ---------- objects (depth sorted) ----------
// Lighter settings: a car, bus or truck is drawn once per look (kind, model, colour, heading in 16 steps, slope and
// lean rounded) into a small picture, and after that only copied. A vehicle that looks the same as a moment ago costs
// one copy instead of dozens of faces. Daytime only (headlights at night need the live drawing); wheels stand still.
const vsprites = new Map();
let vspriteSC = 0;
const vr = (v, k) => Math.round((v || 0) * k) / k;
function vehicleSprite(gx, gy, t, draw) {
  if (vspriteSC !== SC) { vsprites.clear(); vspriteSC = SC; }
  const D = t.drive, st = Math.PI / 12, ang = (x, y) => Math.round(Math.atan2(y, x) / st) * st, h1 = D && ang(D.bx, D.by), m1 = D && Math.hypot(D.bx, D.by), h2 = D && ang(D.vx, D.vy), m2 = D && vr(Math.hypot(D.vx, D.vy), 4);
  const q = D ? { bx: vr(Math.cos(h1) * m1, 100), by: vr(Math.sin(h1) * m1, 100), vx: vr(Math.cos(h2) * m2, 100), vy: vr(Math.sin(h2) * m2, 100), slope: vr(D.slope, 1), lean: vr(D.lean, 1) } : null;
  const key = t.kind + '|' + (t.model ?? '') + '|' + t.col + '|' + t.dir + '|' + t.axis + '|' + (q ? q.bx + ',' + q.by + ',' + q.vx + ',' + q.vy + ',' + q.slope + ',' + q.lean : '') + '|' + lod + '|' + (t.siren ? 1 : 0);
  let sp = vsprites.get(key);
  const p = toScreen(gx, gy);
  if (!sp) {
    if (vsprites.size > 600) vsprites.clear();
    const R = 46, n = Math.ceil(R * 2 * SC), c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d'), main = ctx, keepD = t.drive, nl = lights.length;
    g.setTransform(SC, 0, 0, SC, n / 2 - p.x * SC, n / 2 - p.y * SC);
    ctx = g; if (q) t.drive = q;
    try { draw(); } finally { ctx = main; t.drive = keepD; lights.length = nl; }
    sp = { c, R }; vsprites.set(key, sp);
  }
  ctx.drawImage(sp.c, p.x - sp.R, p.y - sp.R, sp.R * 2, sp.R * 2);
}
function drawObjects() {
  const items = [];
  const nfH = nightFactor(S.hour), nightOn = nightFactor(S.hour + (S._frac || 0)) > 0.02;
  // what still pictures show of the time: lit after dark or not (the bodies only test for that)
  const gkey = `${nfH > 0.2}|${nfH < 0.3}|${nightOn}|${S.map}|${worldGen}`;
  DKEY = gkey; DSTATE = `${S.map}|${worldGen}`; bakeSpent = 0; bakeHeavy = bakeMiss > 30; bakeMiss = 0;
  if (oldBakes && !bakeWait && !zoomBusy() && atlas.scale === SC) dropOld();
  bakeWait = 0;
  for (const b of buildingsList()) {
    const k = b.size || 1, it = { d: b.x + b.y + k, gx: b.x + k / 2, gy: b.y + k / 2, occ: true, bi: b.i, k, fn: () => drawBuilding(b) };
    // a building that is still popping up is drawn live; afterwards its body comes from the atlas
    if (buildingAge(b) >= POP_T) {
      const p = toScreen(b.x + k / 2, b.y + k / 2);
      it.bake = { id: b.i, k, x: p.x, y: p.y, body: () => drawBuildingBody(b), live: () => { drawLive(b); drawBadges(b); },
      };
      it.bake.state = `${S.map}|${worldGen}|${b.type}|${b.id}|${k}|${efficiency(b) > 0}|${ui.selected === b.i}|${!!b.incident}|${!!b.damaged}|${b.v || 0}`;
      it.bake.key = gkey + it.bake.state;
    }
    items.push(it);
  }
  lifeItems(items, nightOn);
  stepOutposts(frameDt);
  for (const o of outposts) items.push({ d: o.m.x + o.m.y + o.m.k + 0.01, gx: o.m.x + o.m.k / 2, gy: o.m.y + o.m.k / 2, fn: () => drawOutpost(o) });
  for (const m of mountainBlocks()) {
    const p = toScreen(m.x + m.k / 2, m.y + m.k / 2);
    items.push({ d: m.x + m.y + m.k, gx: m.x + m.k / 2, gy: m.y + m.k / 2, occ: m.hf > 0.5, fn: () => drawMountain(m),
      bake: { id: 'm' + (m.x + m.y * GRID), k: m.k, x: p.x, y: p.y, body: () => drawMountain(m), key: gkey, state: DSTATE } });
  }
  for (const w of wrecks) { const k = w.b.size || 1; items.push({ d: w.b.x + w.b.y + k, gx: w.b.x + k / 2, gy: w.b.y + k / 2, fn: () => drawWreck(w) }); }
  for (const i of S.rubble || []) { const x = i % GRID, y = Math.floor(i / GRID); items.push({ d: x + y + 0.7, gx: x + 0.5, gy: y + 0.5, fn: () => drawRubble(i) }); }
  for (const i of S.trees) { const x = i % GRID, y = Math.floor(i / GRID); if (!S.tiles[i]) items.push(still({ d: x + y + 1, gx: x + 0.5, gy: y + 0.5, fn: () => tree(x + 0.5, y + 0.5, i) }, 't' + i, () => treeSway(i))); }
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!isPark(x, y)) continue;
    const h = hash(x * 7 + y * 131), pk = parkKind(x, y);
    if (pk === 'tree') items.push(still({ d: x + y + 0.6, gx: x + 0.3, gy: y + 0.3, occ: true, fn: () => parkTree(x + 0.3, y + 0.3, h) }, 'pa' + x + ',' + y, () => parkTreeSway(h)));
    if (pk === 'tree' && h % 4 === 0) items.push(still({ d: x + y + 1.47, gx: x + 0.75, gy: y + 0.72, occ: true, fn: () => parkTree(x + 0.75, y + 0.72, h >> 3) }, 'pb' + x + ',' + y, () => parkTreeSway(h >> 3)));
    if (pk === 'pond' && h % 2) items.push(still({ d: x + y + 1.05, gx: x + 0.85, gy: y + 0.2, fn: () => parkTree(x + 0.85, y + 0.2, 4) }, 'pc' + x + ',' + y, () => parkTreeSway(4)));
    if (pk === 'bench') items.push(still({ d: x + y + 1, gx: x + 0.5, gy: y + 0.5, fn: () => parkBench(x, y) }, 'pd' + x + ',' + y));
    if (pk === 'field') fieldItems(items, x, y, h);
  }
  if (mapInfo().farm) { coveredBridges(items); farmSigns(items); }
  else if (isBelgian()) cityExtras(items);
  // traffic and boats move with the game speed buttons (paused = everything stands still)
  const dt = frameDt * sim.speed;
  const farmMap = mapInfo().farm;
  for (const t of taxis) {
    stepTraffic(t, dt);
    if (t.kind === 'tram') {
      // smooth arc through corners: two articulated sections, each following the curve
      const front = curvePose(t, t.t + 0.24, 0.2), rear = curvePose(t, t.t - 0.24, 0.2);
      const mid = curvePose(t, t.t, 0.2);
      items.push({ d: mid.gx + mid.gy, gx: mid.gx, gy: mid.gy, occ: true, fn: () => lifted(mid.gx, mid.gy, () => tramCurved(front, rear, t)) });
      continue;
    }
    const { gx, gy } = drivePose(t, t.lane || 0.2, dt);
    if (farmMap && insideCoveredBridge(t, gx, gy)) continue;
    const vfn = () => (VEHICLES[t.kind] || car)(gx, gy, t);
    items.push({ d: gx + gy, gx, gy, occ: t.kind === 'bus' || t.kind === 'truck' || t.kind === 'fire' || t.kind === 'tank', fn: () => lifted(gx, gy, () => (Q.level < 2 && !nightOn && !CITIZEN[t.kind] && !FOOT[t.kind] ? vehicleSprite(gx, gy, t, vfn) : vfn())) });
  }
  for (const t of streetTrees) items.push(still({ d: t.gx + t.gy, gx: t.gx, gy: t.gy, fn: () => streetTree(t) }, 'st' + t.gx + ',' + t.gy, () => streetTreeSway(t)));
  for (const L of streetLamps) items.push(still({ d: L.gx + L.gy, gx: L.gx, gy: L.gy, fn: () => streetLamp(L) }, 'sl' + L.gx + ',' + L.gy));
  // moored yachts bob gently; on the lightest setting they lie still and come from the picture atlas
  if (marina) for (const y of marina.yachts) { const it = { d: y.gx + y.gy, gx: y.gx, gy: y.gy, fn: () => yacht(y) }; items.push(Q.sway ? it : still(it, 'ya' + y.seed)); }
  // moored at the quay by the MAS (as in aerial photos): the red lightship West-Hinder and a white river cruise ship
  for (const [x, y, k, sd] of eilSpots()) { const gy = y + 0.5 + sd * 0.12; const it = { d: x + y + 1, gx: x + 0.5, gy, fn: () => eilandShip(x + 0.5, gy, k, sd) }; items.push(still(it, 'eil' + k)); }
  for (const d of docks) dockItems(d, items);
  for (const f of ferries) {
    const fp = ferryPose(f, dt);
    if (fp.alpha > 0) items.push({ d: fp.gx + fp.gy, gx: fp.gx, gy: fp.gy, occ: true, fn: () => drawFerry(fp) });
  }
  if (isBelgian()) railItems(items, dt);
  for (const b of boats) {
    stepBoat(b, dt);
    if (b.hidden) continue;
    const pose = curvePose(b, b.t, 0);
    items.push({ d: pose.gx + pose.gy, gx: pose.gx, gy: pose.gy, fn: () => boat(pose, b) });
  }
  for (const p of particles) if (p.d != null) items.push({ d: p.d + 0.001, smoke: p, gx: 0, gy: 0, onScreen: true });
  // skip whatever is off screen (generous margin for tall towers)
  const vis = (it) => {
    if (it.onScreen) return true;
    const p = toScreen(it.gx, it.gy), sx = W / 2 + (p.x + cam.x) * cam.z, sy = H / 2 + (p.y + cam.y) * cam.z;
    return sx > -120 && sx < W + 120 && sy > -60 && sy < H + 260 * cam.z;
  };
  for (let i = items.length - 1; i >= 0; i--) if (!vis(items[i])) items.splice(i, 1);
  items.sort((a, b) => a.d - b.d || (a.occ ? 1 : 0) - (b.occ ? 1 : 0));
  // a selected building is never hidden: whatever tall thing stands in front of it (from the camera) turns see-through
  const sel = ui.selected != null ? items.find((it) => it.bi === ui.selected) : null;
  if (sel) {
    const sp = toScreen(sel.gx, sel.gy), reach = HW * (sel.k / 2 + 0.75);
    for (const it of items) {
      if (it === sel || !it.occ || it.d <= sel.d) continue;
      const p = toScreen(it.gx, it.gy);
      if (Math.abs(p.x - sp.x) < reach + HW * ((it.k || 1) / 2) && p.y > sp.y && p.y - sp.y < 220) it.fade = true;
    }
  }
  // Bake first, paint after: a canvas that is changed after the view has drawn from it must be flushed first,
  // so baking in between paints would make the browser rasterise the whole frame again and again (slow phones, TVs).
  for (const it of items) if (it.bake) it.rec = baked(it, nightOn);
  // baked items: copy the picture, replay its lights, draw the animated extras live
  const paint = (it) => {
    if (it.fade) { const c0 = ctx, a0 = c0.globalAlpha; c0.globalAlpha = 0.22; try { return paint0(it); } finally { c0.globalAlpha = a0; } }
    return paint0(it);
  };
  const paint0 = (it) => {
    if (it.smoke) { worldSpace(ctx); drawParticle(it.smoke); return null; }
    const r = it.rec;
    if (!r) { worldSpace(ctx); curD = it.d; try { it.fn(); } finally { curD = null; } return null; }
    if (it.bake.sway) swayBlit(ctx, r, it.bake); else blitRec(ctx, r);
    for (const L of r.lights) lights.push(L);
    if (it.bake.live) { worldSpace(ctx); it.bake.live(); }
    return r;
  };
  if (!nightOn && Q.level === 0 && !sel && paintCached(items, paint0)) { worldSpace(ctx); return; }
  if (!nightOn) { for (const it of items) paint(it); worldSpace(ctx); return; }
  // At night lit windows go on a separate layer that respects depth: every object first
  // erases what it hides from that layer, then adds its own lit windows on top.
  const lc = lightLayer();
  lc.setTransform(SC, 0, 0, SC, TX, TY); devOn.delete(lc);
  // Rubbing out light where there is none yet changes nothing, and it was the most expensive part of a night frame:
  // a coarse grid remembers which parts of the layer have been lit so far.
  const GC = 24, gw = Math.ceil(cv.width / GC), gh = Math.ceil(cv.height / GC);
  if (litGrid.length < gw * gh) litGrid = new Uint8Array(gw * gh); else litGrid.fill(0);
  const cells = (x0, y0, x1, y1, mark) => {
    const a = Math.max(0, Math.floor(x0 / GC)), b = Math.min(gw - 1, Math.floor(x1 / GC)), c = Math.max(0, Math.floor(y0 / GC)), d = Math.min(gh - 1, Math.floor(y1 / GC));
    for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) { if (mark) litGrid[y * gw + x] = 1; else if (litGrid[y * gw + x]) return true; }
    return false;
  };
  const recCells = (r, mark) => { const q = SC / r.s, x = TX + r.dx * q, y = TY + r.dy * q; return cells(x - 2, y - 2, x + r.w * q + 2, y + r.h * q + 2, mark); };
  // the area a thing drawn live can reach (the box pictures are baked in, plus the reach of its lamps)
  const liveCells = (it, mark) => { const p = toScreen(it.gx, it.gy), k = it.k || 1, X = TX + p.x * SC, Y = TY + p.y * SC, w = (HW * k + 95) * SC; return cells(X - w, Y - (260 * k + 95) * SC, X + w, Y + (HH * k + 75) * SC, mark); };
  const lightCells = (L) => {
    if (L.glow) return cells(TX + (L.x - L.r) * SC - 2, TY + (L.y - L.r) * SC - 2, TX + (L.x + L.r) * SC + 2, TY + (L.y + L.r) * SC + 2, true);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of L) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    cells(TX + x0 * SC - 2, TY + y0 * SC - 2, TX + x1 * SC + 2, TY + y1 * SC + 2, true);
  };
  for (const it of items) {
    const n0 = lights.length;
    const r = paint(it);
    const mine = lights.splice(n0);
    if ((!it.occ && !mine.length) || it.fade) continue;           // a see-through building neither hides nor adds lit windows
    const main = ctx;
    ctx = lc;
    lc.globalCompositeOperation = 'destination-out'; ghost = true;
    try {
      if (it.occ && r) {
        // erase what the picture hides, then add its own lit windows
        if (r.w && recCells(r)) blitRec(lc, r);
        if (r.ghost) { lc.globalCompositeOperation = 'source-over'; blitRec(lc, r.ghost); lc.globalCompositeOperation = 'destination-out'; recCells(r.ghost, true); }
        if (it.bake.live) {
          const shines = mine.length > r.lights.length;
          if (shines || liveCells(it)) { worldSpace(lc); it.bake.live(); if (shines) liveCells(it, true); }
        }
      } else if (it.occ && Q.level > 0) { if (mine.length || liveCells(it)) { worldSpace(lc); it.fn(); if (mine.length) liveCells(it, true); } }
      else worldSpace(lc);
    } catch (e) { console.error('ghost', e); } finally { ghost = false; lights.length = n0; }
    lc.globalCompositeOperation = 'source-over';
    // big things painted their lights during the pass above; small things (lamps, cars) add them now
    if (!it.occ) for (const L of mine) {
      lightCells(L);
      if (!L.glow) { poly(L, L.fill || '#ffd97a', null); continue; }
      const ry = L.ry || L.r; lc.drawImage(glowSprite(L.col, L.a), L.x - L.r, L.y - ry, L.r * 2, ry * 2);
    }
    ctx = main;
  }
  worldSpace(ctx); worldSpace(lc);
}
// Lightest setting (TVs): every still picture is copied once into a scene layer that is only rebuilt when the view
// or the set of pictures changes. Each frame then copies that one layer, draws the moving things in depth order, and
// after each of them copies back the few still pictures that stand in front of it, so nothing shows through a building.
const scene = { cv: null, key: '', has: new Set(), at: 0 };
let recUid = 0;
function paintCached(items, paint0) {
  const cw = ctx.canvas.width, ch = ctx.canvas.height, key = TX + ',' + TY + ',' + SC + ',' + cw + 'x' + ch;
  const all = [];
  let present = 0, fresh = 0;
  for (const it of items) { const r = it.rec; if (r && r.w && !it.fade && r.s === SC) { if (!r.uid) r.uid = ++recUid; all.push(it); if (scene.has.has(r.uid)) present++; else fresh++; } }
  // rebuild when the view moved, something cached went away, or enough new pictures piled up (at most once a second
  // while the atlas is still filling, so a slow device is not redrawing the whole layer every frame)
  const now = performance.now();
  if (!scene.cv) scene.cv = document.createElement('canvas');
  const sc = scene.cv;
  if (scene.key !== key || present < scene.has.size || (fresh && now - scene.at > (fresh > 60 ? 1000 : 3000))) {
    if (sc.width !== cw || sc.height !== ch) { sc.width = cw; sc.height = ch; }
    const g = sc.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    scene.has = new Set();
    for (const it of all) { const r = it.rec; g.drawImage(r.page, r.ax, r.ay, r.w, r.h, TX + r.dx, TY + r.dy, r.w, r.h); scene.has.add(r.uid); }
    scene.key = key; scene.at = now;
  }
  const still = [], moving = [];
  for (const it of items) {
    const r = it.rec;
    if (r && r.w && !it.fade && scene.has.has(r.uid)) { still.push(it); if (it.bake.live) moving.push(it); }
    else moving.push(it);
  }
  devSpace(ctx); ctx.drawImage(sc, 0, 0);
  // moving things in depth order. A still picture in front of a moving thing is copied back once, straight after the
  // last moving thing behind it that it overlaps: everything drawn later is either in front of it or hidden by it anyway.
  const box = (it) => {
    const r = it.rec;
    if (r && r.w) return [TX + r.dx, TY + r.dy, TX + r.dx + r.w, TY + r.dy + r.h];
    const p = toScreen(it.gx, it.gy), cx = TX + SC * p.x, cy = TY + SC * p.y, k = it.occ ? 1.7 : 1;
    return [cx - SC * 16 * k, cy - SC * 22 * k, cx + SC * 16 * k, cy + SC * 9];
  };
  const after = new Array(moving.length);
  let j = 0;
  for (let m = 0; m < moving.length; m++) {
    const it = moving[m];
    if (it.smoke) continue;
    while (j < still.length && still[j].d <= it.d) j++;
    const [x0, y0, x1, y1] = box(it);
    for (let i = j; i < still.length; i++) {
      const q = still[i].rec, qx = TX + q.dx, qy = TY + q.dy;
      if (qx < x1 && qx + q.w > x0 && qy < y1 && qy + q.h > y0) still[i].lastM = m;
    }
  }
  for (const it of still) if (it.lastM != null) { (after[it.lastM] ||= []).push(it); }
  for (let m = 0; m < moving.length; m++) {
    const it = moving[m], r = it.rec;
    if (r && r.w && !it.fade && scene.has.has(r.uid)) { if (it.bake.live) { worldSpace(ctx); it.bake.live(); } }
    else paint0(it);
    if (after[m]) { devSpace(ctx); for (const o of after[m]) { const q = o.rec; ctx.drawImage(q.page, q.ax, q.ay, q.w, q.h, TX + q.dx, TY + q.dy, q.w, q.h); o.lastM = null; } }
  }
  return true;
}
let lcv = null, ghost = false, litGrid = new Uint8Array(0);
// pre-rendered soft light blobs, one per colour/strength (much cheaper than a gradient per light)
const sprites = new Map();
function glowSprite(col = '255,224,140', a = 0.55) {
  const key = col + a;
  let c = sprites.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    sprites.set(key, c);
  }
  return c;
}
function lightLayer() {
  if (!lcv) lcv = document.createElement('canvas');
  if (lcv.width !== cv.width || lcv.height !== cv.height) { lcv.width = cv.width; lcv.height = cv.height; }
  const c = lcv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, lcv.width, lcv.height);
  return c;
}

function tree(gx, gy, seed) {
  if (mapInfo().desert) { const q = toScreen(gx, gy); return palm(q.x, q.y, 0.75 + (hash(seed) % 30) / 100, seed); }
  const p = toScreen(gx, gy), s = 0.8 + (hash(seed) % 40) / 100;
  groundShadow(p.x, p.y, 7 * s);
  ctx.fillStyle = '#8b5a2b'; ctx.fillRect(p.x - 1.5, p.y - 10 * s, 3, 10 * s); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(p.x, p.y - 10 * s, 1.5, 10 * s);
  const sway = swayAt(seed, 1.5, 12, 1.2, 8);
  crown(p.x + sway, p.y - 17 * s, 9 * s, 8.5 * s, mapInfo().farm ? '#4f9448' : ['#5fae55', '#559f4c', '#68b058'][hash(seed + 1) % 3], seed, { trunkTop: p.y - 9 * s, bark: '#7a4f28' });
}

// ---------- high-detail road vehicles: a small 3D model per vehicle, built like the gunship ----------
// Model space in screen pixels: x forward (nose), y across (+y = the flank the camera sees), z up.
// Faces carry an outward normal; back faces are culled, the rest are lit by that normal and painted back to front.
// Layers keep things honest where a plain depth sort would not: 0 wheels and underbody, 1 body shell, 2 trim and details.
// pose (optional): { gx, gy, dx, dy } for a frame at any heading (trams through curves); x then runs along (dx, dy)
function rig(gx, gy, t, pose) {
  const K = Math.hypot(HW, HH), fw = pose ? 1 : t.dir > 0 ? 1 : -1, base0 = pose ? frameAng(pose, 1, 1, pose.sink || 0) : frameOf(gx, gy, t, 1, 1);
  // floating things pitch (nose up) and roll (towards +y) on the swell: small-angle rotation about the hull centre
  const th = pose?.pitch || 0, ph = pose?.roll || 0;
  const base = th || ph ? (u, v, z) => base0(u - z * th / K, v - z * ph / K, z + u * K * th + v * K * ph) : base0;
  // a driven vehicle pitches with the slope (nose x px ahead rises slope * x / K) and leans or rolls in a bend
  const D = !pose && t.drive, pitch = D ? D.slope / K : 0, lean = D ? D.lean / K : 0;
  const P = D ? (x, y, z) => base(fw * x / K, (y + z * lean * K) / K, z + pitch * x) : (x, y, z) => base(fw * x / K, y / K, z);
  const VU = pose ? 0.61 * (pose.dx + pose.dy) : D ? 0.61 * (D.bx + D.by) : 0.61, VV = pose ? 0.61 * (pose.dx - pose.dy) : D ? 0.61 * (D.vx + D.vy) : 0.61, VZ = 0.5;   // towards the camera, in frame space
  const items = [];
  const nrm = (n) => { const m = Math.hypot(n[0], n[1], n[2]) || 1; return [fw * n[0] / m, n[1] / m, n[2] / m]; };
  const depth = (pts) => pts.reduce((s, p) => s + VU * fw * p[0] + VV * p[1] + VZ * p[2], 0) / pts.length;
  const R = {
    fw, P, K,
    vis: VV < 0 ? -1 : 1,                // the flank (+y or -y) that faces the camera
    // one flat face; col is a hex colour, lit by its normal unless flat is set
    face(pts, n, col, o = {}) {
      const N = nrm(n), facing = N[0] * VU + N[1] * VV + N[2] * VZ;
      if (!o.two && facing <= 0.001) return;
      const k = o.flat ? 0 : 0.13 * N[2] - 0.17 * Math.abs(N[1]) - 0.06 * Math.abs(N[0]) + (o.lift || 0);
      const fill = o.rgba || shade(col, Math.max(-0.6, Math.min(0.5, k)));
      items.push({ L: o.layer ?? 1, d: depth(pts) + (o.bias || 0), draw() {
        const S = pts.map((p) => P(p[0], p[1], p[2]));
        ctx.beginPath(); ctx.moveTo(S[0][0], S[0][1]); for (let i = 1; i < S.length; i++) ctx.lineTo(S[i][0], S[i][1]); ctx.closePath();
        ctx.fillStyle = fill; ctx.fill();
        if (o.edge !== false && !Q.flat) { ctx.strokeStyle = o.edge || 'rgba(30,26,22,0.38)'; ctx.lineWidth = 0.22; ctx.lineJoin = 'round'; ctx.stroke(); }
      } });
    },
    box(x0, x1, y0, y1, z0, z1, col, o = {}) {
      const f = (pts, n) => R.face(pts, n, col, o);
      f([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0]);
      f([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]);
      f([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]);
      f([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], [-1, 0, 0]);
      f([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);
    },
    // a side profile [[x, z], ...] pushed out from y0 to y1; edgeCol(i) may recolour single edges (glass, roof)
    extrude(prof, y0, y1, col, o = {}) {
      let a2 = 0; for (let i = 0; i < prof.length; i++) { const p = prof[i], q = prof[(i + 1) % prof.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
      const ccw = a2 > 0;
      R.face(prof.map(([x, z]) => [x, y1, z]), [0, 1, 0], o.side || col, o);
      R.face(prof.map(([x, z]) => [x, y0, z]), [0, -1, 0], o.side || col, o);
      for (let i = 0; i < prof.length; i++) {
        const p = prof[i], q = prof[(i + 1) % prof.length], dx = q[0] - p[0], dz = q[1] - p[1];
        const n = ccw ? [dz, 0, -dx] : [-dz, 0, dx];
        const c = (o.edgeCol && o.edgeCol(i)) || col;
        R.face([[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]], n, c, o);
      }
    },
    // like extrude, but the flanks lean inwards above zRef (tumblehome): half-width = half - slope * (z - zRef)
    loft(prof, half, zRef, slope, col, o = {}) {
      const hw = (z) => half - slope * Math.max(0, z - zRef);
      let a2 = 0; for (let i = 0; i < prof.length; i++) { const p = prof[i], q = prof[(i + 1) % prof.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
      const ccw = a2 > 0;
      R.face(prof.map(([x, z]) => [x, hw(z), z]), [0, 1, slope], o.side || col, o);
      R.face(prof.map(([x, z]) => [x, -hw(z), z]), [0, -1, slope], o.side || col, o);
      for (let i = 0; i < prof.length; i++) {
        const p = prof[i], q = prof[(i + 1) % prof.length], dx = q[0] - p[0], dz = q[1] - p[1];
        const n = ccw ? [dz, 0, -dx] : [-dz, 0, dx];
        const c = (o.edgeCol && o.edgeCol(i)) || col;
        R.face([[p[0], -hw(p[1]), p[1]], [q[0], -hw(q[1]), q[1]], [q[0], hw(q[1]), q[1]], [p[0], hw(p[1]), p[1]]], n, c, o);
      }
      return hw;
    },
    // a decal lying on a face: rect on the +y flank (side), the front/back end (end), or the top
    side(x0, x1, z0, z1, y, col, o = {}) { R.face([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, 1, 0], col, { layer: 2, ...o }); },
    end(x, y0, y1, z0, z1, col, o = {}) { R.face([[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]], [Math.sign(x) || 1, 0, 0], col, { layer: 2, ...o }); },
    top(x0, x1, y0, y1, z, col, o = {}) { R.face([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], [0, 0, 1], col, { layer: 2, ...o }); },
    line(a, b, col, w, o = {}) {
      if (lod && !o.keep) return;                                     // far zoom: thin trim lines are sub-pixel anyway
      items.push({ L: o.layer ?? 2, d: depth([a, b]) + (o.bias || 0), draw() {
        const A = P(...a), B = P(...b); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); ctx.lineCap = 'butt';
      } });
    },
    // a wheel on its axle across y: tread band, tyre wall, rim with spokes and a hub nut; turns with the vehicle's speed
    wheel(x, y, r, w, o = {}) {
      const s = 10, out = y > 0 ? y + w / 2 : y - w / 2, inn = y > 0 ? y - w / 2 : y + w / 2, spin = wheelTurn(t, r);
      for (let k = 0; k < s; k++) {
        const a0 = (k / s) * Math.PI * 2, a1 = ((k + 1) / s) * Math.PI * 2, am = (a0 + a1) / 2;
        R.face([[x + r * Math.cos(a0), inn, r + r * Math.sin(a0)], [x + r * Math.cos(a1), inn, r + r * Math.sin(a1)], [x + r * Math.cos(a1), out, r + r * Math.sin(a1)], [x + r * Math.cos(a0), out, r + r * Math.sin(a0)]], [Math.cos(am), 0, Math.sin(am)], '#1d1e21', { layer: 0, edge: 'rgba(0,0,0,0.5)' });
      }
      if (y < 0) return;                                     // the far wheels only show their tread under the body
      const ring = (rr) => Array.from({ length: 14 }, (_, k) => { const a = (k / 14) * Math.PI * 2; return [x + rr * Math.cos(a), out, r + rr * Math.sin(a)]; });
      R.face(ring(r), [0, 1, 0], '#232428', { layer: 0, bias: 0.01 });
      R.face(ring(r * 0.62), [0, 1, 0], o.rim || '#b8bcc2', { layer: 0, bias: 0.02, lift: 0.15 });
      for (let k = 0; k < 5; k++) { const a = spin + (k / 5) * Math.PI * 2; R.line([x, out, r], [x + r * 0.58 * Math.cos(a), out, r + r * 0.58 * Math.sin(a)], 'rgba(70,72,78,0.85)', 0.28, { layer: 0, bias: 0.03 }); }
      R.face(ring(r * 0.2), [0, 1, 0], '#55585e', { layer: 0, bias: 0.04 });
    },
    // flat lamp lens with an optional night glow
    lamp(x, y, z, w, h, col, glowCol, r, a) {
      const sx = Math.sign(x) || 1;
      R.face([[x, y - w / 2, z - h / 2], [x, y + w / 2, z - h / 2], [x, y + w / 2, z + h / 2], [x, y - w / 2, z + h / 2]], [sx, 0, 0], col, { layer: 2, flat: true, bias: 0.05 });
      if (glowCol && night()) glow(P(x, y, z), r, glowCol, a);
    },
    shadow(len, wid) {
      const c = P(0, 0, 0), a = P(len, 0, 0), b = P(0, wid, 0);
      ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath();
      ctx.moveTo(c[0] + (a[0] - c[0]) + (b[0] - c[0]), c[1] + (a[1] - c[1]) + (b[1] - c[1]) + 1);
      ctx.lineTo(c[0] + (a[0] - c[0]) - (b[0] - c[0]), c[1] + (a[1] - c[1]) - (b[1] - c[1]) + 1);
      ctx.lineTo(c[0] - (a[0] - c[0]) - (b[0] - c[0]), c[1] - (a[1] - c[1]) - (b[1] - c[1]) + 1);
      ctx.lineTo(c[0] - (a[0] - c[0]) + (b[0] - c[0]), c[1] - (a[1] - c[1]) + (b[1] - c[1]) + 1);
      ctx.closePath(); ctx.fill();
    },
    // a round thing seen the same from every side (heads, hands, lamps); cap: 'hair' | 'helmet' | 'full' (full-face with a visor) | 'cap'
    ball(c, r, col, o = {}) {
      items.push({ L: o.layer ?? 2, d: depth([c]) + (o.bias || 0), draw() {
        const S = P(...c), F = P(c[0] + 1, c[1], c[2]), fl = Math.hypot(F[0] - S[0], F[1] - S[1]) || 1, fx = (F[0] - S[0]) / fl, fy = (F[1] - S[1]) / fl;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(S[0], S[1], r, 0, 7); ctx.fill();
        if (o.shade !== false) { ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.beginPath(); ctx.arc(S[0], S[1], r, -0.4, Math.PI - 0.4); ctx.arc(S[0] - r * 0.18, S[1] - r * 0.25, r * 0.86, Math.PI - 0.4, -0.4, true); ctx.fill(); }
        if (o.cap) {
          const cc = o.capCol || '#2b2b30';
          ctx.fillStyle = cc; ctx.beginPath();
          if (o.cap === 'full') { ctx.arc(S[0], S[1] - r * 0.05, r * 1.16, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.beginPath(); ctx.arc(S[0] - fx * r * 0.3, S[1] - r * 0.55, r * 0.38, 0, 7); ctx.fill(); ctx.fillStyle = o.visor || '#1b2229'; ctx.beginPath(); ctx.ellipse(S[0] + fx * r * 0.62, S[1] - r * 0.1, r * 0.5, r * 0.36, 0, 0, 7); ctx.fill(); }
          else if (o.cap === 'helmet') { ctx.arc(S[0], S[1] - r * 0.12, r * 1.14, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fill(); ctx.fillRect(S[0] - r * 1.1, S[1] - r * 0.2, r * 2.2, r * 0.22); ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.fillRect(S[0] - r * 0.7, S[1] - r * 0.95, r * 1.2, r * 0.14); }
          else if (o.cap === 'cap') { ctx.arc(S[0], S[1] - r * 0.15, r * 1.04, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.ellipse(S[0] + fx * r * 0.9, S[1] - r * 0.25, r * 0.7, r * 0.2, 0, 0, 7); ctx.fill(); }
          else { ctx.arc(S[0] - fx * r * 0.15, S[1] - r * 0.12, r * 1.05, Math.PI * 0.95 + (fx < 0 ? -0.5 : 0), Math.PI * 2.05 + (fx > 0 ? 0.5 : 0)); ctx.closePath(); ctx.fill(); if (o.long) { ctx.beginPath(); ctx.ellipse(S[0] - fx * r * 0.75, S[1] + r * 0.45, r * 0.45, r * 0.95, 0, 0, 7); ctx.fill(); } }
        }
      } });
    },
    // a thin ring standing on its edge across y (bicycle wheels): tyre, spokes turning, hub
    ring(x, y, r, col, w, spokes = 0, spin = 0) {
      const pts = Array.from({ length: 20 }, (_, k) => { const a = (k / 20) * Math.PI * 2; return [x + r * Math.cos(a), y, r + r * Math.sin(a)]; });
      items.push({ L: 2, d: depth([[x, y, r]]) - 0.4, draw() {
        const S = pts.map((p) => P(...p)); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); S.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.stroke();
        if (!lod && spokes) { const C = P(x, y, r); ctx.strokeStyle = 'rgba(180,184,190,0.75)'; ctx.lineWidth = 0.12; ctx.beginPath(); for (let k = 0; k < spokes; k++) { const a = spin + (k / spokes) * Math.PI * 2, Q = P(x + r * 0.92 * Math.cos(a), y, r + r * 0.92 * Math.sin(a)); ctx.moveTo(C[0], C[1]); ctx.lineTo(Q[0], Q[1]); } ctx.stroke(); ctx.fillStyle = '#8a8d92'; ctx.beginPath(); ctx.arc(C[0], C[1], 0.35, 0, 7); ctx.fill(); }
      } });
    },
    draw() { items.sort((p, q) => p.L - q.L || p.d - q.d); for (const it of items) it.draw(); },
  };
  return R;
}
// a profile with round wheel arches cut into its bottom edge (x runs rear → front along the sill at height zb)
function archedSill(xr, xf, zb, arches) {
  const pts = [[xr, zb]];
  for (const [ax, ar, cz] of arches.slice().sort((a, b) => a[0] - b[0])) {
    for (let k = 0; k <= 8; k++) { const a = Math.PI - (k / 8) * Math.PI; pts.push([ax + ar * Math.cos(a), Math.max(zb, cz + ar * Math.sin(a))]); }
  }
  pts.push([xf, zb]);
  return pts;
}
// emergency light bar: housing, chrome base and two lenses that alternate
function lightBar(R, x, z, half, cols, len = 2) {
  const on = Math.floor(time * 6) % 2;
  R.box(x - len / 2, x + len / 2, -half, half, z, z + 0.6, '#2a2c30', { layer: 2 });
  cols.forEach((c, k) => {
    const y0 = k ? 0.2 : -half + 0.2, y1 = k ? half - 0.2 : -0.2, lit = k === on;
    R.box(x - len / 2 + 0.15, x + len / 2 - 0.15, y0, y1, z + 0.6, z + 1.6, lit ? c : shade(c, -0.55), { layer: 2, flat: lit, edge: 'rgba(0,0,0,0.3)' });
    if (lit) { const q = R.P(x, (y0 + y1) / 2, z + 1.1); lights.push({ glow: true, x: q[0], y: q[1], r: 9, col: c === '#2f6fff' ? '80,130,255' : c === '#ff9a1f' ? '255,165,30' : '255,60,50', a: 0.8 }); }
  });
}

// ---------- people on the rig: riders on bikes, motorbikes and scooters ----------
// Proportions in model pixels (about 5 px to the metre, people drawn a little larger so they read): thigh 3.1, shin 3.1,
// hip to shoulder 4.2, upper arm 2.2, forearm 2.1, head radius 1.1. Limbs are found with two-bone IK in 3D.
const SKINS = ['#f1c9a5', '#e0b48a', '#c68c5e', '#8d5a3b', '#5c3a26'];
const TOPS = ['#2f4f7a', '#c0392b', '#3d6b4f', '#e8e4da', '#f2c94c', '#6b4f8a', '#1e1f22', '#d9773a', '#5a7f98'];
const BOTTOMS = ['#2e3a55', '#1e1f22', '#4a4d53', '#6b5a48', '#3b4f6b', '#c9b78f'];
const HAIRS = ['#2a211b', '#5a3d22', '#8a6a3a', '#d8b46a', '#a3402a', '#9a9aa0'];
const pick = (arr, s) => arr[Math.floor(Math.abs(s) * 997) % arr.length];
function ik(A, B, a, b, bend) {
  const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L0 = Math.hypot(...d) || 1, L = Math.min(L0, a + b - 0.01), u = d.map((c) => c / L0);
  const along = (a * a - b * b + L * L) / (2 * L), h = Math.sqrt(Math.max(0, a * a - along * along));
  const k = bend[0] * u[0] + bend[1] * u[1] + bend[2] * u[2], n0 = [bend[0] - k * u[0], bend[1] - k * u[1], bend[2] - k * u[2]], nl = Math.hypot(...n0) || 1;
  return [A[0] + u[0] * along + n0[0] / nl * h, A[1] + u[1] * along + n0[1] / nl * h, A[2] + u[2] * along + n0[2] / nl * h];
}
function looks(seed) {
  return { skin: pick(SKINS, seed * 1.3), top: pick(TOPS, seed * 2.1), bottom: pick(BOTTOMS, seed * 3.7), hair: pick(HAIRS, seed * 5.3), long: Math.floor(seed * 7) % 3 === 0, shoe: Math.floor(seed * 11) % 2 ? '#1e1f22' : '#e8e4da' };
}
// hip, shoulder: centre points; feet, hands: [left (-y), right (+y)] targets; head: { cap, capCol, visor }
function person(R, P, c) {
  const { hip, sh } = P, k = { keep: true }, hw = 0.62, sw = 1.05;
  const side = (s) => (s < 0 ? -1 : 1);
  for (const s of [-1, 1]) {
    // legs: thigh and shin in trouser colour, a shoe pointing forward
    const H = [hip[0], hip[1] + s * hw, hip[2]], F = P.feet[s < 0 ? 0 : 1], K = ik(H, F, 3.1, 3.1, P.knee || [1, 0, 0.2]);
    R.line(H, K, c.bottom, 1.25, k); R.line(K, F, shade(c.bottom, -0.05), 1.05, k);
    R.line([F[0] - 0.2, F[1], F[2] - 0.15], [F[0] + 0.75, F[1], F[2] - 0.3], c.shoe, 0.8, { keep: true, bias: 0.01 });
    // arms: sleeve, forearm in skin (or sleeve colour when it is cold), hand
    const S = [sh[0], sh[1] + s * sw, sh[2] - 0.2], Hd = P.hands[s < 0 ? 0 : 1], E = ik(S, Hd, 2.2, 2.1, P.elbow || [-0.4, side(s) * 0.5, -1]);
    R.line(S, E, c.top, 0.95, k); R.line(E, Hd, P.sleeves ? c.top : c.skin, 0.75, k);
    R.ball(Hd, 0.42, P.gloves || c.skin, { shade: false, bias: 0.02 });
  }
  // pelvis, torso (a tapered block of thick strokes), shoulders, neck, head
  R.line([hip[0], hip[1] - hw, hip[2]], [hip[0], hip[1] + hw, hip[2]], c.bottom, 1.5, k);
  const mid = [(hip[0] + sh[0]) / 2, 0, (hip[2] + sh[2]) / 2];
  R.line([hip[0], 0, hip[2] + 0.3], mid, c.top, 2.3, { keep: true, bias: 0.02 });
  R.line(mid, [sh[0], 0, sh[2] - 0.3], c.top, 2.6, { keep: true, bias: 0.02 });
  R.line([sh[0], -sw, sh[2] - 0.2], [sh[0], sw, sh[2] - 0.2], c.top, 1.3, { keep: true, bias: 0.03 });
  if (P.pack) R.box(sh[0] - 2.1, sh[0] - 0.9, -1, 1, sh[2] - 3.4, sh[2] - 0.6, P.pack, { layer: 2, bias: -0.05 });
  const lean = P.lean || 0, head = [sh[0] + 0.35 + lean, 0, sh[2] + 1.45];
  R.line([sh[0], 0, sh[2]], [head[0] - 0.1, 0, head[2] - 0.8], c.skin, 0.7, k);
  R.ball(head, 1.1, c.skin, { bias: 0.05, cap: P.head?.cap || 'hair', capCol: P.head?.capCol || c.hair, visor: P.head?.visor, long: c.long && !P.head?.cap });
}
// Pedal stroke and wheel turn. On the road both are integrated in drivePose: the wheels roll with the ground speed,
// the pedals go round forwards at a rider's cadence (about 40 rpm pulling away, 75 at cruising speed) and stand
// still while the rider freewheels into a stop. Angles decrease going forwards (the top of a wheel moves ahead).
// Models drawn off the road (the gallery) turn at a steady rate.
const crank = (t, k = 7) => -(t.ca ?? time * (sim.speed ? k : 0) + (t.seed || 0) * 3);
const wheelTurn = (t, r) => -(t.wa ?? time * (sim.speed ? 6 : 0)) * 2.35 / r;
function bikeShadow(R, len, wid) { R.shadow(len, wid); }

const TWO_WHEELS = {
  // bicycles: 0 a Dutch-style city bike (step-through, mudguards, rack and basket, upright rider),
  // 1 an e-bike (battery on the down tube, hub motor, a pannier), 2 a racer (drop bars, skinny tyres, the rider tucked low)
  bike(gx, gy, t) {
    const R = rig(gx, gy, t), v = t.variant || 0, c = looks(t.seed || 1), frame = t.col && t.col[0] === '#' ? t.col : pick(['#2f6fb0', '#1e1f22', '#c0392b', '#3d6b4f', '#e8e4da'], t.seed);
    const r = v === 2 ? 2.25 : 2.35, xr = -3.6, xf = 3.7, BB = [-0.4, 0, 2.0], tw = v === 2 ? 0.32 : 0.45;
    R.shadow(5.6, 1.2);
    const spin = wheelTurn(t, r);
    for (const x of [xr, xf]) R.ring(x, 0, r, '#1b1c1f', tw, v === 2 ? 0 : 14, spin);
    const seatTop = v === 2 ? [-1.5, 0, 6.3] : [-1.6, 0, 6.0], head = v === 2 ? [2.6, 0, 5.9] : [2.5, 0, 6.3], headLo = [2.85, 0, 4.6];
    const T = (a, b, w = 0.42, col = frame) => R.line(a, b, col, w, { keep: true });
    T([xr, 0, r], BB); T([xr, 0, r], [seatTop[0] + 0.15, 0, seatTop[2] - 0.6], 0.34);                         // chain and seat stays
    T(BB, [seatTop[0] + 0.1, 0, seatTop[2] - 0.4], 0.5);                                                      // seat tube
    if (v === 0) T(headLo, [BB[0] + 0.6, 0, BB[2] + 0.9], 0.6), T([BB[0] + 0.6, 0, BB[2] + 0.9], BB, 0.6);     // low step-through tube
    else { T(BB, headLo, v === 1 ? 0.75 : 0.5); T([seatTop[0] + 0.1, 0, seatTop[2] - 0.6], head, 0.45); }     // diamond frame
    T(headLo, head, 0.55); T(headLo, [xf, 0, r], 0.4, v === 2 ? frame : '#8a8d92');                           // head tube, fork
    R.line([seatTop[0] + 0.1, 0, seatTop[2] - 0.4], seatTop, '#8a8d92', 0.3, { keep: true });                  // seat post and saddle
    R.line([seatTop[0] - 0.8, 0, seatTop[2]], [seatTop[0] + 0.6, 0, seatTop[2] + 0.1], '#1e1f22', 0.55, { keep: true, bias: 0.02 });
    // handlebars: swept city bars, flat e-bike bars, or drops
    const stem = v === 2 ? [3.05, 0, 6.4] : [2.35, 0, 7.2]; T(head, stem, 0.35, '#8a8d92');
    const grips = v === 2 ? [[3.3, -1.0, 5.6], [3.3, 1.0, 5.6]] : v === 1 ? [[2.2, -1.5, 7.2], [2.2, 1.5, 7.2]] : [[1.5, -1.5, 7.4], [1.5, 1.5, 7.4]];
    R.line([stem[0], -1.0, stem[2]], [stem[0], 1.0, stem[2]], '#2b2b30', 0.32, { keep: true });
    for (const g of grips) R.line([stem[0], Math.sign(g[1]) * 1.0, stem[2]], g, '#2b2b30', 0.32, { keep: true });
    // chainring and pedals turning
    const a = crank(t, 6), ped = (s) => [BB[0] + 1.15 * Math.cos(a + (s > 0 ? 0 : Math.PI)), s * 0.85, BB[2] + 1.15 * Math.sin(a + (s > 0 ? 0 : Math.PI))];
    R.ball([BB[0], 0.35, BB[2]], 0.75, '#6b6f76', { shade: false });
    for (const s of [-1, 1]) { const p = ped(s); R.line([BB[0], s * 0.4, BB[2]], p, '#55585e', 0.28, { keep: true }); }
    if (v !== 2) {
      // mudguards over both wheels, a chain guard and a rear rack; the city bike carries a basket, the e-bike a pannier
      for (const x of [xr, xf]) { const arc = Array.from({ length: 7 }, (_, k2) => { const an = Math.PI * (0.15 + k2 * 0.12) * (x > 0 ? 1 : -1) + (x > 0 ? 0 : Math.PI); return [x + (r + 0.3) * Math.cos(an), 0, r + (r + 0.3) * Math.sin(an)]; }); for (let k2 = 0; k2 < 6; k2++) R.line(arc[k2], arc[k2 + 1], shade(frame, -0.15), 0.4); }
      R.line([xr - 0.3, 0, r + 2.5], [seatTop[0] - 0.4, 0, seatTop[2] - 1.0], '#3a3d42', 0.5, { keep: true });
      R.line([xr, 0, r], [xr - 0.3, 0, r + 2.5], '#3a3d42', 0.22);
      R.line([BB[0] - 0.2, 0.5, BB[2] + 0.4], [xr + 0.6, 0.5, r + 0.3], v === 0 ? '#1e1f22' : frame, 0.5);
      if (v === 0) R.box(2.6, 4.4, -1.0, 1.0, 5.2, 6.7, '#8b5a2b', { layer: 2, bias: 0.1 });
      else { R.box(xr - 1.2, xr + 1.6, 0.6, 1.3, r + 0.4, r + 2.4, '#2b2d31', { layer: 2 }); R.box(BB[0] + 0.7, BB[0] + 2.2, -0.45, 0.45, BB[2] + 0.9, BB[2] + 1.6, '#3a3d42', { layer: 2, bias: 0.05 }); R.ball([xr, 0.3, r], 0.6, '#3a3d42', { shade: false }); }
    }
    // the rider
    const hip = v === 2 ? [-1.3, 0, 6.9] : [-1.55, 0, 6.7], sh = v === 2 ? [1.6, 0, 9.0] : v === 1 ? [-0.5, 0, 10.7] : [-1.0, 0, 10.8];
    person(R, { hip, sh, feet: [ped(-1), ped(1)], hands: grips, knee: [1, 0, 0.6], lean: v === 2 ? 0.4 : 0, sleeves: v === 2, pack: Math.floor((t.seed || 0) * 5) % 4 === 0 ? '#3a4a5a' : null,
      head: v === 2 || Math.floor((t.seed || 0) * 9) % 3 === 0 ? { cap: 'helmet', capCol: pick(['#e05a5a', '#2f6fb0', '#f2c94c', '#3fa77c', '#1e1f22', '#e8e4da'], t.seed * 4) } : null }, v === 2 ? { ...c, top: frame, bottom: '#1e1f22' } : c);
    // lights: a white front lamp and a red rear light
    R.box(xf - 0.1, xf + 0.4, -0.25, 0.25, 5.0, 5.4, '#e8e6dc', { layer: 2, flat: true });
    R.box(xr - 1.0, xr - 0.7, -0.2, 0.2, r + 2.0, r + 2.4, '#c0392b', { layer: 2, flat: true });
    R.draw();
    if (night()) { glow(R.P(xf + 0.3, 0, 5.2), 6, LIGHT.head, 0.85); glow(R.P(xr - 0.9, 0, r + 2.2), 3, LIGHT.tail, 0.9); }
  },
  // a motorbike: a naked roadster with a tank, a twin-cylinder engine, an upswept silencer, upside-down forks and a round
  // headlamp; the rider in leathers and a full-face helmet leans into the bars
  moto(gx, gy, t) {
    const R = rig(gx, gy, t), col = t.col && t.col[0] === '#' ? t.col : '#c0392b', c = looks(t.seed || 2), dk = '#1e1f22', CHR = '#c9ccd1';
    const xr = -4.4, xf = 4.6, rr = 2.35;
    R.shadow(6.8, 1.6);
    for (const x of [xr, xf]) R.wheel(x, 0.001, rr, 1.1, { rim: '#2b2d31' });
    R.wheel(xr, -0.001, rr, 1.1);
    // swingarm, frame spars and the engine block with its cylinder fins
    R.box(xr, -0.6, -0.55, 0.55, rr - 0.25, rr + 0.35, '#3a3d42', { layer: 1 });
    R.box(-1.6, 1.8, -1.0, 1.0, 1.6, 4.6, '#4a4d53', { layer: 1 });
    for (let k = 0; k < 5; k++) R.line([0.1 + k * 0.35, 1.03, 3.1], [0.1 + k * 0.35, 1.03, 4.5], '#8a8d92', 0.18);
    R.box(-1.2, 0.8, -1.05, 1.05, 1.4, 2.0, '#2b2d31', { layer: 1 });
    // fuel tank, seat and tail unit as one shaped profile
    const body = [[-5.0, 6.6], [-4.4, 5.6], [-1.6, 5.4], [0.1, 5.2], [2.6, 5.4], [3.1, 6.8], [2.2, 7.6], [0.2, 7.4], [-0.6, 6.4], [-3.0, 6.4]];
    R.extrude(body, -1.1, 1.1, col, { edgeCol: (i) => (i === 8 || i === 9 ? dk : null) });
    R.side(-3.6, -0.7, 6.3, 6.5, 1.12, dk, { flat: true });
    R.side(0.4, 2.2, 6.0, 6.5, 1.12, shade(col, 0.25), { flat: true });                              // tank stripe
    // exhaust: header down past the engine, an upswept silencer by the rear wheel
    R.line([1.4, 0.9, 3.0], [-0.8, 1.2, 1.4], CHR, 0.55); R.line([-0.8, 1.2, 1.4], [-2.6, 1.3, 2.6], CHR, 0.55);
    R.box(-5.0, -2.4, 1.0, 1.7, 2.4, 3.6, '#55585e', { layer: 2, bias: 0.05 }); R.end(-5.02, 1.1, 1.6, 2.5, 3.5, '#1e1f22', { flat: true, bias: 0.06 });
    // forks, yoke, bars, mirrors and the headlamp
    for (const s of [-1, 1]) R.line([3.0, s * 0.8, 7.2], [xf, s * 0.8, rr], s > 0 ? '#d4a017' : '#8a8d92', 0.6, { keep: true });
    R.box(xf - 1.2, xf + 1.1, -0.8, 0.8, rr + 1.6, rr + 1.9, dk, { layer: 2 });                    // front mudguard
    const bars = [[2.4, -2.0, 8.2], [2.4, 2.0, 8.2]];
    R.line(bars[0], bars[1], '#2b2b30', 0.4, { keep: true });
    for (const s of [-1, 1]) { R.line([2.5, s * 1.6, 8.2], [2.3, s * 1.9, 9.6], '#2b2b30', 0.18); R.ball([2.3, s * 2.0, 9.7], 0.35, '#2b2b30', { shade: false }); }
    R.ball([3.7, 0, 6.9], 0.95, '#e8e6dc', { bias: 0.2 }); R.end(4.4, -0.45, 0.45, 6.4, 7.3, '#fff6d8', { flat: true, bias: 0.3 });
    R.box(-5.4, -4.9, -0.5, 0.5, 6.0, 6.5, '#c0392b', { layer: 2, flat: true });                  // tail light
    // the rider: knees on the tank, feet on the pegs, hands on the bars, a full-face helmet
    const helm = pick(['#1e1f22', '#e8e4da', '#c0392b', '#2f6fb0', '#f2c94c'], t.seed * 1.9);
    person(R, { hip: [-1.4, 0, 7.4], sh: [1.0, 0, 10.9], feet: [[-0.9, -1.4, 3.6], [-0.9, 1.4, 3.6]], hands: bars, knee: [1, 0, 0.4], gloves: '#1e1f22', sleeves: true,
      head: { cap: 'full', capCol: helm, visor: '#1b2229' } }, { ...c, top: Math.floor(t.seed * 3) % 2 ? '#1e1f22' : '#4a3426', bottom: '#2b2d31', shoe: '#1e1f22' });
    R.draw();
    exhaust(R.P, -5.2, 1.35, 3.0, t, 0.08);
    if (night()) { glow(R.P(4.5, 0, 6.9), 10, LIGHT.head, 0.8); glow(R.P(-5.3, 0, 6.2), 4, LIGHT.tail, 0.9); }
  },
  // a fuel scooter in the Italian style: small wheels, a step-through floorboard, a leg shield, a rounded rear cowl over the
  // engine, a chrome-trimmed headset; the rider sits upright in an open-face helmet
  vespa(gx, gy, t) {
    const R = rig(gx, gy, t), col = t.col && t.col[0] === '#' ? t.col : pick(['#9fd3c7', '#e8e4da', '#c0392b', '#f2c94c', '#5b8def', '#2b2d31'], t.seed), c = looks(t.seed || 3), CHR = '#c9ccd1';
    const xr = -3.5, xf = 3.6, rr = 1.55;
    R.shadow(5.4, 1.5);
    for (const x of [xr, xf]) R.wheel(x, 0.001, rr, 0.9, { rim: '#d9dbde' });
    // floorboard, rear cowl over the engine (a rounded profile), seat on top
    R.box(-1.2, 2.6, -1.3, 1.3, 1.5, 2.1, shade(col, -0.05));
    R.side(-1.0, 2.4, 1.6, 2.0, 1.31, '#2b2d31', { flat: true });
    const cowl = [[-5.0, 3.6], [-4.6, 2.6], [-3.8, 2.1], [-1.2, 2.0], [-0.8, 3.4], [-1.0, 5.0], [-2.2, 5.3], [-4.0, 5.1], [-4.8, 4.6]];
    R.extrude(cowl, -1.6, 1.6, col);
    R.line([-4.6, 1.62, 3.6], [-1.2, 1.62, 3.6], CHR, 0.18);
    R.box(-4.2, -0.9, -1.0, 1.0, 5.2, 5.9, '#5a3d22', { layer: 2 });                                // seat
    // leg shield and the front: column, mudguard, headset with the headlamp and a little badge
    const shield = [[2.4, 2.0], [3.0, 2.0], [3.4, 6.6], [2.6, 7.0], [2.2, 6.4]];
    R.extrude(shield, -1.7, 1.7, col);
    R.line([3.1, 0, 6.8], [xf, 0, rr], '#55585e', 0.5, { keep: true });
    R.box(xf - 1.1, xf + 0.9, -0.8, 0.8, rr + 0.9, rr + 1.4, col, { layer: 2 });
    R.box(2.4, 3.6, -1.1, 1.1, 7.4, 8.4, col, { layer: 2 });
    const bars = [[2.7, -2.0, 8.1], [2.7, 2.0, 8.1]]; R.line(bars[0], bars[1], CHR, 0.4, { keep: true });
    R.end(3.62, -0.5, 0.5, 7.5, 8.3, '#fff6d8', { flat: true, bias: 0.2 });
    R.end(3.43, -0.35, 0.35, 5.0, 5.4, CHR, { flat: true, bias: 0.2 });
    R.box(-5.2, -4.9, -0.5, 0.5, 4.2, 4.7, '#c0392b', { layer: 2, flat: true });
    person(R, { hip: [-2.4, 0, 6.5], sh: [-1.9, 0, 10.6], feet: [[1.2, -0.85, 2.15], [1.2, 0.85, 2.15]], hands: bars, knee: [1, 0, 0.5],
      head: { cap: 'helmet', capCol: pick(['#e8e4da', '#1e1f22', '#c0392b', '#9fd3c7'], t.seed * 2.3) } }, c);
    R.draw();
    exhaust(R.P, -4.6, 1.1, 2.4, t, 0.05);
    if (night()) { glow(R.P(3.7, 0, 7.9), 9, LIGHT.head, 0.8); glow(R.P(-5.1, 0, 4.4), 3, LIGHT.tail, 0.9); }
  },
  // an electric kick scooter (shared-fleet style): a low deck, small solid wheels, a tall stem with a display;
  // the rider stands with one foot ahead of the other
  escooter(gx, gy, t) {
    const R = rig(gx, gy, t), c = looks(t.seed || 4), fleet = pick(['#2fb36a', '#f26b3a', '#1e1f22', '#8a5cf0'], t.seed * 1.1);
    const xr = -3.1, xf = 3.3, rr = 0.95;
    R.shadow(4.4, 1.0);
    for (const x of [xr, xf]) R.wheel(x, 0.001, rr, 0.6, { rim: '#55585e' });
    R.box(-2.8, 2.4, -0.7, 0.7, 0.9, 1.45, '#2b2d31');                                              // deck
    R.side(-2.6, 2.2, 1.0, 1.4, 0.71, fleet, { flat: true });
    R.line([2.4, 0, 1.3], [xf, 0, rr], '#2b2d31', 0.45, { keep: true });
    R.line([-2.6, 0, 1.4], [xr - 0.3, 0, rr + 1.1], fleet, 0.5, { keep: true });                    // rear guard
    R.line([3.2, 0, 1.6], [2.7, 0, 8.6], fleet, 0.55, { keep: true });                               // stem
    R.box(2.55, 3.05, -0.4, 0.4, 7.7, 8.1, '#1e1f22', { layer: 2, bias: 0.1 });                      // display
    const bars = [[2.7, -1.7, 8.6], [2.7, 1.7, 8.6]]; R.line(bars[0], bars[1], '#2b2d31', 0.38, { keep: true });
    R.end(3.25, -0.25, 0.25, 6.2, 6.6, '#fff6d8', { flat: true, bias: 0.2 });
    person(R, { hip: [-0.5, 0, 7.4], sh: [0.0, 0, 11.6], feet: [[0.9, -0.3, 1.55], [-1.3, 0.3, 1.55]], hands: bars, knee: [1, 0, 0.1] }, c);
    R.draw();
    if (night()) { glow(R.P(3.3, 0, 6.4), 6, LIGHT.head, 0.8); glow(R.P(-3.3, 0, 2.2), 3, LIGHT.tail, 0.9); }
  },
};

// ---------- animals on the rig ----------
// A four-legged body from overlapping shaded balls (rump, barrel, chest), legs with a joint that walk in a diagonal gait,
// a neck up to the head with a muzzle, eyes, ears, horns and a tail. Sizes in model pixels, x = forward.
// o: { len, hgt (withers), r (barrel radius), col, belly, legCol, hoof, ph (gait phase), walk (0..1), graze (0..1),
//      head (radius), muzzle, ears, horns, beard, mane, tail, patches: [[x, z, r, col]], harness }
function quadruped(R0, o) {
  const ox = o.x || 0, oy = o.y || 0, sh3 = (p) => [p[0] + ox, p[1] + oy, p[2]];
  const R = ox || oy ? { line: (a, b, ...r) => R0.line(sh3(a), sh3(b), ...r), ball: (c, ...r) => R0.ball(sh3(c), ...r) } : R0;
  const L = o.len / 2, h = o.hgt, r = o.r, col = o.col, k = { keep: true }, lw = o.leg || Math.max(0.45, r * 0.32);
  const sw = (s) => Math.sin(o.ph + s) * 0.55 * (o.walk ?? 1);                       // leg swing
  const bob = Math.abs(Math.cos(o.ph)) * 0.18 * (o.walk ?? 1);
  // legs: hind pair at -L, front pair at +L; diagonal pairs move together; far legs darker
  const legs = [[-L * 0.82, -1, 0], [-L * 0.82, 1, Math.PI], [L * 0.8, -1, Math.PI], [L * 0.8, 1, 0]];
  for (const [x, s, p] of legs) {
    const yy = s * r * 0.55, top = [x, yy, h - r * 0.4 + bob], a = sw(p) * (o.len * 0.14), foot = [x + a, yy, 0.25];
    const knee = x < 0 ? [x - o.len * 0.06 + a * 0.4, yy, h * 0.48] : [x + a * 0.6 + o.len * 0.02, yy, h * 0.42];
    const lc = s < 0 ? shade(o.legCol || col, -0.25) : (o.legCol || col);
    R.line(top, knee, lc, lw * 1.25, k); R.line(knee, foot, lc, lw, k);
    R.line([foot[0] - 0.15, yy, 0.2], [foot[0] + 0.3, yy, 0.2], o.hoof || '#2b2622', lw * 1.1, { keep: true, bias: 0.01 });
  }
  // body: rump, barrel, chest (shaded balls), belly underside, patches
  const z0 = h + bob;
  R.ball([-L * 0.72, 0, z0], r * 0.98, col, { bias: 0.1 });
  R.ball([-L * 0.2, 0, z0 - r * 0.08], r * 1.04, col, { bias: 0.11 });
  R.ball([L * 0.35, 0, z0 - r * 0.05], r * 1.0, col, { bias: 0.12 });
  R.ball([L * 0.78, 0, z0 + r * 0.05], r * 0.9, col, { bias: 0.13 });
  if (o.belly) R.ball([0, r * 0.25, z0 - r * 0.62], r * 0.6, o.belly, { bias: 0.14, shade: false });
  for (const [px, pz, pr, pc] of o.patches || []) R.ball([px, r * 0.6, z0 + pz], pr, pc, { bias: 0.15, shade: false });
  if (o.saddle) R.ball([-L * 0.1, r * 0.2, z0 + r * 0.55], r * 0.75, o.saddle, { bias: 0.16, shade: false });
  // tail: hangs and swishes
  const sv = Math.sin(time * 4 + o.ph * 0.7) * 0.6, tb = [-L - r * 0.65, 0, z0 + r * 0.3];
  if (o.tail === 'up') R.line(tb, [tb[0] - 0.5, 0.2, tb[2] + 1.0 + Math.abs(sv) * 0.3], col, lw * 0.9, k);
  else { const tm = [tb[0] - 0.5, sv * 0.4, tb[2] - h * 0.35], te = [tb[0] - 0.4 + sv * 0.3, sv, tb[2] - h * 0.6]; R.line(tb, tm, o.tailCol || col, lw * 0.7, k); R.line(tm, te, o.tailCol || col, lw * 0.6, k); if (o.tailTuft) R.ball(te, lw * 0.9, o.tailTuft, { shade: false }); }
  // neck and head: up when walking, down to the grass when grazing
  const g = o.graze || 0, nb = [L * 0.95, 0, z0 + r * 0.25];
  const hd = [L + o.len * 0.22 + g * o.len * 0.06, 0, (z0 + r * 1.15) * (1 - g) + (o.head * 1.1) * g];
  R.line(nb, [(nb[0] + hd[0]) / 2, 0, (nb[2] + hd[2]) / 2 + (1 - g) * 0.3], col, r * 1.05, k);
  R.line([(nb[0] + hd[0]) / 2, 0, (nb[2] + hd[2]) / 2], hd, col, r * 0.8, k);
  if (o.mane) R.line([nb[0] - 0.3, 0, nb[2] + r * 0.7], [hd[0] - o.head * 0.8, 0, hd[2] + o.head * 0.6], o.mane, lw * 0.9, { keep: true, bias: 0.3 });
  R.ball(hd, o.head, col, { bias: 0.4 });
  const mz = [hd[0] + o.head * 0.95, 0.05, hd[2] - o.head * (0.35 + g * 0.3)];
  R.ball(mz, o.head * 0.66, o.muzzle || col, { bias: 0.45 });
  R.ball([mz[0] + o.head * 0.45, o.head * 0.25, mz[2] - 0.05], o.head * 0.12, '#2b2622', { bias: 0.5, shade: false });   // nostril
  R.ball([hd[0] + o.head * 0.3, o.head * 0.72, hd[2] + o.head * 0.25], o.head * 0.16, '#1e1f22', { bias: 0.5, shade: false });   // eye
  const ear = Math.sin(time * 2 + o.ph) * 0.2;
  for (const s of [-1, 1]) {
    const eb = [hd[0] - o.head * 0.35, s * o.head * 0.55, hd[2] + o.head * 0.6];
    const el = o.ears || 1, droop = o.droop ? -1 : 1;
    R.line(eb, [eb[0] - el * 0.5, s * (o.head * 0.6 + el * 0.5), eb[2] + droop * el * (0.8 + ear)], s < 0 ? shade(o.earCol || col, -0.2) : (o.earCol || col), o.head * 0.42, { keep: true, bias: 0.42 + s * 0.1 });
    if (o.horns) { const h1 = [eb[0] - 0.2, s * 0.35, eb[2] + o.horns * 0.55], h2 = [eb[0] - o.horns * 0.75, s * 0.45, eb[2] + o.horns * 0.65]; R.line([eb[0] + 0.15, s * 0.3, eb[2]], h1, o.hornCol || '#8a7a62', o.head * 0.28, { keep: true, bias: 0.6 }); R.line(h1, h2, o.hornCol || '#8a7a62', o.head * 0.2, { keep: true, bias: 0.6 }); }
  }
  if (o.beard) R.line([mz[0] - 0.2, 0, mz[2] - o.head * 0.5], [mz[0] - 0.4, 0, mz[2] - o.head * 0.5 - o.beard], shade(col, -0.2), o.head * 0.3, { keep: true, bias: 0.5 });
  if (o.blaze) R.line([hd[0] + o.head * 0.4, o.head * 0.4, hd[2] + o.head * 0.5], [mz[0] + o.head * 0.4, o.head * 0.4, mz[2] + o.head * 0.2], o.blaze, o.head * 0.3, { keep: true, bias: 0.55 });
  return { head: sh3(hd), chest: sh3([L * 0.9, 0, z0]), withers: sh3([L * 0.6, 0, z0 + r * 0.9]) };
}
const GOATS = [['#f1ece2', '#c9b59a'], ['#8a6a4a', '#5a4430'], ['#3a3330', '#1e1a18'], ['#d9c3a0', '#a8875e']];
const ANIMALS = {
  // goats on the pavement: four coats, horns, a beard, a perky tail, and every so often a stop to nibble the ground
  goat(gx, gy, t) {
    const R = rig(gx, gy, t), kind = Math.floor(t.seed || 0) % 4, [col, patch] = GOATS[kind], graze = Math.max(0, Math.sin(time * 1.3 + (t.seed || 0)) - 0.6) * 2.5;
    R.shadow(3.4, 1.4);
    quadruped(R, { len: 5.6, hgt: 4.0, r: 1.35, col, belly: shade(col, 0.08), patches: [[-1.2, 0.35, 0.8, patch]], legCol: shade(col, -0.05), ph: time * 8 * (graze ? 0 : 1) + (t.seed || 0), walk: graze ? 0 : 1, graze: Math.min(1, graze),
      head: 0.75, muzzle: shade(col, -0.08), ears: 0.9, droop: kind === 1 || kind === 3, horns: kind === 2 ? 0 : 1.4, beard: 0.9, tail: 'up' });
    R.draw();
    if (!graze) footDust(...R.P(0, 0, 0), 0.03);
    if (graze > 0.5 && Math.random() < 0.02) { const m = R.P(4.4, 0, 0.4); particles.push({ x: m[0], y: m[1], vx: (Math.random() - 0.5) * 0.4, vy: -0.2, life: 0.5, col: '#9db36a', kind: 'dot', g: 0.02 }); }
  },
  // a donkey pulling a two-wheeled market cart with oranges and melons, a driver in a headscarf on the front plank
  cart(gx, gy, t) {
    const R = rig(gx, gy, t), W0 = '#7a5230', W1 = '#5a3a1e', c = looks(t.seed || 5);
    R.shadow(10, 3.6);
    // cart: a plank bed with slatted sides, a big spoked wheel each side on one axle, shafts forward to the donkey
    const cx0 = -14, cx1 = -5.5;
    for (const s of [-1, 1]) R.ring(-9.8, s * 3.6, 2.6, '#4a2f18', 0.55, 10, wheelTurn(t, 2.6));
    R.line([-9.8, -3.6, 2.6], [-9.8, 3.6, 2.6], W1, 0.4);
    R.box(cx0, cx1, -3.0, 3.0, 2.8, 3.4, W0);
    for (const s of [-1, 1]) { R.box(cx0, cx1, s * 3.0 - 0.15, s * 3.0 + 0.15, 3.4, 5.2, W0, { layer: 1 }); for (let x = cx0 + 1.6; x < cx1; x += 1.6) R.line([x, s * 3.16, 3.4], [x, s * 3.16, 5.2], W1, 0.25); }
    R.box(cx0 - 0.15, cx0 + 0.15, -3.0, 3.0, 3.4, 5.2, W0, { layer: 1 }); R.box(cx1 - 0.15, cx1 + 0.15, -3.0, 3.0, 3.4, 4.6, W0, { layer: 1 });
    for (const s of [-1, 1]) R.line([cx1, s * 2.4, 3.6], [2.6, s * 1.6, 5.4], W1, 0.45, { keep: true });
    // the load: a heap of oranges with two melons on top
    for (let k = 0; k < 9; k++) R.ball([cx0 + 1.2 + (k % 3) * 2.3, -1.8 + Math.floor(k / 3) * 1.8, 4.4 + (k % 2) * 0.3], 0.85, '#f29e4c', { bias: 0.1 });
    for (const [x, y] of [[-12, 0.6], [-9.2, -0.8]]) R.ball([x, y, 5.6], 1.25, '#5f9a45', { bias: 0.2 });
    // the driver on the front of the bed, holding the reins
    person(R, { hip: [-6.8, 0, 5.4], sh: [-6.5, 0, 9.4], feet: [[-4.8, -0.9, 3.2], [-4.8, 0.9, 3.2]], hands: [[-4.6, -0.9, 6.8], [-4.6, 0.9, 6.8]], knee: [1, 0, 0.5], head: { cap: 'helmet', capCol: '#d64545' } }, { ...c, top: '#e8e2d2', bottom: '#6b5a48' });
    // the donkey: grey with a pale belly and muzzle, a dark mane, long ears, a blue saddle cloth under the harness
    const d = quadruped(R, { len: 7.6, hgt: 5.2, r: 1.75, col: '#8f8a84', belly: '#d8d2c6', muzzle: '#d8d2c6', legCol: '#7e7972', ph: time * 9 + (t.seed || 0), walk: 1, head: 1.05, ears: 2.0, mane: '#4a4440', tailTuft: '#3a3330', saddle: '#2f6fb0',
      tailCol: '#6e6a66' });
    // reins from the driver's hands to the bit
    for (const s of [-1, 1]) R.line([-4.6, s * 0.9, 6.8], [d.head[0] + 0.4, s * 0.6, d.head[2] - 0.4], '#3a2a1a', 0.14);
    // tie the donkey into the frame: it walks ahead of the cart
    R.draw();
    footDust(...R.P(3, 0, 0), 0.05);
  },
};
// the dairy cows and other animals in the Amish fields use the same body
function cowModel(gx, gy, dir, h, graze) {
  const R = rig(gx, gy, { axis: 'x', dir }), brown = h % 4 === 0, col = brown ? '#8a5a3a' : '#f3f1ea', patch = brown ? '#f3f1ea' : '#1e1f22';
  R.shadow(5.6, 2.2);
  quadruped(R, { len: 10, hgt: 6.4, r: 2.3, col, belly: brown ? '#e9dccb' : '#efe9de', legCol: shade(col, -0.05), ph: time * 3 + h, walk: graze ? 0.25 : 0.8, graze: graze ? 1 : 0,
    head: 1.25, muzzle: '#d9a8a0', ears: 0.9, horns: 0.6, hornCol: '#e8e0cc', tailTuft: '#2b2622', patches: [[-2.2, 0.8, 1.4, patch], [1.4, 0.2, 1.1, patch], [-0.2, -0.6, 0.9, patch]], earCol: patch });
  R.ball([-1.6, 0.6, 3.4], 0.85, '#e9b4b0', { bias: 0.3, shade: false });                         // udder
  R.draw();
}
GALLERY_EXTRA.cow = (t) => cowModel(0, 0, t.dir, Math.floor(t.seed * 4), false);

// ---------- military vehicles and walkers on the rig ----------
// a footprint polygon [[x, y], ...] pushed up from z0 to z1, optionally turned by ang around (cx, cy); sides lit by their normals
function prism(R, poly2, z0, z1, col, o = {}) {
  const a = o.ang || 0, ca = Math.cos(a), sa = Math.sin(a), cx = o.cx || 0, cy = o.cy || 0, top = o.top ?? 0;
  const P2 = poly2.map(([x, y]) => [cx + x * ca - y * sa, cy + x * sa + y * ca]);
  let a2 = 0; for (let i = 0; i < P2.length; i++) { const p = P2[i], q = P2[(i + 1) % P2.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
  const ccw = a2 > 0, k = top;                           // top: shrink the top outline towards the centre (sloped sides)
  const T = P2.map(([x, y]) => [x + (cx - x) * k, y + (cy - y) * k]);
  for (let i = 0; i < P2.length; i++) {
    const p = P2[i], q = P2[(i + 1) % P2.length], dx = q[0] - p[0], dy = q[1] - p[1], n = ccw ? [dy, -dx, k * 3] : [-dy, dx, k * 3];
    R.face([[p[0], p[1], z0], [q[0], q[1], z0], [T[(i + 1) % P2.length][0], T[(i + 1) % P2.length][1], z1], [T[i][0], T[i][1], z1]], n, (o.edgeCol && o.edgeCol(i)) || col, o);
  }
  R.face(T.map(([x, y]) => [x, y, z1]), [0, 0, 1], o.topCol || col, o);
  return { at: (x, y) => [cx + x * ca - y * sa, cy + x * sa + y * ca] };
}
const MIL = {
  // desert-tan main battle tank: tracks with seven road wheels, drive sprocket and idler, side skirts in sections,
  // a sloped glacis, engine deck grilles, and a wedge turret that slowly scans: long gun with a fume extractor and
  // muzzle reference sensor, commander's cupola with the commander, loader's machine gun, stowage basket, two aerials
  tank(gx, gy, t) {
    const R = rig(gx, gy, t), col = t.col || '#b59f6e', dk = shade(col, -0.32), L = 16, W = 7.4, TR = '#2b2a27';
    R.shadow(L + 1, W + 1);
    // tracks: a dark band around the wheels, road wheels turning, sprocket at the back, idler at the front
    for (const s of [-1, 1]) {
      const y0 = s * (W - 2.4), y1 = s * W, prof = [[-L + 0.6, 0.2], [L - 2.2, 0.2], [L + 0.4, 2.6], [L - 0.6, 3.6], [-L + 0.2, 3.6], [-L - 0.6, 2.2]];
      R.extrude(prof, Math.min(y0, y1), Math.max(y0, y1), TR, { layer: 0 });
      if (s > 0) for (let k = 0; k < 7; k++) R.wheel(-L + 3.2 + k * 3.7, W - 1.2, 1.35, 2.2, { rim: shade(col, -0.1) });
    }
    if (!lod) for (let k = 0; k < 14; k++) { const u = ((k / 14 + time * (sim.speed ? 0.35 : 0)) % 1) * (2 * L - 2) - L + 1; R.line([u, W + 0.02, 0.3], [u, W + 0.02, 0.9], '#3a3833', 0.35, { layer: 0, bias: 0.05 }); }
    // hull: sloped glacis at the front, a slab rear, side skirts in five panels over the upper track run
    const hull = [[-L, 2.4], [L - 3.4, 2.4], [L + 0.2, 3.8], [L - 0.6, 5.6], [-L + 0.4, 6.0], [-L - 0.4, 4.6]];
    R.extrude(hull, -W + 0.6, W - 0.6, col, { edgeCol: (i) => (i === 2 ? shade(col, 0.1) : null) });
    R.box(-L + 1.2, L - 2.6, W - 0.2, W + 0.25, 2.2, 4.8, shade(col, -0.06), { layer: 2 });
    for (let k = 1; k < 5; k++) R.line([-L + 1.2 + k * (2 * L - 3.8) / 5, W + 0.27, 2.2], [-L + 1.2 + k * (2 * L - 3.8) / 5, W + 0.27, 4.8], dk, 0.25);
    for (let k = 0; k < 3; k++) R.top(-L + 1.4 + k * 2.4, -L + 3.2 + k * 2.4, -W + 2, W - 2, 6.02, dk, { flat: true });
    for (const y of [-W + 1.4, W - 1.4]) R.lamp(L - 0.3, y, 5.0, 1.2, 0.6, '#fff6d8');
    // turret: a flat wedge that scans left and right
    const scan = Math.sin(time * 0.4 + (t.seed || 0)) * 0.6, tc = [-1.2, 0];
    const outline = [[7.2, -2.2], [7.2, 2.2], [3.8, 5.6], [-5.4, 5.6], [-7.0, 4.2], [-7.0, -4.2], [-5.4, -5.6], [3.8, -5.6]];
    const T = prism(R, outline, 6.0, 9.0, shade(col, -0.02), { ang: scan, cx: tc[0], cy: tc[1], top: 0.08, layer: 2 });
    prism(R, [[-7.0, -4.0], [-7.0, 4.0], [-9.4, 4.0], [-9.4, -4.0]], 6.4, 8.6, shade(col, -0.18), { ang: scan, cx: tc[0], cy: tc[1], layer: 2 });   // bustle basket
    // the gun: mantlet, barrel, fume extractor, muzzle
    const gA = T.at(7.2, 0), d = [Math.cos(scan), Math.sin(scan)], at = (r) => [gA[0] + d[0] * r, gA[1] + d[1] * r, 7.6];
    R.box(gA[0] - 0.8, gA[0] + 1.2, gA[1] - 1.6, gA[1] + 1.6, 6.6, 8.6, shade(col, -0.1), { layer: 2, bias: 0.2 });
    R.line(at(0), at(18), shade(col, -0.18), 1.15, { keep: true, bias: 0.3 });
    R.ball(at(8), 0.95, shade(col, -0.22), { bias: 0.32 }); R.ball(at(18), 0.7, dk, { bias: 0.33, shade: false });
    // commander's cupola with the commander, loader's hatch with a machine gun, sights
    const cp = T.at(-2.6, 2.4), lp = T.at(-2.2, -2.6), sp = T.at(2.4, 3.2);
    prism(R, Array.from({ length: 8 }, (_, k) => [Math.cos(k / 8 * 6.283) * 1.6, Math.sin(k / 8 * 6.283) * 1.6]), 9.0, 9.9, dk, { cx: cp[0], cy: cp[1], layer: 2, bias: 0.3 });
    person(R, { hip: [cp[0], cp[1], 6.6], sh: [cp[0] + 0.2, cp[1], 11.0], feet: [[cp[0], cp[1] - 0.5, 4.2], [cp[0], cp[1] + 0.5, 4.2]], hands: [[cp[0] + 1.3, cp[1] - 1.2, 10.2], [cp[0] + 1.3, cp[1] + 1.2, 10.2]],
      head: { cap: 'helmet', capCol: '#8d7a52' }, sleeves: true }, { ...looks(t.seed || 1), top: '#b39b6a', bottom: '#a38a5c' });
    R.box(lp[0] - 1, lp[0] + 1, lp[1] - 1, lp[1] + 1, 9.0, 9.5, dk, { layer: 2, bias: 0.3 });
    R.line([lp[0], lp[1], 10.2], [lp[0] + d[0] * 3.4, lp[1] + d[1] * 3.4, 10.4], '#2b2b2a', 0.4, { bias: 0.35 });
    R.box(sp[0] - 0.7, sp[0] + 0.7, sp[1] - 0.7, sp[1] + 0.7, 9.0, 10.1, '#2f3a3f', { layer: 2, bias: 0.3 });
    R.draw();
    // aerials sway from the back corners of the turret
    for (const s of [-1, 1]) { const a0 = R.P(...T.at(-6.4, s * 3.6), 9), sw = Math.sin(time * 3 + (t.seed || 0) + s) * 1.2; ctx.strokeStyle = '#2b2b2a'; ctx.lineWidth = 0.35; ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.quadraticCurveTo(a0[0] + sw * 0.4, a0[1] - 8, a0[0] + sw, a0[1] - 15); ctx.stroke(); }
    exhaust(R.P, -L - 0.6, -3, 5, t, 0.18);
    if (!ghost && sim.speed && Math.random() < 0.3) { const q = R.P(-L - 1, (Math.random() - 0.5) * 2 * W, 0.5), fw = t.dir > 0 ? 1 : -1; particles.push({ x: q[0], y: q[1], vx: -fw * 0.3, vy: -0.25, life: 1, col: '#d2b98c', kind: 'puff', g: -0.002, r: 3 + Math.random() * 3 }); }
    if (night()) for (const y of [-W + 1.4, W - 1.4]) glow(R.P(L, y, 5), 10, LIGHT.head, 0.5);
  },
  // a sand-coloured Humvee: wide and low, big tyres, a sloped bonnet with the grille slots, flat armoured doors with
  // small square windows, a roof ring with a gunner's shield, jerrycans and a spare wheel at the back, swaying aerials
  humvee(gx, gy, t) {
    const R = rig(gx, gy, t), col = t.col || '#c2a46e', dk = shade(col, -0.3), L = 11.4, W = 6.0, GL = '#4f6470';
    R.shadow(L + 0.6, W + 0.6);
    for (const x of [-7.2, 7.2]) for (const y of [-W + 1.1, W - 1.1]) R.wheel(x, y, 2.3, 2.0, { rim: shade(col, -0.15) });
    // lower body with wide arches, the bonnet sloping down to a flat nose
    const body = [...archedSill(-L, L, 1.6, [[-7.2, 2.9, 2.3], [7.2, 2.9, 2.3]]), [L + 0.2, 1.8], [L + 0.3, 4.6], [L - 1.2, 5.6], [3.0, 6.2], [-L, 6.2]];
    R.extrude(body, -W, W, col, { edgeCol: (i) => (i < 19 ? dk : null) });
    for (let k = 0; k < 6; k++) R.end(L + 0.32, -W * 0.5 + k * W * 0.2 - 0.2, -W * 0.5 + k * W * 0.2 + 0.2, 2.4, 4.2, dk, { flat: true });
    for (const y of [-W + 1.2, W - 1.2]) { R.lamp(L + 0.32, y, 4.4, 1.1, 1.0, '#fff6d8'); R.line([L + 0.4, y - 0.7, 3.8], [L + 0.4, y + 0.7, 5.0], '#2b2b2a', 0.2); }
    R.box(L, L + 0.9, -W + 0.3, W - 0.3, 1.4, 2.4, dk, { layer: 2 });
    // cabin: armoured box with small windows, door lines and handles; windscreen in two flat panes
    const cab = [[3.0, 6.2], [2.2, 10.8], [-6.6, 10.8], [-6.6, 6.2]];
    R.extrude(cab, -W + 0.4, W - 0.4, shade(col, -0.04), { edgeCol: (i) => (i === 0 ? GL : null) });
    R.end(3.05, -0.12, 0.12, 6.4, 10.6, dk, { flat: true, bias: 0.1 });
    for (const [x0, x1] of [[-1.6, 1.6], [-5.8, -2.6]]) { R.side(x0, x1, 7.6, 10.0, W - 0.37, GL, { flat: true }); R.line([x0 - 0.3, W - 0.35, 2.4], [x0 - 0.3, W - 0.35, 10.4], dk, 0.25); R.side(x0 + 0.4, x0 + 1.2, 6.6, 6.9, W - 0.36, dk, { flat: true }); }
    // roof: gunner's ring with a shield and a machine gun
    R.box(-3.6, 0.2, -2.0, 2.0, 10.8, 11.6, dk, { layer: 2 });
    R.box(-0.2, 0.3, -2.2, 2.2, 11.6, 13.4, shade(col, -0.12), { layer: 2, bias: 0.1 });
    R.line([0.4, 0, 12.4], [4.4, 0, 12.6], '#2b2b2a', 0.45, { bias: 0.2 });
    // cargo deck at the back: jerrycans and the spare wheel on the tailgate
    for (const y of [-3.6, -1.6]) R.box(-L + 0.8, -L + 2.6, y - 0.8, y + 0.8, 6.2, 8.6, '#5b6b3a', { layer: 2 });
    const sp = (r) => Array.from({ length: 14 }, (_, k) => { const a = (k / 14) * Math.PI * 2; return [-L - 0.35, 2.4 + r * Math.cos(a), 4.2 + r * Math.sin(a)]; });
    R.face(sp(2.0), [-1, 0, 0], '#1b1c1e', { layer: 2, bias: 0.1 }); R.face(sp(0.9), [-1, 0, 0], shade(col, -0.15), { layer: 2, bias: 0.12 });
    for (const y of [-W + 0.9, W - 0.9]) R.lamp(-L - 0.1, y, 4.4, 0.8, 0.8, '#b3261e');
    R.draw();
    for (const s of [-1, 1]) { const a0 = R.P(-L + 1, s * (W - 0.8), 6.2), sw = Math.sin(time * 4 + (t.seed || 0) + s) * 1.5; ctx.strokeStyle = '#2b2b2a'; ctx.lineWidth = 0.35; ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.quadraticCurveTo(a0[0] + sw * 0.4, a0[1] - 7, a0[0] + sw, a0[1] - 13); ctx.stroke(); }
    exhaust(R.P, -L - 0.4, W - 1.6, 3, t, 0.12);
    if (night()) { for (const y of [-W + 1.2, W - 1.2]) glow(R.P(L, y, 4.4), 11, LIGHT.head, 0.6); glow(R.P(-L, 0, 4.4), 5, LIGHT.tail, 0.7); }
  },
  // townspeople on the pavement: everyday clothes, a walking gait with swinging arms, now and then a bag, a phone, a dog
  walker(gx, gy, t) {
    const R = rig(gx, gy, t), s = t.seed || 1, c = looks(s), ph = time * 6.5 * (sim.speed ? 1 : 0) + s * 5, st = Math.sin(ph), bob = Math.abs(Math.cos(ph)) * 0.3;
    const kind = Math.floor(s * 13) % 5;                 // 0 plain, 1 shopping bag, 2 on the phone, 3 walking a dog, 4 backpack
    R.shadow(1.6, 1.2);
    const hip = [0, 0, 6.3 + bob], sh = [0.25, 0, 10.5 + bob];
    const foot = (side) => { const a = st * side; return [a * 1.6, side * 0.6, 0.35 + Math.max(0, -Math.cos(ph) * side) * 0.5]; };
    const hand = (side) => { const a = -st * side; return [sh[0] + a * 1.4 + 0.2, side * 1.35, sh[2] - 4.0 + Math.abs(a) * 0.4]; };
    const hands = [hand(-1), hand(1)];
    if (kind === 2) hands[1] = [sh[0] + 0.7, 1.0, sh[2] + 1.0];
    if (kind === 3) hands[1] = [sh[0] + 1.8, 1.3, sh[2] - 3.4];
    person(R, { hip, sh, feet: [foot(-1), foot(1)], hands, knee: [1, 0, 0.1], elbow: [-1, 0, -0.4], pack: kind === 4 ? pick(['#3a4a5a', '#7a3a2a', '#2b2d31'], s) : null }, c);
    if (kind === 1) R.box(hands[0][0] - 0.6, hands[0][0] + 0.6, hands[0][1] - 0.5, hands[0][1] - 0.1, hands[0][2] - 2.2, hands[0][2] - 0.3, pick(['#e8e4da', '#c0392b', '#3d6b4f'], s * 3), { layer: 2, bias: 0.2 });
    if (kind === 2) R.box(sh[0] + 0.5, sh[0] + 0.9, 0.8, 1.2, sh[2] + 0.7, sh[2] + 1.9, '#1e1f22', { layer: 2, bias: 0.3 });
    if (kind === 3) {
      // a small dog trotting ahead on a lead
      const dc = pick(['#c9a46a', '#2b2622', '#f1ece2', '#8a5a3a'], s * 7);
      const dg = quadruped(R, { len: 3.2, hgt: 1.9, r: 0.75, col: dc, ph: ph * 1.6, walk: 1, head: 0.55, ears: 0.6, droop: true, tail: 'up', x: 4.2, y: 1.6 });
      R.line(hands[1], [dg.head[0] - 0.4, 0, dg.head[2] - 0.3], '#c0392b', 0.12);
    }
    R.draw();
  },
};

// ---------- tram infrastructure ----------
// grooved rails set into the road along both tram lanes (straight through, quarter arcs in corners, ending at dead ends),
// drawn into the ground plane; units are tiles. Only in the tram cities (maps without their own fleet).
function tramRails(road) {
  const LANE = 0.2, G = 0.05, offs = [-LANE - G, -LANE + G, LANE - G, LANE + G], bed = new Path2D(), rails = new Path2D();
  const seg = (P, ax, ay, bx, by) => { P.moveTo(ax, ay); P.lineTo(bx, by); };
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!isRoad(x, y) || (rail() && rail().tiles.has(x + y * GRID))) continue;
    const E = road(x + 1, y), Wd = road(x - 1, y), Sd = road(x, y + 1), N = road(x, y - 1), n = E + Wd + Sd + N;
    const add = (P, os) => {
      const corner = n === 2 && (E || Wd) && (Sd || N);
      if (corner) {
        // arcs around the tile corner between the two open sides
        const cx = x + (E ? 1 : 0), cy = y + (Sd ? 1 : 0), ix = E ? -1 : 1, iy = Sd ? -1 : 1;
        for (const o of os) { const r = 0.5 + o; for (let k = 0; k <= 12; k++) { const an = (k / 12) * Math.PI / 2, px = cx + ix * r * Math.cos(an), py = cy + iy * r * Math.sin(an); if (k) P.lineTo(px, py); else P.moveTo(px, py); } }
        return;
      }
      for (const o of os) {
        if (E && Wd) seg(P, x, y + 0.5 + o, x + 1, y + 0.5 + o); else if (E) seg(P, x + 0.5, y + 0.5 + o, x + 1, y + 0.5 + o); else if (Wd) seg(P, x, y + 0.5 + o, x + 0.5, y + 0.5 + o);
        if (Sd && N) seg(P, x + 0.5 + o, y, x + 0.5 + o, y + 1); else if (Sd) seg(P, x + 0.5 + o, y + 0.5, x + 0.5 + o, y + 1); else if (N) seg(P, x + 0.5 + o, y, x + 0.5 + o, y + 0.5);
      }
    };
    add(bed, [-LANE, LANE]); add(rails, offs);
  }
  ctx.lineCap = 'butt';
  ctx.strokeStyle = 'rgba(70,68,64,0.28)'; ctx.lineWidth = 2 * G + 0.05; ctx.stroke(bed);        // the stone setts between the rails
  ctx.strokeStyle = 'rgba(214,210,200,0.22)'; ctx.lineWidth = 2 * G - 0.02; ctx.stroke(bed);
  ctx.strokeStyle = '#4e4b46'; ctx.lineWidth = 0.022; ctx.stroke(rails);                        // groove
  ctx.strokeStyle = '#c3c6ca'; ctx.lineWidth = 0.009; ctx.stroke(rails);                         // polished rail head
}
// overhead line on every tram street: a contact wire over each lane, with a messenger wire above it on droppers,
// and every other tile a pair of poles at the kerbs carrying the span wire
const WIRE_Z = 20;
function tramWires(x, y) {
  const road = (a, b) => a >= 0 && b >= 0 && a < GRID && b < GRID && isRoad(a, b);
  const E = road(x + 1, y), Wd = road(x - 1, y), Sd = road(x, y + 1), N = road(x, y - 1), n = E + Wd + Sd + N;
  const at = (gx, gy, z) => { const p = toScreen(gx, gy); return [p.x, p.y - z]; };
  const line = (pts, col, w) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); };
  const runs = [];
  if (n === 2 && (E || Wd) && (Sd || N)) {
    const cx = x + (E ? 1 : 0), cy = y + (Sd ? 1 : 0);
    for (const o of [-0.2, 0.2]) { const r = 0.5 + o, pts = []; for (let k = 0; k <= 8; k++) { const a = (k / 8) * Math.PI / 2; pts.push([cx + (E ? -1 : 1) * r * Math.cos(a) * 1, cy + (Sd ? -1 : 1) * r * Math.sin(a)]); } runs.push(pts); }
  } else for (const o of [-0.2, 0.2]) {
    if (E || Wd) runs.push([[x + (Wd ? 0 : 0.5), y + 0.5 + o], [x + (E ? 1 : 0.5), y + 0.5 + o]]);
    if (Sd || N) runs.push([[x + 0.5 + o, y + (N ? 0 : 0.5)], [x + 0.5 + o, y + (Sd ? 1 : 0.5)]]);
  }
  ctx.lineCap = 'round';
  for (const r of runs) {
    line(r.map(([gx, gy]) => at(gx, gy, WIRE_Z)), 'rgba(40,40,44,0.75)', 0.3);
    if (!lod) {
      line(r.map(([gx, gy]) => at(gx, gy, WIRE_Z + 1.6)), 'rgba(40,40,44,0.45)', 0.22);
      for (let k = 0; k < r.length - 1; k++) for (const u of [0.25, 0.75]) { const gx = r[k][0] + (r[k + 1][0] - r[k][0]) * u, gy = r[k][1] + (r[k + 1][1] - r[k][1]) * u; line([at(gx, gy, WIRE_Z), at(gx, gy, WIRE_Z + 1.6)], 'rgba(40,40,44,0.4)', 0.12); }
    }
  }
  // poles: on straight streets, every other tile, at both kerbs, with the span wire across
  const straightX = E && Wd && !Sd && !N, straightY = Sd && N && !E && !Wd;
  if ((straightX && x % 2 === 0) || (straightY && y % 2 === 0)) {
    const ends = straightX ? [[x + 0.5, y + 0.06], [x + 0.5, y + 0.94]] : [[x + 0.06, y + 0.5], [x + 0.94, y + 0.5]];
    line([at(...ends[0], WIRE_Z + 1.2), at(...ends[1], WIRE_Z + 1.2)], 'rgba(40,40,44,0.6)', 0.18);
    for (const [gx, gy] of ends) {
      const b = at(gx, gy, 0), tp = at(gx, gy, WIRE_Z + 3);
      ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.ellipse(b[0], b[1] + 0.3, 1.2, 0.5, 0, 0, 7); ctx.fill();
      line([b, tp], '#3c4a44', 1.0); line([at(gx, gy, 0), at(gx, gy, 2.5)], '#2a332f', 1.5);
      ctx.fillStyle = '#2a332f'; ctx.beginPath(); ctx.arc(tp[0], tp[1], 0.6, 0, 7); ctx.fill();
      const mid = at((ends[0][0] + ends[1][0]) / 2 * 0.15 + gx * 0.85, (ends[0][1] + ends[1][1]) / 2 * 0.15 + gy * 0.85, WIRE_Z + 1.2);
      line([at(gx, gy, WIRE_Z + 2.4), mid], '#3c4a44', 0.35);           // bracket arm
    }
  }
  ctx.lineCap = 'butt';
}
// a tram/bus shelter on the rig: four slim posts, a glass back wall and an end screen, a roof with a dark fascia and
// the operator's band, a lit advertising panel at the other end, a bench, a bin, the timetable frame, the stop sign
// (De Lijn's yellow H-sign, STIB's red-and-white) and, often, somebody waiting
GALLERY_EXTRA.shelter = (t) => stopShelter(0, 0, true, false, 1, Math.floor(t.seed * 10));
GALLERY_EXTRA.shelterStib = (t) => stopShelter(0, 0, true, true, -1, Math.floor(t.seed * 10));
function stopShelter(gx, gy, alongX, stib, s = 1, h = 0) {
  const R = rig(gx, gy, { axis: alongX ? 'x' : 'y', dir: 1 }), L = 10, D = 3.4, back = s * D, front = -s * D * 0.75, POST = '#3a3d42';
  const GLASS = { rgba: 'rgba(190,220,232,0.38)', edge: 'rgba(60,64,70,0.6)', two: true, layer: 1 };
  R.shadow(L + 0.5, D + 0.5);
  // floor kerb and the tactile strip at the kerb edge
  R.box(-L, L, Math.min(back, front) - 0.4, Math.max(back, front) + 0.4, 0, 0.3, '#b9b4aa', { layer: 0 });
  R.top(-L + 0.5, L - 0.5, front - s * 0.2 - 0.6, front - s * 0.2, 0.31, '#d9c25a', { flat: true, layer: 0 });
  // posts and roof
  for (const x of [-L + 0.3, L - 0.3]) for (const y of [back, front]) R.box(x - 0.18, x + 0.18, y - 0.18, y + 0.18, 0.3, 13.4, POST, { layer: 1 });
  R.box(-L - 0.4, L + 0.4, Math.min(back, front) - 0.6, Math.max(back, front) + 0.6, 13.4, 14.0, '#e8e6e0', { layer: 2 });
  R.box(-L - 0.45, L + 0.45, Math.min(back, front) - 0.65, Math.max(back, front) + 0.65, 14.0, 14.7, '#2b2d31', { layer: 2 });
  R.side(-L + 1, L - 1, 14.1, 14.6, Math.max(back, front) + 0.67, stib ? '#d71a21' : '#ffd200', { flat: true, layer: 2 });
  // glass back wall with a mid rail, and a glass end screen; the other end is the lit advert
  R.face([[-L + 0.3, back, 0.6], [L - 0.3, back, 0.6], [L - 0.3, back, 13.0], [-L + 0.3, back, 13.0]], [0, s, 0], '#c8e4ee', GLASS);
  R.line([-L + 0.3, back, 5.2], [L - 0.3, back, 5.2], POST, 0.25, { layer: 1 });
  R.face([[-L + 0.3, back, 0.6], [-L + 0.3, front * 0.3, 0.6], [-L + 0.3, front * 0.3, 13.0], [-L + 0.3, back, 13.0]], [-1, 0, 0], '#c8e4ee', GLASS);
  R.box(L - 0.5, L - 0.1, back - s * 0.1, front * 0.2, 1.0, 12.6, '#2b2d31', { layer: 1 });
  const ad = ['#f2a65a', '#5b8def', '#d35d6e', '#3fa77c'][h % 4];
  R.face([[L - 0.08, back - s * 0.3, 2.0], [L - 0.08, front * 0.2 + s * 0.3, 2.0], [L - 0.08, front * 0.2 + s * 0.3, 11.8], [L - 0.08, back - s * 0.3, 11.8]], [1, 0, 0], night() ? '#fff4d6' : ad, { layer: 2, flat: true, two: true });
  R.face([[L - 0.07, back - s * 0.8, 2.4], [L - 0.07, front * 0.2 + s * 0.8, 2.4], [L - 0.07, front * 0.2 + s * 0.8, 4.4], [L - 0.07, back - s * 0.8, 4.4]], [1, 0, 0], '#ffffff', { layer: 2, flat: true, two: true, bias: 0.01 });
  // bench along the back wall on two legs, the timetable frame, a bin
  R.box(-L + 2.2, L - 3, back - s * 1.6, back - s * 0.5, 2.6, 2.9, '#8b5a2b', { layer: 2 });
  for (const x of [-L + 2.8, L - 3.6]) R.box(x - 0.15, x + 0.15, back - s * 1.3, back - s * 0.8, 0.3, 2.6, POST, { layer: 2 });
  R.box(-L + 0.6, -L + 2.0, back - s * 0.25, back - s * 0.05, 5.8, 9.0, '#f4f2ec', { layer: 2 });
  R.box(L + 1.0, L + 2.2, -0.6, 0.6, 0.3, 3.4, '#3c4a44', { layer: 2 });
  // stop sign on its own pole at the kerb
  const sx = L + 3.4, sy = front;
  R.box(sx - 0.2, sx + 0.2, sy - 0.2, sy + 0.2, 0, 17.0, '#8a8d92', { layer: 2 });
  if (stib) { R.box(sx - 0.15, sx + 0.15, sy - 1.6, sy + 1.6, 17.0, 20.0, '#d71a21', { layer: 2 }); R.box(sx - 0.2, sx + 0.2, sy - 1.2, sy + 1.2, 18.0, 18.8, '#ffffff', { layer: 2, bias: 0.1 }); }
  else { R.box(sx - 0.15, sx + 0.15, sy - 1.5, sy + 1.5, 17.0, 20.6, '#ffd200', { layer: 2 }); R.box(sx - 0.2, sx + 0.2, sy - 0.9, sy + 0.9, 17.8, 19.8, '#1e1f22', { layer: 2, bias: 0.1 }); R.box(sx - 0.25, sx + 0.25, sy - 0.6, sy + 0.6, 18.5, 19.1, '#ffd200', { layer: 2, bias: 0.2 }); }
  // somebody waiting, seated on the bench or standing at the kerb
  if (h % 3 !== 0) {
    const c = looks(h * 0.137 + 0.11), sit = false, bx = -2 + (h % 5);
    if (sit) person(R, { hip: [bx, back - s * 1.1, 3.4], sh: [bx, back - s * 1.4, 7.6], feet: [[bx - 0.6, back - s * 3.2, 0.6], [bx + 0.6, back - s * 3.2, 0.6]], hands: [[bx - 0.8, back - s * 2.4, 3.6], [bx + 0.8, back - s * 2.4, 3.6]], knee: [0, -s, 1.2] }, c);
    else person(R, { hip: [bx + 2, front - s * 2.4, 6.4], sh: [bx + 2, front - s * 2.4, 10.6], feet: [[bx + 2, front - s * 2.9, 0.6], [bx + 2, front - s * 1.9, 0.6]], hands: [[bx + 2.2, front - s * 3.4, 6.6], [bx + 2.2, front - s * 1.4, 6.6]], knee: [0, -s, 0.2] }, c);
  }
  R.draw();
  if (night()) { glow(R.P(L, (back + front * 0.2) / 2, 5), 9, '255,240,210', 0.8); glow(R.P(0, 0, 12.8), 12, LIGHT.warm, 0.5); }
}

// ---------- flowing water: rivers and canals move, docks and ponds lie still ----------
// Water tiles are grouped into connected bodies. A long, narrow body (ratio of its main axis to its width over 2.2,
// at least 20 tiles) is a river or canal: every tile gets a local flow direction from the shape of the water around it.
// The Scheldt at Antwerpen is tidal: the stream turns with the tide (about every 6 h 12 min of game time), so the
// level rises and falls on the gauges; the canals in Gent and Brussel flow slowly one way at a kept level.
let flowCache = null;
function tideNow() {                      // -1 low water .. +1 high water, and the stream (+ flood, - ebb)
  const h = (S.day || 0) * 24 + S.hour + (S._frac || 0), a = (h / 12.42) * Math.PI * 2;
  return { level: Math.sin(a), stream: Math.cos(a) };
}
// ---------- gentle relief on the streets: humps and dips of at most 2 px ----------
// Only where a real street would have them: bridges arch up over the water and their approaches ramp
// to meet them, quay roads sit a little higher on the dike, a level crossing is a small hump, and elsewhere
// a slow roll of the land with the odd shallow dip. Movers are lifted by it; the road gets soft shading.
let reliefCache = null;
function reliefField() {
  const key = worldGen + '|' + S.map;
  if (reliefCache && reliefCache.key === key) return reliefCache;
  const T = (x, y) => (x >= 0 && y >= 0 && x < GRID && y < GRID ? terrain[x + y * GRID] : -1);
  const H = new Float32Array(GRID * GRID), seed = (hash(S.map.length * 977 + (S.map.charCodeAt(0) || 0)) % 1000) / 160;
  // distance (in road steps) to the nearest bridge tile, for the ramps
  const dist = new Int16Array(GRID * GRID).fill(99), q = [];
  for (let i = 0; i < GRID * GRID; i++) if (terrain[i] === 4) { dist[i] = 0; q.push(i); }
  for (let h = 0; h < q.length; h++) {
    const i = q[h], x = i % GRID, y = (i / GRID) | 0;
    if (dist[i] >= 2) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = nx + ny * GRID;
      if (T(nx, ny) === 1 && dist[j] > dist[i] + 1) { dist[j] = dist[i] + 1; q.push(j); }
    }
  }
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const i = x + y * GRID, t = terrain[i];
    if (t === 4) { H[i] = 2; continue; }
    if (t !== 1) continue;
    // rolling land, faded out in places so not every street undulates
    const mask = Math.max(0, Math.sin(x * 0.21 + seed) * Math.cos(y * 0.17 - seed * 0.7));
    let h = mask * (0.9 * Math.sin(x * 0.9 + seed * 2) * Math.cos(y * 0.75 + seed) + 0.4 * Math.sin((x + y) * 1.7 + seed));
    let wetN = false, railN = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = T(x + dx, y + dy); if (n === 2) wetN = true; if (n === 6) railN = true; }
    if (wetN) h = Math.max(h, 1);                   // dike / quay road
    if (railN) h = Math.max(h, 0.8);                // level crossing
    if (dist[i] === 1) h = Math.max(h, 1.3);        // bridge ramp
    else if (dist[i] === 2) h = Math.max(h, 0.6);
    H[i] = Math.max(-1, Math.min(2, h));
  }
  return (reliefCache = { key, H });
}
// height in px at a grid point: bilinear between tile centres, so movers glide over the humps
// draw a mover raised by the street relief under it
function lifted(gx, gy, f) { const z = roadLift(gx, gy); if (Math.abs(z) < 0.05) return f(); ctx.save(); ctx.translate(0, -z); try { f(); } finally { ctx.restore(); } }
function roadLift(gx, gy) {
  const { H } = reliefField(), fx = gx - 0.5, fy = gy - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), ux = fx - x0, uy = fy - y0;
  const v = (x, y) => (x >= 0 && y >= 0 && x < GRID && y < GRID ? H[x + y * GRID] : 0);
  return (v(x0, y0) * (1 - ux) + v(x0 + 1, y0) * ux) * (1 - uy) + (v(x0, y0 + 1) * (1 - ux) + v(x0 + 1, y0 + 1) * ux) * uy;
}
// soft shading on the road surface (grid units, inside the ground plane): slopes facing the light are paler
function reliefShade() {
  const { H } = reliefField(), at2 = (x, y) => (x >= 0 && y >= 0 && x < GRID && y < GRID ? H[x + y * GRID] : 0);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const t = terrain[x + y * GRID]; if (t !== 1 && t !== 4) continue;
    const sx = (at2(x + 1, y) - at2(x - 1, y)) / 2, sy = (at2(x, y + 1) - at2(x, y - 1)) / 2;
    const b = (sx + sy) * 0.5 + (at2(x, y) < -0.3 ? -0.25 : 0);   // rising away from the viewer = lit
    if (Math.abs(b) < 0.05) continue;
    ctx.fillStyle = b > 0 ? `rgba(255,250,235,${Math.min(0.12, b * 0.3)})` : `rgba(20,25,35,${Math.min(0.13, -b * 0.3)})`;
    ctx.fillRect(x, y, 1, 1);
  }
}
sim.relief = (gx, gy) => roadLift(gx, gy);   // for checking from the console
function flowField() {
  const key = worldGen + '|' + S.map;
  if (flowCache && flowCache.key === key) return flowCache;
  const isW = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID && terrain[x + y * GRID] === 2;
  const region = new Int32Array(GRID * GRID).fill(-1), bodies = [];
  for (let i = 0; i < GRID * GRID; i++) {
    if (region[i] >= 0 || !isW(i % GRID, (i / GRID) | 0)) continue;
    const id = bodies.length, tiles = [], q = [i]; region[i] = id;
    while (q.length) { const j = q.pop(), x = j % GRID, y = (j / GRID) | 0; tiles.push([x, y]); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = (x + dx) + (y + dy) * GRID; if (isW(x + dx, y + dy) && region[k] < 0) { region[k] = id; q.push(k); } } }
    // main axis from the spread of the tiles (2x2 covariance)
    const n = tiles.length, mx = tiles.reduce((s, t) => s + t[0], 0) / n, my = tiles.reduce((s, t) => s + t[1], 0) / n;
    let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of tiles) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ax = [Math.cos(ang), Math.sin(ang)];
    const l1 = (sxx + syy) / 2 + Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy), l2 = Math.max(1e-6, (sxx + syy) - l1);
    const flowing = n >= 20 && Math.sqrt(l1 / l2) > 2.2 && !(marina && tiles.some(([x, y]) => x >= marina.x0 - 1 && x <= marina.x1 + 1 && Math.abs(y - marina.ym) < 2));
    // canals flow to the north (towards smaller y), the tidal river is drawn on the ebb towards the same side
    if (ax[1] > 0 || (Math.abs(ax[1]) < 0.2 && ax[0] < 0)) { ax[0] = -ax[0]; ax[1] = -ax[1]; }
    bodies.push({ n, ax, flowing, tidal: flowing && S.map === 'antwerpen' && n > 60 });
  }
  // local direction per tile: main axis of the same body's water within 3 tiles, turned to agree with the body axis
  const dir = new Float32Array(GRID * GRID * 2);
  for (let i = 0; i < GRID * GRID; i++) {
    const id = region[i]; if (id < 0 || !bodies[id].flowing) continue;
    const x0 = i % GRID, y0 = (i / GRID) | 0; let sxx = 0, syy = 0, sxy = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const k = (x0 + dx) + (y0 + dy) * GRID; if (isW(x0 + dx, y0 + dy) && region[k] === id) { sxx += dx * dx; syy += dy * dy; sxy += dx * dy; } }
    const a = 0.5 * Math.atan2(2 * sxy, sxx - syy); let d = [Math.cos(a), Math.sin(a)];
    const B = bodies[id].ax; if (d[0] * B[0] + d[1] * B[1] < 0) d = [-d[0], -d[1]];
    dir[i * 2] = d[0]; dir[i * 2 + 1] = d[1];
  }
  // gauge posts: quay tiles beside flowing water, spread out (at least 6 tiles apart), only on the visible banks
  const gauges = [];
  for (let i = 0; i < GRID * GRID; i++) {
    const id = region[i]; if (id < 0 || !bodies[id].flowing) continue;
    const x = i % GRID, y = (i / GRID) | 0;
    for (const [dx, dy] of [[0, -1], [-1, 0]]) {
      const lx = x + dx, ly = y + dy; if (lx < 0 || ly < 0 || isW(lx, ly) || wet(lx, ly)) continue;
      if (gauges.some((g) => Math.abs(g.x - x) + Math.abs(g.y - y) < 7) || hash(x * 17 + y * 5) % 4) continue;
      gauges.push({ x, y, dx, dy, tidal: bodies[id].tidal, body: id });
    }
  }
  flowCache = { key, region, bodies, dir, gauges };
  return flowCache;
}
// streaks drifting with the current, foam lines along the banks; in plane units
// The current's phase is integrated frame by frame. (It used to be time x speed: with the tidal speed changing,
// that product raced faster the longer the game ran, and after a few minutes the river streamed at light speed.)
let flowLast = 0;
function drawFlow() {
  const F = flowField(), tide = tideNow(), fdt = Math.max(0, Math.min(0.1, time - flowLast));
  flowLast = time;
  for (const B of F.bodies) if (B.flowing) B.ph = (B.ph || 0) + fdt * (B.tidal ? 0.25 + 0.75 * Math.abs(tide.stream) : 0.35) * (sim.speed ? 1 : 0.4);
  ctx.lineCap = 'round';
  const foam = [];
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const i = x + y * GRID, id = F.region[i]; if (id < 0 || !F.bodies[id].flowing || !tileInView(x, y)) continue;
    const B = F.bodies[id], sgn = B.tidal ? (tide.stream >= 0 ? -1 : 1) : 1, spd = B.tidal ? 0.25 + 0.75 * Math.abs(tide.stream) : 0.35;
    const d = [F.dir[i * 2] * sgn, F.dir[i * 2 + 1] * sgn], p = [-d[1], d[0]], h = hash(x * 31 + y * 17);
    for (let k = 0; k < 2; k++) {
      const ph = (B.ph * 0.14 + ((h >> (k * 4)) % 100) / 100) % 1, off = ((h >> (k * 3 + 2)) % 7) / 7 - 0.43;
      const cx = x + 0.5 + d[0] * (ph - 0.5) + p[0] * off, cy = y + 0.5 + d[1] * (ph - 0.5) + p[1] * off, L = 0.12 + 0.18 * spd;
      inkAt(Math.sin(ph * Math.PI) * 0.75, cx - d[0] * L, cy - d[1] * L, cx + p[0] * 0.03, cy + p[1] * 0.03, cx + d[0] * L, cy + d[1] * L);
    }
    // foam where the current runs along a quay
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (wet(x + dx, y + dy) || Math.abs(dx * d[0] + dy * d[1]) > 0.5) continue;
      const ph = (B.ph * 0.25 + h % 10 / 10) % 1, ex = x + 0.5 + dx * 0.44, ey = y + 0.5 + dy * 0.44;
      foam.push([0.35 + 0.25 * Math.sin(ph * Math.PI * 2), ex - d[0] * 0.45, ey - d[1] * 0.45, ex + d[0] * 0.45, ey + d[1] * 0.45]);
    }
  }
  inkFlush('rgba(255,255,255,0.75)', 0.035);
  for (const f of foam) inkAt(...f);
  inkFlush('#f4fbff', 0.03);
  ctx.globalAlpha = 1; ctx.lineCap = 'butt';
}
sim.flow = () => { const F = flowField(); return { bodies: F.bodies, gauges: F.gauges, tide: tideNow() }; };   // for checking from the console
// Water strokes gathered per opacity step and painted as one path each, instead of a paint call per wave.
const STEPS = 24, inkBins = Array.from({ length: STEPS + 1 }, () => []);
const inkAt = (a, ...p) => { const b = Math.round(a * STEPS); if (b > 0) inkBins[Math.min(STEPS, b)].push(p); };
function inkFlush(col, w) {
  ctx.strokeStyle = col; ctx.lineWidth = w;
  for (let b = 1; b <= STEPS; b++) {
    const L = inkBins[b]; if (!L.length) continue;
    ctx.globalAlpha = b / STEPS; ctx.beginPath();
    for (const p of L) { ctx.moveTo(p[0], p[1]); if (p.length > 4) ctx.quadraticCurveTo(p[2], p[3], p[4], p[5]); else ctx.lineTo(p[2], p[3]); }
    ctx.stroke(); L.length = 0;
  }
  ctx.globalAlpha = 1;
}
// is any part of this tile on screen?
function tileInView(x, y, m = 12) {
  const p = toScreen(x + 0.5, y + 0.5), X = TX + p.x * SC, Y = TY + p.y * SC;
  return X > -(HW + m) * SC && X < cv.width + (HW + m) * SC && Y > -(HH + m) * SC && Y < cv.height + (HH + m) * SC;
}
const isFlowing = (x, y) => { const F = flowField(), id = F.region[x + y * GRID]; return id >= 0 && F.bodies[id].flowing; };
// a tide/level gauge on the quay wall: a red-and-white staff from the quay top down into the water, the waterline moving
// on it, and a small sign with the reading (m TAW): tidal range of about 5 m at Antwerpen, a kept level on the canals
function gaugePost(g) {
  const tide = tideNow(), gx = g.x + 0.5 + g.dx * 0.5, gy = g.y + 0.5 + g.dy * 0.5, ox = -g.dx * 0.04, oy = -g.dy * 0.04;
  const top = at(gx + ox, gy + oy, 3), base = at(gx + ox, gy + oy, -WD), H = 3 + WD;
  ctx.fillStyle = '#f4f2ec'; ctx.fillRect(top[0] - 0.7, top[1], 1.4, H);
  ctx.fillStyle = '#c0392b'; for (let k = 0; k < H; k += 1) if (k % 2 === 0) ctx.fillRect(top[0] - 0.7, top[1] + k, 0.7, 0.5); else ctx.fillRect(top[0], top[1] + k, 0.7, 0.5);
  // the water surface on the staff: up to 2 px above or below the drawn surface with the tide
  const lvl = g.tidal ? tide.level : 0, wy = base[1] - lvl * 2;
  ctx.fillStyle = 'rgba(53,111,147,0.85)'; ctx.fillRect(top[0] - 0.9, wy, 1.8, base[1] + 1 - wy);
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.moveTo(top[0] - 1.3, wy); ctx.lineTo(top[0] + 1.3, wy); ctx.stroke();
  // reading sign on a short post at the quay edge
  const s = at(gx + ox * 3 - g.dx * 0.06, gy + oy * 3 - g.dy * 0.06, 6);
  ctx.strokeStyle = '#55585e'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(s[0], s[1] + 6); ctx.lineTo(s[0], s[1]); ctx.stroke();
  ctx.fillStyle = '#1f3b5a'; ctx.fillRect(s[0] - 3.6, s[1] - 3.4, 7.2, 3.6);
  if (!lod) {
    const m = g.tidal ? 2.7 + lvl * 2.4 : 4.35, arrow = g.tidal ? (tide.stream >= 0 ? '▲' : '▼') : '';
    ctx.fillStyle = '#ffffff'; ctx.font = '600 1.9px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(`${arrow}+${m.toFixed(2).replace('.', ',')} m`, s[0], s[1] - 1.0); ctx.textAlign = 'left';
  }
}

// how far a floating thing is lifted: the tide on the Scheldt, plus a swell that runs across the water so neighbours rise
// and fall one after the other
function waterLift(gx, gy) {
  const x = Math.floor(gx), y = Math.floor(gy);
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return 0;
  const F = flowField(), id = F.region[x + y * GRID];
  return id >= 0 && F.bodies[id].tidal ? tideNow().level * 2 : 0;
}
const swell = (gx, gy, seed = 0) => Math.sin(time * 1.7 - gx * 0.9 - gy * 0.6 + seed * 0.3) * 1.4;
// how a hull rides the swell at (gx, gy) heading (dx, dy): rise (px), pitch and roll (radians), with a slow rock of its own
function ride(gx, gy, dx, dy, seed, k = 1) {
  const ph = time * 1.7 - gx * 0.9 - gy * 0.6 + seed * 0.3, c = Math.cos(ph) * 1.4, K = Math.hypot(HW, HH);
  const sx = -0.9 * c, sy = -0.6 * c;                                  // slope of the water surface, px per tile
  return {
    rise: Math.sin(ph) * 1.4 * k,
    pitch: Math.max(-0.14, Math.min(0.14, (sx * dx + sy * dy) / K * 2.2 * k)),
    roll: Math.max(-0.12, Math.min(0.12, ((sx * -dy + sy * dx) / K * 1.6 + 0.045 * Math.sin(time * 1.15 + seed * 2.1)) * k)),
  };
}

// three car models: 0 = saloon, 1 = hatchback, 2 = SUV. Lengths, widths and heights in screen pixels.
const CAR_MODEL = [
  { hl: 0.32, f: 0.16, L: 11.5, W: 5.6, wr: 1.75, wx: 7.2, sill: 4.6, hood: 4.9, roof: 7.3, ws: [4.6, 1.3], rw: [-5, -8], tail: 4.7 },
  { hl: 0.26, f: 0.16, L: 9.4, W: 5.6, wr: 1.7, wx: 5.9, sill: 4.8, hood: 5.0, roof: 7.9, ws: [4.4, 1.4], rw: [-6.6, -9.0], tail: 6.2 },
  { hl: 0.34, f: 0.18, L: 12.2, W: 6.3, wr: 2.1, wx: 7.8, sill: 5.6, hood: 6.0, roof: 9.5, ws: [6.0, 3.4], rw: [-9.6, -11.6], tail: 8.0 },
];
// which flank (+1 or -1 in the car's own frame) indicates: from a little before the bend until halfway through it
function turnSide(t) {
  let b = null;
  if (t.q && t.t > 0.1 && turnsAt(t, 'n')) b = [t.q[0] - t.nx, t.q[1] - t.ny];
  else if (t.t < 0.4 && turnsAt(t, 'p')) b = [t.nx - t.px, t.ny - t.py];
  return b ? Math.sign(Math.round(b[0] * t.drive.vx + b[1] * t.drive.vy)) : 0;
}
function car(gx, gy, t, extra) {
  if (t.model == null) t.model = Math.floor(Math.random() * 3);
  const M = CAR_MODEL[t.model], col = t.col && t.col[0] === '#' ? t.col : '#5b8def', R = rig(gx, gy, t), L = M.L, W = M.W, dk = shade(col, -0.45);
  const full = Q.level === 2 && t.drive, braking = full && t.brake > time, sig = full ? turnSide(t) : 0;
  R.shadow(L + 0.5, W + 0.6);
  // wheels in their arches
  for (const x of [-M.wx, M.wx]) for (const y of [-W + 1, W - 1]) R.wheel(x, y, M.wr, 1.6);
  // lower body: bumpers rounded off front and back, arches cut out of the sill
  const zb = 1.1;
  const body = [...archedSill(-L, L, zb, [[-M.wx, M.wr + 0.45, M.wr], [M.wx, M.wr + 0.45, M.wr]]),
    [L + 0.2, 2.6], [L - 0.2, M.hood - 0.3], [M.ws[0], M.hood], [M.rw[0], M.sill + 0.2], [M.rw[1] + 0.8, M.tail], [-L + 0.2, M.tail - 0.4], [-L - 0.2, 2.6]];
  R.extrude(body, -W, W, col, { edgeCol: (i) => (i < 20 ? '#2b2c30' : null) });
  // greenhouse: windscreen, roof, rear screen; glass flanks, pillars painted over
  const g0 = W - 0.7, cab = [[M.ws[0], M.hood], [M.ws[1], M.roof], [M.rw[0] + 0.6, M.roof], [M.rw[1] + 0.8, M.tail], [M.rw[0], M.sill + 0.2]];
  R.extrude(cab, -g0, g0, col, { side: '#6f93a8', edgeCol: (i) => (i === 0 || i === 2 ? '#7fa2b6' : i === 1 ? col : null) });
  const pil = shade(col, -0.25), zr = M.roof, zs = M.hood;
  R.line([M.ws[0] - 0.2, g0 + 0.02, zs], [M.ws[1], g0 + 0.02, zr], pil, 0.6);                           // A pillar
  const bx = (M.ws[1] + M.rw[0]) / 2; R.line([bx + 0.3, g0 + 0.02, zs + 0.1], [bx, g0 + 0.02, zr], '#1f2226', 0.8);   // B pillar
  R.line([M.rw[0] + 0.6, g0 + 0.02, zr], [M.rw[1] + 0.8, g0 + 0.02, M.tail], pil, 0.7);                 // C pillar
  R.line([M.ws[0] - 1, g0 + 0.03, zr - 0.5], [M.ws[0] - 2.6, g0 + 0.03, zs + 0.6], 'rgba(255,255,255,0.45)', 0.35);   // glare
  R.line([M.ws[0], g0 + 0.02, zs + 0.05], [M.rw[0], g0 + 0.02, zs + 0.05], '#1f2226', 0.35);              // window seal
  // doors: shut lines, handles, a side moulding
  for (const x of [bx + 0.3, M.ws[0] - 0.4, M.rw[0] + 0.5]) R.line([x, W + 0.02, zb + 0.6], [x, W + 0.02, zs - 0.1], shade(col, -0.35), 0.25);
  for (const x of [bx + 2.4, M.rw[0] + 2.0]) R.side(x - 0.6, x + 0.6, zs - 1.0, zs - 0.6, W + 0.03, shade(col, -0.35));
  R.side(-L + 1.5, L - 1.5, 2.1, 2.4, W + 0.03, shade(col, -0.3), { flat: true });
  // mirror on the near side
  R.box(M.ws[0] - 0.6, M.ws[0] + 0.3, W, W + 1.1, zs + 0.2, zs + 1.0, col, { layer: 2 });
  R.side(M.ws[0] - 0.5, M.ws[0] + 0.2, zs + 0.3, zs + 0.9, W + 1.11, '#8fb4c8', { flat: true });
  // front: grille, badge, headlights, number plate; back: tail lights, plate, exhaust tip
  R.end(L + 0.05, -W * 0.45, W * 0.45, 1.8, 3.2, '#1f2125', { flat: true });
  for (let k = 0; k < 3; k++) R.line([L + 0.1, -W * 0.42, 2.1 + k * 0.4], [L + 0.1, W * 0.42, 2.1 + k * 0.4], 'rgba(160,165,172,0.7)', 0.18);
  R.end(L + 0.12, -0.9, 0.9, 1.1, 1.7, '#f4f2e8', { flat: true });
  for (const y of [-W + 1.3, W - 1.3]) R.lamp(L + 0.1, y, 3.2, 1.7, 0.8, '#fff6d8');
  for (const y of [-W + 1.2, W - 1.2]) R.lamp(-L - 0.1, y, M.tail - 1.1, 1.6, 0.9, braking ? '#ff5a40' : '#c0392b', braking && LIGHT.tail, 7, 0.9);
  if (sig && Math.sin(time * Math.PI * 3) > 0) for (const [x, z] of [[L + 0.16, 3.2], [-L - 0.16, M.tail - 1.1]]) {
    R.lamp(x, sig * (W - 0.5), z, 1, 0.9, '#ffb327', LIGHT.amber, 6, 0.9);
    const q = R.P(x, sig * (W - 0.5), z); if (!night()) ctx.drawImage(glowSprite(LIGHT.amber, 0.5), q[0] - 3, q[1] - 3, 6, 6);
  }
  R.end(-L - 0.12, -1, 1, 2.0, 2.7, '#f4f2e8', { flat: true });
  R.box(-L - 0.6, -L, W - 2.2, W - 1.6, 1.2, 1.6, '#8a8d92', { layer: 2 });
  if (t.model === 2) { for (const y of [-W + 1.4, W - 1.4]) R.box(M.rw[0] + 0.5, M.ws[1] - 0.4, y - 0.25, y + 0.25, zr, zr + 0.6, '#2b2d31', { layer: 2 }); R.box(-L - 0.9, -L - 0.2, -1.2, 1.2, 3, 5.6, '#2b2d31', { layer: 2 }); }
  if (extra) extra(R, M);
  R.draw();
  exhaust(R.P, -L - 0.8, W - 1.9, 1.4, t, 0.06);
  if (night()) { glow(R.P(L, 0, 3.2), 13, LIGHT.head, 0.65); glow(R.P(-L, 0, M.tail - 1), 6, LIGHT.tail, 0.8); }
}

// the bigger road vehicles, same rig: fire engine, lorry, bus, ambulance
const chequer = (R, x0, x1, z0, h, rows, y, a, b, w = 1.2) => {
  for (let x = x0, k = 0; x + 0.01 < x1; x += w, k++) for (let r = 0; r < rows; r++) R.side(x, Math.min(x1, x + w), z0 + r * h, z0 + (r + 1) * h, y, (k + r) % 2 ? a : b, { flat: true });
};
const VEH3D = {
  // Belgian fire engine: crew cab with a light bar, roller-shutter lockers, a red/yellow chequer band,
  // an aerial ladder on a turntable, hose reel at the back, tandem rear axle
  fire(gx, gy, t) {
    const R = rig(gx, gy, t), L = 21.5, W = 7.2, RED = '#c8202f', dk = '#2a2b2f', CHR = '#c9ccd1';
    R.shadow(L + 0.5, W + 0.8);
    for (const x of [14.2, -8.2, -12.8]) for (const y of [-W + 1.3, W - 1.3]) R.wheel(x, y, 2.5, 2.1, { rim: '#d8dade' });
    R.box(-L + 0.5, L - 0.5, -W + 2.8, W - 2.8, 1.5, 2.6, dk, { layer: 0 });            // chassis rails
    // crew cab: arch over the front axle, sloped windscreen, roof step
    const cab = [...archedSill(8.6, L, 2.0, [[14.2, 3.1, 2.5]]), [L + 0.3, 2.2], [L + 0.4, 6.8], [L - 0.4, 12.2], [L - 2, 13.3], [8.6, 13.3]];
    const wsE = cab.length - 4;
    R.extrude(cab, -W, W, RED, { edgeCol: (i) => (i < 10 ? dk : i === wsE ? '#7fa2b6' : null) });
    // windows, door shut lines, handles, steps
    for (const [x0, x1] of [[16.2, 20.2], [10.2, 15.4]]) { R.side(x0, x1, 8.2, 12.2, W + 0.03, '#6f93a8', { flat: true }); R.line([x0 + 0.6, W + 0.05, 11.8], [x0 + 1.6, W + 0.05, 8.6], 'rgba(255,255,255,0.4)', 0.35); }
    for (const x of [15.8, 9.8]) R.line([x, W + 0.04, 2.6], [x, W + 0.04, 12.8], '#7a141c', 0.3);
    for (const x of [16.6, 10.6]) R.side(x, x + 1.2, 7.0, 7.5, W + 0.05, CHR, { flat: true });
    for (const [z, x] of [[2.4, 16], [4.4, 16.2]]) R.box(x, x + 3.2, W - 0.2, W + 0.7, z, z + 0.35, CHR, { layer: 2 });
    chequer(R, 8.8, L - 0.3, 5.6, 0.8, 1, W + 0.04, '#ffd21f', '#e8202f');
    // mirror on an arm, roof light bar, horn
    R.line([20.6, W, 11], [21.2, W + 2, 11.5], dk, 0.35); R.box(20.8, 21.6, W + 1.6, W + 2.4, 9.4, 12.2, dk, { layer: 2 });
    R.side(20.9, 21.5, 9.7, 11.9, W + 2.41, '#8fb4c8', { flat: true });
    lightBar(R, 15.5, 13.3, W - 0.8, ['#2f6fff', '#2f6fff'], 2.4);
    R.box(10, 11.2, -1.2, 1.2, 13.3, 14.3, CHR, { layer: 2 });
    // front: bumper, grille bars, headlights, blue grille flashers, plate
    R.box(L, L + 1.2, -W + 0.2, W - 0.2, 1.6, 3.4, '#d9dbde', { layer: 2 });
    R.end(L + 0.42, -W * 0.55, W * 0.55, 4.0, 6.4, '#1e1f23', { flat: true });
    for (let k = 0; k < 4; k++) R.line([L + 0.5, -W * 0.5, 4.3 + k * 0.6], [L + 0.5, W * 0.5, 4.3 + k * 0.6], 'rgba(190,194,200,0.8)', 0.2);
    for (const y of [-W + 1.6, W - 1.6]) { R.lamp(L + 0.45, y, 4.6, 2.2, 1.2, '#fff6d8'); R.lamp(L + 0.45, y * 0.62, 6.8, 1, 0.6, Math.floor(time * 6) % 2 ? '#2f6fff' : '#1a2650'); }
    R.end(L + 1.25, -1.6, 1.6, 2.0, 2.9, '#f4f2e8', { flat: true });
    // body: lockers with roller shutters, pump panel, chequer band
    const body = [...archedSill(-L, 8.2, 2.6, [[-12.8, 3.1, 2.5], [-8.2, 3.1, 2.5]]), [8.2, 12.2], [-L, 12.2]];
    R.extrude(body, -W, W, RED, { edgeCol: (i) => (i < 19 ? dk : null) });
    for (const [x0, x1] of [[1.2, 7.6], [-6.2, 0.6], [-20.8, -16.0]]) {
      R.side(x0, x1, 5.2, 11.6, W + 0.03, '#b9bdc3', { lift: 0.1 });
      for (let z = 5.6; z < 11.4; z += 0.55) R.line([x0 + 0.1, W + 0.05, z], [x1 - 0.1, W + 0.05, z], 'rgba(90,95,104,0.55)', 0.14);
      R.side(x0 + 0.3, x1 - 0.3, 5.3, 5.8, W + 0.06, '#6b7078', { flat: true });
    }
    R.side(-15.2, -6.8, 6.4, 11.4, W + 0.03, '#a91b28', { lift: 0.05 });        // pump panel
    for (const x of [-14, -10.8]) R.box(x, x + 1.4, W, W + 0.8, 8.6, 10, CHR, { layer: 2 });
    R.side(-9.6, -7.6, 10.2, 11, W + 0.05, '#1e1f23', { flat: true });
    chequer(R, -L + 0.2, 8.2, 3.4, 0.9, 1, W + 0.04, '#ffd21f', '#e8202f');
    // rear: lockers, hose reel with a coiled red hose, steps, tail lights, high blue lights
    R.end(-L - 0.05, -W + 1, W - 1, 3.2, 11.4, '#b9bdc3', { lift: 0.1 });
    const disc = (r, cz) => Array.from({ length: 16 }, (_, k) => { const a = (k / 16) * Math.PI * 2; return [-L - 0.1, r * Math.cos(a), cz + r * Math.sin(a)]; });
    [[2.4, '#7f1a1f'], [1.9, '#b0262c'], [1.3, '#8f1d22'], [0.6, '#c9ccd1']].forEach(([r, c], k) => R.face(disc(r, 7.4).map((p) => [p[0] - k * 0.02, p[1], p[2]]), [-1, 0, 0], c, { layer: 2, bias: 0.1 + k * 0.01 }));
    for (const y of [-W + 1, W - 1]) { R.lamp(-L - 0.1, y, 2.8, 1.4, 1, '#c0392b'); R.lamp(-L - 0.1, y, 11.6, 1, 0.7, Math.floor(time * 6 + 1) % 2 ? '#2f6fff' : '#1a2650'); }
    for (let k = 0; k < 3; k++) R.box(-L - 0.8, -L, W - 2.4, W - 1, 3.4 + k * 2.6, 3.7 + k * 2.6, CHR, { layer: 2 });
    // turntable at the back, then the two-section aerial ladder resting on a cradle over the cab
    const tt = (z) => Array.from({ length: 14 }, (_, k) => { const a = (k / 14) * Math.PI * 2; return [-14 + 3.4 * Math.cos(a), 3.4 * Math.sin(a), z]; });
    const T0 = tt(12.2), T1 = tt(13.4);
    for (let k = 0; k < 14; k++) { const am = ((k + 0.5) / 14) * Math.PI * 2; R.face([T0[k], T0[(k + 1) % 14], T1[(k + 1) % 14], T1[k]], [Math.cos(am), Math.sin(am), 0], '#4a4d53', { layer: 2 }); }
    R.face(T1, [0, 0, 1], '#d9dbde', { layer: 2, bias: 0.05 });
    R.box(-16, -11, -2.6, 2.6, 13.4, 15.2, '#d9dbde', { layer: 2, bias: 0.06 });        // ladder base
    R.box(13, 14, -3, 3, 13.3, 15.4, '#3a3c41', { layer: 2 });                         // cradle
    const lad = (x0, x1, hw, z, c, b) => {
      for (const s of [-1, 1]) R.box(x0, x1, s * hw - 0.35, s * hw + 0.35, z, z + 1.1, c, { layer: 2, bias: b });
      for (let x = x0 + 0.6; x < x1; x += 1.1) R.line([x, -hw, z + 0.7], [x, hw, z + 0.7], shade(c, -0.25), 0.35, { bias: b + 0.01 });
    };
    lad(-15, 20.4, 2.6, 15.3, '#e6e8eb', 0.1); lad(-12, 19.4, 1.9, 16.4, '#c9ccd1', 0.2);
    R.draw();
    if (night()) { glow(R.P(L, 0, 4.6), 14, LIGHT.head, 0.7); glow(R.P(-L, 0, 2.8), 7, LIGHT.tail, 0.7); }
  },
  // lorry: cab-over tractor with sun visor, deflector and steps, a box trailer with ribs, side guard, fuel tank and rear doors
  truck(gx, gy, t) {
    const R = rig(gx, gy, t), L = 17.9, W = 6.8, col = t.col && t.col[0] === '#' ? t.col : '#e9e7e1', CAB = '#d94f45', dk = '#2a2b2f', CHR = '#c9ccd1';
    R.shadow(L + 0.5, W + 0.6);
    for (const x of [12.6, 4.4, -10.4, -14]) for (const y of [-W + 1.2, W - 1.2]) R.wheel(x, y, 2.2, 1.9);
    R.box(-L + 1, L - 1, -W + 2.6, W - 2.6, 1.3, 2.4, dk, { layer: 0 });
    const cab = [...archedSill(9, L, 2.0, [[12.6, 2.8, 2.2]]), [L + 0.2, 2.2], [L + 0.3, 6.4], [L - 0.3, 10.2], [L - 1.6, 11], [9, 11]];
    const wsE = cab.length - 4;
    R.extrude(cab, -W, W, CAB, { edgeCol: (i) => (i < 10 ? dk : i === wsE ? '#7fa2b6' : null) });
    R.side(13.4, 17.0, 6.8, 9.8, W + 0.03, '#6f93a8', { flat: true }); R.line([13.9, W + 0.05, 9.5], [14.8, W + 0.05, 7.1], 'rgba(255,255,255,0.4)', 0.35);
    R.line([13, W + 0.04, 2.4], [13, W + 0.04, 10.6], shade(CAB, -0.4), 0.3); R.side(13.6, 14.6, 6, 6.4, W + 0.05, CHR, { flat: true });
    R.box(13.4, 16, W - 0.2, W + 0.6, 2.6, 2.9, CHR, { layer: 2 });
    R.box(9, 15.5, -W + 0.6, W - 0.6, 11, 13.6, shade(CAB, -0.1).replace(/rgb\((\d+),(\d+),(\d+)\)/, (_, r, g, b) => '#' + [r, g, b].map((v) => (+v).toString(16).padStart(2, '0')).join('')), { layer: 2 });   // roof deflector
    R.box(L - 1.8, L - 0.6, -W + 0.4, W - 0.4, 10.6, 11.2, dk, { layer: 2 });                   // sun visor
    for (const y of [-W + 1, -W + 2.2, W - 2.2, W - 1]) R.lamp(L - 0.7, y, 11.4, 0.6, 0.4, '#ffb347');
    R.line([16.8, W, 9.4], [17.4, W + 1.8, 9.8], dk, 0.3); R.box(17, 17.8, W + 1.4, W + 2.1, 7.6, 10, dk, { layer: 2 });
    R.box(L, L + 1, -W + 0.2, W - 0.2, 1.5, 3.1, '#3a3c41', { layer: 2 });
    R.end(L + 0.3, -W * 0.5, W * 0.5, 3.6, 5.8, '#1e1f23', { flat: true });
    for (let k = 0; k < 4; k++) R.line([L + 0.35, -W * 0.45, 3.9 + k * 0.55], [L + 0.35, W * 0.45, 3.9 + k * 0.55], 'rgba(190,194,200,0.8)', 0.18);
    for (const y of [-W + 1.4, W - 1.4]) R.lamp(L + 0.3, y, 4.2, 2, 1.1, '#fff6d8');
    // fuel tank and side guard
    const tk = Array.from({ length: 10 }, (_, k) => { const a = (k / 10) * Math.PI * 2; return [W - 0.9 + 1.1 * Math.cos(a), 3.6 + 1.1 * Math.sin(a)]; });
    for (let k = 0; k < 10; k++) { const a = tk[k], b = tk[(k + 1) % 10], am = ((k + 0.5) / 10) * Math.PI * 2; R.face([[6.6, a[0], a[1]], [6.6, b[0], b[1]], [9, b[0], b[1]], [9, a[0], a[1]]], [0, Math.cos(am), Math.sin(am)], '#b8bcc2', { layer: 2 }); }
    R.box(-8, 2.2, W - 0.4, W - 0.1, 1.6, 2.6, '#9a9da3', { layer: 2 });
    // trailer box: ribs, a printed band, rear doors with lock bars, tail and marker lights
    R.box(-L, 8.4, -W, W, 3.4, 14, col);
    R.box(-L, 8.4, -W, W, 2.6, 3.4, dk);
    for (let x = -L + 1.5; x < 8; x += 2.1) R.line([x, W + 0.04, 3.5], [x, W + 0.04, 13.9], shade(col, -0.18), 0.35);
    R.side(-12, 2, 8, 11, W + 0.05, '#2f6fa8', { flat: true }); R.side(-12, 2, 7.4, 7.8, W + 0.05, '#f2c230', { flat: true });
    for (const x of [-15, -10, -5, 0, 5]) R.side(x - 0.3, x + 0.3, 3.0, 3.4, W + 0.06, '#ffb347', { flat: true });
    R.end(-L - 0.05, -0.08, 0.08, 3.6, 13.8, '#8a8d92', { flat: true });
    for (const y of [-W + 2.2, -1.2, 1.2, W - 2.2]) R.end(-L - 0.1, y - 0.12, y + 0.12, 4, 13.4, '#a7aab0', { flat: true });
    for (const y of [-W + 1, W - 1]) { R.lamp(-L - 0.12, y, 3.2, 1.4, 1, '#c0392b'); R.lamp(-L - 0.12, y, 13.6, 0.6, 0.4, '#ffb347'); }
    R.box(-L - 0.5, -L + 0.3, -W + 0.5, W - 0.5, 1.4, 2.0, '#c94a3c', { layer: 2 });   // underrun bar
    R.draw();
    exhaust(R.P, 9.4, W - 0.6, 12.5, t, 0.12);
    if (night()) { glow(R.P(L, -W + 1.4, 4.2), 12, LIGHT.head, 0.7); glow(R.P(L, W - 1.4, 4.2), 12, LIGHT.head, 0.7); glow(R.P(L, -W + 1, 11.4), 5, LIGHT.amber, 0.95); glow(R.P(L, W - 1, 11.4), 5, LIGHT.amber, 0.95); glow(R.P(-L, 0, 3.2), 7, LIGHT.tail, 0.7); }
  },
  // city bus in De Lijn yellow: big glass band with pillars, two double doors, destination display, roof AC pod
  bus(gx, gy, t) {
    const R = rig(gx, gy, t), L = 22.2, W = 7.2, col = t.col && t.col[0] === '#' ? t.col : '#f2c230', dk = '#2a2b2f';
    R.shadow(L + 0.4, W + 0.6);
    for (const x of [14.8, -11.5]) for (const y of [-W + 1.3, W - 1.3]) R.wheel(x, y, 2.2, 1.9, { rim: '#cfd2d6' });
    const body = [...archedSill(-L, L, 1.6, [[-11.5, 2.8, 2.2], [14.8, 2.8, 2.2]]), [L + 0.2, 1.8], [L + 0.4, 11.4], [L - 0.4, 13], [-L + 0.5, 13], [-L - 0.2, 11.6], [-L - 0.2, 1.8]];
    R.extrude(body, -W, W, col, { edgeCol: (i) => (i < 19 ? dk : null) });
    R.end(L + 0.3, -W + 0.6, W - 0.6, 6.2, 11.0, '#6f93a8', { flat: true });               // windscreen
    R.end(L + 0.35, -W + 1, W - 1, 11.2, 12.6, '#141416', { flat: true });                 // destination display
    R.end(L + 0.4, -W + 1.6, W - 1.6, 11.5, 12.3, night() ? '#ffaa33' : '#d98b2a', { flat: true });
    R.side(-L + 1, L - 1, 6.6, 11.4, W + 0.03, '#5f86a0', { flat: true });               // glass band
    for (let x = -L + 1; x <= L - 1; x += 4.4) R.line([x, W + 0.05, 6.6], [x, W + 0.05, 11.4], '#1c1d20', 0.6);
    for (const x0 of [16.8, 1.4]) { R.side(x0, x0 + 3.6, 2.0, 11.4, W + 0.06, '#5a7f98', { flat: true }); for (const x of [x0, x0 + 1.8, x0 + 3.6]) R.line([x, W + 0.08, 2], [x, W + 0.08, 11.4], '#1c1d20', x === x0 + 1.8 ? 0.5 : 0.4); }
    R.line([-L + 2, W + 0.05, 10.8], [-L + 7, W + 0.05, 7.2], 'rgba(255,255,255,0.35)', 0.4);
    R.side(-L + 0.5, L - 0.5, 2.6, 3.4, W + 0.04, '#e8e6df', { flat: true });            // white skirt band
    R.box(-6, 4, -W + 2, W - 2, 13, 14.6, '#e3e1da', { layer: 2 });                       // AC pod
    for (let x = -5; x < 4; x += 1.5) R.line([x, -W + 2.2, 14.65], [x, W - 2.2, 14.65], 'rgba(90,92,98,0.6)', 0.25);
    R.line([L, W - 0.2, 11.6], [L + 1, W + 1.4, 12], dk, 0.35); R.box(L + 0.6, L + 1.3, W + 1, W + 1.7, 8.6, 11.4, dk, { layer: 2 });
    for (const y of [-W + 1.6, W - 1.6]) R.lamp(L + 0.25, y, 3.4, 2, 1, '#fff6d8');
    R.box(L, L + 0.8, -W + 0.3, W - 0.3, 1.6, 2.8, '#3a3c41', { layer: 2 });
    for (const y of [-W + 1.3, W - 1.3]) R.lamp(-L - 0.25, y, 4, 1.2, 2.4, '#c0392b');
    R.end(-L - 0.25, -W + 1.5, W - 1.5, 9, 11.2, '#5f86a0', { flat: true });
    R.draw();
    faceText((u, v, z) => R.P(u, v, z), -16, -4, W + 0.1, 3.8, 5.8, 'De Lijn', '#f2c230', '#1e1f22');
    litBand((u, v, z) => R.P(u, v * W, z), -L + 1, L - 1, 6.6, 11.4, R.vis);
    exhaust(R.P, -L - 0.6, W - 2, 1.6, t, 0.08);
    if (night()) { glow(R.P(L, -4, 3.4), 12, LIGHT.head, 0.7); glow(R.P(L, 4, 3.4), 12, LIGHT.head, 0.7); glow(R.P(L, 0, 12), 6, LIGHT.led, 0.9); glow(R.P(-L, 0, 4), 7, LIGHT.tail, 0.7); }
  },
  // box ambulance on a van chassis: yellow with a green/yellow chequer band, star of life, light bars front and back
  ambulance(gx, gy, t) {
    const R = rig(gx, gy, t), L = 14.4, W = 6.8, col = '#f2d230', GRN = '#2e8b4a', dk = '#2a2b2f';
    R.shadow(L + 0.4, W + 0.6);
    for (const x of [9.6, -8]) for (const y of [-W + 1.2, W - 1.2]) R.wheel(x, y, 2.0, 1.7);
    const cab = [...archedSill(4.6, L, 1.4, [[9.6, 2.6, 2.0]]), [L + 0.2, 1.6], [L + 0.2, 4.4], [L - 1.6, 5.4], [L - 3.8, 9.6], [4.6, 9.6]];
    R.extrude(cab, -W, W, col, { edgeCol: (i) => (i < 10 ? dk : i === cab.length - 3 ? '#7fa2b6' : null) });
    R.side(6.6, 10.4, 5.8, 9.0, W + 0.03, '#6f93a8', { flat: true }); R.line([7, W + 0.05, 8.7], [7.8, W + 0.05, 6.1], 'rgba(255,255,255,0.4)', 0.35);
    R.line([6.2, W + 0.04, 1.8], [6.2, W + 0.04, 9.4], shade(col, -0.4), 0.3);
    R.line([11.4, W, 8], [11.8, W + 1.4, 8.3], dk, 0.3); R.box(11.4, 12.1, W + 1, W + 1.7, 6.6, 8.6, dk, { layer: 2 });
    const box = [...archedSill(-L, 4.8, 1.8, [[-8, 2.6, 2.0]]), [4.8, 11.6], [-L, 11.6]];
    R.extrude(box, -W, W, col, { edgeCol: (i) => (i < 10 ? dk : null) });
    chequer(R, -L + 0.2, 4.6, 3.4, 0.9, 2, W + 0.04, GRN, col);
    chequer(R, 4.8, L - 0.2, 3.0, 0.8, 1, W + 0.04, GRN, col);
    R.side(-2.4, 3.4, 5.4, 11, W + 0.04, col, { lift: 0.06 }); R.line([0.5, W + 0.06, 5.4], [0.5, W + 0.06, 11], shade(col, -0.4), 0.3);   // side door
    R.side(-1.8, 2.8, 8.6, 10.2, W + 0.05, '#6f93a8', { flat: true });
    const sc = [-7.5, W + 0.06, 8.2];                                                           // star of life
    for (const a of [0, Math.PI / 3, -Math.PI / 3]) { const c = Math.cos(a), s = Math.sin(a); R.face([[sc[0] - 0.5 * c - 2 * s, sc[1], sc[2] + 2 * c - 0.5 * s], [sc[0] + 0.5 * c - 2 * s, sc[1], sc[2] + 2 * c + 0.5 * s], [sc[0] + 0.5 * c + 2 * s, sc[1], sc[2] - 2 * c + 0.5 * s], [sc[0] - 0.5 * c + 2 * s, sc[1], sc[2] - 2 * c - 0.5 * s]], [0, 1, 0], '#2a5db0', { layer: 2, flat: true, bias: 0.1 }); }
    lightBar(R, 4.0, 11.6, W - 1, ['#2f6fff', '#2f6fff'], 1.6);
    lightBar(R, -L + 1, 11.6, W - 1.4, ['#2f6fff', '#ff9a1f'], 1.4);
    R.box(L, L + 0.9, -W + 0.2, W - 0.2, 1.4, 2.6, '#3a3c41', { layer: 2 });
    R.end(L + 0.25, -W * 0.45, W * 0.45, 2.8, 4.2, '#1e1f23', { flat: true });
    for (const y of [-W + 1.3, W - 1.3]) R.lamp(L + 0.25, y, 3.6, 1.8, 0.9, '#fff6d8');
    R.end(-L - 0.05, -0.05, 0.05, 2.2, 11.2, '#8a8d92', { flat: true });
    for (const y of [-W + 1, W - 1]) R.lamp(-L - 0.1, y, 3.0, 1.2, 1.8, '#c0392b');
    R.draw();
    if (night()) { glow(R.P(L, 0, 3.6), 13, LIGHT.head, 0.65); glow(R.P(-L, 0, 3), 6, LIGHT.tail, 0.7); }
  },
};

// elongated box aligned with the direction of travel: u = along, v = across (both -1..1)
// position on a quadratic curve from mid(o,p) via p to mid(p,n): straight on straights, a round arc in corners
function curvePose(m, u0, lane) {
  const u = Math.max(0, Math.min(1, u0)), ext = u0 - u; // beyond the segment: continue along the tangent
  const ox = m.ox < 0 ? 2 * m.px - m.nx : m.ox, oy = m.ox < 0 ? 2 * m.py - m.ny : m.oy;
  const a = [(ox + m.px) / 2, (oy + m.py) / 2], c = [m.px, m.py], b = [(m.px + m.nx) / 2, (m.py + m.ny) / 2];
  const v = 1 - u;
  const x = v * v * a[0] + 2 * v * u * c[0] + u * u * b[0], y = v * v * a[1] + 2 * v * u * c[1] + u * u * b[1];
  let dx = 2 * v * (c[0] - a[0]) + 2 * u * (b[0] - c[0]), dy = 2 * v * (c[1] - a[1]) + 2 * u * (b[1] - c[1]);
  const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  return { gx: x + dx * ext + 0.5 - dy * lane, gy: y + dy * ext + 0.5 + dx * lane, dx, dy };
}
function frameAng(pose, hl, f, sink = 0) {
  const p = toScreen(pose.gx, pose.gy); p.y += sink;
  const g = (a, b) => [(a - b) * HW, (a + b) * HH];
  const ex = g(pose.dx * hl, pose.dy * hl), ey = g(-pose.dy * f, pose.dx * f);
  return (u, v, z) => [p.x + ex[0] * u + ey[0] * v, p.y + ex[1] * u + ey[1] * v - z];
}
// a low-floor tram in De Lijn colours (white with a yellow band), built on the rig: two sections that each follow the
// curve, a raked cab with a wraparound windscreen and a destination display at both outer ends, plug doors with glass,
// a dark window band with pillars, skirts over the bogies, roof equipment and a pantograph on the front section
function tramSection(pose, t, end) {
  const K = Math.hypot(HW, HH), R = rig(pose.gx, pose.gy, t, pose), L = 0.46 * K, W = 0.19 * K, col = t.col || '#f4f2ec', Y = '#f2c230', dk = '#2a2b2f', GL = '#3f5566';
  const e = end;                                      // +1: the cab is at +x (front section), -1: at -x (rear section)
  R.shadow(L, W + 0.4);
  // bogie skirts and wheels peeking out under them
  for (const x of [-L * 0.62, L * 0.62]) for (const y of [-W + 1, W - 1]) R.wheel(x, y, 1.2, 1.2, { rim: '#55585e' });
  // body profile: low floor, a raked nose with a deep windscreen at the cab end, square gangway at the other
  const nose = (x0, s) => [[x0 - s * 0.2, 1.0], [x0 + s * 0.4, 2.0], [x0 + s * 0.6, 5.2], [x0 + s * 0.1, 10.6], [x0 - s * 1.6, 11.8]];
  const a = e > 0 ? -L : L, b = e > 0 ? L : -L, cabEnd = nose(b, e);
  const prof = [[a, 1.0], ...cabEnd, [a, 11.8]];
  R.extrude(prof, -W, W, col, { edgeCol: (i) => (i === 3 ? GL : null) });
  // side: skirt in dark grey, the yellow band, the window band with pillars, doors
  R.side(-L + 0.4, L - 0.4, 1.05, 2.2, W + 0.03, '#3a3c41', { flat: true });
  R.side(-L + 0.3, L - 0.6, 2.2, 3.6, W + 0.03, Y, { flat: true });
  R.side(-L + 1.2, L - 2.4, 5.0, 9.9, W + 0.03, GL, { flat: true });
  for (let x = -L + 1.2; x <= L - 2.3; x += (2 * L - 3.6) / 5) R.side(x - 0.25, x + 0.25, 5.0, 9.9, W + 0.05, col, { flat: true });
  R.line([-L + 1.4, W + 0.06, 9.4], [-L + 4.4, W + 0.06, 5.6], 'rgba(255,255,255,0.28)', 0.5);
  // one double plug door per section, glazed, with a yellow edge and the step light
  const dx = e > 0 ? -L * 0.25 : L * 0.25;
  R.side(dx - 2.4, dx + 2.4, 1.3, 10.2, W + 0.06, '#e8e6df', { flat: true });
  R.side(dx - 2.1, dx - 0.1, 2.6, 9.6, W + 0.07, '#4a6478', { flat: true }); R.side(dx + 0.1, dx + 2.1, 2.6, 9.6, W + 0.07, '#4a6478', { flat: true });
  R.line([dx, W + 0.08, 1.3], [dx, W + 0.08, 10.2], dk, 0.25); R.side(dx - 2.4, dx + 2.4, 1.3, 1.7, W + 0.08, Y, { flat: true });
  // cab: the raked windscreen reads from the profile edge; destination display, headlights, wiper, mirror camera
  const cx = b + e * 0.15;
  R.face([[cx + e * 0.05, -W + 1, 10.3], [cx + e * 0.05, W - 1, 10.3], [cx - e * 0.35, W - 1, 11.3], [cx - e * 0.35, -W + 1, 11.3]], [e, 0, 0.6], '#141416', { layer: 2, flat: true });
  R.face([[cx + e * 0.08, -W + 1.8, 10.5], [cx + e * 0.08, W - 1.8, 10.5], [cx - e * 0.25, W - 1.8, 11.1], [cx - e * 0.25, -W + 1.8, 11.1]], [e, 0, 0.6], e > 0 ? (night() ? '#ffaa33' : '#d98b2a') : '#3a2a14', { layer: 2, flat: true, bias: 0.02 });
  for (const y of [-W + 1.4, W - 1.4]) R.lamp(b + e * 0.45, y, 3.4, 1.6, 0.8, e > 0 ? '#fff6d8' : '#b3261e');
  R.end(b + e * 0.62, -W * 0.6, W * 0.6, 2.2, 3.0, Y, { flat: true });
  R.line([b + e * 0.5, -1.2, 6.2], [b + e * 0.3, 1.2, 8.6], dk, 0.25);
  R.box(b - e * 1.4, b - e * 0.6, W, W + 1.4, 9.2, 9.8, dk, { layer: 2 });
  // gangway bellows at the inner end
  R.box(Math.min(a, a - e * 0.9), Math.max(a, a - e * 0.9), -W + 1.2, W - 1.2, 1.6, 11.0, '#2f3134', { layer: 1 });
  // roof: a long equipment pod and, on the front section, the pantograph up to the wire
  R.box(-L * 0.55, L * 0.35, -W + 1.6, W - 1.6, 11.8, 13.0, '#d9d7d0', { layer: 2 });
  if (e > 0) {
    R.box(-1.2, 1.2, -1.6, 1.6, 13.0, 13.6, '#3a3c41', { layer: 2, bias: 0.1 });
    R.line([-1, -0.8, 13.6], [1.6, -0.6, 17], '#2b2b30', 0.32, { bias: 0.2 }); R.line([-1, 0.8, 13.6], [1.6, 0.6, 17], '#2b2b30', 0.32, { bias: 0.2 });
    R.line([1.6, -0.6, 17], [-0.4, -0.5, 20], '#2b2b30', 0.32, { bias: 0.2 }); R.line([1.6, 0.6, 17], [-0.4, 0.5, 20], '#2b2b30', 0.32, { bias: 0.2 });
    R.line([-0.4, -2.2, 20], [-0.4, 2.2, 20], '#55585e', 0.4, { bias: 0.25 });
  }
  R.draw();
  faceText((u, v, z) => R.P(u, v, z), e > 0 ? 2 : -L + 4, e > 0 ? L - 4 : -2, W + 0.1, 2.3, 3.5, 'De Lijn', Y, '#1e1f22');
  litBand((u, v, z) => R.P(u, v * W, z), -L + 1.2, L - 2.4, 5.0, 9.9, R.vis);
  if (night()) { if (e > 0) { glow(R.P(b, -W + 1.4, 3.4), 12, LIGHT.head, 0.7); glow(R.P(b, W - 1.4, 3.4), 12, LIGHT.head, 0.7); glow(R.P(b, 0, 10.8), 6, LIGHT.led, 0.9); } else glow(R.P(b, 0, 3.4), 7, LIGHT.tail, 0.7); }
}
function tramCurved(front, rear, t) {
  const sec = (pose, isFront) => tramSection(pose, t, isFront ? 1 : -1);
  // indicator: which side is the tram turning to on this stretch? (0 = straight on)
  const ox = t.ox < 0 ? t.px : t.ox, oy = t.ox < 0 ? t.py : t.oy;
  const ax = t.px - ox, ay = t.py - oy, bx = t.nx - t.px, by = t.ny - t.py;
  const turn = t.ox < 0 ? 0 : Math.sign(ax * by - ay * bx);
  const blinkOn = turn && Math.sin(time * Math.PI * 3) > 0;
  const blink = (pose, u) => {
    if (!blinkOn) return;
    const pt = frameAng(pose, 0.46, 0.19), q = pt(u, turn * 1.02, 6);
    ctx.fillStyle = '#ffb020'; ctx.beginPath(); ctx.arc(q[0], q[1], 1.8, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,176,32,0.35)'; ctx.beginPath(); ctx.arc(q[0], q[1], 4.5, 0, 7); ctx.fill();
    if (nightFactor(S.hour) > 0.2) lights.push({ glow: true, x: q[0], y: q[1], r: 12 });
  };
  const secB = (pose, isFront) => { sec(pose, isFront); blink(pose, isFront ? 0.92 : -0.92); };
  // draw the section further back on screen first
  const fs = toScreen(front.gx, front.gy).y, rs = toScreen(rear.gx, rear.gy).y;
  if (fs < rs) { secB(front, true); secB(rear, false); } else { secB(rear, false); secB(front, true); }
}
function frameOf(gx, gy, t, hl, f) {
  if (t.drive) {
    const p = toScreen(gx, gy), D = t.drive, g = (a, b) => [(a - b) * HW, (a + b) * HH];
    const ex = g(D.bx * hl, D.by * hl), ey = g(D.vx * f, D.vy * f);
    return (u, v, z) => [p.x + ex[0] * u + ey[0] * v, p.y + ex[1] * u + ey[1] * v - z];
  }
  const p = toScreen(gx, gy), alongX = t.axis === 'x';
  const ex = alongX ? [HW * hl, HH * hl] : [-HW * hl, HH * hl];
  const ey = alongX ? [-HW * f, HH * f] : [HW * f, HH * f];
  return (u, v, z) => [p.x + ex[0] * u + ey[0] * v, p.y + ex[1] * u + ey[1] * v - z];
}
function vbox(pt, u0, u1, z0, z1, col) {
  poly([pt(u0, 1, z0), pt(u1, 1, z0), pt(u1, 1, z1), pt(u0, 1, z1)], shade(col, -0.15));
  poly([pt(u1, -1, z0), pt(u1, 1, z0), pt(u1, 1, z1), pt(u1, -1, z1)], shade(col, -0.05));
  poly([pt(u0, -1, z1), pt(u1, -1, z1), pt(u1, 1, z1), pt(u0, 1, z1)], shade(col, 0.1));
}
// small effects: a puff of exhaust from a vehicle's tail pipe, a bit of dust kicked up by feet and hooves
function exhaust(pt, u, v, z, t, chance = 0.08) {
  if (ghost || !sim.speed || Math.random() > chance) return;
  const e = pt(u, v, z), fwd = t.dir > 0 ? 1 : -1;
  particles.push({ x: e[0], y: e[1], vx: -fwd * 0.15 + (Math.random() - 0.5) * 0.1, vy: -0.18, life: 0.9, col: 'rgba(120,118,112,0.55)', kind: 'puff', g: -0.002, r: 1.2 + Math.random() });
}
function footDust(x, y, chance = 0.04) {
  if (ghost || !sim.speed || !mapInfo().desert || Math.random() > chance) return;
  particles.push({ x: x + (Math.random() - 0.5) * 2, y, vx: (Math.random() - 0.5) * 0.3, vy: -0.12, life: 0.6, col: 'rgba(214,190,145,0.6)', kind: 'puff', g: 0, r: 0.9 + Math.random() * 0.8 });
}
// each kind of vehicle has its own recognisable lights at night
const LIGHT = { head: '235,242,255', tail: '255,50,40', amber: '255,165,30', warm: '255,214,140', led: '255,140,0' };
const night = () => nightFactor(S.hour) > 0.2;
function glow(p, r, col, a) { lights.push({ glow: true, x: p[0], y: p[1], r, col, a }); }
function headlight(pt, t, z, kind) {
  if (!night()) return;
  const f = t.dir > 0 ? 1 : -1;
  if (kind === 'bus') {
    // two wide headlights + orange LED destination sign
    glow(pt(f, -0.6, z), 12, LIGHT.head, 0.7); glow(pt(f, 0.6, z), 12, LIGHT.head, 0.7);
    glow(pt(f, 0, 12), 6, LIGHT.led, 0.9);
  } else if (kind === 'tram') {
    glow(pt(f, 0, z + 6), 14, LIGHT.warm, 0.7);
  } else if (kind === 'truck') {
    // amber roof marker lights + headlights
    glow(pt(f, -0.7, 14), 5, LIGHT.amber, 0.95); glow(pt(f, 0.7, 14), 5, LIGHT.amber, 0.95);
    glow(pt(f, 0, z), 14, LIGHT.head, 0.6);
  }
  glow(pt(-f, 0, z), 7, LIGHT.tail, 0.7);
}
// lit passenger windows (warm interior) for buses and trams
// lit windows along the flank v (+1 or -1): only ever the flank the camera sees, or the light floats over the roof
function litBand(pt, u0, u1, z0, z1, v = 1) {
  if (!night()) return;
  const g = (u, z) => { const q = pt(u, 1.01 * v, 0); return [q[0], q[1] - z]; };
  const L = [g(u0, z0), g(u1, z0), g(u1, z1), g(u0, z1)]; L.fill = '#ffe2a8'; lights.push(L);
}
// text painted flat on a vehicle side: a band from u0 to u1 at side v, between heights z0 and z1
function faceText(pt, u0, u1, v, z0, z1, text, bg, fg) {
  if (lod) return;
  let A = pt(u0, v, z0), B = pt(u1, v, z0);
  if (B[0] < A[0]) [A, B] = [B, A];
  const dx = B[0] - A[0], dy = B[1] - A[1], h = z1 - z0;
  if (dx < 5) return;
  ctx.save(); ctx.transform(1, dy / dx, 0, 1, A[0], A[1]);
  if (text === 'De Lijn') {
    // simple De Lijn-style badge: yellow tag with a black chevron and a black wordmark
    const w = Math.min(dx, h * 5.2), x0 = (dx - w) / 2;
    ctx.fillStyle = '#ffd400'; ctx.fillRect(x0, -h, w, h);
    ctx.fillStyle = '#111'; ctx.beginPath();
    ctx.moveTo(x0 + h * 0.25, -h * 0.85); ctx.lineTo(x0 + h * 0.75, -h * 0.5); ctx.lineTo(x0 + h * 0.25, -h * 0.15); ctx.lineTo(x0 + h * 0.45, -h * 0.5); ctx.closePath(); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = `900 ${h * 0.7}px Nunito, sans-serif`; ctx.fillText('De Lijn', x0 + h * 0.9, -h / 2 + 0.3, w - h * 1.1);
    ctx.restore(); return;
  }
  ctx.fillStyle = bg; ctx.fillRect(0, -h, dx, h);
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const size = Math.min(h * 0.85, dx / 4.2);
  ctx.font = `800 ${size}px Nunito, sans-serif`; ctx.fillText(text, dx / 2, -h / 2 + 0.3);
  ctx.restore();
}
// Official city symbols, borrowed from Wikimedia Commons (public domain, see assets/symbols/CREDITS.txt).
const SYMBOLS = {};
for (const c of ['antwerpen', 'gent', 'brussel']) { const im = new Image(); im.src = `assets/symbols/${c}.svg`; SYMBOLS[c] = im; }
// city symbols on the billboards: the real coat of arms / flag once loaded, a simple drawing until then.
// Layout on a W2 x H2 panel: variant 0 = emblem in a square on the left, two centred lines of text on the right;
// variant 1 = two centred lines over the whole panel.
function billboardArt(city, v, W2, H2) {
  const PAD = 2, ES = H2 - PAD * 2;                       // emblem square
  const EX = PAD + 1, EY = -H2 + PAD;                     // its top-left corner
  const TX0 = EX + ES + 2, TX1 = W2 - PAD;                // text column
  const line = (t, cx, cy, size, col, maxW, weight = 800) => {
    ctx.fillStyle = col; ctx.font = `${weight} ${size}px Fredoka, Nunito, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, cx, cy, maxW);
  };
  const twoLines = (a, b, x0, x1, ca, cb, sa, sb) => {
    const cx = (x0 + x1) / 2, w = x1 - x0, mid = -H2 / 2;
    line(a, cx, mid - sb * 0.55, sa, ca, w);
    line(b, cx, mid + sa * 0.55, sb, cb, w, 700);
  };
  // draw fn in a unit square (0..1) mapped onto the emblem area
  const emblem = (fn) => { ctx.save(); ctx.translate(EX, EY); ctx.scale(ES, ES); fn(); ctx.restore(); };
  const R = (x, y, w, h) => ctx.fillRect(x, y, w, h);
  const C = {
    antwerpen: { bg: '#c8202f', fg: '#f6f5f1', sub: '#ffd7d7', name: 'ANTWERPEN', tag: "'t Stad" },
    gent: { bg: '#16171a', fg: '#f2f2ee', sub: '#e2b23a', name: 'GENT', tag: 'Stad van de leeuw' },
    brussel: { bg: '#1f4fa0', fg: '#f2c230', sub: '#ffffff', name: 'BRUSSEL', tag: 'BRUXELLES' },
    oasis: { bg: '#c98a3e', fg: '#fff6e4', sub: '#2f5f5a', name: 'OASIS BAY', tag: 'Pearl of the dunes' },
  }[city] || { bg: '#1f4fa0', fg: '#f2c230', sub: '#fff', name: '', tag: '' };

  if (v === 1) {
    // welcome board: flag stripes top and bottom, centred text
    ctx.fillStyle = city === 'gent' ? '#f2f2ee' : city === 'brussel' ? '#f2c230' : '#f6f5f1'; R(0, -H2, W2, H2);
    ctx.fillStyle = C.bg; R(0, -H2, W2, 4); R(0, -4, W2, 4);
    twoLines('WELKOM IN', C.name, PAD, W2 - PAD, '#3b2f2a', C.bg, 3.8, 5.6);
    return;
  }
  ctx.fillStyle = C.bg; R(0, -H2, W2, H2);
  // thin divider between emblem and text
  ctx.fillStyle = 'rgba(255,255,255,0.25)'; R(TX0 - 1.2, -H2 + PAD + 1, 0.4, H2 - PAD * 2 - 2);
  const sym = SYMBOLS[city];
  if (sym && sym.complete && sym.naturalWidth) {
    // fit the real symbol inside the emblem square, on a light card so the colours stay true
    ctx.fillStyle = '#f7f4ec'; R(EX - 0.5, EY - 0.5, ES + 1, ES + 1);
    const k = Math.min((ES - 2) / sym.naturalWidth, (ES - 2) / sym.naturalHeight);
    const w = sym.naturalWidth * k, h = sym.naturalHeight * k;
    ctx.drawImage(sym, EX + (ES - w) / 2, EY + (ES - h) / 2, w, h);
    twoLines(C.name, C.tag, TX0, TX1, C.fg, C.sub, 5.4, 3.4);
    return;
  }
  emblem(() => {
    ctx.fillStyle = C.fg;
    if (city === 'antwerpen') {
      // silver castle with three towers, gate in red, two hands above
      R(0.14, 0.52, 0.72, 0.36);                                           // wall
      R(0.12, 0.34, 0.2, 0.2); R(0.4, 0.24, 0.2, 0.3); R(0.68, 0.34, 0.2, 0.2);   // towers
      for (const [x, y] of [[0.12, 0.3], [0.22, 0.3], [0.4, 0.2], [0.5, 0.2], [0.68, 0.3], [0.78, 0.3]]) R(x, y, 0.06, 0.05);  // battlements
      ctx.fillStyle = C.bg; R(0.44, 0.68, 0.12, 0.2); ctx.beginPath(); ctx.arc(0.5, 0.68, 0.06, Math.PI, 0); ctx.fill();
      R(0.18, 0.4, 0.06, 0.08); R(0.74, 0.4, 0.06, 0.08); R(0.47, 0.32, 0.06, 0.1);   // windows
      ctx.fillStyle = C.fg;
      for (const hx of [0.24, 0.76]) { ctx.beginPath(); ctx.ellipse(hx, 0.13, 0.07, 0.08, 0, 0, 7); ctx.fill(); R(hx - 0.07, 0.03, 0.14, 0.05); }
    } else if (city === 'gent') {
      // the crowned Ghent lion, rampant
      ctx.beginPath(); ctx.ellipse(0.45, 0.6, 0.18, 0.24, 0.15, 0, 7); ctx.fill();         // body
      ctx.beginPath(); ctx.arc(0.6, 0.3, 0.13, 0, 7); ctx.fill();                           // head
      R(0.32, 0.76, 0.08, 0.2); R(0.5, 0.76, 0.08, 0.2);                                   // hind legs
      R(0.6, 0.44, 0.26, 0.07); R(0.62, 0.56, 0.24, 0.07);                                 // raised paws
      ctx.strokeStyle = C.fg; ctx.lineWidth = 0.06; ctx.beginPath(); ctx.moveTo(0.3, 0.72); ctx.quadraticCurveTo(0.05, 0.55, 0.18, 0.28); ctx.stroke();  // tail
      ctx.fillStyle = C.sub; R(0.52, 0.12, 0.17, 0.06); for (const x of [0.52, 0.59, 0.65]) R(x, 0.07, 0.04, 0.06);   // crown
    } else {
      // the iris of the Brussels-Capital Region
      ctx.beginPath(); ctx.ellipse(0.5, 0.3, 0.1, 0.22, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(0.3, 0.52, 0.09, 0.2, -0.9, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(0.7, 0.52, 0.09, 0.2, 0.9, 0, 7); ctx.fill();
      R(0.26, 0.62, 0.48, 0.07); R(0.47, 0.66, 0.06, 0.3);
    }
  });
  twoLines(C.name, C.tag, TX0, TX1, C.fg, C.sub, 5.4, 3.4);
}
function glassBand(pt, u0, u1, z0, z1) {
  const g = (u) => pt(u, 1.01, 0);
  poly([[g(u0)[0], g(u0)[1] - z0], [g(u1)[0], g(u1)[1] - z0], [g(u1)[0], g(u1)[1] - z1], [g(u0)[0], g(u0)[1] - z1]], '#6f97b0', null);
}
// blue/red flashing lights for emergency vehicles
function beacons(pt, z, cols) {
  const on = Math.floor(time * 6) % 2;
  cols.forEach((c, k) => { const q = pt(-0.1 + k * 0.2, k ? 0.4 : -0.4, z); ctx.fillStyle = (k === on) ? c : '#3a3d42'; ctx.fillRect(q[0] - 1.2, q[1] - 1.2, 2.4, 1.8); if (k === on) lights.push({ glow: true, x: q[0], y: q[1], r: 9, col: c === '#2f6fff' ? '80,130,255' : '255,60,50', a: 0.8 }); });
}
const VEHICLES = {
  tank: MIL.tank, humvee: MIL.humvee, walker: MIL.walker,
  cart: ANIMALS.cart, goat: ANIMALS.goat,
  // a two-man foot patrol of the (made-up) Nahr al-Tamr guard, drawn in detail:
  // boots, knee pads, camo trousers, plate carrier with pouches, gloves, slung rifle,
  // helmet with goggles and a radio antenna
  patrol(gx, gy, t) {
    const pt = frameOf(gx, gy, t, 0.22, 0.12), fwd = t.dir > 0 ? 1 : -1;
    const CAMO = ['#b9a173', '#a38a5c', '#c8b488'], DARK = '#5b5240', SKIN = ['#e0b48a', '#c68c5e', '#8d5a3b'];
    for (const [u, k] of [[-0.7, 0], [0.7, 1]]) {
      const ph = time * 7 + t.seed + k * 1.7, step = Math.sin(ph), bob = Math.abs(Math.cos(ph)) * 0.4;
      const foot = pt(u, 0, 0), hip = pt(u, 0, 6 + bob), sh = pt(u, 0, 10.6 + bob), head = pt(u, 0, 12.8 + bob);
      const skin = SKIN[(Math.floor(t.seed * 3) + k) % 3];
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.beginPath(); ctx.ellipse(foot[0], foot[1] + 0.4, 2.6, 1, 0, 0, 7); ctx.fill();
      footDust(foot[0], foot[1], 0.02);
      // legs: trousers, knee pads, boots (back leg first, darker)
      for (const [s2, shadeK] of [[-1, -0.18], [1, 0]]) {
        const fx = foot[0] + step * 1.6 * s2, kx = (hip[0] + fx) / 2 + 0.3 * s2, ky = (hip[1] + foot[1]) / 2;
        ctx.strokeStyle = shade(CAMO[1], shadeK); ctx.lineWidth = 1.5; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(hip[0], hip[1]); ctx.lineTo(kx, ky); ctx.lineTo(fx, foot[1] - 0.9); ctx.stroke();
        ctx.fillStyle = '#4b4636'; ctx.beginPath(); ctx.arc(kx, ky, 0.65, 0, 7); ctx.fill();                       // knee pad
        ctx.fillStyle = '#5a4630'; ctx.fillRect(fx - 0.9 + fwd * 0.3, foot[1] - 1.2, 1.9, 1.2);                   // boot
      }
      ctx.lineCap = 'butt';
      // torso: camo shirt, then the plate carrier with three magazine pouches and a belt
      ctx.fillStyle = CAMO[0]; ctx.fillRect(sh[0] - 1.8, sh[1], 3.6, hip[1] - sh[1]);
      ctx.fillStyle = CAMO[2]; ctx.fillRect(sh[0] - 1.8, sh[1] + 1.2, 1.2, 1.4); ctx.fillStyle = CAMO[1]; ctx.fillRect(sh[0] + 0.4, sh[1] + 2.6, 1.3, 1.2);   // camo blotches
      ctx.fillStyle = '#7a6d4e'; ctx.fillRect(sh[0] - 1.6, sh[1] + 0.5, 3.2, 3.3);                               // vest
      ctx.fillStyle = '#665a3f'; for (let m = 0; m < 3; m++) ctx.fillRect(sh[0] - 1.45 + m * 1.05, sh[1] + 2.4, 0.85, 1.3);   // pouches
      ctx.fillStyle = '#3e3829'; ctx.fillRect(sh[0] - 1.8, hip[1] - 0.6, 3.6, 0.6);                                // belt
      ctx.fillStyle = '#c9b06a'; ctx.fillRect(sh[0] + 0.5, sh[1] + 0.8, 0.8, 0.6);                                // shoulder patch
      // slung rifle across the chest, muzzle pointing down
      ctx.strokeStyle = '#2b2b2a'; ctx.lineWidth = 0.75; ctx.beginPath(); ctx.moveTo(sh[0] - 2.2, sh[1] + 0.6); ctx.lineTo(sh[0] + 1.6, hip[1] + 0.6); ctx.stroke();
      ctx.fillStyle = '#2b2b2a'; ctx.fillRect(sh[0] - 0.4, sh[1] + 2.2, 0.9, 1.4);
      // arms: both hands on the slung rifle (gloved), swaying a little with each step
      const sway = step * 0.25;
      ctx.strokeStyle = CAMO[0]; ctx.lineWidth = 1.1; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sh[0] - 1.7, sh[1] + 0.6); ctx.lineTo(sh[0] - 1.2 + sway, sh[1] + 3.2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(sh[0] + 1.7, sh[1] + 0.6); ctx.lineTo(sh[0] + 0.9 + sway, sh[1] + 2.4); ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.fillStyle = '#3e3829'; ctx.beginPath(); ctx.arc(sh[0] - 1.2 + sway, sh[1] + 3.3, 0.55, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(sh[0] + 0.9 + sway, sh[1] + 2.5, 0.55, 0, 7); ctx.fill();
      // head: face, helmet with cover, goggles on the brim and a radio antenna
      ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(head[0], head[1], 1.45, 0, 7); ctx.fill();
      ctx.fillStyle = CAMO[1]; ctx.beginPath(); ctx.arc(head[0], head[1] - 0.3, 1.75, Math.PI, 0); ctx.fill(); ctx.fillRect(head[0] - 1.9, head[1] - 0.45, 3.8, 0.5);
      ctx.fillStyle = '#2f3a3f'; ctx.fillRect(head[0] - 1.2, head[1] - 1.7, 2.4, 0.6);                             // goggles
      ctx.fillStyle = '#7fb3c8'; ctx.fillRect(head[0] - 1, head[1] - 1.6, 0.8, 0.4); ctx.fillRect(head[0] + 0.2, head[1] - 1.6, 0.8, 0.4);
      ctx.strokeStyle = '#2b2b2a'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(sh[0] - 1.4, sh[1] + 0.4); ctx.lineTo(sh[0] - 2.2, sh[1] - 4.5); ctx.stroke();   // antenna
    }
  },
  taxi(gx, gy, t) {
    car(gx, gy, t, (R, M) => {
      // roof sign on two feet, a chequered belt along the doors
      R.box(-2.6, 0.2, -1.6, 1.6, M.roof, M.roof + 0.3, '#2b2d31', { layer: 2 });
      R.box(-2.8, 0.4, -1.8, 1.8, M.roof + 0.3, M.roof + 2.2, '#f2c94c', { layer: 2, bias: 0.1 });
      for (let k = 0; k < 14; k++) R.side(-M.L + 2 + k * 1.3, -M.L + 3.3 + k * 1.3, 3.0, 3.6, M.W + 0.05, k % 2 ? '#1e1f22' : '#f2c94c', { flat: true });
    });
    if (night()) glow(frameOf(gx, gy, t, 1, 1)(0, 0, CAR_MODEL[t.model].roof + 1.5), 6, LIGHT.warm, 0.8);
  },
  police(gx, gy, t) {
    car(gx, gy, t, (R, M) => {
      // blue and fluorescent yellow battenburg band, POLITIE on the doors, a light bar on the roof
      for (let k = 0; k < 14; k++) for (let r = 0; r < 2; r++) R.side(-M.L + 1.5 + k * 1.4, -M.L + 2.9 + k * 1.4, 2.4 + r * 0.9, 3.3 + r * 0.9, M.W + 0.05, (k + r) % 2 ? '#2f4fa8' : '#d8f03a', { flat: true });
      lightBar(R, (M.ws[1] + M.rw[0]) / 2 + 1, M.roof, M.W - 2, ['#2f6fff', '#2f6fff'], 1.6);
    });
  },
  ambulance(gx, gy, t) {
    VEH3D.ambulance(gx, gy, t);
  },
  fire(gx, gy, t) {
    VEH3D.fire(gx, gy, t);
  },
  moto: TWO_WHEELS.moto, vespa: TWO_WHEELS.vespa, escooter: TWO_WHEELS.escooter,
  bus(gx, gy, t) {
    VEH3D.bus(gx, gy, t);
  },
  tram(gx, gy, t) {
    const f = t.dir > 0 ? 1 : -1, d = t.axis === 'x' ? [f, 0] : [0, f], at = (k) => ({ gx: gx + d[0] * k, gy: gy + d[1] * k, dx: d[0], dy: d[1] });
    tramCurved(at(0.48), at(-0.48), { ...t, ox: -1, px: gx, py: gy, nx: gx + d[0], ny: gy + d[1] });
  },
  truck(gx, gy, t) {
    VEH3D.truck(gx, gy, t);
  },
  bike: TWO_WHEELS.bike,
};

const BOAT_HULLS = ['#2f4f7a', '#8b1e22', '#1e1f22', '#3d6b4f', '#f1f1ee'];
// A Dutch-style motor launch, built on the rig like the road vehicles: a flared hull with a pointed bow, boot-top and
// sheer stripes, a teak deck with a rubbing strake, a wheelhouse with a raked windscreen and side windows, a roof with
// a radar bar that turns, a mast with navigation lights, railings at the bow, a lifebuoy, a fender or two and the
// ensign at the stern. It sits in the water by its waterline, rises and falls on the swell and pitches and rolls with it.
// The wake and the bow wave grow with its speed.
GALLERY_EXTRA.launch = (t) => boat({ gx: 0, gy: 0, dx: 1, dy: 0 }, { lane: Math.floor(t.seed * 10), sp: 0.5 });
function boat(pose, b) {
  const lift = waterLift(pose.gx, pose.gy), rd = ride(pose.gx, pose.gy, pose.dx, pose.dy, b.lane, 0.3 + 0.7 * (b.v ?? 1));   // waiting: rides the swell less
  const P0 = { ...pose, sink: WD - lift - rd.rise, pitch: rd.pitch, roll: rd.roll };
  const R = rig(pose.gx, pose.gy, { seed: b.lane }, P0), hull = BOAT_HULLS[b.lane % BOAT_HULLS.length], light = hull === '#f1f1ee';
  const sp = Math.min(1, (b.sp || 0.5) * (b.v ?? 1) * (sim.speed ? 1 : 0)), K = R.K;
  // water around it: wake from the stern, a bow wave and a dark band where the hull meets the water
  const W0 = frameAng(pose, 1, 1, WD - lift - rd.rise);
  const w = (x, y) => W0(x / K, y / K, 0);
  if (sp > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 0.9; ctx.lineCap = 'round';
    for (const v of [-1, 1]) { ctx.beginPath(); const A = w(-13, v * 3.5), M = w(-24, v * 7), B = w(-36, v * 12); ctx.moveTo(A[0], A[1]); ctx.quadraticCurveTo(M[0], M[1], B[0], B[1]); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2.2;
    ctx.beginPath(); const s0 = w(-14, 0), s1 = w(-30, 0); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.8;
    for (const v of [-1, 1]) { ctx.beginPath(); const A = w(14, 0), B = w(8, v * 6.5); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); }
    ctx.lineCap = 'butt';
  }
  // hull plan at the waterline (z 0) and at the deck (z 4.4): stern transom, full midships, pointed bow
  const WL = [[-13, -4.4], [-4, -4.9], [5, -4.4], [10.5, -2.6], [13.2, 0], [10.5, 2.6], [5, 4.4], [-4, 4.9], [-13, 4.4]];
  const DK = [[-14, -5.1], [-4, -5.6], [5, -5.2], [11, -3.2], [15.2, 0], [11, 3.2], [5, 5.2], [-4, 5.6], [-14, 5.1]];
  const ZD = (x) => 4.4 + Math.max(0, x - 4) * 0.12;                   // sheer: the deck rises towards the bow
  const band = (z0, z1, col, o = {}) => {
    for (let i = 0; i < WL.length - 1; i++) {
      const lerp = (z, k) => { const u = z / ZD(DK[k][0]); return [WL[k][0] + (DK[k][0] - WL[k][0]) * u, WL[k][1] + (DK[k][1] - WL[k][1]) * u, z]; };
      const za0 = Math.min(z0, ZD(DK[i][0])), za1 = Math.min(z1, ZD(DK[i][0])), zb0 = Math.min(z0, ZD(DK[i + 1][0])), zb1 = Math.min(z1, ZD(DK[i + 1][0]));
      const a0 = lerp(za0, i), b0 = lerp(zb0, i + 1), b1 = lerp(zb1, i + 1), a1 = lerp(za1, i);
      const ex = b0[0] - a0[0], ey = b0[1] - a0[1], n = [ey, -ex, 0.35 * Math.hypot(ex, ey)];   // outward (the plan runs clockwise)
      R.face([a0, b0, b1, a1], n, col, { layer: 1, ...o });
    }
    // transom
    const t0 = WL[0], t1 = WL[WL.length - 1], d0 = DK[0], d1 = DK[DK.length - 1];
    const at = (p, q, z) => { const u = Math.min(1, z / 4.4); return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, Math.min(z, 4.4)]; };
    R.face([at(t0, d0, z0), at(t1, d1, z0), at(t1, d1, z1), at(t0, d0, z1)], [-1, 0, 0.2], col, { layer: 1, ...o });
  };
  band(0, 0.9, '#8f2a22');                                              // boot-top (antifouling)
  band(0.9, 3.7, hull);
  band(3.7, 4.6, light ? '#2f4f7a' : '#f1f1ee', { lift: 0.04 });        // sheer stripe
  // deck, rubbing strake, toe rail
  R.face(DK.map(([x, y]) => [x, y * 0.97, ZD(x) + 0.05]), [0, 0, 1], '#c9a87a', { layer: 1 });
  for (let i = 0; i < DK.length - 1; i++) { const a = DK[i], c = DK[i + 1]; R.line([a[0], a[1], ZD(a[0]) + 0.5], [c[0], c[1], ZD(c[0]) + 0.5], '#8a6a44', 0.45, { layer: 2, keep: true }); }
  if (!lod) for (let x = -12; x <= 12; x += 3) R.line([x, 0, ZD(x) + 0.08], [x + 2.4, 0, ZD(x) + 0.08], 'rgba(110,80,50,0.35)', 0.15, { layer: 1, bias: 0.02 });
  // wheelhouse: walls, a raked windscreen, side windows with mullions, a door, the roof with an overhang
  const C0 = -9.5, C1 = 1.5, CW = 3.9, CZ0 = 4.5, CZ1 = 10;
  R.box(C0, C1 - 1.4, -CW, CW, CZ0, CZ1, '#f4f2ec', { layer: 1 });
  R.face([[C1 - 1.4, -CW, CZ0], [C1 + 0.8, -CW, CZ0], [C1 + 0.8, CW, CZ0], [C1 - 1.4, CW, CZ0]], [0, 0, -1], '#f4f2ec', { layer: 1, two: true });
  R.face([[C1 + 0.8, -CW, CZ0], [C1 + 0.8, CW, CZ0], [C1 - 1.4, CW, CZ1], [C1 - 1.4, -CW, CZ1]], [1, 0, 0.45], '#5d86a0', { layer: 1, flat: true });   // windscreen
  for (const v of [-1, 1]) R.face([[C1 + 0.8, v * CW, CZ0], [C1 - 1.4, v * CW, CZ0], [C1 - 1.4, v * CW, CZ1]], [0, v, 0], '#f4f2ec', { layer: 1 });
  for (const v of [-1, 1]) {
    for (let k = 0; k < 3; k++) { const x0 = C0 + 1 + k * 2.6; R.face([[x0, v * (CW + 0.02), 6.6], [x0 + 2, v * (CW + 0.02), 6.6], [x0 + 2, v * (CW + 0.02), 9.1], [x0, v * (CW + 0.02), 9.1]], [0, v, 0], '#4f7d99', { layer: 2, flat: true, bias: 0.02 }); }
    R.face([[C1 - 1.2, v * (CW + 0.02), 5], [C1 - 0.2, v * (CW + 0.02), 5], [C1 - 0.2, v * (CW + 0.02), 6.4], [C1 - 1.2, v * (CW + 0.02), 6.4]], [0, v, 0], '#2b2d31', { layer: 2, flat: true, bias: 0.02 });
  }
  R.face([[C0 - 0.02, -1.2, 4.6], [C0 - 0.02, 1.2, 4.6], [C0 - 0.02, 1.2, 8.8], [C0 - 0.02, -1.2, 8.8]], [-1, 0, 0], '#8b5a2b', { layer: 2, flat: true, bias: 0.02 });   // aft door
  R.box(C0 - 0.8, C1 + 0.6, -CW - 0.5, CW + 0.5, CZ1, CZ1 + 0.7, '#e3e1da', { layer: 2 });
  // radar bar on a short arch, turning; mast with the masthead light; navigation light boxes on the roof sides
  R.box(-6.2, -5.4, -0.4, 0.4, CZ1 + 0.7, CZ1 + 3.2, '#d9d7d0', { layer: 2 });
  if (!lod) { const a = time * 3.2 * (sim.speed ? 1 : 0) + b.lane; R.line([-5.8 - Math.cos(a) * 2.6, -Math.sin(a) * 2.6, CZ1 + 3.5], [-5.8 + Math.cos(a) * 2.6, Math.sin(a) * 2.6, CZ1 + 3.5], '#2b2d31', 0.7, { layer: 2 }); }
  R.box(-2.4, -1.9, -0.25, 0.25, CZ1 + 0.7, CZ1 + 7.5, '#3a3d42', { layer: 2 });
  R.box(-2.6, -1.7, -0.45, 0.45, CZ1 + 7.5, CZ1 + 8.3, '#f4f2ec', { layer: 2 });
  for (const v of [-1, 1]) R.box(-0.8, 0.6, v * (CW + 0.5) - 0.35, v * (CW + 0.5) + 0.35, CZ1 + 0.7, CZ1 + 1.6, v > 0 ? '#2fa35a' : '#c8202f', { layer: 2, flat: true });
  // bow: railing (pulpit) on posts, an anchor on the stem, a mooring cleat
  if (!lod) {
    const rail = [[3, -4.4], [8, -2.9], [11.6, -1.1], [12.6, 0], [11.6, 1.1], [8, 2.9], [3, 4.4]];
    for (const [x, y] of rail) R.line([x, y, ZD(x)], [x, y, ZD(x) + 2.4], '#c9ccd1', 0.3, { layer: 2 });
    for (let i = 0; i < rail.length - 1; i++) { const a = rail[i], c = rail[i + 1]; R.line([a[0], a[1], ZD(a[0]) + 2.4], [c[0], c[1], ZD(c[0]) + 2.4], '#c9ccd1', 0.32, { layer: 2 }); }
    R.box(12.4, 13.4, -0.5, 0.5, ZD(13) - 2.2, ZD(13) - 0.8, '#55585e', { layer: 2 });
    // stern rail, fenders on the visible flank, lifebuoy on the wheelhouse
    for (const y of [-4.2, -1.4, 1.4, 4.2]) R.line([-13.6, y, 4.4], [-13.6, y, 6.4], '#c9ccd1', 0.3, { layer: 2 });
    R.line([-13.6, -4.6, 6.4], [-13.6, 4.6, 6.4], '#c9ccd1', 0.32, { layer: 2 });
    R.ring(C0 + 4, CW + 0.15, 1.15, '#f26b3a', 0.9);
    for (const x of [-7, 2]) R.ball([x, 5.7, 2.2], 0.9, '#2b3a4a', { layer: 2 });
  }
  // the ensign at the stern: the national flag on the Belgian maps, a red one elsewhere
  const fz = 9.5, FL = isBelgian() ? ['#1e1f22', '#f2c230', '#c8202f'] : ['#c8202f', '#c8202f', '#f4f2ec'];
  R.line([-14.2, 0, 4.4], [-14.6, 0, fz + 1], '#6e4a2a', 0.45, { layer: 2, keep: true });
  const flap = Math.sin(time * 6 + b.lane) * 0.4;
  for (let k = 0; k < 3; k++) R.face([[-14.6 - k * 1.1, flap * k, fz - 1.8], [-15.7 - k * 1.1, flap * (k + 1), fz - 1.8], [-15.7 - k * 1.1, flap * (k + 1), fz + 0.6], [-14.6 - k * 1.1, flap * k, fz + 0.6]], [0, 1, 0], FL[k], { layer: 2, flat: true, two: true });
  // someone at the helm, seen through the windscreen
  R.ball([C1 - 3.2, 0.6, 8.3], 1.0, '#e0b48a', { layer: 1, bias: 0.3, cap: 'cap', capCol: '#2f4f7a' });
  if (mapInfo().fishing && !lod) {
    // fishing gear: a boom off the stern with a net trailing behind
    R.line([-11, 0, 4.6], [-20, 3, 9], '#5a3d22', 0.6, { layer: 2 });
    for (let k = 0; k < 4; k++) R.line([-20 + k * 0.6, 3 - k * 0.8, 9 - k * 1.8], [-26 - k, 2 - k * 1.2, 0.2], 'rgba(70,60,50,0.55)', 0.35, { layer: 2 });
  }
  R.draw();
  if (night()) {
    glow(R.P(-2.15, 0, CZ1 + 8), 4, '255,250,235', 0.9);                // masthead
    glow(R.P(-0.1, CW + 0.5, CZ1 + 1.2), 3.5, '80,230,120', 0.9);       // starboard
    glow(R.P(-0.1, -CW - 0.5, CZ1 + 1.2), 3.5, '255,60,50', 0.9);       // port
    glow(R.P(-14, 0, 5), 3, '255,250,235', 0.8);                        // stern
    glow(R.P(C0 + 4, 0, 8), 8, LIGHT.warm, 0.5);                        // wheelhouse lights
  }
}

// ---------- buildings ----------
// draw fn with every height multiplied by TALL (footprint unchanged); fixes up night lights too
let tallK = 1;   // how much the building being drawn is scaled up (people inside it keep their own size)
function tall(p, fn, k = 1, T = TALL) {
  // k scales the whole building (footprint and height) for landmarks that span k x k tiles
  const n0 = lights.length;
  ctx.save();
  ctx.translate(p.x, p.y); ctx.scale(k, T * k); ctx.translate(-p.x, -p.y);
  HH = HH0 / T; const k0 = tallK; tallK = k;
  try { fn(); } finally { HH = HH0; tallK = k0; ctx.restore(); }
  const X = (x) => p.x + (x - p.x) * k, Y = (y) => p.y + (y - p.y) * T * k;
  for (let i = n0; i < lights.length; i++) {
    const L = lights[i];
    if (L.glow) { L.x = X(L.x); L.y = Y(L.y); L.r *= k; } else for (const q of L) { q[0] = X(q[0]); q[1] = Y(q[1]); }
  }
}
// style -> number of look-alike variants kept as sprites

// ---------- desert tone: on desert maps every building except the glass skyscrapers is painted in beige ----------
// While a building draws, colours set on the canvas are mapped to a sand/beige tone of the same brightness.
// Glass (clearly blue) and see-through shading are left alone.
const NO_BEIGE = new Set(['sky', 'office', 'flag', 'billboard', 'crane', 'containers', 'solar', 'wind', 'lamp', 'mountain']);
let beigeOn = false;
const beigeCache = new Map();
function toBeige(v) {
  let out = beigeCache.get(v); if (out) return out;
  out = v;
  let r, g, b, a = 1, m;
  if ((m = /^#([0-9a-f]{6})$/i.exec(v))) { const n = parseInt(m[1], 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  else if ((m = /^#([0-9a-f]{3})$/i.exec(v))) { r = parseInt(m[1][0] + m[1][0], 16); g = parseInt(m[1][1] + m[1][1], 16); b = parseInt(m[1][2] + m[1][2], 16); }
  else if ((m = /^rgba?\(([^)]+)\)$/i.exec(v))) { const q = m[1].split(',').map(Number); [r, g, b] = q; if (q.length > 3) a = q[3]; }
  if (r != null && a > 0.6 && !(b > r + 18 && b >= g)) {
    const L = (0.3 * r + 0.59 * g + 0.11 * b) / 255;                 // keep how light or dark it was
    const k = 0.35 + L * 0.75;
    const R = Math.min(255, Math.round(232 * k)), G = Math.min(255, Math.round(208 * k)), B = Math.min(255, Math.round(166 * k));
    out = a < 1 ? `rgba(${R},${G},${B},${a})` : `rgb(${R},${G},${B})`;
  }
  beigeCache.set(v, out);
  return out;
}
{
  const proto = CanvasRenderingContext2D.prototype, d = Object.getOwnPropertyDescriptor(proto, 'fillStyle');
  Object.defineProperty(proto, 'fillStyle', { configurable: true, get() { return d.get.call(this); }, set(v) { d.set.call(this, beigeOn && typeof v === 'string' ? toBeige(v) : v); } });
  // walls are painted with gradients, so their colour stops get the same treatment
  const add = CanvasGradient.prototype.addColorStop;
  CanvasGradient.prototype.addColorStop = function (o, c) { return add.call(this, o, beigeOn && typeof c === 'string' ? toBeige(c) : c); };
}
const beigeFor = (def) => !!mapInfo().desert && !NO_BEIGE.has(def.style);
// Neighbourhoods: the city is cut into blocks of about 7×7 lots, and each block has one building character, so a street
// reads as one place. The types of building stay mixed (houses, flats, shops and offices side by side); only the
// materials, colours and roofs follow the neighbourhood, and one building in six still breaks the pattern.
const DISTRICTS = [
  { id: 'oud', walls: ['#a85c45', '#9c5440', '#b86e52', '#8f4f3c', '#c47a5c'], roof: 'step', flats: ['#a8644a', '#8f5a45', '#b9a48c'],
    glass: ['#8a8574', '#7d8a86', '#9a8f7a'], plinth: '#8f4f3c', villa: ['#b86e52', '#a85c45', '#efe7d8'], villaRoof: ['#a9483a', '#5d5f66'], ind: ['#9c5440', '#a85c45', '#8f6a55'] },              // old core: red brick, stepped gables
  { id: 'belle', walls: ['#efe7d8', '#e2d6c0', '#f2e9d2', '#d7c4a3', '#e8dcc8'], roof: 'slate', flats: ['#e8e2d4', '#e2d6c0', '#d8cfbd'],
    glass: ['#9aa8b8', '#a6b0b4', '#8f9ea6'], plinth: '#cfc3a8', villa: ['#efe7d8', '#f4f2ec', '#e2d6c0'], villaRoof: ['#3f4248', '#5d5f66'], ind: ['#c9bfa8', '#b7b0a2', '#d1c7b0'] },         // 19th-century plaster, slate roofs, cornices
  { id: 'arbeid', walls: ['#7d4a38', '#8f6a55', '#6e4434', '#94604a', '#835542'], roof: 'tile', flats: ['#8f5a45', '#9a8f84', '#a8644a'],
    glass: ['#6f7f86', '#76848a', '#68777e'], plinth: '#6e4434', villa: ['#94604a', '#8f6a55', '#d9b99a'], villaRoof: ['#a9483a', '#9a4434'], ind: ['#7d4a38', '#8f6a55', '#6e4434'] },          // workers' streets: dark brick, tiled roofs
  { id: 'modern', walls: ['#cfd3d6', '#e6e6e2', '#b7c2c4', '#d8d6cf', '#c4bfb4'], roof: 'flat', flats: ['#cfd3d6', '#b7c2c4', '#e8e2d4', '#9a8f84'],
    glass: ['#7f9fb8', '#6f8fa6', '#8aa6a0'], plinth: '#5d6168', villa: ['#f4f2ec', '#e6e6e2', '#cfd3d6'], villaRoof: ['#3f4248', '#55585e'], ind: ['#9aa3ab', '#a9a6a0', '#b7c2c4'] }, // post-war and new: light render, flat roofs
];
let DIST = null;
function districtAt(x, y) {
  const h = hash(Math.floor(x / 7) * 31 + Math.floor(y / 7) * 977 + (S.map || '').length * 7);
  return DISTRICTS[h % DISTRICTS.length];
}
const SPRITE_STYLES = { row: 48, flat: 32, apt: 60, office: 32, villa: 24, industry: 16 };
// floor counts come from their own hash of the seed, so height does not move in step with colour or layout
const storeys = (seed, salt, lo, hi) => lo + (hash(seed * 97 + salt) >>> 0) % (hi - lo + 1);
const BG_TALL = 1.05;   // ordinary buildings: (almost) true height
const SPR_W = 90, SPR_H = 230, SPR_OX = 45, SPR_OY = 210, SPR_RES = 3;
const spriteCache = new Map();
// the three Belgian cities get geranium window boxes and striped shop awnings on their old houses
const isBelgian = () => S.map === 'antwerpen' || S.map === 'brussel' || S.map === 'gent';
// geranium window boxes under the upper windows of some houses, and a striped awning over the shop window
// on the ground floor of others (the left face is the street side we look at)
function facadeDetail(cx, cy, f, h, s2) {
  if (s2 % 3 === 0) for (let r = 1; r < h / 11 - 1; r++) for (const u of [0.2, 0.58]) {
    const z = 6 + r * 11, q0 = onR(cx, cy, f, u), q1 = onR(cx, cy, f, u + 0.25);
    poly([[q0[0], q0[1] - z + 0.4], [q1[0], q1[1] - z + 0.4], [q1[0] + 0.6, q1[1] - z + 1.6], [q0[0] + 0.6, q0[1] - z + 1.6]], '#6b4a2b', null);
    for (let k = 0; k < 4; k++) { const m = lerp(q0, q1, (k + 0.5) / 4); ctx.fillStyle = k % 2 ? '#d8342c' : '#4f8a3c'; ctx.beginPath(); ctx.arc(m[0] + 0.3, m[1] - z - 0.2, 0.75, 0, 7); ctx.fill(); }
  }
  if (s2 % 5 === 1) {
    const cols = [['#2f6b4a', '#f1ece0'], ['#a8322c', '#f1ece0'], ['#2e5a8a', '#f1ece0']][s2 % 3], n = 6, z0 = 11.5, z1 = 9;
    for (let k = 0; k < n; k++) {
      const a0 = onL(cx, cy, f, 0.12 + 0.76 * k / n), a1 = onL(cx, cy, f, 0.12 + 0.76 * (k + 1) / n);
      poly([[a0[0], a0[1] - z0], [a1[0], a1[1] - z0], [a1[0] - 2.2, a1[1] - z1 + 1.2], [a0[0] - 2.2, a0[1] - z1 + 1.2]], cols[k % 2], 'rgba(40,30,20,0.35)', 0.25);
    }
  }
}
function buildingSprite(def, variant) {
  const key = def.style + variant + (beigeFor(def) ? ':beige' : '') + (isBelgian() ? ':be' : '') + (DIST ? ':' + DIST.id : '');
  let sp = spriteCache.get(key);
  if (sp) return sp;
  const c = document.createElement('canvas'); c.width = SPR_W * SPR_RES; c.height = SPR_H * SPR_RES;
  const g = boundsTracker(c.getContext('2d'));
  const main = ctx, n0 = lights.length, wasLod = lod, wasGhost = ghost;
  ctx = g; lod = false; ghost = false;
  try {
    g.setTransform(SPR_RES, 0, 0, SPR_RES, SPR_OX * SPR_RES, SPR_OY * SPR_RES);
    const p = { x: 0, y: 0 };
    // draw with lit = true so the lit windows are recorded (relative to the base point); the picture itself shows them unlit
    beigeOn = beigeFor(def);
    tall(p, () => STYLES[def.style](0, 0, def, variant, true, { i: -1, id: variant }), 1, BG_TALL);
  } finally { ctx = main; lod = wasLod; ghost = wasGhost; beigeOn = false; }
  const rec = lights.splice(n0);
  // remember the painted part, so baked copies of this picture can be cropped tight
  const B = g.bounds;
  if (!B.bad && B.x0 < B.x1) c.crop = { x0: Math.max(0, B.x0 - 3), y0: Math.max(0, B.y0 - 3), x1: Math.min(c.width, B.x1 + 3), y1: Math.min(c.height, B.y1 + 3) };
  sp = { canvas: c, lights: rec };
  spriteCache.set(key, sp);
  return sp;
}
// the same picture for the night layer: only the lit panes, with everything drawn over them cut away again
function spriteGlow(sp, def, variant) {
  const c = document.createElement('canvas'); c.width = SPR_W * SPR_RES; c.height = SPR_H * SPR_RES;
  const g = c.getContext('2d'), main = ctx, n0 = lights.length, wasLod = lod, wasGhost = ghost;
  ctx = g; lod = false; ghost = true;
  try {
    g.setTransform(SPR_RES, 0, 0, SPR_RES, SPR_OX * SPR_RES, SPR_OY * SPR_RES); g.globalCompositeOperation = 'destination-out';
    tall({ x: 0, y: 0 }, () => STYLES[def.style](0, 0, def, variant, true, { i: -1, id: variant }), 1, BG_TALL);
  } finally { ctx = main; lod = wasLod; ghost = wasGhost; lights.length = n0; }
  c.crop = sp.canvas.crop;
  return c;
}
const POP_T = 0.85;
function drawBuilding(b) { drawBuildingBody(b); drawLive(b); drawBadges(b); }
// seconds since the building was placed (it springs up during the first POP_T seconds)
function buildingAge(b) {
  if (!b.born || b.born > performance.now()) b.born = performance.now() - 5000;
  return (performance.now() - b.born) / 1000;
}
// the building itself: everything that can be baked into a cached picture
function drawBuildingBody(b) {
  const def = BUILDINGS[b.type], k = b.size || 1;
  const p = toScreen(b.x + k / 2, b.y + k / 2);
  const age = buildingAge(b);
  const pop = age < POP_T && !CALM ? Math.max(0.02, 1 - Math.exp(-6.2 * age) * Math.cos(11.5 * age)) : 1;   // springs up, overshoots a little, settles
  const lit = nightFactor(S.hour) > 0.2 && efficiency(b) > 0;
  const seed = hash(b.id);
  ctx.save();
  ctx.translate(p.x, p.y); ctx.scale(1, pop); ctx.translate(-p.x, -p.y);
  // soft shadow + lot (drawn before the tall stretch)
  ctx.fillStyle = 'rgba(0,0,0,0.10)';
  ctx.beginPath(); ctx.ellipse(p.x, p.y + 1, HW * 0.55, HH * 0.55, 0, 0, 7); ctx.fill();
  if (ui.selected === b.i) poly([[p.x, p.y - HH * k], [p.x + HW * k, p.y], [p.x, p.y + HH * k], [p.x - HW * k, p.y]], 'rgba(255,255,255,0.5)', '#3b2f2a', 2);
  const S2 = STYLES[styleOf(def)] || STYLES.gable;
  const beige = beigeFor(def);
  if (SPRITE_STYLES[styleOf(def)] && k === 1 && pop === 1) {
    // static background buildings come from a pre-drawn picture (with their lit windows remembered)
    DIST = hash(seed * 7 + 3) % 6 === 0 ? null : districtAt(b.x, b.y);
    const sp = buildingSprite(def, seed % SPRITE_STYLES[def.style]);
    if (lit && ghost && !sp.glow) sp.glow = spriteGlow(sp, def, seed % SPRITE_STYLES[def.style]);
    DIST = null;
    ctx.drawImage(sp.canvas, p.x - SPR_OX, p.y - SPR_OY, SPR_W, SPR_H);
    if (lit && ghost) {
      const op = ctx.globalCompositeOperation; ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(sp.glow, p.x - SPR_OX, p.y - SPR_OY, SPR_W, SPR_H); ctx.globalCompositeOperation = op;
      if (sp.lights.length) Array.prototype.push.call(lights, sp.lights[0]);      // tells the bake that this picture has light
    } else if (lit) for (const L of sp.lights) lights.push(L.glow ? { ...L, x: L.x + p.x, y: L.y + p.y } : Object.assign(L.map(([x, y]) => [x + p.x, y + p.y]), { fill: L.fill }));
  } else { beigeOn = beige; try { tall(p, () => { S2(p.x, p.y, def, seed, lit, b); if (k > 1 && DETAIL[styleOf(def)]) DETAIL[styleOf(def)](p.x, p.y, def, seed, lit, b); }, k); } finally { beigeOn = false; } }
  ctx.restore();
}
// status badges above a building (animated, always drawn live)
function drawBadges(b) {
  const def = BUILDINGS[b.type], k = b.size || 1;
  const p = toScreen(b.x + k / 2, b.y + k / 2);
  if (b.wreck) return;                    // collapsing buildings get no status badges
  if (b.damaged) {
    // scorched and smoking until somebody repairs it
    ctx.fillStyle = 'rgba(40,30,25,0.28)'; ctx.beginPath(); ctx.ellipse(p.x, p.y, HW * 0.6 * k, HH * 0.6 * k, 0, 0, 7); ctx.fill();
    if (!ghost && Math.random() < 0.1) particles.push({ x: p.x + (Math.random() - 0.5) * 16 * k, y: p.y - 30 - Math.random() * 20, vx: 0.2, vy: -0.6, life: 1.4, col: '#6b6560', kind: 'puff', g: -0.004, r: 5 });
    const bounce = Math.abs(Math.sin(time * 3)) * 4;
    ctx.fillStyle = '#f2c94c'; ctx.strokeStyle = '#2a221c'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(p.x, p.y - 70 * Math.min(1.5, k) - bounce, 11, 0, 7); ctx.fill(); ctx.stroke();
    ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🔧', p.x, p.y - 70 * Math.min(1.5, k) - bounce);
    return;
  }
  if (b.incident) {
    const bounce = Math.abs(Math.sin(time * 4)) * 6;
    ctx.fillStyle = '#e05a5a'; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(p.x, p.y - 95 - bounce, 13, 0, 7); ctx.fill(); ctx.stroke();
    ctx.font = '15px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.fillText('!', p.x, p.y - 95 - bounce);
    if (Math.random() < 0.2) (ghost ? [] : particles).push({ x: p.x + (Math.random() - 0.5) * 20, y: p.y - 30, vx: 0, vy: -0.6, life: 0.8, col: '#555', kind: 'puff', g: -0.005, r: 5 });
  } else if (D.unpowered.has(b.i)) {
    // switched off: a blinking "no power" badge
    ctx.font = '15px sans-serif'; ctx.textAlign = 'center';
    ctx.globalAlpha = 0.55 + Math.sin(time * 5) * 0.4; ctx.fillText('🔌', p.x + 18, p.y - 34); ctx.globalAlpha = 1;
  } else if (!D.covered.has(b.i) && def.kind !== 'net' && def.kind !== 'fun' && def.kind !== 'pow') {
    ctx.font = def.needsNet ? '15px sans-serif' : '13px sans-serif'; ctx.textAlign = 'center';
    ctx.globalAlpha = (def.needsNet ? 0.55 : 0.6) + Math.sin(time * (def.needsNet ? 5 : 3)) * (def.needsNet ? 0.4 : 0.3); ctx.fillText('📵', p.x + 18, p.y - 30); ctx.globalAlpha = 1;
  }
}

const STYLES = {
  // a big rocky desert mountain: drawn on one tile and scaled up by tall() to cover the whole k x k footprint
  mountain(x, y, def, seed) {
    const W = HW * 0.98, D = HH * 0.98, H = 70 + (seed % 3) * 12;
    const L = '#b0744a', R = '#8e5a37', T = '#c98e5e';
    // two peaks: the tall one at the back, a smaller shoulder in front
    const peak = (cx, h, w, col1, col2) => {
      poly([[cx - w, y], [cx - w * 0.3, y - h * 0.55], [cx, y - h], [cx, y + D * 0.2]], col1, 'rgba(60,35,20,0.45)', 0.8);
      poly([[cx, y - h], [cx + w * 0.35, y - h * 0.6], [cx + w, y], [cx, y + D * 0.2]], col2, 'rgba(60,35,20,0.45)', 0.8);
      // strata lines and a pale dusty cap
      ctx.strokeStyle = 'rgba(70,40,20,0.35)'; ctx.lineWidth = 0.6;
      for (let k = 1; k < 4; k++) { const z = y - h * k / 4; ctx.beginPath(); ctx.moveTo(cx - w * (1 - k / 4) * 0.9, z + 2); ctx.lineTo(cx + w * (1 - k / 4) * 0.9, z + 3); ctx.stroke(); }
      poly([[cx - w * 0.16, y - h * 0.82], [cx, y - h], [cx + w * 0.18, y - h * 0.8], [cx, y - h * 0.86]], '#ead2a8', null);
    };
    poly([[x - W, y], [x, y - D], [x + W, y], [x, y + D]], '#c49766', null);       // rocky foot
    peak(x + W * 0.2, H, W * 0.85, L, R);
    peak(x - W * 0.35, H * 0.55, W * 0.6, T, L);
    // boulders round the base
    for (let k = 0; k < 5; k++) { const a = k * 1.3 + seed, bx = x + Math.cos(a) * W * 0.8, by = y + Math.sin(a) * D * 0.7; ctx.fillStyle = k % 2 ? R : L; ctx.beginPath(); ctx.ellipse(bx, by, 3, 2, 0, 0, 7); ctx.fill(); }
  },
  gable(x, y, def, seed, lit) {
    // Antwerp merchant's house: brick or lime plaster, stone bands, shuttered windows, a stepped gable with stone caps
    const col = PASTELS[seed % PASTELS.length], f = 0.55, h = 24 + (seed % 3) * 6, rh = 18, G = shade(col, -0.05);
    const B = box(x, y, f, 0, h, col); wallTex(x, y, f, 0, h, seed % 2 ? 'brick' : 'render', seed);
    ledge(x, y, f, 0, 2.2, '#b9ae9a'); quoins(x, y, f, 2.2, h, '#e9dfca');
    const mR = [(B.r[0] + B.b[0]) / 2, (B.r[1] + B.b[1]) / 2], back = lerp(lerp(B.t, B.r, 0.35), [mR[0] - 9, mR[1] - rh - 4], 0.45); chimney(back, 15, '#8e4a36', 2);
    const R = pitchedRoof(B, rh, ['#b9523c', '#5f636b', '#a9483a'][seed % 3], seed % 3 === 1 ? 'slate' : 'tile', col, seed);
    dormer(R.at(0.46, 0.3), 3, 4.4, col, '#8a3d30', lit && seed % 2);
    stepped(B, rh, G);
    if (!lod) { const gx = mR[0], gy = mR[1], ax = (B.r[0] - B.b[0]) / 6, ay = (B.r[1] - B.b[1]) / 6; for (let i = -3; i < 3; i++) { const z = rh * (i < 0 ? i + 4 : 3 - i) / 3; ctx.lineCap = 'round'; for (const [c, w, d] of [['rgba(60,44,28,0.6)', 1.5, 0], ['#f4ecd9', 0.95, -0.25]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(gx + ax * i, gy + ay * i - z + d); ctx.lineTo(gx + ax * (i + 1), gy + ay * (i + 1) - z + d); ctx.stroke(); } ctx.lineCap = 'butt'; } finialBall(gx, gy - rh, 0.6, 3.6); }
    archWin(onR, x, y, f, 0.41, 0.18, h + 2, 7, lit && seed % 3 === 0, 'round', '#efe6d0');
    if (!lod) { const p = onR(x, y, f, 0.5); ctx.strokeStyle = '#4a3426'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(p[0], p[1] - h - 11.4); ctx.lineTo(p[0] + 3.4, p[1] - h - 9.7); ctx.stroke(); ctx.strokeStyle = '#2b2d31'; ctx.lineWidth = 0.25; ctx.beginPath(); ctx.moveTo(p[0] + 3.1, p[1] - h - 9.8); ctx.lineTo(p[0] + 3.1, p[1] - h - 4); ctx.stroke(); }   // hoist beam
    const sh = ['#3d6b4f', '#7a2e2a', '#33506e'][seed % 3];
    for (let r = 0; r < h / 12 - 0.5; r++) for (const [side, u, w, k] of [[onR, 0.16, 0.18, 0], [onR, 0.66, 0.18, 3], [onL, 0.2, 0.18, 5], [onL, 0.62, 0.18, 6]]) {
      if (r === 0 && side === onR && u > 0.5) continue; const z = 5 + r * 11, on = lit && (seed >> (r + k)) & 1; (side === onR ? winR : winL)(x, y, f, 0, u, w, z, 7, on); trim(side, x, y, f, u, w, z, 7, 'stone'); if (r) trim(side, x, y, f, u, w, z, 7, 'shutters', sh);
    }
    for (let z = 14.4; z < h - 3; z += 11) ledge(x, y, f, z, 0.8, '#e2d6be');
    frontDoor(onR, x, y, f, 0.64, 0.17, 7.4, sh, lit); downpipe(onL, x, y, f, 0.02, h);
  },
  brown(x, y, def, seed, lit) {
    // a brownstone: rusticated basement, a high stoop, tall windows under carved lintels, a bracketed iron cornice
    const f = 0.62, h = 38, col = ['#a8644a', '#9b5a42', '#b9765a'][seed % 3], ST = '#cdb79a';
    box(x, y, f, 0, h, col); wallTex(x, y, f, 5, h - 5, 'brick', seed); wallTex(x, y, f, 0, 5, 'stone', seed); ledge(x, y, f, 5, 1, ST);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const u = 0.09 + c * 0.3, z = 8.4 + r * 10; if (!(r === 0 && c === 1)) { winR(x, y, f, 0, u, 0.18, z, 6.6, lit && (seed >> (r * 3 + c)) & 1); trim(onR, x, y, f, u, 0.18, z, 6.6, 'stone', ST); }
      winL(x, y, f, 0, u, 0.18, z, 6.6, lit && (seed >> (r * 3 + c + 4)) & 1); trim(onL, x, y, f, u, 0.18, z, 6.6, 'stone', shade(ST, -0.14));
    }
    for (const u of [0.1, 0.7]) poly(faceQuad(onR, x, y, f, u, u + 0.17, 1.2, 3.8), '#2c363d', '#cdb79a', 0.4);
    if (!lod) {                                                                                      // fire escape on the side wall
      ctx.strokeStyle = '#26282c'; ctx.lineWidth = 0.4; const o = faceOut(onL);
      for (let r = 0; r < 3; r++) { const z = 7.6 + r * 10, q = faceQuad(onL, x, y, f, 0.36, 0.92, z, z).slice(0, 2), A = [q[0][0] + o[0] * 1.4, q[0][1] + o[1] * 1.4], C = [q[1][0] + o[0] * 1.4, q[1][1] + o[1] * 1.4]; poly([q[0], q[1], C, A], 'rgba(40,42,46,0.45)', '#26282c', 0.25); ctx.beginPath(); for (let k = 0; k <= 10; k++) { const p = lerp(A, C, k / 10); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - 3); } ctx.moveTo(A[0], A[1] - 3); ctx.lineTo(C[0], C[1] - 3); if (r < 2) { const a = lerp(A, C, 0.15), b = lerp(A, C, 0.75); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1] - 10); ctx.moveTo(a[0] + 1, a[1]); ctx.lineTo(b[0] + 1, b[1] - 10); } ctx.stroke(); }
    }
    box(x, y, f + 0.03, h, 2.4, '#5d4a3c'); cornice(x, y, f + 0.02, h, '#7a6350'); roofDeck(x, y, f + 0.02, h + 2.4, 'felt', seed); roofKit(x, y, f * 0.9, h + 1.4, (seed % 7 << 2) | 96);
    if (!lod) for (const q of [onR(x, y, 0.66, 0.04), onR(x, y, 0.66, 0.96)]) turned(q[0], q[1], h + 2.4, [[0.9, 0], [0.6, 0.6], [0.9, 1.6], [0.2, 2.6]], '#7a6350');
    const dz = 5; for (const [a, b, c, d, k] of [[0.37, 0.63, dz, dz + 12, '#d8c6aa'], [0.42, 0.58, dz, dz + 7.6, '#4a2f22']]) poly(faceQuad(onR, x, y, f, a, b, c, d), k, 'rgba(30,20,14,0.6)', 0.3);
    const fan = faceQuad(onR, x, y, f, 0.42, 0.58, dz + 8.1, dz + 10.4); poly(fan, '#9ab4c0', '#f2ead8', 0.3); if (lit) { fan.fill = '#ffd58a'; lights.push(fan); }
    poly(faceQuad(onR, x, y, f, 0.35, 0.65, dz + 12, dz + 13.6), ST, 'rgba(40,30,20,0.5)', 0.25); stoop(onR, x, y, f, 0.38, 0.62, 5, 1, ST);
  },
  solar(x, y, def, seed) {
    // a low bungalow whose whole near roof slope is a field of solar panels, with the inverter on the wall
    const f = 0.6, W = '#e9dcc0', B = box(x, y, f, 0, 9, W); wallTex(x, y, f, 0, 9, 'timber', seed); ledge(x, y, f, 0, 1.4, '#9a9488');
    const R = pitchedRoof(B, 11, '#4a4e55', 'slate', W, seed), cols = 6, rows = 3;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const u0 = 0.05 + c * 0.15, u1 = u0 + 0.142, v0 = 0.08 + r * 0.29, v1 = v0 + 0.275, q = [R.at(u0, v0), R.at(u1, v0), R.at(u1, v1), R.at(u0, v1)]; poly(q, ['#24457c', '#2a5190', '#213f72'][hash(seed + r * 7 + c) % 3], '#c9d2da', 0.35); if (lod) continue;
      ctx.strokeStyle = 'rgba(190,215,240,0.4)'; ctx.lineWidth = 0.14; ctx.beginPath(); for (const k of [0.25, 0.5, 0.75]) { let a = lerp(q[0], q[1], k), b = lerp(q[3], q[2], k); ctx.moveTo(...a); ctx.lineTo(...b); a = lerp(q[0], q[3], k); b = lerp(q[1], q[2], k); ctx.moveTo(...a); ctx.lineTo(...b); } ctx.stroke(); poly([q[3], lerp(q[3], q[2], 0.5), lerp(q[0], q[1], 0.15), q[0]], 'rgba(255,255,255,0.12)', null);
    }
    winL(x, y, f, 0, 0.14, 0.2, 3, 4, false); winL(x, y, f, 0, 0.62, 0.2, 3, 4, false); frontDoor(onR, x, y, f, 0.2, 0.17, 5.6, '#3d6b4f', false); winR(x, y, f, 0, 0.55, 0.26, 3, 4, false);
    const g = faceQuad(onR, x, y, f, 0.4, 0.48, 3, 5.6); poly(g, '#eef1f2', 'rgba(60,60,60,0.7)', 0.3); ctx.fillStyle = '#5ad27a'; ctx.fillRect(g[0][0] + 0.7, g[0][1] - 2.4, 0.6, 0.6);
  },
  lamp(x, y, def, seed, lit, b) {
    // the smart lamppost: fluted cast foot, tapering steel mast, LED arm, a ring of antennas, a camera and a screen
    turned(x, y, 0, [[3.4, 0], [3.4, 0.8], [2.4, 1.4], [1.9, 3.4], [2.3, 4.2], [1.5, 5]], '#39464a', { ribs: 5 }); turned(x, y, 5, [[1.4, 0], [0.9, 39]], '#46555a', { smooth: false, rings: [12, 25] });
    poly([[x - 0.4, y - 42], [x + 12, y - 44], [x + 14.4, y - 43], [x + 14.4, y - 42.2], [x + 0.4, y - 40.4]], '#46555a', INK, 0.3); poly([[x + 7, y - 42.6], [x + 14.6, y - 42.6], [x + 14, y - 41], [x + 7.4, y - 41.2]], lit ? '#fff0c0' : '#e8eef0', 'rgba(30,40,40,0.7)', 0.3);
    turned(x, y, 44, [[1.9, 0], [1.9, 6], [1.3, 7], [0.4, 8.4]], '#3fb6a8', { smooth: false, ribs: 4, rib: '#d6fff6', rings: [0.4, 5.8] }); ctx.strokeStyle = '#2f3b3a'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(x, y - 52); ctx.lineTo(x, y - 57); ctx.stroke();
    poly([[x - 1.2, y - 24], [x - 5.6, y - 25.6], [x - 5.6, y - 17.4], [x - 1.2, y - 16]], '#1f282b', '#7d8a8e', 0.4); poly([[x - 1.8, y - 23], [x - 5, y - 24.2], [x - 5, y - 21], [x - 1.8, y - 20]], '#3fb6a8', null);
    ctx.fillStyle = '#e8eef0'; ctx.fillRect(x + 1, y - 34, 3.4, 1.7); ctx.fillStyle = '#22282b'; ctx.fillRect(x + 4, y - 33.8, 0.8, 1.3);
  },
  factory(x, y, def, seed, lit, b) {
    // brick works: pilasters between iron windows, glazed saw-tooth roof, a banded round stack, a tank and a dock door
    const f = 0.72, h = 18, C = '#b9826a', B = box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'brick', seed); ledge(x, y, f, 0, 2, '#8f8578');
    const tint = def.color, stack = () => { turned(x - 14, y - 2, h - 2, [[3.6, 0], [2.9, 27], [3.4, 27.4], [3.4, 29]], '#a8553f', { smooth: false, rings: [6, 13, 20], ring: '#e6dcc6' }); }; stack();
    for (let i = 3; i >= 0; i--) {
      const at = (u, v, z) => { const p = lerp(lerp(B.l, B.t, u), lerp(B.b, B.r, u), v); return [p[0], p[1] - z]; }, u0 = i / 4, u1 = (i + 1) / 4;
      poly([at(u1, 0, 0), at(u1, 1, 0), at(u1, 1, 8), at(u1, 0, 8)], '#a9cfe0', INK, 0.4); poly([at(u0, 1, 0), at(u1, 1, 0), at(u1, 1, 8)], shade(C, -0.02), INK, 0.4);
      const q = [at(u0, 0, 0), at(u0, 1, 0), at(u1, 1, 8), at(u1, 0, 8)]; poly(q, shade(tint, -0.12), INK, 0.4); if (lod) continue;
      ctx.lineWidth = 0.25; for (const [d, c] of [[0, 'rgba(255,255,255,0.3)'], [0.02, 'rgba(0,0,0,0.25)']]) { ctx.strokeStyle = c; ctx.beginPath(); for (let k = 0; k < 14; k++) { const v = k / 14 + d, a = lerp(q[0], q[1], v), e = lerp(q[3], q[2], v); ctx.moveTo(...a); ctx.lineTo(...e); } ctx.stroke(); }
    }
    for (const side of [onR, onL]) for (let c = 0; c < 4; c++) { const u = 0.035 + c * 0.24; if (!(side === onR && c === 2)) { const q = faceQuad(side, x, y, f, u + 0.035, u + 0.195, 5, 13.5); poly(q, '#5f7d8c', '#e6dcc6', 0.5); if (!lod) { ctx.strokeStyle = '#2e3a40'; ctx.lineWidth = 0.25; ctx.beginPath(); for (const k of [0.33, 0.66]) { ctx.moveTo(...lerp(q[0], q[1], k)); ctx.lineTo(...lerp(q[3], q[2], k)); } for (const k of [0.25, 0.5, 0.75]) { ctx.moveTo(...lerp(q[0], q[3], k)); ctx.lineTo(...lerp(q[1], q[2], k)); } ctx.stroke(); trim(side, x, y, f, u + 0.035, 0.16, 5, 8.5, 'arch', C); } if (lit) { q.fill = '#ffd08a'; lights.push(q); } } }
    if (!lod) for (const side of [onR, onL]) for (let c = 0; c < 5; c++) poly(faceQuad(side, x, y, f, Math.min(0.965, c * 0.24), Math.min(1, 0.035 + c * 0.24), 2, h), shade(C, side === onL ? -0.14 : 0.08), 'rgba(50,26,16,0.35)', 0.2);
    cornice(x, y, f, h - 1.6, '#d8c7a8', false); rollerDoor(onR, x, y, f, 0.525, 0.17, 9, shade(tint, -0.1)); ledge(x, y, f, h - 3.4, 0.7, shade(tint, -0.1));
    turned(x + 20, y + 5, 0, [[4.2, 0], [4.2, 13], [3, 15], [0.6, 15.8]], shade(tint, 0.1), { smooth: false, rings: [3, 8, 12.6], ring: 'rgba(255,255,255,0.65)' });
    ctx.strokeStyle = '#7d858c'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(x + 20, y - 10.5); ctx.lineTo(x + 20, y - 16.6); ctx.lineTo(x + 13, y - 15); ctx.stroke();
  },
  shop(x, y, def, seed, lit) {
    // corner shop: tiled walls, a glazed front with the goods in the window, a lit fascia, an awning and a rooftop sign
    const fr = def.name === 'Frituur', f = 0.6, h = 20, col = def.color, dark = shade(col, -0.45);
    box(x, y, f, 0, h, shade(col, 0.12)); wallTex(x, y, f, 0, h, 'brick', seed); ledge(x, y, f, 0, 2, '#6b6860'); quoins(x, y, f, 2, h, '#f4ecd9');
    glazedFront(onR, x, y, f, 0.08, 0.92, 3, 10.5, dark, lit, fr ? ['#e9b53c', '#d8323a', '#f4ecd9'] : ['#c98a42', '#e8d5a8', '#6f9a4f']);
    winL(x, y, f, 0, 0.12, 0.3, 4, 7, lit); winL(x, y, f, 0, 0.58, 0.3, 4, 7, lit); trim(onL, x, y, f, 0.12, 0.3, 4, 7, 'stone'); trim(onL, x, y, f, 0.58, 0.3, 4, 7, 'stone');
    nameBoard(onR, x, y, f, 0.04, 0.96, 14, 18.6, def.name, dark, '#fff6de', lit); awning(onR, x, y, f, 0.06, 0.94, 13.6, [def.awning || '#c8323c', '#fbf6ea']);
    box(x, y, f + 0.03, h, 1.8, '#f4ecd9'); cornice(x, y, f + 0.01, h - 0.4, '#f4ecd9', false); roofDeck(x, y, f + 0.03, h + 1.8, 'felt', seed); box(x - 7, y - 5, 0.09, h + 1, 3, '#b9bec2');
    ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(x - 2, y - h - 1); ctx.lineTo(x - 2, y - h - 6); ctx.moveTo(x + 3, y - h - 1); ctx.lineTo(x + 3, y - h - 6); ctx.stroke(); if (fr) friesCone(x + 0.5, y - h - 5, 1.1); else bagelSign(x + 0.5, y - h - 9, 1.2);
    if (!lod) { const q = onR(x, y, 0.76, 0.2); leafTub(q[0], q[1], 1.7); const r = onR(x, y, 0.78, 0.6); poly([[r[0] - 1.6, r[1]], [r[0] + 1.6, r[1] - 0.8], [r[0] + 1.2, r[1] - 5], [r[0] - 1.2, r[1] - 4.4]], '#26302c', '#a77a46', 0.4); }
  },
  workshop(x, y, def, seed, lit) {
    // maker space in an old garage: brick below, green boards above, a big glazed folding door, roof lights and a workbench
    const f = 0.66, h = 22, C = '#c9a184'; box(x, y, f, 0, h, C); wallTex(x, y, f, 0, 12, 'brick', seed); for (const side of [onL, onR]) poly(faceQuad(side, x, y, f, 0, 1, 13, h), shade(def.color, side === onL ? -0.22 : -0.04), null); wallTex(x, y, f, 13, h - 13, 'timber', seed); ledge(x, y, f, 12, 1, '#e9dfca'); ledge(x, y, f, 0, 1.6, '#8f8578');
    glazedFront(onR, x, y, f, 0.12, 0.88, 2.4, 11, '#2f3b3a', lit, ['#d9824a', '#5bb8a6', '#e8b53c']); nameBoard(onR, x, y, f, 0.14, 0.86, 14.6, 19.6, '', '#f4ecd9', '#26302c');
    if (!lod) { ctx.fillStyle = '#26302c'; for (let k = 0; k < 3; k++) { const q = onR(x, y, f, 0.3 + k * 0.2); gear(q[0], q[1] - 17.1, 1.4, k, ['#d9824a', '#3fa77c', '#e8b53c'][k]); } }
    for (const u of [0.1, 0.4, 0.7]) { winL(x, y, f, 0, u, 0.2, 5, 6, lit); trim(onL, x, y, f, u, 0.2, 5, 6, 'arch', C); }
    box(x, y, f + 0.03, h, 2, shade(def.color, -0.15)); roofDeck(x, y, f + 0.03, h + 2, 'sedum', seed);
    if (!lod) for (const [dx, dy] of [[-10, 0], [-3, 4]]) { const B = box(x + dx, y + dy, 0.12, h + 1.4, 1.2, '#e8eef0'); poly([B.t, B.r, B.b, B.l], '#a9cfe0', '#f4f6f6', 0.4); }
    ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x - 3, y - h - 2); ctx.lineTo(x - 3, y - 41); ctx.moveTo(x + 9.5, y - h - 1); ctx.lineTo(x + 9.5, y - 35); ctx.stroke();
  },
  wind(x, y, def, seed) {
    // turbine: concrete foot with a door, a tapered tubular tower with weld seams, the nacelle; the rotor turns in LIVE
    turned(x, y, 0, [[6, 0], [6, 1.2], [4, 1.8]], '#b9b4aa', { smooth: false }); turned(x, y, 1.6, [[3.2, 0], [2.4, 26], [1.6, 60]], '#f4f6f6', { smooth: false, rings: [15, 30, 45], ring: 'rgba(120,130,140,0.6)' });
    poly([[x + 0.3, y - 2], [x + 1.9, y - 2.6], [x + 1.9, y - 7], [x + 0.3, y - 6.4]], '#4a5a66', 'rgba(30,40,50,0.7)', 0.25); poly([[x - 6.5, y - 61], [x + 2.4, y - 61.6], [x + 2.4, y - 64.8], [x - 5.6, y - 65.4], [x - 7, y - 63.6]], '#e4e9ec', 'rgba(60,70,80,0.8)', 0.4); poly([[x - 5.6, y - 65.4], [x + 2.4, y - 64.8], [x + 1.4, y - 65.8], [x - 4.6, y - 66.3]], '#ffffff', null); ctx.fillStyle = '#d8453c'; ctx.fillRect(x - 5, y - 68, 0.8, 2);
  },
  warehouse(x, y, def, seed, lit) {
    // red-brick port warehouse turned data hall: arched windows with iron shutters, hoist doors, cooling units on the roof
    const f = 0.8, h = 26, C = '#b2513f', B = box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'brick', seed); ledge(x, y, f, 0, 2.4, '#8f8578'); for (const z of [13.4, 23.4]) ledge(x, y, f, z, 0.9, '#e2d3b8');
    for (const [z, on] of [[4, 0], [15.4, 1]]) for (let c = 0; c < 4; c++) { if (!(c === 1 && !on)) archWin(onR, x, y, f, 0.08 + c * 0.235, 0.13, z, 7, lit && (c + on) % 2 === 0, 'round', '#e2d3b8'); if (c !== 0 || on) archWin(onL, x, y, f, 0.08 + c * 0.235, 0.13, z, 7, lit && c % 2 === 1, 'round', '#c4b498'); }
    rollerDoor(onR, x, y, f, 0.29, 0.17, 8, '#2f5fa8'); poly(faceQuad(onL, x, y, f, 0.07, 0.36, 2.6, 9.4), '#23292e', '#c4b498', 0.5); if (!lod) for (let k = 0; k < 3; k++) poly(faceQuad(onL, x, y, f, 0.09 + k * 0.09, 0.165 + k * 0.09, 3, 9), '#343d44', '#566069', 0.25);
    roofDeck(x, y, f, h, 'gravel', seed); if (!lod) for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) { const bx = x + (i * 0.3 - j * 0.22 + 0.02) * HW, by = y + (i * 0.3 + j * 0.22 - 0.42) * HH; box(bx, by, 0.11, h, 4, '#c9ced2'); ctx.fillStyle = '#3a4046'; ctx.beginPath(); ctx.ellipse(bx, by - h - 4, 2.2, 1.1, 0, 0, 7); ctx.fill(); ctx.strokeStyle = '#8f979d'; ctx.lineWidth = 0.25; ctx.beginPath(); for (let k = 0; k < 3; k++) { const a = k * 1.05; ctx.moveTo(bx - Math.cos(a) * 2, by - h - 4 - Math.sin(a)); ctx.lineTo(bx + Math.cos(a) * 2, by - h - 4 + Math.sin(a)); } ctx.stroke(); }
    stepped(B, 12, '#a34a39'); if (!lod) { const gx = (B.b[0] + B.r[0]) / 2, gy = (B.b[1] + B.r[1]) / 2, ax = (B.r[0] - B.b[0]) / 6, ay = (B.r[1] - B.b[1]) / 6; ctx.strokeStyle = '#efe4cc'; ctx.lineWidth = 0.9; for (let i = -3; i < 3; i++) { const z = 12 * (i < 0 ? i + 4 : 3 - i) / 3; ctx.beginPath(); ctx.moveTo(gx + ax * i, gy + ay * i - z - 0.2); ctx.lineTo(gx + ax * (i + 1), gy + ay * (i + 1) - z - 0.2); ctx.stroke(); } }
    archWin(onR, x, y, f, 0.43, 0.14, h + 1.4, 6, lit, 'round', '#e2d3b8');
  },
  sky(x, y, def, seed, lit) {
    // Art Deco tower: limestone piers that run up unbroken, dark spandrels, stepped setbacks with gilt fans, a steel crown
    const ST = '#e6d9bd', tiers = [[0.68, 40, 6], [0.54, 30, 5], [0.42, 24, 4], [0.28, 18, 3]]; let z = 0;
    for (const [f, h, n] of tiers) {
      box(x, y, f, z, h, ST);
      for (const side of [onL, onR]) for (let c = 0; c < n; c++) {
        const w = 0.9 / n, u = 0.05 + c * w; poly(faceQuad(side, x, y, f, u + w * 0.2, u + w * 0.8, z + (z ? 1.4 : 9), z + h - 3), side === onL ? '#4d4740' : '#5f584e', null);
        for (let v = z + (z ? 2 : 9.6), r = 0; v < z + h - 6; v += 4.6, r++) { const k = hash(seed + r * 13 + c * 5 + z + (side === onR ? 50 : 0)), q = faceQuad(side, x, y, f, u + w * 0.24, u + w * 0.76, v, v + 3); poly(q, ['#8fb0c2', '#6d8c9e', '#a9c2cc', '#4f6a78'][k % 4], null); if (lit && k % 5 < 2) { q.fill = LAMPLIGHT[k % 7]; lights.push(q); } }
        if (!lod) { ctx.strokeStyle = '#f7eed8'; ctx.lineWidth = 0.5; const p = side(x, y, f, u); ctx.beginPath(); ctx.moveTo(p[0], p[1] - z); ctx.lineTo(p[0], p[1] - z - h + 1); ctx.stroke(); const m = side(x, y, f, u + w / 2); ctx.strokeStyle = '#d9ab3e'; ctx.lineWidth = 0.4; ctx.beginPath(); for (const d of [-1, -0.5, 0, 0.5, 1]) { ctx.moveTo(m[0], m[1] - z - h + 2.6); ctx.lineTo(m[0] + d * 1.5, m[1] - z - h + 0.4 + Math.abs(d) * 0.6); } ctx.stroke(); }
      }
      ledge(x, y, f, z + h - 0.6, 1, '#f7eed8'); roofDeck(x, y, f, z + h, 'tiles', seed); z += h;
    }
    for (const [u, w] of [[0.36, 0.28]]) { poly(faceQuad(onR, x, y, 0.68, u - 0.06, u + w + 0.06, 0, 9), '#2f2b28', '#d9ab3e', 0.6); for (let k = 0; k < 3; k++) { const q = faceQuad(onR, x, y, 0.68, u + k * 0.095, u + k * 0.095 + 0.08, 0.6, 7.4); poly(q, '#8fb0c2', '#d9ab3e', 0.35); if (lit) { q.fill = '#ffe0a0'; lights.push(q); } } }
    for (let c = 0; c < 4; c++) archWin(onL, x, y, 0.68, 0.08 + c * 0.23, 0.15, 1, 7, lit, 'round', '#d8c9a8');
    turned(x, y, z, [[7.4, 0], [7, 3], [5, 9], [5.4, 9.4], [3.4, 15], [3.7, 15.4], [1.4, 21], [0.4, 32]], '#c4ccd2', { smooth: false, ribs: 8, rib: '#f4f8fa', rings: [3, 9.4, 15.4], ring: '#e8c45a' }); if (!lod) drumArches(x, y, z + 1, 7, 5, 5, '#c4ccd2', lit);
  },
  lofts(x, y, def, seed, lit) {
    // smart lofts: timber fins and glass, planted terraces all the way up, a garden and solar canopy on the roof
    const f = 0.66, h = 84; box(x, y, f, 0, h, '#b9c4cf'); wallTex(x, y, f, 0, h, 'panel', seed);
    glazedFront(onR, x, y, f, 0.06, 0.94, 0.8, 6.4, '#3a4046', lit); glazedFront(onL, x, y, f, 0.06, 0.94, 0.8, 6.4, '#33393f', lit);
    for (let r = 0; r < 8; r++) for (let c = 0; c < 4; c++) for (const side of [onL, onR]) {
      const u = 0.05 + c * 0.235, z = 9.4 + r * 9.4, k = hash(seed + r * 11 + c * 3 + (side === onR ? 40 : 0)), q = faceQuad(side, x, y, f, u, u + 0.19, z, z + 6.4); windowPoly(q, lit && k % 3 === 0);
      if (!lod) { poly(faceQuad(side, x, y, f, u + 0.19, u + 0.225, z - 1.4, z + 8), side === onL ? '#94683f' : '#b9834f', 'rgba(50,30,14,0.4)', 0.2); if (k % 5 < 2) { balcony(side, x, y, f, u - 0.01, 0.2, z - 0.8, 1, '#fff', k); const o = faceOut(side), g = side(x, y, f, u + 0.06); for (let j = 0; j < 4; j++) { ctx.fillStyle = ['#4f8a3c', '#6aa84f', '#3f7a34', '#86b85a'][j]; ctx.beginPath(); ctx.arc(g[0] + o[0] + j * (side === onR ? 1.2 : -1.2) * 0.8, g[1] + o[1] - z - 0.6 - j % 2, 1, 0, 7); ctx.fill(); } } }
    }
    ledge(x, y, f, h - 1, 1.2, '#94683f'); roofDeck(x, y, f, h, 'sedum', seed);
    if (!lod) { for (const [dx, dy] of [[-9, -2], [-1, -6]]) { ctx.fillStyle = '#6b4a2b'; ctx.fillRect(x + dx - 0.5, y + dy - h - 6, 1, 6); crown(x + dx, y + dy - h - 8, 4.4, 4, '#4f8a3c', seed + dx, { trunkTop: y + dy - h - 5, bark: '#6b4a2b', branches: 2 }); } for (const [a, b] of [[4, 0], [14, 0], [4, 5], [10, 3.4]]) { ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(x + a, y + b - h); ctx.lineTo(x + a, y + b - h - 6); ctx.stroke(); } poly([[x + 1, y - h - 5], [x + 9, y - h - 10], [x + 17, y - h - 6.6], [x + 9, y - h - 1.4]], '#24457c', '#c9d2da', 0.5); ctx.strokeStyle = 'rgba(190,215,240,0.6)'; ctx.lineWidth = 0.25; ctx.beginPath(); for (const k of [0.25, 0.5, 0.75]) { ctx.moveTo(x + 1 + 8 * k, y - h - 5 - 5 * k); ctx.lineTo(x + 9 + 8 * k, y - h - 1.4 - 5.2 * k); ctx.moveTo(x + 1 + 8 * k, y - h - 5 + 3.6 * k); ctx.lineTo(x + 9 + 8 * k, y - h - 10 + 3.4 * k); } ctx.stroke(); }
  },
  station(x, y, def, seed, lit) {
    if (def.centraal) return centraalStation(x, y, lit);
    if (def.hist) return HIST_STATIONS[def.hist](x, y, lit);
    if (def.plain) {
      const f = 0.84, h = 18;
      box(x, y, f, 0, h, '#cfc6b4');
      for (let c = 0; c < 6; c++) winR(x, y, f, 0, 0.05 + c * 0.16, 0.1, 3, 10, lit);
      ctx.fillStyle = 'rgba(191,227,242,0.9)'; ctx.strokeStyle = INK; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x - 24, y - h); ctx.quadraticCurveTo(x, y - h - 22, x + 24, y - h); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + 14, y - h + 4, 4, 0, 7); ctx.fill(); ctx.stroke();
      return;
    }
    const f = 0.86, h = 24;
    const B = box(x, y, f, 0, h, '#d8c9a3');
    for (let c = 0; c < 5; c++) winR(x, y, f, 0, 0.06 + c * 0.19, 0.12, 4, 12, lit);
    for (let c = 0; c < 4; c++) winL(x, y, f, 0, 0.1 + c * 0.22, 0.12, 4, 12, lit);
    // big dome
    ctx.fillStyle = '#6f8f7a'; ctx.strokeStyle = INK; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.ellipse(x, y - h, 22, 11, 0, Math.PI, 0); ctx.lineTo(x + 22, y - h); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - 22, y - h); ctx.bezierCurveTo(x - 22, y - h - 34, x + 22, y - h - 34, x + 22, y - h); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(x, y - h - 27, 3, 0, 7); ctx.fill(); ctx.stroke();
    // clock
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + 14, y - h + 4, 5, 0, 7); ctx.fill(); ctx.stroke();
    const ang = (hourNow() / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(x + 14, y - h + 4); ctx.lineTo(x + 14 + Math.cos(ang) * 3.5, y - h + 4 + Math.sin(ang) * 3.5); ctx.stroke();
  },
  cathedral(x, y, def, seed, lit) {
    if (def.twin) {
      for (const [dx, dy] of [[-2, -6], [-14, 2]]) {
        const T = box(x + dx, y + dy, 0.22, 0, 54, '#e6dcc6'); masonry(T);
        battlements(T, '#e6dcc6');
        archWin(onR, x + dx, y + dy, 0.22, 0.3, 0.4, 6, 12, lit, 'gothic'); archWin(onR, x + dx, y + dy, 0.22, 0.3, 0.4, 22, 13, lit, 'gothic');
        for (const z of [6, 22]) archWin(onL, x + dx, y + dy, 0.22, 0.3, 0.4, z, 12, false, 'gothic', '#cfc5ae');
      }
      const B = box(x + 6, y + 3, 0.55, 0, 24, '#dcd3c0'); masonry(B);
      for (let c = 0; c < 4; c++) { if (c < 3) archWin(onR, x + 6, y + 3, 0.55, 0.19 + c * 0.235, 0.14, 4, 15, lit, 'gothic'); archWin(onL, x + 6, y + 3, 0.55, 0.1 + c * 0.22, 0.13, 4, 15, lit && c % 2 === 0, 'gothic', '#cfc5ae'); }
      naveRoof(B, 15, '#e6dcc6', 3);
      return;
    }
    // tower (+ spire) stands behind the nave, so it goes first
    if (def.baafs) {
      // Sint-Baafs, Ghent: one massive west tower (89 m) of four stages, no spire: it ends in a flat top behind a
      // pierced parapet, with an octagonal turret on every corner under a small pointed cap
      const T = box(x - 10, y - 4, 0.28, 0, 74, '#d9cfb6'); masonry(T);
      cathedralTower(x, y, def, lit);
      for (let r = 0; r < 2; r++) archWin(onR, x - 10, y - 4, 0.28, 0.31, 0.38, 6 + r * 20, 13, lit, 'gothic'), archWin(onL, x - 10, y - 4, 0.28, 0.31, 0.38, 6 + r * 20, 13, false, 'gothic', '#cfc5ae');
      box(x - 10, y - 4, 0.31, 74, 3, '#cfc4aa');
      for (const [dx, dy] of [[-HW * 0.28, 0], [0, HH * 0.28], [HW * 0.28, 0], [0, -HH * 0.28]]) {
        turned(x - 10 + dx, y - 4 + dy, 60, [[0.5, -4], [1.9, 0], [1.9, 24], [2.4, 24.5], [2.4, 26]], '#ddd3ba', { smooth: false, ribs: 4, rib: 'rgba(120,105,80,0.45)' });
        spire8(x - 10 + dx, y - 4 + dy, 86, 2.3, 10, '#7d8a8f'); finialBall(x - 10 + dx, y - 100 + dy, 0.45, 2.6);
      }
    } else {
      // Onze-Lieve-Vrouw, Antwerp: the finished north tower with its 123 m openwork spire, and beside it the south
      // tower that was never finished: it stops a third of the way up under a small slate cap
      const T = box(x - 10, y - 4, 0.26, 0, 64, '#e6dcc6'); masonry(T);
      for (let r = 0; r < 2; r++) archWin(onR, x - 10, y - 4, 0.26, 0.31, 0.38, 6 + r * 20, 13, lit, 'gothic'), archWin(onL, x - 10, y - 4, 0.26, 0.31, 0.38, 6 + r * 20, 13, false, 'gothic', '#cfc5ae'); // clock and belfry above
      poly([T.l, T.b, [x - 10, y - 4 - 64 - 36]], '#d0c6b0');
      poly([T.b, T.r, [x - 10, y - 4 - 64 - 36]], '#e6dcc6');
      spireRibs(T.l, T.b, T.r, [x - 10, y - 4 - 64 - 36], 5);
      if (tallK > 1) cathedralTower(x, y, def, lit);
      { const gx = x - 10, gy = y - 4 - 101, g = ctx.createRadialGradient(gx - 0.6, gy - 0.6, 0.1, gx, gy, 1.7); g.addColorStop(0, '#fff6cf'); g.addColorStop(0.35, '#f0c64a'); g.addColorStop(0.8, '#a8781e'); g.addColorStop(1, '#6e4c12'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, 1.3, 0, 7); ctx.fill(); }
      if (!def.twin && def.landmark) {
        const S0 = box(x - 22, y + 2, 0.22, 0, 40, '#e2d8c1'); masonry(S0);
        for (let r = 0; r < 2; r++) archWin(onR, x - 22, y + 2, 0.22, 0.3, 0.4, 6 + r * 17, 12, lit && r > 0, 'gothic'), archWin(onL, x - 22, y + 2, 0.22, 0.3, 0.4, 6 + r * 17, 12, false, 'gothic', '#cfc5ae');
        poly([S0.l, S0.b, [x - 22, y + 2 - 40 - 9]], '#55606a'); poly([S0.b, S0.r, [x - 22, y + 2 - 40 - 9]], '#6b7782'); spireRibs(S0.l, S0.b, S0.r, [x - 22, y + 2 - 40 - 9], 4);
      }
    }
    const B = box(x + 6, y + 3, 0.55, 0, 24, '#dcd3c0'); masonry(B);
    for (let c = 0; c < 4; c++) winR(x + 6, y + 3, 0.55, 0, 0.12 + c * 0.22, 0.1, 6, 12, lit);
    const rh = 14;
    poly([B.t, B.r, [(B.r[0] + B.b[0]) / 2, (B.r[1] + B.b[1]) / 2 - rh], [(B.t[0] + B.l[0]) / 2, (B.t[1] + B.l[1]) / 2 - rh]], '#7c8a9a');
    poly([B.l, B.b, [(B.r[0] + B.b[0]) / 2, (B.r[1] + B.b[1]) / 2 - rh], [(B.t[0] + B.l[0]) / 2, (B.t[1] + B.l[1]) / 2 - rh]], '#8e9cad');
    if (!lod) {
      // slate roof: courses parallel to the eaves, staggered joints, lead ridge with iron cresting and three dormers
      const R1 = [(B.r[0] + B.b[0]) / 2, (B.r[1] + B.b[1]) / 2 - rh], R2 = [(B.t[0] + B.l[0]) / 2, (B.t[1] + B.l[1]) / 2 - rh];
      const L = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (const [e0, e1, r0, r1, al] of [[B.l, B.b, R2, R1, 0.3], [B.t, B.r, R2, R1, 0.22]]) {
        ctx.lineWidth = 0.25;
        for (let k = 1; k < 12; k++) {
          const t = k / 12, p = L(e0, r0, t), q = L(e1, r1, t);
          ctx.strokeStyle = 'rgba(40,50,62,' + al + ')'; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
          ctx.strokeStyle = 'rgba(40,50,62,' + al * 0.6 + ')'; ctx.beginPath();
          for (let m = (k % 2) * 0.5 + 0.5; m < 14; m++) { const u = m / 14, a0 = L(p, q, u), a1 = L(L(e0, r0, t - 1 / 12), L(e1, r1, t - 1 / 12), u); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); }
          ctx.stroke();
        }
      }
      // ridge: lead roll and cresting
      ctx.strokeStyle = '#4b555f'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(R2[0], R2[1]); ctx.lineTo(R1[0], R1[1]); ctx.stroke();
      ctx.strokeStyle = '#2f3438'; ctx.lineWidth = 0.3; ctx.beginPath();
      for (let m = 0; m <= 16; m++) { const p = L(R2, R1, m / 16); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - 1.6); ctx.moveTo(p[0] - 0.4, p[1] - 1.2); ctx.lineTo(p[0] + 0.4, p[1] - 1.2); }
      ctx.stroke();
      // three small dormers on the near slope
      for (const u of [0.25, 0.5, 0.75]) {
        const base = L(L(B.l, R2, 0.35), L(B.b, R1, 0.35), u), w = 1.6, hgt = 2.6;
        poly([[base[0] - w, base[1]], [base[0] - w, base[1] - hgt], [base[0], base[1] - hgt - 1.8], [base[0] + w, base[1] - hgt], [base[0] + w, base[1]]], '#d8ceb7', 'rgba(70,60,45,0.6)', 0.3);
        ctx.fillStyle = '#39424c'; ctx.fillRect(base[0] - 0.6, base[1] - hgt + 0.2, 1.2, hgt - 0.4);
        poly([[base[0] - w - 0.5, base[1] - hgt + 0.2], [base[0], base[1] - hgt - 2.3], [base[0] + w + 0.5, base[1] - hgt + 0.2], [base[0] + w, base[1] - hgt], [base[0], base[1] - hgt - 1.8], [base[0] - w, base[1] - hgt]], '#5d6873');
      }
      // eaves: a stone cornice with a shadow line under it
      ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(B.l[0], B.l[1]); ctx.lineTo(B.b[0], B.b[1]); ctx.lineTo(B.r[0], B.r[1]); ctx.stroke();
      ctx.strokeStyle = 'rgba(60,50,38,0.45)'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(B.l[0], B.l[1] + 0.8); ctx.lineTo(B.b[0], B.b[1] + 0.8); ctx.lineTo(B.r[0], B.r[1] + 0.8); ctx.stroke();
    }
    // rose window
    ctx.fillStyle = '#c96fa8'; ctx.beginPath(); ctx.arc(x + 14, y - 10, 4, 0, 7); ctx.fill(); ctx.stroke();
  },
  plant(x, y, def, seed, lit) {
    // harbour power station: a tall brick turbine hall with arched windows, two banded stacks, pipes and a transformer yard
    const f = 0.76, h = 22, C = '#b2513f'; box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'brick', seed); ledge(x, y, f, 0, 2.4, '#8f8578');
    for (const side of [onR, onL]) for (let c = 0; c < 4; c++) { archWin(side, x, y, f, 0.07 + c * 0.235, 0.15, 3.6, 13.6, lit && c % 2 === (side === onR ? 0 : 1), 'round', side === onR ? '#e2d3b8' : '#c4b498'); if (!lod) poly(faceQuad(side, x, y, f, 0.005 + c * 0.24, 0.045 + c * 0.24, 2.4, h - 2), shade(C, side === onL ? -0.12 : 0.1), 'rgba(50,20,12,0.4)', 0.2); }
    cornice(x, y, f + 0.01, h - 1.8, '#e2d3b8'); roofDeck(x, y, f, h, 'gravel', seed);
    for (const [dx, dy, H] of [[-11, -4, 50], [5, 0, 44]]) { turned(x + dx, y + dy, h - 1, [[4.6, 0], [4.6, 2], [3.7, 2.4]], '#8f8578', { smooth: false }); for (let k = 0; k < 6; k++) turned(x + dx, y + dy, h + 1.4 + k * H / 6, [[3.6 - k * 0.17, 0], [3.44 - k * 0.17, H / 6]], k % 2 ? '#f4f2ec' : '#cf4a3e', { smooth: false }); turned(x + dx, y + dy, h + 1.4 + H, [[2.9, 0], [2.9, 1]], '#5a5f64', { smooth: false }); if (lit) lights.push({ glow: true, x: x + dx, y: y + dy - h - H, r: 6, col: '255,80,60', a: 0.8 }); }
    ctx.lineCap = 'round'; for (const [c, w] of [['#59636b', 2.4], ['#aeb9c0', 1.4]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x + 14, y - h + 3); ctx.lineTo(x + 14, y - h - 4); ctx.lineTo(x + 7, y - h - 6); ctx.stroke(); } ctx.lineCap = 'butt';
    if (!lod) { const q = onR(x, y, 0.9, 0.78); box(q[0], q[1], 0.09, 0, 5, '#7d8a90'); for (let k = -1; k < 2; k++) turned(q[0] + k * 1.7, q[1] + k * 0.3, 5, [[0.5, 0], [0.8, 0.5], [0.4, 1], [0.8, 1.6], [0.4, 2.2]], '#b8875a', { smooth: false }); poly(faceQuad(onR, x, y, f, 0.02, 0.06, 6, 9), '#f2c230', '#22252a', 0.3); }
  },
  castle(x, y, def, seed, lit) {
    // Het Steen: the river castle's grey stone hall block with battlements, a round-cornered gate tower with arrow
    // slits and a pointed slate roof, a gatehouse arch at street level and a pennant. Everything is still (no flag
    // animation), so the whole castle comes from the picture atlas.
    const stone = '#b9b2a3';
    const B = box(x, y, 0.72, 0, 22, stone); masonry(B, 2.2);
    battlements(B, stone);
    const T = box(x - 12, y - 2, 0.26, 22, 22, '#c8c1b2'); masonry(T, 2.2);
    battlements(T, '#c8c1b2');
    archWin(onR, x - 12, y - 2, 0.26, 0.36, 0.28, 27, 7, lit, 'round', '#d6cfbf');
    if (!lod) {
      // arrow slits in both faces of the hall and the tower
      ctx.fillStyle = '#2f2a26';
      for (const [cx, cy, f, z0, zs] of [[x, y, 0.72, 0, [8, 15]], [x - 12, y - 2, 0.26, 22, [10]]]) for (const side of [onR, onL]) for (const u of (f > 0.5 ? [0.2, 0.8] : [0.5])) for (const z of zs) { const q = side(cx, cy, f, u); ctx.fillRect(q[0] - 0.35, q[1] - z0 - z - 2.6, 0.7, 2.6); }
      // gatehouse: a pointed arch with a portcullis in the front face
      const g = onR(x, y, 0.72, 0.4);
      ctx.fillStyle = '#3a332c'; ctx.beginPath(); ctx.moveTo(g[0] - 2.6, g[1]); ctx.lineTo(g[0] - 2.6, g[1] - 5); ctx.quadraticCurveTo(g[0], g[1] - 9, g[0] + 2.6, g[1] - 6.4); ctx.lineTo(g[0] + 2.6, g[1] - 1.3); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(150,140,120,0.8)'; ctx.lineWidth = 0.25; for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(g[0] + k, g[1] - k * 0.5); ctx.lineTo(g[0] + k, g[1] - 6.5 - k * 0.5 + Math.abs(k) * 0.5); ctx.stroke(); }
    }
    // pointed slate roof on the tower
    poly([T.l, T.b, [x - 12, y - 2 - 44 - 14]], '#4f5862'); poly([T.b, T.r, [x - 12, y - 2 - 44 - 14]], '#626c77'); spireRibs(T.l, T.b, T.r, [x - 12, y - 2 - 44 - 14], 3);
    ctx.strokeStyle = INK; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(x - 12, y - 58); ctx.lineTo(x - 12, y - 68); ctx.stroke();
    ctx.fillStyle = '#e05a5a'; ctx.beginPath(); ctx.moveTo(x - 12, y - 68); ctx.quadraticCurveTo(x - 7, y - 69, x - 3, y - 65.5); ctx.quadraticCurveTo(x - 7, y - 66, x - 12, y - 64); ctx.closePath(); ctx.fill();
  },
  crane(x, y, def, seed) {
    // ship-to-shore crane: braced portal legs on rail bogies, lattice boom with stays, machine house and the driver's cab
    const col = S.map === 'gent' ? '#e05a2a' : '#2f6fb0', dk = shade(col, -0.3), leg = [[-10, -3], [-2, -8], [2, 8], [10, 3]];
    const brace = (a, b, z0, z1) => { ctx.strokeStyle = dk; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(x + a[0], y + a[1] - z0); ctx.lineTo(x + b[0], y + b[1] - z1); ctx.moveTo(x + b[0], y + b[1] - z0); ctx.lineTo(x + a[0], y + a[1] - z1); ctx.stroke(); };
    for (const p of leg) { box(x + p[0], y + p[1], 0.09, 0, 2.4, '#4a4e54'); box(x + p[0], y + p[1], 0.05, 2.4, 40, col); } if (!lod) { brace(leg[0], leg[1], 6, 24); brace(leg[0], leg[2], 14, 38); brace(leg[2], leg[3], 14, 38); }
    box(x, y, 0.4, 40, 3, col); for (const z of [13]) for (const [a, b] of [[leg[0], leg[2]], [leg[2], leg[3]]]) poly([[x + a[0], y + a[1] - z], [x + b[0], y + b[1] - z], [x + b[0], y + b[1] - z - 1.6], [x + a[0], y + a[1] - z - 1.6]], shade(col, a === leg[0] ? -0.18 : 0), INK, 0.3);
    const a = [x + 26, y - 13 - 47], c = [x - 30, y + 15 - 47], ap = [x - 1, y - 74]; for (const p of [[-5, -2], [5, 2]]) poly([[x + p[0] - 0.9, y + p[1] - 43], [x + p[0] + 0.9, y + p[1] - 43], [ap[0] + 0.5, ap[1]], [ap[0] - 0.5, ap[1]]], col, INK, 0.3);
    for (const d of [0, 3]) { ctx.strokeStyle = d ? shade(col, 0.15) : col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a[0], a[1] - d); ctx.lineTo(c[0], c[1] - d); ctx.stroke(); } if (!lod) { ctx.strokeStyle = dk; ctx.lineWidth = 0.35; ctx.beginPath(); for (let k = 0; k <= 22; k++) { const p = lerp(a, c, k / 22); ctx[k ? 'lineTo' : 'moveTo'](p[0], p[1] - (k % 2) * 3); } ctx.stroke(); }
    ctx.lineWidth = 0.45; ctx.strokeStyle = '#3a3d42'; ctx.beginPath(); for (const k of [0.02, 0.2, 0.75, 0.98]) { const p = lerp(a, c, k); ctx.moveTo(ap[0], ap[1]); ctx.lineTo(p[0], p[1] - 3); } ctx.stroke();
    const m = lerp(a, c, 0.16); box(m[0], m[1] - 2, 0.1, 0, 6, '#e8ebed'); wallTex(m[0], m[1] - 2, 0.1, 0, 6, 'corr', 1); const k = lerp(a, c, 0.62); box(k[0], k[1] + 6, 0.07, 0, 5, '#f2c94c'); poly(faceQuad(onL, k[0], k[1] + 6, 0.07, 0.1, 0.9, 1.4, 4), '#7fa6bd', null); poly(faceQuad(onR, k[0], k[1] + 6, 0.07, 0.1, 0.9, 1.4, 4), '#a9cfe0', null);
  },
  containers(x, y, def, seed) {
    const cols = ['#b8402f', '#2e6fa8', '#2e7f72', '#cfa03c', '#7a5c3e', '#d9702a', '#5d6168'];
    for (const [dx, dy] of [[-9, -5], [9, -5], [-9, 5], [9, 5]]) { const n = 1 + hash(seed + dx * 3 + dy) % 3; for (let k = 0; k < n; k++) cargoBox(x + dx, y + dy, 0.26, k * 7, 7, cols[hash(seed + k * 17 + dx + dy * 5) % cols.length]); }
  },
  kiosk(x, y, def, seed, lit) {
    // street stall: painted boards, a serving hatch with a counter, menu board, awning, a stand-up table and a roof sign
    const br = S.map === 'brussel', f = 0.34, C = br ? '#f0d9a4' : '#eef0ea'; box(x, y, f, 1, 12, C); wallTex(x, y, f, 1, 12, 'timber', seed); ledge(x, y, f, 0, 1.4, '#5a5f64');
    const q = faceQuad(onR, x, y, f, 0.12, 0.88, 5, 10.4); poly(q, '#3a2f28', '#5a4634', 0.4); if (!lod) for (let k = 0; k < 4; k++) poly(faceQuad(onR, x, y, f, 0.2 + k * 0.17, 0.3 + k * 0.17, 7.4, 9 + k % 2 * 0.6), ['#d8323a', '#f2c94c', '#6aa84f', '#e8e2d0'][k], null); if (lit) { q.fill = '#ffe0a0'; lights.push(q); }
    const o = faceOut(onR), a = onR(x, y, f, 0.1), b = onR(x, y, f, 0.9); poly([[a[0], a[1] - 5], [b[0], b[1] - 5], [b[0] + o[0], b[1] + o[1] - 5], [a[0] + o[0], a[1] + o[1] - 5]], '#b98a5a', 'rgba(40,24,10,0.6)', 0.3);
    poly(faceQuad(onL, x, y, f, 0.18, 0.62, 4, 10), '#26302c', '#a77a46', 0.5); if (!lod) { ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 0.3; for (let k = 0; k < 4; k++) { const e = faceQuad(onL, x, y, f, 0.24, 0.5 + k % 2 * 0.06, 8.8 - k * 1.2, 0); ctx.beginPath(); ctx.moveTo(...e[0]); ctx.lineTo(...e[1]); ctx.stroke(); } }
    box(x, y, f + 0.04, 13, 1.2, br ? '#c8323c' : '#e2b23a'); awning(onR, x, y, f, 0.02, 0.98, 12.4, [br ? '#c8323c' : '#e2b23a', '#fbf6ea'], 3, 1.8); if (br) waffleSign(x, y - 17, 0.85); else friesCone(x, y - 14, 0.85);
    if (!lod) { const t = onR(x, y, 0.62, 0.3); turned(t[0], t[1], 0, [[1.4, 0], [0.4, 0.5], [0.4, 4.6], [2, 5], [2, 5.4]], '#d8dcde', { smooth: false }); }
  },
  flag(x, y, def, seed) {
    const eu = def.style === 'flag' && def.name === 'EU Flag';
    const top = y - 46;
    ctx.strokeStyle = '#d9d9d9'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, top); ctx.stroke();
    // waving cloth, in the city's colours
    // Antwerp: the official city flag, red-white-red in 1:3:1 (Wikimedia Commons, "Flag of Antwerp (City).svg")
    const antw = !eu && S.map === 'antwerpen';
    const stripes = eu ? ['#2f4fa8'] : antw ? ['#da121a', '#ffffff', '#da121a'] : S.map === 'gent' ? ['#1e1f22', '#ffffff'] : S.map === 'oasis' ? ['#2f8f8a', '#f2e3c2', '#c98a3e'] : ['#f2c230', '#2f4fa8'];   // Nahr al-Tamr: made-up sea-sand-dune flag
    const ratio = antw ? [1, 3, 1] : stripes.map(() => 1), tot = ratio.reduce((a, c) => a + c, 0);
    const W2 = 16, H2 = 10, wind = 1 + (weather.wind || 0) / 25, n = 8;
    for (let s2 = 0, acc = 0; s2 < stripes.length; acc += ratio[s2], s2++) {
      ctx.fillStyle = stripes[s2]; ctx.beginPath();
      const y0 = top + H2 * acc / tot, y1 = y0 + H2 * ratio[s2] / tot;
      for (let i = 0; i <= n; i++) { const u = i / n; ctx.lineTo(x + u * W2, y0 + Math.sin(tNow() * 4 * wind + u * 5 + seed) * u * 2); }
      for (let i = n; i >= 0; i--) { const u = i / n; ctx.lineTo(x + u * W2, y1 + Math.sin(tNow() * 4 * wind + u * 5 + seed) * u * 2); }
      ctx.closePath(); ctx.fill();
    }
    if (eu) { ctx.fillStyle = '#f2c94c'; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; ctx.fillRect(x + 8 + Math.cos(a) * 3, top + 5 + Math.sin(a) * 3, 1, 1); } }
  },
  billboard(x, y, def, seed, lit, b) {
    // two posts with a big panel facing the street, painted with the city's own symbols
    const v = (b && b.v) || 0, city = S.map;
    // undo the 'tall' stretch: billboards keep their real proportions
    ctx.save(); ctx.translate(x, y); ctx.scale(1, 1 / TALL); ctx.translate(-x, -y);
    ctx.strokeStyle = '#4a4d52'; ctx.lineWidth = 1.6;
    // panel faces the viewer straight on, so it reads like a real roadside sign
    for (const dx of [-13, 13]) { ctx.beginPath(); ctx.moveTo(x + dx, y); ctx.lineTo(x + dx, y - 16); ctx.stroke(); }
    const W2 = 44, H2 = 24;
    ctx.save(); ctx.translate(x - W2 / 2, y - 14);
    ctx.fillStyle = '#2b2d31'; ctx.fillRect(-1.5, -H2 - 1.5, W2 + 3, H2 + 3);   // frame
    ctx.beginPath(); ctx.rect(0, -H2, W2, H2); ctx.clip();
    billboardArt(city, v, W2, H2);
    ctx.restore();
    ctx.restore();
    if (night()) { const a = [x, y - (14 + H2 + 2) / TALL]; lights.push({ glow: true, x: a[0], y: a[1], r: 16, col: '255,236,190', a: 0.5 }); }
  },
  hospital(x, y, def, seed, lit) {
    // hospital: white tiled ward block with ribbon windows and sun fins, helipad on a deck, glazed emergency wing
    const f = 0.55, h = 40, X = x - 4, Y = y - 3; box(X, Y, f, 0, h, '#f2f5f5'); wallTex(X, Y, f, 0, h, 'panel', seed); ledge(X, Y, f, 0, 2, '#8a979e');
    for (const side of [onL, onR]) for (let r = 0; r < 5; r++) { const z = 3.8 + r * 7; poly(faceQuad(side, X, Y, f, 0.03, 0.97, z - 0.5, z + 4.6), side === onL ? '#a9bcc6' : '#c4d4dc', null); for (let c = 0; c < 6; c++) { const k = hash(seed + r * 9 + c + (side === onR ? 30 : 0)), q = faceQuad(side, X, Y, f, 0.045 + c * 0.155, 0.18 + c * 0.155, z, z + 4.1); windowPoly(q, lit && k % 3 === 0); } if (!lod) ledge(X, Y, f, z + 4.8, 0.5, side === onR ? '#5fa8c0' : '#5fa8c0'); }
    box(X, Y, f + 0.015, h, 1.6, '#dfe6e8'); roofDeck(X, Y, f + 0.015, h + 1.6, 'gravel', seed); box(X + HW * 0.3, Y - 1, 0.13, h + 1, 6, '#c9d2d6'); wallTex(X + HW * 0.3, Y - 1, 0.13, h + 1, 6, 'corr', 2);
    const p = [X - HW * 0.11, Y - h - 2.4]; turned(p[0], p[1], 0, [[2, 0], [2, 1]], '#8a979e', { smooth: false }); poly([[p[0], p[1] - HH * 0.34 - 1], [p[0] + HW * 0.34, p[1] - 1], [p[0], p[1] + HH * 0.34 - 1], [p[0] - HW * 0.34, p[1] - 1]], '#42474c', '#e8ebed', 0.5);
    ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.ellipse(p[0], p[1] - 1, HW * 0.2, HH * 0.2, 0, 0, 7); ctx.stroke(); ctx.save(); ctx.translate(p[0], p[1] - 1); ctx.scale(1, 0.5); ctx.fillStyle = '#f4f6f6'; ctx.font = '800 7px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('H', 0, 0.4); ctx.restore();
    if (lit) for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; lights.push({ glow: true, x: p[0] + Math.cos(a) * HW * 0.28, y: p[1] - 1 + Math.sin(a) * HH * 0.28, r: 2.5, col: '120,255,140', a: 0.9 }); }
    const wx = x + 10, wy = y + 5; box(wx, wy, 0.4, 0, 17, '#e4eaec'); wallTex(wx, wy, 0.4, 0, 17, 'panel', seed + 3); box(wx, wy, 0.415, 17, 1.2, '#c8323c'); roofDeck(wx, wy, 0.415, 18.2, 'sedum', seed);
    glazedFront(onR, wx, wy, 0.4, 0.06, 0.94, 0.6, 7, '#4a5a66', lit); for (let c = 0; c < 3; c++) winL(wx, wy, 0.4, 0, 0.1 + c * 0.29, 0.22, 4, 8, lit && c !== 1);
    const o = faceOut(onR), a = onR(wx, wy, 0.4, 0.12), b = onR(wx, wy, 0.4, 0.88), O = 3.2; poly([[a[0], a[1] - 8.4], [b[0], b[1] - 8.4], [b[0] + o[0] * O, b[1] + o[1] * O - 8.4], [a[0] + o[0] * O, a[1] + o[1] * O - 8.4]], 'rgba(200,228,238,0.85)', '#5a6a74', 0.4); poly([[a[0] + o[0] * O, a[1] + o[1] * O - 8.4], [b[0] + o[0] * O, b[1] + o[1] * O - 8.4], [b[0] + o[0] * O, b[1] + o[1] * O - 7.2], [a[0] + o[0] * O, a[1] + o[1] * O - 7.2]], '#c8202f', null); for (const q of [a, b]) turned(q[0] + o[0] * O * 0.9, q[1] + o[1] * O * 0.9, 0, [[0.45, 0], [0.45, 7.4]], '#8a979e', { smooth: false });
    const K = (u0, u1, z0, z1, c) => poly(faceQuad(onR, wx, wy, 0.4, u0, u1, z0, z1), c, null); K(0.36, 0.64, 9.6, 16.4, '#ffffff'); K(0.46, 0.54, 10.4, 15.6, '#c8202f'); K(0.4, 0.6, 12.1, 13.9, '#c8202f'); if (lit) { const e = onR(wx, wy, 0.4, 0.5); lights.push({ glow: true, x: e[0], y: e[1] - 13, r: 7, col: '255,80,80', a: 0.6 }); }
  },
  police(x, y, def, seed, lit) {
    // police station: dark brick on a stone base, lintelled windows, a blue lit fascia, front steps, the garage and a mast
    const f = 0.62, h = 26, C = '#9a6a52'; box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'brick', seed); for (const side of [onL, onR]) poly(faceQuad(side, x, y, f, 0, 1, 0, 3), side === onL ? '#8a857a' : '#a39e92', null); wallTex(x, y, f, 0, 3, 'stone', seed); ledge(x, y, f, 13.4, 0.9, '#d8cbb2');
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) { const u = 0.1 + c * 0.3, z = 4.6 + r * 10.4, H = r ? 5 : 6.4; if (!(r === 0 && c === 1)) { winR(x, y, f, 0, u, 0.19, z, H, lit); trim(onR, x, y, f, u, 0.19, z, H, 'stone', '#d8cbb2'); } if (r || c === 2) { winL(x, y, f, 0, u, 0.19, z, H, lit); trim(onL, x, y, f, u, 0.19, z, H, 'stone', '#b9ad96'); } }
    rollerDoor(onL, x, y, f, 0.1, 0.44, 8.4, '#e4e8ea'); if (!lod) for (let k = 0; k < 8; k++) poly(faceQuad(onL, x, y, f, 0.1 + k * 0.055, 0.155 + k * 0.055, 8.9, 9.7), k % 2 ? '#2f4fa8' : '#f4f6f6', null);
    nameBoard(onR, x, y, f, 0.02, 0.98, h - 5, h - 0.6, 'POLITIE', '#2f4fa8', '#ffffff', lit); box(x, y, f + 0.025, h, 1.8, '#d8cbb2'); roofDeck(x, y, f + 0.025, h + 1.8, 'felt', seed);
    ctx.strokeStyle = '#55595f'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(x - 6, y - h - 1); ctx.lineTo(x - 6, y - h - 16); for (const z of [7, 10, 13]) { ctx.moveTo(x - 8, y - h - z); ctx.lineTo(x - 4, y - h - z); } ctx.stroke(); box(x + 6, y - 3, 0.09, h + 1.8, 2.6, '#c9ced2');
    frontDoor(onR, x, y, f, 0.42, 0.16, 7, '#27408a', lit); stoop(onR, x, y, f, 0.38, 0.62, 2, 0.8, '#b9b4a8'); for (const u of [0.34, 0.66]) { const d = onR(x, y, f, u), o = faceOut(onR), px = d[0] + o[0] * 0.5, py = d[1] + o[1] * 0.5 - 8.4; turned(px, py, 0, [[0.5, 0], [1, 0.6], [1, 2], [0.4, 2.8]], '#2f6fff', { smooth: false }); if (night()) lights.push({ glow: true, x: px, y: py - 1, r: 7, col: '80,130,255', a: 0.9 }); }
  },
  library(x, y, def, seed, lit) {
    // library: a glass ground floor full of bookshelves under a timber box with deep windows, a roof garden and book spines
    const f = 0.66, h = 30, W = ['#b08a5a', '#c9a77a', '#8f6f4a'][seed % 3], bk = ['#c8202f', '#2f6fb0', '#e2b23a', '#3fa77c', '#7a4f8a', '#e8e2d0']; box(x, y, f - 0.02, 0, 9, '#5f7480');
    for (const side of [onL, onR]) for (let c = 0; c < 5; c++) { const q = faceQuad(side, x, y, f - 0.02, 0.02 + c * 0.194, 0.2 + c * 0.194, 0.6, 8.6); poly(q, side === onL ? '#54707e' : '#7d9caa', '#e4e8ea', 0.35); if (!lod) { for (let r = 0; r < 3; r++) for (let k = 0; k < 7; k++) { const v = hash(seed + c * 31 + r * 7 + k); poly(lerpQuad(q, 0.08 + k * 0.12, 0.17 + k * 0.12, 0.08 + r * 0.28, 0.2 + r * 0.28 + v % 4 * 0.03), bk[v % 6], null); } poly(lerpQuad(q, 0.55, 0.8, 0, 1), 'rgba(255,255,255,0.13)', null); } if (lit) { q.fill = 'rgba(255,214,140,0.72)'; lights.push(q); } }
    box(x, y, f + 0.02, 9, h - 9, W); wallTex(x, y, f + 0.02, 9, h - 9, 'timber', seed); ledge(x, y, f + 0.02, 9, 0.9, '#3f3428'); ledge(x, y, f + 0.02, h - 1, 1.2, '#3f3428');
    for (let c = 0; c < 3; c++) { const u = 0.1 + c * 0.29; poly(faceQuad(onL, x, y, f + 0.02, u - 0.02, u + 0.24, 12, 25), '#3f3428', null); const q = faceQuad(onL, x, y, f + 0.02, u, u + 0.22, 12.8, 24.2); windowPoly(q, lit && c !== 1); }
    const strip = faceQuad(onR, x, y, f + 0.02, 0.06, 0.94, 20.4, 25.6); poly(strip, '#3f3428', null); for (let k = 0; k < 5; k++) { const q = faceQuad(onR, x, y, f + 0.02, 0.075 + k * 0.172, 0.235 + k * 0.172, 21, 25); windowPoly(q, lit && k % 2 === 0); }
    nameBoard(onR, x, y, f + 0.02, 0.05, 0.95, 13, 18, 'BIBLIOTHEEK', null, '#fbf6ea', lit); roofDeck(x, y, f + 0.02, h, 'sedum', seed);
    for (let k = 0; k < 4; k++) { const ox = (k % 2) * 1.2 - 0.6; box(x + ox, y - 1, 0.13, h - 0.8 + k * 2.5, 2.3, bk[k]); if (!lod) for (const side of [onL, onR]) poly(faceQuad(side, x + ox, y - 1, 0.13, 0.05, 1, h - 0.4 + k * 2.5, h + 1.1 + k * 2.5), side === onL ? '#e6dfcc' : bk[k], null); }
    const d = faceQuad(onR, x, y, f - 0.02, 0.41, 0.59, 0, 8); poly(d, '#2f3b42', '#e4e8ea', 0.5); poly(lerpQuad(d, 0.08, 0.47, 0.05, 0.94), '#a9c4d0', null); poly(lerpQuad(d, 0.53, 0.92, 0.05, 0.94), '#a9c4d0', null);
  },
  bank(x, y, def, seed, lit) {
    // bank: rusticated base, tall arched windows, a portico of round columns with a carved pediment, bronze doors, steps
    const f = 0.66, h = 34, ST = ['#e6dcc6', '#d9cfb8', '#ece4d2'][seed % 3]; box(x, y, f, 0, h, ST); wallTex(x, y, f, 0, h, 'stone', seed); ledge(x, y, f, 0, 3.6, '#bfb39a');
    for (let c = 0; c < 3; c++) { archWin(onL, x, y, f, 0.1 + c * 0.3, 0.17, 7, 13, lit && c !== 1, 'round', '#d8ccb2'); winL(x, y, f, 0, 0.1 + c * 0.3, 0.17, 24, 4, lit && c === 1); } ledge(x, y, f, 22, 0.9, '#efe6d2');
    poly(faceQuad(onR, x, y, f, 0.04, 0.96, 3.6, h - 7), 'rgba(70,56,40,0.3)', null); for (const u of [0.13, 0.7]) archWin(onR, x, y, f, u, 0.16, 8, 14, lit, 'round', '#efe6d2');
    poly(faceQuad(onR, x, y, f, 0.38, 0.62, 3.6, 20), '#efe6d2', 'rgba(60,48,34,0.6)', 0.3); for (const k of [0, 1]) { const q = faceQuad(onR, x, y, f, 0.405 + k * 0.1, 0.495 + k * 0.1, 3.6, 17); poly(q, '#7a5a34', '#3d2a16', 0.35); if (!lod) for (let r = 0; r < 4; r++) poly(lerpQuad(q, 0.18, 0.82, 0.06 + r * 0.23, 0.23 + r * 0.23), '#9a7544', '#543a1e', 0.2); }
    stoop(onR, x, y, f, 0.02, 0.98, 4, 0.9, '#d0c5ad'); const o = faceOut(onR); for (let c = 0; c < 6; c++) { const q = onR(x, y, f, 0.06 + c * 0.176); turned(q[0] + o[0] * 1.1, q[1] + o[1] * 1.1, 3.4, [[1.5, 0], [1.5, 0.7], [1.05, 1.1], [0.95, 12], [0.85, 22], [1.4, 23], [1.4, 23.8]], '#f4efe2', { smooth: false, ribs: 5, rib: 'rgba(120,104,78,0.4)' }); }
    const at = (u, z, k = 1.9) => { const p = onR(x, y, f, u); return [p[0] + o[0] * k, p[1] + o[1] * k - z]; }; poly([at(-0.01, 27), at(1.01, 27), at(1.01, 31.6), at(-0.01, 31.6)], '#ece2ca', 'rgba(60,48,34,0.6)', 0.35); poly([at(-0.01, 27, 0), at(-0.01, 27), at(-0.01, 31.6), at(-0.01, 31.6, 0)], '#c4b89c', null);
    ctx.save(); { const a = at(0, 29.3), b = at(1, 29.3), dx = b[0] - a[0]; ctx.transform(1, (b[1] - a[1]) / dx, 0, 1, a[0], a[1]); ctx.fillStyle = '#3b3328'; ctx.font = '800 3.6px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; if (!lod) ctx.fillText(['BANK', 'BANQUE', 'NATIONALE BANK'][seed % 3], dx / 2, 0, dx - 4); } ctx.restore();
    box(x, y, f + 0.02, h - 1, 2, '#d0c5ad'); roofDeck(x, y, f + 0.02, h + 1, 'gravel', seed); const A = at(-0.03, 31.6), C = at(1.03, 31.6), T = at(0.5, 41); poly([A, T, [T[0] - 5, T[1] - 5 * HH / HW], [A[0] - 5, A[1] - 5 * HH / HW]], '#8b98a3', 'rgba(60,48,34,0.6)', 0.35); poly([A, C, T], '#efe6d2', 'rgba(60,48,34,0.7)', 0.45);
    if (!lod) { poly([at(0.1, 32.8), at(0.9, 32.8), at(0.5, 39.6)], '#cdc0a2', 'rgba(90,74,52,0.6)', 0.3); const q = at(0.5, 34.8); turned(q[0], q[1] + 1, 0, [[1.6, 0], [1.6, 2.6]], '#e2b23a', { smooth: false }); for (const u of [0.3, 0.7]) { const e = at(u, 33); statueFig(e[0], e[1] + 0.4, '#efe6d2'); } }
  },
  prison(x, y, def, seed, lit) {
    // walled compound: precast concrete wall with buttresses, an anti-climb pipe and razor-wire coils on top,
    // watchtowers with glazed cabs, a steel sally-port gate with a barrier, patrol track and exercise court
    const f = 0.92, wh = 13, CON = '#aaa59a';
    const T = [x, y - HH * f], Rr = [x + HW * f, y], B = [x, y + HH * f], L = [x - HW * f, y];
    const lerp = (p, q, u) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
    poly([T, Rr, B, L], '#8d8981', null);                                                  // yard
    const g = 0.84; poly([[x, y - HH * g], [x + HW * g, y], [x, y + HH * g], [x - HW * g, y]], '#9c988e', null);   // patrol track inside
    // exercise court behind the block: painted lines and a hoop
    { const cx = x - HW * 0.3, cy = y - HH * 0.38, k = 0.17;
      poly([[cx, cy - HH * k], [cx + HW * k, cy], [cx, cy + HH * k], [cx - HW * k, cy]], '#7d8a7a', 'rgba(255,255,255,0.75)', 0.45);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 0.35; ctx.beginPath(); ctx.moveTo(cx - HW * k / 2, cy - HH * k / 2); ctx.lineTo(cx + HW * k / 2, cy + HH * k / 2); ctx.stroke();
      ctx.fillStyle = '#3a3d42'; ctx.fillRect(cx - HW * k * 0.8 - 0.3, cy - 6, 0.6, 6); ctx.fillStyle = '#f2f2f2'; ctx.fillRect(cx - HW * k * 0.8 - 1.5, cy - 7.5, 3, 2); }
    // one wall run: face, panel joints, buttresses (outside only), coping pipe and razor coils
    const wallRun = (p, q, col, outside) => {
      poly([p, q, [q[0], q[1] - wh], [p[0], p[1] - wh]], col, 'rgba(30,28,25,0.55)', 0.5);
      ctx.strokeStyle = 'rgba(0,0,0,0.13)'; ctx.lineWidth = 0.35; ctx.beginPath();
      for (let k = 1; k < 10; k++) { const a = lerp(p, q, k / 10); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0], a[1] - wh); }
      const a0 = lerp(p, q, 0), a1 = lerp(p, q, 1); ctx.moveTo(a0[0], a0[1] - 4.5); ctx.lineTo(a1[0], a1[1] - 4.5); ctx.moveTo(a0[0], a0[1] - 9); ctx.lineTo(a1[0], a1[1] - 9);
      ctx.stroke();
      poly([p, q, [q[0], q[1] - 1.2], [p[0], p[1] - 1.2]], 'rgba(40,35,30,0.2)', null);  // damp/dirt line at the foot
      if (outside) for (let k = 1; k < 10; k += 2) {                                        // buttresses: lit face + shadow side
        const a = lerp(p, q, k / 10 - 0.012), b = lerp(p, q, k / 10 + 0.012), dx = q[0] > p[0] ? 1 : -1;
        poly([a, b, [b[0], b[1] - wh + 1], [a[0], a[1] - wh + 1]], shade(col, 0.07), null);
        poly([b, [b[0] + 0.9 * dx, b[1] + 0.45], [b[0] + 0.9 * dx, b[1] - wh + 1.6], [b[0], b[1] - wh + 1]], shade(col, -0.18), null);
      }
      // anti-climb pipe on the coping
      ctx.lineCap = 'round'; ctx.strokeStyle = shade(col, -0.25); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p[0], p[1] - wh - 0.4); ctx.lineTo(q[0], q[1] - wh - 0.4); ctx.stroke();
      ctx.strokeStyle = '#c9c6bf'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(p[0], p[1] - wh - 1); ctx.lineTo(q[0], q[1] - wh - 1); ctx.stroke(); ctx.lineCap = 'butt';
      if (!lod) { ctx.strokeStyle = 'rgba(205,208,214,0.85)'; ctx.lineWidth = 0.3;                // razor-wire coils
        for (let k = 0; k <= 24; k++) { const a = lerp(p, q, k / 24); ctx.beginPath(); ctx.ellipse(a[0], a[1] - wh - 2.6, 1.1, 1.3, 0.5, 0, 7); ctx.stroke(); } }
    };
    // watchtower: concrete shaft, steel gallery, glazed cab, flat roof with a searchlight
    const tower = (c) => {   // shaft tall enough that the back tower's cab clears the cell-block roof
      const S0 = 28;
      box(c[0], c[1], 0.055, 0, S0, '#8f8a80');
      box(c[0], c[1], 0.105, S0, 0.8, '#55595f');
      box(c[0], c[1], 0.085, S0 + 0.8, 4.2, '#2c3a4a');
      ctx.strokeStyle = 'rgba(190,200,210,0.6)'; ctx.lineWidth = 0.3; ctx.beginPath();
      for (const dx of [-2.2, 0, 2.2]) { ctx.moveTo(c[0] + dx, c[1] - S0 - 0.8 - Math.abs(dx) * 0.3); ctx.lineTo(c[0] + dx, c[1] - S0 - 5 - Math.abs(dx) * 0.3); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(60,64,70,0.9)'; ctx.lineWidth = 0.35; ctx.beginPath();         // gallery railing
      ctx.moveTo(c[0] - HW * 0.105, c[1] - S0 - 2); ctx.lineTo(c[0], c[1] + HH * 0.105 - S0 - 2); ctx.lineTo(c[0] + HW * 0.105, c[1] - S0 - 2); ctx.stroke();
      box(c[0], c[1], 0.12, S0 + 5, 1.1, '#3a3d42');
      ctx.fillStyle = '#d9d6cc'; ctx.fillRect(c[0] + 0.8, c[1] - S0 - 7.4, 1.6, 1.4);
      if (lit || night()) ctx.fillStyle = 'rgba(255,230,160,0.55)', ctx.fillRect(c[0] - 2, c[1] - S0 - 4.5, 4, 3);
    };
    wallRun(L, T, shade(CON, -0.12), false); wallRun(T, Rr, shade(CON, -0.02), false);    // back walls, inner side
    tower(T);
    // cell block: brick with concrete floor bands, narrow barred cell windows with sills, a glazed stair core
    // on the front corner, a lower admin wing towards the gate, and roof plant that stands on the roof
    const bf = 0.5, bh = 30, BRK = '#9c5440';
    box(x, y, bf, 0, bh, BRK);
    for (const side of [onR, onL]) {
      for (const z of [10, 20]) poly(faceQuad(side, x, y, bf, 0, 1, z - 0.5, z + 0.6), '#cfc8b8', null);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) {
        const u = 0.06 + c * 0.155, z = 3 + r * 10, on = lit && (hash(seed + r * 7 + c * 3 + (side === onR ? 0 : 50)) & 3) === 0;
        poly(faceQuad(side, x, y, bf, u - 0.01, u + 0.07, z - 0.7, z), '#d8d2c4', null);                       // sill
        poly(faceQuad(side, x, y, bf, u, u + 0.06, z, z + 5), on ? '#e8c77a' : '#2a2f36', 'rgba(20,18,16,0.5)', 0.3);
        ctx.strokeStyle = 'rgba(175,180,188,0.9)'; ctx.lineWidth = 0.3; ctx.beginPath();
        for (const k of [0.33, 0.66]) { const q = faceQuad(side, x, y, bf, u + 0.06 * k, u + 0.06 * k, z, z + 5); ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[3][0], q[3][1]); }
        ctx.stroke();
      }
    }
    box(x, y, bf + 0.02, bh, 2, '#7d4434');                                                         // parapet
    box(x - HW * 0.16, y - HH * 0.1, 0.09, bh + 2, 4, '#9a9890');                                    // air handler
    ctx.fillStyle = '#5d6168'; { const p = [x - HW * 0.16, y - HH * 0.1 - bh - 6]; ctx.beginPath(); ctx.ellipse(p[0], p[1], 1.6, 0.8, 0, 0, 7); ctx.fill(); }
    box(x + HW * 0.18, y - HH * 0.12, 0.05, bh + 2, 2.5, '#8f8a80');                                  // vent hood
    box(x + HW * 0.02, y - HH * 0.3, 0.04, bh + 2, 6, '#7d7a72');                                    // flue
    // stair core on the front corner, taller than the block, with a vertical glazing strip
    { const sx = x, sy = y + HH * bf - HH * 0.06; box(sx, sy, 0.1, 0, bh + 6, '#b9b3a6');
      poly(faceQuad(onR, sx, sy, 0.1, 0.35, 0.65, 4, bh + 3), lit ? '#c9b98a' : '#3b4a5a', 'rgba(20,20,22,0.4)', 0.3);
      poly(faceQuad(onL, sx, sy, 0.1, 0.35, 0.65, 4, bh + 3), lit ? '#b9a97a' : '#34414f', 'rgba(20,20,22,0.4)', 0.3); }
    // admin wing on the gate side: light concrete, ribbon window, flat roof with parapet
    { const wx = x + HW * 0.43, wy = y + HH * 0.23, wf = 0.16, wh2 = 17;
      box(wx, wy, wf, 0, wh2, '#c8c2b5');
      for (const side of [onR, onL]) poly(faceQuad(side, wx, wy, wf, 0.08, 0.92, 11, 14), lit ? '#e8d49a' : '#4b5b6b', 'rgba(20,20,22,0.4)', 0.3);
      box(wx, wy, wf + 0.01, wh2, 1, '#9a948a');
      box(wx + 1.5, wy - 0.5, 0.04, wh2 + 1, 2, '#9a9890'); }
    wallRun(L, B, shade(CON, -0.2), true);                                               // front walls, outside
    wallRun(B, Rr, shade(CON, -0.04), true);
    // sally port in the front-right wall: steel doors, lintel, lamp, warning stripes and a barrier outside
    { const u0 = 0.4, u1 = 0.62, gh = 9.5, o = faceOut(onR);
      poly(faceQuad(onR, x, y, f, u0 - 0.03, u1 + 0.03, 0, gh + 1.6), '#6c6f75', 'rgba(20,20,22,0.6)', 0.4);
      poly(faceQuad(onR, x, y, f, u0, u1, 0, gh), '#474c54', 'rgba(15,15,18,0.6)', 0.4);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 0.4; ctx.beginPath();
      for (let k = 1; k < 8; k++) { const q = faceQuad(onR, x, y, f, u0 + (u1 - u0) * k / 8, u0 + (u1 - u0) * k / 8, 0.3, gh - 0.3); ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[3][0], q[3][1]); }
      ctx.stroke();
      const m = faceQuad(onR, x, y, f, (u0 + u1) / 2, (u0 + u1) / 2, 0, gh); ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(m[0][0], m[0][1]); ctx.lineTo(m[3][0], m[3][1]); ctx.stroke();
      for (let k = 0; k < 6; k++) poly(faceQuad(onR, x, y, f, u0 - 0.03 + (u1 - u0 + 0.06) * k / 6, u0 - 0.03 + (u1 - u0 + 0.06) * (k + 0.5) / 6, gh + 0.4, gh + 1.4), '#e0b62e', null);
      const lp = onR(x, y, f, (u0 + u1) / 2); ctx.fillStyle = night() ? '#ffe9a8' : '#d8d4c8'; ctx.fillRect(lp[0] - 0.8, lp[1] - gh - 3, 1.6, 0.9);
      if (night()) lights.push({ glow: true, x: lp[0], y: lp[1] - gh - 2, r: 9, col: '255,225,160', a: 0.8 });
      // barrier: post outside the gate and a red/white arm along the wall
      const bp = onR(x, y, f, u1 + 0.05), px = bp[0] + o[0] * 1.8, py = bp[1] + o[1] * 1.8;
      ctx.fillStyle = '#d9d4c6'; ctx.fillRect(px - 0.9, py - 3.2, 1.8, 3.2); ctx.fillStyle = '#b02a20'; ctx.fillRect(px - 0.9, py - 3.2, 1.8, 0.8);
      const ap = onR(x, y, f, u0 - 0.02), ex = ap[0] + o[0] * 1.8, ey = ap[1] + o[1] * 1.8;
      ctx.lineWidth = 0.9; for (let k = 0; k < 6; k++) { const a = k / 6, b = (k + 1) / 6; ctx.strokeStyle = k % 2 ? '#f2f2f2' : '#c0392b'; ctx.beginPath(); ctx.moveTo(px + (ex - px) * a, py - 2.6 + (ey - py) * a); ctx.lineTo(px + (ex - px) * b, py - 2.6 + (ey - py) * b); ctx.stroke(); }
    }
    tower(L); tower(Rr); tower(B);
    if (night()) {
      for (const c of [L, B, Rr]) lights.push({ glow: true, x: c[0], y: c[1] - 31, r: 10, col: '255,245,220', a: 0.7 });
      const a = tNow() * 0.6 + (seed % 7);                                                // searchlight spot sweeping the yard
      lights.push({ glow: true, x: x + Math.cos(a) * HW * 0.6, y: y + Math.sin(a) * HH * 0.6, r: 14, col: '255,250,225', a: 0.55 });
    }
  },
  plaza(x, y, def, seed, lit) {
    // paved square with a fountain in the middle, trees on the corners and a café terrace
    const f = 0.95;
    poly([[x, y - HH * f], [x + HW * f, y], [x, y + HH * f], [x - HW * f, y]], '#d6ccb8', null);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 0.5;
    for (let k = 1; k < 5; k++) { const u = k / 5; ctx.beginPath(); ctx.moveTo(x - HW * f * (1 - u), y - HH * f * u); ctx.lineTo(x + HW * f * u, y + HH * f * (1 - u)); ctx.stroke(); }
    // trees on the back corners first, then the fountain, then front corners
    const treeAt = (tx, ty) => { ctx.fillStyle = '#6b4a2b'; ctx.fillRect(tx - 0.8, ty - 9, 1.6, 9); crown(tx, ty - 13, 5.6, 5.8, '#4f8a3c', Math.round(tx * 7 + ty * 13), { trunkTop: ty - 8, bark: '#6b4a2b', branches: 4 }); };
    treeAt(x, y - HH * 0.7);
    box(x, y, 0.3, 0, 2.5, '#cfc5ae');
    ctx.fillStyle = '#7fc4e6'; ctx.beginPath(); ctx.ellipse(x, y - 2.5, HW * 0.26, HH * 0.26, 0, 0, 7); ctx.fill();
    box(x, y, 0.05, 2.5, 7, '#cfc5ae');
    ctx.strokeStyle = 'rgba(200,235,250,0.9)'; ctx.lineWidth = 0.8;
    const ph = (tNow() * 2) % 1;
    for (const dx of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x, y - 10); ctx.quadraticCurveTo(x + dx * 5, y - 13 + ph, x + dx * 7, y - 3); ctx.stroke(); }
    treeAt(x - HW * 0.7, y); treeAt(x + HW * 0.7, y);
    // café umbrellas with little tables at the front
    for (const [dx, col] of [[-6, '#c0392b'], [5, '#2e6fa8']]) {
      const ux = x + dx, uy = y + HH * 0.55 - Math.abs(dx) * 0.2;
      ctx.fillStyle = '#5a3a28'; ctx.fillRect(ux - 0.4, uy - 6, 0.8, 6);
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(ux - 5, uy - 6); ctx.lineTo(ux, uy - 9); ctx.lineTo(ux + 5, uy - 6); ctx.closePath(); ctx.fill();
    }
  },
  monument(x, y, def, seed, lit, b) {
    // every statue is a specific, recognisable one, with its name on the plinth
    const v = (b && b.v) || 0, city = S.map;
    const BR = '#4f6a58', BRd = '#3e5547', STONE = '#d6cdbb';
    const plate = (name, z) => { ctx.save(); ctx.translate(x, y - z); ctx.fillStyle = '#2b2d31'; ctx.fillRect(-7, -2.4, 14, 3.4); ctx.fillStyle = '#e8c96a'; ctx.font = '700 2.4px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, 0, -0.7, 13); ctx.restore(); };
    const fig = (fx, fy, h, col = BR) => { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(fx - 2.4, fy); ctx.lineTo(fx + 2.4, fy); ctx.lineTo(fx + 1.6, fy - h * 0.75); ctx.lineTo(fx - 1.6, fy - h * 0.75); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.arc(fx, fy - h * 0.86, h * 0.13, 0, 7); ctx.fill(); };
    const arm = (fx, fy, dx, dy, col = BR, w = 1.3) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + dx, fy + dy); ctx.stroke(); ctx.lineCap = 'butt'; };
    if (city === 'oasis') {
      if (v === 0) {
        // sandstone obelisk with carved bands and a golden tip
        ctx.fillStyle = '#c9a77a'; ctx.fillRect(x - 6, y - 3, 12, 3);
        ctx.fillStyle = '#d8b98a'; ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y - 3); ctx.lineTo(x + 2, y - 34); ctx.lineTo(x - 2, y - 34); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#b8935f'; ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x + 3, y - 3); ctx.lineTo(x + 2, y - 34); ctx.lineTo(x, y - 34); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#e8c96a'; ctx.beginPath(); ctx.moveTo(x - 2, y - 34); ctx.lineTo(x + 2, y - 34); ctx.lineTo(x, y - 39); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#9b7a4c'; for (const z of [10, 18, 26]) ctx.fillRect(x - 2.6, y - z, 5.2, 0.8);
        plate('OBELISK', 1);
      } else {
        // bronze camel on a plinth: the caravans that founded the town
        ctx.fillStyle = STONE; ctx.fillRect(x - 8, y - 6, 16, 6);
        ctx.fillStyle = BR; ctx.beginPath(); ctx.ellipse(x, y - 13, 6, 3, 0, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.arc(x - 1.5, y - 16, 2.4, Math.PI, 0); ctx.fill(); ctx.beginPath(); ctx.arc(x + 2, y - 16, 2.2, Math.PI, 0); ctx.fill();
        arm(x + 5, y - 13, 3, -6, BR, 1.6); ctx.beginPath(); ctx.ellipse(x + 8.6, y - 19.5, 2, 1.2, 0, 0, 7); ctx.fill();
        for (const dx of [-4, -2, 2, 4]) arm(x + dx, y - 11, 0, 5, BRd, 1.1);
        plate('CARAVAN', 1);
      }
      return;
    }
    if (city === 'antwerpen' && v === 0) {
      // Brabo fountain: Silvius Brabo on a rocky mound, throwing the giant's hand; water spouting below
      ctx.fillStyle = '#7fc4e6'; ctx.beginPath(); ctx.ellipse(x, y, 17, 8.5, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = STONE; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = '#6b6a60';
      ctx.beginPath(); ctx.moveTo(x - 9, y); ctx.lineTo(x - 6, y - 8); ctx.lineTo(x - 2, y - 12); ctx.lineTo(x + 3, y - 14); ctx.lineTo(x + 7, y - 9); ctx.lineTo(x + 9, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5a594f'; ctx.beginPath(); ctx.moveTo(x - 4, y - 6); ctx.lineTo(x, y - 11); ctx.lineTo(x + 4, y - 6); ctx.closePath(); ctx.fill();
      fig(x + 1, y - 14, 13);
      arm(x + 2, y - 23, 5, -6);                                       // throwing arm
      ctx.fillStyle = '#d9b44a'; ctx.beginPath(); ctx.ellipse(x + 8, y - 30, 1.8, 1.2, 0.4, 0, 7); ctx.fill();   // the hand
      ctx.fillStyle = BR; ctx.beginPath(); ctx.ellipse(x - 5, y - 9, 3, 1.2, 0.3, 0, 7); ctx.fill();          // the giant at his feet
      ctx.strokeStyle = 'rgba(210,240,255,0.9)'; ctx.lineWidth = 0.8; const ph = (tNow() * 2) % 1;
      for (const dx of [-7, 0, 7]) { ctx.beginPath(); ctx.moveTo(x + dx, y - 5); ctx.quadraticCurveTo(x + dx * 1.4, y - 9 + ph * 2, x + dx * 1.8, y - 1); ctx.stroke(); }
      plate('BRABO', 1);
    } else if (city === 'antwerpen') {
      // Rubens on the Groenplaats: tall plinth, painter with hat and cape, palette in hand
      box(x, y, 0.34, 0, 4, STONE); box(x, y, 0.2, 4, 16, '#c4baa6'); box(x, y, 0.24, 20, 2, STONE);
      fig(x, y - 22, 15);
      ctx.fillStyle = BRd; ctx.beginPath(); ctx.moveTo(x - 3.5, y - 22); ctx.quadraticCurveTo(x - 5, y - 30, x - 1.5, y - 34); ctx.lineTo(x - 1.5, y - 22); ctx.fill();   // cape
      ctx.fillStyle = BRd; ctx.beginPath(); ctx.ellipse(x, y - 36.4, 3.6, 1, 0, 0, 7); ctx.fill(); ctx.fillRect(x - 1.6, y - 39, 3.2, 2.6);                      // broad hat
      arm(x + 1.5, y - 31, 4, 2); ctx.fillStyle = BR; ctx.beginPath(); ctx.ellipse(x + 6, y - 29, 2.2, 1.4, 0.3, 0, 7); ctx.fill();                                // palette
      plate('RUBENS', 12);
    } else if (city === 'brussel' && v === 0) {
      // Godfrey of Bouillon on the Koningsplein: rider on a rearing horse, raising a banner
      box(x, y, 0.36, 0, 4, STONE); box(x, y, 0.26, 4, 12, '#c4baa6');
      const t = y - 16;
      // horse in profile, walking: body, neck, head, four legs, tail
      ctx.fillStyle = BR; ctx.strokeStyle = BR; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.ellipse(x, t - 7, 6.5, 2.8, 0, 0, 7); ctx.fill();
      ctx.lineWidth = 1.3;
      for (const [lx, dx] of [[-4.5, -0.6], [-3, 0.4], [3.5, 0.8], [5, -0.4]]) { ctx.beginPath(); ctx.moveTo(x + lx, t - 6); ctx.lineTo(x + lx + dx, t); ctx.stroke(); }
      ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(x + 5, t - 8); ctx.lineTo(x + 8, t - 13); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(x + 9.5, t - 13, 2.6, 1.3, 0.35, 0, 7); ctx.fill();
      ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 6.3, t - 8); ctx.quadraticCurveTo(x - 9, t - 6, x - 8, t - 2.5); ctx.stroke();
      // rider with helmet, raising the banner
      ctx.fillRect(x - 1.6, t - 15, 3.2, 6); ctx.beginPath(); ctx.arc(x, t - 16.5, 1.6, 0, 7); ctx.fill();
      ctx.fillRect(x - 1.2, t - 9.5, 1, 3.5);
      ctx.lineWidth = 0.8; ctx.strokeStyle = BRd; ctx.beginPath(); ctx.moveTo(x + 1.5, t - 13); ctx.lineTo(x + 2.5, t - 30); ctx.stroke();
      ctx.fillStyle = BR; ctx.beginPath(); ctx.moveTo(x + 2.5, t - 30); ctx.lineTo(x + 9, t - 28); ctx.lineTo(x + 2.4, t - 25); ctx.closePath(); ctx.fill();
      ctx.lineCap = 'butt';
      plate('GODFRIED', 8);
    } else if (city === 'brussel') {
      // Congress Column: tall fluted column with King Leopold I on top and the eternal flame at its foot
      box(x, y, 0.4, 0, 5, STONE); box(x, y, 0.16, 5, 6, '#cfc5ae');
      ctx.fillStyle = '#e4dccb'; ctx.fillRect(x - 2.6, y - 50, 5.2, 39);
      ctx.strokeStyle = 'rgba(120,110,90,0.4)'; ctx.lineWidth = 0.4; for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(x + k * 1.5, y - 11); ctx.lineTo(x + k * 1.5, y - 50); ctx.stroke(); }
      ctx.fillStyle = '#cfc5ae'; ctx.fillRect(x - 3.6, y - 52, 7.2, 2.4);
      fig(x, y - 52, 9);
      const fl = Math.sin(tNow() * 9) * 0.6;
      ctx.fillStyle = '#f29e4c'; ctx.beginPath(); ctx.moveTo(x + 6, y - 2); ctx.quadraticCurveTo(x + 7 + fl, y - 6, x + 7.5, y - 9); ctx.quadraticCurveTo(x + 8.5 - fl, y - 5, x + 9, y - 2); ctx.fill();
      if (night()) lights.push({ glow: true, x: x + 7.5, y: y - 5, r: 8, col: '255,170,60', a: 0.8 });
      plate('CONGRESKOLOM', 3);
    } else if (city === 'gent' && v === 0) {
      // Jacob van Artevelde on the Vrijdagmarkt: on a tall decorated plinth, arm stretched out pointing
      box(x, y, 0.38, 0, 4, STONE); box(x, y, 0.24, 4, 18, '#b9b0a0'); box(x, y, 0.28, 22, 2, STONE);
      for (const u of [0.25, 0.75]) { const q = onR(x, y, 0.24, u); ctx.fillStyle = BRd; ctx.fillRect(q[0] - 1.2, q[1] - 16, 2.4, 8); }   // bronze reliefs
      fig(x, y - 24, 15);
      ctx.fillStyle = BRd; ctx.beginPath(); ctx.moveTo(x - 2.6, y - 24); ctx.lineTo(x - 4, y - 32); ctx.lineTo(x - 1.4, y - 36); ctx.closePath(); ctx.fill();  // mantle
      ctx.fillStyle = BRd; ctx.fillRect(x - 1.8, y - 41, 3.6, 1.6);                                                     // cap
      arm(x + 1.5, y - 34, 8, -2, BR, 1.5);                                                                              // pointing arm
      plate('ARTEVELDE', 14);
    } else {
      // Van Eyck monument near Sint-Baafs: the two painter brothers seated side by side on one plinth
      box(x, y, 0.42, 0, 4, STONE); box(x, y, 0.32, 4, 9, '#c4baa6');
      for (const dx of [-4, 4]) {
        const fx = x + dx, fy = y - 13;
        ctx.fillStyle = BR; ctx.fillRect(fx - 2.4, fy - 4, 4.8, 4);                                   // lap
        ctx.beginPath(); ctx.moveTo(fx - 2, fy - 4); ctx.lineTo(fx + 2, fy - 4); ctx.lineTo(fx + 1.4, fy - 11); ctx.lineTo(fx - 1.4, fy - 11); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.arc(fx, fy - 12.6, 1.8, 0, 7); ctx.fill();
        ctx.fillStyle = BRd; ctx.fillRect(fx - 1.9, fy - 15, 3.8, 1.3);                               // hood
      }
      ctx.fillStyle = '#e8dcc0'; ctx.fillRect(x - 1.5, y - 22, 3, 3.6);                                 // the panel they hold up
      plate('VAN EYCK', 8);
    }
  },
  handje(x, y, def, seed) {
    // the Antwerp hand: a polished bronze open hand, cut off at the wrist, on a stepped granite pedestal
    box(x, y, 0.4, 0, 3, '#b8b0a0');
    box(x, y, 0.3, 3, 3, '#cfc6b4');
    box(x, y, 0.2, 6, 12, '#a9a397');
    const gx = x, gy = y - 18;
    const gold = ctx.createLinearGradient(gx - 6, gy - 22, gx + 6, gy);
    gold.addColorStop(0, '#f3dc8a'); gold.addColorStop(0.5, '#c9962e'); gold.addColorStop(1, '#8a6418');
    // wrist with a clean cut
    ctx.fillStyle = '#7a5a1a'; ctx.beginPath(); ctx.ellipse(gx, gy - 1, 3.2, 1.3, 0, 0, 7); ctx.fill();
    ctx.fillStyle = gold;
    ctx.beginPath(); ctx.moveTo(gx - 3.2, gy - 1); ctx.lineTo(gx - 3.6, gy - 6); ctx.lineTo(gx + 3.6, gy - 6); ctx.lineTo(gx + 3.2, gy - 1); ctx.closePath(); ctx.fill();
    // palm
    ctx.beginPath(); ctx.moveTo(gx - 4.6, gy - 6); ctx.quadraticCurveTo(gx - 5.4, gy - 11, gx - 4.4, gy - 14); ctx.lineTo(gx + 4.6, gy - 14); ctx.quadraticCurveTo(gx + 5.2, gy - 10, gx + 4, gy - 6); ctx.closePath(); ctx.fill();
    // four fingers, slightly spread, with rounded tips, and the thumb sticking out
    ctx.strokeStyle = gold; ctx.lineCap = 'round';
    const fingers = [[-3.4, 7.5, -0.12], [-1.1, 9.5, -0.04], [1.2, 9, 0.04], [3.4, 7, 0.14]];
    for (const [fx, len, a] of fingers) { ctx.lineWidth = 2.1; ctx.beginPath(); ctx.moveTo(gx + fx, gy - 13.5); ctx.lineTo(gx + fx + Math.sin(a) * len, gy - 13.5 - Math.cos(a) * len); ctx.stroke(); }
    ctx.lineWidth = 2.3; ctx.beginPath(); ctx.moveTo(gx - 4.4, gy - 8); ctx.quadraticCurveTo(gx - 8, gy - 10, gx - 8.6, gy - 14); ctx.stroke();
    ctx.lineCap = 'butt';
    // knuckle creases and a highlight
    ctx.strokeStyle = 'rgba(110,80,20,0.5)'; ctx.lineWidth = 0.4;
    for (const [fx, len, a] of fingers) { const k = len * 0.55; ctx.beginPath(); ctx.moveTo(gx + fx + Math.sin(a) * k - 0.8, gy - 13.5 - Math.cos(a) * k); ctx.lineTo(gx + fx + Math.sin(a) * k + 0.8, gy - 13.5 - Math.cos(a) * k); ctx.stroke(); }
    ctx.fillStyle = 'rgba(255,248,220,0.55)'; ctx.beginPath(); ctx.ellipse(gx - 1.5, gy - 10, 1.2, 2.4, -0.2, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(x, y - 10); ctx.fillStyle = '#2b2d31'; ctx.fillRect(-7, -2.4, 14, 3.4); ctx.fillStyle = '#e8c96a'; ctx.font = '700 2.1px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('ANTWERPEN', 0, -0.7, 13); ctx.restore();
  },
  comic(x, y, def, seed, lit) {
    // a tall blank side wall painted with a bright comic strip
    const f = 0.5, h = 46;
    box(x, y, f, 0, h, '#e8dcc8');
    const pals = [['#f2c230', '#2f6fb0', '#e05a5a'], ['#3fa77c', '#f29e4c', '#2f4fa8']][seed % 2];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
      const u = 0.12 + c * 0.42, v = 6 + r * 13;
      const bx = x - HW * f + HW * f * u, by = y + HH * f * u - v;
      const w = HW * f * 0.36;
      poly([[bx, by], [bx + w, by + w / 2], [bx + w, by + w / 2 - 11], [bx, by - 11]], pals[(r + c) % 3], 'rgba(30,30,30,0.7)', 0.8);
    }
    for (let r = 0; r < 3; r++) winR(x, y, f, 0, 0.3, 0.4, 8 + r * 13, 7, lit);
  },
  bikerack(x, y, def, seed) {
    ctx.strokeStyle = '#2b2b2b'; ctx.lineWidth = 0.8;
    for (let k = 0; k < 6; k++) {
      const bx = x - 14 + k * 5, by = y - 6 + k * 2.5;
      ctx.beginPath(); ctx.ellipse(bx, by, 2, 1.6, 0, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(bx + 2, by - 4, 2, 1.6, 0, 0, 7); ctx.stroke();
      ctx.strokeStyle = ['#c0392b', '#2f6fb0', '#2b2b2b', '#3fa77c'][hash(seed + k) % 4];
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + 1, by - 4); ctx.lineTo(bx + 2, by - 4); ctx.stroke();
      ctx.strokeStyle = '#2b2b2b';
    }
  },
  apt(x, y, def, seed, lit) {
    // mid-rise flats, every one a little different: brick, render or cladding, 3-5 window bays, an entrance with a canopy,
    // balconies (bars, glass or coloured panels) on some, a shop on the ground floor of others, a real roof with a penthouse
    const s2 = hash(seed * 31 + 7) >>> 0, f = 0.64 + (s2 % 3) * 0.03, floors = storeys(seed, 11, 3, 7), fh = 7, h = floors * fh + 3;
    const col = DIST ? DIST.flats[(seed + (s2 >>> 3)) % DIST.flats.length] : ['#d8cfbd', '#b9a48c', '#a8644a', '#cfd3d6', '#e2d6c0', '#9a8f84', '#8f5a45', '#e8e2d4', '#b7c2c4'][(seed + (s2 >>> 3)) % 9];
    const bays = 3 + (s2 % 3), shop = (s2 >>> 5) % 3 === 0, balc = (s2 >>> 7) % 3, accent = ['#d98b2a', '#3d6b4f', '#2e5a8a', '#a8322c'][(s2 >>> 9) % 4], tall = (s2 >>> 11) & 1, kind = wallKind(col), trimC = kind === 'brick' ? '#d8cbb2' : shade(col, 0.35);
    box(x, y, f, 0, h, col); wallTex(x, y, f, 0, h, kind, s2);
    if ((s2 >>> 12) % 3 === 0) { for (const side of [onL, onR]) poly(faceQuad(side, x, y, f, 0, 1, 0, 6.4), side === onL ? '#837c70' : '#a0998b', null); wallTex(x, y, f, 0, 6.4, 'stone', s2); ledge(x, y, f, 6.2, 0.8, trimC); }
    if (kind === 'render' && s2 % 2) quoins(x, y, f, 6.8, h, trimC);
    const w = 0.7 / bays, gap = (1 - w * bays) / (bays + 1), mid = Math.floor(bays / 2), tk = kind === 'brick' ? (s2 & 16 ? 'arch' : 'stone') : 'none';
    if (!lod && kind !== 'brick' && s2 & 32) for (let c = 0; c < bays; c++) { const u = gap + c * (w + gap); poly(faceQuad(onR, x, y, f, u + w, u + w + gap * 0.8, shop ? 9 : 3, h - 1), 'rgba(60,50,40,0.13)', null); }
    for (let r = shop ? 1 : 0; r < floors; r++) for (let c = 0; c < bays; c++) {
      const u = gap + c * (w + gap), z = 4 + r * fh, wh = tall ? 5 : 3.8;
      winR(x, y, f, 0, u, w, z, wh, lit && (hash(seed + r * 9 + c) & 3) === 0); if (!(r === 0 && c === mid)) winL(x, y, f, 0, u, w, z, wh, lit && (hash(seed + r * 5 + c + 40) & 3) === 0);
      if (tk !== 'none') { trim(onR, x, y, f, u, w, z, wh, tk, tk === 'arch' ? col : trimC); if (!(r === 0 && c === mid)) trim(onL, x, y, f, u, w, z, wh, tk, shade(tk === 'arch' ? col : trimC, -0.12)); }
      if (balc && r > 0 && !lod && (c + r) % (balc === 1 ? 1 : 2) === 0) balcony(onR, x, y, f, u - 0.02, w + 0.04, z - 0.6, (s2 >>> 13) % 3, accent, hash(seed + r * 3 + c));
    }
    if (seed % 2) for (let r = 1; r < floors; r++) ledge(x, y, f, r * fh + 2, 0.55, trimC);
    if (!lod) { if (shop) shopFront(x, y, f, s2, lit); else { const u = gap + mid * (w + gap); frontDoor(onL, x, y, f, u, w, 5, ['#4a3426', '#2b3a4a', '#3d4a3a', '#5a2a2a'][s2 % 4], lit); awning(onL, x, y, f, u - 0.03, u + w + 0.03, 8.6, [accent], 0.8, 1.4); } downpipe(onR, x, y, f, 0.99, h); downpipe(onL, x, y, f, 0.01, h); }
    cornice(x, y, f + 0.005, h - 1, trimC, (s2 & 64) > 0); box(x, y, f + 0.02, h, 1.7, (s2 >>> 4) & 1 ? '#8f8a80' : '#e8e2d4'); roofDeck(x, y, f + 0.02, h + 1.7, ['gravel', 'felt', 'sedum'][s2 % 3], s2);
    if (!lod) { if ((s2 >>> 6) % 4 === 0) { const X = x - 5, Y = y - 3; box(X, Y, f * 0.52, h + 0.6, 6.4, '#eceae4'); for (const side of [onL, onR]) { const q = faceQuad(side, X, Y, f * 0.52, 0.1, 0.9, h + 1.4, h + 5.8); windowPoly(q, lit && s2 % 2); } box(X, Y, f * 0.57, h + 7, 1, '#6f7378'); leafTub(x + 10, y - h + 1, 1.6); leafTub(x + 4, y - h + 5, 1.4); } else roofKit(x, y, f, h + 0.7, s2); }
  },
  office(x, y, def, seed, lit) {
    // glass office tower in three characters: a plain curtain wall, white spandrel bands, or stone fins; lobby, crown and plant
    const f = 0.56 + (seed % 3) * 0.04, h = 40 + storeys(seed, 13, 0, 8) * 10, kind = (hash(seed * 5) >>> 3) % 3;
    const glass = DIST ? DIST.glass[seed % DIST.glass.length] : ['#7f9fb8', '#6f8fa6', '#8aa6a0', '#9aa8b8'][seed % 4]; box(x, y, f, 0, h, shade(glass, -0.35));
    if (lod) { box(x, y, f, 7, h - 7, glass); } else curtainWall(x, y, f, 8, h - 2, 8, 4, glass, seed, lit, kind === 2 ? { fin: '#ddd6c6', finW: 1.1, every: 2 } : kind === 1 ? { sill: 1.5, fin: 'rgba(240,244,246,0.35)' } : {});
    if (!lod && kind === 1) for (let z = 8; z < h - 3; z += 4) for (const side of [onL, onR]) poly(faceQuad(side, x, y, f, 0, 1, z - 0.2, z + 1.2), side === onL ? '#b9c2c8' : '#e6ebee', null);
    const PL = DIST ? DIST.plinth : '#5d6168'; for (const side of [onL, onR]) poly(faceQuad(side, x, y, f, 0, 1, 0, 8), side === onL ? shade(PL, -0.18) : PL, 'rgba(20,20,20,0.4)', 0.3); wallTex(x, y, f, 0, 8, 'stone', seed);
    glazedFront(onR, x, y, f, 0.1, 0.9, 0.8, 6.6, '#2f3439', lit); glazedFront(onL, x, y, f, 0.1, 0.9, 0.8, 6.6, '#2a2f34', lit); if (!lod) { const o = faceOut(onR), a = onR(x, y, f, 0.32), b = onR(x, y, f, 0.68), t = (p) => [p[0] + o[0] * 2.2, p[1] + o[1] * 2.2 - 7.4]; poly([[a[0], a[1] - 7.4], [b[0], b[1] - 7.4], t(b), t(a)], '#d8dde0', 'rgba(20,24,28,0.6)', 0.3); }
    ledge(x, y, f, h - 1.6, 1.8, kind === 2 ? '#ddd6c6' : shade(glass, 0.4)); roofDeck(x, y, f, h, 'gravel', seed); box(x, y, f * 0.66, h - 0.6, 7, '#5a616b'); wallTex(x, y, f * 0.66, h - 0.6, 7, 'corr', seed); roofDeck(x, y, f * 0.66, h + 6.4, 'felt', seed);
    if (!lod) { const s2 = hash(seed * 23 + 5) >>> 0; roofKit(x, y, f * 0.62, h + 5.4, (s2 & ~32) | 4); } if (seed % 2) { turned(x, y, h + 6, [[0.7, 0], [0.35, 8], [0.12, 16]], '#d8dde0', { smooth: false }); if (lit) lights.push({ glow: true, x, y: y - h - 22, r: 5, col: '255,80,60', a: 0.8 }); }
  },
  villa(x, y, def, seed, lit) {
    // detached house in its garden: tiled roof with a dormer, bay window, porch, a garage or a glazed garden room, clipped hedge
    const s2 = hash(seed * 41 + 3) >>> 0, two = storeys(seed, 29, 0, 2) > 0, f = 0.42, h = two ? 20 : 12, X = x - 3, Y = y - 2, col = DIST ? DIST.villa[seed % DIST.villa.length] : ['#efe7d8', '#e2d6c0', '#d9b99a', '#f4f2ec'][seed % 4], kind = wallKind(col);
    if (!lod) { const g = (u, v) => [x + (u - v) * HW * 0.9, y + (u + v - 1) * HH * 0.9]; poly([g(0.62, 0.62), g(0.74, 0.62), g(0.74, 1), g(0.62, 1)], '#cfc4ae', null); for (let k = 0; k < 4; k++) poly([g(0.62, 0.66 + k * 0.09), g(0.74, 0.66 + k * 0.09), g(0.74, 0.665 + k * 0.09), g(0.62, 0.665 + k * 0.09)], 'rgba(90,74,52,0.4)', null); }
    const hedge = (a, b) => { const n = 16; ctx.fillStyle = '#2f6128'; for (let k = 0; k <= n; k++) { const p = lerp(a, b, k / n); ctx.beginPath(); ctx.arc(p[0], p[1] - 1.2, 1.7, 0, 7); ctx.fill(); } for (let k = 0; k <= n * 2; k++) { const p = lerp(a, b, k / n / 2); ctx.fillStyle = ['#4f8a3c', '#5f9a48', '#437a34'][hash(k + seed) % 3]; ctx.beginPath(); ctx.arc(p[0], p[1] - 2.5, 0.95, 0, 7); ctx.fill(); } }, HL = [x - HW * 0.9, y], HB = [x, y + HH * 0.9], HR = [x + HW * 0.9, y];
    const side2 = s2 % 3; if (side2 === 0) { const G = box(x + 13, y - 5, 0.18, 0, 8, shade(col, -0.05)); wallTex(x + 13, y - 5, 0.18, 0, 8, kind, s2); rollerDoor(onR, x + 13, y - 5, 0.18, 0.12, 0.76, 6, '#e8e4da'); box(x + 13, y - 5, 0.2, 8, 1, '#6f7378'); }
    const B = box(X, Y, f, 0, h, col); wallTex(X, Y, f, 0, h, kind, seed); ledge(X, Y, f, 0, 1.5, '#8f8a80'); if (two) ledge(X, Y, f, 10.6, 0.7, shade(col, 0.3));
    const roof = DIST ? DIST.villaRoof[seed % DIST.villaRoof.length] : ['#5d5f66', '#a9483a', '#3f4248'][seed % 3], R = pitchedRoof(B, 12, roof, roof === '#a9483a' || roof === '#9a4434' ? 'tile' : 'slate', col, seed); chimney(lerp(R.at(0.22, 0.6), R.at(0.22, 0.7), 0.5), 7); if (s2 & 8) dormer(R.at(0.62, 0.28), 2.6, 3.8, '#efe8da', shade(roof, -0.1), lit && s2 & 16);
    const tr = kind === 'brick' ? 'stone' : 'shutters', tc = kind === 'brick' ? '#d8cbb2' : ['#3d6b4f', '#33506e', '#7a2e2a', '#6b7a5a'][s2 % 4];
    winR(X, Y, f, 0, 0.12, 0.22, 3.4, 5.6, lit); trim(onR, X, Y, f, 0.12, 0.22, 3.4, 5.6, tr, tc); winR(X, Y, f, 0, 0.72, 0.18, 3.4, 5.6, lit && seed % 2); trim(onR, X, Y, f, 0.72, 0.18, 3.4, 5.6, tr, tc); winL(X, Y, f, 0, 0.32, 0.34, 3, 6, lit && seed % 3 === 0); trim(onL, X, Y, f, 0.32, 0.34, 3, 6, 'stone', '#d8cbb2');
    if (two) { for (const [u, w, k] of [[0.12, 0.22, 4], [0.45, 0.14, 7], [0.72, 0.18, 5]]) { winR(X, Y, f, 0, u, w, 12.6, 5, lit && seed % k === 1); trim(onR, X, Y, f, u, w, 12.6, 5, tr === 'shutters' && w < 0.15 ? 'stone' : tr, tr === 'shutters' && w < 0.15 ? '#d8cbb2' : tc); } winL(X, Y, f, 0, 0.16, 0.24, 12.6, 5, lit && seed % 3 === 1); winL(X, Y, f, 0, 0.6, 0.24, 12.6, 5, false); }
    archWin(onR, X, Y, f, 0.42, 0.15, h + 2, 5, false, 'round', '#efe8da'); frontDoor(onR, X, Y, f, 0.43, 0.17, 5.6, ['#4a3426', '#2b3a4a', '#a8322c', '#3d6b4f'][(seed >> 2) % 4], lit); downpipe(onL, X, Y, f, 0.03, h);
    if (!lod) { const o = faceOut(onR), a = onR(X, Y, f, 0.37), b = onR(X, Y, f, 0.66), t = (p, z) => [p[0] + o[0] * 1.6, p[1] + o[1] * 1.6 - z]; for (const p of [a, b]) { ctx.strokeStyle = '#efe8da'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(...t(p, 0)); ctx.lineTo(...t(p, 8.6)); ctx.stroke(); } poly([[a[0], a[1] - 10.4], [b[0], b[1] - 10.4], t(b, 8.4), t(a, 8.4)], shade(roof, 0.06), 'rgba(30,24,20,0.6)', 0.3); }
    if (side2 === 1 && !lod) { const q = onL(X, Y, 0.62, 0.55); poly([[q[0] - 5, q[1]], [q[0], q[1] - 2.4], [q[0] + 5, q[1]], [q[0], q[1] + 2.4]], '#b98a5a', 'rgba(60,40,20,0.5)', 0.3); turned(q[0], q[1], 0, [[1.4, 0], [0.4, 0.4], [0.4, 3], [2, 3.3]], '#f4f2ec', { smooth: false }); poly([[q[0] - 4, q[1] - 8], [q[0], q[1] - 11], [q[0] + 4, q[1] - 8], [q[0], q[1] - 6.6]], '#c8323c', INK, 0.3); }
    hedge(HL, HB); hedge(HB, lerp(HB, HR, 0.38)); hedge(lerp(HB, HR, 0.62), HR);
    for (const [dx, dy, r] of [[14, 3, 3.4], [-15, 1, 3]]) { if (lod) { ctx.fillStyle = '#3f7a34'; ctx.beginPath(); ctx.arc(x + dx, y + dy - r, r, 0, 7); ctx.fill(); } else { ctx.fillStyle = '#6b4a2b'; ctx.fillRect(x + dx - 0.5, y + dy - 5, 1, 5); crown(x + dx, y + dy - 6.4, r, r, ['#4f8a3c', '#5f8f3a', '#7a9a44'][s2 % 3], seed + dx, { trunkTop: y + dy - 4, bark: '#6b4a2b', branches: 2 }); } }
  },
  industry(x, y, def, seed, lit) {
    // workshop hall: corrugated or brick walls on a concrete base, glazed saw-tooth roof with sheet joints, dock and vents
    const f = 0.84, h = 12 + storeys(seed, 19, 0, 3) * 3, col = DIST ? DIST.ind[seed % DIST.ind.length] : ['#9aa3ab', '#b7b0a2', '#8e9a8c', '#a9a6a0'][seed % 4], brick = wallKind(col) === 'brick', ac = ['#2e5a8a', '#a8322c', '#2f6b4a', '#d98b2a'][seed % 4];
    const B = box(x, y, f, 0, h, col); wallTex(x, y, f, 0, h, brick ? 'brick' : 'corr', seed); ledge(x, y, f, 0, 2.2, '#9a958a');
    turned(x - 15, y - 4, h - 2, [[1.8, 0], [1.6, 13], [2.2, 13.4], [2.2, 14]], '#8a8f94', { smooth: false, rings: [4, 8] });
    for (let i = 3; i >= 0; i--) {
      const at = (u, v, z) => { const p = lerp(lerp(B.l, B.t, u), lerp(B.b, B.r, u), v); return [p[0], p[1] - z]; }, u0 = i / 4, u1 = (i + 1) / 4, G = [at(u1, 0, 0), at(u1, 1, 0), at(u1, 1, 6), at(u1, 0, 6)]; poly(G, '#a9c6d6', INK, 0.35);
      poly([at(u0, 1, 0), at(u1, 1, 0), at(u1, 1, 6)], shade(col, 0), INK, 0.35); const q = [at(u0, 0, 0), at(u0, 1, 0), at(u1, 1, 6), at(u1, 0, 6)]; poly(q, brick ? '#7d8288' : shade(col, -0.14), INK, 0.35); if (lod) continue;
      for (const [d, c] of [[0, 'rgba(255,255,255,0.25)'], [0.015, 'rgba(0,0,0,0.22)']]) { ctx.strokeStyle = c; ctx.lineWidth = 0.25; ctx.beginPath(); for (let k = 0; k < 18; k++) { const v = k / 18 + d; ctx.moveTo(...lerp(q[0], q[1], v)); ctx.lineTo(...lerp(q[3], q[2], v)); } ctx.stroke(); } for (const v of [0.3, 0.66]) poly(lerpQuad(q, v, v + 0.12, 0.2, 0.75), '#8fb0c2', '#e4e8ea', 0.3);
    }
    if (!lod) { const g = [lerp(B.t, B.r, 1), lerp(B.t, B.r, 1)]; ctx.strokeStyle = 'rgba(40,50,58,0.5)'; ctx.lineWidth = 0.3; }
    rollerDoor(onR, x, y, f, 0.3, 0.26, 8.6, '#8a9197'); rollerDoor(onR, x, y, f, 0.66, 0.2, 7, ac); if (!lod) poly(faceQuad(onR, x, y, f, 0.08, 0.22, 4.4, 8.4), '#5f7d8c', '#e4e8ea', 0.4);
    for (const u of [0.1, 0.27, 0.62, 0.79]) { winL(x, y, f, 0, u, 0.12, 4.4, 4, lit && (seed + u * 10 | 0) % 2); } poly(faceQuad(onL, x, y, f, 0.08, 0.92, h - 3.4, h - 0.8), ac, 'rgba(0,0,0,0.35)', 0.25); if (!lod) poly(faceQuad(onL, x, y, f, 0.14, 0.44, h - 2.6, h - 1.6), 'rgba(255,255,255,0.8)', null);
    entrance(onL, x, y, f, 0.45, 0.1, 5, '#55585e', '#3a3d42', lit); for (const u of [0.02, 0.97]) downpipe(onR, x, y, f, u, h);
    if (!lod) { const q = onR(x, y, 0.93, 0.62); for (let k = 0; k < 3; k++) box(q[0] + k * 2.4 - 2, q[1] - k * 1.1, 0.045, 0, 2 + k % 2, '#b98a5a'); }
  },
  flat(x, y, def, seed, lit) {
    // 1960s high-rise: cast concrete slabs, ribbon windows with coloured spandrels, balconies, garages below, a real roof
    const f = 0.72, floors = storeys(seed, 17, 6, 14), fh = 7.5, h = floors * fh, s2 = hash(seed * 17 + 3) >>> 0, concrete = ['#d8d2c4', '#cfc9bb', '#e2ddd0'][seed % 3], ac = ['#d98b2a', '#3d6b4f', '#2e5a8a', '#c94a3c'][(seed >> 2) % 4];
    box(x, y, f, 0, h, concrete); wallTex(x, y, f, 5, h - 5, 'concrete', seed); for (const side of [onL, onR]) poly(faceQuad(side, x, y, f, 0, 1, 0, 5), side === onL ? '#77736a' : '#8f8a80', null);
    for (let r = 0; r < floors - 1; r++) {
      const v = 7 + r * fh; if (!lod && s2 % 2) for (const side of [onL, onR]) for (let c = 0; c < 4; c++) if ((c + (s2 & 4 ? r : 0)) % 2 === 0) poly(faceQuad(side, x, y, f, 0.06 + c * 0.235, 0.23 + c * 0.235, v - 2.5, v - 0.3), shade(ac, side === onL ? -0.2 : 0.06), 'rgba(30,26,22,0.3)', 0.15);
      for (let c = 0; c < 4; c++) { winR(x, y, f, 0, 0.06 + c * 0.235, 0.17, v, 4.2, lit && (hash(seed + r * 7 + c) & 3) === 0); winL(x, y, f, 0, 0.06 + c * 0.235, 0.17, v, 4.2, lit && (hash(seed + r * 11 + c + 50) & 3) === 0); }
      ledge(x, y, f, v - 3, 0.5, shade(concrete, -0.1)); if (!lod && seed % 3) for (let c = 0; c < 4; c++) if ((hash(seed + r * 13 + c) & 3) !== 0) balcony(onR, x, y, f, 0.05 + c * 0.235, 0.19, v - 0.8, seed % 3 === 1 ? 2 : 0, ac, hash(seed + r + c * 7));
    }
    box(x, y, f + 0.015, h, 1.4, shade(concrete, 0.1)); roofDeck(x, y, f + 0.015, h + 1.4, 'gravel', seed); box(x - 4, y - 2, 0.16, h, 8, '#a9a397'); wallTex(x - 4, y - 2, 0.16, h, 8, 'concrete', 2); poly(faceQuad(onR, x - 4, y - 2, 0.16, 0.3, 0.7, h, h + 5), '#4a5a66', 'rgba(20,20,20,0.5)', 0.25); box(x + 8, y + 1, 0.08, h, 5, '#c9ced2');
    if (!lod) { ctx.strokeStyle = 'rgba(70,74,80,0.85)'; ctx.lineWidth = 0.3; ctx.beginPath(); for (const side of [onL, onR]) for (let k = 0; k <= 10; k++) { const p = side(x, y, f * 0.98, k / 10); ctx.moveTo(p[0], p[1] - h - 1.4); ctx.lineTo(p[0], p[1] - h - 4); } for (const z of [2.8, 4]) { const a = onL(x, y, f * 0.98, 0), b = onL(x, y, f * 0.98, 1), c = onR(x, y, f * 0.98, 1); ctx.moveTo(a[0], a[1] - h - z); ctx.lineTo(b[0], b[1] - h - z); ctx.lineTo(c[0], c[1] - h - z); } ctx.stroke(); }
    if (!lod) { for (let k = 0; k < 4; k++) rollerDoor(onR, x, y, f, 0.07 + k * 0.23, 0.17, 3.4, ['#c9c4b8', ac, '#c9c4b8', '#a9b4ba'][k]); entrance(onL, x, y, f, 0.42, 0.16, 4.6, '#2b3a4a', ac, lit); downpipe(onR, x, y, f, 0.99, h); roofKit(x, y, f * 0.8, h, (s2 & 64) | 256); }
  },
  row(x, y, def, seed, lit) {
    // two or three narrow terraced houses with mixed heights, brick and plaster, like a real Flemish street
    const bricks = ['#a85c45', '#9c5440', '#b86e52', '#c9b79c', '#e2d6c0', '#d7c4a3', '#8f6a55', '#efe7d8'], n = 2 + (seed % 2);
    for (let k = 0; k < n; k++) {
      const s2 = hash(seed + k * 101), u = (k + 0.5) / n - 0.5, cx = x - u * HW * 0.9, cy = y + u * HH * 0.9, f = 0.62 / n + 0.12, h = 13 + storeys(s2, 23, 1, 4) * 11, col = DIST ? DIST.walls[s2 % DIST.walls.length] : bricks[s2 % bricks.length], kind = wallKind(col), br = kind === 'brick', ST = br ? '#dccfb6' : shade(col, 0.3), s3 = hash(s2 + 77) >>> 0;
      const B = box(cx, cy, f, 0, h, col); wallTex(cx, cy, f, 0, h, kind, s2);
      if (br && s3 % 4 === 0 && !lod) for (let z = 5; z < h - 2; z += 3.6) for (const side of [onL, onR]) poly(faceQuad(side, cx, cy, f, 0, 1, z, z + 0.8), side === onL ? 'rgba(214,196,164,0.55)' : 'rgba(236,222,194,0.72)', null);   // bacon layers of white stone
      if (!br && s3 % 3 === 0) quoins(cx, cy, f, 3, h, ST); ledge(cx, cy, f, 0, 2.6, br ? '#8f8a80' : shade(col, -0.25)); if (s3 & 8) for (let z = 15; z < h - 4; z += 11) ledge(cx, cy, f, z, 0.7, ST);
      const roof = DIST ? ({ step: [0, 0, 1], slate: [1, 1, 2], tile: [3, 3, 0], flat: [2, 2, 1] })[DIST.roof][s2 % 3] : s2 % 3; let R = null;
      if (roof === 0) { roofDeck(cx, cy, f, h, 'felt', s2); R = pitchedRoof(B, 9, '#6e4a3e', 'tile', shade(col, -0.06), s2); stepped(B, 11, shade(col, -0.06)); if (!lod) { const gx = (B.b[0] + B.r[0]) / 2, gy = (B.b[1] + B.r[1]) / 2, ax = (B.r[0] - B.b[0]) / 6, ay = (B.r[1] - B.b[1]) / 6; for (const [c, w, d] of [['rgba(60,44,28,0.55)', 1.1, 0], ['#efe4cc', 0.7, -0.2]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); for (let i = -3; i < 3; i++) { const z = 11 * (i < 0 ? i + 4 : 3 - i) / 3; ctx.moveTo(gx + ax * i, gy + ay * i - z + d); ctx.lineTo(gx + ax * (i + 1), gy + ay * (i + 1) - z + d); } ctx.stroke(); } } archWin(onR, cx, cy, f, 0.4, 0.2, h + 1.4, 5, lit && s3 % 5 === 0, 'round', '#efe4cc'); }
      else if (roof === 3 || roof === 1) { R = pitchedRoof(B, roof === 3 ? 9 : 10, roof === 3 ? '#b5543f' : '#686b73', roof === 3 ? 'tile' : 'slate', col, s2); if (s3 % 3 === 1) dormer(R.at(0.5, 0.26), 2, 3.4, '#efe8da', roof === 3 ? '#8f4030' : '#4f525a', lit && s3 & 16); else if (!lod && s3 % 3 === 2) poly([R.at(0.36, 0.4), R.at(0.62, 0.4), R.at(0.62, 0.72), R.at(0.36, 0.72)], '#9ab8c8', '#3a3d42', 0.4); archWin(onR, cx, cy, f, 0.42, 0.16, h + 1.2, 3.6, false, 'round', ST); }
      else { cornice(cx, cy, f + 0.005, h - 1.2, ST); box(cx, cy, f + 0.02, h, DIST && DIST.id === 'belle' ? 3 : 2, DIST && DIST.id === 'modern' ? '#9aa0a4' : '#d8d2c4'); roofDeck(cx, cy, f + 0.02, h + (DIST && DIST.id === 'belle' ? 3 : 2), s3 % 2 ? 'gravel' : 'sedum', s2); }
      if (!lod) chimney(R ? R.at(0.14, 0.72) : [cx - HW * f * 0.4, cy - h - 1], R ? 6 : 4.4, br ? shade(col, -0.18) : '#8f5a45', 1 + s3 % 2);
      const tk = br ? (s3 & 4 ? 'arch' : 'stone') : s3 % 3 === 1 ? 'shutters' : 'stone', tc = tk === 'arch' ? col : tk === 'shutters' ? ['#3d6b4f', '#33506e', '#7a2e2a'][s3 % 3] : ST;
      for (let r = 0; r < h / 11 - 1; r++) {
        const z = 5.4 + r * 11, W = [[onR, 0.16, 0.24, 0], [onR, 0.6, 0.24, 4], [onL, 0.35, 0.3, 7]];
        for (const [side, a, w, b] of W) { if (r === 0 && side === onR && a > 0.5) continue; if (side === onL && s3 & 32 && r) continue; (side === onR ? winR : winL)(cx, cy, f, 0, a, w, z, 7, lit && (s2 >> (r + b)) & 1); trim(side, cx, cy, f, a, w, z, 7, tk === 'shutters' && w > 0.26 ? 'stone' : tk === 'shutters' && r === 0 ? 'stone' : tk, tk === 'shutters' && (w > 0.26 || r === 0) ? ST : side === onL && tk !== 'shutters' ? shade(tc, -0.12) : tc); }
      }
      frontDoor(onR, cx, cy, f, 0.6, 0.23, 6.6, ['#3d5a48', '#5a2a2a', '#2b3f5a', '#4a3426', '#7a5a2a'][s3 % 5], lit && s3 % 3 === 0); downpipe(onR, cx, cy, f, 0.985, h);
      if (isBelgian()) facadeDetail(cx, cy, f, h, s2);
    }
  },
  guild(x, y, def, seed, lit) {
    const cols = def.gold ? ['#e9d7a5', '#d9c08a', '#efe1b8'] : ['#f2a65a', '#e98b7b', '#f7c873', '#c9b6e4'];
    for (let k = -1; k <= 1; k++) {
      const cx = x - k * HW * 0.42, cy = y + k * HH * 0.42;
      const col = cols[(k + 1 + seed) % cols.length];
      const B = box(cx, cy, 0.3, 0, 30 + ((k + 2) * 7 % 3) * 6, col);
      stepped(B, 14, def.gold ? '#e8c14a' : shade(col, -0.08));
      // rows of tall windows between string courses on both faces, a door, a stone plinth
      const fh = 30 + ((k + 2) * 7 % 3) * 6, n = Math.floor((fh - 7) / 6.6), line = (side, z, col, w) => { const a = side(cx, cy, 0.3, 0), b = side(cx, cy, 0.3, 1); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(b[0], b[1] - z); ctx.stroke(); };
      for (let r = 0; r < n; r++) {
        const z = 8 + r * 6.6;
        for (let c = 0; c < 3; c++) winR(cx, cy, 0.3, 0, 0.1 + c * 0.29, 0.2, z, 4.6, lit && hash(seed + k * 9 + r * 5 + c) % 3 > 0);
        for (let c = 0; c < 2; c++) winL(cx, cy, 0.3, 0, 0.16 + c * 0.4, 0.22, z, 4.6, lit && hash(seed + k * 7 + r * 3 + c) % 3 === 0);
        if (!lod) for (const side of [onR, onL]) { line(side, z - 1.1, shade(col, -0.22), 0.5); line(side, z - 1.5, shade(col, 0.35), 0.3); }
      }
      if (!lod) { const a = onR(cx, cy, 0.3, 0.38), b = onR(cx, cy, 0.3, 0.62); poly([a, b, [b[0], b[1] - 5], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 6.2], [a[0], a[1] - 5]], '#5a3a26', INK, 0.4); }
      const gx = (B.b[0] + B.r[0]) / 2, gy = (B.b[1] + B.r[1]) / 2, ax = (B.r[0] - B.b[0]) / 6, ay = (B.r[1] - B.b[1]) / 6;
      if (!lod) {
        const G0 = def.gold ? '#e8c14a' : shade(col, -0.08);
        for (let i = -3; i < 3; i++) { const st = i < 0 ? i + 4 : 3 - i, z = 14 * st / 3, a = [gx + ax * i, gy + ay * i - z], b = [gx + ax * (i + 1), gy + ay * (i + 1) - z]; if (i === 0 || i === -1) { a[0] -= i === -1 ? 0.3 : 0; b[0] += i === 0 ? 0.3 : 0; } ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(80,60,30,0.55)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.strokeStyle = shade(def.gold ? '#f7e3a0' : '#f1e8d6', 0.1); ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(a[0], a[1] - 0.2); ctx.lineTo(b[0], b[1] - 0.2); ctx.stroke(); ctx.lineCap = 'butt'; }
        for (const i of [-1.9, 1.9]) { const px = gx + ax * i, py = gy + ay * i - 14 * 2 / 3 - 0.4; finialBall(px, py, 0.55, 2.6); }
        rose(gx, gy - 6, 2); ctx.strokeStyle = shade(G0, -0.25); ctx.lineWidth = 0.35; for (const z of [1, 10.4]) { const n = z > 5 ? 0.9 : 2.9; ctx.beginPath(); ctx.moveTo(gx - ax * n, gy - ay * n - z); ctx.lineTo(gx + ax * n, gy + ay * n - z); ctx.stroke(); }
      }
      turned(gx, gy, 14, [[1.3, 0], [0.7, 0.7], [1.2, 1.9], [0.5, 3.4]], def.gold ? '#e8c14a' : '#e6dcc6', { ribs: 3 }); finialBall(gx, gy - 17.2, 0.6, 2.8);
    }
  },
  mas(x, y, def, seed, lit) {
    // MAS, Museum aan de Stroom (Neutelings Riedijk, 2011): ten storeys of red Indian sandstone boxes, each turned a
    // quarter round on the one below so the glass galleries spiral up; between the boxes, walls of wavy (corrugated)
    // glass. The stone is hung with about 3000 small aluminium hands, the city's emblem. Roof: a panorama terrace.
    const stone = ['#b5523b', '#a94a35', '#bd5a42'];
    let z = 0;
    for (let k = 0; k < 5; k++) {
      const ox = k % 2 ? 3 : -3, oy = k % 2 ? -1 : 1, bh = 14;
      const B = box(x + ox, y + oy, 0.56, z, bh, stone[k % 3]);
      if (!lod) {
        // stone panels in horizontal courses with fine vertical joints
        ctx.strokeStyle = 'rgba(90,30,20,0.35)'; ctx.lineWidth = 0.25;
        for (const side of [onR, onL]) {
          for (let c = 1; c < 4; c++) { const a0 = side(x + ox, y + oy, 0.56, 0), a1 = side(x + ox, y + oy, 0.56, 1); ctx.beginPath(); ctx.moveTo(a0[0], a0[1] - z - c * 3.5); ctx.lineTo(a1[0], a1[1] - z - c * 3.5); ctx.stroke(); }
          for (let c = 1; c < 10; c++) { const q = side(x + ox, y + oy, 0.56, c / 10); for (let r = 0; r < 4; r++) { const sh = (r % 2) * 0.05; const qq = side(x + ox, y + oy, 0.56, Math.min(1, c / 10 + sh)); ctx.beginPath(); ctx.moveTo(qq[0], qq[1] - z - r * 3.5); ctx.lineTo(qq[0], qq[1] - z - r * 3.5 - 3.5); ctx.stroke(); } }
          // aluminium hands: small bright marks scattered over the stone
          for (let m = 0; m < 8; m++) { const hsh = hash(k * 97 + m * 13 + (side === onR ? 5 : 0)); const q = side(x + ox, y + oy, 0.56, 0.12 + (hsh % 76) / 100); const zz = z + 2.5 + ((hsh >>> 7) % 9); ctx.fillStyle = '#e4e8ec'; ctx.beginPath(); ctx.ellipse(q[0], q[1] - zz, 0.45, 0.6, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#9aa2aa'; ctx.fillRect(q[0] - 0.05, q[1] - zz - 0.9, 0.1, 0.4); }
        }
        // the sunlit edge of the box
        ctx.strokeStyle = 'rgba(255,200,170,0.45)'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(B.b[0], B.b[1]); ctx.lineTo(B.b[0], B.b[1] + bh); ctx.stroke();
      }
      z += bh;
      // wavy glass storey: corrugated glass, the folds catching light
      const G = box(x, y, 0.5, z, 4, '#9fcde0');
      if (!lod) {
        for (const side of [onR, onL]) for (let c = 0; c <= 24; c++) { const q = side(x, y, 0.5, c / 24); ctx.strokeStyle = c % 2 ? 'rgba(255,255,255,0.55)' : 'rgba(40,80,100,0.35)'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(q[0], q[1] - z); ctx.lineTo(q[0], q[1] - z - 4); ctx.stroke(); }
        // people on the gallery behind the glass
        for (let m = 0; m < 2; m++) { const q = onR(x, y, 0.5, 0.25 + m * 0.4 + (k % 2) * 0.1); ctx.fillStyle = 'rgba(40,40,50,0.55)'; ctx.fillRect(q[0] - 0.3, q[1] - z - 3.3, 0.6, 2.4); }
      }
      if (lit) lights.push([[x - 14, y - z + 2], [x + 14, y - z + 2], [x + 14, y - z - 1], [x - 14, y - z - 1]]);
      z += 4;
    }
    // roof: the panorama terrace with a glass balustrade
    const T = box(x, y, 0.5, z, 0.6, '#c9c1b0');
    if (!lod) { ctx.strokeStyle = 'rgba(200,230,240,0.8)'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(T.l[0], T.l[1] - 1.5); ctx.lineTo(T.b[0], T.b[1] - 1.5); ctx.lineTo(T.r[0], T.r[1] - 1.5); ctx.stroke();
      for (let m = 0; m < 4; m++) { const px = x - 6 + m * 4, py = y - z - 1 + (m % 2); ctx.fillStyle = ['#2f4f7a', '#c0392b', '#3d6b4f', '#e8e4da'][m]; ctx.fillRect(px - 0.3, py - 2.2, 0.6, 2.2); } }
  },
  // The Atomium (Expo 58, Laeken): an iron crystal blown up 165 billion times. Nine stainless-steel spheres, one at
  // each corner of a cube standing on one corner plus one in the middle, joined by tubes along the twelve edges and
  // the four body diagonals (the vertical one holds the lift). Three bipods carry the three lower spheres, the bottom
  // sphere rests on the entrance pavilion, and the top sphere has the restaurant's band of panorama windows.
  atomium(x, y, def, seed) {
    const A = 22, Hc = 52, Rs = 7.2, yaw = 0.32, fy = HH / HH0;   // fy: the drawing is stretched tall; keep the ground and the spheres true                 // half cube edge, centre height, sphere radius (px)
    const s3 = Math.sqrt(3), s2 = Math.sqrt(2), s6 = Math.sqrt(6);
    const place = (v) => {
      // the cube's diagonal (1,1,1) stands upright; turn it a little about that axis for a good view
      const c1 = (v[0] - v[1]) / s2, c2 = (v[0] + v[1] - 2 * v[2]) / s6, c3 = (v[0] + v[1] + v[2]) / s3;
      const X = A * (c1 * Math.cos(yaw) - c2 * Math.sin(yaw)), Y = A * (c1 * Math.sin(yaw) + c2 * Math.cos(yaw)), Z = Hc + A * c3;
      return { X, Y, Z, sx: x + (X - Y) * 0.72, sy: y + ((X + Y) * 0.36 - Z) * fy, d: X + Y + Z * 0.002 };
    };
    const V = [[0, 0, 0]];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) V.push([a, b, c]);
    const SP = V.map(place), ground = (X, Y) => [x + (X - Y) * 0.72, y + (X + Y) * 0.36 * fy];
    const items = [];
    const proj = (X, Y, Z) => ({ X, Y, Z, sx: x + (X - Y) * 0.72, sy: y + ((X + Y) * 0.36 - Z) * fy, d: X + Y + Z * 0.002 });
    // A tube runs between two points in 3D; where it meets a sphere it stops at the steel skin with a short, wider
    // collar (the real joints), so nothing shows across the front of a sphere and every sphere is visibly held.
    const tube = (p, q, w) => {
      const dx = q.X - p.X, dy = q.Y - p.Y, dz = q.Z - p.Z, L = Math.hypot(dx, dy, dz) || 1, ux = dx / L, uy = dy / L, uz = dz / L;
      const at = (o, k) => proj(o.X + ux * k, o.Y + uy * k, o.Z + uz * k);
      const A0 = p.sph ? at(p, Rs * 0.9) : p, B0 = q.sph ? at(q, -Rs * 0.9) : q;
      items.push({ d: (p.d + q.d) / 2 - 3, draw() {
        // polished steel tube: shaded across its width (lit from the upper left), a thin bright edge and a dark one
        const ex = B0.sx - A0.sx, ey = B0.sy - A0.sy, el = Math.hypot(ex, ey) || 1, nx = -ey / el, ny = ex / el, sgn = nx - ny > 0 ? -1 : 1;
        const g = ctx.createLinearGradient(A0.sx + nx * w * 0.5 * sgn, A0.sy + ny * w * 0.5 * sgn, A0.sx - nx * w * 0.5 * sgn, A0.sy - ny * w * 0.5 * sgn);
        g.addColorStop(0, '#f4f7fa'); g.addColorStop(0.22, '#dfe5eb'); g.addColorStop(0.55, '#a2adb8'); g.addColorStop(0.85, '#7b8794'); g.addColorStop(1, '#5d6874');
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(42,34,28,0.85)'; ctx.lineWidth = w + 0.8; ctx.beginPath(); ctx.moveTo(A0.sx, A0.sy); ctx.lineTo(B0.sx, B0.sy); ctx.stroke();
        ctx.strokeStyle = g; ctx.lineWidth = w; ctx.stroke();
        if (!lod) {
          ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(0.25, w * 0.14);
          ctx.beginPath(); ctx.moveTo(A0.sx + nx * w * 0.28 * sgn, A0.sy + ny * w * 0.28 * sgn); ctx.lineTo(B0.sx + nx * w * 0.28 * sgn, B0.sy + ny * w * 0.28 * sgn); ctx.stroke();
        }
        ctx.lineCap = 'butt';
        // collars at the spheres
        for (const [o, k0, k1] of [[p, Rs * 0.85, Rs * 1.1], [q, -Rs * 0.85, -Rs * 1.1]]) {
          if (!o.sph) continue;
          const c0 = at(o, k0), c1 = at(o, k1);
          ctx.lineCap = 'round'; ctx.strokeStyle = INK; ctx.lineWidth = w + 1.6; ctx.beginPath(); ctx.moveTo(c0.sx, c0.sy); ctx.lineTo(c1.sx, c1.sy); ctx.stroke();
          ctx.strokeStyle = '#bcc5ce'; ctx.lineWidth = w + 0.8; ctx.stroke(); ctx.lineCap = 'butt';
        }
      } });
    };
    for (const p of SP) p.sph = true;
    // edges: corners that differ in one coordinate; diagonals: centre to every corner
    for (let i = 1; i < 9; i++) for (let j = i + 1; j < 9; j++) if (V[i].filter((c, k) => c !== V[j][k]).length === 1) tube(SP[i], SP[j], 2.6);
    for (let i = 1; i < 9; i++) tube(SP[0], SP[i], 2.9);
    // bipods: two legs from the underside of each of the three lower ring spheres down to concrete footings in the
    // ground, splayed outwards
    const low = SP.slice(1).filter((p) => p.Z > Hc - A * 0.7 && p.Z < Hc - A * 0.2), feet = [];
    for (const p of low) {
      const r = Math.hypot(p.X, p.Y) || 1, ux = p.X / r, uy = p.Y / r;
      for (const side of [-1, 1]) {
        const g = proj(p.X * 1.3 - uy * side * 7, p.Y * 1.3 + ux * side * 7, 0);
        feet.push(g); tube(p, g, 2.2);
      }
    }
    // the feet stand in footings set into the paving (drawn first, on the ground)
    for (const g of feet) {
      ctx.fillStyle = 'rgba(30,30,30,0.18)'; ctx.beginPath(); ctx.ellipse(g.sx + 1.2, g.sy + 0.4 * fy, 4.2, 2.1 * fy, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#cfc9bc'; ctx.strokeStyle = 'rgba(42,34,28,0.6)'; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.ellipse(g.sx, g.sy, 3, 1.5 * fy, 0, 0, 7); ctx.fill(); ctx.stroke();
    }
    // entrance pavilion under the bottom sphere and the short column up to it
    const bot = SP.find((p) => p.Z < Hc - A * 1.5);
    box(x, y, 0.42, 0, 5 * fy, '#e4e0d6');
    tube(proj(0, 0, 5), bot, 4);
    const sphere = (p, top) => items.push({ d: p.d, draw() {
      ctx.save(); ctx.translate(p.sx, p.sy); ctx.scale(1, fy); ctx.translate(-p.sx, -p.sy);
      // mirror-polished steel: the sky in the upper half, the green park and the paving in the lower half, a crisp
      // highlight towards the sun and a dark rim where the sphere turns away
      const g = ctx.createLinearGradient(p.sx, p.sy - Rs, p.sx, p.sy + Rs);
      g.addColorStop(0, '#eef4f8'); g.addColorStop(0.42, '#bfcdd8'); g.addColorStop(0.5, '#8d99a3'); g.addColorStop(0.62, '#9aa592'); g.addColorStop(1, '#6f786c');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.sx, p.sy, Rs, 0, 7); ctx.fill();
      const rim = ctx.createRadialGradient(p.sx - Rs * 0.25, p.sy - Rs * 0.25, Rs * 0.4, p.sx, p.sy, Rs);
      rim.addColorStop(0, 'rgba(255,255,255,0)'); rim.addColorStop(0.75, 'rgba(60,70,82,0.08)'); rim.addColorStop(1, 'rgba(40,48,58,0.55)');
      ctx.fillStyle = rim; ctx.fill();
      const hl = ctx.createRadialGradient(p.sx - Rs * 0.38, p.sy - Rs * 0.42, 0, p.sx - Rs * 0.38, p.sy - Rs * 0.42, Rs * 0.42);
      hl.addColorStop(0, 'rgba(255,255,255,1)'); hl.addColorStop(0.35, 'rgba(255,255,255,0.75)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = hl; ctx.fill();
      if (!lod) {
        // the steel skin is made of triangular panels: a few latitude and longitude seams, and the bright panel points
        ctx.save(); ctx.beginPath(); ctx.arc(p.sx, p.sy, Rs, 0, 7); ctx.clip();
        ctx.strokeStyle = 'rgba(70,82,95,0.28)'; ctx.lineWidth = 0.18;
        for (const k of [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75]) { ctx.beginPath(); ctx.ellipse(p.sx, p.sy + k * Rs, Rs * Math.sqrt(1 - k * k), Rs * 0.28 * Math.sqrt(1 - k * k), 0, 0, 7); ctx.stroke(); }
        for (const k of [-0.8, -0.5, -0.17, 0.17, 0.5, 0.8]) { ctx.beginPath(); ctx.ellipse(p.sx + k * Rs, p.sy, Rs * 0.22 * Math.sqrt(1 - k * k), Rs, 0, 0, 7); ctx.stroke(); }
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        for (let k = 0; k < 16; k++) { const a = k * 2.4 + seed, rr = Rs * (0.25 + (k % 4) * 0.18); ctx.fillRect(p.sx + Math.cos(a) * rr - 0.18, p.sy + Math.sin(a) * rr * 0.8 - 0.18, 0.36, 0.36); }
        ctx.restore();
      }
      if (top) {
        // the restaurant: a band of tall windows round the upper half, a white rail above it
        ctx.save(); ctx.beginPath(); ctx.arc(p.sx, p.sy, Rs, 0, 7); ctx.clip();
        ctx.fillStyle = '#2c3e50'; ctx.beginPath(); ctx.ellipse(p.sx, p.sy - Rs * 0.12, Rs, Rs * 0.34, 0, 0, Math.PI); ctx.ellipse(p.sx, p.sy - Rs * 0.48, Rs * 0.94, Rs * 0.3, 0, Math.PI, 0, true); ctx.fill();
        ctx.strokeStyle = 'rgba(200,215,225,0.8)'; ctx.lineWidth = 0.3;
        for (let k = -6; k <= 6; k++) { const u = k / 7; ctx.beginPath(); ctx.moveTo(p.sx + u * Rs, p.sy - Rs * 0.5 + Rs * 0.3 * Math.sqrt(1 - u * u)); ctx.lineTo(p.sx + u * Rs, p.sy - Rs * 0.12 + Rs * 0.34 * Math.sqrt(1 - u * u)); ctx.stroke(); }
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(42,34,28,0.9)'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.arc(p.sx, p.sy, Rs, 0, 7); ctx.stroke();
      ctx.restore();
    } });
    const topZ = Math.max(...SP.map((p) => p.Z));
    for (const p of SP) sphere(p, p.Z === topZ);
    items.sort((a, b) => a.d - b.d);
    for (const it of items) it.draw();
    if (nightFactor(S.hour) > 0.2) for (const p of SP) lights.push({ glow: true, x: p.sx, y: p.sy, r: 12 });
  },
  statue(x, y, def, seed) {
    // Manneken Pis: the small bronze boy on a stone fountain in a corner niche, behind a railing
    poly([[x, y - HH * 0.7], [x + HW * 0.7, y], [x, y + HH * 0.7], [x - HW * 0.7, y]], '#d8cdb8', null);
    box(x - 4, y - 2, 0.3, 0, 22, '#cfc5ae');                       // stone niche behind
    ctx.fillStyle = '#a99677'; ctx.beginPath(); ctx.moveTo(x - 9, y - 22); ctx.quadraticCurveTo(x - 4, y - 30, x + 1, y - 22); ctx.fill();
    ctx.fillStyle = '#7fc4e6'; ctx.beginPath(); ctx.ellipse(x + 1, y + 1, 9, 4.5, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = '#bfb39a'; ctx.lineWidth = 1.2; ctx.stroke();
    box(x, y, 0.1, 0, 8, '#bfb39a');                                 // pedestal
    // the little boy
    const BR = '#4f6a58';
    ctx.fillStyle = BR; ctx.fillRect(x - 1.2, y - 14, 2.4, 4.5); ctx.fillRect(x - 1.1, y - 9.5, 0.9, 2); ctx.fillRect(x + 0.2, y - 9.5, 0.9, 2);
    ctx.beginPath(); ctx.arc(x, y - 15.6, 1.4, 0, 7); ctx.fill();
    ctx.strokeStyle = BR; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(x - 1, y - 13); ctx.lineTo(x - 2.2, y - 11.5); ctx.stroke();
    ctx.strokeStyle = 'rgba(190,230,250,0.95)'; ctx.lineWidth = 0.7;
    const ph = (tNow() * 3) % 1;
    ctx.beginPath(); ctx.moveTo(x + 0.6, y - 11); ctx.quadraticCurveTo(x + 4, y - 12 + ph, x + 5, y - 1); ctx.stroke();
    // black railing in front
    ctx.strokeStyle = '#2b2d31'; ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(x - 8, y + 4); ctx.lineTo(x + 9, y + 1); ctx.stroke();
    for (let k = 0; k <= 8; k++) { const px = x - 8 + k * 2.1, py = y + 4 - k * 0.37; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - 4); ctx.stroke(); }
    ctx.save(); ctx.translate(x - 4, y - 5); ctx.fillStyle = '#2b2d31'; ctx.fillRect(-7, -2.4, 14, 3.4); ctx.fillStyle = '#e8c96a'; ctx.font = '700 2.4px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('MANNEKEN PIS', 0, -0.7, 13); ctx.restore();
  },
  palace(x, y, def, seed, lit) {
    const f = 0.86, h = def.long ? 20 : 24;
    const B = box(x, y, f, 0, h, '#e6dcc6');
    box(x, y, f + 0.03, h, 3, '#cfc3a6');
    ctx.strokeStyle = INK; ctx.lineWidth = 1;
    for (let c = 1; c < 8; c++) { const u = c / 8; const bx = x + HW * f * u, by = y + HH * f - HH * f * u; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - h + 2); ctx.stroke(); }
    for (let c = 0; c < 7; c++) { winL(x, y, f, 0, 0.06 + c * 0.13, 0.07, 3.5, 6, lit && (c + seed) % 3 > 0); winL(x, y, f, 0, 0.06 + c * 0.13, 0.07, 12, 5, lit && (c + seed) % 4 === 0); }
    const m = [(B.b[0] + B.r[0]) / 2, (B.b[1] + B.r[1]) / 2];
    { const at = (u, z) => { const q = onR(x, y, f + 0.03, u); return [q[0], q[1] - h - 3 - z]; }, bk = (p) => [p[0] - 5, p[1] - 5 * HH / HW];
      const A = at(0.25, 2.6), Z = at(0.5, 9.4), C = at(0.75, 2.6);
      poly([at(0.25, 0), at(0.75, 0), C, A], '#e6dcc6', 'rgba(60,50,40,0.5)', 0.4);
      poly([A, Z, bk(Z), bk(A)], '#8b98a3', 'rgba(60,50,40,0.6)', 0.4); poly([A, C, Z], '#efe6d2', 'rgba(60,50,40,0.7)', 0.5);
      if (!lod) { poly([at(0.32, 3.4), at(0.68, 3.4), at(0.5, 8.2)], '#cdc0a2', 'rgba(90,74,52,0.6)', 0.3); const q = at(0.5, 5); ctx.fillStyle = '#efe6d2'; ctx.beginPath(); ctx.arc(q[0], q[1], 1.1, 0, 7); ctx.fill(); } }
    if (def.dome) {
      const S = '#e6dcc6', CU = '#8aa694', z = h + 3;
      turned(x, y, z, [[17.6, 0], [17.6, 2.2], [14.6, 2.6], [14.6, 14], [16.6, 14.6], [16.6, 16.4]], S, { smooth: false, rings: [2.2, 14.6] });
      drumArches(x, y, z + 3.6, 14.6, 8.6, 8, S, lit);
      if (!lod) for (let k = 0; k <= 8; k++) { const a = k / 8 * Math.PI, px = x + 15.2 * Math.cos(a), py = y - z - 2.8 + 15.2 * Math.sin(a) * HH / HW; turned(px, py, 0, [[0.6, 0], [0.5, 0.6], [0.45, 10], [0.75, 11]], '#f1e8d4', { smooth: false }); }
      turned(x, y, z + 16.4, [[15.2, 0], [15.1, 4], [13.2, 10.4], [9, 16], [4, 18.8]], CU, { ribs: 12, rib: '#c4d8c8', rings: [0.8], ring: '#c9a24a' });
      if (!lod) for (const a of [0.3, 0.5, 0.7]) { const px = x + 14 * Math.cos(a * Math.PI), py = y - z - 23.5 + 14 * Math.sin(a * Math.PI) * HH / HW; ctx.fillStyle = '#c9a24a'; ctx.beginPath(); ctx.ellipse(px, py, 1.3, 1.7, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#33403a'; ctx.beginPath(); ctx.ellipse(px, py, 0.8, 1.15, 0, 0, 7); ctx.fill(); }
      turned(x, y, z + 35, [[4.4, 0], [4.4, 0.8], [3.2, 1.1], [3.2, 6.6], [4, 7], [4, 7.7]], S, { smooth: false }); drumArches(x, y, z + 36.4, 3.2, 4.8, 4, S, lit);
      turned(x, y, z + 42.7, [[3.3, 0], [3.1, 1.7], [1.8, 3.7], [0.5, 5]], CU, { ribs: 6, rib: '#c4d8c8' });
      finialBall(x, y - z - 47.4, 1, 6, 'cross');
    }
    if (def.long) { ctx.fillStyle = '#d5d8da'; ctx.fillRect(x - 0.5, y - h - 23, 0.8, 20); finialBall(x - 0.1, y - h - 22.6, 0.6, 1); (isBelgian() ? ['#22201f', '#f2c832', '#d8323a'] : ['#c9823a', '#f1e2bd', '#c9823a']).forEach((c, k) => poly([[x + 0.3 + k * 3, y - h - 22.5 + k * 0.5], [x + 3.3 + k * 3, y - h - 22 + k * 0.5], [x + 3.3 + k * 3, y - h - 16.5 + k * 0.5], [x + 0.3 + k * 3, y - h - 17 + k * 0.5]], c, null)); }
  },
  tower(x, y, def, seed, lit) {
    if (def === BUILDINGS.lighthouse) { lighthouse(x, y, lit); return; }
    if (def.desert) { lanternTower(x, y, lit); return; }
    const H = def.church ? 54 : 70, cx = x - 4, cy = y - 2, CU = '#5f7d6f';
    const T = box(cx, cy, 0.3, 0, H, '#d8cfbb'); masonry(T);
    for (let r = 0; r < 3; r++) for (const side of [onR, onL]) archWin(side, cx, cy, 0.3, 0.32, 0.36, 6 + r * (H / 3.6), H / 3.6 - 6, lit && side === onR && r < 2, r === 2 ? 'bell' : 'gothic', side === onR ? '#efe6d0' : '#c4baa4');
    for (const z of [H / 3.6 + 2.6, H / 1.8 + 2.6]) ledge(cx, cy, 0.3, z, 1.1, '#cbc1ab');
    box(cx, cy, 0.335, H, 1.8, '#e2d8c4'); const PA = box(cx, cy, 0.32, H + 1.8, 0.4, '#cbc1ab');
    if (!lod) battlements({ t: PA.t, l: PA.l, b: PA.t, r: PA.t }, '#d8cfbb');
    const turret = (p) => { turned(p[0], p[1], 0, [[1.5, -4.5], [2.5, -1.5], [2.5, 6], [2.9, 6.3], [2.9, 7]], '#d8cfbb', { smooth: false }); if (!lod) { ctx.fillStyle = '#3a3630'; ctx.fillRect(p[0] - 0.35, p[1] - 4, 0.7, 3); } spire8(p[0], p[1], 7, 2.7, 10, CU); finialBall(p[0], p[1] - 16.6, 0.45, 2.4); };
    turret(T.t);
    const T2 = box(cx, cy, 0.21, H, 14, '#cbc1ab'); masonry(T2);
    for (const side of [onR, onL]) archWin(side, cx, cy, 0.21, 0.28, 0.44, H + 2.4, 9.5, lit && !!def.dragon, 'bell');
    turret(T.l); turret(T.r);
    let top;
    if (def.dragon) {
      // the belfry's stacked top: a flared copper roof, an open lantern, a bulb and the spike the dragon turns on
      turned(cx, cy, H + 14, [[7.4, 0], [5.6, 1.4], [4.3, 4], [3.5, 7.5]], CU, { ribs: 6, rings: [0.2] });
      turned(cx, cy, H + 21.5, [[3.9, 0], [3.9, 0.6], [3, 1], [3, 7], [3.8, 7.4], [3.8, 8]], '#d8cfbb', { smooth: false }); drumArches(cx, cy, H + 22.7, 3, 5, 4, '#d8cfbb', lit);
      turned(cx, cy, H + 29.5, [[3.2, 0], [4, 1.8], [3.7, 3.8], [2, 6], [0.9, 9], [0.4, 13]], CU, { ribs: 6, rings: [0.4] });
      top = [cx, cy - H - 42.5]; finialBall(top[0], top[1], 0.9, 4);
    } else { spire8(cx, cy, H + 14, 6.9, 27, CU, true); top = [cx, cy - H - 40]; finialBall(top[0], top[1], 0.8, 6, 'cross'); }
    turret(T.b);
    if (def.church) {
      const N = box(x + 8, y + 4, 0.5, 0, 22, '#cfc6b4'); masonry(N); const rh = 12;
      for (let c = 0; c < 3; c++) archWin(onR, x + 8, y + 4, 0.5, 0.12 + c * 0.28, 0.17, 4, 14, lit, 'gothic');
      for (let c = 0; c < 3; c++) archWin(onL, x + 8, y + 4, 0.5, 0.14 + c * 0.28, 0.15, 4, 14, lit && c === 1, 'gothic', '#c4baa4');
      naveRoof(N, rh, '#d8cfbb', 2.4);
    }
    if (def.dragon) {
      // side view, turning a little with the wind: coiled tail, scaled body, raised wing, open jaws
      const a = Math.cos(Math.sin(tNow() * 0.35) * 0.7), X = (u, v) => [top[0] + u * a, top[1] - 4 - v], INKG = 'rgba(84,56,14,0.9)';
      let g = '#f0c040', dk = '#b5831f'; if (!lod) { g = ctx.createLinearGradient(0, top[1] - 14, 0, top[1] - 4); g.addColorStop(0, '#ffe58f'); g.addColorStop(0.6, '#ecbd3e'); g.addColorStop(1, '#a8781e'); }
      const Pg = (pts, f) => poly(pts.map(([u, v]) => X(u, v)), f || g, INKG, 0.25);
      Pg([[-3, 2.2], [-5, 1.1], [-7.2, 1.3], [-8.4, 2.8], [-8, 4.4], [-6.8, 4.9], [-6, 4.2], [-6.5, 3.5], [-7.2, 3.7], [-7.4, 2.8], [-6.7, 2.2], [-5.2, 2.2], [-3.2, 3.8]]);   // tail
      Pg([[-9, 4.1], [-7.7, 4.4], [-7.6, 5.9]], dk);
      Pg([[-2.6, 1.6], [-3.1, 0.1], [-1.9, 0.1], [-1.2, 1.4]], dk); Pg([[2, 1.6], [2.2, 0.1], [3.4, 0.1], [3.1, 2]], dk);                                                // legs
      Pg([[-3.6, 3], [-2.6, 1.4], [0, 0.9], [2.6, 1.3], [4, 2.8], [4.9, 4.6], [5.7, 5.7], [7.4, 5.4], [8.8, 5.1], [7.7, 6.1], [9, 6.6], [7.6, 7.3], [6.5, 8.5], [6.2, 7.5], [4.7, 7.2], [3.5, 5.6], [2.2, 4.3], [0, 3.9], [-2, 4]]);   // body, neck, head
      Pg([[-0.8, 3.4], [-2, 6.4], [-4.8, 9.2], [-3.2, 8.7], [-1.9, 9.8], [-0.6, 8.3], [1.1, 8.7], [0.9, 6.4], [1.9, 3.6]], dk); if (!lod) { ctx.strokeStyle = '#ffe9a4'; ctx.lineWidth = 0.35; ctx.beginPath(); for (const [u, v] of [[-4.8, 9.2], [-1.9, 9.8], [1.1, 8.7]]) { const p = X(0.4, 3.6), q = X(u, v); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); } ctx.stroke(); }   // wing
    }
  },
  arch(x, y, def, seed) {
    // Jubelpark: three equal arches you can look through, columns between them, a deep cornice and a tall attic
    const K = stationKit(x, y, false), C = '#e6dcc6', F = K.fR(0.055), Bk = K.fR(-0.055), w = 0.45, H = 34;
    const open = [-0.285, 0, 0.285].map((s) => [K.arch(F, s - 0.105, s + 0.105, 0, 18, 6), K.arch(Bk, s - 0.105, s + 0.105, 0, 18, 6)]);
    const trace = (pts) => { pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); };
    for (const [a, b] of open) {                                                        // the inside of each vault, open at the back
      ctx.save(); ctx.beginPath(); trace(a); ctx.clip(); ctx.beginPath(); trace(a); trace(b);
      const g = ctx.createLinearGradient(0, y - 28, 0, y); g.addColorStop(0, shade(C, -0.42)); g.addColorStop(1, shade(C, -0.2)); ctx.fillStyle = g; ctx.fill('evenodd'); ctx.restore();
    }
    const face = [F(-w, 0), F(w, 0), F(w, H), F(-w, H)];
    ctx.beginPath(); trace(face); for (const [a] of open) trace(a);
    const fg = ctx.createLinearGradient(0, y - H, 0, y + 8); fg.addColorStop(0, shade(C, 0.1)); fg.addColorStop(1, shade(C, -0.1)); ctx.fillStyle = fg; ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(70,58,42,0.7)'; ctx.lineWidth = 0.4; ctx.beginPath(); trace(face); ctx.stroke();
    poly([K.P(-0.055, w, 0), K.P(0.055, w, 0), K.P(0.055, w, H), K.P(-0.055, w, H)], shade(C, -0.2), 'rgba(70,58,42,0.7)', 0.4);
    if (!lod) {
      for (const [a] of open) { ctx.beginPath(); a.slice(1).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.lineTo(a[0][0], a[0][1]); ctx.strokeStyle = 'rgba(80,66,46,0.6)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.strokeStyle = '#f6eedb'; ctx.lineWidth = 0.95; ctx.stroke(); }
      for (const s of [-0.285, 0, 0.285]) poly([F(s - 0.014, 23.6), F(s + 0.014, 23.6), F(s + 0.022, 27), F(s - 0.022, 27)], '#f6eedb', 'rgba(80,66,46,0.6)', 0.25);   // keystones
      for (const s of [-0.42, -0.1425, 0.1425, 0.42]) { const p = F(s, 0); turned(p[0] + 0.6, p[1] + 0.3, 0, [[1.05, 0], [1.05, 1.4], [0.75, 1.8], [0.68, 24.5], [1, 25.6]], '#efe6d2', { smooth: false }); box(p[0] + 0.6, p[1] + 0.3, 0.036, 25.6, 1.1, '#f6eedb'); }
      for (const z of [28, 31]) K.band(F, -w, w, z, 0.5, 'rgba(90,74,52,0.4)');
    }
    K.blk(-0.09, 0.1, -w - 0.03, w + 0.03, H, 2.6, '#efe6d2'); K.blk(-0.06, 0.065, -w + 0.02, w - 0.02, H + 2.6, 8, C);
    if (!lod) for (const s of [-0.3, -0.1, 0.1, 0.3]) K.band(K.fR(0.065), s - 0.08, s + 0.08, H + 4.4, 4, 'rgba(110,92,66,0.28)');
    K.blk(-0.08, 0.09, -w, w, H + 10.6, 1.2, '#efe6d2'); K.blk(-0.06, 0.07, -0.16, 0.16, H + 11.8, 3.4, C);
  },
  berlaymont(x, y, def, seed, lit) {
    // the Berlaymont: four curved wings of glass louvres round a core, raised on a glazed base
    const wing = (X, Y, f, h) => { box(X, Y, f, 0, h, '#8fa3b8'); for (const side of [onL, onR]) for (let r = 0; r < 10; r++) { const z = 5 + r * (h - 8) / 10, H = (h - 8) / 10; for (let c = 0; c < 10; c++) { const k = hash(r * 17 + c * 5 + X | 0), q = faceQuad(side, X, Y, f, c / 10 + 0.012, c / 10 + 0.088, z, z + H * 0.72); poly(q, shade('#a9c0d4', (side === onL ? -0.22 : 0.02) + Math.sin(c * 0.7 + r * 0.4) * 0.1 + (k % 5) * 0.02), null); if (lit && k % 4 === 0) { q.fill = '#ffe6b4'; lights.push(q); } } if (!lod) ledge(X, Y, f, z + H * 0.78, 0.4, '#e6ecf0'); } if (!lod) for (const side of [onL, onR]) { ctx.strokeStyle = 'rgba(240,246,250,0.6)'; ctx.lineWidth = 0.25; ctx.beginPath(); for (let c = 0; c <= 10; c++) { const p = side(X, Y, f, c / 10); ctx.moveTo(p[0], p[1] - 5); ctx.lineTo(p[0], p[1] - h + 3); } ctx.stroke(); } ledge(X, Y, f, h - 2, 2, '#dfe6ec'); roofDeck(X, Y, f, h, 'gravel', 3); };
    wing(x + 10, y - 5, 0.34, 46); wing(x, y, 0.4, 52); wing(x - 10, y + 5, 0.34, 46); glazedFront(onR, x - 10, y + 5, 0.34, 0.06, 0.94, 0.6, 4.2, '#3a4650', lit); glazedFront(onL, x - 10, y + 5, 0.34, 0.06, 0.94, 0.6, 4.2, '#33404a', lit);
    box(x + 2, y - 2, 0.12, 52, 4, '#7d8a96'); ctx.fillStyle = '#d5d8da'; ctx.fillRect(x - 0.4, y - 76, 0.8, 24); poly([[x + 0.4, y - 76], [x + 11, y - 75], [x + 11, y - 67.6], [x + 0.4, y - 68.6]], '#2f4fa8', 'rgba(20,30,60,0.6)', 0.3); ctx.fillStyle = '#f2c94c'; for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; ctx.beginPath(); ctx.arc(x + 5.7 + Math.cos(a) * 2.6, y - 71.8 + Math.sin(a) * 2, 0.38, 0, 7); ctx.fill(); }
  },
  park(x, y, def, seed) {
    poly([[x, y - HH * 0.85], [x + HW * 0.85, y], [x, y + HH * 0.85], [x - HW * 0.85, y]], '#8fd07a', '#3b2f2a', 1);
    ctx.strokeStyle = '#e9dcc0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 20, y); ctx.lineTo(x + 20, y); ctx.stroke();
    const t = (dx, dy, s) => { ctx.fillStyle = '#8b5a2b'; ctx.fillRect(x + dx - 1.5, y + dy - 9, 3, 9); crown(x + dx, y + dy - 15, s * 1.15, s * 1.1, '#5fae55', seed * 31 + dx * 7 + dy, { trunkTop: y + dy - 8, bark: '#8b5a2b' }); };
    t(-12, -4, 7); t(10, -6, 6); t(2, 6, 7);
    ctx.fillStyle = '#8b5a2b'; ctx.fillRect(x - 5, y - 2, 10, 2);
  },
};
// ---------- extra detail for the big (multi-tile) landmarks: the bigger, the richer ----------
// points on the two visible faces of a box centred at (cx, cy) with footprint f
const onR = (cx, cy, f, u) => [cx + HW * f * u, cy + HH * f - HH * f * u];
const onL = (cx, cy, f, u) => [cx - HW * f + HW * f * u, cy + HH * f * u];
// ---------- building detail kit: doors, balconies, shop fronts, downpipes and roof clutter ----------
// side: onR (right face, normal towards bottom-right) or onL (left face, towards bottom-left); u along the face 0..1
const faceOut = (side) => (side === onR ? [1.7, 0.85] : [-1.7, 0.85]);
// ---------- surface patterns: brick bond, render, cladding panels on walls; tiles, slate on roofs ----------
// Drawn on a box's two visible faces right after the box and before its windows, so windows cover them.
// kind: 'brick' (stretcher bond with mortar joints and the odd darker brick), 'render' (crepi speckle),
// 'panel' (large cladding panels with open joints)
function wallTex(cx, cy, f, z0, h, kind, seed) {
  if (lod) return;
  const s = seed >>> 0;
  for (const side of [onL, onR]) {
    const A = side(cx, cy, f, 0), B = side(cx, cy, f, 1), len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const P = (u, z) => [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u - z];
    ctx.save(); ctx.beginPath();
    const q = [P(0, z0), P(1, z0), P(1, z0 + h), P(0, z0 + h)]; ctx.moveTo(q[0][0], q[0][1]); for (const p of q.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); ctx.clip();
    if (kind === 'brick') {
      const ch = 1.45, bw = 3.1 / len;
      ctx.strokeStyle = 'rgba(236,226,208,0.3)'; ctx.lineWidth = 0.22; ctx.beginPath();
      for (let z = z0 + ch, r = 0; z < z0 + h; z += ch, r++) {
        const a = P(0, z), b = P(1, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
        for (let u = (r % 2) * bw / 2; u < 1; u += bw) { const c = P(u, z - ch), d = P(u, z); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); }
      }
      ctx.stroke();
      for (let z = z0, r = 0; z < z0 + h; z += ch, r++) for (let u = (r % 2) * bw / 2, k = 0; u < 1; u += bw, k++) {
        const v = hash(s + r * 131 + k * 17 + (side === onR ? 7 : 0)) % 9;
        if (v > 1) continue;
        const a = P(u, z), b = P(Math.min(1, u + bw), z), c = P(Math.min(1, u + bw), z + ch), d = P(u, z + ch);
        poly([a, b, c, d], v ? 'rgba(255,240,220,0.08)' : 'rgba(40,20,10,0.1)', null);
      }
    } else if (kind === 'render') {
      const n = Math.min(260, (len * h) / 5 | 0);
      for (let k = 0; k < n; k++) { const r = hash(s + k * 37 + (side === onR ? 999 : 0)); const p = P((r % 997) / 997, z0 + ((r >>> 10) % 991) / 991 * h); ctx.fillStyle = r & 1 ? 'rgba(255,255,255,0.16)' : 'rgba(60,45,30,0.12)'; ctx.fillRect(p[0], p[1], 0.45, 0.45); }
    } else if (kind === 'stone') {
      // coursed stone: rows of blocks of different length, each a slightly different shade
      const ch = 2.3; let r = 0;
      for (let z = z0; z < z0 + h; z += ch, r++) for (let u = -(hash(s + r) % 10) / 60, k = 0; u < 1; k++) {
        const v = hash(s + r * 71 + k * 13 + (side === onR ? 5 : 0)), w = (3.4 + v % 4) / len;
        poly([P(u, z), P(u + w, z), P(u + w, z + ch), P(u, z + ch)], ['rgba(255,250,235,0.12)', 'rgba(60,48,32,0.08)', 'rgba(60,48,32,0.15)', 'rgba(255,255,255,0.04)'][(v >>> 4) % 4], 'rgba(60,48,32,0.26)', 0.2); u += w;
      }
    } else if (kind === 'timber') {
      // upright boards with shadow gaps, a few darker ones
      const bw = 1.7 / len;
      for (let u = 0, k = 0; u < 1; u += bw, k++) { const v = hash(s + k * 29) % 5; if (v < 2) poly([P(u, z0), P(u + bw, z0), P(u + bw, z0 + h), P(u, z0 + h)], v ? 'rgba(40,24,10,0.13)' : 'rgba(255,230,190,0.13)', null); }
      ctx.strokeStyle = 'rgba(38,24,12,0.42)'; ctx.lineWidth = 0.22; ctx.beginPath(); for (let u = bw; u < 1; u += bw) { const a = P(u, z0), b = P(u, z0 + h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke();
    } else if (kind === 'corr') {
      // corrugated steel: every rib has a lit and a shaded flank; sheets overlap once per storey
      const bw = 1.5 / len;
      for (const [d, c] of [[0, 'rgba(255,255,255,0.2)'], [0.45, 'rgba(20,24,30,0.24)']]) { ctx.strokeStyle = c; ctx.lineWidth = 0.4; ctx.beginPath(); for (let u = bw * d; u < 1; u += bw) { const a = P(u, z0), b = P(u, z0 + h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke(); }
      ctx.strokeStyle = 'rgba(20,24,30,0.25)'; ctx.lineWidth = 0.3; ctx.beginPath(); for (let z = z0 + 9; z < z0 + h; z += 9) { const a = P(0, z), b = P(1, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke();
    } else if (kind === 'concrete') {
      // cast slabs: joints, tie holes and rain streaks
      ctx.strokeStyle = 'rgba(50,46,40,0.22)'; ctx.lineWidth = 0.25; ctx.beginPath();
      for (let z = z0 + 7.5; z < z0 + h; z += 7.5) { const a = P(0, z), b = P(1, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } for (const u of [0.25, 0.5, 0.75]) { const a = P(u, z0), b = P(u, z0 + h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke();
      for (let k = 0; k < h / 5; k++) { const v = hash(s + k * 41 + (side === onR ? 3 : 0)), a = P((v % 97) / 97, z0 + h - (v >>> 9) % Math.max(1, h | 0)), l = 3 + (v >>> 5) % 7; ctx.fillStyle = 'rgba(60,54,46,0.08)'; ctx.fillRect(a[0], a[1], 0.8, l); }
    } else if (kind === 'panel') {
      ctx.strokeStyle = 'rgba(30,35,40,0.2)'; ctx.lineWidth = 0.3; ctx.beginPath();
      const pw = Math.max(0.12, 9 / len);
      for (let u = pw; u < 1; u += pw) { const a = P(u, z0), b = P(u, z0 + h); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      for (let z = z0 + 5; z < z0 + h; z += 5) { const a = P(0, z), b = P(1, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
    }
    ctx.restore();
  }
}
// roof covering on a slope: e0→e1 the eave, r0→r1 the ridge (r0 above e0). 'tile' clay pantiles with
// rounded courses, 'slate' thin staggered slates
function roofTex(e0, e1, r1, r0, kind, seed) {
  if (lod) return;
  const s = seed >>> 0, L = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const span = Math.hypot(r0[0] - e0[0], r0[1] - e0[1]), len = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
  const rowH = kind === 'tile' ? 1.7 : 1.25, n = Math.max(2, span / rowH | 0), cw = (kind === 'tile' ? 2.4 : 2.8) / len;
  ctx.save(); ctx.beginPath(); ctx.moveTo(e0[0], e0[1]); ctx.lineTo(e1[0], e1[1]); ctx.lineTo(r1[0], r1[1]); ctx.lineTo(r0[0], r0[1]); ctx.closePath(); ctx.clip();
  ctx.strokeStyle = kind === 'tile' ? 'rgba(60,20,10,0.32)' : 'rgba(10,12,16,0.3)'; ctx.lineWidth = kind === 'tile' ? 0.35 : 0.25; ctx.beginPath();
  for (let r = 1; r <= n; r++) {
    const t = r / n, a = L(e0, r0, t), b = L(e1, r1, t), t0 = (r - 1) / n;
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    for (let u = (r % 2) * cw / 2; u < 1; u += cw) { const c = L(L(e0, r0, t0), L(e1, r1, t0), u), d = L(a, b, u); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); }
  }
  ctx.stroke();
  if (kind === 'tile') {           // a lighter rim on each course, and a few weathered tiles
    ctx.strokeStyle = 'rgba(255,200,170,0.18)'; ctx.lineWidth = 0.3; ctx.beginPath();
    for (let r = 1; r <= n; r++) { const t = r / n - 0.25 / n, a = L(e0, r0, t), b = L(e1, r1, t); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
  }
  for (let r = 0; r < n; r++) for (let u = 0, k = 0; u < 1; u += cw, k++) {
    const v = hash(s + r * 53 + k * 11) % 13; if (v > 1) continue;
    const t0 = r / n, t1 = (r + 1) / n, a = L(L(e0, r0, t0), L(e1, r1, t0), u), b = L(L(e0, r0, t0), L(e1, r1, t0), Math.min(1, u + cw));
    const c = L(L(e0, r0, t1), L(e1, r1, t1), Math.min(1, u + cw)), d = L(L(e0, r0, t1), L(e1, r1, t1), u);
    poly([a, b, c, d], v ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)', null);
  }
  ctx.restore();
}
// which wall finish suits a colour: brick reds/browns get bond, pale stone colours render, grey-blues cladding
function wallKind(col) {
  const [r, g, b] = col.match(/\w\w/g).map((h) => parseInt(h, 16));
  if (b > r - 4 && Math.abs(g - b) < 22) return 'panel';
  return r - b > 45 && r < 215 ? 'brick' : 'render';
}
function faceQuad(side, x, y, f, u0, u1, z0, z1) { const a = side(x, y, f, u0), b = side(x, y, f, u1); return [[a[0], a[1] - z0], [b[0], b[1] - z0], [b[0], b[1] - z1], [a[0], a[1] - z1]]; }
// an entrance: a recessed dark door with a frame, a step, a small canopy and a house-number light
function entrance(side, x, y, f, u, w, h, col, canopy = '#3a3d42', lit) {
  poly(faceQuad(side, x, y, f, u - 0.02, u + w + 0.02, 0, h + 0.8), '#e8e4da', 'rgba(40,30,20,0.3)', 0.4);
  poly(faceQuad(side, x, y, f, u, u + w, 0.6, h), col, 'rgba(20,16,12,0.5)', 0.4);
  if (w > 0.12) { const m = faceQuad(side, x, y, f, u + w / 2, u + w / 2, 0.6, h); ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(m[0][0], m[0][1]); ctx.lineTo(m[3][0], m[3][1]); ctx.stroke(); }
  const o = faceOut(side), q = faceQuad(side, x, y, f, u - 0.04, u + w + 0.04, h + 1.2, h + 1.2);
  poly([q[0], q[1], [q[1][0] + o[0], q[1][1] + o[1]], [q[0][0] + o[0], q[0][1] + o[1]]], canopy, 'rgba(20,16,12,0.4)', 0.3);
  const st = faceQuad(side, x, y, f, u - 0.03, u + w + 0.03, 0, 0); poly([st[0], st[1], [st[1][0] + o[0] * 0.6, st[1][1] + o[1] * 0.6], [st[0][0] + o[0] * 0.6, st[0][1] + o[1] * 0.6]], '#b9b4aa', null);
  const lp = side(x, y, f, u + w + 0.04); ctx.fillStyle = lit ? '#ffe9a8' : '#d9d4c6'; ctx.fillRect(lp[0] - 0.5, lp[1] - h + 0.5, 1, 1);
  if (lit) lights.push({ glow: true, x: lp[0], y: lp[1] - h + 1, r: 5, col: '255,214,140', a: 0.7 });
}
// a balcony: slab sticking out of the face, railing of bars or a coloured/glass panel, sometimes a plant
function balcony(side, x, y, f, u, w, z, kind, accent, s2) {
  const o = faceOut(side), q = faceQuad(side, x, y, f, u, u + w, z, z), A = q[0], B = q[1], A2 = [A[0] + o[0], A[1] + o[1]], B2 = [B[0] + o[0], B[1] + o[1]];
  poly([A, B, B2, A2], '#cfcac0', 'rgba(40,30,20,0.35)', 0.3);
  poly([A2, B2, [B2[0], B2[1] + 0.8], [A2[0], A2[1] + 0.8]], '#a9a397', null);
  const top = (p) => [p[0], p[1] - 2.6];
  if (kind === 0) { ctx.strokeStyle = 'rgba(50,50,54,0.85)'; ctx.lineWidth = 0.3; ctx.beginPath(); for (let k = 0; k <= 8; k++) { const m = lerp(A2, B2, k / 8); ctx.moveTo(m[0], m[1]); ctx.lineTo(m[0], m[1] - 2.6); } ctx.moveTo(...top(A2)); ctx.lineTo(...top(B2)); ctx.stroke(); }
  else poly([A2, B2, top(B2), top(A2)], kind === 1 ? 'rgba(190,220,232,0.55)' : accent, 'rgba(40,40,44,0.5)', 0.3);
  poly([A, A2, top(A2), top(A)], 'rgba(60,60,64,0.25)', null);
  if (s2 % 3 === 0) { const m = lerp(A2, B2, 0.75); ctx.fillStyle = '#4f8a3c'; ctx.beginPath(); ctx.arc(m[0] - o[0] * 0.4, m[1] - o[1] * 0.4 - 3, 1.1, 0, 7); ctx.fill(); }
}
// a shop on the ground floor of the left face: big window, a sign band and a striped or plain awning
function shopFront(x, y, f, s2, lit) {
  s2 = s2 >>> 0;
  const sign = ['#2f6b4a', '#a8322c', '#2e5a8a', '#1e1f22', '#d98b2a', '#6b4f8a'][s2 % 6];
  poly(faceQuad(onL, x, y, f, 0.08, 0.92, 0, 6.4), '#2b2d31', null);
  const g = faceQuad(onL, x, y, f, 0.12, 0.62, 0.8, 5.6); windowPoly(g, lit);
  poly(faceQuad(onL, x, y, f, 0.68, 0.86, 0.3, 5.6), '#5a3d22', 'rgba(0,0,0,0.4)', 0.3);
  poly(faceQuad(onL, x, y, f, 0.08, 0.92, 6.4, 8.4), sign, 'rgba(0,0,0,0.3)', 0.3);
  if (!lod) { ctx.fillStyle = 'rgba(255,255,255,0.85)'; const s = faceQuad(onL, x, y, f, 0.25, 0.75, 7.0, 7.8); ctx.beginPath(); ctx.moveTo(...s[0]); ctx.lineTo(...s[1]); ctx.lineTo(...s[2]); ctx.lineTo(...s[3]); ctx.fill(); }
  const n = 6, stripe = s2 % 2 === 0;
  for (let k = 0; k < n; k++) {
    const a = onL(x, y, f, 0.1 + 0.8 * k / n), b = onL(x, y, f, 0.1 + 0.8 * (k + 1) / n);
    poly([[a[0], a[1] - 6.2], [b[0], b[1] - 6.2], [b[0] - 2.4, b[1] - 3.4], [a[0] - 2.4, a[1] - 3.4]], stripe && k % 2 ? '#f1ece0' : sign, 'rgba(40,30,20,0.3)', 0.25);
  }
  if (lit) lights.push(g);
}
function downpipe(side, x, y, f, u, h) { const a = side(x, y, f, u); ctx.strokeStyle = 'rgba(70,72,78,0.75)'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0], a[1] - h + 0.5); ctx.stroke(); }
// clutter on a flat roof at height h: lift/stair housing, AC units, a water tank, a satellite dish, solar panels, aerials
function roofKit(x, y, f, h, s2) {   // spots are spaced so no two items overlap and none hangs over the edge
  s2 = s2 >>> 0;
  const rx = (u, v) => [x + (u - v) * HW * f * 0.5, y + (u + v) * HH * f * 0.5];          // roof point, u/v in -1..1
  const bits = s2 >>> 2;
  if (bits & 1) { const [a, b] = rx(-0.45, -0.35); box(a, b, f * 0.22, h, 5, '#b9b4aa'); const [c, d] = rx(-0.45, -0.35); ctx.fillStyle = '#5a4a3a'; ctx.fillRect(c - 1.2, d - h - 3.6, 1.4, 2.6); }
  for (let k = 0; k < 1 + ((bits >> 1) & 3); k++) { const [a, b] = rx(0.15 + k * 0.22, 0.35 - k * 0.1); box(a, b, 0.07, h, 2.2, '#c9ccd1'); const t = [a, b - h - 2.2]; ctx.fillStyle = '#7a7d82'; ctx.beginPath(); ctx.ellipse(t[0], t[1] - 0.6, 1.2, 0.6, 0, 0, 7); ctx.fill(); }
  if (bits & 8) { const [a, b] = rx(0.45, -0.4); box(a, b, 0.09, h, 1.2, '#55585e'); const t = [a, b - h - 1.2]; ctx.fillStyle = '#8a7a62'; ctx.fillRect(t[0] - 2.2, t[1] - 5, 4.4, 5); ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fillRect(t[0], t[1] - 5, 2.2, 5); ctx.fillStyle = '#6e5f4a'; ctx.beginPath(); ctx.ellipse(t[0], t[1] - 5, 2.2, 1.1, 0, 0, 7); ctx.fill(); }
  if (bits & 16) { const [a, b] = rx(0.55, 0.6); ctx.strokeStyle = '#55585e'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(a, b - h); ctx.lineTo(a, b - h - 3); ctx.stroke(); ctx.fillStyle = '#e8e6e0'; ctx.beginPath(); ctx.ellipse(a + 0.8, b - h - 3.6, 1.4, 1.8, -0.5, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.stroke(); }
  if (bits & 32) for (let k = 0; k < 3; k++) { const [a, b] = rx(-0.75 + k * 0.25, 0.55); poly([[a - 3, b - h - 0.5], [a + 1, b - h - 2.5], [a + 3, b - h - 1.2], [a - 1, b - h + 0.8]], '#2e4a6b', 'rgba(200,210,220,0.6)', 0.3); }
  if (bits & 64) { const [a, b] = rx(0.05, -0.75); ctx.strokeStyle = '#3a3d42'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(a, b - h); ctx.lineTo(a, b - h - 9); ctx.moveTo(a - 2, b - h - 7); ctx.lineTo(a + 2, b - h - 7); ctx.moveTo(a - 1.4, b - h - 5); ctx.lineTo(a + 1.4, b - h - 5); ctx.stroke(); }
}
// ---------- building kit: trim, doors, roofs and signs shared by the ordinary buildings ----------
// a surround for a window: 'stone' lintel and sill block, 'arch' of upright bricks, or 'shutters'
function trim(side, x, y, f, u, w, z, h, kind, col = '#e6dcc6') {
  if (lod) return;
  if (kind === 'stone') { poly(faceQuad(side, x, y, f, u - 0.02, u + w + 0.02, z + h + 0.2, z + h + 1.5), col, 'rgba(50,40,28,0.45)', 0.2); return; }
  if (kind === 'arch') { for (let k = 0; k < 6; k++) { const a = u - 0.015 + (w + 0.03) * k / 6; poly(faceQuad(side, x, y, f, a, a + (w + 0.03) / 6, z + h + 0.1, z + h + 1.7), k % 2 ? shade(col, -0.18) : shade(col, 0.08), 'rgba(40,20,10,0.4)', 0.15); } return; }
  for (const a of [u - w * 0.36 - 0.01, u + w + 0.01]) { const q = faceQuad(side, x, y, f, a, a + w * 0.36, z, z + h); poly(q, col, 'rgba(20,20,20,0.5)', 0.2); ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.2; ctx.beginPath(); for (let k = 1; k < 5; k++) { ctx.moveTo(q[0][0], q[0][1] - h * k / 5); ctx.lineTo(q[1][0], q[1][1] - h * k / 5); } ctx.stroke(); }
}
// a moulded cornice with little blocks under it
function cornice(x, y, f, z, col, blocks = true) {
  if (lod) { ledge(x, y, f, z, 1.6, col); return; }
  for (const side of [onL, onR]) {
    poly(faceQuad(side, x, y, f, 0, 1, z - 1.6, z), 'rgba(40,30,20,0.18)', null);
    if (blocks) for (let k = 0; k < 9; k++) poly(faceQuad(side, x, y, f, 0.03 + k * 0.111, 0.08 + k * 0.111, z - 1.3, z), shade(col, side === onL ? -0.22 : -0.04), null);
  }
  ledge(x, y, f + 0.006, z, 1.5, col);
}
// blocks of dressed stone up the corners
function quoins(x, y, f, z0, z1, col) {
  if (lod) return;
  for (let z = z0, k = 0; z < z1 - 1; z += 2.4, k++) { const w = k % 2 ? 0.09 : 0.055, t = Math.min(z + 2.2, z1); for (const [side, a, b, c] of [[onL, 1 - w, 1, -0.16], [onR, 0, w, 0], [onR, 1 - w, 1, 0], [onL, 0, w, -0.16]]) poly(faceQuad(side, x, y, f, a, b, z, t), shade(col, c), 'rgba(60,46,30,0.35)', 0.15); }
}
// gutter along the eave, a ridge of half-round tiles and boards along the gable
function eaves(B, mL, mR, trimCol = '#efe8da') {
  if (lod) return;
  ctx.lineCap = 'round';
  for (const [a, b, c, w, d] of [[B.l, B.b, 'rgba(30,28,26,0.55)', 1.3, 0.5], [B.l, B.b, '#9aa0a4', 0.7, 0.1], [mL, mR, 'rgba(30,20,16,0.6)', 1.2, 0], [mL, mR, 'rgba(255,235,215,0.35)', 0.4, -0.3], [B.b, mR, trimCol, 0.8, 0], [mR, B.r, trimCol, 0.8, 0]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a[0], a[1] + d); ctx.lineTo(b[0], b[1] + d); ctx.stroke(); }
  ctx.lineCap = 'butt';
}
// a pitched roof over a box: tiles or slates, the gable in the wall colour, gutter and ridge
function pitchedRoof(B, rh, roof, kind, wall, seed) {
  const mL = [(B.t[0] + B.l[0]) / 2, (B.t[1] + B.l[1]) / 2 - rh], mR = [(B.r[0] + B.b[0]) / 2, (B.r[1] + B.b[1]) / 2 - rh];
  poly([B.t, B.r, mR, mL], shade(roof, -0.16)); poly([B.l, B.b, mR, mL], roof); roofTex(B.l, B.b, mR, mL, kind, seed);
  poly([B.r, B.b, mR], shade(wall, -0.03)); eaves(B, mL, mR);
  return { mL, mR, at: (u, v) => lerp(lerp(B.l, B.b, u), lerp(mL, mR, u), v) };
}
// a brick chimney with a cap and clay pots, standing at a point of the roof
function chimney(p, h, col = '#8f5a45', pots = 2) {
  const B = box(p[0], p[1], 0.055, 0, h, col); if (lod) return;
  ctx.strokeStyle = 'rgba(240,225,205,0.3)'; ctx.lineWidth = 0.2; ctx.beginPath(); for (let z = 1.2; z < h; z += 1.2) { ctx.moveTo(B.lb[0], B.lb[1] - z); ctx.lineTo(B.bb[0], B.bb[1] - z); ctx.lineTo(B.rb[0], B.rb[1] - z); } ctx.stroke();
  box(p[0], p[1], 0.07, h, 0.9, shade(col, -0.2)); for (let k = 0; k < pots; k++) turned(p[0] + (k - (pots - 1) / 2) * 1.7, p[1], h + 0.9, [[0.6, 0], [0.48, 1.6], [0.62, 1.8]], '#c4704e', { smooth: false });
}
// a dormer window standing in the near roof slope at p, looking out over the eave
function dormer(p, w, h, col, roof, lit) {
  const ex = w * 0.9, ey = ex * HH / HW, A = [p[0] - ex, p[1] - ey], C = [p[0] + ex, p[1] + ey], up = (q, z) => [q[0], q[1] - z], top = up(p, h + w * 0.75), bk = [p[0] + 5, p[1] - 5 * HH / HW - h * 0.75 - w * 0.4];
  poly([C, up(C, h), [C[0] + 4.2, C[1] - 4.2 * HH / HW - h * 0.8]], shade(col, -0.02), null);
  poly([A, C, up(C, h), top, up(A, h)], shade(col, -0.14), 'rgba(40,30,20,0.6)', 0.3);
  const g = [[p[0] - ex * 0.6, p[1] - ey * 0.6 - 0.6], [p[0] + ex * 0.6, p[1] + ey * 0.6 - 0.6], [p[0] + ex * 0.6, p[1] + ey * 0.6 - h], [p[0] - ex * 0.6, p[1] - ey * 0.6 - h]]; windowPoly(g, lit);
  poly([up(C, h - 0.3), top, bk, [C[0] + 4.6, C[1] - 4.6 * HH / HW - h * 0.8]], roof, 'rgba(30,26,24,0.6)', 0.3); ctx.strokeStyle = '#efe8da'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(...up(A, h - 0.2)); ctx.lineTo(...top); ctx.lineTo(...up(C, h - 0.2)); ctx.stroke();
}
// a flat roof you look into: raised edge, gravel, sedum or roofing felt with seams, and a drain
function roofDeck(x, y, f, z, kind, seed) {
  if (lod) return;
  const g = f * 0.9, L = [x - HW * g, y - z], T = [x, y - HH * g - z], R = [x + HW * g, y - z], B = [x, y + HH * g - z], d = 1.3, dn = (p) => [p[0], p[1] + d];
  poly([L, T, R, B], { gravel: '#a39e94', sedum: '#7f9a5a', felt: '#6f7378', tiles: '#c9bda6' }[kind] || '#a39e94', 'rgba(30,26,22,0.45)', 0.3);
  ctx.save(); ctx.beginPath(); for (const p of [L, T, R, B]) ctx.lineTo(p[0], p[1]); ctx.closePath(); ctx.clip();
  const at = (u, v) => [x + (u - v) * HW * g, y + (u + v - 1) * HH * g - z + d];
  if (kind === 'felt' || kind === 'tiles') { ctx.strokeStyle = kind === 'felt' ? 'rgba(20,22,26,0.35)' : 'rgba(90,74,52,0.35)'; ctx.lineWidth = 0.3; ctx.beginPath(); const n = kind === 'felt' ? 6 : 9; for (let k = 1; k < n; k++) { let a = at(k / n, 0), b = at(k / n, 1); ctx.moveTo(...a); ctx.lineTo(...b); if (kind === 'tiles') { a = at(0, k / n); b = at(1, k / n); ctx.moveTo(...a); ctx.lineTo(...b); } } ctx.stroke(); }
  else for (let k = 0; k < 90; k++) { const v = hash(seed * 7 + k * 31), p = at((v % 97) / 97, ((v >>> 8) % 97) / 97); ctx.fillStyle = kind === 'sedum' ? ['rgba(196,110,120,0.5)', 'rgba(60,90,40,0.45)', 'rgba(200,205,110,0.45)'][k % 3] : k % 2 ? 'rgba(255,255,255,0.28)' : 'rgba(40,36,30,0.25)'; ctx.fillRect(p[0], p[1], 0.8, 0.5); }
  poly([L, T, dn(T), dn(L)], 'rgba(30,26,22,0.4)', null); poly([T, R, dn(R), dn(T)], 'rgba(255,250,240,0.35)', null); ctx.restore();
}
// a panelled front door with a stone frame, a fanlight, a knob and a doorstep
function frontDoor(side, x, y, f, u, w, h, col, lit) {
  if (lod) { poly(faceQuad(side, x, y, f, u, u + w, 0, h), col, null); return; }
  poly(faceQuad(side, x, y, f, u - 0.03, u + w + 0.03, 0, h + 2.9), '#e2d8c4', 'rgba(50,40,30,0.5)', 0.25);
  poly(faceQuad(side, x, y, f, u, u + w, 0.7, h), col, 'rgba(20,14,10,0.7)', 0.25);
  for (const [a, b, c, d] of [[0.14, 0.44, 1.3, h * 0.45], [0.56, 0.86, 1.3, h * 0.45], [0.14, 0.44, h * 0.53, h - 0.7], [0.56, 0.86, h * 0.53, h - 0.7]]) poly(faceQuad(side, x, y, f, u + w * a, u + w * b, c, d), shade(col, 0.14), 'rgba(0,0,0,0.35)', 0.15);
  const fan = faceQuad(side, x, y, f, u, u + w, h + 0.4, h + 2.2); poly(fan, '#7f9fb0', '#f2ead8', 0.3); if (lit) { fan.fill = '#ffd58a'; lights.push(fan); }
  const k = side(x, y, f, u + w * 0.9); ctx.fillStyle = '#e8c96a'; ctx.beginPath(); ctx.arc(k[0], k[1] - h * 0.48, 0.32, 0, 7); ctx.fill();
  const o = faceOut(side), st = faceQuad(side, x, y, f, u - 0.03, u + w + 0.03, 0.7, 0.7); poly([st[0], st[1], [st[1][0] + o[0], st[1][1] + o[1]], [st[0][0] + o[0], st[0][1] + o[1]]], '#cfc8ba', null); poly([[st[0][0] + o[0], st[0][1] + o[1]], [st[1][0] + o[0], st[1][1] + o[1]], [st[1][0] + o[0], st[1][1] + o[1] + 0.7], [st[0][0] + o[0], st[0][1] + o[1] + 0.7]], '#9a9488', null);
}
// a glazed shopfront: slim frames, a panelled base, goods on shelves behind the glass, the door at the end
function glazedFront(side, x, y, f, u0, u1, z0, z1, frame, lit, goods = []) {
  const Q = (a, b, c, d) => faceQuad(side, x, y, f, a, b, c, d);
  poly(Q(u0, u1, 0, z1 + 0.6), frame, 'rgba(20,16,12,0.6)', 0.3); const n = Math.max(2, Math.round((u1 - u0) / 0.2)), dw = (u1 - u0) / n;
  for (let k = 0; k < n; k++) {
    const a = u0 + dw * k + 0.012, b = u0 + dw * (k + 1) - 0.012, low = k === n - 1 ? 0.6 : z0, q = Q(a, b, low, z1); let t = Infinity, m = -Infinity; for (const p of q) { t = Math.min(t, p[1]); m = Math.max(m, p[1]); }
    let g = '#7f9fb0'; if (!lod) { g = ctx.createLinearGradient(0, t, 0, m); g.addColorStop(0, '#a9c4d0'); g.addColorStop(0.5, '#6d8794'); g.addColorStop(1, '#3d4c54'); } poly(q, g, null);
    if (!lod) { if (goods.length && k < n - 1) for (let j = 0; j < 4; j++) { const v = a + (b - a) * (0.14 + j * 0.24); poly(Q(v, v + (b - a) * 0.16, low + 0.4, low + 1.5 + j % 2 * 0.6), goods[(j + k) % goods.length], null); } poly([q[0], lerp(q[0], q[1], 0.35), lerp(q[3], q[2], 0.75), lerp(q[3], q[2], 0.4)], 'rgba(255,255,255,0.14)', null); }
    if (lit) { q.fill = '#ffe0a0'; lights.push(q); }
  }
  if (!lod) { const h = side(x, y, f, u1 - dw + 0.03); ctx.fillStyle = '#e8c96a'; ctx.fillRect(h[0], h[1] - z1 * 0.55, 0.4, 1.8); }
}
// a striped awning that hangs out over a front, with a scalloped edge
function awning(side, x, y, f, u0, u1, z, cols, drop = 3.4, out = 2.2) {
  const o = faceOut(side), n = Math.max(4, Math.round((u1 - u0) * 11)), at = (u, k) => { const p = side(x, y, f, u); return [p[0] + o[0] * out * k, p[1] + o[1] * out * k - z + drop * k]; };
  for (let k = 0; k < n; k++) { const a = u0 + (u1 - u0) * k / n, b = u0 + (u1 - u0) * (k + 1) / n, c = cols[k % cols.length], p = at(a, 1), q = at(b, 1); poly([at(a, 0), at(b, 0), q, p], shade(c, side === onL ? -0.1 : 0.03), 'rgba(40,30,20,0.25)', 0.15); if (!lod) { ctx.fillStyle = shade(c, -0.14); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.quadraticCurveTo((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + 2.4, q[0], q[1]); ctx.fill(); } }
}
// a name board with raised letters that lie in the wall; night = lit letters
function nameBoard(side, x, y, f, u0, u1, z0, z1, text, bg, fg, lit, font = '800') {
  const q = faceQuad(side, x, y, f, u0, u1, z0, z1); if (bg) poly(q, bg, 'rgba(20,16,12,0.6)', 0.3); if (lod || !text) return;
  const a = q[0], b = q[1], dx = b[0] - a[0], h = z1 - z0; ctx.save(); ctx.transform(1, (b[1] - a[1]) / dx, 0, 1, a[0], a[1] - h / 2); ctx.font = font + ' ' + (h * 0.72).toFixed(1) + 'px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (bg) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillText(text, dx / 2 + 0.2, 0.35, dx - 2); } ctx.fillStyle = fg; ctx.fillText(text, dx / 2, 0.1, dx - 2); ctx.restore();
  if (lit) { const m = lerp(a, b, 0.5); lights.push({ glow: true, x: m[0], y: m[1] - h / 2, r: 8, col: '255,220,160', a: 0.35 }); }
}
// rooftop signs, modelled: a cone of fries, a waffle, a bagel, and more for the food places
function friesCone(x, y, s, col = '#d8323a') {
  for (let k = 0; k < 9; k++) { const a = -0.42 + (k % 5) * 0.21, b = [x + a * s * 5.4, y - s * 7], h = s * (4.4 + hash(k * 7) % 4 * 0.7), dx = a * s * 1.4, w = s * 0.62; poly([[b[0] - w, b[1] + s * 2], [b[0] + w, b[1] + s * 2], [b[0] + w + dx, b[1] - h], [b[0] - w + dx, b[1] - h]], k % 2 ? '#f6cf5a' : '#e9b53c', 'rgba(120,80,10,0.55)', 0.2); }
  const g = lod ? col : ctx.createLinearGradient(x - s * 3.6, 0, x + s * 3.6, 0); if (!lod) { g.addColorStop(0, shade(col, -0.25)); g.addColorStop(0.65, shade(col, 0.15)); g.addColorStop(1, shade(col, -0.1)); }
  ctx.beginPath(); ctx.moveTo(x - s * 3.6, y - s * 7.4); ctx.quadraticCurveTo(x, y - s * 5.2, x + s * 3.6, y - s * 7.4); ctx.lineTo(x + s * 2.1, y); ctx.quadraticCurveTo(x, y + s * 0.9, x - s * 2.1, y); ctx.closePath(); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(40,20,20,0.7)'; ctx.lineWidth = 0.35; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = s * 0.55; for (const k of [-0.5, 0.5]) { ctx.beginPath(); ctx.moveTo(x + k * s * 3.4, y - s * 6.1); ctx.lineTo(x + k * s * 2.2, y - s * 0.2); ctx.stroke(); }
}
function bagelSign(x, y, s) {
  const e = 0.86, ring = (r0, r1, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, y, r0, r0 * e, 0, 0, Math.PI * 2); ctx.moveTo(x + r1, y); ctx.ellipse(x, y, r1, r1 * e, 0, 0, Math.PI * 2, true); ctx.fill(); };
  ring(s * 5, s * 1.4, '#8a5422'); ring(s * 4.8, s * 1.6, '#c98a42'); ring(s * 4.1, s * 2, '#e0a85c'); ctx.strokeStyle = 'rgba(255,240,200,0.6)'; ctx.lineWidth = s * 0.5; ctx.beginPath(); ctx.ellipse(x, y, s * 3.6, s * 3, 0, 3.6, 5.2); ctx.stroke();
  ctx.fillStyle = '#fff4d6'; for (let k = 0; k < 16; k++) { const a = k * 2.4, r = s * (2.2 + (k * 7 % 5) * 0.38); ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r * e, s * 0.32, s * 0.16, a, 0, 7); ctx.fill(); }
}
function waffleSign(x, y, s) {
  ctx.save(); ctx.translate(x, y - s * 3); ctx.rotate(-0.12); ctx.fillStyle = '#8a5a22'; ctx.beginPath(); ctx.roundRect(-s * 4.2, -s * 3, s * 8.4, s * 6.4, s); ctx.fill(); ctx.fillStyle = '#dba048'; ctx.beginPath(); ctx.roundRect(-s * 4, -s * 3.1, s * 8, s * 5.9, s * 0.9); ctx.fill();
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { ctx.fillStyle = '#a96f28'; ctx.fillRect(-s * 3.4 + i * s * 1.8, -s * 2.6 + j * s * 1.8, s * 1.3, s * 1.3); ctx.fillStyle = '#c4873a'; ctx.fillRect(-s * 3.4 + i * s * 1.8, -s * 2.1 + j * s * 1.8, s * 1.3, s * 0.8); }
  ctx.fillStyle = '#fffaf0'; ctx.beginPath(); ctx.arc(-s * 0.7, -s * 2.4, s * 1.2, 0, 7); ctx.arc(s * 0.8, -s * 2.7, s * 1.4, 0, 7); ctx.fill(); ctx.fillStyle = '#d2323c'; ctx.beginPath(); ctx.arc(s * 0.4, -s * 3.8, s * 0.8, 0, 7); ctx.fill(); ctx.restore();
}
// steps with a rail, in front of a door
function stoop(side, x, y, f, u0, u1, n, rise, col) {
  const o = faceOut(side), at = (u, k, z) => { const p = side(x, y, f, u); return [p[0] + o[0] * k * 0.85, p[1] + o[1] * k * 0.85 - z]; };
  for (let k = 0; k < n; k++) { const z = (n - k) * rise; poly([at(u0, k, z), at(u1, k, z), at(u1, k + 1, z), at(u0, k + 1, z)], shade(col, 0.16), null); poly([at(u0, k + 1, z), at(u1, k + 1, z), at(u1, k + 1, z - rise), at(u0, k + 1, z - rise)], shade(col, side === onL ? -0.18 : -0.06), 'rgba(40,30,20,0.3)', 0.15); const e = side === onR ? u0 : u1; poly([at(e, 0, z), at(e, k + 1, z), at(e, k + 1, z - rise), at(e, 0, z - rise)], shade(col, side === onL ? -0.02 : -0.2), null); }
  if (lod) return; ctx.strokeStyle = '#2b2d31'; ctx.lineWidth = 0.4; for (const u of [u0, u1]) { const a = at(u, 0.3, n * rise), b = at(u, n, rise); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0], a[1] - 4); ctx.lineTo(b[0], b[1] - 4); ctx.lineTo(b[0], b[1] + rise); ctx.stroke(); }
}
// a real glass wall: every pane mirrors a slightly different piece of sky, clouds drift across the whole face
function curtainWall(x, y, f, z0, z1, n, fh, glass, seed, lit, o = {}) {
  for (const side of [onL, onR]) {
    const d = side === onL ? -0.17 : 0.02; if (lod) continue;
    for (let z = z0, r = 0; z + fh <= z1 + 0.01; z += fh, r++) for (let c = 0; c < n; c++) {
      const v = hash(seed * 13 + r * 57 + c * 7 + (side === onR ? 91 : 0)), sky = Math.sin((c + r * 0.55) * 0.8 + seed) * 0.09 + r * fh / (z1 - z0) * 0.12, q = faceQuad(side, x, y, f, (c + 0.07) / n, (c + 0.93) / n, z + (o.sill || 0.5), z + fh - 0.35);
      poly(q, shade(glass, Math.max(-0.5, Math.min(0.6, d + sky + (v % 7 - 3) * 0.022))), null);
      if (v % 11 === 0) poly(lerpQuad(q, 0, 1, 0.55, 1), 'rgba(235,230,215,0.4)', null);                       // a blind half down
      if (lit && v % 5 < 2) { q.fill = v % 3 ? '#ffe6b4' : '#dfeaf5'; lights.push(q); }
    }
    ctx.save(); ctx.beginPath(); for (const p of faceQuad(side, x, y, f, 0, 1, z0, z1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); ctx.clip(); ctx.fillStyle = 'rgba(255,255,255,0.1)';
    for (let k = 0; k < 4; k++) { const v = hash(seed + k * 19 + (side === onR ? 5 : 0)), p = side(x, y, f, (v % 90) / 90); ctx.beginPath(); ctx.ellipse(p[0], p[1] - z0 - (v >>> 7) % Math.max(1, z1 - z0 | 0), 9 + v % 6, 3 + v % 3, -0.3, 0, 7); ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = o.fin || 'rgba(232,240,244,0.55)'; ctx.lineWidth = o.finW || 0.35; ctx.beginPath(); for (let c = 0; c <= n; c += o.every || 1) { const p = side(x, y, f, c / n); ctx.moveTo(p[0], p[1] - z0); ctx.lineTo(p[0], p[1] - z1); } ctx.stroke();
  }
}
const lerpQuad = (q, u0, u1, v0, v1) => { const p = (u, v) => lerp(lerp(q[0], q[1], u), lerp(q[3], q[2], u), v); return [p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1)]; };
// a rolled steel shutter or sectional door with a striped bumper on each side
function rollerDoor(side, x, y, f, u, w, h, col) {
  poly(faceQuad(side, x, y, f, u - 0.02, u + w + 0.02, 0, h + 1.4), '#4a4e54', 'rgba(20,20,20,0.6)', 0.3); poly(faceQuad(side, x, y, f, u, u + w, 0, h), col, null); if (lod) return;
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.22; ctx.beginPath(); for (let z = 0.9; z < h; z += 0.9) { const a = side(x, y, f, u), b = side(x, y, f, u + w); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(b[0], b[1] - z); } ctx.stroke();
  for (const a of [u - 0.022, u + w + 0.004]) for (let k = 0; k < 5; k++) poly(faceQuad(side, x, y, f, a, a + 0.018, k * 0.8, k * 0.8 + 0.8), k % 2 ? '#22252a' : '#f2c230', null);
}
function leafTub(x, y, r, col = '#8a6a48') { box(x, y, r / HW * 0.9, 0, r * 0.8, col); if (lod) { ctx.fillStyle = '#4f8a3c'; ctx.beginPath(); ctx.arc(x, y - r * 1.5, r, 0, 7); ctx.fill(); } else crown(x, y - r * 1.7, r * 1.1, r, '#4f8a3c', (x * 7 + y * 13) | 0, { trunkTop: y - r, branches: 0 }); }
// the parts that move, drawn over the cached picture every frame
function drawLive(b) {
  const def = BUILDINGS[b.type], fn = LIVE[styleOf(def)]; if (!fn || b.wreck) return;
  const k = b.size || 1, p = toScreen(b.x + k / 2, b.y + k / 2); beigeOn = beigeFor(def);
  try { tall(p, () => fn(p.x, p.y, def, hash(b.id), nightFactor(S.hour) > 0.2 && efficiency(b) > 0, b), k); } finally { beigeOn = false; }
}
const puff = (b, chance, x, y, r, col = '#e8e4dc') => { if (b.i >= 0 && !ghost && sim.speed && efficiency(b) > 0 && Math.random() < chance) particles.push({ x, y, vx: 0.2, vy: -0.5, life: 1.7, col, kind: 'puff', g: -0.002, r }); };
const LIVE = {
  factory(x, y, def, seed, lit, b) { puff(b, 0.12, x - 14, y - 46, 4); },
  plant(x, y, def, seed, lit, b) { puff(b, 0.14, x - 11, y - 72, 5, '#f0ece4'); puff(b, 0.14, x + 5, y - 66, 5, '#f0ece4'); },
  workshop(x, y) { const spin = S.queue.length ? tNow() * 2 : 0; gear(x - 3, y - 41, 8, spin, '#e8b53c'); gear(x + 9.5, y - 35, 5.4, -spin * 1.5 + 0.2, '#d9824a'); },
  wind(x, y, def, seed) {
    const a = tNow() * 2.2 + seed, hx = x + 2.2, hy = y - 63, ks = HH0 / HH;
    for (let k = 0; k < 3; k++) {
      const t = a + k * 2.0944, c = Math.cos(t), n = Math.sin(t), P = (r, w) => [hx + c * r - n * w, hy + (n * r + c * w) / ks];
      poly([P(1.5, -0.9), P(7, -2.2), P(18, -1.4), P(31, -0.3), P(31, 0.2), P(7, 0.9), P(1.5, 0.9)], '#f7f8f8', 'rgba(60,70,80,0.75)', 0.3); poly([P(2, 0), P(7, 0.9), P(31, 0.2), P(31, 0)], 'rgba(120,135,150,0.45)', null); poly([P(27, -0.55), P(29, -0.42), P(29, 0.3), P(27, 0.35)], '#d8453c', null);
    }
    ctx.fillStyle = '#dfe4e8'; ctx.strokeStyle = 'rgba(60,70,80,0.8)'; ctx.lineWidth = 0.35; ctx.beginPath(); ctx.ellipse(hx, hy, 2.4, 2.4 / ks, 0, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(hx + 0.5, hy - 0.5, 1.1, 1.1 / ks, 0, 0, 7); ctx.fill();
  },
  warehouse(x, y, def, seed) { for (let k = 0; k < 10; k++) { const on = Math.sin(tNow() * 6 + k * 1.7 + seed) > 0, q = faceQuad(onL, x, y, 0.8, 0.2 + (k % 5) * 0.028, 0.214 + (k % 5) * 0.028, 4 + (k > 4 ? 1.6 : 0), 4.7 + (k > 4 ? 1.6 : 0)); poly(q, on ? (k % 2 ? '#7CFC9A' : '#5bd1ff') : '#2f3b3a', null); } },
  sky(x, y, def, seed, lit) { if (Math.sin(tNow() * 3) > 0) { ctx.fillStyle = '#ff5a4a'; ctx.beginPath(); ctx.arc(x, y - 145, 0.9, 0, 7); ctx.fill(); if (lit) lights.push({ glow: true, x, y: y - 145, r: 7, col: '255,80,60', a: 0.9 }); } },
  lofts(x, y) { for (let k = 0; k < 4; k++) if (Math.sin(tNow() * 4 + k * 2) > 0.6) { const q = onR(x, y, 0.66, 0.035); ctx.fillStyle = '#6fe0c8'; ctx.beginPath(); ctx.arc(q[0], q[1] - 20 - k * 16, 0.8, 0, 7); ctx.fill(); } },
  lamp(x, y, def, seed, lit, b) { if (!b.incident) for (let k = 0; k < 3; k++) { const ph = (tNow() * 0.8 + k / 3) % 1; ctx.strokeStyle = `rgba(63,182,168,${(1 - ph) * 0.8})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y - 51, 5 + ph * 18, -Math.PI * 0.8, -Math.PI * 0.2); ctx.stroke(); } if (nightFactor(S.hour) > 0.2) lights.push({ glow: true, x: x + 10.5, y: y - 40, r: 34 }); },
  solar(x, y, def, seed) { if (nightFactor(S.hour) < 0.3) { const sh = (tNow() * 0.6 + seed) % 3; if (sh < 0.4) { ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.ellipse(x - 12 + sh * 40, y - 16, 2.2, 1.2, -0.4, 0, 7); ctx.fill(); } } },
  crane(x, y, def, seed) {
    const t = 0.5 + Math.sin(tNow() * 0.4 + seed) * 0.3, a = [x + 22, y - 11 - 47], c = [x - 30, y + 15 - 47], p = lerp(a, c, t + 0.15), drop = 14 + Math.sin(tNow() * 0.55 + seed) * 6;
    box(p[0], p[1], 0.05, 0, 1.6, '#f2c94c'); ctx.strokeStyle = 'rgba(40,42,46,0.9)'; ctx.lineWidth = 0.3; ctx.beginPath(); for (const d of [-1.6, 1.6]) { ctx.moveTo(p[0] + d, p[1]); ctx.lineTo(p[0] + d, p[1] + drop); } ctx.stroke(); cargoBox(p[0], p[1] + drop + 6, 0.1, 0, 5.5, ['#b8402f', '#2e7f72', '#cfa03c'][seed % 3]);
  },
};
function cargoBox(x, y, f, z, h, col) { box(x, y, f, z, h, col); wallTex(x, y, f, z, h, 'corr', 3); if (!lod) { ctx.strokeStyle = shade(col, -0.35); ctx.lineWidth = 0.35; for (const side of [onL, onR]) { const q = faceQuad(side, x, y, f, 0.02, 0.98, z + 0.2, z + h - 0.2); ctx.beginPath(); for (const p of q) ctx.lineTo(p[0], p[1]); ctx.closePath(); ctx.stroke(); } const q = faceQuad(onR, x, y, f, 0.35, 0.65, z + h * 0.35, z + h * 0.68); poly(q, 'rgba(255,255,255,0.72)', null); } }
// ---------- the rest of the city: food places, restaurants, delis, gyms, places to play and public buildings ----------
// lot coordinates: (0,0) back corner, (1,0) right, (0,1) left, (1,1) front; z in pixels
const lotAtP = (x, y) => (u, v, z = 0) => [x + (u - v) * HW, y + (u + v - 1) * HH - z];
function slab(P, u0, v0, u1, v1, fill, stroke = 'rgba(40,34,28,0.35)', z = 0) { poly([P(u0, v0, z), P(u1, v0, z), P(u1, v1, z), P(u0, v1, z)], fill, stroke, 0.35); }
function paving(P, col, n = 8) { slab(P, 0.02, 0.02, 0.98, 0.98, col); if (lod) return; ctx.strokeStyle = 'rgba(60,50,38,0.16)'; ctx.lineWidth = 0.25; ctx.beginPath(); for (let k = 1; k < n; k++) { const t = 0.02 + 0.96 * k / n; ctx.moveTo(...P(t, 0.02)); ctx.lineTo(...P(t, 0.98)); ctx.moveTo(...P(0.02, t)); ctx.lineTo(...P(0.98, t)); } ctx.stroke(); }
function lines(P, pts, col = 'rgba(255,255,255,0.9)', w = 0.6, close = false) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.beginPath(); pts.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](...P(...q))); if (close) ctx.closePath(); ctx.stroke(); }
function ringOn(P, u, v, r, col, w = 0.6, fill = null) { const c = P(u, v); ctx.beginPath(); ctx.ellipse(c[0], c[1], r * HW * 1.41, r * HH * 1.41, 0, 0, 7); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (col) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); } }
function smallTree(p, r = 4, seed = 1, col = '#4f8a3c') { ctx.fillStyle = 'rgba(30,40,20,0.22)'; ctx.beginPath(); ctx.ellipse(p[0] + 1.5, p[1] + 0.3, r, r * 0.45, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#6b4a2b'; ctx.fillRect(p[0] - 0.6, p[1] - r * 1.5, 1.2, r * 1.5); if (lod) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p[0], p[1] - r * 2.1, r, 0, 7); ctx.fill(); } else crown(p[0], p[1] - r * 2.2, r, r * 0.95, col, seed, { trunkTop: p[1] - r * 1.2, bark: '#6b4a2b', branches: 3 }); }
// a table with stools under a segmented parasol
function parasol(p, a, b = '#fbf6ea') {
  for (const d of [-2.6, 2.6]) turned(p[0] + d, p[1] + d * 0.16, 0, [[0.9, 0], [0.9, 1.7]], '#7a5a3a', { smooth: false }); turned(p[0], p[1], 0, [[1, 0], [0.3, 0.3], [0.3, 2.6], [1.9, 2.8], [1.9, 3.1]], '#efe8da', { smooth: false });
  ctx.fillStyle = '#6b4a2b'; ctx.fillRect(p[0] - 0.25, p[1] - 9.4, 0.5, 6.4); const n = 8, r = 4.6, top = [p[0], p[1] - 10.6], rim = (k) => [p[0] + Math.cos(k * Math.PI / 4 + 0.39) * r, p[1] - 7.6 + Math.sin(k * Math.PI / 4 + 0.39) * r * 0.42];
  for (const k of [4, 5, 6, 3, 7, 2, 0, 1]) poly([top, rim(k), rim((k + 1) % n)], shade(k % 2 ? a : b, k < 2 || k === 7 ? 0.04 : -0.1), 'rgba(40,30,20,0.35)', 0.2);
}
function bench(p, dir = 1, col = '#8b5a2b') { for (const d of [0, 1.1]) poly([[p[0] - 3.4, p[1] - 1.7 * dir - 1.8 - d * 1.2], [p[0] + 3.4, p[1] + 1.7 * dir - 1.8 - d * 1.2], [p[0] + 3.4, p[1] + 1.7 * dir - 1 - d * 1.2], [p[0] - 3.4, p[1] - 1.7 * dir - 1 - d * 1.2]], shade(col, d * 0.1), 'rgba(30,20,10,0.5)', 0.2); ctx.fillStyle = '#33373b'; for (const s of [-2.6, 2.6]) ctx.fillRect(p[0] + s, p[1] + s * 0.5 * dir - 1.2, 0.5, 1.4); }
// mesh fence along an edge of the lot
function mesh(P, a, b, h, col = 'rgba(70,84,78,0.85)') { if (lod) return; const n = 14; ctx.strokeStyle = 'rgba(120,136,128,0.4)'; ctx.lineWidth = 0.22; ctx.beginPath(); for (let k = 0; k <= n * 2; k++) { const t = k / n / 2, u = lerp(a, b, t); ctx.moveTo(...P(u[0], u[1])); ctx.lineTo(...P(u[0], u[1], h)); } for (let z = 1; z < h; z += 1.4) { ctx.moveTo(...P(...a, z)); ctx.lineTo(...P(...b, z)); } ctx.stroke(); ctx.strokeStyle = col; ctx.lineWidth = 0.55; ctx.beginPath(); for (let k = 0; k <= 4; k++) { const u = lerp(a, b, k / 4); ctx.moveTo(...P(u[0], u[1])); ctx.lineTo(...P(u[0], u[1], h)); } ctx.moveTo(...P(...a, h)); ctx.lineTo(...P(...b, h)); ctx.stroke(); }
// a tiled roof with four slopes; curve > 1 gives the sweep of an East Asian roof
function hipRoof(x, y, f, z, h, col, curve = 1, top = 0.05) {
  const n = lod ? 3 : 10; for (let k = 0; k < n; k++) { const g = (t) => top + (f - top) * Math.pow(1 - t, curve), f0 = g(k / n), f1 = g((k + 1) / n), z0 = z + h * k / n, z1 = z + h * (k + 1) / n; for (const side of [onL, onR]) { const a = side(x, y, f0, 0), b = side(x, y, f0, 1), c = side(x, y, f1, 1), d = side(x, y, f1, 0); poly([[a[0], a[1] - z0], [b[0], b[1] - z0], [c[0], c[1] - z1], [d[0], d[1] - z1]], shade(col, (side === onL ? -0.2 : 0.02) + (k % 2) * 0.05), null); if (lod) continue; ctx.strokeStyle = 'rgba(30,16,10,0.28)'; ctx.lineWidth = 0.22; ctx.beginPath(); ctx.moveTo(a[0], a[1] - z0); ctx.lineTo(b[0], b[1] - z0); for (let j = 0; j <= 9; j++) { const p = lerp(a, b, j / 9), q = lerp(d, c, j / 9); ctx.moveTo(p[0], p[1] - z0); ctx.lineTo(q[0], q[1] - z1); } ctx.stroke(); } }
  const L = [x - HW * f, y - z], B = [x, y + HH * f - z], R = [x + HW * f, y - z]; ctx.strokeStyle = shade(col, -0.45); ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(...L); ctx.lineTo(...B); ctx.lineTo(...R); ctx.stroke();
}
// rooftop and wall signs, drawn as objects
const SIGN = {
  fries: (x, y) => friesCone(x, y, 1.05), bagel: (x, y) => bagelSign(x, y - 5, 1.1),
  burger(x, y) {
    const e = (yy, rx, ry, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, yy, rx, ry, 0, 0, 7); ctx.fill(); }; e(y - 1.6, 6.6, 2.4, '#a9682c'); e(y - 2.4, 6.6, 2.2, '#d99a4e'); e(y - 3.8, 7, 2.2, '#5a3018'); e(y - 5, 7.2, 2, '#f2b632'); poly([[x - 5, y - 4.8], [x - 2, y - 3.6], [x - 3.4, y - 2]], '#f2b632', null); e(y - 5.8, 7, 1.8, '#d8453c'); for (let k = 0; k < 9; k++) { ctx.fillStyle = k % 2 ? '#6aa84f' : '#7fbf5a'; ctx.beginPath(); ctx.arc(x - 6.6 + k * 1.65, y - 6.3 + Math.abs(k - 4) * -0.12, 1.2, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#c98235'; ctx.beginPath(); ctx.moveTo(x - 7, y - 7); ctx.bezierCurveTo(x - 7, y - 15, x + 7, y - 15, x + 7, y - 7); ctx.quadraticCurveTo(x, y - 5.4, x - 7, y - 7); ctx.fill(); ctx.strokeStyle = 'rgba(70,36,10,0.6)'; ctx.lineWidth = 0.35; ctx.stroke(); ctx.fillStyle = 'rgba(255,225,160,0.45)'; ctx.beginPath(); ctx.ellipse(x + 2, y - 11, 3, 1.2, 0.3, 0, 7); ctx.fill(); ctx.fillStyle = '#fff2d0'; for (const [a, b] of [[-3, -10], [0, -12], [-1, -9.4], [3, -10], [1.4, -10.6]]) { ctx.beginPath(); ctx.ellipse(x + a, y + b, 0.6, 0.32, 0.4, 0, 7); ctx.fill(); }
  },
  pizza(x, y) { poly([[x, y], [x - 6.4, y - 11], [x + 6.4, y - 11]], '#f2c14a', 'rgba(110,60,10,0.7)', 0.4); ctx.strokeStyle = '#c98235'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x - 6.4, y - 11); ctx.quadraticCurveTo(x, y - 14, x + 6.4, y - 11); ctx.stroke(); ctx.lineCap = 'butt'; for (const [a, b] of [[-2.6, -9.4], [2.4, -9], [0, -5]]) { ctx.fillStyle = '#b8322a'; ctx.beginPath(); ctx.arc(x + a, y + b, 1.5, 0, 7); ctx.fill(); ctx.fillStyle = '#e0584a'; ctx.beginPath(); ctx.arc(x + a + 0.3, y + b - 0.3, 0.9, 0, 7); ctx.fill(); } ctx.fillStyle = '#4f8a3c'; for (const [a, b] of [[0.4, -10], [-1, -7], [1.6, -6.4]]) ctx.fillRect(x + a, y + b, 1.2, 0.6); },
  doner(x, y) { ctx.fillStyle = '#9aa0a4'; ctx.fillRect(x - 0.4, y - 15, 0.8, 15); turned(x, y, 1.4, [[1.6, 0], [2.4, 1], [3.6, 6], [4, 9.6], [3, 11.4], [0.6, 12]], '#a8622e', { rings: [2.4, 4.4, 6.4, 8.4, 10], ring: 'rgba(80,36,10,0.7)' }); turned(x, y, 0, [[3.4, 0], [3.4, 1]], '#c9ced2', { smooth: false }); },
  bowl(x, y) { ctx.fillStyle = '#f4ead2'; ctx.beginPath(); ctx.ellipse(x, y - 6.6, 6.4, 2.2, 0, 0, 7); ctx.fill(); ctx.strokeStyle = '#e2b23a'; ctx.lineWidth = 0.6; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.ellipse(x - 3 + k * 1.5, y - 7, 1.5, 1, 0, Math.PI, 0); ctx.stroke(); } ctx.fillStyle = '#c8202f'; ctx.beginPath(); ctx.moveTo(x - 6.6, y - 6.6); ctx.quadraticCurveTo(x, y - 3.6, x + 6.6, y - 6.6); ctx.quadraticCurveTo(x + 5.4, y - 0.4, x + 2, y); ctx.lineTo(x - 2, y); ctx.quadraticCurveTo(x - 5.4, y - 0.4, x - 6.6, y - 6.6); ctx.fill(); ctx.strokeStyle = '#f4ead2'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(x - 5.6, y - 4); ctx.quadraticCurveTo(x, y - 1.6, x + 5.6, y - 4); ctx.stroke(); ctx.strokeStyle = '#8b5a2b'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(x + 1, y - 7); ctx.lineTo(x + 8, y - 14); ctx.moveTo(x + 2.4, y - 7); ctx.lineTo(x + 9.6, y - 13); ctx.stroke(); },
  taco(x, y) { ctx.fillStyle = '#d99a3a'; ctx.beginPath(); ctx.arc(x + 0.8, y - 1, 7, Math.PI, 0); ctx.fill(); for (let k = 0; k < 8; k++) { const a = Math.PI + 0.3 + k * 0.36; ctx.fillStyle = ['#6aa84f', '#d8453c', '#f4ead2'][k % 3]; ctx.beginPath(); ctx.arc(x + 0.4 + Math.cos(a) * 6.4, y - 1 + Math.sin(a) * 6.4, 1.4, 0, 7); ctx.fill(); } ctx.fillStyle = '#f0bb52'; ctx.beginPath(); ctx.arc(x - 0.4, y, 6.6, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.strokeStyle = 'rgba(120,70,10,0.6)'; ctx.lineWidth = 0.35; ctx.stroke(); ctx.fillStyle = 'rgba(160,100,20,0.4)'; for (const [a, b] of [[-3, -2], [0, -4], [2.4, -1.6]]) { ctx.beginPath(); ctx.arc(x + a, y + b, 0.5, 0, 7); ctx.fill(); } },
  gelato(x, y) { poly([[x, y], [x - 3.2, y - 8], [x + 3.2, y - 8]], '#d99a4e', 'rgba(110,60,10,0.7)', 0.35); ctx.strokeStyle = 'rgba(120,66,16,0.6)'; ctx.lineWidth = 0.3; ctx.beginPath(); for (const k of [0.3, 0.6]) { ctx.moveTo(x - 3.2 + 6.4 * k, y - 8); ctx.lineTo(x - 3.2 * (1 - k), y - 8 * (1 - k)); ctx.moveTo(x + 3.2 - 6.4 * k, y - 8); ctx.lineTo(x + 3.2 * (1 - k), y - 8 * (1 - k)); } ctx.stroke(); for (const [a, b, c] of [[-2, -9.4, '#f3a6b8'], [2.1, -9.4, '#a9dcc0'], [0, -12.6, '#f7e6b0']]) { ctx.fillStyle = shade(c, -0.12); ctx.beginPath(); ctx.arc(x + a, y + b, 2.7, 0, 7); ctx.fill(); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x + a + 0.4, y + b - 0.4, 2.2, 0, 7); ctx.fill(); } ctx.fillStyle = '#d2323c'; ctx.beginPath(); ctx.arc(x, y - 15.6, 0.9, 0, 7); ctx.fill(); },
  cup(x, y) { turned(x, y, 0, [[3, 0], [4, 9], [4.4, 9.2], [4.4, 10.4], [3.8, 11.2], [2.4, 11.4]], '#f4efe4', { smooth: false }); poly([[x - 3.5, y - 3.4], [x + 3.5, y - 3.4], [x + 3.9, y - 7], [x - 3.9, y - 7]], '#9a6a3c', 'rgba(60,36,16,0.5)', 0.25); ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 0.7; ctx.beginPath(); for (const d of [-1.4, 1.2]) { ctx.moveTo(x + d, y - 13); ctx.bezierCurveTo(x + d - 2, y - 15, x + d + 2, y - 16, x + d, y - 18); } ctx.stroke(); },
  drum(x, y) { ctx.save(); ctx.translate(x, y - 7); ctx.rotate(0.6); ctx.fillStyle = '#f7f0e0'; ctx.fillRect(-0.9, 3, 1.8, 5); ctx.beginPath(); ctx.arc(-1, 8.2, 1.3, 0, 7); ctx.arc(1, 8.2, 1.3, 0, 7); ctx.fill(); ctx.fillStyle = '#b0641f'; ctx.beginPath(); ctx.ellipse(0, -1, 4.4, 5.8, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#dc9440'; ctx.beginPath(); ctx.ellipse(0.8, -1.8, 3.2, 4.4, 0, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(130,70,16,0.5)'; for (let k = 0; k < 9; k++) ctx.fillRect(-2.6 + (k * 1.9) % 5, -5 + (k * 2.7) % 7, 0.7, 0.7); ctx.restore(); },
  donut(x, y, s = 1) { const r = (a, b, ox, oy, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x + ox, y + oy, a * s, a * s * 0.5, 0, 0, Math.PI * 2); ctx.moveTo(x + ox + b * s, y + oy); ctx.ellipse(x + ox, y + oy, b * s, b * s * 0.5, 0, 0, Math.PI * 2, true); ctx.fill(); }; for (let k = 0; k < 6; k++) r(11.5, 3.6, 0, -k * 0.75 * s, k < 3 ? '#b87434' : '#d2914a'); r(11, 4, 0, -4.8 * s, '#e0668c'); r(10, 4.8, 0.3, -5.3 * s, '#f29ab4'); for (let k = 0; k < 26; k++) { const a = k * 2.4, d = (5.6 + (k * 5 % 7) * 0.55) * s; ctx.fillStyle = ['#ffffff', '#f2c94c', '#5bb8e0', '#6aa84f'][k % 4]; ctx.save(); ctx.translate(x + Math.cos(a) * d, y - 5.4 * s + Math.sin(a) * d * 0.5); ctx.rotate(a); ctx.fillRect(-0.7, -0.22, 1.4, 0.45); ctx.restore(); } },
  dog(x, y) { ctx.save(); ctx.translate(x, y - 4); ctx.rotate(-0.12); ctx.lineCap = 'round'; for (const [c, w, d, l] of [['#b87434', 5.4, 0.8, 5.6], ['#dca45c', 4.4, 0.2, 5.6], ['#8f3420', 3, -1.4, 7.4], ['#c8523a', 2, -1.8, 7.2]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(-l, d); ctx.lineTo(l, d); ctx.stroke(); } ctx.strokeStyle = '#f2c230'; ctx.lineWidth = 0.8; ctx.beginPath(); for (let k = 0; k <= 12; k++) ctx[k ? 'lineTo' : 'moveTo'](-6 + k, -1.9 + (k % 2 ? 0.8 : -0.8)); ctx.stroke(); ctx.lineCap = 'butt'; ctx.restore(); },
  fish(x, y, c = '#4f9ab8') { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x - 7, y - 5); ctx.quadraticCurveTo(x - 1, y - 11.5, x + 5, y - 5); ctx.lineTo(x + 9, y - 8.6); ctx.lineTo(x + 8, y - 5); ctx.lineTo(x + 9, y - 1.4); ctx.lineTo(x + 5, y - 5); ctx.quadraticCurveTo(x - 1, y + 1.4, x - 7, y - 5); ctx.fill(); ctx.strokeStyle = shade(c, -0.4); ctx.lineWidth = 0.4; ctx.stroke(); ctx.beginPath(); for (let k = 0; k < 4; k++) { ctx.moveTo(x - 2.6 + k * 1.8, y - 7.4); ctx.quadraticCurveTo(x - 1.2 + k * 1.8, y - 5, x - 2.6 + k * 1.8, y - 2.6); } ctx.stroke(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x - 4.6, y - 5.8, 0.9, 0, 7); ctx.fill(); ctx.fillStyle = '#1e1f22'; ctx.beginPath(); ctx.arc(x - 4.7, y - 5.8, 0.45, 0, 7); ctx.fill(); },
  cow(x, y) { ctx.fillStyle = '#efe6d4'; ctx.beginPath(); ctx.moveTo(x - 3.4, y - 9); ctx.quadraticCurveTo(x - 9, y - 9, x - 9.4, y - 14); ctx.quadraticCurveTo(x - 6, y - 11.4, x - 3, y - 11.6); ctx.lineTo(x + 3, y - 11.6); ctx.quadraticCurveTo(x + 6, y - 11.4, x + 9.4, y - 14); ctx.quadraticCurveTo(x + 9, y - 9, x + 3.4, y - 9); ctx.lineTo(x + 2, y - 1.6); ctx.quadraticCurveTo(x, y, x - 2, y - 1.6); ctx.closePath(); ctx.fill(); ctx.strokeStyle = 'rgba(60,30,16,0.8)'; ctx.lineWidth = 0.4; ctx.stroke(); ctx.fillStyle = '#6b2e20'; for (const d of [-2, 2]) { ctx.beginPath(); ctx.ellipse(x + d, y - 8, 0.9, 0.6, 0, 0, 7); ctx.fill(); } ctx.beginPath(); ctx.ellipse(x, y - 2.4, 1.7, 1, 0, 0, 7); ctx.fill(); },
  bread(x, y) { for (const [d, r] of [[-3, -0.35], [0, 0], [3, 0.35]]) { ctx.save(); ctx.translate(x + d, y - 5.4); ctx.rotate(r); ctx.fillStyle = '#a9682c'; ctx.beginPath(); ctx.ellipse(0, 0, 1.9, 6.4, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#d99a4e'; ctx.beginPath(); ctx.ellipse(0.3, 0, 1.4, 5.8, 0, 0, 7); ctx.fill(); ctx.strokeStyle = '#f4dcae'; ctx.lineWidth = 0.5; ctx.beginPath(); for (let k = -2; k < 3; k++) { ctx.moveTo(-0.8, k * 2 + 0.5); ctx.lineTo(1.2, k * 2 - 0.5); } ctx.stroke(); ctx.restore(); } },
  cheese(x, y) { poly([[x - 7, y - 2], [x + 5, y], [x + 5, y - 6], [x - 7, y - 4.6]], '#e9b53c', 'rgba(120,80,10,0.6)', 0.35); poly([[x - 7, y - 4.6], [x + 5, y - 6], [x + 7.4, y - 9.4]], '#f7d673', 'rgba(120,80,10,0.6)', 0.35); poly([[x + 5, y], [x + 7.4, y - 3.6], [x + 7.4, y - 9.4], [x + 5, y - 6]], '#c9922a', 'rgba(120,80,10,0.6)', 0.35); ctx.fillStyle = '#b8821f'; for (const [a, b, r] of [[-3.4, -3.2, 0.8], [0.4, -2.6, 1.1], [3, -4, 0.7]]) { ctx.beginPath(); ctx.arc(x + a, y + b, r, 0, 7); ctx.fill(); } },
  sandwich(x, y) { ctx.save(); ctx.translate(x, y - 5); ctx.rotate(-0.1); for (const [c, d, h] of [['#c98235', 2.6, 2.2], ['#d8453c', 1.4, 1.2], ['#f2b632', 0.4, 1], ['#6aa84f', -0.8, 1.4], ['#d99a4e', -3.4, 2.8]]) { ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(-8, d, 16, h, 1.1); ctx.fill(); } ctx.restore(); ctx.strokeStyle = '#8b5a2b'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 13); ctx.stroke(); ctx.fillStyle = '#6f8f3a'; ctx.beginPath(); ctx.arc(x, y - 13, 1.1, 0, 7); ctx.fill(); },
  bell(x, y) { ctx.save(); ctx.translate(x, y - 6); ctx.rotate(-0.4); ctx.strokeStyle = '#8f979d'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.stroke(); ctx.fillStyle = '#23272b'; for (const d of [-8.4, -6.2, 4.6, 6.8]) { const h = d === -8.4 || d === 6.8 ? 3 : 4.2; ctx.beginPath(); ctx.roundRect(d, -h, 1.8, h * 2, 0.6); ctx.fill(); } ctx.restore(); },
  glove(x, y) { ctx.fillStyle = '#a81f28'; ctx.beginPath(); ctx.roundRect(x - 4, y - 12, 8, 8.4, 3.4); ctx.fill(); ctx.beginPath(); ctx.ellipse(x - 4, y - 7, 1.8, 2.8, 0.3, 0, 7); ctx.fill(); ctx.fillStyle = '#d8453c'; ctx.beginPath(); ctx.ellipse(x + 1, y - 9.4, 2.4, 2, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#f4f2ec'; ctx.fillRect(x - 3, y - 4, 6, 2.8); },
  pin(x, y) { for (const d of [-4, 4, 0]) turned(x + d, y, 0, [[1, 0], [1.9, 3], [1.6, 5], [0.7, 8], [1.1, 9.6], [0.3, 11]], '#f7f4ec', { smooth: true, rings: [7.2, 8], ring: '#d8323a' }); ctx.fillStyle = '#2f4fa8'; ctx.beginPath(); ctx.arc(x + 6.4, y - 2, 2.4, 0, 7); ctx.fill(); },
  cross(x, y) { for (const [c, o] of [['#1f7a3f', 0.5], ['#39c46a', 0]]) { ctx.fillStyle = c; ctx.fillRect(x - 1.8 + o, y - 11 + o, 3.6, 10); ctx.fillRect(x - 5 + o, y - 7.8 + o, 10, 3.6); } lights.push({ glow: true, x, y: y - 6, r: 9, col: '80,255,140', a: 0.6 }); },
  flower(x, y) { ctx.strokeStyle = '#4f8a3c'; ctx.lineWidth = 0.8; for (const [d, h, c] of [[-4, 9, '#e0668c'], [4, 9, '#f2c94c'], [0, 12, '#d8453c']]) { ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + d, y - 4, x + d, y - h); ctx.stroke(); for (let k = 0; k < 6; k++) { ctx.fillStyle = k % 2 ? shade(c, 0.15) : c; ctx.beginPath(); ctx.arc(x + d + Math.cos(k * 1.05) * 1.6, y - h + Math.sin(k * 1.05) * 1.6, 1.2, 0, 7); ctx.fill(); } ctx.fillStyle = '#7a4a1e'; ctx.beginPath(); ctx.arc(x + d, y - h, 0.9, 0, 7); ctx.fill(); } },
};
function signPosts(x, y, h) { ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.6; ctx.beginPath(); for (const d of [-2.4, 2.4]) { ctx.moveTo(x + d, y); ctx.lineTo(x + d, y - h); } ctx.stroke(); }
// A small business on its own lot: the shape, materials, front, roof and terrace all differ per place.
function venue(x, y, seed, lit, o) {
  const P = lotAtP(x, y), f = o.f || 0.6, t = o.terr, C = P(t ? 0.36 : 0.5, 0.5), X = C[0], Y = C[1], h = o.h || 20, w = o.wall, tr = o.trim || '#efe6d2', kind = o.kind || 'render', dk = o.fascia || shade(w, -0.5);
  paving(P, o.pave || '#cfc5b2'); const B = box(X, Y, f, 0, h, w); wallTex(X, Y, f, 0, h, kind, seed); ledge(X, Y, f, 0, 1.8, o.plinth || '#7d776c'); if (o.quoin) quoins(X, Y, f, 2, h, tr);
  if (o.front === 'arch') for (const u of [0.07, 0.37, 0.67]) archWin(onR, X, Y, f, u, 0.25, 1.4, 10, lit, 'round', tr); else glazedFront(onR, X, Y, f, 0.07, 0.93, 2.8, 10.2, dk, lit, o.goods || ['#c98a42', '#e8d5a8', '#6f9a4f']);
  for (const u of [0.12, 0.56]) if (o.front === 'arch') archWin(onL, X, Y, f, u, 0.28, 4, 8, lit, 'round', shade(tr, -0.12)); else { winL(X, Y, f, 0, u, 0.3, 4, 7, lit); trim(onL, X, Y, f, u, 0.3, 4, 7, kind === 'brick' ? 'arch' : 'stone', kind === 'brick' ? w : shade(tr, -0.1)); }
  for (let z = 22; z < h - 5; z += 10) { for (const u of [0.1, 0.4, 0.7]) { winR(X, Y, f, 0, u, 0.2, z, 6, lit && hash(seed + z + u * 10) % 2); trim(onR, X, Y, f, u, 0.2, z, 6, 'stone', tr); } for (const u of [0.15, 0.6]) { winL(X, Y, f, 0, u, 0.24, z, 6, lit && hash(seed + z + u * 20) % 2); trim(onL, X, Y, f, u, 0.24, z, 6, 'stone', shade(tr, -0.12)); } ledge(X, Y, f, z - 2.6, 0.7, tr); }
  nameBoard(onR, X, Y, f, 0.05, 0.95, 13.6, 18, o.name, dk, o.ink || '#fff6de', lit, o.font); if (o.aw) awning(onR, X, Y, f, 0.06, 0.94, 13.4, o.aw); if (o.awL) awning(onL, X, Y, f, 0.08, 0.9, 13.4, o.awL);
  let top = h;
  if (o.roof === 'pitch') { const R = pitchedRoof(B, 11, o.tile || '#b5543f', o.slate ? 'slate' : 'tile', w, seed); if (o.chim !== 0) chimney(R.at(0.18, 0.66), 8); archWin(onR, X, Y, f, 0.41, 0.18, h + 1.6, 4.4, lit, 'round', tr); top = h + 9; }
  else if (o.roof === 'pagoda') { hipRoof(X, Y, f + 0.2, h - 1, 12, o.tile || '#2f6b5a', 2.1, 0.12); for (const [s, u] of [[onL, 0], [onR, 1], [onR, 0]]) { const p = s(X, Y, f + 0.2, u); ctx.strokeStyle = o.tile ? shade(o.tile, -0.4) : '#1f4a3e'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(p[0], p[1] - h + 1); ctx.quadraticCurveTo(p[0] + (p[0] - X) * 0.08, p[1] - h, p[0] + (p[0] - X) * 0.12, p[1] - h - 3); ctx.stroke(); } finialBall(X, Y - h - 11, 1, 3); top = h + 11; if (!lod) for (const u of [0.12, 0.88]) { const p = onR(X, Y, f + 0.14, u); turned(p[0], p[1], h - 7.4, [[0.6, 0], [1.6, 1], [1.6, 3], [0.6, 4]], '#d8323a', { ribs: 4, rib: 'rgba(90,10,10,0.5)' }); if (lit) lights.push({ glow: true, x: p[0], y: p[1] - h + 5, r: 6, col: '255,120,70', a: 0.8 }); } }
  else { if (o.corn !== 0) cornice(X, Y, f + 0.01, h - 0.6, tr, !!o.blocks); box(X, Y, f + 0.025, h, 1.7, tr); roofDeck(X, Y, f + 0.025, h + 1.7, o.deck || 'felt', seed); if (!lod) box(X - 7, Y - 4, 0.08, h + 1, 3, '#b9bec2'); }
  if (o.sign) { const sx = X + 1, sy = Y - top - (o.roof === 'pitch' ? 3 : 2.4); if (o.roof !== 'pagoda') { signPosts(sx, sy + 2.4, 3.4); SIGN[o.sign](sx, sy, ...(o.sa || [])); } }
  if (o.blade && !lod) { const p = onR(X, Y, f, 0.02), q = [p[0] + 3.4, p[1] + 1.7 - 25]; ctx.strokeStyle = '#26282c'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(p[0], p[1] - 28.6); ctx.lineTo(q[0] + 2, q[1] - 3); ctx.stroke(); ctx.fillStyle = dk; ctx.beginPath(); ctx.arc(q[0], q[1], 2.8, 0, 7); ctx.fill(); ctx.strokeStyle = '#e8c96a'; ctx.stroke(); }
  if (t) { slab(P, 0.7, 0.12, 0.97, 0.9, o.deckWood || '#b98f62'); if (!lod) { ctx.strokeStyle = 'rgba(60,34,12,0.35)'; ctx.lineWidth = 0.25; ctx.beginPath(); for (let k = 1; k < 8; k++) { ctx.moveTo(...P(0.7 + k * 0.034, 0.12)); ctx.lineTo(...P(0.7 + k * 0.034, 0.9)); } ctx.stroke(); } for (const v of [0.24, 0.5, 0.76]) parasol(P(0.84, v), t[0], t[1]); for (const v of [0.14, 0.9]) leafTub(...P(0.94, v), 1.5, '#6b4a2b'); }
  else { const q = onR(X, Y, f + 0.18, 0.12); leafTub(q[0], q[1], 1.6); }
  return { P, X, Y, f, h };
}
// a parked car: body, bonnet, glass cabin and wheels; along = parked in the u direction; k = size (0.5 on 2 x 2 lots)
function parkedCar(P, u, v, col, along = 0, k = 1) {
  const Q = (a, b, z) => (along ? P(u + a * k, v + b * k, z * k) : P(u + b * k, v + a * k, z * k)), L = 0.13, W = 0.058;
  const blk = (a0, a1, b, z0, z1, c, top = z1) => { const f = along ? 0.02 : -0.16, g = along ? -0.18 : 0; poly([Q(a1, -b, z0), Q(a1, b, z0), Q(a1, b, z1), Q(a1, -b, z1)], shade(c, f), 'rgba(20,20,20,0.5)', 0.25); poly([Q(a0, b, z0), Q(a1, b, z0), Q(a1, b, z1), Q(a0, b, z1)], shade(c, g), 'rgba(20,20,20,0.5)', 0.25); poly([Q(a0, -b, z1), Q(a1, -b, z1), Q(a1, b, z1), Q(a0, b, z1)], shade(c, 0.14), 'rgba(20,20,20,0.4)', 0.25); };
  poly([Q(-L - 0.01, -W - 0.01, 0), Q(L + 0.01, -W - 0.01, 0), Q(L + 0.02, W + 0.02, 0), Q(-L, W + 0.02, 0)], 'rgba(20,20,24,0.35)', null); blk(-L, L, W, 0.9, 3, col); blk(-0.085, 0.05, W * 0.86, 3, 4.9, '#6f8c9a'); poly([Q(-0.075, -W * 0.8, 5), Q(0.035, -W * 0.8, 5), Q(0.035, W * 0.8, 5), Q(-0.075, W * 0.8, 5)], shade(col, 0.2), null);
  for (const a of [-0.08, 0.08]) { const w = Q(a, W, 1); ctx.fillStyle = '#1e1f22'; ctx.beginPath(); ctx.ellipse(w[0], w[1], 1.05 * k, 1.25 * k, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#b9bec2'; ctx.beginPath(); ctx.ellipse(w[0], w[1], 0.45 * k, 0.6 * k, 0, 0, 7); ctx.fill(); } for (const b of [-W * 0.7, W * 0.7]) { const l = Q(L, b, 2.2); ctx.fillStyle = '#fff2c0'; ctx.beginPath(); ctx.arc(l[0], l[1], 0.5 * k, 0, 7); ctx.fill(); }
}
Object.assign(STYLES, {
  // --- fast food ---
  burger(x, y, def, seed, lit) {   // a fifties diner: steel body with red bands and a rounded glass corner
    const P = lotAtP(x, y); paving(P, '#cfcac0'); const X = x - 4, Y = y - 2, f = 0.6; box(X, Y, f, 0, 15, '#d5dce0'); wallTex(X, Y, f, 0, 15, 'corr', seed); for (const [z, c] of [[2, '#c8202f'], [12.4, '#c8202f'], [14, '#3fb6a8']]) for (const s of [onL, onR]) poly(faceQuad(s, X, Y, f, 0, 1, z, z + 1.1), shade(c, s === onL ? -0.18 : 0), null);
    for (const s of [onL, onR]) glazedFront(s, X, Y, f, 0.06, 0.94, 3.6, 10.8, '#e9eef0', lit, ['#d8323a', '#f2c94c', '#f4ead2']); box(X, Y, f + 0.08, 15, 2, '#c8202f'); ledge(X, Y, f + 0.08, 15.6, 0.7, '#f4f6f6'); roofDeck(X, Y, f + 0.08, 17, 'felt', seed); nameBoard(onR, X, Y, f * 0.7, 0, 1, 18, 24, 'SMASH & CO', '#1e1f22', '#ffd24a', lit); signPosts(X - 2, Y - 18, 9); SIGN.burger(X - 2, Y - 26); for (const v of [0.3, 0.72]) parasol(P(0.9, v), '#c8202f'); if (lit) lights.push({ glow: true, x: X, y: Y - 22, r: 16, col: '255,90,80', a: 0.35 });
  },
  pizzeria(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#e2b98a', kind: 'stone', h: 19, roof: 'pitch', tile: '#c0603f', front: 'arch', name: 'Pizza Vesta', fascia: '#2f6b4a', trim: '#f0dfc0', terr: ['#2f8a4a', '#fbf6ea'] }); signPosts(v.X + 9, v.Y - 26, 5); SIGN.pizza(v.X + 9, v.Y - 29); },
  kebab(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#e8e2d2', kind: 'panel', h: 30, f: 0.56, name: 'Döner Ster', fascia: '#a8322c', ink: '#ffe08a', aw: ['#a8322c', '#f2c94c'], sign: 'doner', goods: ['#a8622e', '#6aa84f', '#d8453c'], blade: 1 }); },
  noodles(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#7a3a2a', kind: 'timber', h: 19, f: 0.58, roof: 'pagoda', tile: '#2f5f58', name: 'Kumo Noedels', fascia: '#1e1f22', ink: '#ffd9a0', trim: '#d9ab3e' }); SIGN.bowl(...v.P(0.9, 0.62)); parasol(v.P(0.92, 0.3), '#d8323a'); },
  tacos(x, y, def, seed, lit) {   // a painted taco truck with bunting and long tables
    const P = lotAtP(x, y); paving(P, '#d9c3a0'); const C = P(0.4, 0.44), len = [0.2, 0.44]; const B = (u0, v0, u1, v1, z0, z1, c) => { poly([P(u0, v1, z0), P(u1, v1, z0), P(u1, v1, z1), P(u0, v1, z1)], shade(c, -0.18), INK, 0.4); poly([P(u1, v1, z0), P(u1, v0, z0), P(u1, v0, z1), P(u1, v1, z1)], shade(c, -0.02), INK, 0.4); poly([P(u0, v0, z1), P(u1, v0, z1), P(u1, v1, z1), P(u0, v1, z1)], shade(c, 0.16), INK, 0.4); };
    B(0.2, 0.12, 0.6, 0.72, 2, 15, '#35b0a0'); B(0.24, 0.72, 0.58, 0.88, 2, 10, '#f2c94c'); poly([P(0.27, 0.88, 6), P(0.55, 0.88, 6), P(0.55, 0.88, 9.4), P(0.27, 0.88, 9.4)], '#7fa6bd', '#2b2d31', 0.4); poly([P(0.58, 0.87, 5.6), P(0.58, 0.75, 5.6), P(0.58, 0.75, 9.2), P(0.58, 0.87, 9.2)], '#9fc3d6', '#2b2d31', 0.4);
    poly([P(0.6, 0.62, 6.4), P(0.6, 0.24, 6.4), P(0.6, 0.24, 12), P(0.6, 0.62, 12)], '#3a2a22', '#fff6de', 0.6); if (lit) { const q = [P(0.6, 0.62, 6.4), P(0.6, 0.24, 6.4), P(0.6, 0.24, 12), P(0.6, 0.62, 12)]; q.fill = '#ffdf9a'; lights.push(q); } for (let k = 0; k < 8; k++) poly([P(0.6, 0.64 - k * 0.053, 13), P(0.6, 0.587 - k * 0.053, 13), P(0.74, 0.587 - k * 0.053, 10.4), P(0.74, 0.64 - k * 0.053, 10.4)], k % 2 ? '#fbf6ea' : '#e0584a', 'rgba(40,20,10,0.3)', 0.2); for (let k = 0; k < 6; k++) poly([P(0.6, 0.7 - k * 0.095, 2.2), P(0.6, 0.605 - k * 0.095, 2.2), P(0.6, 0.65 - k * 0.095, 4.8)], k % 2 ? '#f2c94c' : '#e0584a', null);
    for (const [u, v] of [[0.6, 0.26], [0.58, 0.8]]) { const w = P(u, v); ctx.fillStyle = '#1e1f22'; ctx.beginPath(); ctx.ellipse(w[0] + 0.4, w[1] - 1.8, 1.5, 2, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#c9ced2'; ctx.beginPath(); ctx.ellipse(w[0] + 0.6, w[1] - 1.8, 0.7, 1, 0, 0, 7); ctx.fill(); } const s = P(0.4, 0.4, 15); signPosts(s[0], s[1], 3); SIGN.taco(s[0], s[1] - 3); parasol(P(0.88, 0.3), '#e0584a', '#f2c94c'); parasol(P(0.88, 0.7), '#35b0a0');
    ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(...P(0.95, 0.06)); ctx.lineTo(...P(0.95, 0.06, 16)); ctx.moveTo(...P(0.95, 0.95)); ctx.lineTo(...P(0.95, 0.95, 16)); ctx.stroke(); for (let k = 0; k < 11; k++) { const t = k / 11, z = 16 - Math.sin(t * Math.PI) * 3.4, v = 0.06 + t * 0.89; poly([P(0.95, v, z), P(0.95, v + 0.06, z), P(0.95, v + 0.03, z - 2.6)], ['#e0584a', '#f2c94c', '#35b0a0', '#fbf6ea'][k % 4], null); if (lit && k % 2) { const p = P(0.95, v, z); lights.push({ glow: true, x: p[0], y: p[1], r: 3, a: 0.9 }); } }
  },
  gelato(x, y, def, seed, lit) {   // an ice cream parlour in a round pastel pavilion
    const P = lotAtP(x, y), g = P(0.42, 0.42); paving(P, '#e8dcc8'); turned(g[0], g[1], 0, [[15.5, 0], [15.5, 1.6], [14.5, 1.8], [14.5, 14]], '#f7d9de', { smooth: false, ribs: 12, rib: '#ffffff' });
    if (!lod) for (let k = 0; k < 6; k++) { const a = 0.35 + k * 0.45, x0 = g[0] + Math.cos(a) * 14.3, y0 = g[1] + Math.sin(a) * 14.3 * HH / HW, a2 = a + 0.34, x1 = g[0] + Math.cos(a2) * 14.3, y1 = g[1] + Math.sin(a2) * 14.3 * HH / HW, q = [[x0, y0 - 2.4], [x1, y1 - 2.4], [x1, y1 - 10.4], [x0, y0 - 10.4]]; poly(q, '#9cc4d2', '#ffffff', 0.7); poly(lerpQuad(q, 0.1, 0.9, 0.05, 0.25), ['#f3a6b8', '#a9dcc0', '#f7e6b0'][k % 3], null); if (lit) { q.fill = '#ffe6b0'; lights.push(q); } }
    for (let k = 0; k < 20; k++) { const a = k * Math.PI / 10, b = a + Math.PI / 10, r = (t, R, z) => [g[0] + Math.cos(t) * R, g[1] + Math.sin(t) * R * HH / HW - z]; if (Math.sin(a + 0.15) > -0.5) poly([r(a, 14, 15), r(b, 14, 15), r(b, 18, 11.4), r(a, 18, 11.4)], k % 2 ? '#f08ca6' : '#fffaf2', 'rgba(120,60,70,0.3)', 0.2); } turned(g[0], g[1], 14, [[14.6, 0], [14.6, 1.6], [12.6, 4], [8, 7], [3, 8.4], [2.6, 9.4]], '#a9dcc0', { ribs: 10, rib: 'rgba(255,255,255,0.7)' }); SIGN.gelato(g[0], g[1] - 22.4); for (const [u, v] of [[0.9, 0.36], [0.86, 0.86], [0.36, 0.92]]) parasol(P(u, v), '#f08ca6', '#fffaf2');
  },
  coffee(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#8a5f3e', kind: 'timber', h: 20, f: 0.58, name: 'Koffie Kade', fascia: '#26302c', ink: '#f4e2c0', aw: ['#26302c', '#e9dcc0'], sign: 'cup', deck: 'sedum', terr: ['#6b4a2b', '#f4ead2'], goods: ['#7a4a26', '#e8d5a8', '#f4ead2'], trim: '#e9dcc0' }); },
  chicken(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#c8453a', kind: 'timber', h: 18, roof: 'pitch', tile: '#5f636b', slate: 1, chim: 0, name: 'Kip Kip Hoera', fascia: '#f2c230', ink: '#7a1a14', aw: ['#fbf6ea', '#c8202f'], sign: 'drum', trim: '#fbf6ea' }); },
  donuts(x, y, def, seed, lit) {   // the whole roof is the doughnut
    const P = lotAtP(x, y); paving(P, '#dccfe0'); const X = x - 2, Y = y - 2, f = 0.5; box(X, Y, f, 0, 14, '#a9d8e4'); wallTex(X, Y, f, 0, 14, 'panel', seed); for (const s of [onL, onR]) glazedFront(s, X, Y, f, 0.08, 0.92, 2.4, 10, '#e0668c', lit, ['#f29ab4', '#d2914a', '#ffffff', '#7a4a1e']); box(X, Y, f + 0.06, 14, 5, '#fff4f7'); nameBoard(onR, X, Y, f + 0.06, 0.02, 0.98, 14.4, 18.6, 'DONUT DISCO', null, '#d2487a', lit); nameBoard(onL, X, Y, f + 0.06, 0.02, 0.98, 14.4, 18.6, 'DONUT DISCO', null, '#b53a66', lit); SIGN.donut(X, Y - 20, 1.25); parasol(P(0.9, 0.5), '#e0668c'); leafTub(...P(0.5, 0.92), 1.6, '#ffffff');
  },
  hotdogs(x, y, def, seed, lit) {   // a little square with a hot dog cart
    const P = lotAtP(x, y); paving(P, '#c9c4b8'); smallTree(P(0.16, 0.16), 5.4, seed); smallTree(P(0.16, 0.84), 4.6, seed + 4, '#6a9a3e'); const c = P(0.5, 0.45); box(c[0], c[1], 0.2, 2.2, 7, '#dfe4e7'); wallTex(c[0], c[1], 0.2, 2.2, 7, 'panel', 1); for (const s of [onL, onR]) poly(faceQuad(s, c[0], c[1], 0.2, 0.06, 0.94, 3, 6.4), s === onL ? '#a81f28' : '#d8323a', null); nameBoard(onR, c[0], c[1], 0.2, 0.08, 0.92, 3.2, 6.2, 'HOTDOG', null, '#ffe08a', lit); for (const d of [-4, 4]) { ctx.fillStyle = '#26282c'; ctx.beginPath(); ctx.ellipse(c[0] + d, c[1] + 0.2, 1.7, 2.2, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#c9ced2'; ctx.beginPath(); ctx.ellipse(c[0] + d, c[1] + 0.2, 0.7, 1, 0, 0, 7); ctx.fill(); } box(c[0] - 2, c[1] - 1, 0.07, 9.2, 1.6, '#b9bec2');
    ctx.fillStyle = '#8f979d'; ctx.fillRect(c[0] - 0.4, c[1] - 22, 0.8, 13); hipRoof(c[0], c[1], 0.36, 20, 6, '#f2c230', 1, 0.02); SIGN.dog(c[0], c[1] - 24); parasol(P(0.86, 0.3), '#d8323a', '#f2c230'); bench(P(0.8, 0.8), -1); if (lit) lights.push({ glow: true, x: c[0], y: c[1] - 14, r: 14 });
  },
  falafel(x, y, def, seed, lit) {   // whitewashed walls, blue tiles and a small dome
    const v = venue(x, y, seed, lit, { wall: '#f4efe2', h: 19, f: 0.58, front: 'arch', name: 'Falafel Fee', fascia: '#1f5f8a', ink: '#ffffff', trim: '#4f9ab8', deck: 'tiles', terr: ['#1f5f8a', '#f4efe2'], corn: 0 }); turned(v.X, v.Y, v.h + 1, [[8, 0], [8, 2], [8.4, 2.4], [7.6, 6], [4.4, 9.6], [0.6, 11.4]], '#4f9ab8', { ribs: 10, rib: '#e9f4f8', rings: [2.2], ring: '#e2b23a' }); finialBall(v.X, v.Y - v.h - 12, 0.9, 3); if (!lod) for (const s of [onL, onR]) for (let k = 0; k < 14; k++) poly(faceQuad(s, v.X, v.Y, v.f, k / 14, (k + 0.5) / 14, 1.8, 3), k % 2 ? '#1f5f8a' : '#e2b23a', null);
  },
  // --- delis and food shops ---
  sandwich(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#b5654a', kind: 'brick', h: 32, f: 0.56, name: 'Broodje Bob', fascia: '#24503a', aw: ['#24503a', '#f4ead2'], sign: 'sandwich', goods: ['#d99a4e', '#6aa84f', '#d8453c'], blade: 1, blocks: 1 }); },
  bagelshop(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#d8c39a', kind: 'brick', h: 21, name: 'Bagel & Brie', fascia: '#2e4a78', aw: ['#2e4a78', '#f4ead2'], sign: 'bagel', terr: ['#2e4a78', '#f4ead2'], goods: ['#c98a42', '#e0a85c', '#f4ead2'] }); },
  cheeseshop(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#efe4c4', h: 20, roof: 'pitch', tile: '#a9483a', quoin: 1, name: 'Kaas & Charcuterie', fascia: '#7a2e2a', ink: '#ffe08a', aw: ['#e9b53c', '#fbf6ea'], sign: 'cheese', goods: ['#e9b53c', '#c8453a', '#f7d673'] }); },
  bakery(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#f0d9b4', h: 30, f: 0.58, quoin: 1, name: 'Bakkerij De Korst', fascia: '#6b3f22', ink: '#ffe6b0', aw: ['#c98a42', '#fff6e0'], sign: 'bread', goods: ['#d99a4e', '#a9682c', '#f4dcae'], blocks: 1 }); },
  butcher(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#eef0ee', kind: 'panel', h: 21, f: 0.58, name: 'Slagerij Van Os', fascia: '#a81f28', aw: ['#a81f28', '#ffffff'], sign: 'cow', goods: ['#c8453a', '#e8a0a0', '#a81f28'], plinth: '#a81f28' }); },
  // --- restaurants ---
  brasserie(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#e9dfc6', kind: 'stone', h: 42, f: 0.6, front: 'arch', quoin: 1, name: 'Brasserie Leopold', fascia: '#3a1f1a', ink: '#f2cf7a', aw: ['#7a1f28'], terr: ['#7a1f28', '#7a1f28'], blocks: 1, blade: 1, trim: '#fbf4e2' }); },
  trattoria(x, y, def, seed, lit) {
    const v = venue(x, y, seed, lit, { wall: '#dc9a62', h: 31, f: 0.58, roof: 'pitch', tile: '#b8573a', front: 'arch', name: 'Trattoria Lia', fascia: '#5a3a22', terr: ['#2f8a4a', '#fbf6ea'], trim: '#f7e6c4' }); if (lod) return; for (let k = 0; k < 46; k++) { const r = hash(seed + k * 7), u = 0.02 + (r % 40) / 170, z = 2 + (r >>> 6) % 27, p = onL(v.X, v.Y, v.f, u * (1 - z / 60)); ctx.fillStyle = ['#3f7a34', '#5f9a48', '#2f6128', '#c86aa0'][k % 9 === 0 ? 3 : k % 3]; ctx.beginPath(); ctx.arc(p[0], p[1] - z, 1.1, 0, 7); ctx.fill(); }
  },
  sushi(x, y, def, seed, lit) {
    const v = venue(x, y, seed, lit, { wall: '#efe6d4', kind: 'timber', h: 18, f: 0.56, roof: 'pagoda', tile: '#3d4350', name: 'Sushi Sora', fascia: '#7a1f28', trim: '#d9ab3e', pave: '#d8d6cc' }); const g = v.P(0.9, 0.5); ctx.strokeStyle = '#c8322c'; ctx.lineCap = 'round'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(...v.P(0.93, 0.68)); ctx.lineTo(...v.P(0.93, 0.68, 13)); ctx.moveTo(...v.P(0.93, 0.32)); ctx.lineTo(...v.P(0.93, 0.32, 13)); ctx.moveTo(...v.P(0.93, 0.7, 10.4)); ctx.lineTo(...v.P(0.93, 0.3, 10.4)); ctx.lineWidth = 1.6; ctx.moveTo(...v.P(0.93, 0.76, 13.4)); ctx.lineTo(...v.P(0.93, 0.24, 13.4)); ctx.stroke(); ctx.lineCap = 'butt'; smallTree(v.P(0.4, 0.93), 3.6, seed, '#f0a8c0');
  },
  seafood(x, y, def, seed, lit) {   // harbour restaurant on piles with a little lighthouse
    const v = venue(x, y, seed, lit, { wall: '#dfeaf0', kind: 'timber', h: 19, f: 0.58, roof: 'pitch', tile: '#2f5f7a', slate: 1, chim: 0, name: 'De Gouden Kreeft', fascia: '#1f3f5a', aw: ['#1f5f8a', '#ffffff'], terr: ['#1f5f8a', '#ffffff'], trim: '#ffffff' }); signPosts(v.X + 2, v.Y - 27, 5); SIGN.fish(v.X + 2, v.Y - 29, '#e0784a'); const p = v.P(0.14, 0.9); turned(p[0], p[1], 0, [[3, 0], [2.2, 16], [2.8, 16.4], [2.8, 17]], '#f7f4ec', { smooth: false, rings: [4, 5, 10, 11], ring: '#c8322c' }); turned(p[0], p[1], 17, [[1.6, 0], [1.6, 3], [2.1, 3.2], [0.2, 5.6]], '#f2d27a', { smooth: false }); if (lit) lights.push({ glow: true, x: p[0], y: p[1] - 18.5, r: 12 });
  },
  steakhouse(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#5f3a26', kind: 'timber', h: 20, f: 0.6, name: 'Grill Rodeo', fascia: '#1e1410', ink: '#ff9a4a', aw: ['#7a2e20', '#c9a06a'], sign: 'cow', trim: '#c9a06a', terr: ['#7a2e20', '#c9a06a'] }); const p = [v.X - 11, v.Y - 1]; turned(p[0], p[1], v.h, [[2.4, 0], [2, 10], [2.6, 10.4], [2.6, 11.4]], '#8f5a45', { smooth: false, rings: [4, 7] }); },
  tapas(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#e8b04a', h: 32, f: 0.56, front: 'arch', name: 'Bar Sol', fascia: '#8a2a22', terr: ['#c8322c', '#f2c230'], trim: '#fbf0d8', deck: 'tiles' }); if (!lod) for (const u of [0.08, 0.38, 0.68]) balcony(onR, v.X, v.Y, v.f, u, 0.24, 21.4, 0, '#1e1f22', seed + u * 10 | 0); },
  curry(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#c86a3a', h: 21, f: 0.58, front: 'arch', name: 'Masala Mahal', fascia: '#5a1f4a', ink: '#ffd24a', aw: ['#5a1f4a', '#f2b632'], trim: '#f7dfa8' }); for (const [d, e, s] of [[-11, 0, 0.5], [0, -1, 1], [11, 0, 0.5], [0, 5.4, 0.5]]) { turned(v.X + d, v.Y + e, v.h + 1, [[6 * s, 0], [6 * s, 2 * s], [7.4 * s, 5 * s], [6 * s, 8.6 * s], [2 * s, 12 * s], [0.4 * s, 15 * s]], '#f0d9a0', { ribs: 8, rib: '#c98a42', rings: [1.8 * s], ring: '#5a1f4a' }); finialBall(v.X + d, v.Y + e - v.h - 1 - 15 * s, 0.7 * s, 2.4 * s); } },
  rooftop(x, y, def, seed, lit) {   // a tall building with a restaurant under a glass pergola on top
    const f = 0.64, h = 58; box(x, y, f, 0, h, '#8a5a44'); wallTex(x, y, f, 0, h, 'brick', seed); ledge(x, y, f, 0, 2, '#7d776c'); glazedFront(onR, x, y, f, 0.06, 0.94, 0.8, 8.4, '#26302c', lit); nameBoard(onR, x, y, f, 0.06, 0.94, 10, 14, 'DAK 58', '#26302c', '#ffd98a', lit); for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) for (const s of [onL, onR]) { if (r === 0 && s === onR) continue; const u = 0.07 + c * 0.235, z = 7 + r * 10; (s === onR ? winR : winL)(x, y, f, 0, u, 0.16, z, 6.4, lit && hash(seed + r * 7 + c + (s === onR ? 9 : 0)) % 3 === 0); trim(s, x, y, f, u, 0.16, z, 6.4, 'arch', '#8a5a44'); }
    cornice(x, y, f + 0.01, h - 1, '#e2d3b8'); const R = lotAtP(x, y - h), D = (u, v, z = 0) => R(0.5 + (u - 0.5) * f, 0.5 + (v - 0.5) * f, z); slab(D, 0, 0, 1, 1, '#b98f62'); for (let k = 1; k < 10; k++) lines(D, [[k / 10, 0], [k / 10, 1]], 'rgba(60,34,12,0.35)', 0.25); box(...D(0.24, 0.3), 0.2, 0, 8, '#e9e4d8'); poly(faceQuad(onR, ...D(0.24, 0.3), 0.2, 0.1, 0.9, 1.6, 6.4), '#5f7d8c', '#26302c', 0.5); parasol(D(0.75, 0.25), '#e0784a'); parasol(D(0.35, 0.82), '#e0784a'); parasol(D(0.78, 0.72), '#3fa77c'); for (const [u, v] of [[0.08, 0.95], [0.95, 0.95], [0.95, 0.06]]) leafTub(...D(u, v), 1.6); ctx.strokeStyle = 'rgba(210,235,245,0.9)'; ctx.lineWidth = 0.4; for (const [a, b] of [[[0, 1], [1, 1]], [[1, 1], [1, 0]]]) { poly([D(...a), D(...b), D(...b, 3.6), D(...a, 3.6)], 'rgba(190,222,236,0.35)', 'rgba(230,242,248,0.9)', 0.4); }
    for (let k = 0; k <= 8; k++) { const t = k / 8, p = D(t, 1, 10 - Math.sin(t * Math.PI) * 2.4), q = D(1, 1 - t, 10 - Math.sin(t * Math.PI) * 2.4); for (const e of [p, q]) { ctx.fillStyle = '#fff2c0'; ctx.beginPath(); ctx.arc(e[0], e[1], 0.5, 0, 7); ctx.fill(); if (lit) lights.push({ glow: true, x: e[0], y: e[1], r: 3.4, a: 0.9 }); } }
  },
  // --- gyms ---
  fitness(x, y, def, seed, lit) {   // glass box with runners' treadmills behind the window
    const f = 0.7, h = 27, P = lotAtP(x, y); paving(P, '#c4c6c4'); box(x, y, f, 0, h, '#2f343a'); wallTex(x, y, f, 0, h, 'panel', seed); for (const s of [onL, onR]) for (const z of [1, 12]) { const n = 4; for (let c = 0; c < n; c++) { const q = faceQuad(s, x, y, f, 0.06 + c * 0.22, 0.27 + c * 0.22, z, z + 9.4); poly(q, s === onL ? '#5a7686' : '#86a6b6', '#e4e8ea', 0.35); if (!lod && !(z === 1 && c === 3)) { const a = lerp(q[0], q[1], 0.5), hh = a[1] - 0.6; ctx.strokeStyle = '#2b2d31'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(a[0] - 2.2, hh); ctx.lineTo(a[0] + 1.8, hh); ctx.lineTo(a[0] + 2.2, hh - 3.6); ctx.stroke(); ctx.strokeStyle = ['#e0584a', '#3fa77c', '#f2c230', '#5bb8e0'][(c + z) % 4]; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(a[0] - 0.4, hh - 2.6); ctx.lineTo(a[0], hh - 5); ctx.stroke(); ctx.strokeStyle = '#3a2f28'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(a[0] - 0.4, hh - 2.6); ctx.lineTo(a[0] - 1.6, hh - 0.6); ctx.moveTo(a[0] - 0.4, hh - 2.6); ctx.lineTo(a[0] + 1, hh - 0.6); ctx.stroke(); ctx.fillStyle = '#d9a880'; ctx.beginPath(); ctx.arc(a[0] + 0.2, hh - 6, 0.8, 0, 7); ctx.fill(); } if (lit) { q.fill = 'rgba(225,240,255,0.7)'; lights.push(q); } } }
    for (const s of [onL, onR]) poly(faceQuad(s, x, y, f, 0, 1, h - 5, h - 0.6), s === onL ? '#b8d432' : '#d2ee4a', null); nameBoard(onR, x, y, f, 0.04, 0.96, h - 5, h - 0.6, 'FITFABRIEK', null, '#1e1f22', lit); box(x, y, f + 0.02, h, 1.6, '#3f454c'); roofDeck(x, y, f + 0.02, h + 1.6, 'gravel', seed); signPosts(x, y - h - 1, 4); SIGN.bell(x, y - h - 3); frontDoor(onR, x, y, f, 0.74, 0.15, 7.6, '#1e1f22', lit);
  },
  boxing(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#7f4636', kind: 'brick', h: 23, f: 0.66, name: 'BOKSCLUB NOORD', fascia: '#1e1f22', ink: '#f4f2ec', sign: 'glove', goods: ['#a81f28', '#2e4a78'], plinth: '#4a4640' }); if (!lod) { const q = faceQuad(onL, v.X, v.Y, v.f, 0.1, 0.9, 13.6, 21); poly(q, '#c8322c', null); poly(lerpQuad(q, 0, 1, 0.42, 0.58), '#f4f2ec', null); } },
  climbing(x, y, def, seed, lit) {   // a tall faceted hall with the climbing wall outside
    const f = 0.68, h = 40, P = lotAtP(x, y); paving(P, '#c9c4b8'); box(x, y, f, 0, h, '#8e979e'); wallTex(x, y, f, 0, h, 'corr', seed); const N = [[0.02, 0], [0.98, 0], [0.98, 1], [0.02, 1]], F = (u, v) => { const p = onR(x, y, f, u); return [p[0], p[1] - 1 - v * (h - 7)]; }; const M = [[0.02, 0], [0.4, 0], [0.98, 0], [0.25, 0.4], [0.7, 0.34], [0.02, 0.7], [0.5, 0.72], [0.98, 0.62], [0.02, 1], [0.6, 1], [0.98, 1]].map((p) => F(...p)); [[0, 1, 3], [0, 3, 5], [1, 4, 3], [1, 2, 4], [2, 7, 4], [3, 4, 6], [3, 6, 5], [4, 7, 6], [5, 6, 8], [6, 9, 8], [6, 7, 9], [7, 10, 9]].forEach((t, i) => poly(t.map((k) => M[k]), ['#d9c3a0', '#c9ae86', '#e4d2b4', '#b89a70'][i % 4], 'rgba(70,50,28,0.4)', 0.3));
    for (let k = 0; k < 60; k++) { const r = hash(seed + k * 23), p = F(0.05 + (r % 90) / 100, 0.03 + ((r >>> 8) % 94) / 100); ctx.fillStyle = ['#e0584a', '#3fa77c', '#f2c230', '#2f6fb0', '#8a4fa8'][k % 5]; ctx.beginPath(); ctx.ellipse(p[0], p[1], 0.9, 0.7, k, 0, 7); ctx.fill(); } for (const [u, v, c] of [[0.3, 0.55, '#e0584a'], [0.68, 0.28, '#2f6fb0']]) { const p = F(u, v), t = F(u, 1); ctx.strokeStyle = '#f4f2ec'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(...t); ctx.lineTo(...p); ctx.stroke(); ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - 2.4); ctx.stroke(); ctx.strokeStyle = '#3a2f28'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] - 1.6, p[1] + 2); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + 1.4, p[1] + 1.4); ctx.moveTo(p[0], p[1] - 2.2); ctx.lineTo(p[0] + 1.8, p[1] - 4.2); ctx.moveTo(p[0], p[1] - 2.2); ctx.lineTo(p[0] - 1.6, p[1] - 3.6); ctx.stroke(); ctx.fillStyle = '#d9a880'; ctx.beginPath(); ctx.arc(p[0], p[1] - 3.4, 0.8, 0, 7); ctx.fill(); }
    nameBoard(onR, x, y, f, 0.02, 0.98, h - 5.4, h - 0.6, 'KLIMHAL ZUID', '#23303a', '#f2c230', lit); for (let c = 0; c < 3; c++) { const q = faceQuad(onL, x, y, f, 0.1 + c * 0.29, 0.32 + c * 0.29, 14, h - 6); windowPoly(q, lit); } glazedFront(onL, x, y, f, 0.2, 0.8, 1, 9, '#23303a', lit); box(x, y, f + 0.02, h, 1.4, '#23303a'); roofDeck(x, y, f + 0.02, h + 1.4, 'felt', seed);
  },
  yoga(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#e4dccb', kind: 'timber', h: 19, f: 0.56, name: 'Studio Lotus', fascia: '#5f7a5a', ink: '#ffffff', deck: 'sedum', trim: '#b98f62', goods: ['#8a6fa8', '#5bb8a6', '#e0a0b0'], pave: '#b9c99a' }); for (const [u, w, c] of [[0.9, 0.3, '#8a6fa8'], [0.9, 0.52, '#5bb8a6'], [0.9, 0.74, '#e0a0b0']]) slab(v.P, u - 0.07, w - 0.04, u + 0.07, w + 0.04, c); smallTree(v.P(0.4, 0.92), 3.8, seed); },
  // --- places to play and rest ---
  playground(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#8fbf6a'); slab(P, 0.1, 0.1, 0.9, 0.9, '#d98a5a'); ringOn(P, 0.68, 0.7, 0.16, null, 0, '#4fa8c0'); ringOn(P, 0.3, 0.7, 0.14, 'rgba(120,96,50,0.7)', 1, '#ecd9a0'); mesh(P, [0.03, 0.97], [0.03, 0.03], 5); mesh(P, [0.03, 0.03], [0.97, 0.03], 5);
    const c = P(0.32, 0.3); for (const [a, b] of [[-4, 0], [4, 0], [0, 2], [0, -2]]) { ctx.fillStyle = '#7a5230'; ctx.fillRect(c[0] + a - 0.4, c[1] + b - 17, 0.8, 17); } poly([[c[0] - 4.4, c[1] - 8], [c[0], c[1] - 10.2], [c[0] + 4.4, c[1] - 8], [c[0], c[1] - 5.8]], '#c98a52', 'rgba(60,34,12,0.7)', 0.4); hipRoof(c[0], c[1], 0.19, 16, 6, '#c8322c', 1, 0.01);
    ctx.lineCap = 'round'; for (const [k, w] of [['#a8761a', 3.4], ['#f2c230', 2.6], ['#fbe08a', 0.8]]) { ctx.strokeStyle = k; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(c[0] + 3.4, c[1] - 7.6); ctx.quadraticCurveTo(c[0] + 10, c[1] - 3, c[0] + 15, c[1] + 3.4); ctx.stroke(); } ctx.lineCap = 'butt'; ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.5; ctx.beginPath(); for (const d of [0, 1.8]) { ctx.moveTo(c[0] - 6 + d, c[1] + 4 + d * 0.5); ctx.lineTo(c[0] - 3 + d, c[1] - 7 + d * 0.5); } for (let k = 0; k < 5; k++) { ctx.moveTo(c[0] - 5.6 + k * 0.6, c[1] + 2.4 - k * 2.2); ctx.lineTo(c[0] - 3.8 + k * 0.6, c[1] + 3.3 - k * 2.2); } ctx.stroke();
    const A = P(0.86, 0.44), B = P(0.86, 0.12), top = 13; ctx.strokeStyle = '#2f6fb0'; ctx.lineWidth = 0.9; ctx.beginPath(); for (const e of [A, B]) { ctx.moveTo(e[0] - 2.4, e[1] + 1); ctx.lineTo(e[0], e[1] - top); ctx.lineTo(e[0] + 2.4, e[1] + 1.4); } ctx.moveTo(A[0], A[1] - top); ctx.lineTo(B[0], B[1] - top); ctx.stroke(); for (const [t, d] of [[0.33, -1.6], [0.7, 1.4]]) { const s = lerp(A, B, t); ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.35; ctx.beginPath(); for (const o of [-1, 1]) { ctx.moveTo(s[0] + o, s[1] - top - o * 0.4); ctx.lineTo(s[0] + o + d, s[1] - 3 - o * 0.4); } ctx.stroke(); ctx.fillStyle = '#c8322c'; ctx.fillRect(s[0] - 1.5 + d, s[1] - 3.2, 3, 0.9); }
    const s = P(0.68, 0.7); ctx.strokeStyle = '#3fa77c'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(s[0], s[1]); ctx.quadraticCurveTo(s[0] + 1, s[1] - 2, s[0], s[1] - 3); ctx.stroke(); ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.ellipse(s[0], s[1] - 4.6, 3.6, 2, -0.1, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(s[0] + 3.4, s[1] - 7, 1.6, 0, 7); ctx.fill(); ctx.fillStyle = '#e0784a'; ctx.fillRect(s[0] + 4.6, s[1] - 7, 1.4, 0.7); const q = P(0.3, 0.7); poly([[q[0] - 1.4, q[1]], [q[0] + 1.4, q[1]], [q[0] + 1, q[1] - 2.6], [q[0] - 1, q[1] - 2.6]], '#d2b872', null); ctx.fillStyle = '#d8323a'; ctx.fillRect(q[0] + 2.4, q[1] - 1, 1.6, 1.4); bench(P(0.5, 0.94)); smallTree(P(0.06, 0.5), 4.6, seed); smallTree(P(0.94, 0.92), 3.6, seed + 3, '#6a9a3e');
  },
  court(x, y, def, seed, lit) {   // basketball court
    const P = lotAtP(x, y), W = 'rgba(255,255,255,0.95)'; slab(P, 0.03, 0.03, 0.97, 0.97, '#4f7f9a'); slab(P, 0.12, 0.09, 0.88, 0.91, ['#c8643c', '#3f8a6a', '#a8526a'][seed % 3]); lines(P, [[0.12, 0.09], [0.88, 0.09], [0.88, 0.91], [0.12, 0.91]], W, 0.6, true); lines(P, [[0.12, 0.5], [0.88, 0.5]], W); ringOn(P, 0.5, 0.5, 0.09, W); mesh(P, [0.03, 0.97], [0.03, 0.03], 9); mesh(P, [0.03, 0.03], [0.97, 0.03], 9);
    for (const [v, s] of [[0.09, 1], [0.91, -1]]) { slab(P, 0.38, v, 0.62, v + 0.2 * s, 'rgba(40,60,90,0.45)', W); ctx.strokeStyle = W; ctx.lineWidth = 0.5; ctx.beginPath(); for (let k = 0; k <= 16; k++) { const a = k / 16 * Math.PI, q = P(0.5 + Math.cos(a) * 0.3, v + Math.sin(a) * 0.32 * s); ctx[k ? 'lineTo' : 'moveTo'](...q); } ctx.stroke(); const b = P(0.5, v - 0.03 * s); ctx.fillStyle = '#4a4e54'; ctx.fillRect(b[0] - 0.4, b[1] - 13, 0.8, 13); const t = P(0.5, v + 0.03 * s, 11.4); poly([[t[0] - 3, t[1] - 1.5], [t[0] + 3, t[1] + 1.5], [t[0] + 3, t[1] - 3], [t[0] - 3, t[1] - 6]], '#f7f8f8', '#c8322c', 0.5); const r = P(0.5, v + 0.075 * s, 11); ctx.strokeStyle = '#e0584a'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.ellipse(r[0], r[1], 1.7, 0.9, 0, 0, 7); ctx.stroke(); ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 0.25; ctx.beginPath(); for (let k = -2; k < 3; k++) { ctx.moveTo(r[0] + k * 0.8, r[1] + 0.4); ctx.lineTo(r[0] + k * 0.5, r[1] + 3); } ctx.stroke(); }
    const m = P(0.06, 0.06); ctx.fillStyle = '#59636b'; ctx.fillRect(m[0] - 0.4, m[1] - 24, 0.8, 24); ctx.fillStyle = '#e8eef0'; ctx.fillRect(m[0] - 2.4, m[1] - 26, 4.8, 2); if (lit) lights.push({ glow: true, x: m[0], y: m[1] - 25, r: 15, a: 0.7 }); bench(P(0.94, 0.4), -1, '#c9a06a');
  },
  tennis(x, y, def, seed, lit) {
    const P = lotAtP(x, y), W = 'rgba(255,255,255,0.95)'; slab(P, 0.03, 0.03, 0.97, 0.97, '#4f8a5a'); slab(P, 0.18, 0.08, 0.82, 0.92, '#c8683c'); lines(P, [[0.2, 0.1], [0.8, 0.1], [0.8, 0.9], [0.2, 0.9]], W, 0.6, true); for (const u of [0.28, 0.72]) lines(P, [[u, 0.1], [u, 0.9]], W, 0.5); for (const v of [0.3, 0.7]) lines(P, [[0.28, v], [0.72, v]], W, 0.5); lines(P, [[0.5, 0.3], [0.5, 0.7]], W, 0.5); mesh(P, [0.03, 0.97], [0.03, 0.03], 8, '#2f5f45'); mesh(P, [0.03, 0.03], [0.97, 0.03], 8, '#2f5f45');
    poly([P(0.16, 0.5), P(0.84, 0.5), P(0.84, 0.5, 4), P(0.16, 0.5, 4)], 'rgba(30,40,36,0.35)', '#ffffff', 0.5); if (!lod) { ctx.strokeStyle = 'rgba(20,28,24,0.6)'; ctx.lineWidth = 0.18; ctx.beginPath(); for (let k = 0; k < 26; k++) { ctx.moveTo(...P(0.16 + k * 0.026, 0.5)); ctx.lineTo(...P(0.16 + k * 0.026, 0.5, 4)); } ctx.stroke(); } const s = P(0.9, 0.5); ctx.strokeStyle = '#f4f2ec'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(s[0] - 2, s[1]); ctx.lineTo(s[0], s[1] - 8); ctx.lineTo(s[0] + 2, s[1]); ctx.moveTo(s[0] - 1, s[1] - 4); ctx.lineTo(s[0] + 1, s[1] - 4); ctx.stroke(); ctx.fillStyle = '#2f6fb0'; ctx.fillRect(s[0] - 1.6, s[1] - 9, 3.2, 1.2); bench(P(0.93, 0.8), -1, '#f4f2ec');
  },
  skatepark(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#b9b8b2'); for (let k = 1; k < 5; k++) { lines(P, [[k / 5, 0.03], [k / 5, 0.97]], 'rgba(60,60,56,0.22)', 0.3); lines(P, [[0.03, k / 5], [0.97, k / 5]], 'rgba(60,60,56,0.22)', 0.3); }
    const n = 8; for (let k = 0; k < n; k++) { const z = (t) => 9 * Math.pow(1 - t, 2.2), a = k / n, b = (k + 1) / n; poly([P(0.06 + a * 0.22, 0.06, z(a)), P(0.06 + a * 0.22, 0.94, z(a)), P(0.06 + b * 0.22, 0.94, z(b)), P(0.06 + b * 0.22, 0.06, z(b))], shade('#d2d0c8', 0.14 - k * 0.03), null); } ctx.beginPath(); const e = []; for (let k = 0; k <= 8; k++) e.push(P(0.06 + k / 8 * 0.22, 0.94, 9 * Math.pow(1 - k / 8, 2.2))); poly([P(0.06, 0.94), ...e], '#9a5a8a', 'rgba(30,30,30,0.5)', 0.3); lines((u, v) => P(u, v, 9), [[0.06, 0.06], [0.06, 0.94]], '#6f7a80', 0.8); if (!lod) { ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(...P(0.1, 0.94, 3), 1, 0, 7); ctx.fill(); }
    const bc = P(0.64, 0.42); for (let k = 0; k < 6; k++) { ctx.fillStyle = ['#6f6e68', '#8a8982', '#9c9b94', '#aeada6', '#bdbcb5', '#c9c8c1'][k]; ctx.beginPath(); ctx.ellipse(bc[0], bc[1] + k * 0.45, 13 - k * 1.7, 6.6 - k * 0.9, 0, 0, 7); ctx.fill(); } ctx.strokeStyle = '#7fc4d8'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.ellipse(bc[0], bc[1], 13, 6.6, 0, 0, 7); ctx.stroke();
    const g = P(0.56, 0.86); box(g[0], g[1], 0.13, 0, 2.6, '#c9c7bf'); poly(faceQuad(onL, g[0], g[1], 0.13, 0.05, 0.95, 0.4, 2.2), '#e0584a', null); poly(faceQuad(onR, g[0], g[1], 0.13, 0.05, 0.95, 0.4, 2.2), '#3fb6a8', null); ctx.strokeStyle = '#59636b'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(...P(0.78, 0.94)); ctx.lineTo(...P(0.78, 0.94, 3)); ctx.lineTo(...P(0.94, 0.78, 3)); ctx.lineTo(...P(0.94, 0.78)); ctx.stroke(); const s = P(0.4, 0.62, 1.4); ctx.fillStyle = '#8b5a2b'; ctx.fillRect(s[0] - 2, s[1], 4, 0.6); ctx.strokeStyle = '#2e4a78'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(s[0] - 0.9, s[1]); ctx.lineTo(s[0], s[1] - 2.4); ctx.lineTo(s[0] + 0.9, s[1]); ctx.stroke(); ctx.strokeStyle = '#f2c230'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(s[0], s[1] - 2.4); ctx.lineTo(s[0] + 0.3, s[1] - 5); ctx.stroke(); ctx.fillStyle = '#c8322c'; ctx.beginPath(); ctx.arc(s[0] + 0.4, s[1] - 6.2, 1, 0, 7); ctx.fill();
  },
  pool(x, y, def, seed, lit) {   // open-air swimming pool with lanes, slide and changing cabins
    const P = lotAtP(x, y); paving(P, '#e6dcc8', 10); slab(P, 0.26, 0.12, 0.72, 0.9, '#f4f6f6', 'rgba(60,70,80,0.6)'); slab(P, 0.285, 0.14, 0.695, 0.88, '#3fa8cc', null, -0.8); slab(P, 0.285, 0.14, 0.695, 0.5, 'rgba(20,90,140,0.25)', null, -0.8); for (let l = 1; l < 5; l++) for (let k = 0; k < 14; k++) lines((u, v) => P(u, v, -0.6), [[0.285 + l * 0.082, 0.15 + k * 0.052], [0.285 + l * 0.082, 0.17 + k * 0.052]], (k + l) % 2 ? '#e0584a' : '#ffffff', 0.8); if (!lod) { ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 0.35; ctx.beginPath(); for (let k = 0; k < 18; k++) { const r = hash(seed + k * 11), p = P(0.3 + (r % 37) / 100, 0.16 + ((r >>> 7) % 70) / 100, -0.7); ctx.moveTo(p[0] - 1.5, p[1]); ctx.quadraticCurveTo(p[0], p[1] - 0.7, p[0] + 1.5, p[1]); } ctx.stroke(); }
    if (lit) { const q = [P(0.285, 0.14), P(0.695, 0.14), P(0.695, 0.88), P(0.285, 0.88)]; q.fill = 'rgba(90,220,255,0.45)'; lights.push(q); } for (let k = 0; k < 5; k++) { const c = P(0.12, 0.14 + k * 0.16); box(c[0], c[1], 0.13, 0, 9, ['#e0584a', '#f7f4ec', '#2f6fb0', '#f2c94c', '#3fa77c'][k]); wallTex(c[0], c[1], 0.13, 0, 9, 'timber', k); poly(faceQuad(onR, c[0], c[1], 0.13, 0.25, 0.75, 0.4, 7), '#fbf6ea', 'rgba(40,30,20,0.6)', 0.3); hipRoof(c[0], c[1], 0.15, 9, 3, '#7a5a3a', 1, 0.01); }
    const s = P(0.52, 0.08); ctx.strokeStyle = '#8f979d'; ctx.lineWidth = 0.6; ctx.beginPath(); for (const d of [-2, 2]) { ctx.moveTo(s[0] + d, s[1]); ctx.lineTo(s[0] + d, s[1] - 13); } for (let z = 2; z < 13; z += 2) { ctx.moveTo(s[0] - 2, s[1] - z); ctx.lineTo(s[0] + 2, s[1] - z); } ctx.stroke(); ctx.lineCap = 'round'; for (const [c, w] of [['#b8621a', 3.8], ['#f29a3c', 3], ['#ffd08a', 0.9]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(s[0], s[1] - 13); ctx.bezierCurveTo(s[0] + 12, s[1] - 10, s[0] - 14, s[1] - 2, s[0] - 4, s[1] + 5); ctx.stroke(); } ctx.lineCap = 'butt'; parasol(P(0.86, 0.26), '#2f6fb0'); parasol(P(0.86, 0.76), '#f2c230'); for (const v of [0.42, 0.54, 0.64]) { slab((a, b) => P(a, b, 1), 0.8, v, 0.93, v + 0.045, ['#fbf6ea', '#e0584a', '#5bb8e0'][v * 10 % 3 | 0]); }
  },
  dogpark(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#86b85a'); for (let k = 0; k < 60; k++) { const r = hash(seed + k * 17), p = P(0.06 + (r % 88) / 100, 0.06 + ((r >>> 8) % 88) / 100); ctx.fillStyle = k % 3 ? 'rgba(60,110,40,0.35)' : 'rgba(200,220,130,0.5)'; ctx.fillRect(p[0], p[1] - 0.8, 0.4, 0.9); } poly([P(0.4, 0.97), P(0.56, 0.97), P(0.62, 0.6), P(0.97, 0.5), P(0.97, 0.38), P(0.5, 0.48)], '#d9c39a', null); mesh(P, [0.03, 0.97], [0.03, 0.03], 5, '#6b4a2b'); mesh(P, [0.03, 0.03], [0.97, 0.03], 5, '#6b4a2b'); smallTree(P(0.2, 0.2), 5.6, seed); smallTree(P(0.84, 0.16), 4.4, seed + 5, '#6a9a3e');
    poly([P(0.4, 0.3), P(0.56, 0.3, 6), P(0.56, 0.4, 6), P(0.4, 0.4)], '#f2c230', 'rgba(60,40,10,0.6)', 0.35); poly([P(0.56, 0.3, 6), P(0.72, 0.3), P(0.72, 0.4), P(0.56, 0.4, 6)], '#2f6fb0', 'rgba(20,30,60,0.6)', 0.35); for (let k = 0; k < 3; k++) { const h = P(0.78, 0.6 + k * 0.12); ctx.strokeStyle = ['#e0584a', '#ffffff', '#e0584a'][k]; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(h[0] - 3, h[1] - 1.5); ctx.lineTo(h[0] - 3, h[1] - 6.5); ctx.moveTo(h[0] + 3, h[1] + 1.5); ctx.lineTo(h[0] + 3, h[1] - 3.5); ctx.moveTo(h[0] - 3, h[1] - 4.8); ctx.lineTo(h[0] + 3, h[1] - 1.8); ctx.stroke(); }
    const t = P(0.22, 0.72); ctx.fillStyle = '#c8483a'; ctx.beginPath(); ctx.ellipse(t[0], t[1] - 2.6, 5, 3, 0.45, Math.PI, 0); ctx.fill(); ctx.fillStyle = '#3a1a14'; ctx.beginPath(); ctx.ellipse(t[0] + 4, t[1] - 0.8, 1.6, 2.2, 0, 0, 7); ctx.fill(); const dog = (p, c, s) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(p[0], p[1] - 2.4, 2.3, 1.1, 0, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(p[0] + 2.2 * s, p[1] - 3.8, 1.1, 0, 7); ctx.fill(); for (const d of [-1.6, -0.8, 0.9, 1.6]) ctx.fillRect(p[0] + d, p[1] - 2, 0.5, 2); ctx.strokeStyle = c; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(p[0] - 2 * s, p[1] - 3); ctx.quadraticCurveTo(p[0] - 3.6 * s, p[1] - 4, p[0] - 3.2 * s, p[1] - 5.4); ctx.stroke(); }; dog(P(0.5, 0.66), '#8b5a2b', 1); dog(P(0.36, 0.52), '#3a3028', -1); dog(P(0.62, 0.8), '#efe6d4', 1); ctx.fillStyle = '#e0584a'; ctx.beginPath(); ctx.arc(...P(0.58, 0.64, 1), 0.7, 0, 7); ctx.fill(); bench(P(0.9, 0.52), -1);
  },
  picnic(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#7fb858'); for (let k = 0; k < 6; k++) poly([P(0.03 + k * 0.157, 0.03), P(0.11 + k * 0.157, 0.03), P(0.11 + k * 0.157, 0.97), P(0.03 + k * 0.157, 0.97)], 'rgba(255,255,220,0.08)', null); for (let k = 0; k < 40; k++) { const r = hash(seed + k * 29), p = P(0.06 + (r % 88) / 100, 0.06 + ((r >>> 8) % 88) / 100); ctx.fillStyle = ['#ffffff', '#f2c94c', '#f3a6b8'][k % 3]; ctx.beginPath(); ctx.arc(p[0], p[1], 0.4, 0, 7); ctx.fill(); } smallTree(P(0.16, 0.18), 6.4, seed); smallTree(P(0.8, 0.12), 5.2, seed + 2, '#5f9a48');
    for (const [u, v, a, b] of [[0.42, 0.42, '#d8323a', '#ffffff'], [0.74, 0.7, '#2f6fb0', '#ffffff']]) { for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) slab(P, u - 0.12 + i * 0.048, v - 0.12 + j * 0.048, u - 0.072 + i * 0.048, v - 0.072 + j * 0.048, (i + j) % 2 ? a : b, null); const p = P(u, v); box(p[0] + 1, p[1] - 0.6, 0.05, 0, 1.8, '#b98a5a'); ctx.fillStyle = '#e0a83c'; ctx.beginPath(); ctx.ellipse(p[0] - 2.4, p[1], 1.2, 0.6, 0, 0, 7); ctx.fill(); for (const [d, c] of [[-4.6, '#5bb8a6'], [4.4, '#e0784a']]) { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(p[0] + d, p[1] - 1.6, 1.3, 1.9, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#d9a880'; ctx.beginPath(); ctx.arc(p[0] + d, p[1] - 4, 0.95, 0, 7); ctx.fill(); ctx.fillStyle = '#4a2f22'; ctx.beginPath(); ctx.arc(p[0] + d, p[1] - 4.3, 0.95, Math.PI, 0); ctx.fill(); } }
    const t = P(0.24, 0.76); for (const [dx, dy, z] of [[-2.4, 1.2, 1.8], [0, 0, 3.4], [2.4, -1.2, 1.8]]) poly([[t[0] + dx - 4, t[1] + dy - 2 - z], [t[0] + dx + 4, t[1] + dy + 2 - z], [t[0] + dx + 5.4, t[1] + dy + 1.3 - z], [t[0] + dx - 2.6, t[1] + dy - 2.7 - z]], '#b98a5a', 'rgba(50,30,10,0.6)', 0.3); const b = P(0.92, 0.42); turned(b[0], b[1], 0, [[1.2, 0], [1.2, 3], [2, 3.6], [2, 4.6]], '#4a4e54', { smooth: false });
  },
  stage(x, y, def, seed, lit) {   // open-air stage with a shell, spotlights and benches
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#7fb858'); slab(P, 0.36, 0.08, 0.95, 0.92, '#d2c3a4'); const C = P(0.2, 0.5), n = 9; for (let k = 0; k < n; k++) { const u = 0.08 + k * 0.03, H = 24 - (n - k) * 1.1, pts = []; for (let j = 0; j <= 12; j++) { const a = j / 12 * Math.PI; pts.push(P(u, 0.5 - Math.cos(a) * 0.4, Math.sin(a) * H)); } poly(pts, k === n - 1 ? '#fbf4e6' : k % 2 ? '#e9dcc4' : '#d8c6a4', 'rgba(70,50,30,0.55)', 0.35); } const pts = []; for (let j = 0; j <= 12; j++) { const a = j / 12 * Math.PI; pts.push(P(0.32, 0.5 - Math.cos(a) * 0.34, Math.sin(a) * 19.4)); } poly(pts, '#7a3040', 'rgba(40,10,16,0.7)', 0.4); for (let k = 1; k < 7; k++) { const a = k / 7 * Math.PI; ctx.strokeStyle = 'rgba(255,200,190,0.25)'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(...P(0.32, 0.5)); ctx.lineTo(...P(0.32, 0.5 - Math.cos(a) * 0.34, Math.sin(a) * 19.4)); ctx.stroke(); }
    poly([P(0.32, 0.88, 2.4), P(0.32, 0.12, 2.4), P(0.5, 0.16, 2.4), P(0.5, 0.84, 2.4)], '#b98f62', 'rgba(60,34,12,0.6)', 0.35); poly([P(0.5, 0.84, 2.4), P(0.5, 0.16, 2.4), P(0.5, 0.16), P(0.5, 0.84)], '#8a6238', 'rgba(60,34,12,0.6)', 0.35); for (const [v, c] of [[0.34, '#2f6fb0'], [0.5, '#c8322c'], [0.66, '#26302c']]) { const p = P(0.42, v, 2.4); ctx.fillStyle = '#26282c'; ctx.fillRect(p[0] - 1, p[1] - 2.4, 0.8, 2.4); ctx.fillRect(p[0] + 0.2, p[1] - 2.4, 0.8, 2.4); ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(p[0], p[1] - 3.8, 1.3, 1.9, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#d9a880'; ctx.beginPath(); ctx.arc(p[0], p[1] - 6.4, 1, 0, 7); ctx.fill(); ctx.strokeStyle = '#c98235'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(p[0] - 1.8, p[1] - 3); ctx.lineTo(p[0] + 2, p[1] - 4.4); ctx.stroke(); }
    for (let r = 0; r < 3; r++) for (const v of [0.3, 0.7]) { const p = P(0.63 + r * 0.12, v); poly([P(0.61 + r * 0.12, v + 0.15, 2), P(0.61 + r * 0.12, v - 0.15, 2), P(0.65 + r * 0.12, v - 0.15, 2), P(0.65 + r * 0.12, v + 0.15, 2)], '#a9784a', 'rgba(50,30,10,0.6)', 0.3); for (let k = 0; k < 3; k++) if (hash(seed + r * 5 + k + v * 10) % 3) { const q = P(0.63 + r * 0.12, v - 0.1 + k * 0.1, 2); ctx.fillStyle = ['#e0584a', '#f2c230', '#5bb8a6', '#8a6fa8'][(r + k) % 4]; ctx.beginPath(); ctx.ellipse(q[0], q[1] - 1.6, 1, 1.6, 0, 0, 7); ctx.fill(); ctx.fillStyle = ['#4a2f22', '#c9a06a', '#26282c'][k]; ctx.beginPath(); ctx.arc(q[0], q[1] - 3.8, 0.9, 0, 7); ctx.fill(); } } if (lit) for (const v of [0.3, 0.5, 0.7]) { const p = P(0.42, v, 10); lights.push({ glow: true, x: p[0], y: p[1], r: 12, col: v === 0.5 ? '255,220,160' : '255,150,190', a: 0.8 }); }
  },
  minigolf(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#c9b48a'); for (const [u0, v0, u1, v1] of [[0.1, 0.1, 0.26, 0.86], [0.26, 0.1, 0.5, 0.26], [0.42, 0.4, 0.9, 0.54], [0.76, 0.54, 0.9, 0.9], [0.4, 0.7, 0.64, 0.86]]) slab(P, u0, v0, u1, v1, '#3f9a5a', '#f4ead2'); for (const [u, v, c] of [[0.44, 0.18, '#e0584a'], [0.83, 0.84, '#f2c230'], [0.46, 0.78, '#2f6fb0']]) { const p = P(u, v); ctx.fillStyle = '#1e1f22'; ctx.beginPath(); ctx.ellipse(p[0], p[1], 0.9, 0.45, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#f4f2ec'; ctx.fillRect(p[0] - 0.2, p[1] - 8, 0.4, 8); poly([[p[0], p[1] - 8], [p[0] + 3.4, p[1] - 6.8], [p[0], p[1] - 5.6]], c, null); }
    const m = P(0.18, 0.46); turned(m[0], m[1], 0, [[3.6, 0], [2.6, 11], [3, 11.4], [0.3, 15]], '#f4efe2', { smooth: false, rings: [4, 8], ring: '#c8322c' }); ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 0.7; const h = [m[0] + 2, m[1] - 10]; for (let k = 0; k < 4; k++) { const a = 0.4 + k * Math.PI / 2, q = [h[0] + Math.cos(a) * 7.4, h[1] + Math.sin(a) * 7.4]; ctx.beginPath(); ctx.moveTo(...h); ctx.lineTo(...q); ctx.stroke(); poly([lerp(h, q, 0.25), q, [q[0] - Math.sin(a) * 1.7, q[1] + Math.cos(a) * 1.7], [lerp(h, q, 0.25)[0] - Math.sin(a) * 1.7, lerp(h, q, 0.25)[1] + Math.cos(a) * 1.7]], 'rgba(255,250,235,0.9)', 'rgba(90,60,30,0.6)', 0.25); } const c = P(0.66, 0.47); poly([[c[0] - 5, c[1] - 2.5], [c[0] - 5, c[1] - 7], [c[0], c[1] - 9], [c[0] + 5, c[1] - 2], [c[0] + 5, c[1] + 2.5], [c[0] + 2, c[1] + 1], [c[0], c[1] - 4], [c[0] - 2, c[1] - 1]], '#a8784a', 'rgba(50,30,10,0.7)', 0.4); smallTree(P(0.68, 0.14), 4.4, seed); smallTree(P(0.3, 0.92), 3.4, seed + 1, '#6a9a3e'); parasol(P(0.94, 0.3), '#e0584a');
  },
  pitch(x, y, def, seed, lit) {   // football ground on two by two lots, with a small stand
    const P = lotAtP(x, y), W = 'rgba(255,255,255,0.92)'; slab(P, 0.02, 0.02, 0.98, 0.98, '#6fa84a'); for (let k = 0; k < 10; k++) slab(P, 0.2, 0.06 + k * 0.088, 0.9, 0.06 + (k + 1) * 0.088, k % 2 ? '#5f9e42' : '#74b350', null); lines(P, [[0.2, 0.06], [0.9, 0.06], [0.9, 0.94], [0.2, 0.94]], W, 0.4, true); lines(P, [[0.2, 0.5], [0.9, 0.5]], W, 0.4); ringOn(P, 0.55, 0.5, 0.085, W, 0.4); for (const [v, s] of [[0.06, 1], [0.94, -1]]) { lines(P, [[0.37, v], [0.37, v + 0.13 * s], [0.73, v + 0.13 * s], [0.73, v]], W, 0.4); lines(P, [[0.46, v], [0.46, v + 0.05 * s], [0.64, v + 0.05 * s], [0.64, v]], W, 0.4); const g = [P(0.5, v), P(0.6, v), P(0.6, v, 3), P(0.5, v, 3)]; poly(g, 'rgba(255,255,255,0.3)', null); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(...g[0]); ctx.lineTo(...g[3]); ctx.lineTo(...g[2]); ctx.lineTo(...g[1]); ctx.stroke(); }
    for (let r = 4; r >= 0; r--) { const u = 0.05 + (4 - r) * 0.024, z = 1.2 + r * 1.2; poly([P(u, 0.84, z), P(u, 0.16, z), P(u + 0.024, 0.16, z), P(u + 0.024, 0.84, z)], '#b9b4aa', null); poly([P(u + 0.024, 0.84, z), P(u + 0.024, 0.16, z), P(u + 0.024, 0.16, z - 1.2), P(u + 0.024, 0.84, z - 1.2)], '#8f8a80', null); for (let k = 0; k < 32; k++) { const p = P(u + 0.012, 0.18 + k * 0.0206, z); ctx.fillStyle = hash(seed + r * 40 + k) % 3 ? ['#c8322c', '#f4f2ec', '#c8322c', '#2e4a78'][hash(r + k * 3) % 4] : '#a81f28'; ctx.fillRect(p[0] - 0.35, p[1] - 1, 0.7, 1); } } poly([P(0.03, 0.86, 13), P(0.03, 0.14, 13), P(0.19, 0.14, 11), P(0.19, 0.86, 11)], '#d9dee2', INK, 0.4); if (!lod) for (let k = 1; k < 12; k++) { ctx.strokeStyle = 'rgba(60,70,80,0.35)'; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.moveTo(...P(0.03, 0.14 + k * 0.06, 13)); ctx.lineTo(...P(0.19, 0.14 + k * 0.06, 11)); ctx.stroke(); } for (const v of [0.16, 0.5, 0.84]) { ctx.strokeStyle = '#59636b'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(...P(0.05, v)); ctx.lineTo(...P(0.05, v, 13)); ctx.stroke(); }
    for (const [u, v] of [[0.05, 0.05], [0.95, 0.04], [0.05, 0.96]]) { const m = P(u, v); ctx.fillStyle = '#59636b'; ctx.fillRect(m[0] - 0.3, m[1] - 24, 0.6, 24); ctx.fillStyle = '#eef2f4'; ctx.fillRect(m[0] - 2, m[1] - 26.4, 4, 2.4); ctx.strokeStyle = '#59636b'; ctx.lineWidth = 0.2; ctx.strokeRect(m[0] - 2, m[1] - 26.4, 4, 2.4); if (lit) lights.push({ glow: true, x: m[0], y: m[1] - 25, r: 9, col: '235,240,225', a: 0.6 }); } for (let k = 0; k < 14; k++) { const r = hash(seed + k * 37), p = P(0.25 + (r % 60) / 100, 0.12 + ((r >>> 8) % 76) / 100); ctx.fillStyle = k % 2 ? '#c8322c' : '#2e4a78'; ctx.fillRect(p[0] - 0.35, p[1] - 1.7, 0.7, 1); ctx.fillStyle = '#d9a880'; ctx.beginPath(); ctx.arc(p[0], p[1] - 2.1, 0.35, 0, 7); ctx.fill(); }
  },
  // --- public buildings ---
  school(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.02, 0.02, 0.98, 0.98, '#b9b4a8'); const wing = (u, v, f, h, c) => { const [X, Y] = P(u, v); const B = box(X, Y, f, 0, h, c); wallTex(X, Y, f, 0, h, 'brick', seed); ledge(X, Y, f, 0, 1.2, '#8f8a80'); return [X, Y, B]; }, C = '#b5654a'; const [X, Y, B] = wing(0.32, 0.32, 0.5, 21, C);
    for (let r = 0; r < 2; r++) for (const s of [onL, onR]) for (let c = 0; c < 5; c++) { const u = 0.05 + c * 0.19; if (r === 0 && s === onR && c === 2) continue; (s === onR ? winR : winL)(X, Y, 0.5, 0, u, 0.13, 2.8 + r * 9.4, 5.6, lit && (c + r) % 3 === 0); trim(s, X, Y, 0.5, u, 0.13, 2.8 + r * 9.4, 5.6, 'stone', '#e6dcc6'); } ledge(X, Y, 0.5, 10.6, 0.6, '#e6dcc6'); pitchedRoof(B, 11, '#a9483a', 'tile', C, seed); frontDoor(onR, X, Y, 0.5, 0.43, 0.14, 6, '#2e4a78', lit); nameBoard(onR, X, Y, 0.5, 0.2, 0.8, 21.4, 24.4, 'BASISSCHOOL', null, '#fbf6ea', lit); const t = P(0.32, 0.32); box(t[0], t[1], 0.09, 28, 8, '#f4ead2'); hipRoof(t[0], t[1], 0.12, 36, 6, '#5f636b', 1, 0.01); ctx.fillStyle = '#ffffff'; for (const s of [onL, onR]) { const q = s(t[0], t[1], 0.09, 0.5); ctx.beginPath(); ctx.ellipse(q[0], q[1] - 32.4, 1, 1.2, 0, 0, 7); ctx.fill(); ctx.strokeStyle = '#26282c'; ctx.lineWidth = 0.25; ctx.stroke(); ctx.beginPath(); ctx.moveTo(q[0], q[1] - 33.2); ctx.lineTo(q[0], q[1] - 32.4); ctx.lineTo(q[0] + 0.6, q[1] - 32); ctx.stroke(); }
    const [A, D] = P(0.82, 0.24); box(A, D, 0.24, 0, 9, '#f2c94c'); wallTex(A, D, 0.24, 0, 9, 'panel', seed); roofDeck(A, D, 0.24, 9, 'sedum', seed); glazedFront(onR, A, D, 0.24, 0.08, 0.92, 0.6, 6.4, '#ffffff', lit); glazedFront(onL, A, D, 0.24, 0.08, 0.92, 0.6, 6.4, '#ffffff', lit); const col = ['#e0584a', '#f2c230', '#3fa77c', '#2f6fb0']; for (let k = 0; k < 7; k++) slab(P, 0.14 + (k % 2 ? 0.04 : 0), 0.66 + k * 0.034, 0.2 + (k % 2 ? 0.02 : 0), 0.694 + k * 0.034, col[k % 4]); ringOn(P, 0.55, 0.8, 0.09, '#ffffff', 0.4); ringOn(P, 0.55, 0.8, 0.045, '#f2c230', 0.5); for (let k = 0; k < 13; k++) { const r = hash(seed + k * 19), p = P(0.28 + (r % 62) / 100, 0.66 + ((r >>> 8) % 26) / 100); ctx.fillStyle = col[k % 4]; ctx.fillRect(p[0] - 0.45, p[1] - 1.7, 0.9, 1.3); ctx.fillStyle = '#4a2f22'; ctx.fillRect(p[0] - 0.35, p[1] - 0.5, 0.7, 0.5); ctx.fillStyle = k % 3 ? '#d9a880' : '#8a5a3a'; ctx.beginPath(); ctx.arc(p[0], p[1] - 2.2, 0.5, 0, 7); ctx.fill(); } smallTree(P(0.92, 0.6), 3.2, seed); smallTree(P(0.08, 0.92), 3, seed + 3, '#6a9a3e'); smallTree(P(0.93, 0.93), 2.8, seed + 5); mesh(P, [0.98, 0.98], [0.98, 0.5], 2.4, '#2e4a78'); mesh(P, [0.02, 0.98], [0.98, 0.98], 2.4, '#2e4a78');
  },
  firestation(x, y, def, seed, lit) {
    const f = 0.7, h = 22, C = '#b8402f', X = x - 2, Y = y - 1; paving(lotAtP(x, y), '#b9b8b2'); const t = [X - 9, Y - 6]; box(t[0], t[1], 0.22, 0, 52, C); wallTex(t[0], t[1], 0.22, 0, 52, 'brick', 4); for (const s of [onL, onR]) for (const z of [28, 38]) archWin(s, t[0], t[1], 0.22, 0.3, 0.4, z, 6, false, 'round', '#efe4cc'); cornice(t[0], t[1], 0.24, 50, '#efe4cc'); hipRoof(t[0], t[1], 0.27, 52, 8, '#5f636b', 1, 0.01);
    box(X, Y, f, 0, h, C); wallTex(X, Y, f, 0, h, 'brick', seed); quoins(X, Y, f, 0, h, '#efe4cc'); for (const u of [0.08, 0.53]) { poly(faceQuad(onR, X, Y, f, u, u + 0.39, 0, 12), '#efe4cc', 'rgba(50,40,30,0.5)', 0.3); const q = faceQuad(onR, X, Y, f, u + 0.03, u + 0.36, 0, 10.8); poly(q, u < 0.3 ? '#2b2320' : '#d8453c', 'rgba(20,14,10,0.7)', 0.3); if (u < 0.3) { poly(lerpQuad(q, 0.12, 0.88, 0.06, 0.8), '#d8202c', 'rgba(40,0,0,0.7)', 0.3); poly(lerpQuad(q, 0.18, 0.82, 0.46, 0.72), '#9fc3d6', '#26282c', 0.3); poly(lerpQuad(q, 0.12, 0.88, 0.28, 0.34), '#f4f2ec', null); poly(lerpQuad(q, 0.16, 0.3, 0.12, 0.22), '#fff0b0', null); poly(lerpQuad(q, 0.7, 0.84, 0.12, 0.22), '#fff0b0', null); poly(lerpQuad(q, 0.3, 0.7, 0.8, 0.87), '#4a8aff', null); if (lit) lights.push({ glow: true, x: q[0][0] + 4, y: q[0][1] - 9, r: 8, col: '90,150,255', a: 0.9 }); } else { for (let r = 1; r < 5; r++) for (let c = 0; c < 3; c++) if (r > 2) poly(lerpQuad(q, 0.08 + c * 0.3, 0.32 + c * 0.3, r * 0.19, r * 0.19 + 0.14), '#9fc3d6', '#7a1a14', 0.25); for (let r = 1; r < 5; r++) { ctx.strokeStyle = 'rgba(60,10,8,0.5)'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(...lerp(q[0], q[3], r / 5)); ctx.lineTo(...lerp(q[1], q[2], r / 5)); ctx.stroke(); } } }
    for (const u of [0.1, 0.4, 0.7]) for (const z of [4, 13.6]) { winL(X, Y, f, 0, u, 0.18, z, 5.6, lit && z > 9); trim(onL, X, Y, f, u, 0.18, z, 5.6, 'stone', '#d2c6ac'); } nameBoard(onR, X, Y, f, 0.05, 0.95, 14.6, 19.4, 'BRANDWEER', '#efe4cc', '#a81f28', lit); box(X, Y, f + 0.02, h, 1.7, '#efe4cc'); roofDeck(X, Y, f + 0.02, h + 1.7, 'felt', seed);
  },
  postoffice(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#d8c6a0', kind: 'stone', h: 32, f: 0.66, front: 'arch', quoin: 1, name: 'POSTKANTOOR', fascia: '#c8202f', trim: '#f4ead2', blocks: 1 }); const p = v.P(0.94, 0.7); turned(p[0], p[1], 0, [[2, 0], [2, 1], [1.7, 1.2], [1.7, 7.4], [2.1, 7.8], [1.4, 9]], '#d8202c', { smooth: false }); ctx.fillStyle = '#1e1f22'; ctx.fillRect(p[0] - 1, p[1] - 6.4, 2, 0.6); poly([[p[0] - 1, p[1] - 5], [p[0] + 1, p[1] - 5], [p[0] + 1, p[1] - 3.4], [p[0] - 1, p[1] - 3.4]], '#ffffff', null); const s = [v.X, v.Y - v.h - 4]; poly([[s[0] - 6, s[1]], [s[0] + 6, s[1]], [s[0] + 6, s[1] - 8], [s[0] - 6, s[1] - 8]], '#fbf6ea', '#c8202f', 0.7); ctx.strokeStyle = '#c8202f'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(s[0] - 6, s[1] - 8); ctx.lineTo(s[0], s[1] - 3.4); ctx.lineTo(s[0] + 6, s[1] - 8); ctx.stroke(); },
  townhall(x, y, def, seed, lit) {   // renaissance front with a stepped centre, flags and a belfry
    const f = 0.72, h = 32, C = '#dccba6', T = '#f4ead2'; const b = [x - 2, y - 5]; const B = box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'stone', seed); ledge(x, y, f, 0, 2.4, '#9a917e'); for (const s of [onL, onR]) { for (let c = 0; c < 5; c++) { const u = 0.04 + c * 0.195; if (!(s === onR && c === 2)) archWin(s, x, y, f, u, 0.13, 3, 8, lit && c % 2 === 0, 'round', s === onR ? T : shade(T, -0.12)); for (const z of [14.6, 23.6]) { (s === onR ? winR : winL)(x, y, f, 0, u, 0.13, z, 6, lit && (c + z | 0) % 3 === 0); trim(s, x, y, f, u, 0.13, z, 6, 'stone', s === onR ? T : shade(T, -0.12)); } if (c < 4 && !lod) for (const z of [13, 22]) poly(faceQuad(s, x, y, f, u + 0.148, u + 0.178, z, z + 8.4), s === onR ? '#fbf4e2' : '#cfc2a4', 'rgba(70,56,36,0.4)', 0.2); } } ledge(x, y, f, 12.2, 0.9, T); ledge(x, y, f, 21.4, 0.8, T);
    cornice(x, y, f + 0.01, h - 1.6, T); const R = pitchedRoof(B, 13, '#5a6470', 'slate', C, seed); for (const u of [0.25, 0.55, 0.85]) dormer(R.at(u, 0.24), 2.2, 3.6, T, '#4a525c', lit && u > 0.5); turned(b[0], b[1], h + 8, [[5, 0], [5, 12], [5.8, 12.6], [5.8, 13.4], [4.4, 14], [5.2, 17], [4, 20.4], [1.8, 22], [1.8, 26], [2.4, 26.4], [0.3, 33]], '#cdbb94', { ribs: 8, rib: 'rgba(255,248,226,0.7)', rings: [1, 12.8], ring: '#f4ead2' }); if (!lod) { drumArches(b[0], b[1], h + 10, 5, 7, 5, '#f4ead2', lit); finialBall(b[0], b[1] - h - 41, 0.8, 4); } stepped(B, 15, C); archWin(onR, x, y, f, 0.42, 0.16, h + 2, 6, lit, 'round', T); frontDoor(onR, x, y, f, 0.43, 0.14, 8, '#5a2a22', lit); stoop(onR, x, y, f, 0.36, 0.64, 3, 0.8, '#cfc3a6'); const o = faceOut(onR); for (const [u, c] of [[0.24, ['#1e1f22', '#f2c94c', '#d8323a']], [0.5, ['#2f4fa8', '#2f4fa8', '#2f4fa8']], [0.76, ['#f2c94c', '#f2c94c', '#1e1f22']]]) { const p = onR(x, y, f, u), q = [p[0] + o[0] * 2.6, p[1] + o[1] * 2.6 - 18]; ctx.strokeStyle = '#d8d2c4'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(p[0], p[1] - 13); ctx.lineTo(...q); ctx.stroke(); c.forEach((k, i) => poly([[q[0] - 2.4 + i * 1.5, q[1] + 1.4 - i * 0.9], [q[0] - 0.9 + i * 1.5, q[1] + 0.5 - i * 0.9], [q[0] - 0.9 + i * 1.5, q[1] + 6 - i * 0.6], [q[0] - 2.4 + i * 1.5, q[1] + 6.6 - i * 0.6]], k, null)); }
  },
  supermarket(x, y, def, seed, lit) {   // big store with its own car park, on two by two lots
    const P = lotAtP(x, y); slab(P, 0.02, 0.02, 0.98, 0.98, '#75777a'); const [X, Y] = P(0.32, 0.4), f = 0.56, h = 14; box(X, Y, f, 0, h, '#e9e6de'); wallTex(X, Y, f, 0, h, 'panel', seed); glazedFront(onR, X, Y, f, 0.04, 0.96, 0.8, 7.4, '#2f6b3a', lit, ['#e0584a', '#f2c230', '#6aa84f', '#5bb8e0']); for (const s of [onL, onR]) poly(faceQuad(s, X, Y, f, 0, 1, 9, 13), s === onL ? '#2a6a38' : '#3a8a4a', null); nameBoard(onR, X, Y, f, 0.1, 0.9, 9, 13, 'SUPERMARKT KNAL', null, '#ffffff', lit); for (const u of [0.1, 0.4, 0.7]) { const q = faceQuad(onL, X, Y, f, u, u + 0.2, 1.6, 7.6); poly(q, ['#f7d673', '#c8e2b0', '#f3c0b0'][u * 10 % 3 | 0], '#ffffff', 0.4); const p = lerp(q[0], q[2], 0.5); ctx.fillStyle = ['#d8323a', '#3f8a3a', '#e0784a'][u * 10 % 3 | 0]; ctx.beginPath(); ctx.ellipse(p[0], p[1], 1.8, 2, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#4f8a3c'; ctx.fillRect(p[0], p[1] - 2.8, 0.6, 1.2); } box(X, Y, f + 0.012, h, 1, '#cfcbc0'); roofDeck(X, Y, f + 0.012, h + 1, 'gravel', seed); for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { const q = [X - 8 + i * 6 + j * 3, Y - h - 3 + i * 3 - j * 2.4 + 2]; poly([[q[0] - 2.4, q[1]], [q[0], q[1] - 1.5], [q[0] + 2.4, q[1]], [q[0], q[1] + 1.4]], '#24457c', '#c9d2da', 0.3); }
    for (let k = 0; k < 9; k++) lines(P, [[0.74, 0.12 + k * 0.09], [0.88, 0.12 + k * 0.09]], 'rgba(255,255,255,0.85)', 0.35); ['#c8322c', '#f4f2ec', '#2e4a78', '#8f979d', '#3fa77c', '#1e1f22'].forEach((c, k) => { const v = 0.165 + [0, 1, 3, 4, 6, 7][k] * 0.09; parkedCar(P, 0.81, v, c, 1, 0.5); }); for (let k = 0; k < 4; k++) lines(P, [[0.3 + k * 0.1, 0.82], [0.3 + k * 0.1, 0.94]], 'rgba(255,255,255,0.85)', 0.35); smallTree(P(0.1, 0.92), 2.8, seed + 2); smallTree(P(0.93, 0.07), 2.8, seed + 4); const t = P(0.92, 0.95); ctx.fillStyle = '#59636b'; ctx.fillRect(t[0] - 0.4, t[1] - 13, 0.8, 13); poly([[t[0] - 2.4, t[1] - 13], [t[0] + 2.4, t[1] - 13], [t[0] + 2.4, t[1] - 18], [t[0] - 2.4, t[1] - 18]], '#3a8a4a', '#ffffff', 0.5); ctx.fillStyle = '#ffffff'; ctx.font = '800 4px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('K', t[0], t[1] - 15.4);
  },
  hotel(x, y, def, seed, lit) {
    const f = 0.64, h = 74, C = '#efe2c6', T = '#fffaf0'; box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'render', seed); for (const s of [onL, onR]) poly(faceQuad(s, x, y, f, 0, 1, 0, 11), s === onL ? '#8f7a5a' : '#b39c74', null); wallTex(x, y, f, 0, 11, 'stone', seed); ledge(x, y, f, 11, 1.2, T); quoins(x, y, f, 12, h, T); for (let r = 0; r < 6; r++) for (let c = 0; c < 4; c++) for (const s of [onL, onR]) { const u = 0.1 + c * 0.215, z = 14.4 + r * 9.6; (s === onR ? winR : winL)(x, y, f, 0, u, 0.13, z, 6.4, lit && hash(seed + r * 9 + c * 5 + (s === onR ? 3 : 0)) % 2); trim(s, x, y, f, u, 0.13, z, 6.4, 'stone', s === onR ? T : shade(T, -0.12)); if (!lod) awning(s, x, y, f, u - 0.01, u + 0.14, z + 7, ['#2e4a78'], 1.6, 0.8); if (r % 2 === 0 && s === onR) balcony(s, x, y, f, u - 0.02, 0.17, z - 0.8, 0, '#26282c', r + c); }
    for (const u of [0.06, 0.74]) archWin(onR, x, y, f, u, 0.18, 1.4, 7, lit, 'round', T); for (let c = 0; c < 4; c++) archWin(onL, x, y, f, 0.07 + c * 0.23, 0.16, 1.4, 7, lit, 'round', '#cfc2a4'); frontDoor(onR, x, y, f, 0.42, 0.16, 7, '#5a2a22', lit); const o = faceOut(onR), a = onR(x, y, f, 0.32), b = onR(x, y, f, 0.68), t = (p, z) => [p[0] + o[0] * 3.4, p[1] + o[1] * 3.4 - z]; poly([[a[0], a[1]], [b[0], b[1]], t(b, 0), t(a, 0)], '#a81f28', null); poly([[a[0], a[1] - 10], [b[0], b[1] - 10], t(b, 9.4), t(a, 9.4)], '#7a1f28', '#e8c96a', 0.5); poly([t(a, 9.4), t(b, 9.4), t(b, 7.6), t(a, 7.6)], '#a81f28', '#e8c96a', 0.4); for (const p of [a, b]) { ctx.fillStyle = '#d9ab3e'; ctx.fillRect(t(p, 0)[0] - 0.35, t(p, 7.6)[1], 0.7, 7.6); }
    cornice(x, y, f + 0.015, h - 1.6, T); box(x, y, f + 0.03, h, 2, T); roofDeck(x, y, f + 0.03, h + 2, 'tiles', seed); nameBoard(onR, x, y, f * 0.86, 0.02, 0.98, h + 3, h + 11, 'HOTEL ASTRID', null, '#c8202f', lit, '900'); ctx.strokeStyle = '#4a4e54'; ctx.lineWidth = 0.4; ctx.beginPath(); for (let k = 0; k <= 6; k++) { const p = onR(x, y, f * 0.86, k / 6); ctx.moveTo(p[0], p[1] - h - 1); ctx.lineTo(p[0], p[1] - h - 4); } ctx.stroke(); for (const [u, v] of [[0.35, 0.3], [0.3, 0.68]]) { const p = lotAtP(x, y - h - 1)(u, v); leafTub(...p, 1.6); }
  },
  cinema(x, y, def, seed, lit) {
    const f = 0.7, h = 30, C = '#e6d2b0'; paving(lotAtP(x, y), '#b9b4aa'); box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'render', seed); for (const s of [onL, onR]) for (let c = 0; c < 7; c++) poly(faceQuad(s, x, y, f, 0.04 + c * 0.14, 0.1 + c * 0.14, 14, h - 2), s === onL ? 'rgba(140,60,50,0.55)' : 'rgba(200,80,64,0.65)', null); glazedFront(onR, x, y, f, 0.08, 0.92, 0.8, 8, '#5a1f28', lit, ['#f2c94c', '#f4ead2']); for (let k = 0; k < 4; k++) { const q = faceQuad(onL, x, y, f, 0.08 + k * 0.23, 0.24 + k * 0.23, 2.4, 10.4); poly(q, '#d9ab3e', 'rgba(40,30,10,0.6)', 0.3); const i = lerpQuad(q, 0.09, 0.91, 0.06, 0.94); poly(i, ['#2e4a78', '#7a1f28', '#26302c', '#e0784a'][k], null); poly(lerpQuad(i, 0.2, 0.8, 0.35, 0.75), ['#f2c94c', '#f4ead2', '#5bb8a6', '#26282c'][k], null); poly(lerpQuad(i, 0.15, 0.85, 0.1, 0.2), '#fbf6ea', null); if (lit) lights.push({ glow: true, x: (q[0][0] + q[1][0]) / 2, y: q[0][1] - 4, r: 6, a: 0.5 }); }
    const o = faceOut(onR), at = (u, k, z) => { const p = onR(x, y, f, u); return [p[0] + o[0] * k, p[1] + o[1] * k - z]; }; poly([at(0.02, 0, 13.6), at(0.98, 0, 13.6), at(0.98, 3.4, 13.6), at(0.02, 3.4, 13.6)], '#c8202f', INK, 0.3); const m = [at(0.02, 3.4, 9), at(0.98, 3.4, 9), at(0.98, 3.4, 13.6), at(0.02, 3.4, 13.6)]; poly(m, '#fffaf0', '#c8202f', 0.7); poly([at(0.02, 0, 9), at(0.02, 3.4, 9), at(0.02, 3.4, 13.6), at(0.02, 0, 13.6)], '#a81f28', INK, 0.3); if (!lod) { ctx.fillStyle = '#26282c'; for (const [r, n] of [[0.62, 9], [0.22, 7]]) for (let k = 0; k < n; k++) if (k !== 4) poly(lerpQuad(m, 0.08 + k * 0.095, 0.14 + k * 0.095, r, r + 0.22), '#26282c', null); } if (lit) { m.fill = '#fff0c8'; lights.push(m); } for (let k = 0; k <= 12; k++) { const p = at(0.02 + k * 0.08, 3.6, 8.6); ctx.fillStyle = '#ffe08a'; ctx.beginPath(); ctx.arc(...p, 0.5, 0, 7); ctx.fill(); if (lit) lights.push({ glow: true, x: p[0], y: p[1], r: 2.4, a: 1 }); }
    box(x, y, f + 0.02, h, 1.8, '#7a1f28'); roofDeck(x, y, f + 0.02, h + 1.8, 'gravel', seed); const n = at(0.12, 1.6, 15); poly([[n[0] - 2.8, n[1]], [n[0] + 2.8, n[1] - 1.4], [n[0] + 2.8, n[1] - 33], [n[0], n[1] - 36], [n[0] - 2.8, n[1] - 31.6]], '#7a1f28', '#f2c94c', 0.7); ctx.fillStyle = '#ffe08a'; ctx.font = '900 4.8px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; [...'CINEMA'].forEach((c, k) => ctx.fillText(c, n[0], n[1] - 28.4 + k * 4.8)); if (lit) for (const z of [8, 18, 28]) lights.push({ glow: true, x: n[0], y: n[1] - z, r: 10, col: '255,120,90', a: 0.6 });
  },
  theatre(x, y, def, seed, lit) {   // neoclassical theatre with a colonnade and a green dome
    const f = 0.7, h = 30, C = '#ece0c4', T = '#fbf4e2'; paving(lotAtP(x, y), '#cfc5b2'); box(x, y, f, 0, h, C); wallTex(x, y, f, 0, h, 'stone', seed); ledge(x, y, f, 0, 3, '#b9ac90'); for (let c = 0; c < 4; c++) { archWin(onL, x, y, f, 0.07 + c * 0.235, 0.15, 5, 9, lit && c % 2, 'round', '#cfc2a4'); winL(x, y, f, 0, 0.07 + c * 0.235, 0.15, 19, 5.6, lit && !(c % 2)); trim(onL, x, y, f, 0.07 + c * 0.235, 0.15, 19, 5.6, 'stone', '#cfc2a4'); } for (let c = 0; c < 5; c++) { archWin(onR, x, y, f, 0.06 + c * 0.185, 0.13, 3.4, 8.4, lit, 'round', T); if (!lod) poly(faceQuad(onR, x, y, f, 0.06 + c * 0.185, 0.19 + c * 0.185, 15.6, 23), lit ? '#6d5a40' : '#5f7d8c', T, 0.5); } ledge(x, y, f, 13.4, 1, T); stoop(onR, x, y, f, 0.02, 0.98, 3, 0.9, '#d8ccb0'); const o = faceOut(onR); for (let c = 0; c < 6; c++) { const q = onR(x, y, f, 0.03 + c * 0.188); turned(q[0] + o[0] * 0.8, q[1] + o[1] * 0.8, 14.4, [[1.2, 0], [0.9, 0.8], [0.8, 8.4], [1.3, 9.2], [1.3, 9.8]], T, { smooth: false }); }
    cornice(x, y, f + 0.015, h - 3, T); { const E = (u, k, z) => { const p = onR(x, y, f, u); return [p[0] + o[0] * k, p[1] + o[1] * k - z]; }; poly([E(-0.01, 0, 28.6), E(1.01, 0, 28.6), E(1.01, 1.6, 28.6), E(-0.01, 1.6, 28.6)], '#fffaf0', INK, 0.3); poly([E(-0.01, 0, 24.2), E(-0.01, 1.6, 24.2), E(-0.01, 1.6, 28.6), E(-0.01, 0, 28.6)], shade(T, -0.2), INK, 0.3); poly([E(-0.01, 1.6, 24.2), E(1.01, 1.6, 24.2), E(1.01, 1.6, 28.6), E(-0.01, 1.6, 28.6)], T, INK, 0.35); nameBoard(onR, x + o[0] * 1.6, y + o[1] * 1.6, f, 0.06, 0.94, 24.4, 28.4, 'SCHOUWBURG', null, '#8a5a24', lit); } box(x, y, f + 0.03, h, 1.8, T); roofDeck(x, y, f + 0.03, h + 1.8, 'gravel', seed); turned(x, y - 1, h, [[13, 0], [13, 5], [13.8, 5.4], [13.8, 6.2], [12.4, 7], [10.8, 11], [7, 15], [3, 16.8], [2.6, 17], [2.6, 20.4], [3.2, 20.8], [0.4, 24]], '#6fa892', { ribs: 12, rib: 'rgba(220,244,232,0.6)', rings: [5.8, 20.6], ring: T }); if (!lod) drumArches(x, y - 1, h + 0.6, 13, 4, 9, T, lit); 
  },
  museum(x, y, def, seed, lit) {   // modern museum: three shifted concrete volumes and a banner
    const P = lotAtP(x, y); paving(P, '#cdc9c0', 6); const V = (u, v, f, z, h, c, k = 'concrete') => { const [X, Y] = P(u, v); box(X, Y, f, z, h, c); wallTex(X, Y, f, z, h, k, seed + z); return [X, Y]; }; const [a, b] = V(0.42, 0.46, 0.6, 0, 11, '#5f6a70', 'panel'); for (const s of [onL, onR]) glazedFront(s, a, b, 0.6, 0.04, 0.96, 0.6, 9.4, '#26302c', lit, ['#c8322c', '#f2c94c', '#2f6fb0']); const [c, d] = V(0.5, 0.42, 0.7, 11, 12, '#e6e2d8'); const q = faceQuad(onL, c, d, 0.7, 0.1, 0.62, 13.6, 19.6); windowPoly(q, lit); nameBoard(onR, c, d, 0.7, 0.34, 0.96, 13.6, 18.6, 'MUSEUM', null, '#2b2d31', lit, '900'); poly(faceQuad(onR, c, d, 0.7, 0.05, 0.28, 11.6, 22.4), '#e0483c', 'rgba(60,10,8,0.5)', 0.3); const e = onR(c, d, 0.7, 0.165); ctx.fillStyle = '#fbf6ea'; ctx.beginPath(); ctx.arc(e[0], e[1] - 17, 2, 0, 7); ctx.fill(); ctx.fillStyle = '#26282c'; ctx.beginPath(); ctx.arc(e[0] + 0.6, e[1] - 17, 1, 0, 7); ctx.fill(); roofDeck(c, d, 0.7, 23, 'gravel', seed); const [g, h] = V(0.4, 0.4, 0.4, 22.4, 11, '#d6a44e', 'corr'); const w = faceQuad(onR, g, h, 0.4, 0.2, 0.8, 25, 31); windowPoly(w, lit); roofDeck(g, h, 0.4, 33.4, 'sedum', seed); const s = P(0.93, 0.62); ctx.lineCap = 'round'; for (const [k, l] of [['#8a1a14', 2.6], ['#d8323a', 1.8], ['#ff8a7a', 0.5]]) { ctx.strokeStyle = k; ctx.lineWidth = l; ctx.beginPath(); ctx.moveTo(s[0] - 3, s[1] + 0.6); ctx.bezierCurveTo(s[0] - 8, s[1] - 16, s[0] + 8, s[1] - 16, s[0] + 1, s[1] - 7); ctx.quadraticCurveTo(s[0] - 2, s[1] - 3, s[0] + 4, s[1]); ctx.stroke(); } ctx.lineCap = 'butt';
  },
  petrol(x, y, def, seed, lit) {
    const P = lotAtP(x, y); slab(P, 0.02, 0.02, 0.98, 0.98, '#8a8c8c'); const [X, Y] = P(0.22, 0.5); box(X, Y, 0.34, 0, 12, '#f4f2ec'); wallTex(X, Y, 0.34, 0, 12, 'panel', seed); glazedFront(onR, X, Y, 0.34, 0.06, 0.94, 0.6, 7.4, '#26302c', lit, ['#e0584a', '#f2c230', '#5bb8e0']); poly(faceQuad(onR, X, Y, 0.34, 0, 1, 8.6, 11.4), '#e0784a', null); poly(faceQuad(onL, X, Y, 0.34, 0, 1, 8.6, 11.4), '#b85a30', null); roofDeck(X, Y, 0.34, 12, 'felt', seed); slab((u, v) => P(u, v, 0.8), 0.56, 0.18, 0.72, 0.84, '#c9c4b8'); for (const v of [0.32, 0.68]) { const p = P(0.64, v, 0.8); box(p[0], p[1], 0.075, 0, 7, '#e8ebec'); poly(faceQuad(onR, p[0], p[1], 0.075, 0.15, 0.85, 4, 6), '#26302c', null); poly(faceQuad(onR, p[0], p[1], 0.075, 0.1, 0.9, 6.2, 7), '#e0784a', null); ctx.strokeStyle = '#1e1f22'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(p[0] + 2, p[1] - 4); ctx.quadraticCurveTo(p[0] + 4, p[1], p[0] + 2.4, p[1] - 0.6); ctx.stroke(); } parkedCar(P, 0.86, 0.34, '#2e4a78', 0); parkedCar(P, 0.46, 0.7, '#c8322c', 0);
    for (const v of [0.24, 0.76]) { const p = P(0.64, v); turned(p[0], p[1], 0.8, [[0.8, 0], [0.8, 17]], '#dfe4e7', { smooth: false }); } const c = P(0.66, 0.5); box(c[0], c[1], 0.6, 18, 3.4, '#f7f4ec'); for (const s of [onL, onR]) poly(faceQuad(s, c[0], c[1], 0.6, 0, 1, 18.6, 20.6), s === onL ? '#b85a30' : '#e0784a', null); nameBoard(onR, c[0], c[1], 0.6, 0.3, 0.7, 18.4, 21, 'TANK', null, '#ffffff', lit); roofDeck(c[0], c[1], 0.6, 21.4, 'felt', seed); if (lit) lights.push({ glow: true, x: c[0], y: c[1] - 10, r: 24, col: '235,245,255', a: 0.6 }); const t = P(0.95, 0.95); box(t[0], t[1], 0.05, 0, 17, '#f4f2ec'); for (let k = 0; k < 4; k++) { poly(faceQuad(onR, t[0], t[1], 0.05, 0.05, 0.95, 5 + k * 2.8, 7.2 + k * 2.8), k === 3 ? '#e0784a' : '#1e1f22', null); poly(faceQuad(onL, t[0], t[1], 0.05, 0.05, 0.95, 5 + k * 2.8, 7.2 + k * 2.8), k === 3 ? '#b85a30' : '#26282c', null); }
  },
  parking(x, y, def, seed, lit) {   // open multi-storey car park with a spiral ramp
    const P = lotAtP(x, y), f = 0.7, n = 5, fh = 7, X = x - 2, Y = y - 2, col = ['#c8322c', '#f4f2ec', '#2e4a78', '#8f979d', '#1e1f22', '#3fa77c']; paving(P, '#a9a8a2'); for (let r = 0; r < n; r++) { const z = r * fh; box(X, Y, f - 0.03, z, fh, '#3a3d40'); for (const s of [onL, onR]) { for (let c = 0; c < 6; c++) if (hash(seed + r * 7 + c + (s === onR ? 20 : 0)) % 4) { const k = col[hash(seed + r + c * 3) % 6]; poly(faceQuad(s, X, Y, f - 0.03, 0.06 + c * 0.155, 0.18 + c * 0.155, z + 2, z + 4), shade(k, s === onL ? -0.2 : 0), null); poly(faceQuad(s, X, Y, f - 0.03, 0.08 + c * 0.155, 0.16 + c * 0.155, z + 4, z + 5.2), '#7fa0b0', null); } for (let c = 0; c <= 5; c++) poly(faceQuad(s, X, Y, f, Math.max(0, c * 0.194), c * 0.194 + 0.03, z, z + fh), s === onL ? '#a9a498' : '#cfcabe', null); if (lit) { const q = faceQuad(s, X, Y, f - 0.03, 0.03, 0.97, z + 2.6, z + fh - 1); q.fill = 'rgba(240,235,190,0.45)'; lights.push(q); } } ledge(X, Y, f, z, 2.4, '#d8d3c7'); } for (const s of [onL, onR]) poly(faceQuad(s, X, Y, f, 0, 1, n * fh - 0.6, n * fh + 2), s === onL ? '#b5b0a4' : '#dedacf', 'rgba(50,46,40,0.4)', 0.3); const T = lotAtP(X, Y - n * fh - 1), D = (u, v, z = 0) => T(0.5 + (u - 0.5) * f, 0.5 + (v - 0.5) * f, z); slab(D, 0.02, 0.02, 0.98, 0.98, '#8a8c8c'); for (let k = 0; k < 7; k++) { lines(D, [[0.04, 0.1 + k * 0.13], [0.3, 0.1 + k * 0.13]], 'rgba(255,255,255,0.8)', 0.35); lines(D, [[0.7, 0.1 + k * 0.13], [0.96, 0.1 + k * 0.13]], 'rgba(255,255,255,0.8)', 0.35); } parkedCar(D, 0.2, 0.3, '#c8322c', 1); parkedCar(D, 0.82, 0.55, '#f2c230', 1); parkedCar(D, 0.2, 0.7, '#8f979d', 1);
    const q = P(0.86, 0.86); for (let r = 0; r < n; r++) { turned(q[0], q[1], r * fh, [[7, 0], [7, 2.4]], '#dedacf', { smooth: false }); turned(q[0], q[1], r * fh + 2.4, [[6.2, 0], [6.2, fh - 2.4]], '#4a4d50', { smooth: false }); } turned(q[0], q[1], n * fh, [[7, 0], [7, 2.4]], '#dedacf', { smooth: false }); const s = onR(X, Y, f, 0.82); box(s[0], s[1], 0.15, n * fh + 1, 9, '#2f6fb0'); for (const w of [onL, onR]) nameBoard(w, s[0], s[1], 0.15, -0.3, 1.3, n * fh + 1.4, n * fh + 9.6, 'P', null, '#ffffff', lit, '900');
  },
  pharmacy(x, y, def, seed, lit) { venue(x, y, seed, lit, { wall: '#f4f6f2', kind: 'panel', h: 31, f: 0.56, name: 'APOTHEEK', fascia: '#1f7a3f', ink: '#ffffff', sign: 'cross', goods: ['#ffffff', '#5bb8a6', '#9fd4b0'], trim: '#dfe8e0' }); },
  florist(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#b9cfa6', kind: 'timber', h: 19, f: 0.56, roof: 'pitch', tile: '#6b7a80', slate: 1, name: 'Bloemen Iris', fascia: '#5a2a4a', aw: ['#e0a0b8', '#fffaf2'], sign: 'flower', goods: ['#e0668c', '#f2c94c', '#8a6fa8'], trim: '#fffaf2' }); if (lod) return; for (let k = 0; k < 6; k++) { const p = v.P(0.88 + (k % 2) * 0.05, 0.24 + k * 0.1), c = ['#e0668c', '#f2c94c', '#ffffff', '#8a6fa8', '#d8453c', '#f29a3c'][k]; turned(p[0], p[1], 0, [[1, 0], [1.5, 2.2]], '#9aa4a8', { smooth: false }); for (let j = 0; j < 7; j++) { ctx.fillStyle = j % 3 ? c : '#4f8a3c'; ctx.beginPath(); ctx.arc(p[0] - 1.4 + (j * 1.3) % 3, p[1] - 3 - (j * 0.9) % 2, 0.75, 0, 7); ctx.fill(); } } },
  laundrette(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#7fb8cc', h: 20, f: 0.58, name: 'WASSALON BUBBEL', fascia: '#1f4a6a', ink: '#ffffff', goods: [], trim: '#f4f8fa' }); const s = [v.X, v.Y - v.h - 8]; if (!lod) for (let k = 0; k < 3; k++) { const q = faceQuad(onR, v.X, v.Y, v.f, 0.11 + k * 0.2, 0.25 + k * 0.2, 3.2, 8.4), m = lerp(q[0], q[2], 0.5); poly(q, '#f4f6f6', 'rgba(40,50,60,0.6)', 0.3); ctx.fillStyle = '#3f7f9a'; ctx.beginPath(); ctx.arc(m[0], m[1], 1.5, 0, 7); ctx.fill(); ctx.strokeStyle = '#8f979d'; ctx.lineWidth = 0.4; ctx.stroke(); } signPosts(s[0], s[1] + 6, 4); ctx.fillStyle = '#f4f8fa'; ctx.beginPath(); ctx.arc(s[0], s[1], 5, 0, 7); ctx.fill(); ctx.strokeStyle = '#8f979d'; ctx.lineWidth = 1; ctx.stroke(); ctx.fillStyle = '#4fa8cc'; ctx.beginPath(); ctx.arc(s[0], s[1], 3.8, 0.2, Math.PI - 0.2); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.95)'; for (const [a, b, r] of [[-2, 0, 1], [1, -0.6, 1.3], [2.6, 0.6, 0.7]]) { ctx.beginPath(); ctx.arc(s[0] + a, s[1] + b, r, 0, 7); ctx.fill(); } },
  bowling(x, y, def, seed, lit) { const v = venue(x, y, seed, lit, { wall: '#3f3a6a', kind: 'panel', h: 23, f: 0.7, name: 'BOWLING STRIKE', fascia: '#e0486a', ink: '#ffffff', sign: 'pin', trim: '#5bd1d8', goods: ['#e0486a', '#5bd1d8', '#f2c94c'] }); for (const s of [onL, onR]) for (const [z, c] of [[19.4, '#5bd1d8'], [21, '#e0486a']]) poly(faceQuad(s, v.X, v.Y, v.f, 0, 1, z, z + 0.7), c, null); if (lit) lights.push({ glow: true, x: v.X, y: v.Y - 26, r: 20, col: '230,90,200', a: 0.4 }); },
  nursery(x, y, def, seed, lit) {   // creche: coloured pavilions around a small garden
    const P = lotAtP(x, y); slab(P, 0.03, 0.03, 0.97, 0.97, '#8fbf6a'); for (const [u, v, c, r] of [[0.28, 0.26, '#f2c94c', '#e0584a'], [0.7, 0.24, '#e0784a', '#3fa77c'], [0.26, 0.68, '#5bb8a6', '#2f6fb0']]) { const [X, Y] = P(u, v), f = 0.38, B = box(X, Y, f, 0, 11, c); wallTex(X, Y, f, 0, 11, 'timber', seed); for (const s of [onL, onR]) { (s === onR ? winR : winL)(X, Y, f, 0, 0.14, 0.28, 3, 5, lit); const p = s(X, Y, f, 0.72); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(p[0], p[1] - 5.6, 1.7, 2, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#7fa6bd'; ctx.beginPath(); ctx.ellipse(p[0], p[1] - 5.6, 1.2, 1.5, 0, 0, 7); ctx.fill(); } pitchedRoof(B, 8, r, 'tile', c, seed); } ringOn(P, 0.68, 0.7, 0.13, '#c9a06a', 1, '#ecd9a0'); const p = P(0.68, 0.7); for (const [d, c] of [[-3, '#e0584a'], [0.4, '#2f6fb0'], [3, '#f2c230']]) { ctx.fillStyle = c; ctx.fillRect(p[0] + d - 0.7, p[1] - 2.2, 1.4, 1.8); ctx.fillStyle = '#d9a880'; ctx.beginPath(); ctx.arc(p[0] + d, p[1] - 3, 0.8, 0, 7); ctx.fill(); } smallTree(P(0.92, 0.5), 3.6, seed); mesh(P, [0.97, 0.97], [0.97, 0.03], 3, '#e0584a'); mesh(P, [0.03, 0.97], [0.97, 0.97], 3, '#2f6fb0');
  },
});
// Anything round (domes, bulbs, turrets, lanterns) is turned from one outline, like on a lathe: prof = [radius, height]
// points from the bottom up. o: ribs (number on the visible half), rib (their colour), rings (heights with a moulding),
// smooth (false = straight pieces). The light comes from the right, as on the walls.
function turned(cx, cy, z, prof, col, o = {}) {
  const e = HH / HW; let p = prof;
  if (o.smooth !== false && !lod) {
    p = []; const n = prof.length, at = (i) => prof[Math.max(0, Math.min(n - 1, i))];
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < 6; k++) {
      const t = k / 6, a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
      p.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t)));
    }
    p.push(prof[n - 1]); p = p.map(([r, h]) => [Math.max(0, r), h]);
  }
  const R = Math.max(...p.map((q) => q[0])), y0 = cy - z, top = p[p.length - 1], r0 = p[0][0];
  const path = () => {
    ctx.beginPath(); ctx.moveTo(cx - r0, y0 - p[0][1]);
    for (const [r, h] of p) ctx.lineTo(cx - r, y0 - h);
    for (let i = p.length - 1; i >= 0; i--) ctx.lineTo(cx + p[i][0], y0 - p[i][1]);
    ctx.ellipse(cx, y0 - p[0][1], r0, r0 * e, 0, 0, Math.PI); ctx.closePath();
  };
  let fill = col;
  if (!lod) { fill = ctx.createLinearGradient(cx - R, 0, cx + R, 0); for (const [t, k] of [[0, -0.34], [0.2, -0.16], [0.62, 0.2], [0.72, 0.26], [0.88, 0.02], [1, -0.16]]) fill.addColorStop(t, shade(col, k)); }
  path(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = 'rgba(48,40,32,0.75)'; ctx.lineWidth = 0.35; ctx.lineJoin = 'round'; ctx.stroke();
  if (top[0] > 0.3) { ctx.fillStyle = shade(col, 0.16); ctx.beginPath(); ctx.ellipse(cx, y0 - top[1], top[0], top[0] * e, 0, 0, 7); ctx.fill(); ctx.stroke(); }
  if (lod) return;
  if (o.ribs) for (let k = 0; k <= o.ribs; k++) {
    const b = k / o.ribs * Math.PI, cb = Math.cos(b), sb = Math.sin(b) * e;
    for (const [dx, c, w] of [[0.22, 'rgba(30,34,30,0.35)', 0.35], [0, o.rib || shade(col, 0.3), 0.32]]) {
      ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); p.forEach(([r, h], i) => { const X = cx + r * cb + dx, Y = y0 - h + r * sb; if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }); ctx.stroke();
    }
  }
  for (const h of o.rings || []) {
    let i = p.findIndex((q) => q[1] >= h); if (i < 0) i = p.length - 1; const r = p[i][0] + 0.12;
    for (const [d, c, w] of [[0.35, 'rgba(40,34,28,0.4)', 0.4], [0, o.ring || shade(col, 0.35), 0.45]]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.ellipse(cx, y0 - h + d, r, r * e, 0, 0, Math.PI); ctx.stroke(); }
  }
}
// round arched openings standing round a drum or lantern (n on the visible half)
function drumArches(cx, cy, z, r, h, n, col, lit) {
  if (lod) return;
  const e = HH / HW;
  for (let k = 0; k < n; k++) {
    const b = (k + 0.5) / n * Math.PI, w = Math.sin(b) * r * 1.05 / n, X = cx + r * Math.cos(b), Y = cy - z + r * Math.sin(b) * e;
    const q = (w2, d) => { const pts = [[X - w2, Y - d], [X + w2, Y - d]]; for (let j = 0; j <= 8; j++) { const t = j / 8 * Math.PI; pts.push([X + w2 * Math.cos(t), Y - h + w - w2 * Math.sin(t) + d * 0.2]); } return pts; };
    poly(q(w + 0.35, -0.1), shade(col, 0.3), null); const g = q(w, 0.3); poly(g, '#2f3a42', null);
    if (lit) { g.fill = '#ffd58a'; lights.push(g); }
  }
}
// a gilded ball on a rod, with a cross, a weathercock or nothing above it
function finialBall(cx, cy, r, h, top) {
  ctx.strokeStyle = '#a8781e'; ctx.lineWidth = Math.max(0.35, r * 0.4); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - h); ctx.stroke();
  const y = cy - h * 0.42; let f = '#e2b23a';
  if (!lod) { f = ctx.createRadialGradient(cx + r * 0.3, y - r * 0.4, r * 0.05, cx, y, r); f.addColorStop(0, '#fff6cf'); f.addColorStop(0.4, '#f0c64a'); f.addColorStop(1, '#94691a'); }
  ctx.fillStyle = f; ctx.beginPath(); ctx.arc(cx, y, r, 0, 7); ctx.fill();
  if (top === 'cross') { ctx.strokeStyle = '#d4a93a'; ctx.beginPath(); ctx.moveTo(cx - h * 0.16, cy - h * 0.8); ctx.lineTo(cx + h * 0.16, cy - h * 0.8); ctx.stroke(); }
}
// an eight-sided spire with a flared foot, lead rolls on the corners and rows of slates; four sides are in view
function spire8(cx, cy, z, r, h, col, lucarnes) {
  const e = HH / HW, y0 = cy - z, prof = [[1.12, 0], [0.86, 0.09], [0.66, 0.27], [0.33, 0.63], [0.05, 1]];
  const P = (a, [q, t]) => [cx + Math.cos(a) * r * q, y0 - t * h + Math.sin(a) * r * q * e];
  for (let k = 3; k >= 0; k--) {
    const a = k * Math.PI / 4, b = a + Math.PI / 4, tone = [0.02, 0.12, -0.12, -0.27][k];
    poly([...prof.map((q) => P(a, q)), ...prof.slice().reverse().map((q) => P(b, q))], shade(col, tone), null);
    if (lod) continue;
    ctx.strokeStyle = 'rgba(30,36,34,0.28)'; ctx.lineWidth = 0.18; ctx.beginPath();
    for (let t = 0.06; t < 0.94; t += 0.055) { let i = 1; while (prof[i][1] < t) i++; const A = prof[i - 1], B = prof[i], u = (t - A[1]) / (B[1] - A[1]), q = [A[0] + (B[0] - A[0]) * u, t], m = P(a, q), n = P(b, q); ctx.moveTo(m[0], m[1]); ctx.lineTo(n[0], n[1]); }
    ctx.stroke();
  }
  for (let k = 0; k <= 4; k++) { ctx.strokeStyle = k === 0 || k === 4 ? 'rgba(40,36,30,0.75)' : shade(col, 0.34); ctx.lineWidth = 0.35; ctx.beginPath(); prof.forEach((q, i) => { const p = P(k * Math.PI / 4, q); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke(); }
  if (lucarnes && !lod) for (const a of [Math.PI * 3 / 8, Math.PI * 5 / 8]) { const p = P(a, [0.7, 0.2]), w = r * 0.14; poly([[p[0] - w, p[1]], [p[0] - w, p[1] - w * 2.4], [p[0], p[1] - w * 4.2], [p[0] + w, p[1] - w * 2.4], [p[0] + w, p[1]]], shade(col, 0.3), 'rgba(40,36,30,0.6)', 0.25); ctx.fillStyle = '#28302e'; ctx.fillRect(p[0] - w * 0.45, p[1] - w * 2.2, w * 0.9, w * 1.9); }
}
// an arched window or opening in a wall: stone surround, a splayed shadow, glass with a post and bars, a sill.
// side = onR / onL, kind = 'round' | 'gothic' | 'bell' (an open belfry arch with louvres)
function archWin(side, cx, cy, f, u, w, z, h, lit, kind = 'round', stone = '#efe6d0') {
  const m = side(cx, cy, f, u + w / 2), hw = HW * f * w / 2, k = (side === onR ? -1 : 1) * HH / HW, rise = hw * (kind === 'round' ? 1.14 : 2) / TALL;
  const shape = (g, lift = 0) => {
    const W = hw + g, Rz = rise + g, zs = h - rise, pts = [[-W, z + lift - (lift ? 0 : g)], [W, z + lift - (lift ? 0 : g)]];
    for (let j = 0; j <= 12; j++) { const t = j / 12; let x, y; if (kind === 'round') { x = Math.cos(t * Math.PI); y = Math.sin(t * Math.PI); } else { const q = t < 0.5 ? t * 2 : 2 - t * 2; x = (t < 0.5 ? 1 : -1) * (1 - q * q * 0.72 - q * 0.28); y = Math.sin(q * Math.PI / 2); } pts.push([x * W, z + zs + y * Rz]); }
    return pts.map(([x, zz]) => [m[0] + x, m[1] + x * k - zz]);
  };
  const inner = shape(0, 0.001);
  if (lod) { if (kind !== 'bell') { if (lit) { inner.fill = '#ffd58a'; lights.push(inner); } } else poly(inner, '#3a3630', null); return; }
  poly(shape(0.75), stone, 'rgba(70,58,42,0.5)', 0.22); poly(shape(0.22), 'rgba(48,38,28,0.75)', null);
  const at = (x, zz) => [m[0] + x, m[1] + x * k - zz], line = (a, b) => { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); };
  if (kind === 'bell') {
    poly(inner, '#2b2723', null); ctx.lineWidth = 0.55;
    for (let zz = z + 1; zz < z + h - rise; zz += 1.35) { ctx.strokeStyle = '#8b8070'; ctx.beginPath(); line(at(-hw * 0.92, zz), at(hw * 0.92, zz)); ctx.stroke(); }
  } else {
    const g = ctx.createLinearGradient(0, m[1] - z - h, 0, m[1] - z); g.addColorStop(0, '#5a7488'); g.addColorStop(0.5, '#8fb0c2'); g.addColorStop(1, '#3f5666'); poly(inner, g, null);
    if (lit) { inner.fill = '#ffd58a'; lights.push(inner); }
  }
  const bars = () => { ctx.strokeStyle = stone; ctx.lineWidth = 0.42; ctx.beginPath(); line(at(0, z), at(0, z + h - (kind === 'round' ? 0.2 : 1))); if (kind !== 'bell') for (let zz = z + 2.4; zz < z + h - rise; zz += 2.4) line(at(-hw, zz), at(hw, zz)); ctx.stroke(); };
  if (!ghost) bars(); else { const op = ctx.globalCompositeOperation; ctx.globalCompositeOperation = 'destination-out'; bars(); ctx.globalCompositeOperation = op; }
  ctx.strokeStyle = 'rgba(60,48,34,0.6)'; ctx.lineWidth = 0.7; ctx.beginPath(); line(at(-hw - 0.9, z - 0.9), at(hw + 0.9, z - 0.9)); ctx.stroke();
  ctx.strokeStyle = shade(stone, 0.4); ctx.lineWidth = 0.45; ctx.beginPath(); line(at(-hw - 0.9, z - 0.4), at(hw + 0.9, z - 0.4)); ctx.stroke();
}
// the Lantern Tower of Nahr al-Tamr: a white shaft with two carved galleries, an open lantern room and a ribbed bulb
function lanternTower(x, y, lit) {
  const cx = x - 2, cy = y, C = '#f1e8d6';
  const B = box(cx, cy, 0.34, 0, 18, C); masonry(B); battlements(B, C);
  for (const side of [onR, onL]) archWin(side, cx, cy, 0.34, 0.33, 0.34, 0.8, 12, lit && side === onR, 'gothic');
  const gallery = (z, r) => { turned(cx, cy, z, [[r, 0], [r + 0.8, 1.2], [r + 2.1, 2.6], [r + 2.1, 3.4]], C, { smooth: false, ribs: 12, rib: 'rgba(120,95,60,0.5)' }); if (lod) return; const R = r + 1.9, e = HH / HW; ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 0.35; ctx.beginPath(); for (let k = 0; k <= 14; k++) { const a = k / 14 * Math.PI, px = cx + R * Math.cos(a), py = cy - z - 3.4 + R * Math.sin(a) * e; ctx.moveTo(px, py); ctx.lineTo(px, py - 2.2); } ctx.moveTo(cx + R, cy - z - 5.6); ctx.ellipse(cx, cy - z - 5.6, R, R * e, 0, 0, Math.PI); ctx.stroke(); };
  turned(cx, cy, 18, [[6, 0], [5.1, 34]], C, { smooth: false, rings: [8, 16, 25], ring: '#c9a86a' }); drumArches(cx, cy, 29, 5.7, 5, 3, C, lit);
  gallery(50, 5.1);
  turned(cx, cy, 53.4, [[4.2, 0], [3.8, 20]], C, { smooth: false, rings: [9], ring: '#c9a86a' }); drumArches(cx, cy, 56, 4.1, 5, 3, C, lit);
  gallery(72, 3.8);
  turned(cx, cy, 75.4, [[3.3, 0], [3.3, 9], [4, 9.5], [4, 10.2]], C, { smooth: false }); drumArches(cx, cy, 76.6, 3.3, 6.6, 4, C, lit);
  if (lit) lights.push({ glow: true, x: cx, y: cy - 80, r: 20, col: '255,205,120', a: 0.7 });
  turned(cx, cy, 85.6, [[3.1, 0], [4.1, 2], [4, 4.6], [2.6, 7.4], [0.9, 9.6], [0.4, 11.6]], '#d9b45c', { ribs: 8, rib: '#fff0c0', rings: [0.3] });
  finialBall(cx, cy - 97, 0.8, 6);
}
// Harbour Light: a tapering banded tower with a gallery, a glazed lamp room and a small dome
function lighthouse(x, y, lit) {
  const cx = x, cy = y, W = '#f4efe4', R = '#b5493a';
  const B = box(cx + 9, cy + 5, 0.2, 0, 9, '#efe6d2'); poly([B.l, B.b, B.r, [cx + 9, cy + 5 - 14]], '#a5543f', INK, 0.4); winR(cx + 9, cy + 5, 0.2, 0, 0.3, 0.4, 3, 3.6, lit);
  turned(cx, cy, 0, [[10.2, 0], [10.2, 2], [9.2, 2.4]], '#b9ae9a', { smooth: false });
  for (let k = 0; k < 6; k++) { const r = (t) => 5.2 + 3.6 * Math.pow(1 - t, 1.7), a = k / 6, b = (k + 1) / 6; turned(cx, cy, 2.4 + a * 66, [[r(a), 0], [r((a + b) / 2), 5.5], [r(b), 11]], k % 2 ? R : W, { smooth: false }); }
  if (!lod) for (const z of [16, 38, 56]) { ctx.fillStyle = '#33424c'; ctx.beginPath(); ctx.roundRect(cx + 1.6, cy - z - 2, 1.5, 3.6, 0.7); ctx.fill(); if (lit) lights.push([[cx + 1.6, cy - z + 1.6], [cx + 3.1, cy - z + 1.6], [cx + 3.1, cy - z - 2], [cx + 1.6, cy - z - 2]]); }
  turned(cx, cy, 68.4, [[5.2, 0], [7.2, 1.8], [7.2, 2.8]], '#4a5158', { smooth: false });
  turned(cx, cy, 71.2, [[3.7, 0], [3.7, 8]], '#bfe0ea', { smooth: false, ribs: 5, rib: '#3c4348' });
  const g = [[cx - 2.6, cy - 72], [cx + 2.6, cy - 72], [cx + 2.6, cy - 78], [cx - 2.6, cy - 78]]; poly(g, '#ffe9a8', null); if (lit) { g.fill = '#fff3c4'; lights.push(g, { glow: true, x: cx, y: cy - 75, r: 24, col: '255,225,150', a: 0.6 }); }
  if (!lod) { const e = HH / HW; ctx.strokeStyle = '#33383c'; ctx.lineWidth = 0.35; ctx.beginPath(); for (let k = 0; k <= 12; k++) { const a = k / 12 * Math.PI, px = cx + 7 * Math.cos(a), py = cy - 71.2 + 7 * Math.sin(a) * e; ctx.moveTo(px, py); ctx.lineTo(px, py - 2.8); } ctx.moveTo(cx + 7, cy - 74); ctx.ellipse(cx, cy - 74, 7, 7 * e, 0, 0, Math.PI); ctx.stroke(); }
  turned(cx, cy, 79.2, [[4.6, 0], [4.2, 1.4], [2.7, 3.6], [0.7, 5]], R, { ribs: 6, rib: '#d98a78', rings: [0.2] });
  finialBall(cx, cy - 84, 0.7, 4.5);
}
// a stone ledge round a tower: only its two faces and a lit upper edge, so it never covers the wall above it
function ledge(cx, cy, f, z, h, col) {
  const g = f + 0.018;
  for (const [side, k] of [[onL, -0.16], [onR, 0.02]]) {
    const a = side(cx, cy, g, 0), b = side(cx, cy, g, 1);
    poly([[a[0], a[1] - z], [b[0], b[1] - z], [b[0], b[1] - z - h], [a[0], a[1] - z - h]], shade(col, k), 'rgba(60,50,40,0.45)', 0.25);
    if (!lod) { ctx.strokeStyle = shade(col, k + 0.4); ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(a[0], a[1] - z - h); ctx.lineTo(b[0], b[1] - z - h); ctx.stroke(); }
  }
}
// a steep slate roof over a nave (N = its walls), with a stone gable, a rose window and pinnacles on the front
function naveRoof(N, rh, stone, r) {
  const R1 = [(N.r[0] + N.b[0]) / 2, (N.r[1] + N.b[1]) / 2 - rh], R2 = [(N.t[0] + N.l[0]) / 2, (N.t[1] + N.l[1]) / 2 - rh];
  poly([N.b, N.r, R1], stone, 'rgba(60,50,40,0.6)', 0.4); poly([N.l, N.b, R1, R2], '#7c8a9a', 'rgba(60,50,40,0.6)', 0.5);
  if (lod) return;
  rose((N.b[0] + N.r[0]) / 2, (N.b[1] + N.r[1]) / 2 - rh * 0.33, r);
  ctx.strokeStyle = 'rgba(40,50,62,0.3)'; ctx.lineWidth = 0.22; ctx.beginPath(); for (let k = 1; k < 12; k++) { const a = lerp(N.l, R2, k / 12), b = lerp(N.b, R1, k / 12); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke();
  ctx.strokeStyle = '#4b555f'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(R2[0], R2[1]); ctx.lineTo(R1[0], R1[1]); ctx.stroke();
  for (const p of [N.b, N.r]) pinnacle(p[0], p[1], 0, 7, stone);
  ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(N.b[0], N.b[1]); ctx.lineTo(R1[0], R1[1]); ctx.lineTo(N.r[0], N.r[1]); ctx.stroke();
}
// a Gothic pinnacle: a little square pier with a gablet on each face, a crocketed point and a leaf knob
function pinnacle(px, py, z, h, col) {
  const w = 1.5, e = HH / HW, y = py - z, b = h * 0.2, tip = [px, y - h];
  if (lod) { poly([[px - w, y], [px + w, y], tip], col, null); return; }
  poly([[px - w, y], [px, y + w * e], [px, y + w * e - b], [px - w, y - b]], shade(col, -0.2), null); poly([[px, y + w * e], [px + w, y], [px + w, y - b], [px, y + w * e - b]], shade(col, 0.02), null);
  poly([[px - w * 0.95, y - b], [px, y + w * e - b], tip], shade(col, -0.16), null); poly([[px, y + w * e - b], [px + w * 0.95, y - b], tip], shade(col, 0.16), null);
  poly([[px - w * 1.15, y - b + 0.3], [px - w * 0.5, y - b - 1.7], [px + 0.05, y + w * e - b + 0.3]], shade(col, -0.05), 'rgba(60,50,40,0.45)', 0.2); poly([[px - 0.05, y + w * e - b + 0.3], [px + w * 0.5, y - b - 1.7], [px + w * 1.15, y - b + 0.3]], shade(col, 0.26), 'rgba(60,50,40,0.45)', 0.2);
  for (let k = 1; k < 5; k++) { const t = k / 5, hw = w * 0.95 * (1 - t), yy = y - b - (h - b) * t; ctx.fillStyle = shade(col, -0.24); ctx.beginPath(); ctx.arc(px - hw - 0.1, yy, 0.3, 0, 7); ctx.fill(); ctx.fillStyle = shade(col, 0.2); ctx.beginPath(); ctx.arc(px + hw + 0.1, yy, 0.3, 0, 7); ctx.fill(); }
  ctx.strokeStyle = 'rgba(60,50,40,0.5)'; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.moveTo(px - w, y); ctx.lineTo(px - w, y - b); ctx.lineTo(tip[0], tip[1]); ctx.lineTo(px + w, y - b); ctx.lineTo(px + w, y); ctx.stroke();
  ctx.fillStyle = shade(col, 0.22); ctx.beginPath(); ctx.arc(px, y - h, 0.42, 0, 7); ctx.fill(); ctx.beginPath(); ctx.ellipse(px, y - h + 0.75, 0.75, 0.3, 0, 0, 7); ctx.fill();
}
function buttress(pt, z, h, col) {
  box(pt[0] + 0.8, pt[1] + 0.4, 0.045, 0, h, col);
  pinnacle(pt[0] + 0.8, pt[1] + 0.4, h, 7, col);
}
function rose(x, y, r) {
  if (lod) { ctx.fillStyle = '#7d5aa8'; ctx.beginPath(); ctx.ellipse(x, y, r * 0.8, r, -0.4, 0, 7); ctx.fill(); return; }
  ctx.save(); ctx.translate(x, y); ctx.transform(0.88, -0.88 * HH / HW, 0, 1.14 / TALL * 1.05, 0, 0);
  const ring = (R, c, w) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.stroke(); }, G = ['#3b5ea8', '#a83b4a', '#d9a63c', '#7a3b8f', '#2f7d6b', '#c9583b'];
  ctx.fillStyle = '#2b2b3f'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
  for (let k = 0; k < 12; k++) {
    ctx.save(); ctx.rotate(k * Math.PI / 6);
    ctx.fillStyle = G[k % 2 ? 3 : 0]; ctx.beginPath(); ctx.moveTo(r * 0.26, 0); ctx.quadraticCurveTo(r * 0.5, -r * 0.2, r * 0.68, -r * 0.13); ctx.arc(r * 0.68, 0, r * 0.13, -Math.PI / 2, Math.PI / 2); ctx.quadraticCurveTo(r * 0.5, r * 0.2, r * 0.26, 0); ctx.fill();
    ctx.fillStyle = G[k % 2 ? 1 : 2]; ctx.beginPath(); ctx.arc(r * 0.5, 0, r * 0.07, 0, 7); ctx.fill();
    ctx.rotate(Math.PI / 12); ctx.fillStyle = G[k % 3 === 0 ? 1 : k % 3 === 1 ? 4 : 5]; ctx.beginPath(); ctx.arc(r * 0.82, 0, r * 0.11, 0, 7); ctx.fill();
    ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = r * 0.045; ctx.beginPath(); ctx.moveTo(r * 0.24, 0); ctx.lineTo(r * 0.7, 0); ctx.stroke(); ctx.lineWidth = r * 0.03; ctx.beginPath(); ctx.arc(r * 0.82, 0, r * 0.13, 0, 7); ctx.stroke();
    ctx.restore();
  }
  ring(r * 1.06, 'rgba(60,48,34,0.7)', r * 0.2); ring(r * 1.03, '#efe6d0', r * 0.13); ring(r * 0.24, '#efe6d0', r * 0.06);
  ctx.fillStyle = '#e8c96a'; ctx.beginPath(); ctx.arc(0, 0, r * 0.19, 0, 7); ctx.fill(); ctx.fillStyle = '#a83b4a'; ctx.beginPath(); ctx.arc(0, 0, r * 0.08, 0, 7); ctx.fill();
  ctx.restore();
}
// The great tower clock: a deep blue dial in a moulded stone and gilt ring, sixty minute marks, twelve Roman numerals
// and two gilded hands. Everything is drawn as shapes in the plane of the wall, so it stays sharp at every zoom, and
// after dark the gilding is lit. k = slope of the wall.
const ROMAN = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
function churchClock(cx, cy, r, k, lit) {
  const vy = 1.14 / TALL, W = (u, v) => [cx + u * r, cy + v * r * vy - u * r * k];            // dial units -> wall
  const disc = (R, fill, dv = 0) => { ctx.fillStyle = fill; ctx.beginPath(); for (let i = 0; i < 72; i++) { const a = i / 36 * Math.PI, p = W(Math.cos(a) * R, Math.sin(a) * R + dv); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } ctx.closePath(); ctx.fill(); };
  const gold = (pts, col, glow = '#f7d889') => { const q = pts.map(([u, v]) => W(u, v)); ctx.fillStyle = col; ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); if (lit) { q.fill = glow; lights.push(q); } };
  const at = (a, R, t = 0) => [Math.sin(a) * R + Math.cos(a) * t, -Math.cos(a) * R + Math.sin(a) * t];   // clockwise from 12
  const bar = (a, r0, r1, w0, w1, col, glow) => gold([at(a, r0, -w0), at(a, r1, -w1), at(a, r1, w1), at(a, r0, w0)], col, glow);
  disc(1.1, 'rgba(50,40,28,0.45)', 0.06);                                                    // shadow on the wall
  disc(1.1, '#a3987f'); disc(1.07, '#efe7d3'); disc(1.01, '#6b4c14');                         // stone moulding
  for (let i = 0; i < 48; i++) {                                                              // gilt ring, lit from the upper left
    const a = i / 24 * Math.PI, b = (i + 1.06) / 24 * Math.PI, s = 0.5 + 0.5 * Math.cos(a + 0.8);
    gold([at(a, 0.99), at(b, 0.99), at(b, 0.91), at(a, 0.91)], s > 0.8 ? '#fbe39a' : s > 0.55 ? '#e6bd52' : s > 0.25 ? '#c9982f' : '#a0741d', s > 0.5 ? '#f3cf78' : '#d9a94a');
  }
  const p = W(-0.25, -0.35), g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r * 1.2);
  g.addColorStop(0, '#34507a'); g.addColorStop(0.55, '#20304d'); g.addColorStop(1, '#141d31'); disc(0.91, g);
  for (let m = 0; m < 60; m++) { const h = m % 5 === 0; bar(m / 30 * Math.PI, h ? 0.79 : 0.825, 0.875, h ? 0.016 : 0.007, h ? 0.016 : 0.007, h ? '#f2cf6c' : '#c9a24a'); }
  // numerals stand with their feet towards the centre
  ROMAN.forEach((txt, h) => {
    const a = h / 6 * Math.PI, R0 = 0.51, R1 = 0.74, wd = { I: 0.062, V: 0.125, X: 0.125 }, tot = [...txt].reduce((n, c) => n + wd[c], 0);
    const line = (t0, t1, w) => gold([at(a, R0, t0 - w), at(a, R1, t1 - w), at(a, R1, t1 + w), at(a, R0, t0 + w)], '#f0cb66');
    let t = -tot / 2;
    for (const c of txt) { const w = wd[c], m = t + w / 2; if (c === 'I') line(m, m, 0.016); else if (c === 'V') { line(m, m - 0.042, 0.017); line(m, m + 0.042, 0.009); } else { line(m + 0.042, m - 0.042, 0.017); line(m - 0.042, m + 0.042, 0.009); } t += w; }
    for (const R of [R0, R1]) gold([at(a, R - 0.008, -tot / 2), at(a, R + 0.008, -tot / 2), at(a, R + 0.008, tot / 2), at(a, R - 0.008, tot / 2)], '#d9b04e');   // serifs
  });
  for (let i = 0; i < 16; i++) { const a = i / 8 * Math.PI; bar(a, 0.12, i % 2 ? 0.27 : 0.4, 0.03, 0.002, i % 2 ? '#8d6a22' : '#b88d34', '#b98f42'); }   // sunburst
  const hr = hourNow(), aH = hr % 12 / 6 * Math.PI, aM = hr % 1 * 2 * Math.PI;
  const hand = (a, len, w) => {
    for (const [d, col] of [[0.022, 'rgba(6,9,18,0.6)'], [0, '#ffe08a']]) {
      const q = [[-0.2, w * 1.5], [-0.12, w * 0.5], [len * 0.55, w * 0.7], [len * 0.68, w * 2], [len * 0.8, w * 0.8], [len, 0]];
      const pts = [...q.map(([R, t]) => at(a, R, t)), ...q.slice().reverse().map(([R, t]) => at(a, R, -t))].map(([u, v]) => [u + d, v + d]);
      if (d) { ctx.fillStyle = col; ctx.beginPath(); pts.forEach(([u, v], i) => { const z = W(u, v); if (i) ctx.lineTo(z[0], z[1]); else ctx.moveTo(z[0], z[1]); }); ctx.closePath(); ctx.fill(); } else gold(pts, col, '#fff0bd');
    }
  };
  hand(aH, 0.52, 0.042); hand(aM, 0.8, 0.028);
  disc(0.075, '#8a6318'); disc(0.055, '#ffe79c');
}
function clockFace(x, y, r) {
  ctx.save(); ctx.translate(x, y); ctx.transform(1, -HH / HW, 0, 1.14 / TALL, 0, 0);
  const dot = (R, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill(); };
  dot(r * 1.16, '#5d4417'); dot(r * 1.12, '#d9b04a'); dot(r * 1.02, '#3a3d42'); dot(r * 0.98, '#fbf8ef');
  const hr = hourNow();
  ctx.fillStyle = '#22262b';
  if (!lod) for (let k = 0; k < 12; k++) { ctx.save(); ctx.rotate(k * Math.PI / 6); const L = k % 3 ? 0.16 : 0.27, w = k % 3 ? 0.05 : 0.09; ctx.fillRect(-r * w / 2, -r * 0.92, r * w, r * L); ctx.restore(); }
  for (const [a, len, w] of [[hr / 6 * Math.PI, 0.52, 0.09], [hr % 1 * 2 * Math.PI, 0.8, 0.06]]) { ctx.save(); ctx.rotate(a); ctx.beginPath(); ctx.moveTo(-r * w, r * 0.16); ctx.lineTo(r * w, r * 0.16); ctx.lineTo(r * w * 0.35, -r * len); ctx.lineTo(-r * w * 0.35, -r * len); ctx.closePath(); ctx.fill(); ctx.restore(); }
  dot(r * 0.09, '#c9982f'); ctx.restore();
}
function statueFig(x, y, col = '#5f6f58') {
  ctx.fillStyle = col; ctx.fillRect(x - 0.7, y - 4, 1.4, 4); ctx.beginPath(); ctx.arc(x, y - 4.8, 0.9, 0, 7); ctx.fill();
}
// Antwerpen-Centraal: neo-baroque stone head building with the big ribbed dome and corner towers,
// and the iron-and-glass train shed behind it. Drawn in tile-local (u, v, z): u runs toward the
// right face, v toward the left face.
function centraalStation(x, y, lit) {
  const P = (u, v, z) => [x + (u - v) * HW, y + (u + v) * HH - z];
  const STONE = '#e4d6b4', BAND = '#c4a77a', SLATE = '#56606b', GOLD = '#d9b44a', IRON = '#46505a', CORN = '#f1e8d2';
  const blk = (u0, u1, v0, v1, z0, h, col) => {
    const z1 = z0 + h;
    poly([P(u0, v1, z0), P(u1, v1, z0), P(u1, v1, z1), P(u0, v1, z1)], shade(col, -0.18));
    poly([P(u1, v1, z0), P(u1, v0, z0), P(u1, v0, z1), P(u1, v1, z1)], shade(col, -0.04));
    poly([P(u0, v0, z1), P(u1, v0, z1), P(u1, v1, z1), P(u0, v1, z1)], shade(col, 0.15));
  };
  // a visible face as (s, z) -> screen, s running left to right on screen
  const fR = (u) => (s, z) => P(u, -s, z);
  const fL = (v) => (s, z) => P(s, v, z);
  const band = (f, s0, s1, z, h, col) => poly([f(s0, z), f(s1, z), f(s1, z + h), f(s0, z + h)], col, null);
  const arch = (f, s0, s1, z0, z1, rise) => {
    const m = (s0 + s1) / 2, r = (s1 - s0) / 2, pts = [f(s0, z0), f(s1, z0)];
    for (let k = 0; k <= 8; k++) { const t = k / 8 * Math.PI; pts.push(f(m + r * Math.cos(t), z1 + rise * Math.sin(t))); }
    return pts;
  };
  const glass = (pts) => {
    if (lit) lights.push(pts);
    if (lod) { poly(pts, '#7fa6bd', null); return; }
    let t = Infinity, b = -Infinity; for (const p of pts) { t = Math.min(t, p[1]); b = Math.max(b, p[1]); }
    const g = ctx.createLinearGradient(0, t, 0, b); g.addColorStop(0, '#e4f3fa'); g.addColorStop(0.5, '#8fbdd6'); g.addColorStop(1, '#4f7d99');
    poly(pts, g, 'rgba(250,246,236,0.9)', 0.5);
  };
  const hgrad = (cx, rx, col) => {
    if (lod) return shade(col, 0);
    const g = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
    g.addColorStop(0, shade(col, -0.25)); g.addColorStop(0.62, shade(col, 0.18)); g.addColorStop(1, shade(col, -0.05));
    return g;
  };
  const cyl = (u, v, z, r, h, col, wins) => {
    const [cx, cy] = P(u, v, z), rx = r * Math.SQRT2 * HW, ry = r * Math.SQRT2 * HH;
    ctx.beginPath(); ctx.moveTo(cx - rx, cy - h); ctx.lineTo(cx - rx, cy);
    ctx.ellipse(cx, cy, rx, ry, 0, Math.PI, 0, true); ctx.lineTo(cx + rx, cy - h);
    ctx.ellipse(cx, cy - h, rx, ry, 0, 0, Math.PI); ctx.closePath();
    ctx.fillStyle = hgrad(cx, rx, col); ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 0.5; ctx.stroke();
    ctx.fillStyle = shade(col, 0.15); ctx.beginPath(); ctx.ellipse(cx, cy - h, rx, ry, 0, 0, 7); ctx.fill(); ctx.stroke();
    if (wins && !lod) for (let k = 0; k < wins; k++) {
      // round-arched drum windows between pilasters, narrower toward the sides
      const b = (k + 0.5) / wins * Math.PI, wx = Math.sin(b) * rx * 0.22, px = cx + rx * Math.cos(b), py = cy + ry * Math.sin(b);
      const z0 = h * 0.2, z1 = h * 0.72;
      glass([[px - wx, py - z0], [px + wx, py - z0], [px + wx, py - z1], [px, py - z1 - wx], [px - wx, py - z1]]);
      const qb = k / wins * Math.PI, qx = cx + rx * Math.cos(qb), qy = cy + ry * Math.sin(qb);
      ctx.strokeStyle = CORN; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(qx, qy - h); ctx.stroke();
    }
  };
  const dome = (u, v, z, r, H, col, ribs, pw) => {
    const [cx, cy] = P(u, v, z), rx = r * Math.SQRT2 * HW, ry = r * Math.SQRT2 * HH, N = 12;
    const rho = (s) => Math.pow(Math.cos(s * Math.PI / 2), pw);
    ctx.beginPath(); ctx.moveTo(cx - rx, cy);
    for (let k = 1; k <= N; k++) ctx.lineTo(cx - rx * rho(k / N), cy - H * k / N);
    for (let k = N - 1; k >= 0; k--) ctx.lineTo(cx + rx * rho(k / N), cy - H * k / N);
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);
    ctx.fillStyle = hgrad(cx, rx, col); ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 0.5; ctx.stroke();
    if (ribs && !lod) {
      ctx.strokeStyle = GOLD; ctx.lineWidth = 0.3;
      for (let k = 0; k < ribs; k++) {
        const b = (k + 0.5) / ribs * Math.PI;
        ctx.beginPath();
        for (let j = 0; j <= N; j++) { const s = j / N, q = rho(s), px = cx + rx * q * Math.cos(b), py = cy + ry * q * Math.sin(b) - H * s; j ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
        ctx.stroke();
      }
      // gilded garland ring a third of the way up
      const q = rho(0.3); ctx.beginPath(); ctx.ellipse(cx, cy - H * 0.3, rx * q, ry * q, 0, 0, Math.PI); ctx.stroke();
    }
    return [cx, cy - H];
  };
  const finial = (pt, h) => {
    ctx.strokeStyle = GOLD; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(pt[0], pt[1]); ctx.lineTo(pt[0], pt[1] - h); ctx.stroke();
    finialBall(pt[0], pt[1], 0.85, h);
  };

  // --- train shed: stone side wall with arched windows under the iron-and-glass barrel vault
  const su0 = -0.48, su1 = 0.12, w = 0.3, NV = 10;
  blk(su0, su1, -w - 0.02, w + 0.02, 0, 9, '#cdb98f');
  for (let k = 0; k < 7; k++) { const s = su0 + 0.025 + k * 0.08; glass(arch(fL(w + 0.02), s, s + 0.05, 2, 5.5, 1.5)); }
  const zv = (v) => 9 + 15 * Math.sqrt(Math.max(0, 1 - (v / w) ** 2));
  for (let i = 0; i < NV; i++) {
    const v0 = -w + 2 * w * i / NV, v1 = v0 + 2 * w / NV, t = (v0 + v1) / 2 / w;
    poly([P(su0, v0, zv(v0)), P(su1, v0, zv(v0)), P(su1, v1, zv(v1)), P(su0, v1, zv(v1))], shade('#a3bfcc', 0.22 - 0.35 * t * t - 0.15 * Math.max(0, -t)), 'rgba(60,70,80,0.3)', 0.35);
  }
  if (!lod) {
    ctx.strokeStyle = IRON; ctx.lineWidth = 0.5;
    for (let u = su0; u <= su1 + 1e-6; u += 0.05) {
      ctx.beginPath();
      for (let i = 0; i <= NV; i++) { const v = -w + 2 * w * i / NV, p = P(u, v, zv(v)); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
      ctx.stroke();
    }
  }
  blk(su0, su1, -0.035, 0.035, 23.6, 2, '#6b7680');   // smoke vent along the ridge

  // --- head building wings: banded stone, two storeys of arched windows, slate mansard with dormers
  const U0 = 0.1, U1 = 0.44, V = 0.46, H1 = 18, FR = fR(U1), FL = fL(V);
  blk(U0, U1, -V, V, 0, H1, STONE);
  for (const z of [6.5, 12.5]) { band(FR, -V, V, z, 0.9, BAND); band(FL, U0, U1, z, 0.9, BAND); }
  band(FR, -V, V, H1 - 1.4, 1.4, CORN); band(FL, U0, U1, H1 - 1.4, 1.4, CORN);
  const wingS = [-0.3, -0.24, 0.24, 0.3];
  for (const s of wingS) { glass(arch(FR, s - 0.022, s + 0.022, 1.8, 5, 1.2)); glass(arch(FR, s - 0.02, s + 0.02, 8.5, 11.5, 1)); }
  for (const s of [0.15, 0.21, 0.27]) { glass(arch(FL, s - 0.022, s + 0.022, 1.8, 5, 1.2)); glass(arch(FL, s - 0.02, s + 0.02, 8.5, 11.5, 1)); }
  const d = 0.05, zr = H1 + 6;
  poly([P(U0, V, H1), P(U1, V, H1), P(U1 - d, V - d, zr), P(U0 + d, V - d, zr)], shade(SLATE, -0.15));
  poly([P(U1, V, H1), P(U1, -V, H1), P(U1 - d, -V + d, zr), P(U1 - d, V - d, zr)], shade(SLATE, 0));
  poly([P(U0 + d, -V + d, zr), P(U1 - d, -V + d, zr), P(U1 - d, V - d, zr), P(U0 + d, V - d, zr)], shade(SLATE, 0.15));
  if (!lod) {
    for (const s of wingS) glass(arch(fR(U1 - 0.02), s - 0.014, s + 0.014, H1 + 1.2, H1 + 3.2, 0.8));
    for (const s of wingS) statueFig(...FR(s, H1), '#cfc3a6');
  }

  // --- corner towers with stone cupolas and gilded finials
  const tower = (vc) => {
    const a = 0.3, b = 0.47, v0 = vc - 0.075, v1 = vc + 0.075, uc = (a + b) / 2;
    blk(a, b, v0, v1, 0, 30, STONE);
    for (const z of [6.5, 12.5, 20]) { band(fR(b), -v1, -v0, z, 0.9, BAND); band(fL(v1), a, b, z, 0.9, BAND); }
    for (const z of [2, 8.5, 15, 22]) { glass(arch(fR(b), -v1 + 0.05, -v0 - 0.05, z, z + 3, 1)); glass(arch(fL(v1), a + 0.06, b - 0.06, z, z + 3, 1)); }
    blk(a - 0.012, b + 0.012, v0 - 0.012, v1 + 0.012, 30, 1.5, CORN);
    cyl(uc, vc, 31.5, 0.058, 4, STONE, 4);
    finial(dome(uc, vc, 35.5, 0.066, 5.5, '#5f7d6f', 6, 0.5), 3.5);
  };
  tower(-0.4);

  // --- central pavilion: entrance arches, the huge glazed arch, pilasters
  const PU0 = 0.04, PU1 = 0.5, PV = 0.2, H2 = 26, PF = fR(PU1);
  blk(PU0, PU1, -PV, PV, 0, H2, '#e8dbbd');
  for (const z of [6.5, 12.5, 20]) { band(PF, -PV, PV, z, 0.9, BAND); band(fL(PV), PU0, PU1, z, 0.9, BAND); }
  for (const s of [-0.175, 0.175]) poly([PF(s - 0.016, 0), PF(s + 0.016, 0), PF(s + 0.016, H2), PF(s - 0.016, H2)], '#f1e6cb', 'rgba(42,34,28,0.2)', 0.4);
  for (const s of [-0.1, 0, 0.1]) {
    const p = arch(PF, s - 0.034, s + 0.034, 0, 4.5, 2);
    poly(p, lit ? '#f4c66a' : '#3d3530', 'rgba(250,246,236,0.85)', 0.5);
    if (lit) lights.push(p);
  }
  glass(arch(PF, -0.13, 0.13, 8.5, 16.5, 6.5));
  if (!lod) {
    ctx.strokeStyle = 'rgba(70,80,90,0.75)'; ctx.lineWidth = 0.45; ctx.beginPath();
    for (let s = -0.09; s <= 0.091; s += 0.045) { const a = PF(s, 8.5), b = PF(s, 16.5 + 6.5 * Math.sqrt(1 - (s / 0.13) ** 2)); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    for (const z of [11.2, 14]) { const a = PF(-0.13, z), b = PF(0.13, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
    // stone voussoir ring around the big arch
    ctx.strokeStyle = CORN; ctx.lineWidth = 1.3; ctx.beginPath();
    for (let k = 0; k <= 12; k++) { const t = k / 12 * Math.PI, p = PF(0.14 * Math.cos(t), 16.5 + 7.3 * Math.sin(t)); k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
    ctx.stroke();
  }
  blk(PU0 - 0.012, PU1 + 0.012, -PV - 0.012, PV + 0.012, H2, 1.5, CORN);

  // --- the great dome: windowed drum, ribbed dome with gilded ribs, lantern and spire
  const DU = 0.26;
  cyl(DU, 0, 27.5, 0.17, 6.5, STONE, 8);
  dome(DU, 0, 34, 0.18, 12.5, '#4d625e', 10, 0.55);
  cyl(DU, 0, 46.5, 0.042, 3, STONE, 4);
  finial(dome(DU, 0, 49.5, 0.048, 3, '#4d625e', 4, 0.5), 4);

  // --- clock gable on the front with the station clock, flanked by two cupola turrets
  const gp = [];
  for (let k = 0; k <= 12; k++) { const s = -0.14 + k * 0.28 / 12; gp.push(PF(s, H2 + 1.5 + 6.5 * Math.cos(s / 0.14 * Math.PI / 2))); }
  poly([PF(0.14, H2 + 1.5), PF(-0.14, H2 + 1.5), ...gp], '#ece0c3');
  clockFace(...PF(0, H2 + 4.6), 2.4);
  finial(PF(0, H2 + 8), 3);
  for (const vc of [-0.17, 0.17]) {
    blk(0.445, 0.505, vc - 0.03, vc + 0.03, H2 + 1.5, 6, STONE);
    finial(dome(0.475, vc, H2 + 7.5, 0.038, 4, '#5f7d6f', 4, 0.5), 2.5);
  }
  statueFig(...PF(-0.175, H2 + 1.5), GOLD); statueFig(...PF(0.175, H2 + 1.5), GOLD);

  tower(0.4);
}
// a Gothic lancet of stained glass over a window drawn by winR/winL: pointed head, coloured panes, mullion and
// a transom of tracery; it glows warm at night
function lancet(right, cx, cy, f, z, u, w, v, h, lit, seed = 0) {
  if (lod) return;
  const bx = right ? cx + HW * f * u : cx - HW * f + HW * f * u, by = right ? cy + HH * f - HH * f * u - z - v : cy + HH * f * u - z - v;
  const dx = HW * f * w, dy = right ? -HH * f * w : HH * f * w, top = by - h, mx = bx + dx / 2, my = top + dy / 2;
  const P = () => { ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + dx, by + dy); ctx.lineTo(bx + dx, top + dy); ctx.quadraticCurveTo(bx + dx, my - h * 0.18, mx, my - h * 0.28); ctx.quadraticCurveTo(bx, my - h * 0.18, bx, top); ctx.closePath(); };
  const g = ctx.createLinearGradient(0, my - h * 0.3, 0, by);
  const C = [['#3b5ea8', '#a83b4a', '#d9a63c'], ['#7a3b8f', '#2f7d6b', '#c9583b'], ['#2c4f9a', '#b0473c', '#e0b84a']][seed % 3];
  g.addColorStop(0, C[0]); g.addColorStop(0.45, C[1]); g.addColorStop(0.8, C[2]); g.addColorStop(1, C[0]);
  P(); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(40,32,26,0.75)'; ctx.lineWidth = 0.22; ctx.beginPath();
  ctx.moveTo(mx, my + h * 0.5); ctx.lineTo(mx, my - h * 0.2);
  for (let k = 1; k < 5; k++) { const yy = top + (by - top) * k / 5; ctx.moveTo(bx, yy); ctx.lineTo(bx + dx, yy + dy); }
  ctx.stroke();
  P(); ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = 0.45; ctx.stroke();
  // hood mould: a projecting stone drip arch over the window, lit on top and shadowed below
  ctx.save(); ctx.translate(0, -0.9); ctx.beginPath(); ctx.moveTo(bx - 0.5, top + 1.5); ctx.quadraticCurveTo(bx - 0.5, my - h * 0.2, mx, my - h * 0.32); ctx.quadraticCurveTo(bx + dx + 0.5, my - h * 0.2, bx + dx + 0.5, top + dy + 1.5);
  ctx.strokeStyle = 'rgba(70,58,42,0.55)'; ctx.lineWidth = 0.7; ctx.stroke(); ctx.strokeStyle = '#f4ecd8'; ctx.lineWidth = 0.3; ctx.translate(0, -0.25); ctx.stroke(); ctx.restore();
  // stone sill under the window
  ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(bx - 0.4, by + 0.3); ctx.lineTo(bx + dx + 0.4, by + dy + 0.3); ctx.stroke();
  if (lit) lights.push({ glow: true, x: mx, y: my + h * 0.3, r: 6, col: '255,190,120', a: 0.45 });
}
// the cathedral tower's fine detail (clock, stage ledges, belfry, pinnacles, openwork spire), drawn straight after the
// tower itself so the nave and the south tower in front of it cover it where they should
function cathedralTower(x, y, def, lit) {
    if (def.baafs) {
      // pierced parapet round the flat top and tall paired belfry openings in the top stage
      ctx.fillStyle = '#efe6d0';
      for (let k = 0; k <= 8; k++) for (const side of [onR, onL]) { const q = side(x - 10, y - 4, 0.31, k / 8); ctx.fillRect(q[0] - 0.35, q[1] - 80, 0.7, 3); }
      for (const side of [onR, onL]) for (const u of [0.18, 0.56]) archWin(side, x - 10, y - 4, 0.28, u, 0.25, 49, 20, false, 'bell', side === onR ? '#efe6d0' : '#cfc5ae');
      ctx.strokeStyle = 'rgba(120,105,80,0.45)'; ctx.lineWidth = 0.5;
      for (const z of [22, 44, 60]) for (const side of [onR, onL]) { const a = side(x - 10, y - 4, 0.28, 0), b = side(x - 10, y - 4, 0.28, 1); ctx.beginPath(); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(b[0], b[1] - z); ctx.stroke(); }
      return;
    }
    box(x - 10, y - 4, 0.3, 64, 2, '#cfc5ae');
    for (const c of [[-10 - HW * 0.3, -4], [-10, -4 + HH * 0.3], [-10 + HW * 0.3, -4]]) pinnacle(x + c[0], y + c[1], 66, 9, '#e6dcc6');
    // tower: stage ledges, tracery panels, belfry openings and corner pinnacles at every stage
    const tc = [x - 10, y - 4], tf = 0.26;
    for (const z of [22, 44]) {
      ledge(tc[0], tc[1], tf, z, 1.6, '#cfc5ae');
      for (const c of [[-HW * tf, 0], [0, HH * tf], [HW * tf, 0]]) pinnacle(tc[0] + c[0], tc[1] + c[1], z + 1.6, 5, '#e6dcc6');
    }
    ctx.strokeStyle = 'rgba(120,105,80,0.45)'; ctx.lineWidth = 0.5;
    for (const u of [0.15, 0.85]) for (const side of [onR, onL]) { const q = side(tc[0], tc[1], tf, u); ctx.beginPath(); ctx.moveTo(q[0], q[1] - 3); ctx.lineTo(q[0], q[1] - 60); ctx.stroke(); }
    for (const side of [onR, onL]) archWin(side, tc[0], tc[1], tf, 0.3, 0.4, 48.4, 12, false, 'bell', side === onR ? '#efe6d0' : '#cfc5ae');
    // openwork bands on the spire
    ctx.strokeStyle = 'rgba(110,95,70,0.7)'; ctx.lineWidth = 0.6;
    for (const z of [74, 84, 92]) { const w = 8.3 * (1 - (z - 64) / 36); ctx.beginPath(); ctx.moveTo(tc[0] - w, tc[1] - z); ctx.lineTo(tc[0] + w, tc[1] - z); ctx.stroke(); }
    // crockets up the spire
    ctx.strokeStyle = 'rgba(120,105,80,0.8)'; ctx.lineWidth = 0.6;
    for (let k = 1; k < 7; k++) { const z = 64 + k * 5, w = 8.3 * (1 - k / 7.3); ctx.beginPath(); ctx.moveTo(x - 10 - w, y - 4 - z); ctx.lineTo(x - 10 - w - 1.2, y - 4 - z - 1); ctx.moveTo(x - 10 + w, y - 4 - z); ctx.lineTo(x - 10 + w + 1.2, y - 4 - z - 1); ctx.stroke(); }
  if (lod) return;
  // ---- high-detail pass for the Onze-Lieve-Vrouw tower ----
  {
  const tc = [x - 10, y - 4], tf = 0.26, k = HH / HW;
  const L = [tc[0] - HW * tf, tc[1] - 64], Bt = [tc[0], tc[1] + HH * tf - 64], Rt = [tc[0] + HW * tf, tc[1] - 64], AP = [tc[0], tc[1] - 100];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  // blind tracery panels: two tall pointed arches per face per stage
  ctx.strokeStyle = 'rgba(110,95,70,0.55)'; ctx.lineWidth = 0.3;
  for (const side of [onR, onL]) for (const [z0, hh] of [[3, 17], [25, 17]]) for (const u of [0.22, 0.78]) {
    const q = side(tc[0], tc[1], tf, u); ctx.beginPath(); ctx.moveTo(q[0] - 1.1, q[1] - z0); ctx.lineTo(q[0] - 1.1, q[1] - z0 - hh + 2); ctx.quadraticCurveTo(q[0], q[1] - z0 - hh - 0.6, q[0] + 1.1, q[1] - z0 - hh + 2); ctx.lineTo(q[0] + 1.1, q[1] - z0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(q[0], q[1] - z0); ctx.lineTo(q[0], q[1] - z0 - hh + 2.5); ctx.stroke();
  }
  // clock on the front (right) face, drawn in the plane of the wall so it reads straight on
  { const q = onR(tc[0], tc[1], tf, 0.5); churchClock(q[0], q[1] - 43, 3.75, k, lit); }
  // openwork spire: rows of pierced lancets and quatrefoils on both faces, getting smaller towards the top
  for (const [a, b, dark] of [[L, Bt, 'rgba(60,50,40,0.75)'], [Bt, Rt, 'rgba(60,50,40,0.6)']]) for (let r = 0; r < 7; r++) {
    const t = 0.06 + r * 0.12, n = Math.max(1, 4 - Math.floor(r / 2)), sz = 1.5 * (1 - t * 0.7);
    for (let m = 0; m < n; m++) { const p = lerp(lerp(a, b, (m + 0.5) / n), AP, t); ctx.fillStyle = dark; ctx.beginPath(); ctx.moveTo(p[0] - sz * 0.45, p[1]); ctx.lineTo(p[0] - sz * 0.45, p[1] - sz * 1.2); ctx.lineTo(p[0], p[1] - sz * 1.9); ctx.lineTo(p[0] + sz * 0.45, p[1] - sz * 1.2); ctx.lineTo(p[0] + sz * 0.45, p[1]); ctx.closePath(); ctx.fill(); }
  }
  // gallery ring and crown under the cross
  ctx.strokeStyle = '#efe6d0'; ctx.lineWidth = 0.5; for (const z of [70, 88]) { const t = (z - 64) / 36; const a = lerp(L, AP, t), b = lerp(Bt, AP, t), c = lerp(Rt, AP, t); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.stroke(); }
  ctx.strokeStyle = '#d4a93a'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(AP[0], AP[1]); ctx.lineTo(AP[0], AP[1] - 6); ctx.moveTo(AP[0] - 1.6, AP[1] - 4.2); ctx.lineTo(AP[0] + 1.6, AP[1] - 4.2); ctx.stroke();
  }

}
const DETAIL = {
  cathedral(x, y, def, seed, lit) {
    const stone = '#d4cab4';
    if (def.twin) {
      // pinnacles on both west towers and a gable with a rose window between them
      for (const [dx, dy] of [[-2, -6], [-14, 2]]) {
        const tx = x + dx, ty = y + dy, f = 0.22;
        for (const c of [[tx - HW * f, ty], [tx, ty + HH * f], [tx + HW * f, ty]]) pinnacle(c[0], c[1], 54, 10, '#e6dcc6');
        { const q = onR(tx, ty, f, 0.5); if (lod) clockFace(q[0], q[1] - 42, 2.2); else churchClock(q[0], q[1] - 42, 3, HH / HW, lit); }
      }
      for (const u of [0.14, 0.375, 0.61, 0.85]) buttress(onR(x + 6, y + 3, 0.55, u), 0, 20, stone);
      for (const u of [0.06, 0.28, 0.5, 0.72]) { const q = onL(x + 6, y + 3, 0.55, u); box(q[0] - 0.8, q[1] + 0.4, 0.045, 0, 20, stone); pinnacle(q[0] - 0.8, q[1] + 0.4, 20, 6, stone); }
      return;
    }
    // flying buttresses with pinnacles along both visible sides of the nave
    for (const u of [0.12, 0.38, 0.64, 0.9]) buttress(onR(x + 6, y + 3, 0.55, u), 0, 22, stone);
    for (const u of [0.2, 0.5, 0.8]) { const q = onL(x + 6, y + 3, 0.55, u); box(q[0] - 0.8, q[1] + 0.4, 0.045, 0, 20, stone); pinnacle(q[0] - 0.8, q[1] + 0.4, 20, 6, stone); }
    // big rose window on the transept and a clock and gallery on the tower
    rose(x + 15, y - 12, 5);
    // nave: tracery parapet, extra lancet windows and the baroque crossing turret on the roof
    for (let c = 0; c < 4; c++) lancet(true, x + 6, y + 3, 0.55, 0, 0.12 + c * 0.22, 0.1, 6, 12, lit, c);
    for (let c = 0; c < 3; c++) lancet(false, x + 6, y + 3, 0.55, 0, 0.2 + c * 0.25, 0.08, 6, 13, lit, c + 1);
    ctx.fillStyle = '#e6dcc6';
    for (let k = 0; k <= 12; k++) { const q = onR(x + 6, y + 3, 0.55, k / 12); ctx.fillRect(q[0] - 0.4, q[1] - 26.5, 0.8, 2.5); }
    // crossing turret seated on the roof ridge: stone base straddling the ridge, copper drum with ribs and
    // windows, a patinated onion dome, a small lantern and the gilded spike
    { const cx = x + 6, cy = y + 3, CU = '#6fa28d', GI = '#d4a93a';
      const SB = box(cx, cy, 0.1, 32, 7, '#d8ceb7'); masonry(SB, 2);
      turned(cx, cy, 39, [[3.7, 0], [3.7, 0.7], [2.9, 1.1], [2.9, 7.2], [3.7, 7.7], [3.7, 8.4]], CU, { smooth: false, rings: [0.7, 7.7], ring: GI });
      drumArches(cx, cy, 40.4, 2.9, 5.3, 4, CU, lit);
      turned(cx, cy, 47.4, [[3, 0], [3.7, 1.6], [3.75, 3.2], [2.7, 5.1], [1.35, 6.6], [0.95, 7.8]], CU, { ribs: 6, rib: '#b6dccb', rings: [0.3] });
      turned(cx, cy, 55.2, [[1.3, 0], [0.95, 0.4], [0.95, 3], [1.45, 3.3]], '#e2d8c1', { smooth: false }); drumArches(cx, cy, 55.8, 0.95, 2.2, 3, '#e2d8c1', lit);
      turned(cx, cy, 58.5, [[1.1, 0], [1.5, 0.8], [1.2, 1.7], [0.35, 2.9]], CU, { ribs: 4, rib: '#b6dccb' });
      finialBall(cx, cy - 61.2, 0.7, 6, 'cross'); }
  },
  station(x, y, def, seed, lit) {
    if (def.plain || def.centraal || def.hist) return;
    // two corner towers with little domes, a huge arched train-shed window and statues on the roof
    for (const q of [onR(x, y, 0.86, 0.08), onR(x, y, 0.86, 0.92)]) {
      box(q[0], q[1] - 2, 0.12, 0, 40, '#d8c9a3');
      ctx.fillStyle = '#6f8f7a'; ctx.beginPath(); ctx.ellipse(q[0], q[1] - 2 - 40, 4, 2, 0, Math.PI, 0); ctx.bezierCurveTo(q[0] + 4, q[1] - 50, q[0] - 4, q[1] - 50, q[0] - 4, q[1] - 42); ctx.fill();
      pinnacle(q[0], q[1] - 2, 47, 5, '#f2c94c');
    }
    const m = onR(x, y, 0.86, 0.5);
    ctx.fillStyle = '#9cc2d6'; ctx.strokeStyle = 'rgba(250,246,236,0.9)'; ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(m[0] - 8, m[1] + 4 - 4); ctx.lineTo(m[0] - 8, m[1] + 4 - 16); ctx.quadraticCurveTo(m[0], m[1] - 24, m[0] + 8, m[1] - 4 - 16); ctx.lineTo(m[0] + 8, m[1] - 4 - 4); ctx.closePath(); ctx.fill(); ctx.stroke();
    for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(m[0] + k * 3, m[1] - k * 1.5 - 4); ctx.lineTo(m[0] + k * 3, m[1] - k * 1.5 - 18 + Math.abs(k) * 1.5); ctx.stroke(); }
    for (const u of [0.25, 0.4, 0.6, 0.75]) { const q = onR(x, y, 0.86, u); statueFig(q[0], q[1] - 24); }
  },
  palace(x, y, def, seed, lit) {
    const f = 0.86, h = def.long ? 20 : 24;
    // colonnade with capitals on the front, a balustrade with statues, and urns on the corners
    for (let c = 1; c < 12; c++) {
      const q = onR(x, y, f, c / 12);
      box(q[0] + 0.6, q[1] + 0.3, 0.025, 2, h - 6, '#efe6d2');
      ctx.fillStyle = '#d8cdb5'; ctx.fillRect(q[0] - 0.6, q[1] - h + 3.5, 2.4, 1.2);
    }
    ctx.fillStyle = '#efe6d2';
    for (let c = 0; c <= 24; c++) { const q = onR(x, y, f + 0.03, c / 24); if (c > 5 && c < 19) continue; ctx.fillRect(q[0] - 0.4, q[1] - h - 6, 0.8, 3); }
    for (const u of [0.02, 0.2, 0.8, 0.98]) { const q = onR(x, y, f, u); statueFig(q[0], q[1] - h - 6, '#cfc3a6'); }
  },
  castle(x, y, def, seed, lit) {
    // round corner turrets, arrow slits and a dark gate with a portcullis
    const B = { l: [x - HW * 0.72, y], b: [x, y + HH * 0.72], r: [x + HW * 0.72, y] };
    for (const c of [B.l, B.b, B.r]) {
      const tg = ctx.createLinearGradient(c[0] - 3.4, 0, c[0] + 3.4, 0); tg.addColorStop(0, '#a59d8e'); tg.addColorStop(0.35, '#c6beae'); tg.addColorStop(1, '#857d70');
      ctx.fillStyle = tg; ctx.beginPath(); ctx.ellipse(c[0], c[1], 3.4, 1.8, 0, 0, Math.PI); ctx.lineTo(c[0] - 3.4, c[1] - 30); ctx.ellipse(c[0], c[1] - 30, 3.4, 1.8, 0, Math.PI, 0, true); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(70,62,52,0.35)'; ctx.lineWidth = 0.25; for (let z = 3; z < 29; z += 2.6) { ctx.beginPath(); ctx.ellipse(c[0], c[1] - z, 3.4, 1.8, 0, 0, Math.PI); ctx.stroke(); for (let m = 0; m < 3; m++) { const u = -2.2 + m * 2 + ((z / 2.6 | 0) % 2), yy = c[1] - z + 1.8 * Math.sqrt(Math.max(0, 1 - (u / 3.4) ** 2)); ctx.beginPath(); ctx.moveTo(c[0] + u, yy); ctx.lineTo(c[0] + u, yy - 2.6); ctx.stroke(); } }
      ctx.fillStyle = '#c4bcad'; ctx.beginPath(); ctx.ellipse(c[0], c[1] - 30, 3.4, 1.8, 0, 0, 7); ctx.fill();
      for (let k = -1; k <= 1; k++) { ctx.fillStyle = ['#b8b0a0', '#a79f8f', '#8f8777'][k + 1]; ctx.fillRect(c[0] + k * 2.2 - 0.75, c[1] - 30.6 + (k ? 0 : 0.7), 1.5, 1.7); }
      ctx.fillStyle = '#3a3630'; ctx.fillRect(c[0] - 0.4, c[1] - 20, 0.8, 4);
    }
    const g = onR(x, y, 0.72, 0.5);
    ctx.fillStyle = '#2b2622'; ctx.beginPath(); ctx.moveTo(g[0] - 3, g[1] + 1.5); ctx.lineTo(g[0] - 3, g[1] - 7); ctx.quadraticCurveTo(g[0], g[1] - 11, g[0] + 3, g[1] - 10); ctx.lineTo(g[0] + 3, g[1] - 1.5); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#6b6258'; ctx.lineWidth = 0.4; for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(g[0] + k * 1.2, g[1] - k * 0.6 + 1); ctx.lineTo(g[0] + k * 1.2, g[1] - k * 0.6 - 8); ctx.stroke(); }
    for (const u of [0.15, 0.3, 0.7, 0.85]) { const q = onR(x, y, 0.72, u); ctx.fillStyle = '#3a3630'; ctx.fillRect(q[0] - 0.4, q[1] - 15, 0.8, 4); }
  },
  guild(x, y, def, seed, lit) {
    if (def.gold) return;
    // Grand-Place: the Gothic town hall tower with its golden Saint Michael rising in front
    const tx = x - 14, ty = y + 7;
    box(tx, ty, 0.16, 0, 46, '#d8cdb5');
    for (let r = 0; r < 3; r++) archWin(onR, tx, ty, 0.16, 0.24, 0.52, 7 + r * 13, 9, lit && r > 0, 'gothic'), archWin(onL, tx, ty, 0.16, 0.24, 0.52, 7 + r * 13, 9, false, 'gothic', '#c4baa4');
    box(tx, ty, 0.12, 46, 12, '#cfc3a6');
    box(tx, ty, 0.08, 58, 10, '#cfc3a6');
    spire8(tx, ty, 68, 2.9, 17, '#cfc3a6');
    ctx.fillStyle = '#e2b23a'; ctx.fillRect(tx - 0.7, ty - 90, 1.4, 6); ctx.beginPath(); ctx.arc(tx, ty - 91, 1, 0, 7); ctx.fill();
    for (const c of [[-3.6, 0], [3.6, 0], [0, 1.8]]) pinnacle(tx + c[0], ty + c[1], 46, 6, '#e6dcc6');
  },
  arch(x, y, def, seed) {
    // the bronze quadriga: four horses abreast, the chariot and Brabant raising the flag
    const z0 = y - 48.4, D = '#4f6a58';
    turned(x - 2.4, z0 - 0.4, 0, [[1.9, 0], [2.1, 1.6], [1.7, 3]], D, { smooth: false });
    statueFig(x - 2.4, z0 - 2.6, D); ctx.strokeStyle = D; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(x - 1.8, z0 - 6); ctx.lineTo(x - 0.6, z0 - 12.5); ctx.stroke(); poly([[x - 0.6, z0 - 12.5], [x + 3, z0 - 11.7], [x + 2.6, z0 - 9.6], [x - 0.95, z0 - 10.4]], shade(D, 0.12), null);
    for (let k = 0; k < 4; k++) {
      const hx = x + 5.2 - k * 2.1, hy = z0 - 0.6 + k * 1, c = shade(D, 0.04 + k * 0.05);
      ctx.strokeStyle = shade(D, -0.2); ctx.lineWidth = 0.42; ctx.beginPath(); for (const [u, v] of [[-1.5, 0], [-1, 0.3], [1, 0.7], [1.7, -0.9]]) { ctx.moveTo(hx + u, hy - 2.4); ctx.lineTo(hx + u + 0.2, hy + v); } ctx.stroke();
      ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(hx, hy - 2.8, 2.1, 0.95, 0.12, 0, 7); ctx.fill();
      poly([[hx + 1.1, hy - 2.7], [hx + 1.9, hy - 5.4], [hx + 2.6, hy - 5.7], [hx + 3.4, hy - 4.9], [hx + 2.5, hy - 4.6], [hx + 2, hy - 2.4]], c, 'rgba(30,44,36,0.5)', 0.2);
    }
  },
  berlaymont(x, y, def, seed, lit) {
    // EU flags in front of the building
    for (const dx of [-6, -2, 2, 6]) { const fx = x + 18 + dx, fy = y + 10 - dx * 0.5; ctx.strokeStyle = '#d9d9d9'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - 18); ctx.stroke(); ctx.fillStyle = '#2f4fa8'; ctx.fillRect(fx, fy - 18, 5, 3); ctx.fillStyle = '#f2c94c'; ctx.fillRect(fx + 2, fy - 17, 1, 1); }
  },
};
function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }

function stepped(B, rh, col) {
  // stepped gable on the front-right end: edge from B.b to B.r
  const pts = [B.b];
  const steps = 3;
  const e = [B.r[0] - B.b[0], B.r[1] - B.b[1]];
  for (let i = 0; i < steps; i++) {
    const u0 = i / (steps * 2), u1 = (i + 1) / (steps * 2), z = rh * (i + 1) / steps;
    pts.push([B.b[0] + e[0] * u0, B.b[1] + e[1] * u0 - z]);
    pts.push([B.b[0] + e[0] * u1, B.b[1] + e[1] * u1 - z]);
  }
  for (let i = steps - 1; i >= 0; i--) {
    const u0 = 1 - (i + 1) / (steps * 2), u1 = 1 - i / (steps * 2), z = rh * (i + 1) / steps;
    pts.push([B.b[0] + e[0] * u0, B.b[1] + e[1] * u0 - z]);
    pts.push([B.b[0] + e[0] * u1, B.b[1] + e[1] * u1 - z]);
  }
  pts.push(B.r);
  poly(pts, col);
}

function battlements(B, col) {
  if (lod) { for (const p of [B.t, B.r, B.b, B.l]) box(p[0], p[1], 0.07, 0, 5, col); return; }
  // merlons all along the wall head, the far sides first; each has a sloping cap that catches the light
  const n = Math.max(2, Math.round(Math.hypot(B.r[0] - B.b[0], B.r[1] - B.b[1]) / 5.2)), f = 0.045;
  const at = [];
  for (const [a, b] of [[B.l, B.t], [B.t, B.r], [B.l, B.b], [B.b, B.r]]) for (let k = 0; k <= n; k++) at.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  at.sort((p, q) => p[1] - q[1]);
  for (const p of at) { box(p[0], p[1], f, 0, 3.4, col); poly([[p[0] - HW * f * 1.25, p[1] - 3.4], [p[0], p[1] + HH * f * 1.25 - 3.4], [p[0] + HW * f * 1.25, p[1] - 3.4], [p[0], p[1] - 4.5]], shade(col, 0.22), 'rgba(60,50,40,0.5)', 0.25); }
}

function gear(x, y, r, a, col) {
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const ang = a + (i / 16) * Math.PI * 2, rr = i % 2 ? r : r * 1.3;
    ctx.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr * 0.6);
  }
  ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#3b2f2a'; ctx.beginPath(); ctx.ellipse(x, y, r * 0.35, r * 0.22, 0, 0, 7); ctx.fill();
}

// ---------- data links: each building pings its nearest lamppost ----------
function drawLinks() {
  const list = buildingsList();
  const lamps = list.filter((b) => BUILDINGS[b.type].kind === 'net' && !b.incident);
  if (!lamps.length) return;
  for (const b of list) {
    const def = BUILDINGS[b.type];
    if (def.kind === 'net' || def.kind === 'fun' || b.incident || !D.covered.has(b.i)) continue;
    let best = null, bd = 1e9;
    for (const l of lamps) { const d = (l.x - b.x) ** 2 + (l.y - b.y) ** 2; if (d < bd) { bd = d; best = l; } }
    if (!best) continue;
    const a = toScreen(b.x + 0.5, b.y + 0.5), c = toScreen(best.x + 0.5, best.y + 0.5);
    const ax = a.x, ay = a.y - 30, cx = c.x, cy = c.y - 50;
    const mx = (ax + cx) / 2, my = Math.min(ay, cy) - 30;
    ctx.strokeStyle = 'rgba(63,182,168,0.35)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, cx, cy); ctx.stroke(); ctx.setLineDash([]);
    // travelling packet (little heart / envelope dot)
    const t = (time * 0.5 + (b.id % 10) / 10) % 1;
    const qx = (1 - t) ** 2 * ax + 2 * (1 - t) * t * mx + t * t * cx, qy = (1 - t) ** 2 * ay + 2 * (1 - t) * t * my + t * t * cy;
    ctx.fillStyle = def.kind === 'dc' ? '#f2c94c' : '#ff8fb1'; ctx.strokeStyle = INK; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(qx, qy, 3, 0, 7); ctx.fill(); ctx.stroke();
  }
}

// move and age all particles (drawObjects paints the ones with a depth); draw the rest on top (bursts, effects)
function stepParticles(dt) {
  let j = 0; const f = Math.min(3, dt * 60);   // speeds are per 1/60 s, whatever the screen's refresh rate
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    p.x += p.vx * f; p.y += p.vy * f; p.vy += p.g * f; p.life -= dt * 0.8;
    if (p.drag) { const k = Math.pow(p.drag, f); p.vx *= k; p.vy *= k; }
    if (p.life > 0) particles[j++] = p;
  }
  particles.length = j;
}
function drawParticles() {
  for (const p of particles) if (p.d == null) drawParticle(p);
  ctx.globalAlpha = 1;
}
function drawParticle(p) {
  {
    ctx.globalAlpha = Math.min(1, p.life);
    // smoke only shows once the fire under it has cooled a little
    if (p.life0 > 1.6 && p.kind === 'puff') ctx.globalAlpha *= Math.min(1, 0.1 + (p.life0 - p.life) * 3.2);
    if (p.kind === 'text') {
      ctx.font = 'bold 14px Fredoka, sans-serif'; ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = '#2f7a45'; ctx.fillText(p.text, p.x, p.y);
    } else if (p.kind === 'puff') {
      // puffs grow as they age; long-lived smoke starts small and billows out
      if (p.life0 == null) p.life0 = p.life;
      const grow = p.life0 > 1.6 ? 0.4 + (1 - p.life / p.life0) * 1.4 : 1.6 - p.life * 0.5;
      if (p.art == null) p.art = (Math.random() * PUFFS) | 0;
      const r = Math.max(0.1, p.r * grow) * 1.6; ctx.drawImage(puffSprite(p.col, p.art), p.x - r, p.y - r, r * 2, r * 2);
    } else if (p.kind === 'paper') {
      // a scrap of confetti tumbling over: it turns its edge to you and back
      const a = p.life * p.sp + p.ph, c = Math.cos(a * 0.6), n = Math.sin(a * 0.6), w = 2.3 * Math.cos(a * 1.7), h = 1.5;
      ctx.fillStyle = p.col; ctx.beginPath(); ctx.moveTo(p.x + w * c - h * n, p.y + w * n + h * c); ctx.lineTo(p.x - w * c - h * n, p.y - w * n + h * c); ctx.lineTo(p.x - w * c + h * n, p.y - w * n - h * c); ctx.lineTo(p.x + w * c + h * n, p.y + w * n - h * c); ctx.closePath(); ctx.fill();
    } else if (p.kind === 'leaf') {
      const a = p.life * 3 + p.ph;
      ctx.globalAlpha = Math.min(1, p.life * 1.5, (p.life0 - p.life) * 4); ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.ellipse(p.x + Math.sin(a) * 3, p.y, 1.3, 0.35 + 0.45 * Math.abs(Math.cos(a)), a * 0.7, 0, 7); ctx.fill();
    } else if (p.kind === 'ring') {
      const u = 1 - p.life / p.life0, r = p.r * (1 - (1 - u) ** 3);
      ctx.globalAlpha = (1 - u) * 0.8; ctx.strokeStyle = p.col; ctx.lineWidth = 2.2 * (1 - u) + 0.3;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * HH / HW, 0, 0, 7); ctx.stroke();
    } else if (p.kind === 'flame') {
      if (p.life0 == null) { p.life0 = p.life; p.art = (Math.random() * 4) | 0; }
      const u = 1 - p.life / p.life0, r = p.r * (0.55 + 0.6 * Math.sin(Math.min(1, u * 1.25) * Math.PI)) * (1 + 0.09 * Math.sin(p.life * 47 + p.art));
      ctx.globalAlpha = Math.min(1, u * 7, (1 - u) * 2.4); ctx.drawImage(flameSprite(p.art), p.x - r * 0.62, p.y - r * 2.1, r * 1.24, r * 2.27);
    } else if (p.kind === 'flash') {
      const u = 1 - p.life / p.life0, r = p.r * (0.6 + u * 0.7);
      ctx.globalAlpha = (1 - u) ** 2; ctx.drawImage(glowSprite('255,244,206', 1), p.x - r, p.y - r, r * 2, r * 2);
    } else if (isHot(p.col)) spark(ctx, p, p.life);
    else {
      if (p.spin == null) { p.spin = Math.random() * 7; p.size = 1.1 + Math.random() * 1.7; p.slab = Math.random() < 0.3 ? 0.18 : 0.65; }
      chunk(ctx, p.x, p.y, p.size, p.spin + p.life * 5, p.spin * 2 + p.life * 8, p.col, p.slab);
    }
  }
  ctx.globalAlpha = 1;
}

// ---------- ambient life: birds, a hot-air balloon, ducks, falling leaves, fireflies, glints and reflections ----------
// Small things that only decorate. They stand still with the game (pause), stay away for players who ask for less motion,
// and are left out on the lightest graphics level.
const life = { key: '', clock: 0, wet: [], lamps: [], glow: [], flocks: [], balloon: { t: -14 } };
const lifeOn = () => !CALM && Q.level > 0;
const fairWeather = () => weather.kind === 'clear' || weather.kind === 'cloudy';
function lifeSites() {
  const key = S.map + '|' + worldGen; if (life.key === key) return life;
  Object.assign(life, { key, wet: [], lamps: [], glow: [], flocks: [] });
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (terrain[x + y * GRID] === 2) life.wet.push([x, y, hash(x * 131 + y * 37)]);
    const h = hash(x * 17 + y * 211); if (isPark(x, y) && h % 5 === 0 && life.glow.length < 40) life.glow.push([x, y, h]);
  }
  // street lamps that stand by the water: their light lies on it
  for (const L of streetLamps) for (const [dx, dy] of [[1, 0], [0, 1]]) for (let k = 1; k < 3; k++) {
    const x = Math.floor(L.gx) + dx * k, y = Math.floor(L.gy) + dy * k; if (!inGrid(x, y)) break;
    if (terrain[x + y * GRID] === 2) { life.lamps.push({ gx: dx ? x + 0.3 : L.gx, gy: dy ? y + 0.3 : L.gy, s: hash(x * 7 + y * 3) % 60 / 10 }); break; }
  }
  const mid = GRID / 2, w = life.wet.length ? life.wet[Math.floor(life.wet.length * 0.45)] : [mid, mid];
  const flock = (kind, n, gx, gy, rx, ry, z, v, a) => life.flocks.push({ kind, n, gx, gy, rx, ry, z, v, a });
  if (mapInfo().desert) flock('vulture', 3, mid, mid, 5, 4, 150, 0.16, 1);
  else if (mapInfo().farm) { flock('crow', 7, mid - 3, mid + 2, 7, 5, 70, 0.3, 0); flock('crow', 4, mid + 6, mid - 5, 4, 5, 90, -0.34, 2); }
  else { if (life.wet.length) flock('gull', 7, w[0], w[1], 6, 4.5, 85, 0.3, 0); flock('pigeon', 11, mid + 2, mid - 1, 6.5, 6, 100, -0.38, 2); }
  return life;
}
const DUCK = [['#8d8f8c', '#1f6b45', '#6a4630'], ['#94724c', '#7c5c3a', '#80603c']];   // drake and duck: body, head, breast
function duck(x, y, k, s) {
  const [body, head, breast] = DUCK[k];
  ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(x, y - 0.8, 1.9, 0.95, 0, 0, 7); ctx.moveTo(x - s * 1.2, y - 1.1); ctx.lineTo(x - s * 2.6, y - 1.8); ctx.lineTo(x - s * 1.3, y - 0.3); ctx.fill();
  ctx.fillStyle = breast; ctx.beginPath(); ctx.ellipse(x + s * 1.1, y - 0.8, 0.8, 0.8, 0, 0, 7); ctx.fill();
  ctx.fillStyle = head; ctx.beginPath(); ctx.arc(x + s * 1.6, y - 2.1, 0.75, 0, 7); ctx.fill(); ctx.fillStyle = '#e8a33a'; ctx.fillRect(x + s * 2.2 - (s < 0 ? 0.9 : 0), y - 2.1, 0.9, 0.35);
}
function pondDucks(x, y, h) {
  for (let k = 0; k < 2; k++) {
    const a = life.clock * (0.22 + (h % 5) * 0.02) * (k ? 1 : -1) + h + k * 2.6, at = (u) => toScreen(x + 0.5 + Math.cos(u) * 0.19, y + 0.55 + Math.sin(u) * 0.12), p = at(a), q = at(a + (k ? 0.1 : -0.1)), s = q.x >= p.x ? 1 : -1;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 0.35;
    for (let j = 0; j < 2; j++) { const u = (life.clock * 0.7 + j / 2) % 1; ctx.globalAlpha = 1 - u; ctx.beginPath(); ctx.ellipse(p.x - s * u * 1.5, p.y, 1.6 + u * 2.6, 0.7 + u * 1.1, 0, 0, 7); ctx.stroke(); } ctx.globalAlpha = 1;
    duck(p.x, p.y + Math.sin(life.clock * 2 + k) * 0.2, k, s);
  }
}
// things with a depth of their own go into the object list, so a building in front hides them
function lifeItems(items, nightOn) {
  if (!lifeOn()) return;
  const Lf = lifeSites(), nf = nightFactor(S.hour + (S._frac || 0)); if (sim.speed) Lf.clock += frameDt;
  if (!mapInfo().farm) for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (isPark(x, y) && parkKind(x, y) === 'pond') items.push({ d: x + y + 1.02, gx: x + 0.5, gy: y + 0.55, fn: () => pondDucks(x, y, hash(x * 5 + y * 71)) });
  if (nightOn && nf > 0.3) {
    for (const L of Lf.lamps) items.push({ d: L.gx + L.gy, gx: L.gx, gy: L.gy, fn: () => {
      const p = toScreen(L.gx, L.gy);
      for (let k = 0; k < 4; k++) lights.push({ glow: true, x: p.x + Math.sin(Lf.clock * 1.7 + k * 1.9 + L.s) * (0.6 + k * 0.45), y: p.y + WD + k * 3.1, r: 5.6 - k * 0.8, ry: 1.5, col: '255,214,140', a: [0.75, 0.55, 0.4, 0.25][k] });
    } });
    if (fairWeather() && !mapInfo().desert && nf > 0.6) for (const [x, y, h] of Lf.glow) items.push({ d: x + y + 1.3, gx: x + 0.5, gy: y + 0.5, fn: () => {
      for (let k = 0; k < 3; k++) {
        const c = Lf.clock * 0.35 + (h >> k) % 50, b = Math.sin(Lf.clock * 1.5 + k * 2.3 + h % 13); if (b < 0) continue;
        const p = toScreen(x + 0.5 + Math.sin(c * 1.3 + k) * 0.42, y + 0.5 + Math.cos(c + k * 2) * 0.42), r = 3.4 * b; lights.push({ glow: true, x: p.x, y: p.y - 5 - Math.sin(c * 2.1) * 4, r, col: '214,255,120', a: 0.95 });
      }
    } });
  }
  // a leaf lets go of a tree now and then, more often when it blows
  if (sim.speed && !mapInfo().desert && S.trees.length && Math.random() < frameDt * (1.6 + (weather.wind || 0) / 8)) {
    const i = S.trees[Math.floor(Math.random() * S.trees.length)], x = i % GRID, y = Math.floor(i / GRID), p = toScreen(x + 0.5, y + 0.5);
    if (!S.tiles[i] && tileInView(x, y)) particles.push({ d: x + y + 1.2, x: p.x + (Math.random() - 0.5) * 9, y: p.y - 17 - Math.random() * 5, vx: 0.08 + (weather.wind || 0) / 120, vy: 0.13, g: 0, life: 1.9, life0: 1.9, ph: Math.random() * 7, kind: 'leaf', col: ['#8fae45', '#c9a23a', '#6f9a3c', '#b8762f'][Math.floor(Math.random() * 4)] });
  }
}
// on the water, under the quays: sun glints by day, rings where rain falls
function drawWaterLife(night) {
  if (!lifeOn()) return;
  const Lf = lifeSites(), rain = weather.kind === 'rain' || weather.kind === 'storm' || weather.kind === 'drizzle', sun = (1 - night) * (1 - (weather.sunBlock || 0) * 0.8);
  if (rain) {
    const rings = [[], [], [], []];
    for (const [x, y, h] of Lf.wet) { if (!tileInView(x, y)) continue; const c = time * 1.5 + (h % 100) / 100, u = c % 1, r = hash(h + Math.floor(c)); rings[Math.floor(u * 4)].push([x + (r % 90 + 5) / 100, y + ((r >> 8) % 90 + 5) / 100, u]); }
    ctx.strokeStyle = '#e6f2fb'; ctx.lineWidth = 0.5;
    rings.forEach((L, k) => { if (!L.length) return; ctx.globalAlpha = 0.75 - k * 0.19; ctx.beginPath(); for (const [gx, gy, u] of L) { const p = toScreen(gx, gy), r = 0.8 + u * 5; ctx.moveTo(p.x + r, p.y + WD); ctx.ellipse(p.x, p.y + WD, r, r * 0.5, 0, 0, 6.29); } ctx.stroke(); });
    ctx.globalAlpha = 1;
  } else if (sun > 0.15) {
    ctx.lineCap = 'round';
    for (const [x, y, h] of Lf.wet) {
      if (h % 3) continue; const c = Lf.clock * 0.42 + (h % 97) / 97, u = c % 1; if (u > 0.34 || !tileInView(x, y)) continue;
      const r = hash(h + Math.floor(c) * 13), b = Math.sin(u / 0.34 * Math.PI), p = toScreen(x + (r % 80 + 10) / 100, y + ((r >> 8) % 80 + 10) / 100), l = 3.4 * b, Y = p.y + WD;
      inkAt(b * sun, p.x - l, Y, p.x + l, Y); inkAt(b * sun, p.x, Y - l * 0.7, p.x, Y + l * 0.7);
    }
    inkFlush('#fffdf0', 0.55); ctx.lineCap = 'butt';
  }
}
const FEATHER = { gull: ['#ffffff', '#c3cad2', 1.15], pigeon: ['#8b93a1', '#6b7484', 0.85], crow: ['#23242a', '#33353c', 1], vulture: ['#3a2c22', '#54402f', 2.1] };
function bird(x, y, dx, flap, kind, a) {
  const [body, wing, s] = FEATHER[kind], w = 4.1 * s, up = flap * 2.6 * s, f = dx >= 0 ? 1 : -1;
  ctx.globalAlpha = a; ctx.strokeStyle = wing; ctx.lineWidth = 0.95 * s; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x - w, y - up * 0.7 + 0.8 * s); ctx.quadraticCurveTo(x - w * 0.5, y - up - 0.6 * s, x, y); ctx.quadraticCurveTo(x + w * 0.5, y - up - 0.6 * s, x + w, y - up * 0.7 + 0.8 * s); ctx.stroke();
  ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(x + f * 0.4 * s, y + 0.2 * s, 1.75 * s, 0.75 * s, f * 0.15, 0, 7); ctx.fill();
  ctx.lineCap = 'butt';
}
function drawSkyLife(dt, night) {
  if (!lifeOn()) return;
  const Lf = lifeSites(), c = Lf.clock, dry = fairWeather() || weather.kind === 'fog', show = Math.max(0, 1 - night * 1.6);
  if (dry && show > 0) for (const F of Lf.flocks) {
    const glide = F.kind === 'vulture' || F.kind === 'gull', P = [];
    for (let i = 0; i < F.n; i++) {
      // each bird trails the leader a little to one side, and nobody keeps the line perfectly
      const a = F.a + c * F.v - Math.sign(F.v) * i * (F.kind === 'vulture' ? 1.9 : 0.075), o = ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.17) + Math.sin(c * 0.9 + i * 2.4) * 0.16, w = 1 + 0.18 * Math.sin(a * 2.3 + F.a);
      const gx = F.gx + Math.cos(a) * (F.rx * w + o), gy = F.gy + Math.sin(a) * (F.ry * w + o), dgx = -Math.sin(a) * F.rx * Math.sign(F.v), dgy = Math.cos(a) * F.ry * Math.sign(F.v), p = toScreen(gx, gy);
      const beat = c * (glide ? 7 : 13) + i * 1.3, rest = glide ? Math.max(0, Math.sin(c * 0.5 + i * 0.8 + F.a)) : 0.15;
      P.push([p.x, p.y, F.z + Math.sin(c * 0.8 + i) * 4, dgx - dgy, Math.sin(beat) * (1 - rest) + 0.35 * rest]);
    }
    ctx.fillStyle = '#141c28'; ctx.globalAlpha = 0.16 * show; ctx.beginPath(); for (const [x, y] of P) { ctx.moveTo(x + 2.4, y); ctx.ellipse(x, y, 2.4, 1, 0, 0, 6.29); } ctx.fill();
    for (const [x, y, z, dx, fl] of P) bird(x, y - z, dx, fl, F.kind, show);
    ctx.globalAlpha = 1;
  }
  drawBalloon(Lf.balloon, sim.speed ? dt : 0, night);
}
// a striped hot-air balloon that drifts across the city every few minutes, in calm and dry weather only
const BALLOON_T = 95, GORES = ['#d8453c', '#fbf1dc', '#e8a33a', '#fbf1dc', '#2f6f8f', '#fbf1dc', '#d8453c'];
function drawBalloon(b, dt, night) {
  if (mapInfo().desert) return;
  if (b.t < 0) { b.t += dt; if (b.t >= 0) { if (!fairWeather() || (weather.wind || 0) > 30) b.t = -30; else { b.t = 0; b.y = GRID * (0.25 + Math.random() * 0.5); } } if (b.t < 0) return; }
  b.t += dt; if (b.t > BALLOON_T) { b.t = -70 - Math.random() * 60; return; }
  const u = b.t / BALLOON_T, gx = -5 + u * (GRID + 10), gy = b.y + Math.sin(u * 5) * 1.5, p = toScreen(gx, gy), z = 175 + Math.sin(b.t * 0.35) * 10, edge = Math.min(1, u * 14, (1 - u) * 14);
  const X = p.x, Y = p.y - z, R = 23, tilt = Math.sin(b.t * 0.6) * 0.035;
  if (gx > 0 && gx < GRID) { ctx.globalAlpha = 0.5 * edge * (1 - night * 0.7); ctx.drawImage(glowSprite('20,28,44', 0.55), p.x - 26, p.y - 13, 52, 26); }
  ctx.save(); ctx.globalAlpha = edge; ctx.translate(X, Y); ctx.rotate(tilt);
  const half = (w) => { ctx.moveTo(0, -R * 1.02); ctx.bezierCurveTo(w * 1.36, -R * 1.02, w * 1.3, R * 0.35, w * 0.2, R * 1.12); };
  // gores from the outside in, each a narrower slice of the same outline
  const n = GORES.length;
  for (let k = 0; k < n; k++) { const a0 = R * Math.cos(k / n * Math.PI), a1 = R * Math.cos((k + 1) / n * Math.PI); ctx.fillStyle = GORES[k]; ctx.beginPath(); half(-a0); ctx.lineTo(-a1 * 0.2, R * 1.12); ctx.bezierCurveTo(-a1 * 1.3, R * 0.35, -a1 * 1.36, -R * 1.02, 0, -R * 1.02); ctx.fill(); }
  const sh = ctx.createLinearGradient(-R, 0, R, 0); sh.addColorStop(0, 'rgba(255,255,255,0.22)'); sh.addColorStop(0.4, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(30,20,30,0.34)');
  ctx.fillStyle = sh; ctx.beginPath(); half(-R); ctx.lineTo(R * 0.2, R * 1.12); ctx.bezierCurveTo(R * 1.3, R * 0.35, R * 1.36, -R * 1.02, 0, -R * 1.02); ctx.fill();
  const fire = Math.max(0, Math.sin(b.t * 0.9)) ** 3;
  ctx.strokeStyle = 'rgba(60,45,30,0.8)'; ctx.lineWidth = 0.4; ctx.beginPath(); for (const d of [-1, 1]) { ctx.moveTo(d * R * 0.2, R * 1.12); ctx.lineTo(d * 3, R * 1.12 + 8); } ctx.stroke();
  if (fire > 0.05) { ctx.fillStyle = '#ffb63f'; ctx.beginPath(); ctx.ellipse(0, R * 1.12 + 3.2 - fire * 2, 0.9, 1 + fire * 2.8, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#fff3c0'; ctx.beginPath(); ctx.ellipse(0, R * 1.12 + 3.8 - fire, 0.45, 0.6 + fire * 1.4, 0, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#8a5f34'; ctx.fillRect(-3.3, R * 1.12 + 8, 6.6, 4.6); ctx.fillStyle = '#6d4826'; ctx.fillRect(0.6, R * 1.12 + 8, 2.7, 4.6); ctx.fillStyle = '#b58850'; ctx.fillRect(-3.6, R * 1.12 + 7.5, 7.2, 1);
  for (const [d, col] of [[-1.5, '#2f4f7a'], [1.3, '#c0392b']]) { ctx.fillStyle = col; ctx.fillRect(d - 0.7, R * 1.12 + 5.6, 1.4, 2); ctx.fillStyle = '#e8bf98'; ctx.beginPath(); ctx.arc(d, R * 1.12 + 5, 0.75, 0, 7); ctx.fill(); }
  ctx.restore();
  if (night > 0.1 && fire > 0.05) { lights.push({ glow: true, x: X, y: Y + 4, r: 34 * (0.7 + fire * 0.3), col: '255,170,80', a: 0.5 }); lights.push({ glow: true, x: X, y: Y + R + 6, r: 9, col: '255,214,140', a: 0.95 }); }
}
sim.life = () => life; sim.balloon = () => life.balloon;   // for checking from the console

function drawHover() {
  const h = ui.hover; if (!h) return;
  const p = toScreen(h.x + 0.5, h.y + 0.5);
  const ok = h.ok;
  if (ui.tool?.startsWith('disaster:')) {
    // show the area the disaster will hit
    const dz = DISASTERS[ui.tool.slice(9)], r = dz.radius, pulse = 1 + Math.sin(time * 6) * 0.03;
    ctx.fillStyle = 'rgba(224,90,90,0.22)'; ctx.strokeStyle = 'rgba(200,40,40,0.95)'; ctx.lineWidth = 3.5; ctx.setLineDash([10, 7]);
    ctx.beginPath(); ctx.ellipse(p.x, p.y, r * HW * 1.41 * pulse, r * HH * 1.41 * pulse, 0, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = '26px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(dz.icon, p.x, p.y - 30);
    return;
  }
  const col = ui.tool === 'bulldoze' ? 'rgba(224,90,90,0.45)' : ok ? 'rgba(255,255,255,0.5)' : 'rgba(224,90,90,0.35)';
  poly([[p.x, p.y - HH], [p.x + HW, p.y], [p.x, p.y + HH], [p.x - HW, p.y]], col, '#3b2f2a', 2);
  if (ui.tool && ui.tool !== 'bulldoze' && ok) {
    ctx.globalAlpha = 0.55;
    const def = BUILDINGS[ui.tool];
    tall(p, () => { (STYLES[styleOf(def)] || STYLES.gable)(p.x, p.y, def, 7, false, { i: -1, id: 7 }); LIVE[styleOf(def)]?.(p.x, p.y, def, 7, false, { i: -1, id: 7 }); });
    ctx.globalAlpha = 1;
    if (def.radius) {
      ctx.strokeStyle = 'rgba(63,182,168,0.9)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.ellipse(p.x, p.y, def.radius * HW * 1.4, def.radius * HH * 1.4, 0, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    }
  }
}

// ---------- weather effects (screen space, on top of the city) ----------
const drops = [];
let flash = 0, nextBolt = 4;
function drawWeather(dt, night) {
  const k = weather.kind, wind = Math.min(60, weather.wind || 0);
  ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // overcast tint over the whole scene
  if (weather.gloom) { ctx.fillStyle = `rgba(70,82,100,${weather.gloom * 0.22 * (1 - night * 0.5)})`; ctx.fillRect(0, 0, W, H); }
  // drifting cloud shadows over the board
  if (night < 0.8 && Q.level > 0) {
    // they lie on the board, so they move along with it; on a clear day only a faint one now and then
    const sb = weather.sunBlock || 0, n = sb > 0.3 ? 5 : 2, span = GRID * HW * 2 + 900, spr = glowSprite('26,34,56', 1), mid = toScreen(GRID / 2, GRID / 2);
    ctx.globalAlpha = (0.1 + 0.08 * sb) * (1 - night);
    for (let i = 0; i < n; i++) {
      const x = mid.x + ((time * (7 + wind * 0.4) + i * span / n + i * 137) % span) - span / 2, y = mid.y + ((i * 0.381 + 0.2) % 1 - 0.5) * GRID * HH * 1.3;
      const sx = W / 2 + (x + cam.x) * cam.z, sy = H / 2 + (y + cam.y) * cam.z, w = (300 + (i % 3) * 90) * cam.z, h = w * 0.4;
      if (sx + w > 0 && sx - w < W && sy + h > 0 && sy - h < H) ctx.drawImage(spr, sx - w, sy - h, w * 2, h * 2);
    }
    ctx.globalAlpha = 1;
  }
  if (k === 'fog') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(235,238,240,0.05)'); g.addColorStop(0.6, 'rgba(235,238,240,0.14)'); g.addColorStop(1, 'rgba(235,238,240,0.22)');   // light enough to keep the board readable
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 6; i++) {
      const x = ((time * 12 + i * 260) % (W + 500)) - 250;
      const y = H * (0.3 + i * 0.11) + Math.sin(time * 0.3 + i * 2) * 8; ctx.drawImage(glowSprite('245,247,248', 0.3), x - 380, y - 70, 760, 140);
    }
  }
  const want = k === 'snow' ? 260 : k === 'rain' ? 380 : k === 'storm' ? 520 : k === 'drizzle' ? 140 : 0;
  while (drops.length < want) drops.push({ x: Math.random() * W, y: Math.random() * H, s: 0.6 + Math.random() * 0.8, ph: Math.random() * 7 });
  if (drops.length > want) drops.length = want;
  const slant = (k === 'storm' ? 0.45 : 0.15) + wind / 120;
  if (k === 'snow') {
    // near flakes are big, soft and quick, far ones small and slow
    const flake = glowSprite('255,255,255', 1);
    for (const d of drops) {
      d.y += (28 + 22 * d.s) * dt; d.x += (Math.sin(time + d.ph) * 14 + wind * 0.8) * dt;
      if (d.y > H) { d.y = -5; d.x = Math.random() * W; } if (d.x > W) d.x = 0;
      const r = 1.2 + d.s ** 3 * 2.9; ctx.globalAlpha = 0.95 - d.s * 0.22; ctx.drawImage(flake, d.x - r * 1.5, d.y - r * 1.5, r * 3, r * 3);
    }
    ctx.globalAlpha = 1;
  } else if (want) {
    const near = new Path2D(), mid = new Path2D(), back = new Path2D();
    const sp = k === 'drizzle' ? 420 : 760;
    for (const d of drops) {
      d.y += sp * d.s * dt; d.x += sp * d.s * slant * dt;
      if (d.y > H) {
        // splash where the drop lands
        if (Math.random() < 0.25) splash.length < 160 && splash.push({ gx: Math.random() * GRID, gy: Math.random() * GRID, t: 0 });
        d.y = -20; d.x = Math.random() * (W + 200) - 200;
      }
      const l = (k === 'drizzle' ? 7 : 13) * d.s;
      const sheet = d.s > 1.13 ? near : d.s > 0.86 ? mid : back, q = d.s > 1.13 ? 1.6 : 1;
      sheet.moveTo(d.x, d.y); sheet.lineTo(d.x - l * q * slant, d.y - l * q);
    }
    for (const [sheet, w, a] of [[back, 0.8, 0.42], [mid, 1.2, 0.66], [near, 1.9, 0.6]]) { ctx.strokeStyle = `rgba(215,230,245,${a})`; ctx.lineWidth = w; ctx.stroke(sheet); }
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(220,235,250,0.6)';
    for (let i = splash.length - 1; i >= 0; i--) {
      const s = splash[i]; s.t += dt * 3;
      if (s.t > 1) { splash.splice(i, 1); continue; }
      const p = toScreen(s.gx, s.gy), x = W / 2 + (p.x + cam.x) * cam.z, y = H / 2 + (p.y + cam.y) * cam.z, r = (1 + s.t * 4) * Math.min(2.4, cam.z);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      ctx.globalAlpha = 1 - s.t; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.5, 0, 0, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (k === 'storm') {
    nextBolt -= dt;
    if (nextBolt < 0) { flash = 1; nextBolt = 3 + Math.random() * 6; bolt = { tree: makeBolt(W * (0.2 + Math.random() * 0.6), -10, H * (0.5 + Math.random() * 0.25)) }; }
    if (flash > 0) {
      ctx.fillStyle = `rgba(226,234,255,${flash * 0.34})`; ctx.fillRect(0, 0, W, H);
      if (bolt && flash > 0.12) drawBolt(ctx, bolt.tree, Math.min(1, flash * 1.3));
      flash -= dt * 2.2;
    }
  }
  ctx.restore();
}
const splash = [];
let bolt = null;


// ---------- photo mode: miniature (tilt-shift) lens, grain, colour grade, vignette ----------
export const photo = { on: true };
try { if (localStorage.getItem('uptime-city-photo') === '0') photo.on = false; } catch {}
export function togglePhoto() { photo.on = !photo.on; try { localStorage.setItem('uptime-city-photo', photo.on ? '1' : '0'); } catch {} return photo.on; }
let grainPat = null;
function grain() {
  if (grainPat) return grainPat;
  const c = document.createElement('canvas'); c.width = c.height = 96;
  const g = c.getContext('2d'), d = g.createImageData(96, 96);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 18; }
  g.putImageData(d, 0, 0);
  return (grainPat = ctx.createPattern(c, 'repeat'));
}
// The grade and vignette are two page layers over the canvas instead of canvas drawing: a full-screen soft-light
// fill and a radial gradient every frame made the browser re-composite the whole canvas (about 40% of a laptop frame).
// The compositor blends the layers for free.
let fxEls = null, fxKey = '';
function postFX(night) {
  if (!fxEls) {
    const mk = (css) => { const d = document.createElement('div'); d.setAttribute('aria-hidden', 'true'); d.style.cssText = 'position:absolute;pointer-events:none;' + css; cv.parentElement.appendChild(d); return d; };
    fxEls = [mk('mix-blend-mode:soft-light;'), mk('')];
  }
  const mid = toScreen(GRID / 2, GRID / 2).y;
  const fy = Math.round((Math.max(0.2, Math.min(0.8, (H / 2 + (mid + cam.y) * cam.z) / H)) || 0.5) * 50) / 50;
  const key = (night > 0.5 ? 'n' : 'd') + fy + ',' + cv.offsetLeft + ',' + cv.offsetTop + ',' + cv.clientWidth + 'x' + cv.clientHeight + (photo.on ? 1 : 0);
  if (key === fxKey) return;
  fxKey = key;
  const box = 'left:' + cv.offsetLeft + 'px;top:' + cv.offsetTop + 'px;width:' + cv.clientWidth + 'px;height:' + cv.clientHeight + 'px;';
  fxEls[0].style.cssText = 'position:absolute;pointer-events:none;mix-blend-mode:soft-light;' + box + 'background:' + (night > 0.5 ? 'rgba(90,110,190,0.25)' : 'rgba(255,196,130,0.22)');
  fxEls[1].style.cssText = 'position:absolute;pointer-events:none;' + box + 'background:radial-gradient(farthest-corner at 50% ' + fy * 100 + '%, rgba(20,14,8,0) 35%, rgba(20,14,8,0.42) 100%)';
  for (const e of fxEls) e.style.display = photo.on ? '' : 'none';
}

// =====================================================================================================
// ---------- Friedensdaal: the Amish farming valley ----------
// Fields instead of parks, farmhouses and barns instead of a city, horse-and-buggy traffic, and people
// in plain dress at work: quilting, hanging out the wash, raising a barn, ploughing, selling pies.
// =====================================================================================================

// On the farm map the buildable buildings are drawn as their Amish-country counterparts.
const AMISH_STYLE = {
  gable: 'farmhouse', brown: 'farmhouse', lofts: 'farmhouse', lamp: 'lantern', factory: 'workbarn', workshop: 'workbarn',
  shop: 'stand', wind: 'windpump', warehouse: 'bankbarn', sky: 'silo', station: 'vendu', cathedral: 'meetinghouse',
  plant: 'watermill', park: 'orchard',
};
function styleOf(def) { return (mapInfo().farm && AMISH_STYLE[def.style]) || def.style; }

// ---------- fields ----------
const CROPS = ['corn', 'wheat', 'hay', 'pasture', 'plowed', 'tobacco', 'corn', 'pasture'];
const CROP_GROUND = { corn: '#7c9a4a', wheat: '#d8bf6a', hay: '#a9b765', pasture: '#7fb25a', plowed: '#8a6a4a', tobacco: '#6f9a4f' };
// one crop per block of field, so a field reads as one field and neighbouring fields differ (a patchwork)
function cropAt(x, y) { return CROPS[hash(((x / 5) | 0) * 13 + ((y / 5) | 0) * 29 + 7) % CROPS.length]; }
function fieldRows() {
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (!(inGrid(x, y) && isPark(x, y))) continue;
    const c = cropAt(x, y), along = (((x / 5) | 0) + ((y / 5) | 0)) % 2;   // rows run one way or the other per field
    const row = (k, w, col) => { ctx.fillStyle = col; if (along) ctx.fillRect(x, y + k, 1, w); else ctx.fillRect(x + k, y, w, 1); };
    if (c === 'corn') for (let k = 0.04; k < 1; k += 0.2) row(k, 0.09, '#557a30');
    else if (c === 'tobacco') for (let k = 0.05; k < 1; k += 0.25) row(k, 0.13, '#4e7a34');
    else if (c === 'wheat') for (let k = 0; k < 1; k += 0.12) row(k, 0.04, 'rgba(160,120,40,0.35)');
    else if (c === 'hay') for (let k = 0; k < 1; k += 0.33) row(k, 0.12, 'rgba(225,215,140,0.55)');   // mown swaths drying
    else if (c === 'plowed') for (let k = 0; k < 1; k += 0.1) row(k, 0.045, 'rgba(60,40,25,0.35)');
    else { ctx.fillStyle = 'rgba(255,255,255,0.05)'; if ((x + y) % 2) ctx.fillRect(x, y, 1, 1); }
  }
}
// things standing in the fields: corn stalks, wheat shocks, hay bales, tobacco, grazing cows and a plough team
function fieldItems(items, x, y, h) {
  const c = cropAt(x, y), add = (gx, gy, fn, occ, id) => { const it = { d: gx + gy, gx, gy, occ, fn }; items.push(id ? still(it, id + x + ',' + y) : it); };
  if (c === 'corn') add(x + 0.5, y + 0.5, () => cornStalks(x, y, h), true);
  else if (c === 'tobacco') add(x + 0.5, y + 0.5, () => tobaccoPlants(x, y, h), false, 'ft');
  else if (c === 'wheat' && h % 2) add(x + 0.5, y + 0.5, () => shocks(x, y, h), false, 'fs');
  else if (c === 'hay' && h % 3 === 0) add(x + 0.55, y + 0.5, () => haybales(x, y, h), false, 'fh');
  else if (c === 'pasture' && h % 3 === 0) { const g = grazePos(x, y, h); add(g.gx, g.gy, () => cow(x, y, h)); }
  else if (c === 'plowed' && h % 5 === 0) { const p = plowPos(x, y, h); add(p.gx, p.gy, () => plowTeam(x, y, h), true); }
}
function cornStalks(x, y, h) {
  const along = (((x / 5) | 0) + ((y / 5) | 0)) % 2, sway = Math.sin(time * (1.4 + (weather.wind || 0) / 14) + h) * (0.6 + (weather.wind || 0) / 14);
  // one path per colour for the whole patch: stalks, leaves, tassels
  const P = [];
  for (let r = 0; r < 5; r++) for (let k = 0; k < 3; k++) {
    const u = 0.08 + r * 0.2, w = 0.2 + k * 0.3, p = along ? toScreen(x + w, y + u) : toScreen(x + u, y + w);
    P.push([p.x, p.y, 8 + ((h >> (r + k)) & 3)]);
  }
  ctx.strokeStyle = '#4f7a2a'; ctx.lineWidth = 0.9; ctx.beginPath();
  for (const [X, Y, H] of P) { ctx.moveTo(X, Y); ctx.quadraticCurveTo(X + sway * 0.4, Y - H * 0.6, X + sway, Y - H); }
  ctx.stroke();
  ctx.strokeStyle = '#6a9a3a'; ctx.lineWidth = 0.6; ctx.beginPath();
  for (const [X, Y, H] of P) { ctx.moveTo(X, Y - H * 0.45); ctx.lineTo(X - 2.2 + sway * 0.3, Y - H * 0.35); ctx.moveTo(X, Y - H * 0.6); ctx.lineTo(X + 2.2 + sway * 0.5, Y - H * 0.55); }
  ctx.stroke();
  ctx.fillStyle = '#e8cf7a'; ctx.beginPath();
  for (const [X, Y, H] of P) ctx.rect(X + sway - 0.4, Y - H - 1.6, 0.8, 1.8);   // tassels
  ctx.fill();
}
function tobaccoPlants(x, y, h) {
  const along = (((x / 5) | 0) + ((y / 5) | 0)) % 2;
  for (let r = 0; r < 4; r++) for (let k = 0; k < 3; k++) {
    const u = 0.12 + r * 0.25, w = 0.2 + k * 0.3, p = along ? toScreen(x + w, y + u) : toScreen(x + u, y + w);
    for (const [dx, dy, a] of [[-2, -2.2, -0.5], [2, -2.4, 0.5], [0, -4.2, 0]]) { ctx.fillStyle = a ? '#4d7f33' : '#5f9440'; ctx.beginPath(); ctx.ellipse(p.x + dx, p.y + dy, 2.2, 1.1, a, 0, 7); ctx.fill(); }
  }
}
function shocks(x, y, h) {
  // wheat sheaves stood together in shocks to dry, the old way
  for (let k = 0; k < 3; k++) {
    const p = toScreen(x + 0.22 + k * 0.28, y + 0.3 + ((h >> k) & 1) * 0.35);
    poly([[p.x - 3.2, p.y], [p.x - 0.6, p.y - 8.5], [p.x + 0.6, p.y - 8.5], [p.x + 3.2, p.y]], '#d9b24f', 'rgba(110,80,30,0.5)', 0.5);
    ctx.strokeStyle = 'rgba(120,85,30,0.6)'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(p.x - 1.7, p.y - 4); ctx.lineTo(p.x + 1.7, p.y - 4); ctx.stroke();
    ctx.strokeStyle = '#e8cf7a'; ctx.beginPath(); for (let j = -1; j <= 1; j++) { ctx.moveTo(p.x, p.y - 8.5); ctx.lineTo(p.x + j * 1.8, p.y - 10.5); } ctx.stroke();
  }
}
function haybales(x, y, h) {
  for (let k = 0; k < 2; k++) {
    const p = toScreen(x + 0.3 + k * 0.4, y + 0.35 + ((h >> k) & 1) * 0.3);
    box(p.x, p.y, 0.09, 0, 3.4, '#e3cf7a');
    ctx.strokeStyle = 'rgba(120,90,40,0.6)'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(p.x - 2.4, p.y - 1); ctx.lineTo(p.x + 2.4, p.y - 2.2); ctx.stroke();
  }
}
// a Holstein grazing: wanders slowly round its spot, head down most of the time
function grazePos(x, y, h) { const a = time * 0.05 + h; return { gx: x + 0.5 + Math.cos(a) * 0.22, gy: y + 0.5 + Math.sin(a * 1.3) * 0.22 }; }
function cow(x, y, h) {
  const g = grazePos(x, y, h), dir = Math.cos(time * 0.05 * 1.3 + h) > 0 ? 1 : -1, graze = Math.sin(time * 0.7 + h) > -0.3;
  cowModel(g.gx, g.gy, dir, h, graze);
}
// two mules pulling a walking plough, the farmer behind holding the handles and the lines
function plowPos(x, y, h) { const s = (time * 0.04 + (h % 97) / 97) % 2, u = s < 1 ? s : 2 - s; return { gx: x + 0.12 + u * 0.76, gy: y + 0.5, dir: s < 1 ? 1 : -1 }; }
function plowTeam(x, y, h) {
  const P = plowPos(x, y, h), p = toScreen(P.gx, P.gy), dir = P.dir, d = [HW / Math.hypot(HW, HH) * dir, HH / Math.hypot(HW, HH) * dir];
  const at = (u, v = 0) => [p.x + d[0] * u - d[1] * v * 0.6, p.y + d[1] * u + d[0] * v * 0.3];
  // fresh furrow behind
  ctx.strokeStyle = 'rgba(60,40,25,0.55)'; ctx.lineWidth = 1.2; const f0 = at(-8), f1 = at(-22); ctx.beginPath(); ctx.moveTo(f0[0], f0[1]); ctx.lineTo(f1[0], f1[1]); ctx.stroke();
  const ph = time * 7 + h;
  for (const v of [-2, 2]) { const m = at(9, v); horse(m[0], m[1], { d, col: '#6b5040', mane: '#3a2a20', ph: ph + v, s: 0.8, mule: true }); }
  const pl = at(-4); ctx.strokeStyle = '#3a2a20'; ctx.lineWidth = 0.7;
  ctx.beginPath(); ctx.moveTo(pl[0], pl[1] - 1); ctx.lineTo(at(4)[0], at(4)[1] - 5); ctx.stroke();                              // traces to the team
  ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pl[0], pl[1]); ctx.lineTo(pl[0] - d[0] * 5, pl[1] - d[1] * 5 - 5); ctx.stroke();   // plough handles
  ctx.fillStyle = '#5a5e66'; ctx.beginPath(); ctx.moveTo(pl[0] + d[0] * 2, pl[1] + d[1] * 2); ctx.lineTo(pl[0], pl[1] - 2); ctx.lineTo(pl[0] - d[0] * 1.5, pl[1] + 0.5); ctx.fill();
  const fm = at(-10); folk(fm[0], fm[1], { pose: 'walk', ph, beard: true, shirt: '#9fc3e0', hat: 'straw', dir, reins: true });
  if (!ghost && sim.speed && Math.random() < 0.08) particles.push({ x: pl[0], y: pl[1], vx: -d[0] * 0.2, vy: -0.15, life: 0.7, col: 'rgba(110,80,50,0.5)', kind: 'puff', g: 0, r: 1.2 });
}

// ---------- covered bridges: every bridge in the valley is a red covered bridge ----------
// A covered bridge is one object drawn at the middle of its tile, so a buggy or walker crossing it would be
// painted over its front wall. Hide the mover while its middle is on the bridge, or while one end (horse or
// cart) pokes into a bridge that is drawn before it. An end behind the bridge is already covered by it.
const onBridge = (gx, gy) => terrain[Math.floor(gx) + Math.floor(gy) * GRID] === 4;
function insideCoveredBridge(m, gx, gy) {
  if (onBridge(gx, gy)) return true;
  const dx = (m.nx - m.px) * 0.32, dy = (m.ny - m.py) * 0.32;
  for (const [ex, ey] of [[gx + dx, gy + dy], [gx - dx, gy - dy]])
    if (onBridge(ex, ey) && Math.floor(ex) + Math.floor(ey) + 1.02 < gx + gy) return true;
  return false;
}
// ---------- roadside things in an Amish valley ----------
// Only where they belong: a mailbox at every house on the road, a hand-painted stand sign at some farms, a
// hitching rail with a tied horse at each workshop, and at a few crossroads a yellow buggy warning sign or the
// phone shanty the neighbours share (there is no telephone in an Amish house).
const STAND_SIGNS = ['OIER', 'HUNNICH', 'QUILTS', 'ERDBEERE', 'NET SUNNDAAGS', 'EPPELBUTTER', 'BLUMME'];
function farmSigns(items) {
  const roadAt = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID && terrain[x + y * GRID] === 1;
  for (const b of buildingsList()) {
    if (b.type !== 'farmhouse' && b.type !== 'dawdihaus' && b.type !== 'schop') continue;
    const dir = [[1, 0], [0, 1], [-1, 0], [0, -1]].find(([dx, dy]) => roadAt(b.x + dx, b.y + dy));
    if (!dir) continue;
    const [dx, dy] = dir, h = hash(b.id * 13 + 5), side = h % 2 ? 1 : -1;
    const at = (along, out) => ({ gx: b.x + 0.5 + dx * out - dy * along, gy: b.y + 0.5 + dy * out + dx * along });
    const add = (q, fn) => items.push({ d: q.gx + q.gy, gx: q.gx, gy: q.gy, fn });
    if (b.type === 'schop') { const q = at(-side * 0.1, 0.4); add(q, () => hitchRail(q.gx, q.gy, dx, dy, h)); continue; }
    const m = at(side * 0.34, 0.44); add(m, () => mailbox(m.gx, m.gy, h));
    if (b.type === 'farmhouse' && h % 3 === 0) { const q = at(-side * 0.3, 0.42); add(q, () => standSign(q.gx, q.gy, STAND_SIGNS[(h >>> 2) % STAND_SIGNS.length])); }
  }
  // crossroads: a buggy warning sign on one corner, or the shared phone shanty
  for (let y = 1; y < GRID - 1; y++) for (let x = 1; x < GRID - 1; x++) {
    if (!roadAt(x, y)) continue;
    const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => roadAt(x + dx, y + dy)).length;
    if (n < 3) continue;
    const h = hash(x * 31 + y * 977);
    if (h % 3 === 0) { const gx = x + 1.08, gy = y + 1.08; if (!S.tiles[(x + 1) + (y + 1) * GRID]) items.push(still({ d: gx + gy, gx, gy, fn: () => buggySign(gx, gy) }, 'bs' + gx + ',' + gy)); }
    else if (h % 7 === 1) { const gx = x - 0.25, gy = y + 1.3; if (!S.tiles[(x - 1) + (y + 1) * GRID] && terrain[(x - 1) + (y + 1) * GRID] === 0) items.push({ d: gx + gy, gx, gy, occ: true, fn: () => phoneShanty(gx, gy) }); }
  }
}
// a post with a small box and a red flag
function mailbox(gx, gy, h) {
  const p = toScreen(gx, gy);
  ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 0.4, 2, 0.7, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#7a5a3a'; ctx.fillRect(p.x - 0.4, p.y - 6, 0.8, 6);
  ctx.fillStyle = h % 4 ? '#2b2d31' : '#e8e4da'; ctx.fillRect(p.x - 2, p.y - 8, 4, 2.2);
  ctx.beginPath(); ctx.arc(p.x, p.y - 8, 2, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#c8202f'; ctx.fillRect(p.x + 1.7, p.y - 10, 0.5, 2.4); ctx.fillRect(p.x + 1.7, p.y - 10, 1.4, 0.9);
}
// a hand-painted board on two stakes, black letters on white
function standSign(gx, gy, text) {
  const p = toScreen(gx, gy), w = Math.max(9, text.length * 1.9);
  ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 0.4, w / 2, 0.8, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#7a5a3a'; ctx.fillRect(p.x - w / 2 + 1, p.y - 7, 0.7, 7); ctx.fillRect(p.x + w / 2 - 1.7, p.y - 7, 0.7, 7);
  ctx.fillStyle = '#f4f1e8'; ctx.strokeStyle = 'rgba(40,30,20,0.6)'; ctx.lineWidth = 0.3;
  ctx.fillRect(p.x - w / 2, p.y - 10.5, w, 4.4); ctx.strokeRect(p.x - w / 2, p.y - 10.5, w, 4.4);
  ctx.fillStyle = '#1e1f22'; ctx.font = 'bold 3px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, p.x, p.y - 8.2); ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
}
// yellow diamond with a black horse-and-buggy, on a grey post
function buggySign(gx, gy) {
  const p = toScreen(gx, gy), cy = p.y - 11;
  ctx.fillStyle = '#8a8d92'; ctx.fillRect(p.x - 0.35, p.y - 9, 0.7, 9);
  poly([[p.x, cy - 3.6], [p.x + 3.6, cy], [p.x, cy + 3.6], [p.x - 3.6, cy]], '#f2c230', '#1e1f22', 0.4);
  ctx.fillStyle = '#1e1f22';
  ctx.fillRect(p.x - 2.2, cy - 1.2, 1.9, 1.5);                                       // buggy box
  ctx.beginPath(); ctx.arc(p.x - 1.3, cy + 0.9, 0.6, 0, 7); ctx.fill();             // wheel
  ctx.fillRect(p.x - 0.2, cy - 0.6, 1.8, 0.7);                                      // horse body
  ctx.fillRect(p.x + 1.3, cy - 1.4, 0.5, 0.9);                                      // head
  ctx.fillRect(p.x + 0.1, cy + 0.1, 0.3, 1); ctx.fillRect(p.x + 1.2, cy + 0.1, 0.3, 1);   // legs
}
// the phone shanty: a little white shed on the corner with a door, a pitched roof and a bench
function phoneShanty(gx, gy) {
  const p = toScreen(gx, gy);
  const B = box(p.x, p.y, 0.1, 0, 9, '#f1efe6');
  pitched(B, 3.5, '#4a4642', '#f1efe6');
  const d0 = onL(p.x, p.y, 0.1, 0.25), d1 = onL(p.x, p.y, 0.1, 0.75);
  poly([[d0[0], d0[1]], [d1[0], d1[1]], [d1[0], d1[1] - 6], [d0[0], d0[1] - 6]], '#3d5a44', null);
}
// a wooden hitching rail with a horse tied to it, outside the workshop
function hitchRail(gx, gy, dx, dy, h) {
  const p = toScreen(gx, gy), a = toScreen(gx - dy * 0.22, gy + dx * 0.22), b2 = toScreen(gx + dy * 0.22, gy - dx * 0.22);
  ctx.fillStyle = '#6e4a2a';
  for (const q of [a, b2]) ctx.fillRect(q.x - 0.4, q.y - 5, 0.8, 5);
  ctx.strokeStyle = '#7a5532'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(a.x, a.y - 4.6); ctx.lineTo(b2.x, b2.y - 4.6); ctx.stroke();
  const e = toScreen(gx + dx * 0.25, gy + dy * 0.25), dd = unit2([b2.x - a.x, b2.y - a.y]);
  horse(e.x, e.y, { d: dd, ...pickHorse(DRIVING_HORSES, h * 0.37), moving: false, s: 0.8 });
}
const unit2 = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
// ---------- street extras in the Belgian cities ----------
// A few tram and bus shelters on straight streets (De Lijn's yellow stop sign in Antwerpen and Gent, STIB's red
// one in Brussel), and in Gent the open tour boats moored along the quays of the canals. Fixed spots, never on a lot.
function cityExtras(items) {
  const T = (x, y) => (x >= 0 && y >= 0 && x < GRID && y < GRID ? terrain[x + y * GRID] : -1);
  const stib = S.map === 'brussel', boats = [];
  for (const g of flowField().gauges) items.push({ d: g.x + g.y + 0.3, gx: g.x + 0.5 + g.dx * 0.5, gy: g.y + 0.5 + g.dy * 0.5, fn: () => gaugePost(g) });
  if (!mapInfo().fleet) for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (T(x, y) === 1 && !(rail() && rail().tiles.has(x + y * GRID))) items.push(still({ d: x + y + 1.02, gx: x + 0.5, gy: y + 0.5, fn: () => tramWires(x, y) }, 'tw' + x + ',' + y));
  for (let y = 1; y < GRID - 1; y++) for (let x = 1; x < GRID - 1; x++) {
    const t = T(x, y), h = hash(x * 53 + y * 1291 + 7);
    if (t === 1 && h % 19 === 0) {
      const alongX = T(x - 1, y) === 1 && T(x + 1, y) === 1 && T(x, y - 1) !== 1 && T(x, y + 1) !== 1;
      const alongY = T(x, y - 1) === 1 && T(x, y + 1) === 1 && T(x - 1, y) !== 1 && T(x + 1, y) !== 1;
      if (!alongX && !alongY) continue;
      if (rail() && rail().tiles.has(x + y * GRID)) continue;
      // the shelter stands on the pavement edge on the side that has a lot (not water)
      const [px, py] = alongX ? [0, T(x, y + 1) === 0 ? 1 : -1] : [T(x + 1, y) === 0 ? 1 : -1, 0];
      if (T(x + px, y + py) !== 0) continue;
      const gx = x + 0.5 + px * 0.44, gy = y + 0.5 + py * 0.44;
      items.push(still({ d: gx + gy, gx, gy, fn: () => stopShelter(gx, gy, alongX, stib, alongX ? py : px, h) }, 'sh' + gx + ',' + gy));
    } else if (t === 2 && S.map === 'gent' && h % 7 === 0 && boats.length < 4) {
      // moored against one quay, never two in a row: at least five tiles from the last boat
      const q = [[-1, 0], [1, 0], [0, -1], [0, 1]].find(([dx, dy]) => T(x + dx, y + dy) === 0);
      if (!q || bendCut(x, y) || boats.some(([bx, by]) => Math.max(Math.abs(bx - x), Math.abs(by - y)) < 5)) continue;
      boats.push([x, y]); mooredTiles.add(x + y * GRID);
      const quayX = q[0] !== 0, gx = x + 0.5 + q[0] * 0.24, gy = y + 0.5 + q[1] * 0.24;
      items.push({ d: gx + gy, gx, gy, fn: () => touringBoat(gx, gy, quayX ? 'y' : 'x', h) });
    }
  }
}
// Gent's open canal tour boat: a low dark hull with a white rub stripe, rows of benches with a few
// passengers on them and the skipper standing at the wheel in the stern
function touringBoat(gx, gy, axis, h) {
  const raw = frameOf(gx, gy, { axis }, 0.4, 0.12), lift = swell(gx, gy, h) * 0.2, pt = (u, v, z) => raw(u, v, z + lift), hull = ['#1f3b5a', '#5a2a2a', '#2c4a3a'][h % 3];
  const ring = (z, k = 1) => [pt(-1, -k, z), pt(0.85, -k, z), pt(1.15, 0, z), pt(0.85, k, z), pt(-1, k, z)];
  poly(ring(0, 1.15), 'rgba(20,40,60,0.25)', null);
  vbox(pt, -1, 0.85, 0, 3, hull);
  poly([pt(0.85, -1, 0), pt(1.15, 0, 0), pt(1.15, 0, 3), pt(0.85, -1, 3)], shade(hull, 0.8), null);
  poly([pt(0.85, 1, 0), pt(1.15, 0, 0), pt(1.15, 0, 3), pt(0.85, 1, 3)], shade(hull, 0.9), null);
  ctx.strokeStyle = 'rgba(245,242,232,0.9)'; ctx.lineWidth = 0.5; ctx.beginPath();
  for (const [i, q] of [pt(-1, 1, 2.2), pt(0.85, 1, 2.2), pt(1.15, 0, 2.2)].entries()) i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]);
  ctx.stroke();
  poly(ring(3, 0.85), '#d9c9a4', 'rgba(40,30,20,0.5)', 0.3);
  // benches front to back by screen depth, each a seat back; one in three seats has someone on it
  const rows = [];
  for (let k = 0; k < 5; k++) for (const v of [-0.45, 0.45]) rows.push({ u: -0.55 + k * 0.32, v });
  rows.sort((p, q) => pt(p.u, p.v, 0)[1] - pt(q.u, q.v, 0)[1]);
  const coats = ['#c0392b', '#2e5a8a', '#e0b030', '#3a3d42', '#6a8a4a', '#e8e4da'];
  rows.forEach(({ u, v }, i) => {
    const r = hash(h + i * 31);
    if (r % 3 === 0) { const q = pt(u, v, 3); ctx.fillStyle = coats[r % coats.length]; ctx.fillRect(q[0] - 1, q[1] - 3.6, 2, 2.6); ctx.fillStyle = '#e8c4a0'; ctx.beginPath(); ctx.arc(q[0], q[1] - 4.4, 0.9, 0, 7); ctx.fill(); }
    poly([pt(u - 0.05, v - 0.32, 3), pt(u - 0.05, v + 0.32, 3), pt(u - 0.05, v + 0.32, 4.6), pt(u - 0.05, v - 0.32, 4.6)], '#7a5a3a', 'rgba(30,20,10,0.5)', 0.25);
  });
  // the skipper at the wheel in the stern
  const sk = pt(-0.86, 0, 3); ctx.fillStyle = '#2b2d31'; ctx.fillRect(sk[0] - 1, sk[1] - 5.4, 2, 5.4);
  ctx.fillStyle = '#e8c4a0'; ctx.beginPath(); ctx.arc(sk[0], sk[1] - 6.3, 1, 0, 7); ctx.fill();
  ctx.fillStyle = '#f1ece0'; ctx.fillRect(sk[0] - 1.1, sk[1] - 7.4, 2.2, 0.7);
}
function coveredBridges(items) {
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (terrain[x + y * GRID] !== 4) continue;
    const alongX = isRoad(x + 1, y) || isRoad(x - 1, y);
    items.push({ d: x + y + 1.02, gx: x + 0.5, gy: y + 0.5, occ: true, fn: () => coveredBridge(x, y, alongX) });
  }
}
function coveredBridge(x, y, alongX) {
  const pt = frameOf(x + 0.5, y + 0.5, { axis: alongX ? 'x' : 'y' }, 0.52, 0.34), red = '#a3392c', H = 10;
  // far wall (seen from inside), then the near wall, the portal and the roof
  poly([pt(-1, -1, 0), pt(1, -1, 0), pt(1, -1, H), pt(-1, -1, H)], shade(red, -0.3));
  poly([pt(-1, 1, 0), pt(1, 1, 0), pt(1, 1, H), pt(-1, 1, H)], shade(red, -0.08));
  ctx.strokeStyle = 'rgba(60,20,15,0.35)'; ctx.lineWidth = 0.4; ctx.beginPath();
  for (let k = 1; k < 12; k++) { const a = pt(-1 + k / 6, 1, 0), b = pt(-1 + k / 6, 1, H); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
  ctx.stroke();
  for (const u of [-0.5, 0, 0.5]) poly([pt(u - 0.1, 1.01, 5), pt(u + 0.1, 1.01, 5), pt(u + 0.1, 1.01, 7.5), pt(u - 0.1, 1.01, 7.5)], '#2a1e18', null);   // little windows
  poly([pt(1, -1, 0), pt(1, 1, 0), pt(1, 1, H), pt(1, 0, H + 6), pt(1, -1, H)], red);                                             // portal gable
  poly([pt(1, -0.7, 0), pt(1, 0.7, 0), pt(1, 0.7, H - 1.5), pt(1, 0, H + 1), pt(1, -0.7, H - 1.5)], '#1e1814', null);                // dark entrance
  poly([pt(-1.06, -1.1, H), pt(1.06, -1.1, H), pt(1.06, 0, H + 6), pt(-1.06, 0, H + 6)], '#4a4642');
  poly([pt(-1.06, 1.1, H), pt(1.06, 1.1, H), pt(1.06, 0, H + 6), pt(-1.06, 0, H + 6)], '#5d5853');
  ctx.strokeStyle = '#f2ece0'; ctx.lineWidth = 0.6; ctx.beginPath(); const t0 = pt(1, -1, H), t1 = pt(1, 0, H + 6), t2 = pt(1, 1, H); ctx.moveTo(t0[0], t0[1]); ctx.lineTo(t1[0], t1[1]); ctx.lineTo(t2[0], t2[1]); ctx.stroke();
}

// ---------- people in plain dress ----------
const PLAIN_SHIRT = ['#9fc3e0', '#c7b3dd', '#8fbf9a', '#f2f0ea', '#8a3b4e', '#5f86b8', '#b9d3c4'];
const PLAIN_DRESS = ['#4b2e5a', '#2f3f6b', '#2f6b6a', '#3d6b3a', '#6b2a3a', '#5a3d7a', '#1f4f6f', '#7a3b6a'];
const SKIN = ['#f0c9a4', '#e8b98f', '#f3d2b3', '#e2b088'];
// One person, feet at (x, y). o: { woman, kid, pose: stand|walk|hammer|sew|hoe|hang|bat|run|sell|saw, ph, dir, shirt, dress,
// hat: straw|black, bonnet, beard, item: basket|milkcan|pitchfork|pie|bucket|hammer|wheelbarrow, s }
function folk(x, y, o = {}) {
  const T = HH0 / HH, s = (o.s || 1) * (o.kid ? 0.7 : 1), dir = o.dir || 1, ph = o.ph || 0;
  ctx.save(); ctx.translate(x, y); ctx.scale(s / tallK, s / T / tallK);   // inside a building drawing: undo the tall stretch and the multi-tile scale
  const walk = o.pose === 'walk' || o.pose === 'run', step = walk ? Math.sin(ph * (o.pose === 'run' ? 1.6 : 1)) : 0, bob = walk ? Math.abs(Math.cos(ph)) * 0.35 : 0;
  const hip = -5.6 - bob, sh = -9.8 - bob, head = -11.7 - bob, skin = SKIN[(o.k || 0) % SKIN.length];
  ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.beginPath(); ctx.ellipse(0, 0.3, 2.6, 0.9, 0, 0, 7); ctx.fill();
  const limb = (ax, ay, bx, by, col, w = 1.1) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.lineCap = 'butt'; };
  const shirt = o.shirt || PLAIN_SHIRT[(o.k || 0) % PLAIN_SHIRT.length], dress = o.dress || PLAIN_DRESS[(o.k || 0) % PLAIN_DRESS.length];
  // arms: where the hands are for each kind of work
  const t = (o.pose && o.pose !== 'stand' && o.pose !== 'walk' ? tNow() : time) + ph, A = {
    walk: [[-1.7 - step * 0.8, sh + 3.6], [1.7 + step * 0.8, sh + 3.6]],
    run: [[-2.2 - step, sh + 2.5], [2.2 + step, sh + 2.5]],
    stand: [[-1.9, sh + 3.8], [1.9, sh + 3.8]],
    hammer: [[1.8 * dir, sh + 2.8], [2.6 * dir, sh - 1.5 + Math.max(0, Math.sin(t * 7)) * 4.5]],
    sew: [[-1.2 + Math.sin(t * 5) * 0.5, sh + 3], [1.4 + Math.sin(t * 5 + 2) * 0.5, sh + 2.6]],
    hoe: [[1.6 * dir, sh + 2 + Math.sin(t * 3) * 1.4], [2.4 * dir, sh + 3.6 + Math.sin(t * 3) * 1.4]],
    hang: [[-1.4, sh - 2.5 - Math.max(0, Math.sin(t * 1.5)) * 1.2], [1.4, sh - 2.5 - Math.max(0, Math.sin(t * 1.5 + 1)) * 1.2]],
    bat: [[1.2 * dir, sh + 1.6], [2 * dir, sh + 1.4]],
    sell: [[-1.6, sh + 3.2], [2.2 * dir, sh + 2.2 + Math.sin(t * 2) * 0.5]],
    saw: [[1.8 * dir + Math.sin(t * 8) * 1.2, sh + 3], [2.6 * dir + Math.sin(t * 8) * 1.2, sh + 3.4]],
  }[o.pose || 'stand'] || [[-1.9, sh + 3.8], [1.9, sh + 3.8]];
  if (o.woman) {
    // ankle-length dress in one solid colour, cape and apron, white kapp (prayer covering) or a black bonnet outdoors
    ctx.fillStyle = '#1e1f22'; ctx.fillRect(-1.3 + step, -0.7, 1.2, 0.7); ctx.fillRect(0.2 - step, -0.7, 1.2, 0.7);
    poly([[-1.5, sh], [1.5, sh], [2.4 + step * 0.3, -0.6], [-2.4 + step * 0.3, -0.6]], dress, 'rgba(20,15,20,0.35)', 0.4);
    poly([[-1.1, hip - 0.6], [1.1, hip - 0.6], [1.5, -1.3], [-1.5, -1.3]], o.kid ? shade(dress, -0.15) : '#1e1f22', null);   // apron
    poly([[-1.7, sh], [1.7, sh], [0.9, sh + 2.6], [-0.9, sh + 2.6]], shade(dress, -0.1), null);                            // cape
    limb(-1.5, sh + 0.5, A[0][0], A[0][1], dress); limb(1.5, sh + 0.5, A[1][0], A[1][1], dress);
    ctx.fillStyle = skin; for (const a of A) { ctx.beginPath(); ctx.arc(a[0], a[1], 0.55, 0, 7); ctx.fill(); }
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(0, head, 1.4, 0, 7); ctx.fill();
    if (o.bonnet) { ctx.fillStyle = '#16171a'; ctx.beginPath(); ctx.ellipse(-dir * 0.25, head - 0.3, 1.75, 1.85, 0, 0, 7); ctx.fill(); ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(dir * 0.35, head + 0.1, 1, 0, 7); ctx.fill(); }
    else {
      ctx.fillStyle = '#5a3d28'; ctx.beginPath(); ctx.arc(0, head - 0.2, 1.42, Math.PI * 1.05, Math.PI * 1.95); ctx.fill();   // hair parted in the middle
      ctx.fillStyle = o.kid ? '#16171a' : '#f7f5ee'; ctx.beginPath(); ctx.ellipse(-dir * 0.45, head - 0.55, 1.25, 1.2, 0, 0, 7); ctx.fill();
      if (!o.kid) { ctx.strokeStyle = '#f7f5ee'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(-0.6, head + 0.4); ctx.lineTo(-0.4, head + 1.8); ctx.stroke(); }   // kapp strings
    }
  } else {
    // broadfall trousers, suspenders, solid shirt, straw hat (black felt for Sunday or travelling), beard without moustache
    limb(-0.6, hip, -0.8 + step * 1.5, -0.8, '#1e1f22', 1.3); limb(0.6, hip, 0.8 - step * 1.5, -0.8, '#24252a', 1.3);
    ctx.fillStyle = o.kid && !o.shoes ? skin : '#2a1e16'; ctx.fillRect(-1.5 + step * 1.5, -0.9, 1.4, 0.9); ctx.fillRect(0.1 - step * 1.5, -0.9, 1.4, 0.9);
    ctx.fillStyle = shirt; ctx.fillRect(-1.6, sh, 3.2, hip - sh + 0.3);
    ctx.fillStyle = '#1e1f22'; ctx.fillRect(-1.6, hip - 0.6, 3.2, 0.9);                                                      // trousers top
    ctx.strokeStyle = '#1e1f22'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(-0.9, sh); ctx.lineTo(-0.7, hip); ctx.moveTo(0.9, sh); ctx.lineTo(0.7, hip); ctx.stroke();
    if (o.vest) { ctx.fillStyle = '#1e1f22'; ctx.fillRect(-1.6, sh, 1.1, hip - sh); ctx.fillRect(0.5, sh, 1.1, hip - sh); }
    limb(-1.5, sh + 0.5, A[0][0], A[0][1], shirt); limb(1.5, sh + 0.5, A[1][0], A[1][1], shirt);
    ctx.fillStyle = skin; for (const a of A) { ctx.beginPath(); ctx.arc(a[0], a[1], 0.55, 0, 7); ctx.fill(); }
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(0, head, 1.4, 0, 7); ctx.fill();
    if (o.beard) { ctx.fillStyle = o.grey ? '#b9b4aa' : '#6a4a30'; ctx.beginPath(); ctx.ellipse(dir * 0.3, head + 1.3, 1.1, 1.4, 0, 0, Math.PI); ctx.fill(); ctx.fillRect(dir * 0.3 - 1.1, head + 0.6, 2.2, 0.8); }
    ctx.fillStyle = '#6a4a30'; ctx.beginPath(); ctx.arc(0, head - 0.1, 1.42, Math.PI, Math.PI * 2); ctx.fill();               // bowl cut
    const hc = o.hat === 'black' ? '#16171a' : '#e2c779';
    ctx.fillStyle = hc; ctx.beginPath(); ctx.ellipse(0, head - 1.1, 2.6, 0.75, 0, 0, 7); ctx.fill();                              // wide brim
    ctx.fillRect(-1.3, head - 2.9, 2.6, 1.9);
    ctx.fillStyle = '#1e1f22'; ctx.fillRect(-1.3, head - 1.7, 2.6, 0.5);                                                       // hat band
  }
  // what they carry
  const hand = A[1], it = o.item;
  if (it === 'basket') { ctx.fillStyle = '#b5874e'; ctx.fillRect(hand[0] - 1.2, hand[1] - 0.2, 2.6, 1.8); ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.arc(hand[0] + 0.1, hand[1] - 0.2, 1.1, Math.PI, 0); ctx.stroke(); ctx.fillStyle = '#f3e9d2'; ctx.fillRect(hand[0] - 1, hand[1] - 0.5, 2.2, 0.5); }
  else if (it === 'pie') { ctx.fillStyle = '#c98a4a'; ctx.beginPath(); ctx.ellipse(hand[0] + dir, hand[1] - 0.3, 1.7, 0.6, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#7a4a2a'; ctx.fillRect(hand[0] + dir - 0.8, hand[1] - 0.7, 1.6, 0.3); }
  else if (it === 'milkcan') { ctx.fillStyle = '#c8ccd0'; ctx.fillRect(hand[0] - 0.9, hand[1], 1.8, 2.8); ctx.fillStyle = '#9aa0a6'; ctx.fillRect(hand[0] - 0.5, hand[1] - 0.6, 1, 0.6); }
  else if (it === 'bucket') { ctx.fillStyle = '#8a9096'; ctx.fillRect(hand[0] - 0.8, hand[1] + 0.2, 1.6, 1.6); }
  else if (it === 'pitchfork') { ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(hand[0], hand[1] + 4); ctx.lineTo(hand[0] + dir * 1.5, hand[1] - 9); ctx.stroke(); ctx.strokeStyle = '#5a5e66'; ctx.beginPath(); for (let k = -1; k <= 1; k++) { ctx.moveTo(hand[0] + dir * 1.5 + k * 0.5, hand[1] - 9); ctx.lineTo(hand[0] + dir * 1.6 + k * 0.6, hand[1] - 11); } ctx.stroke(); }
  else if (it === 'hammer' || o.pose === 'hammer') { ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(hand[0], hand[1]); ctx.lineTo(hand[0] + dir * 1.8, hand[1] - 1.2); ctx.stroke(); ctx.fillStyle = '#4a4d52'; ctx.fillRect(hand[0] + dir * 1.8 - 0.5, hand[1] - 2, 1, 1.6); }
  else if (o.pose === 'hoe') { ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(hand[0] - dir * 2, hand[1] - 4); ctx.lineTo(hand[0] + dir * 3, hand[1] + 5); ctx.stroke(); ctx.fillStyle = '#5a5e66'; ctx.fillRect(hand[0] + dir * 3 - 0.8, hand[1] + 4.6, 1.6, 0.8); }
  else if (o.pose === 'bat') { const a = Math.sin(time * 2.5 + ph) * 1.2; ctx.strokeStyle = '#c9a26a'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(hand[0], hand[1]); ctx.lineTo(hand[0] - dir * Math.cos(a) * 5, hand[1] - Math.sin(a) * 3 - 2); ctx.stroke(); }
  else if (o.pose === 'saw') { ctx.fillStyle = '#9aa0a6'; ctx.beginPath(); ctx.moveTo(hand[0], hand[1]); ctx.lineTo(hand[0] + dir * 5, hand[1] + 2.2); ctx.lineTo(hand[0] + dir * 5, hand[1] + 0.8); ctx.fill(); }
  if (o.reins) { ctx.strokeStyle = '#2a1e16'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(hand[0], hand[1]); ctx.lineTo(hand[0] + dir * 9, hand[1] - 2); ctx.stroke(); }
  ctx.restore();
}

// ---------- horses ----------
// A horse seen from the side in the board's perspective. d = unit screen vector it faces; legs stay upright.
// o: { d, col, mane, ph (gait phase), moving, s, mule, blond }
function horse(x, y, o) {
  const s = o.s || 1, [dx, dy] = o.d, col = o.col, ph = o.ph || 0, mov = o.moving !== false;
  const at = (u, z, v = 0) => [x + (dx * u - dy * v * 0.5) * s, y + (dy * u + dx * v * 0.5) * s - z * s];
  const ang = Math.atan2(dy, dx), flip = dx < 0 ? Math.PI : 0;
  ctx.save(); ctx.translate(x, y); ctx.scale(1 / tallK, HH / HH0 / tallK); ctx.translate(-x, -y);   // life-size inside building drawings
  ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.beginPath(); ctx.ellipse(x, y + 0.6, 7.5 * s, 2.2 * s, ang * 0.4, 0, 7); ctx.fill();
  const leg = (u, pair, near) => {
    const sw = mov ? Math.sin(ph + pair * Math.PI) : 0, lift = mov ? Math.max(0, Math.cos(ph + pair * Math.PI)) * 1.6 : 0;
    const top = at(u, 6, near ? 0.8 : -0.8), knee = at(u + sw * 0.8, 3 + lift * 0.6, near ? 0.8 : -0.8), foot = at(u + sw * 1.8, lift, near ? 0.8 : -0.8);
    ctx.strokeStyle = near ? col : shade(col, -0.3); ctx.lineWidth = 1.25 * s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(top[0], top[1]); ctx.lineTo(knee[0], knee[1]); ctx.lineTo(foot[0], foot[1]); ctx.stroke();
    if (o.socks) { ctx.strokeStyle = near ? '#efe9df' : '#cfc9bf'; ctx.lineWidth = 1.35 * s; ctx.beginPath(); ctx.moveTo(lerp(knee, foot, 0.35)[0], lerp(knee, foot, 0.35)[1]); ctx.lineTo(foot[0], foot[1]); ctx.stroke(); }
    ctx.lineCap = 'butt';
    ctx.fillStyle = '#1e1a16'; ctx.fillRect(foot[0] - 0.7 * s, foot[1] - 0.6 * s, 1.4 * s, 0.7 * s);
  };
  // far legs first, then body, then near legs (diagonal pairs move together: a trot)
  leg(-4.2, 1, false); leg(4, 0, false);
  const tl = at(-6.2, 8), sw = Math.sin(time * 3 + ph * 0.3) * 1.2;
  ctx.strokeStyle = o.mane || shade(col, -0.45); ctx.lineWidth = 1.2 * s; ctx.beginPath(); ctx.moveTo(tl[0], tl[1]); ctx.quadraticCurveTo(tl[0] - dx * 2 * s, tl[1] + 2 * s, tl[0] - dx * 1.4 * s + sw * s, tl[1] + 5.5 * s); ctx.stroke();
  const b = at(0, 7.3);
  ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(b[0], b[1], 6.3 * s, 2.9 * s, ang + flip - (dx < 0 ? Math.PI : 0), 0, 7); ctx.fill();
  ctx.fillStyle = shade(col, 0.12); ctx.beginPath(); ctx.ellipse(b[0], b[1] - 1 * s, 4.6 * s, 1.2 * s, ang, 0, 7); ctx.fill();     // sheen on the back
  // neck and head
  const n0 = at(3.6, 9.2), n1 = at(5.4, 6.4), h0 = at(7.6, 12.6), h1 = at(8.2, 10.4);
  poly([n0, h0, h1, n1], col, null);
  const hd = at(9.2, 11.2), nod = mov ? Math.sin(ph) * 0.15 : 0;
  ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(hd[0], hd[1], (o.mule ? 2.6 : 2.8) * s, 1.25 * s, ang + (dx > 0 ? 0.65 : -0.65) + nod, 0, 7); ctx.fill();
  if (o.blaze) { const b0 = at(8.6, 12.1), b1 = at(10.4, 10.3); ctx.strokeStyle = '#f2ede4'; ctx.lineWidth = 0.55 * s; ctx.beginPath(); ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b1[1]); ctx.stroke(); }
  const mz = at(10.8, 9.9); ctx.fillStyle = shade(col, -0.35); ctx.beginPath(); ctx.ellipse(mz[0], mz[1], 0.9 * s, 0.75 * s, 0, 0, 7); ctx.fill();
  const ear = at(7.9, o.mule ? 15.2 : 14); ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(ear[0], ear[1], 0.45 * s, (o.mule ? 1.8 : 1.1) * s, dx > 0 ? 0.3 : -0.3, 0, 7); ctx.fill();
  // mane (blond on the big Belgian draft horses)
  ctx.strokeStyle = o.mane || shade(col, -0.45); ctx.lineWidth = 1 * s; const m0 = at(3.4, 9.8), m1 = at(7.6, 13.2); ctx.beginPath(); ctx.moveTo(m0[0], m0[1]); ctx.lineTo(m1[0], m1[1]); ctx.stroke();
  // harness: collar, belly band, blinker and the bridle
  ctx.strokeStyle = '#141416'; ctx.lineWidth = 0.9 * s; const c0 = at(4.4, 10), c1 = at(5.6, 6.2); ctx.beginPath(); ctx.moveTo(c0[0], c0[1]); ctx.lineTo(c1[0], c1[1]); ctx.stroke();
  ctx.lineWidth = 0.6 * s; const g0 = at(1, 10.1), g1 = at(1.4, 4.6); ctx.beginPath(); ctx.moveTo(g0[0], g0[1]); ctx.lineTo(g1[0], g1[1]); ctx.stroke();
  const bl = at(8.9, 12); ctx.fillStyle = '#141416'; ctx.beginPath(); ctx.arc(bl[0], bl[1], 0.75 * s, 0, 7); ctx.fill();
  leg(-3, 0, true); leg(5, 1, true);
  ctx.restore();
}

// ---------- vehicles ----------
const unit = (pt) => { const a = pt(0, 0, 0), b = pt(1, 0, 0), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
function spokedWheel(c, r, fwd, col = '#2a2420', n = 10) {
  ctx.strokeStyle = col; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, 7); ctx.stroke();
  ctx.lineWidth = 0.3; ctx.beginPath();
  for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2 + time * 3.2 * fwd; ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r); }
  ctx.stroke(); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(c[0], c[1], 0.6, 0, 7); ctx.fill();
}
const HORSE_COLS = ['#6b3f22', '#2e2420', '#8a4b25', '#4a3020', '#5b3a26'];
// Horse types with their odds. Buggies are pulled by light driving horses, mostly Standardbreds bought off the
// racetrack; wagons by a matched team of draft horses (Belgians above all) and now and then a pair of mules.
const DRIVING_HORSES = [
  [30, { col: '#6b3f22', mane: '#1e1a16' }],                    // bay Standardbred
  [22, { col: '#4a3020', mane: '#1a1512' }],                    // dark bay
  [14, { col: '#26211e' }],                                     // black
  [12, { col: '#8a4b25', blaze: true }],                        // chestnut with a blaze
  [10, { col: '#5b3a26', socks: true }],                        // brown with white socks
  [7, { col: '#8a5a2e', mane: '#2a1e16', blaze: true, socks: true }],   // Morgan type
  [5, { col: '#9a9792', mane: '#d8d6d0' }],                     // grey
];
const DRAFT_HORSES = [
  [50, { col: '#a8642e', mane: '#ead8a8', blaze: true, socks: true, s: 1.02 }],   // sorrel Belgian, flaxen mane
  [12, { col: '#b8805a', mane: '#ead8a8', socks: true, s: 1.02 }],                // strawberry roan Belgian
  [16, { col: '#26211e', s: 1.05 }],                                              // black Percheron
  [12, { col: '#8f9294', mane: '#4a4d50', s: 1.05 }],                             // dapple grey Percheron
  [10, { col: '#6b5040', mane: '#3a2a20', mule: true, s: 0.9 }],                  // mules
];
function pickHorse(list, seed) {
  const r = (((Math.sin(seed * 12.9898 + 4.1) * 43758.5453) % 1) + 1) % 1;
  let w = r * list.reduce((n, [x]) => n + x, 0);
  for (const [x, o] of list) { if ((w -= x) < 0) return o; }
  return list[0][1];
}
Object.assign(VEHICLES, {
  // the Lancaster grey-top buggy: grey canvas body on a black frame, big thin spoked wheels, the orange slow-moving
  // triangle at the back, battery lamps and amber flashers at night, and a trotting horse in black harness
  // horse and buggy. About half have the grey canvas top (a family carriage); the others are open buggies
  // with the driver, and sometimes his wife in her bonnet, sitting on the bench in plain sight.
  buggy(gx, gy, t) {
    const fwd = t.dir > 0 ? 1 : -1, pt = frameOf(gx, gy, t, 0.5, 0.17), p = toScreen(gx, gy), d0 = unit(pt), d = [d0[0] * fwd, d0[1] * fwd];
    const a = fwd > 0 ? -1 : 0.12, b = fwd > 0 ? -0.12 : 1, front = fwd > 0 ? b : a, rear = fwd > 0 ? a : b;
    const trot = time * 9 * (t.v ?? 1) + t.seed * 3, moving = (t.v ?? 1) > 0.15;
    const roof = Math.floor(t.seed * 11) % 2 === 0, wife = t.seed % 2 > 1, shirt = PLAIN_SHIRT[Math.floor(t.seed) % PLAIN_SHIRT.length];
    const du0 = front - fwd * 0.42, du1 = front - fwd * 0.08, seat = pt((du0 + du1) / 2, 1, 6);
    // shafts and horse: drawn first when the buggy drives away from us (the horse is then behind it), else last
    const shaftsAndHorse = () => {
      ctx.strokeStyle = '#2a2420'; ctx.lineWidth = 0.5;
      for (const v of [-0.55, 0.55]) { const s2 = pt(front, v, 4.4), e = pt(fwd * 0.62, v * 0.9, 6.2); ctx.beginPath(); ctx.moveTo(s2[0], s2[1]); ctx.lineTo(e[0], e[1]); ctx.stroke(); }
      const hx = pt(fwd * 0.5, 0, 0);
      horse(hx[0], hx[1], { d, ...pickHorse(DRIVING_HORSES, t.seed), ph: trot, moving, s: 0.85 });
    };
    const away = pt(fwd * 0.5, 0, 0)[1] < p.y;
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.ellipse(p.x - d[0] * 4, p.y + 1, 13, 4.4, 0, 0, 7); ctx.fill();
    if (away) shaftsAndHorse();
    // far-side wheels
    for (const [u, r] of [[rear + fwd * 0.18, 3.9], [front - fwd * 0.16, 3.3]]) spokedWheel(pt(u, -1.1, r), r, fwd, '#3a3330');
    let hand;   // where the driver's hands are, for the reins
    if (roof) {
      // black lower box, grey canvas top, a little lighter roof with a rounded edge
      vbox(pt, a, b, 3, 5.6, '#232326');
      vbox(pt, a, b, 5.6, 11.4, '#8c8d8a');
      poly([pt(a - 0.02, -1.05, 11.4), pt(b + 0.02, -1.05, 11.4), pt(b + 0.02, 1.05, 11.4), pt(a - 0.02, 1.05, 11.4)], '#a4a5a1', 'rgba(40,40,40,0.5)', 0.4);
      // open sliding door on the near side with the driver (black hat, beard) and sometimes his wife in her bonnet
      const q = [pt(du0, 1.01, 5.8), pt(du1, 1.01, 5.8), pt(du1, 1.01, 10.6), pt(du0, 1.01, 10.6)];
      poly(q, '#1d1a17', null);
      ctx.save(); ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); q.slice(1).forEach((v) => ctx.lineTo(v[0], v[1])); ctx.clip();
      if (wife) { ctx.fillStyle = '#4b2e5a'; ctx.fillRect(seat[0] - fwd * 1.8 - 1, seat[1] - 2.8, 2, 3); ctx.fillStyle = '#16171a'; ctx.beginPath(); ctx.arc(seat[0] - fwd * 1.8, seat[1] - 3.6, 1.15, 0, 7); ctx.fill(); }
      ctx.fillStyle = shirt; ctx.fillRect(seat[0] + fwd * 0.6 - 1.1, seat[1] - 3, 2.2, 3.2);
      ctx.fillStyle = '#f0c9a4'; ctx.beginPath(); ctx.arc(seat[0] + fwd * 0.6, seat[1] - 4, 1.05, 0, 7); ctx.fill();
      ctx.fillStyle = '#6a4a30'; ctx.beginPath(); ctx.ellipse(seat[0] + fwd * 0.9, seat[1] - 3, 0.8, 1, 0, 0, Math.PI); ctx.fill();
      ctx.fillStyle = '#16171a'; ctx.beginPath(); ctx.ellipse(seat[0] + fwd * 0.6, seat[1] - 4.9, 1.9, 0.5, 0, 0, 7); ctx.fill(); ctx.fillRect(seat[0] + fwd * 0.6 - 0.9, seat[1] - 6.2, 1.8, 1.3);
      ctx.restore();
      // small rear side window and the canvas seam
      poly([pt(rear + fwd * 0.12, 1.01, 8), pt(rear + fwd * 0.3, 1.01, 8), pt(rear + fwd * 0.3, 1.01, 10), pt(rear + fwd * 0.12, 1.01, 10)], '#3a3a3c', null);
      ctx.strokeStyle = 'rgba(40,40,40,0.35)'; ctx.lineWidth = 0.3; const s0 = pt(du0 - fwd * 0.05, 1.01, 5.6), s1 = pt(du0 - fwd * 0.05, 1.01, 11.4); ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
      if (fwd > 0) poly([pt(b + 0.01, -0.8, 6.4), pt(b + 0.01, 0.8, 6.4), pt(b + 0.01, 0.8, 10.4), pt(b + 0.01, -0.8, 10.4)], '#56606a', null);   // windshield
      hand = [seat[0] + fwd * 1.4, seat[1] - 2];
    } else {
      // open buggy: a low black body, a bench with a backrest, and a curved dash board at the front
      vbox(pt, a, b, 3, 5.6, '#232326');
      const bk = fwd > 0 ? a + 0.1 : b - 0.24;   // backrest near the back of the body
      vbox(pt, bk, bk + 0.1, 5.6, 8.4, '#2c2c30');
      poly([pt(a, -1, 5.6), pt(b, -1, 5.6), pt(b, 1, 5.6), pt(a, 1, 5.6)], '#3a3a3e', 'rgba(20,20,20,0.5)', 0.3);
      // the people sit on the bench: hips at seat height, the near body panel drawn again over their legs
      const sp = (fwd > 0 ? a + 0.42 : b - 0.42);
      // seated: only the body above the hips shows, and the lap points forward along the bench
      const seated = (q, o, lap) => {
        const hipY = q[1] - 5.6 * 0.85;
        ctx.save(); ctx.beginPath(); ctx.rect(q[0] - 30, hipY - 40, 60, 40.4); ctx.clip(); folk(q[0], q[1], { s: 0.85, dir: fwd, pose: 'stand', ...o }); ctx.restore();
        const k0 = pt(sp, o.v, 6.2), k1 = pt(sp + fwd * 0.16, o.v, 6.2); ctx.strokeStyle = lap; ctx.lineWidth = 1.5; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(k0[0], k0[1]); ctx.lineTo(k1[0], k1[1]); ctx.stroke(); ctx.lineCap = 'butt';
      };
      if (wife) { const dr = PLAIN_DRESS[Math.floor(t.seed * 3) % PLAIN_DRESS.length]; seated(pt(sp, -0.45, 1.4), { woman: true, bonnet: true, dress: dr, v: -0.45 }, dr); }
      const m = pt(sp, 0.4, 1.4);
      seated(m, { beard: true, hat: 'black', shirt, reins: true, v: 0.4 }, '#1e1f22');
      poly([pt(a, 1, 3), pt(b, 1, 3), pt(b, 1, 5.6), pt(a, 1, 5.6)], '#26262a', 'rgba(10,10,10,0.5)', 0.3);
      const df = fwd > 0 ? b : a, dt2 = df - fwd * 0.04;
      poly([pt(df, -1, 5.6), pt(df, 1, 5.6), pt(dt2, 1, 7.4), pt(dt2, -1, 7.4)], '#1f1f22', 'rgba(10,10,10,0.6)', 0.3);
      hand = [m[0] + fwd * 1.6, m[1] - 6.2];
    }
    // back: slow-moving-vehicle triangle and red reflectors (only when the back faces us)
    if (fwd < 0) {
      const c = pt(b + 0.01, 0, roof ? 7.6 : 6.4);
      ctx.fillStyle = '#c8202f'; ctx.beginPath(); ctx.moveTo(c[0], c[1] - 3.1); ctx.lineTo(c[0] + 2.8, c[1] + 1.8); ctx.lineTo(c[0] - 2.8, c[1] + 1.8); ctx.fill();
      ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(c[0], c[1] - 1.7); ctx.lineTo(c[0] + 1.6, c[1] + 1.1); ctx.lineTo(c[0] - 1.6, c[1] + 1.1); ctx.fill();
      for (const v of [-0.8, 0.8]) { const r = pt(b + 0.01, v, 4.4); ctx.fillStyle = '#d42a2a'; ctx.beginPath(); ctx.arc(r[0], r[1], 0.6, 0, 7); ctx.fill(); }
    }
    // near-side wheels: big at the back, smaller at the front, thin steel rims
    for (const [u, r] of [[rear + fwd * 0.18, 3.9], [front - fwd * 0.16, 3.3]]) spokedWheel(pt(u, 1.1, r), r, fwd);
    if (!away) shaftsAndHorse();
    // reins from the driver to the bit
    const rn = pt(fwd * 0.95, 0.1, 9.2); ctx.strokeStyle = '#2a1e16'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.moveTo(hand[0], hand[1]); ctx.quadraticCurveTo((hand[0] + rn[0]) / 2, (hand[1] + rn[1]) / 2 + 1.5, rn[0], rn[1]); ctx.stroke();
    if (night()) {
      for (const v of [-0.95, 0.95]) { const l = pt(front, v, roof ? 10 : 8); glow(l, 7, LIGHT.head, 0.5); ctx.fillStyle = '#fff6d8'; ctx.fillRect(l[0] - 0.6, l[1] - 0.6, 1.2, 1.2); }
      if (Math.floor(time * 2.5 + t.seed) % 2) for (const v of [-0.95, 0.95]) glow(pt(rear, v, roof ? 11 : 7), 6, LIGHT.amber, 0.75);
    }
  },
  // a flat hay wagon with steel wheels, piled with hay, a farmer and his boy up front, two blond-maned Belgian draft horses
  // open farm wagon (spring wagon): a deep bed with thick plank sides, a tailboard and a dash, a box seat with a
  // backrest up front, and a load you can see. Every board is a real slab, so the bed reads as a box from any side.
  wagon(gx, gy, t) {
    const fwd = t.dir > 0 ? 1 : -1, pt = frameOf(gx, gy, t, 0.5, 0.24), p = toScreen(gx, gy), d0 = unit(pt), d = [d0[0] * fwd, d0[1] * fwd];
    const a = fwd > 0 ? -1 : 0.05, b = fwd > 0 ? -0.05 : 1, front = fwd > 0 ? b : a, rear = fwd > 0 ? a : b, trot = time * 6 * (t.v ?? 1) + t.seed * 3;
    const edge = 'rgba(40,25,15,0.5)', wood = '#9a6c3c', T = 0.14, Tu = 0.05, Z0 = 4, ZS = 7.6;
    // a slab: a box between two u and two v values; its side faces are painted back to front, then the top
    const slab = (u0, u1, v0, v1, z0, z1, col) => {
      const c = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], faces = [];
      for (let k = 0; k < 4; k++) { const [ua, va] = c[k], [ub, vb] = c[(k + 1) % 4], q = [pt(ua, va, z0), pt(ub, vb, z0), pt(ub, vb, z1), pt(ua, va, z1)];
        faces.push({ q, y: (q[0][1] + q[1][1]) / 2, x: (q[0][0] + q[1][0]) / 2 }); }
      faces.sort((f1, f2) => f1.y - f2.y);
      faces.forEach((f2, k) => poly(f2.q, shade(col, f2.x < p.x ? -0.12 : -0.24), edge, 0.3));
      poly(c.map(([u, v]) => pt(u, v, z1)), shade(col, 0.1), edge, 0.3);
    };
    // the team: drawn first when it walks away from us (then it is behind the wagon), else last
    const breed = pickHorse(DRAFT_HORSES, t.seed);
    // about four wagons in ten have a single horse between two shafts; the rest a pair on a pole with a neck yoke.
    // Each horse pulls on two leather traces from its collar to a singletree bar at the front of the wagon.
    const single = Math.floor(t.seed * 13) % 5 < 2;
    const team = () => {
      const hs = single ? [0] : [-0.5, 0.5], sc = breed.s || 0.95;
      // a point on a horse in its own frame (same as horse(): u forward, z up, v toward us)
      const on = (hp, u, z, v) => [hp[0] + (d[0] * u - d[1] * v * 0.5) * sc, hp[1] + (d[1] * u + d[0] * v * 0.5) * sc - z * sc];
      const line = (q0, q1, col, w) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); ctx.stroke(); };
      const leather = '#2a1e16', woodD = '#5e3e22';
      const s0 = fwd > 0 ? b - 0.36 : a + 0.12, hand = pt(s0 + 0.11, 0.38, 10.2);
      const parts = hs.map((v) => ({ v, hp: pt(fwd * 0.55, v, 0) }));
      // singletrees: a short wooden bar across the front of the wagon behind each horse
      for (const { v } of parts) line(pt(front + fwd * 0.03, v - 0.28, 4.3), pt(front + fwd * 0.03, v + 0.28, 4.3), woodD, 0.8);
      if (!single) line(pt(front, 0, 3.6), pt(fwd * 0.62, 0, 8.4), woodD, 0.9);   // the pole runs between the pair to the yoke
      parts.forEach(({ v, hp }, i) => {
        const far = (side) => {
          const sgn = side ? 1 : -1;
          line(pt(front + fwd * 0.03, v + sgn * 0.26, 4.3), on(hp, 4.8, 8.2, sgn * 1.3), leather, 0.45);   // trace
          if (single) line(pt(front, sgn * 0.42, 4.2), on(hp, 6.4, 8.8, sgn * 1.5), woodD, 0.7);        // shaft
        };
        far(false);
        horse(hp[0], hp[1], { d, ...breed, ph: trot + v * 2, moving: (t.v ?? 1) > 0.15, s: sc });
        far(true);
        line(hand, on(hp, 9.6, 11.4, 0), leather, 0.3);                                                  // reins to the bit
      });
      if (!single) line(on(parts[0].hp, 6, 9, 0), on(parts[1].hp, 6, 9, 0), woodD, 0.8);               // neck yoke
    };
    const away = pt(fwd * 0.55, 0, 0)[1] < p.y;
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.ellipse(p.x - d[0] * 4, p.y + 1, 15, 5, 0, 0, 7); ctx.fill();
    if (away) team();
    for (const [u, r] of [[rear + fwd * 0.17, 3.2], [front - fwd * 0.17, 2.7]]) spokedWheel(pt(u, -1.1, r), r, fwd, '#4a4540', 10);
    // undercarriage and the floor
    vbox(pt, a + 0.04, b - 0.04, 3.2, Z0, '#5e3e22');
    poly([pt(a, -1, Z0), pt(b, -1, Z0), pt(b, 1, Z0), pt(a, 1, Z0)], '#b88a55', edge, 0.3);
    ctx.strokeStyle = 'rgba(90,60,30,0.45)'; ctx.lineWidth = 0.25; ctx.beginPath();
    for (let k = 1; k < 6; k++) { const v = -1 + k / 3, q0 = pt(a, v, Z0), q1 = pt(b, v, Z0); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); }
    ctx.stroke();
    // far side board and tailboard (behind the load)
    slab(a, b, -1, -1 + T, Z0, ZS, wood);
    const ru0 = fwd > 0 ? a : b - Tu, ru1 = fwd > 0 ? a + Tu : b;
    slab(ru0, ru1, -1 + T, 1 - T, Z0, ZS, wood);
    // the load, by wagon: milk cans, produce crates, or a few hay bales
    const kind = Math.floor(t.seed * 3) % 3, lo = fwd > 0 ? a + 0.1 : a + 0.42, hi = fwd > 0 ? b - 0.42 : b - 0.1, L = hi - lo;
    if (kind === 0) {
      const cans = [];
      for (let k = 0; k < 6; k++) cans.push(pt(lo + 0.14 + (L - 0.28) * ((k >> 1) + 0.5) / 3, k % 2 ? 0.3 : -0.3, Z0));
      cans.sort((c1, c2) => c1[1] - c2[1]);
      for (const q of cans) {
        // a can stands a little lower than the side boards, so only its lid shows above them
        ctx.fillStyle = '#c9ced3'; ctx.fillRect(q[0] - 1.05, q[1] - 3.2, 2.1, 3.2); ctx.fillStyle = '#e4e8eb'; ctx.fillRect(q[0] - 1.05, q[1] - 3.2, 0.8, 3.2);
        ctx.fillStyle = '#9aa1a8'; ctx.beginPath(); ctx.ellipse(q[0], q[1] - 3.3, 0.9, 0.42, 0, 0, 7); ctx.fill(); ctx.fillRect(q[0] - 0.45, q[1] - 4, 0.9, 0.7);
      }
    } else if (kind === 1) {
      const fruit = ['#d8453a', '#e8a23a', '#6aa64a', '#e2d24a'];
      for (let k = 0; k < 4; k++) {
        const u = lo + L * (k >> 1) * 0.5, v0 = k % 2 ? 0.02 : -0.82;
        slab(u, u + L * 0.44, v0, v0 + 0.8, Z0, Z0 + 2.6, '#b4884f');
        const c = pt(u + L * 0.22, v0 + 0.4, Z0 + 2.7); ctx.fillStyle = fruit[(k + Math.floor(t.seed)) % 4];
        for (let n = 0; n < 5; n++) { ctx.beginPath(); ctx.arc(c[0] + (n - 2) * 1.1, c[1] - 0.3 + (n % 2) * 0.7, 0.75, 0, 7); ctx.fill(); }
      }
    } else {
      for (let k = 0; k < 4; k++) { const u0 = lo + L * (k >> 1) * 0.5, v0 = k % 2 ? 0.02 : -0.84; slab(u0, u0 + L * 0.46, v0, v0 + 0.82, Z0, Z0 + 2.6, '#d6be62'); }
    }
    // box seat with a backrest, the driver (and often a child) sitting on it
    const s0 = fwd > 0 ? b - 0.36 : a + 0.12, s1 = s0 + 0.22, sBack = fwd > 0 ? s0 : s1 - 0.05;
    const fu0 = fwd > 0 ? b - Tu : a, fu1 = fwd > 0 ? b : a + Tu;
    const backrest = () => slab(sBack, sBack + 0.05, -0.8, 0.8, 7.2, 9.6, '#6e4a2a'), dash = () => slab(fu0, fu1, -1 + T, 1 - T, Z0, 8, '#a37446');
    // coming toward us the backrest is behind the driver and the dash in front of him; driving away it is the other way round
    if (away) dash(); else backrest();
    slab(s0, s1, -0.8, 0.8, Z0, 7.2, '#7a5532');
    const seated = (v, o, lap) => {
      const q = pt((s0 + s1) / 2, v, 7.2 - 5.6 * (o.s || 0.9)), hipY = q[1] - 5.6 * (o.s || 0.9);
      ctx.save(); ctx.beginPath(); ctx.rect(q[0] - 30, hipY - 40, 60, 40.4); ctx.clip(); folk(q[0], q[1], { dir: fwd, pose: 'stand', ...o }); ctx.restore();
      const k0 = pt((s0 + s1) / 2, v, 7.4), k1 = pt((s0 + s1) / 2 + fwd * 0.2, v, 7.2);
      ctx.strokeStyle = lap; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(k0[0], k0[1]); ctx.lineTo(k1[0], k1[1]); ctx.stroke(); ctx.lineCap = 'butt';
    };
    if (Math.floor(t.seed * 5) % 2) seated(-0.4, { s: 0.75, kid: false, shirt: '#8fbf9a', hat: 'straw' }, '#2e3a4a');
    seated(0.38, { s: 0.9, beard: true, hat: 'straw', shirt: PLAIN_SHIRT[Math.floor(t.seed) % PLAIN_SHIRT.length], reins: true }, '#1e1f22');
    if (away) backrest(); else dash();
    // the near side board over everyone's legs, with its stakes
    slab(a, b, 1 - T, 1, Z0, ZS, wood);
    ctx.strokeStyle = '#6e4a2a'; ctx.lineWidth = 0.6; ctx.beginPath();
    for (const u of [0.2, 0.5, 0.8]) { const q0 = pt(a + (b - a) * u, 1.01, Z0), q1 = pt(a + (b - a) * u, 1.01, ZS); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]); }
    ctx.stroke();
    for (const [u, r] of [[rear + fwd * 0.17, 3.2], [front - fwd * 0.17, 2.7]]) spokedWheel(pt(u, 1.1, r), r, fwd, '#2a2420', 10);
    // slow-moving-vehicle triangle on the tailboard when the back faces us
    if (fwd < 0) {
      const c = pt(b + 0.01, 0, 5.6);
      ctx.fillStyle = '#c8202f'; ctx.beginPath(); ctx.moveTo(c[0], c[1] - 2.4); ctx.lineTo(c[0] + 2.2, c[1] + 1.4); ctx.lineTo(c[0] - 2.2, c[1] + 1.4); ctx.fill();
      ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(c[0], c[1] - 1.3); ctx.lineTo(c[0] + 1.2, c[1] + 0.8); ctx.lineTo(c[0] - 1.2, c[1] + 0.8); ctx.fill();
    }
    if (!away) team();
  },
  // Amish kick scooter: two big equal spoked wheels, a dropped deck just above the road, a rear mudguard,
  // and a tall upright handlebar with grips and a hand brake (no pedals: bicycles are not allowed)
  scooter(gx, gy, t) {
    const fwd = t.dir > 0 ? 1 : -1, pt = frameOf(gx, gy, t, 0.27, 0.12), kick = Math.sin(time * 5 + t.seed), girl = Math.floor(t.seed) % 2 === 0;
    const R = 2.3, r0 = pt(-fwd * 0.78, 0, R), f0 = pt(fwd * 0.78, 0, R), col = ['#2b4a6a', '#3d3f44', '#5a2e2e'][Math.floor(t.seed * 3) % 3];
    spokedWheel(r0, R, fwd, '#1e1f22', 12);
    // rear mudguard over the back wheel
    ctx.strokeStyle = '#2a2b2e'; ctx.lineWidth = 0.9; ctx.beginPath();
    ctx.ellipse(r0[0], r0[1], R * 0.62, R * 1.18, 0, fwd > 0 ? Math.PI * 1.05 : Math.PI * 1.35, fwd > 0 ? Math.PI * 1.65 : Math.PI * 1.95); ctx.stroke();
    // dropped deck: a flat platform low between the wheels
    const dz = 0.9, D = [pt(-fwd * 0.5, -0.32, dz), pt(fwd * 0.38, -0.32, dz), pt(fwd * 0.38, 0.32, dz), pt(-fwd * 0.5, 0.32, dz)];
    poly(D, '#c9b48a', 'rgba(30,25,20,0.6)', 0.4);
    poly([D[3], D[2], [D[2][0], D[2][1] + 0.8], [D[3][0], D[3][1] + 0.8]], shade(col, -0.2), null);
    // frame: from the deck up to the rear axle, and from the deck up the head tube
    const dr = pt(-fwd * 0.5, 0, dz + 0.4), df = pt(fwd * 0.38, 0, dz + 0.4), head = pt(fwd * 0.74, 0, 5.2), hb = pt(fwd * 0.66, 0, 8.6);
    ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.lineCap = 'round'; ctx.beginPath();
    ctx.moveTo(r0[0], r0[1]); ctx.lineTo(dr[0], dr[1]); ctx.moveTo(df[0], df[1]); ctx.lineTo(head[0], head[1]); ctx.stroke();
    // the rider stands on the deck; the fork, front wheel and bar come after so they pass in front of her
    const st = pt(-fwd * 0.08, 0, dz + 0.6);
    folk(st[0], st[1], { woman: girl, kid: !!(Math.floor(t.seed * 7) % 3 === 0), s: 0.95, bonnet: girl, hat: 'straw', dress: PLAIN_DRESS[Math.floor(t.seed * 5) % PLAIN_DRESS.length], shirt: '#9fc3e0', dir: fwd, pose: 'stand', ph: kick, k: Math.floor(t.seed) });
    spokedWheel(f0, R, fwd, '#1e1f22', 12);
    ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(f0[0], f0[1]); ctx.lineTo(head[0], head[1]); ctx.lineTo(hb[0], hb[1]); ctx.stroke();
    // handlebar across, black grips, and the brake lever
    const hL = pt(fwd * 0.66, -0.42, 8.6), hR = pt(fwd * 0.66, 0.42, 8.6);
    ctx.strokeStyle = '#3a3b3f'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(hL[0], hL[1]); ctx.lineTo(hR[0], hR[1]); ctx.stroke();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.1; ctx.beginPath();
    for (const [q, s2] of [[hL, -1], [hR, 1]]) { const e = pt(fwd * 0.66, s2 * 0.62, 8.6); ctx.moveTo(q[0], q[1]); ctx.lineTo(e[0], e[1]); }
    ctx.stroke();
    ctx.strokeStyle = '#8a8d92'; ctx.lineWidth = 0.4; const bl = pt(fwd * 0.76, 0.4, 7.9); ctx.beginPath(); ctx.moveTo(hR[0], hR[1]); ctx.lineTo(bl[0], bl[1]); ctx.stroke();
    ctx.lineCap = 'butt';
    // the pushing foot, swinging along the road beside the deck
    const ft = pt(-fwd * (0.3 + kick * 0.5), 0.45, Math.max(0, -kick) * 2); ctx.fillStyle = '#1e1f22'; ctx.fillRect(ft[0] - 0.8, ft[1] - 0.6, 1.6, 0.7);
  },
  plain(gx, gy, t) {
    const pt = frameOf(gx, gy, t, 0.22, 0.12), fwd = t.dir > 0 ? 1 : -1, v = Math.floor(t.seed * 3) % 5, ph = time * 6 * (t.v ?? 1) + t.seed;
    const walk = (t.v ?? 1) > 0.1 ? 'walk' : 'stand', k = Math.floor(t.seed * 11);
    const pair = [
      [{ beard: true, hat: 'black', vest: true, shirt: '#f2f0ea' }, { woman: true, bonnet: true }],
      [{ woman: true, item: 'basket' }, { woman: true, kid: true }],
      [{ beard: true, hat: 'straw', item: 'pitchfork' }, { kid: true, hat: 'straw', item: 'bucket' }],
      [{ woman: true, kid: true, item: 'pie' }, { woman: true, kid: true, bonnet: true }],
      [{ beard: true, grey: true, hat: 'straw', item: 'milkcan' }, null],
    ][v];
    pair.forEach((o, i) => { if (!o) return; const q = pt(i ? -0.7 : 0.7, 0, 0); folk(q[0], q[1], { ...o, pose: walk, ph: ph + i * 1.7, dir: fwd, k: k + i }); });
  },
});

// ---------- buildings ----------
// a pitched roof over a box: ridge along the long (left-top / bottom-right) direction, gable end facing right
function pitched(B, rh, roof, wall, over = 0) {
  const mL = [(B.t[0] + B.l[0]) / 2, (B.t[1] + B.l[1]) / 2 - rh], mR = [(B.r[0] + B.b[0]) / 2, (B.r[1] + B.b[1]) / 2 - rh];
  poly([B.t, B.r, mR, mL], shade(roof, -0.12));
  poly([[B.l[0] - over, B.l[1] + over * 0.3], [B.b[0], B.b[1] + over * 0.6], [mR[0], mR[1] + 0.5], [mL[0] - over, mL[1]]], roof);
  poly([B.r, B.b, mR], wall);
  if (!lod) {
    roofTex(B.l, B.b, mR, mL, 'slate', roof.length * 7 + rh); eaves(B, mL, mR);
    ctx.save(); ctx.beginPath(); ctx.moveTo(B.r[0], B.r[1]); ctx.lineTo(B.b[0], B.b[1]); ctx.lineTo(mR[0], mR[1]); ctx.closePath(); ctx.clip(); ctx.strokeStyle = 'rgba(40,30,20,0.16)'; ctx.lineWidth = 0.3; ctx.beginPath();
    for (let z = 2; z < rh + 14; z += 2) { ctx.moveTo(B.b[0], B.b[1] - z); ctx.lineTo(B.r[0], B.r[1] - z); } ctx.stroke(); ctx.restore();
  }
  return { mL, mR };
}
// a round silo: concrete staves or blue glass-lined steel, with a dome
function silo(cx, cy, r, h, col, dome = true) {
  const ry = r * HH / HW;
  const g = ctx.createLinearGradient(cx - r, 0, cx + r, 0); g.addColorStop(0, shade(col, -0.28)); g.addColorStop(0.42, shade(col, 0.12)); g.addColorStop(1, shade(col, -0.14));
  ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx - r, cy - h); ctx.ellipse(cx, cy - h, r, ry, 0, Math.PI, Math.PI * 2); ctx.lineTo(cx + r, cy); ctx.ellipse(cx, cy, r, ry, 0, 0, Math.PI); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 0.4;
  for (let z = 6; z < h - 2; z += 6) { ctx.beginPath(); ctx.ellipse(cx, cy - z, r, ry, 0, 0, Math.PI); ctx.stroke(); }
  if (dome) { ctx.fillStyle = shade(col, 0.05); ctx.beginPath(); ctx.ellipse(cx, cy - h, r, r * 0.8, 0, Math.PI, Math.PI * 2); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.stroke(); }
  else { ctx.fillStyle = shade(col, 0.2); ctx.beginPath(); ctx.ellipse(cx, cy - h, r, ry, 0, 0, 7); ctx.fill(); }
}
function hexSign(x, y, r) {
  // a painted barn star (hex sign) on the gable
  ctx.fillStyle = '#f2ece0'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.fillStyle = '#2f5fa8'; ctx.beginPath(); ctx.arc(x, y, r * 0.82, 0, 7); ctx.fill();
  ctx.fillStyle = '#f2c94c'; ctx.beginPath();
  for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, rr = k % 2 ? r * 0.3 : r * 0.75; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.fill(); ctx.fillStyle = '#c8202f'; ctx.beginPath(); ctx.arc(x, y, r * 0.22, 0, 7); ctx.fill();
}
function xDoor(B0, B1, z0, z1) {
  // a big white-trimmed barn door with the X brace
  poly([[B0[0], B0[1] - z0], [B1[0], B1[1] - z0], [B1[0], B1[1] - z1], [B0[0], B0[1] - z1]], '#8e2e24', '#f2ece0', 0.8);
  ctx.strokeStyle = '#f2ece0'; ctx.lineWidth = 0.6; ctx.beginPath();
  ctx.moveTo(B0[0], B0[1] - z0); ctx.lineTo(B1[0], B1[1] - z1); ctx.moveTo(B1[0], B1[1] - z0); ctx.lineTo(B0[0], B0[1] - z1); ctx.stroke();
}
function shade2(x, y, f, z, u, w, v, h, side) {
  // a farmhouse window: white frame, dark green roller blind half down, warm lamp light at night
  const P = side === 'R' ? onR : onL, a = P(x, y, f, u), b = P(x, y, f, u + w);
  poly([[a[0], a[1] - z - v], [b[0], b[1] - z - v], [b[0], b[1] - z - v - h], [a[0], a[1] - z - v - h]], '#2c4a3c', '#f6f2e6', 0.7);
  poly([[a[0], a[1] - z - v - h * 0.45], [b[0], b[1] - z - v - h * 0.45], [b[0], b[1] - z - v - h], [a[0], a[1] - z - v - h]], '#2f5a3e', null);
}
const lamplight = (x, y, lit) => { if (lit) lights.push({ glow: true, x, y, r: 6, col: '255,190,110', a: 0.55 }); };
function martinHouse(x, y) {
  ctx.strokeStyle = '#e9e4d8'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 26); ctx.stroke();
  box(x, y - 26, 0.08, 0, 4, '#f4f2ec'); poly([[x - 3, y - 30.5], [x, y - 33], [x + 3, y - 30.5]], '#c8202f', null);
}

Object.assign(STYLES, {
  // white clapboard farmhouse with a green metal roof, the Grossdaadi Haus (grandparents' wing) beside it,
  // a front porch, a martin house on a pole and a wash line now and then. Bigger for the Brownstone and Smart Lofts.
  farmhouse(x, y, def, seed, lit) {
    const big = def.pop >= 24 || def.style === 'lofts', f = big ? 0.5 : 0.42, h = big ? 22 : 18, white = ['#f6f4ee', '#f1efe6', '#eae6da'][seed % 3];
    const roof = ['#4f6b52', '#5b5f66', '#7a3b33'][seed % 3];
    const B = box(x - 3, y - 2, f, 0, h, white);
    ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 0.4;
    for (let z = 2; z < h; z += 2) for (const side of [onR, onL]) { const a = side(x - 3, y - 2, f, 0), b = side(x - 3, y - 2, f, 1); ctx.beginPath(); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(b[0], b[1] - z); ctx.stroke(); }   // clapboard
    box(x - 10, y - 8, 0.06, h, 8, '#9a5a44');                                                                           // chimney
    pitched(B, big ? 14 : 12, roof, white);
    for (let r = 0; r < (big ? 2 : 2); r++) for (const u of [0.15, 0.55]) { shade2(x - 3, y - 2, f, 0, u, 0.2, 3 + r * 9, 6, 'R'); }
    for (const u of [0.25, 0.65]) shade2(x - 3, y - 2, f, 0, u, 0.18, 12, 6, 'L');
    if (lit) { const q = onR(x - 3, y - 2, f, 0.25); lamplight(q[0], q[1] - 6, true); }
    // the low wing stands in front of the main block on the right, so it is drawn after it
    const W = box(x + 12, y + 5, 0.26, 0, 12, white); pitched(W, 7, roof, white);
    // porch on the front with a bench
    const p0 = onL(x - 3, y - 2, f, 0.05), p1 = onL(x - 3, y - 2, f, 0.95);
    poly([[p0[0], p0[1] - 9], [p1[0], p1[1] - 9], [p1[0] + 4, p1[1] - 7], [p0[0] + 4, p0[1] - 7]], shade(roof, 0.1), 'rgba(40,40,40,0.4)', 0.4);
    ctx.strokeStyle = '#f6f2e6'; ctx.lineWidth = 0.8; ctx.beginPath(); for (const u of [0, 0.5, 1]) { const q = lerp([p0[0] + 4, p0[1]], [p1[0] + 4, p1[1]], u); ctx.moveTo(q[0], q[1] + 2); ctx.lineTo(q[0], q[1] - 7); } ctx.stroke();
    if (seed % 3 === 0) martinHouse(x + 20, y - 4);
    if (big) { const q = onL(x - 3, y - 2, f, 0.5); folk(q[0] + 6, q[1] + 3, { woman: true, pose: 'sell', k: seed, dir: -1 }); }
  },
  // red bank barn: fieldstone lower storey, red board walls, forebay, X doors, cupola, and silos.
  // The big one (a landmark, or the Data Hub on this map) gets two silos and a hex sign.
  bankbarn(x, y, def, seed, lit) {
    const big = def.big || def.landmark || def.style === 'warehouse', red = ['#a8372b', '#9a3027', '#b0402f'][seed % 3];
    const L = def.landmark, f = big ? 0.64 : 0.5, cx = x - 2, cy = y - 1, SB = L ? 4.5 : 7, WH = L ? 9 : big ? 17 : 13, RH = L ? 9 : big ? 18 : 14;
    if (big || seed % 2) silo(cx + (big ? 22 : 12), cy - (big ? 6 : 9), big ? (L ? 4 : 5.5) : 4, big ? (L ? 24 : 40) : 26, big ? '#4f78a8' : '#cfc8b8');   // behind the barn, on its own lot
    if (big) silo(cx + 26, cy + 2, L ? 3.4 : 4.6, L ? 20 : 34, '#cfc8b8');
    box(cx, cy, f, 0, SB, '#a69a86');                                                                                      // stone base
    ctx.fillStyle = 'rgba(80,70,60,0.35)'; for (let k = 0; k < 18; k++) { const q = onR(cx, cy, f, (k % 9) / 9 + 0.04); ctx.fillRect(q[0], q[1] - 1.5 - (k > 8 ? SB * 0.45 : 0), 2.4, 1); }
    const B = box(cx, cy, f, SB, WH, red);
    ctx.strokeStyle = 'rgba(60,20,15,0.25)'; ctx.lineWidth = 0.4;
    for (let k = 1; k < 20; k++) for (const side of [onR, onL]) { const q = side(cx, cy, f, k / 20); ctx.beginPath(); ctx.moveTo(q[0], q[1] - SB); ctx.lineTo(q[0], q[1] - SB - WH); ctx.stroke(); }
    const { mL, mR } = pitched(B, RH, '#55575c', red);
    xDoor(onL(cx, cy, f, 0.35), onL(cx, cy, f, 0.62), SB + 1, SB + WH - 1);
    xDoor(onR(cx, cy, f, 0.15), onR(cx, cy, f, 0.35), 0.5, SB - 0.5);
    // white trim on the corners and the gable
    ctx.strokeStyle = '#f2ece0'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(B.b[0], B.b[1]); ctx.lineTo(B.bb[0], B.bb[1]); ctx.moveTo(B.r[0], B.r[1]); ctx.lineTo(mR[0], mR[1]); ctx.lineTo(B.b[0], B.b[1]); ctx.stroke();
    if (big) hexSign((B.r[0] + B.b[0] + mR[0]) / 3, (B.r[1] + B.b[1] + mR[1]) / 3 + 1, L ? 2.2 : 3.4);
    // cupola vent on the ridge
    const rc = lerp(mL, mR, 0.5); box(rc[0], rc[1] + 2, 0.06, 0, 5, '#f2ece0'); poly([[rc[0] - 3, rc[1] - 3], [rc[0], rc[1] - 7], [rc[0] + 3, rc[1] - 3]], '#55575c', null);
    if (seed % 4 === 0 || def.landmark) { const q = onR(cx, cy, f, 0.75); folk(q[0] + 4, q[1] + 5, { item: 'pitchfork', beard: true, hat: 'straw', k: seed, pose: 'stand' }); }
  },
  // Grossdaadi-Haus: the small house for the grandparents next to the farmhouse, one storey and a half,
  // white with a porch, a single chimney and a bench by the door
  dawdihaus(x, y, def, seed, lit) {
    const white = ['#f6f4ee', '#f1efe6', '#eae6da'][seed % 3], roof = ['#5b5f66', '#4f6b52', '#7a3b33'][(seed + 1) % 3], f = 0.34, h = 12;
    const B = box(x + 2, y + 2, f, 0, h, white);
    ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 0.4;
    for (let z = 2; z < h; z += 2) for (const side of [onR, onL]) { const a = side(x + 2, y + 2, f, 0), b = side(x + 2, y + 2, f, 1); ctx.beginPath(); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(b[0], b[1] - z); ctx.stroke(); }
    box(x - 3, y - 3, 0.05, h, 6, '#9a5a44');
    pitched(B, 9, roof, white);
    for (const u of [0.3, 0.7]) shade2(x + 2, y + 2, f, 0, u, 0.2, 3, 5, 'R');
    shade2(x + 2, y + 2, f, 0, 0.5, 0.2, 3, 6, 'L');
    if (lit) { const q = onR(x + 2, y + 2, f, 0.3); lamplight(q[0], q[1] - 5, true); }
    const p0 = onL(x + 2, y + 2, f, 0.1), p1 = onL(x + 2, y + 2, f, 0.9);
    poly([[p0[0], p0[1] - 7], [p1[0], p1[1] - 7], [p1[0] + 3, p1[1] - 5.5], [p0[0] + 3, p0[1] - 5.5]], shade(roof, 0.1), 'rgba(40,40,40,0.4)', 0.4);
    if (seed % 3 === 0) { const q = onL(x + 2, y + 2, f, 0.5); folk(q[0] + 4, q[1] + 3, { woman: true, grey: true, k: seed, pose: 'sew', dir: -1 }); }
  },
  // tobacco shed: a tall, long barn where the leaves hang to dry; every few boards swing open as vents
  tobaccoshed(x, y, def, seed) {
    const f = 0.44, h = 20, col = ['#7a3b30', '#5e5a54', '#8a4a34'][seed % 3];
    const B = box(x, y, f, 0, h, col);
    const vent = (side, k) => (seed + k * 3) % 4 === 0;
    for (const side of [onR, onL]) for (let k = 1; k < 14; k++) {
      const u = k / 14, q = side(x, y, f, u);
      ctx.strokeStyle = 'rgba(30,15,10,0.35)'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(q[0], q[1] - 1); ctx.lineTo(q[0], q[1] - h + 1); ctx.stroke();
      if (vent(side, k)) { ctx.fillStyle = '#2a1c14'; ctx.fillRect(q[0] - 0.7, q[1] - h + 3, 1.4, h - 6); ctx.fillStyle = shade(col, 0.15); ctx.fillRect(q[0] + 0.6, q[1] - h + 3, 0.8, h - 6); }
    }
    pitched(B, 9, '#55575c', col);
    // a few bundles of leaves hanging inside the open front door
    const d0 = onL(x, y, f, 0.4), d1 = onL(x, y, f, 0.62);
    poly([[d0[0], d0[1]], [d1[0], d1[1]], [d1[0], d1[1] - 11], [d0[0], d0[1] - 11]], '#2a1c14', null);
    ctx.fillStyle = '#8a6a2a'; for (let k = 0; k < 4; k++) { const q = lerp(d0, d1, 0.15 + k * 0.23); ctx.fillRect(q[0] - 0.6, q[1] - 10.5, 1.2, 4); }
  },
  corncrib(x, y, def, seed) {
    // a narrow slatted crib, wider at the top, the yellow ears showing through
    const B = box(x, y, 0.3, 2, 12, '#d8b24a');
    ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 0.8;
    for (let k = 0; k <= 8; k++) for (const side of [onR, onL]) { const q = side(x, y, 0.3, k / 8); ctx.beginPath(); ctx.moveTo(q[0], q[1] - 2); ctx.lineTo(q[0], q[1] - 14); ctx.stroke(); }
    pitched(B, 6, '#6b6e73', '#8a6236');
    ctx.fillStyle = '#5a4430'; for (const u of [0.1, 0.9]) for (const side of [onR, onL]) { const q = side(x, y, 0.3, u); ctx.fillRect(q[0] - 0.6, q[1] - 2, 1.2, 2); }
  },
  // shops (Frituur, Deli) become roadside stands: shoofly pie, apple butter, eggs and flowers, an honesty box
  stand(x, y, def, seed) {
    const pie = def.style === 'shop' ? def.awning : null;
    box(x, y + 2, 0.36, 0, 6, '#9a7046');
    for (let k = 0; k < 5; k++) { const q = onR(x, y + 2, 0.36, 0.1 + k * 0.18); ctx.fillStyle = k % 2 ? '#c98a4a' : '#7a3b4a'; ctx.beginPath(); ctx.ellipse(q[0], q[1] - 6.8, 1.6, 0.7, 0, 0, 7); ctx.fill(); }
    for (let k = 0; k < 4; k++) { const q = onL(x, y + 2, 0.36, 0.15 + k * 0.2); ctx.fillStyle = ['#a3392c', '#e8b46a', '#f4f2ec', '#6b2a3a'][k]; ctx.fillRect(q[0] - 0.8, q[1] - 9, 1.6, 2.4); }
    // little shingled roof on posts
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 0.9; ctx.beginPath();
    for (const q of [[x - HW * 0.36, y + 2], [x + HW * 0.36, y + 2], [x, y + 2 + HH * 0.36]]) { ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0], q[1] - 16); } ctx.stroke();
    const R = box(x, y + 2, 0.42, 16, 1, pie || '#5d5853'); pitched(R, 5, pie ? shade(pie, -0.1) : '#5d5853', '#9a7046');
    // hand-lettered sign
    const s0 = onR(x, y + 2, 0.5, 0.95); poly([[s0[0], s0[1] - 4], [s0[0] + 8, s0[1] - 8], [s0[0] + 8, s0[1] - 12], [s0[0], s0[1] - 8]], '#f4f2ec', '#6b4a2a', 0.5);
    ctx.fillStyle = '#a3392c'; ctx.fillRect(s0[0] + 1.5, s0[1] - 8.8, 4.6, 0.8); ctx.fillRect(s0[0] + 1.5, s0[1] - 7.3, 3.4, 0.6);
    const q = onL(x, y + 2, 0.36, 0.5); folk(q[0] - 3, q[1] + 6, { woman: true, pose: 'sell', k: seed, dir: 1 });
    if (seed % 2) folk(q[0] - 9, q[1] + 8, { woman: true, kid: true, k: seed + 1, dir: 1, item: 'pie' });
  },
  // Aermotor-style windmill pumping water into a trough for the cows
  windpump(x, y, def, seed) {
    const H = 34, top = [x, y - H];
    ctx.strokeStyle = '#7a7d82'; ctx.lineWidth = 0.7; ctx.beginPath();
    for (const [dx, dy] of [[-6, 2], [6, 2], [-3, -2], [3, 4]]) { ctx.moveTo(x + dx, y + dy); ctx.lineTo(top[0] + dx * 0.12, top[1]); }
    for (let k = 1; k < 5; k++) { const z = k / 5, w = 6 * (1 - z * 0.88); ctx.moveTo(x - w, y + 2 - H * z); ctx.lineTo(x + w, y + 2 - H * z); }
    ctx.stroke();
    const a = (tNow() * (1.2 + (weather.wind || 0) / 12) + seed) % (Math.PI * 2);
    ctx.fillStyle = '#cfd3d6'; ctx.strokeStyle = '#8a8e93'; ctx.lineWidth = 0.3;
    for (let k = 0; k < 16; k++) { const b = a + k / 16 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(top[0] + Math.cos(b) * 2, top[1] + Math.sin(b) * 2); ctx.lineTo(top[0] + Math.cos(b) * 9, top[1] + Math.sin(b) * 9); ctx.lineTo(top[0] + Math.cos(b + 0.16) * 9, top[1] + Math.sin(b + 0.16) * 9); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    ctx.fillStyle = '#5a5e66'; ctx.beginPath(); ctx.arc(top[0], top[1], 1.6, 0, 7); ctx.fill();
    poly([[top[0] + 1, top[1]], [top[0] + 12, top[1] - 1.5], [top[0] + 14, top[1] - 5], [top[0] + 11, top[1] + 2]], '#c8202f', null);   // tail vane
    box(x + 10, y + 4, 0.16, 0, 3, '#8a9096');                                                                           // trough
    ctx.fillStyle = '#5aa0c8'; ctx.beginPath(); ctx.ellipse(x + 10, y + 1, 4, 1.4, 0, 0, 7); ctx.fill();
  },
  // the 5G Lamppost on this map: a tall wooden post with a hanging kerosene lantern (the "lantern light" still carries the signal)
  lantern(x, y, def, seed, lit) {
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 30); ctx.lineTo(x + 7, y - 30); ctx.stroke();
    ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(x + 6, y - 30); ctx.lineTo(x + 6, y - 26); ctx.stroke();
    const lx = x + 6, ly = y - 23;
    ctx.fillStyle = '#1e1f22'; ctx.fillRect(lx - 1.8, ly - 3.6, 3.6, 0.8); ctx.fillRect(lx - 1.6, ly + 2, 3.2, 0.8);
    ctx.fillStyle = nightFactor(hourNow()) > 0.2 ? '#ffd27a' : '#f2ece0'; ctx.fillRect(lx - 1.3, ly - 2.8, 2.6, 4.8);
    ctx.strokeStyle = '#1e1f22'; ctx.lineWidth = 0.3; ctx.strokeRect(lx - 1.3, ly - 2.8, 2.6, 4.8);
    if (nightFactor(hourNow()) > 0.2) lights.push({ glow: true, x: lx, y: ly, r: 16, col: '255,196,110', a: 0.7 });
    // hitching post at the foot
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 8, y + 2); ctx.lineTo(x - 8, y - 5); ctx.lineTo(x + 2, y - 3); ctx.lineTo(x + 2, y + 4); ctx.stroke();
  },
  // the factories and the Maker Workshop: smaller working barns, each with its own trade out front
  workbarn(x, y, def, seed, lit) {
    const res = Object.keys(def.produce || {})[0], col = res === 'copper' ? '#8a6a4a' : res === 'polymer' ? '#f1efe6' : res === 'silicon' ? '#b0402f' : '#9a3027';
    const B = box(x - 2, y - 2, 0.46, 0, 15, col);
    ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.lineWidth = 0.4; for (let k = 1; k < 14; k++) for (const side of [onR, onL]) { const q = side(x - 2, y - 2, 0.46, k / 14); ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0], q[1] - 15); ctx.stroke(); }
    pitched(B, 11, '#55575c', col);
    xDoor(onL(x - 2, y - 2, 0.46, 0.3), onL(x - 2, y - 2, 0.46, 0.65), 0.5, 11);
    if (res === 'silicon') { silo(x + 16, y - 2, 4.2, 24, '#c9ccd0', false); silo(x + 20, y + 4, 3.6, 20, '#c9ccd0', false); }      // grain bins
    else if (res === 'copper') { for (let k = 0; k < 5; k++) { ctx.fillStyle = k % 2 ? '#8a6236' : '#a77a46'; ctx.beginPath(); ctx.ellipse(x + 14 + (k % 3) * 3, y + 6 - Math.floor(k / 3) * 3, 1.6, 1.6, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#e8cf9a'; ctx.beginPath(); ctx.arc(x + 14 + (k % 3) * 3, y + 6 - Math.floor(k / 3) * 3, 0.8, 0, 7); ctx.fill(); } const q = onR(x - 2, y - 2, 0.46, 0.8); folk(q[0] + 4, q[1] + 6, { pose: 'saw', hat: 'straw', beard: true, k: seed }); }   // sawmill
    else if (res === 'polymer') { for (let k = 0; k < 4; k++) { ctx.fillStyle = '#c8ccd0'; ctx.fillRect(x + 12 + k * 3, y + 3, 2, 4); ctx.fillStyle = '#9aa0a6'; ctx.fillRect(x + 12.5 + k * 3, y + 2.3, 1, 0.8); } const q = onR(x - 2, y - 2, 0.46, 0.7); folk(q[0] + 6, q[1] + 6, { woman: true, item: 'bucket', k: seed }); }   // dairy with milk cans
    else { for (let k = 0; k < 4; k++) box(x + 14, y + 5 - k * 1.5, 0.12, k * 1.5, 1.4, '#c9a26a'); const q = onR(x - 2, y - 2, 0.46, 0.8); folk(q[0] + 4, q[1] + 6, { pose: 'hammer', hat: 'straw', beard: true, k: seed, dir: 1 }); }   // carpentry
    if (lit) { const q = onR(x - 2, y - 2, 0.46, 0.4); lamplight(q[0], q[1] - 6, true); }
  },
  // the Skyscraper becomes a pair of tall silos with a feed mill shed
  silo(x, y, def, seed) {
    pitched(box(x - 6, y + 2, 0.32, 0, 12, '#a8372b'), 7, '#55575c', '#a8372b');
    silo(x + 6, y - 6, 6.5, 62, '#3f6f9f'); silo(x + 14, y + 2, 6, 54, '#cfc8b8');
    ctx.strokeStyle = '#7a7d82'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(x + 6, y - 72); ctx.lineTo(x - 4, y - 14); ctx.stroke();   // filling pipe
  },
  // the Vendu (auction barn): a long white barn with open doors, the auctioneer's stand and buggies hitched outside
  vendu(x, y, def, seed, lit) {
    const f = 0.72, H = 11, B = box(x, y, f, 0, H, '#efece4');
    ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 0.4; for (let k = 1; k < 30; k++) for (const side of [onR, onL]) { const q = side(x, y, f, k / 30); ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0], q[1] - H); ctx.stroke(); }
    const { mR } = pitched(B, 10, '#55575c', '#efece4');
    for (const u of [0.18, 0.55]) { const a = onL(x, y, f, u), b = onL(x, y, f, u + 0.2); poly([a, b, [b[0], b[1] - 8], [a[0], a[1] - 8]], '#2a221c', '#8e2e24', 0.8); }
    // a small upright board on the gable: VENDU (auction)
    const g = [(B.r[0] + B.b[0] + mR[0]) / 3, (B.r[1] + B.b[1] + mR[1]) / 3 + 1];
    ctx.save(); ctx.translate(g[0], g[1]); ctx.scale(1 / tallK, HH / HH0 / tallK);
    ctx.fillStyle = '#2f3f6b'; ctx.fillRect(-9, -3, 18, 6); ctx.strokeStyle = '#f2ece0'; ctx.lineWidth = 0.6; ctx.strokeRect(-9, -3, 18, 6);
    ctx.font = '700 4.2px Fredoka, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f2ece0'; ctx.fillText('VENDU', 0, 0.3);
    ctx.restore();
    // hitching rail with two horses, and a crowd at the door
    const r0 = onL(x, y, 0.95, 0.1), r1 = onL(x, y, 0.95, 0.32); ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(r0[0], r0[1] - 3); ctx.lineTo(r1[0], r1[1] - 3); ctx.moveTo(r0[0], r0[1]); ctx.lineTo(r0[0], r0[1] - 3); ctx.moveTo(r1[0], r1[1]); ctx.lineTo(r1[0], r1[1] - 3); ctx.stroke();
    const dl = [-HW / Math.hypot(HW, HH0), HH0 / Math.hypot(HW, HH0)];
    horse(r0[0] + 2, r0[1] + 5, { d: dl, col: '#2e2420', moving: false, s: 0.85 });
    horse(r1[0] + 2, r1[1] + 5, { d: dl, col: '#6b3f22', moving: false, s: 0.85 });
    const dq = onL(x, y, f, 0.62);
    for (let k = 0; k < 5; k++) folk(dq[0] - 2 + k * 2.2, dq[1] + 3 + (k % 2), { woman: k % 2 === 1, bonnet: k === 3, beard: k % 2 === 0, hat: k ? 'black' : 'straw', k: seed + k, pose: k === 2 ? 'sell' : 'stand', dir: k % 2 ? 1 : -1 });
    if (lit) lamplight(dq[0], dq[1] - 6, true);
  },
  // the Cathedral on this map: a plain white meetinghouse (Amish worship at home; this is the community hall)
  meetinghouse(x, y, def, seed, lit) {
    const B = box(x, y, 0.62, 0, 18, '#f4f2ec');
    pitched(B, 14, '#3f4248', '#f4f2ec');
    for (const u of [0.12, 0.38, 0.62]) shade2(x, y, 0.62, 0, u, 0.16, 4, 9, 'R');
    for (const u of [0.2, 0.6]) shade2(x, y, 0.62, 0, u, 0.15, 4, 9, 'L');
    const d0 = onL(x, y, 0.62, 0.42), d1 = onL(x, y, 0.62, 0.58); poly([d0, d1, [d1[0], d1[1] - 10], [d0[0], d0[1] - 10]], '#5a3a28', '#f6f2e6', 0.6);
    // the bench wagon parked beside it (it carries the church benches from farm to farm)
    box(x + 22, y + 6, 0.22, 2, 8, '#55575c'); spokedWheel([x + 18, y + 10], 2.2, 1); spokedWheel([x + 27, y + 7], 2.2, 1);
    if (lit) { const q = onR(x, y, 0.62, 0.3); lamplight(q[0], q[1] - 8, true); }
  },
  // stone grist mill with a turning overshot water wheel
  watermill(x, y, def, seed, lit, b) {
    const big = def.landmark;
    // the wheel hangs in the water: on the right wall when the creek runs along that side, else on the left wall
    const wr = !!b && b.x !== undefined && isWater(b.x + (b.size || 1), b.y) && isWater(b.x + (b.size || 1), b.y + (b.size || 1) - 1);
    const B = box(x, y, big ? 0.62 : 0.5, 0, big ? 14 : 22, '#b8a98f');
    ctx.fillStyle = 'rgba(80,70,60,0.28)'; for (let k = 0; k < 40; k++) { const side = k % 2 ? onR : onL, q = side(x, y, big ? 0.62 : 0.5, (hash(k * 7) % 90) / 100 + 0.04); ctx.fillRect(q[0], q[1] - 2 - (hash(k * 13) % (big ? 11 : 20)), 2.6, 1.1); }
    pitched(B, big ? 9 : 14, '#5d5853', '#8a6236');
    for (const z of big ? [2, 8] : [4, 13]) for (const u of [0.2, 0.6]) shade2(x, y, big ? 0.62 : 0.5, 0, u, 0.14, z, big ? 4 : 6, 'R');
    // water wheel on the wall that faces the water
    const c = (wr ? onR : onL)(x, y, big ? 0.62 : 0.5, 0.5), wx = c[0] + (wr ? 4 : -4), wy = c[1] - (big ? 7 : 12), r = big ? 6.5 : 10, a = tNow() * 0.8;
    ctx.fillStyle = '#5aa0c8'; ctx.fillRect(wx - 2, wy - r - 4, 4, 4);
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(wx, wy, r * 0.5, r, 0, 0, 7); ctx.stroke();
    ctx.lineWidth = 0.8; ctx.beginPath(); for (let k = 0; k < 12; k++) { const b = a + k / 12 * Math.PI * 2; ctx.moveTo(wx, wy); ctx.lineTo(wx + Math.cos(b) * r * 0.5, wy + Math.sin(b) * r); } ctx.stroke();
    ctx.fillStyle = '#4a3020'; for (let k = 0; k < 12; k++) { const b = a + k / 12 * Math.PI * 2; ctx.fillRect(wx + Math.cos(b) * r * 0.5 - 1.2, wy + Math.sin(b) * r - 0.8, 2.4, 1.6); }
    if (!ghost && sim.speed && Math.random() < 0.3) particles.push({ x: wx + (Math.random() - 0.5) * 6, y: wy + r, vx: (Math.random() - 0.5) * 0.4, vy: -0.3, life: 0.5, col: 'rgba(220,235,245,0.8)', kind: 'puff', g: 0.02, r: 1 + Math.random() });
    if (big) { const q = wr ? onL(x, y, 0.62, 0.2) : onR(x, y, 0.62, 0.8); if (wr) q[0] -= 18; folk(q[0] + 6, q[1] + 6, { item: 'basket', woman: true, k: seed }); folk(q[0] + 12, q[1] + 9, { beard: true, grey: true, hat: 'straw', k: seed + 1, item: 'milkcan' }); }
  },
  // the Pocket Park becomes a little orchard: apple trees in rows and a ladder against one
  orchard(x, y, def, seed) {
    poly([[x, y - HH * 0.85], [x + HW * 0.85, y], [x, y + HH * 0.85], [x - HW * 0.85, y]], '#86b45e', null);
    for (const [dx, dy] of [[-12, -2], [0, -7], [12, -2], [-4, 4], [8, 4]]) {
      ctx.fillStyle = '#6b4a2b'; ctx.fillRect(x + dx - 1, y + dy - 7, 2, 7);
      crown(x + dx, y + dy - 11, 5.4, 5, '#4f8a3c', seed * 17 + dx * 5 + dy, { trunkTop: y + dy - 6, bark: '#6b4a2b', branches: 3 });
      ctx.fillStyle = '#c8202f'; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x + dx + Math.cos(k * 1.3 + seed) * 3, y + dy - 10 + Math.sin(k * 1.3 + seed) * 3, 0.7, 0, 7); ctx.fill(); }
    }
    ctx.strokeStyle = '#a77a46'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(x + 2, y - 1); ctx.lineTo(x + 0.5, y - 12); ctx.moveTo(x + 4, y - 1); ctx.lineTo(x + 2.5, y - 12); for (let k = 1; k < 5; k++) { ctx.moveTo(x + 2 - k * 0.3, y - 1 - k * 2.2); ctx.lineTo(x + 4 - k * 0.3, y - 1 - k * 2.2); } ctx.stroke();
    folk(x - 6, y + 8, { kid: true, woman: true, item: 'basket', k: seed });
  },
  // one-room schoolhouse with a bell, two outhouses, and the children playing softball at recess
  schoolhouse(x, y, def, seed, lit) {
    const B = box(x - 4, y - 4, 0.44, 0, 15, '#f4f2ec');
    const { mL, mR } = pitched(B, 11, '#3f4248', '#f4f2ec');
    for (const u of [0.15, 0.45, 0.75]) shade2(x - 4, y - 4, 0.44, 0, u, 0.14, 4, 7, 'L');
    const d0 = onR(x - 4, y - 4, 0.44, 0.35), d1 = onR(x - 4, y - 4, 0.44, 0.6); poly([d0, d1, [d1[0], d1[1] - 9], [d0[0], d0[1] - 9]], '#2f3f6b', '#f6f2e6', 0.6);
    const bt = lerp(mL, mR, 0.85); box(bt[0], bt[1] + 2, 0.06, 0, 6, '#f4f2ec'); poly([[bt[0] - 3, bt[1] - 4], [bt[0], bt[1] - 9], [bt[0] + 3, bt[1] - 4]], '#3f4248', null);
    ctx.fillStyle = '#c9a227'; ctx.beginPath(); ctx.arc(bt[0], bt[1] - 1.4, 1.1, 0, 7); ctx.fill();
    for (const ox of [16, 21]) { const O = box(x + ox, y - 10 + ox * 0.2, 0.07, 0, 6, '#8a6a4a'); poly([[O.l[0], O.l[1]], [O.t[0], O.t[1] - 2], [O.r[0], O.r[1]]], '#55575c', null); }
    // softball at recess: a batter, a pitcher, and kids running the bases
    const t = tNow();
    folk(x + 4, y + 14, { kid: true, pose: 'bat', hat: 'straw', k: seed, dir: -1, ph: 0 });
    folk(x + 16, y + 6, { kid: true, woman: true, pose: 'stand', k: seed + 2 });
    const run = (t * 0.25 + 0.3) % 1, bx = x - 14 + run * 22, by = y + 10 - Math.sin(run * Math.PI) * 6;
    folk(bx, by, { kid: true, pose: 'run', ph: t * 9, hat: 'straw', k: seed + 3, dir: 1 });
    folk(x - 6, y + 18, { kid: true, woman: true, pose: 'run', ph: t * 8 + 1, k: seed + 4, dir: -1 });
    const ball = (t * 0.6) % 1; ctx.fillStyle = '#f4f2ec'; ctx.beginPath(); ctx.arc(x + 16 - ball * 12, y + 3 + ball * 6 - Math.sin(ball * Math.PI) * 6, 0.8, 0, 7); ctx.fill();
  },
  // the smithy: open door with a glowing forge, the smith at the anvil and a horse waiting for new shoes
  smithy(x, y, def, seed, lit) {
    const B = box(x - 3, y - 3, 0.44, 0, 13, '#8a7a66');
    pitched(B, 9, '#4a4642', '#6b4a2a');
    box(x - 9, y - 7, 0.06, 13, 10, '#6e6258');
    if (!ghost && sim.speed && Math.random() < 0.25) particles.push({ x: x - 9, y: y - 30, vx: 0.1, vy: -0.5, life: 1.2, col: 'rgba(110,105,100,0.45)', kind: 'puff', g: -0.003, r: 2 + Math.random() * 2 });
    const d0 = onR(x - 3, y - 3, 0.44, 0.25), d1 = onR(x - 3, y - 3, 0.44, 0.7); poly([d0, d1, [d1[0], d1[1] - 10], [d0[0], d0[1] - 10]], '#1e1814', null);
    const fl = 0.6 + Math.sin(tNow() * 11) * 0.25 + Math.sin(tNow() * 17) * 0.15; ctx.fillStyle = `rgba(255,${120 + fl * 60 | 0},40,${0.6 + fl * 0.3})`; ctx.beginPath(); ctx.ellipse((d0[0] + d1[0]) / 2, (d0[1] + d1[1]) / 2 - 4, 3, 2, 0, 0, 7); ctx.fill();
    lights.push({ glow: true, x: (d0[0] + d1[0]) / 2, y: (d0[1] + d1[1]) / 2 - 4, r: 10, col: '255,140,50', a: 0.4 * fl });
    ctx.fillStyle = '#2f3237'; ctx.fillRect(x + 8, y + 4, 4, 1.6); ctx.fillRect(x + 9, y + 5.6, 2, 2);
    folk(x + 6, y + 9, { pose: 'hammer', beard: true, shirt: '#f2f0ea', vest: true, k: seed, dir: 1 });
    if (Math.max(0, Math.sin(tNow() * 7)) < 0.05 && !ghost && sim.speed) particles.push({ x: x + 10, y: y + 4, vx: (Math.random() - 0.5) * 1.2, vy: -0.8, life: 0.35, col: '#ffcf6a', kind: 'dot', g: 0.06 });
    const dl = [HW / Math.hypot(HW, HH), -HH / Math.hypot(HW, HH)];
    horse(x - 14, y + 12, { d: dl, col: '#a8642e', mane: '#ead8a8', moving: false, s: 0.85 });
  },
  // a quilting frolic: women round the frame on the lawn, a Center Diamond quilt in plain colours
  quilting(x, y, def, seed) {
    const T = HH0 / HH, q = (u, v) => [x + (u - v) * 14, y + (u + v) * 14 * HH / HW];
    const t0 = q(-1, -0.6), t1 = q(1, -0.6), t2 = q(1, 0.6), t3 = q(-1, 0.6), lift = 5;
    // folk behind the frame first
    folk(q(-0.3, -1)[0], q(-0.3, -1)[1], { woman: true, pose: 'sew', k: seed, ph: 1 });
    folk(q(0.5, -1)[0], q(0.5, -1)[1], { woman: true, pose: 'sew', k: seed + 1, ph: 2, dress: '#2f3f6b' });
    ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 1; ctx.beginPath(); for (const c of [t0, t1, t2, t3]) { ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0], c[1] - lift); } ctx.stroke();
    const L = (c) => [c[0], c[1] - lift];
    poly([L(t0), L(t1), L(t2), L(t3)], '#2f3f6b', '#6b4a2a', 1);
    const m = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], A = L(t0), Bq = L(t1), C = L(t2), D2 = L(t3);
    const inner = (k) => [m(A, C, k), m(Bq, D2, k), m(C, A, k), m(D2, Bq, k)];
    poly(inner(0.12), '#6b2a3a', null);
    const c = m(A, C, 0.5), r = [(Bq[0] - A[0]) * 0.3, (Bq[1] - A[1]) * 0.3], s2 = [(D2[0] - A[0]) * 0.3, (D2[1] - A[1]) * 0.3];
    poly([[c[0] - r[0], c[1] - r[1]], [c[0] - s2[0], c[1] - s2[1]], [c[0] + r[0], c[1] + r[1]], [c[0] + s2[0], c[1] + s2[1]]], '#5a3d7a', null);   // the center diamond
    poly([[c[0] - r[0] * 0.5, c[1] - r[1] * 0.5], [c[0] - s2[0] * 0.5, c[1] - s2[1] * 0.5], [c[0] + r[0] * 0.5, c[1] + r[1] * 0.5], [c[0] + s2[0] * 0.5, c[1] + s2[1] * 0.5]], '#3d6b3a', null);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 0.3; ctx.setLineDash([0.8, 0.8]); ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(C[0], C[1]); ctx.moveTo(Bq[0], Bq[1]); ctx.lineTo(D2[0], D2[1]); ctx.stroke(); ctx.setLineDash([]);
    folk(q(-0.4, 1)[0], q(-0.4, 1)[1], { woman: true, pose: 'sew', k: seed + 2, ph: 3 });
    folk(q(0.4, 1)[0], q(0.4, 1)[1], { woman: true, pose: 'sew', k: seed + 3, ph: 4, dress: '#2f6b6a' });
    folk(q(1.3, 0)[0], q(1.3, 0)[1], { woman: true, kid: true, k: seed + 4, item: 'pie' });
  },
  // Monday wash day: a long line on pulleys with shirts, dresses and black trousers flapping in the wind
  laundry(x, y, def, seed) {
    const a = [x - 18, y - 4], b = [x + 16, y - 14], H = 16, wind = 1 + (weather.wind || 0) / 15, t = tNow();
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(a[0], a[1] - H); ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0], b[1] - H - 6); ctx.stroke();
    ctx.strokeStyle = '#e9e4d8'; ctx.lineWidth = 0.35; ctx.beginPath(); ctx.moveTo(a[0], a[1] - H); ctx.quadraticCurveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - H + 3, b[0], b[1] - H - 6); ctx.stroke();
    const cols = ['#4b2e5a', '#9fc3e0', '#1e1f22', '#2f6b6a', '#c7b3dd', '#6b2a3a', '#1e1f22', '#3d6b3a', '#f2f0ea'];
    for (let k = 0; k < 9; k++) {
      const u = 0.07 + k * 0.105, px = a[0] + (b[0] - a[0]) * u, py = a[1] + (b[1] - a[1]) * u - H - 3 * u + 2 * Math.sin(u * Math.PI) - (6 * u) + 3 * u, fl = Math.sin(t * 4 * wind + k) * 1.2 * wind;
      const col = cols[(k + seed) % cols.length], kind = (k + seed) % 3;
      if (kind === 0) poly([[px - 2, py], [px + 2, py], [px + 2.6 + fl, py + 7], [px - 2.6 + fl, py + 7]], col, 'rgba(0,0,0,0.25)', 0.3);        // dress
      else if (kind === 1) { poly([[px - 2, py], [px + 2, py], [px + 2 + fl * 0.6, py + 4], [px - 2 + fl * 0.6, py + 4]], col, 'rgba(0,0,0,0.25)', 0.3); poly([[px - 2, py], [px - 3.5 + fl, py + 2], [px - 3 + fl, py + 3], [px - 2, py + 1.6]], col, null); }   // shirt
      else { poly([[px - 1.8, py], [px + 1.8, py], [px + 1.6 + fl, py + 6], [px + 0.3 + fl, py + 6], [px, py + 2], [px - 0.3 + fl, py + 6], [px - 1.6 + fl, py + 6]], '#1e1f22', null); }   // trousers
    }
    folk(a[0] + 8, a[1] + 10, { woman: true, pose: 'hang', k: seed });
    ctx.fillStyle = '#b5874e'; ctx.beginPath(); ctx.ellipse(a[0] + 14, a[1] + 11, 3, 1.4, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#f2f0ea'; ctx.beginPath(); ctx.ellipse(a[0] + 14, a[1] + 10, 2.2, 0.9, 0, 0, 7); ctx.fill();
  },
  // barn raising: the neighbours put up a whole timber frame in a day; the women set out food on long tables
  barnraising(x, y, def, seed) {
    const f = 0.5, z = 11, t = tNow();
    const P = (side, u) => side(x, y, f, u);
    // lumber stacks and the long table first (behind)
    for (let k = 0; k < 3; k++) box(x - 20, y + 3 - k * 0.8, 0.12, k * 0.8, 0.7, '#d2b07a');
    box(x + 17, y + 4, 0.12, 1.6, 0.6, '#f2f0ea');
    for (let k = 0; k < 3; k++) folk(x + 14 + k * 3, y + 9 - k * 1.5, { woman: true, pose: 'sell', k: seed + 10 + k, dir: -1 });
    // the frame: posts, plates, rafters (half of them up), all fresh timber
    ctx.strokeStyle = '#c9a26a'; ctx.lineWidth = 0.8; ctx.beginPath();
    const ru = [0, 0.25, 0.5, 0.75, 1];
    for (const u of ru) for (const side of [onR, onL]) { const q = P(side, u); ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0], q[1] - z); }
    for (const side of [onR, onL]) { const a = P(side, 0), b = P(side, 1); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(b[0], b[1] - z); ctx.moveTo(a[0], a[1] - z * 0.5); ctx.lineTo(b[0], b[1] - z * 0.5); }
    const tl = [x, y - HH * f], rr = [x + HW * f, y], ll = [x - HW * f, y], bb = [x, y + HH * f];
    for (let k = 0; k <= 3; k++) { const u = k / 6, a = lerp(ll, tl, u), b = lerp(bb, rr, u), m2 = lerp(a, b, 0.5); ctx.moveTo(a[0], a[1] - z); ctx.lineTo(m2[0], m2[1] - z - 8); ctx.lineTo(b[0], b[1] - z); }
    ctx.stroke();
    // braces
    ctx.lineWidth = 0.45; ctx.beginPath(); for (const u of [0, 0.5]) { const a = P(onL, u), b = P(onL, u + 0.25); ctx.moveTo(a[0], a[1] - z * 0.5); ctx.lineTo(b[0], b[1] - z); } ctx.stroke();
    // men at work: up on the plates and on the ground
    for (let k = 0; k < 4; k++) { const q = P(onL, 0.15 + k * 0.22); folk(q[0], q[1] - z, { pose: 'hammer', ph: k * 1.3, hat: 'straw', beard: k % 2 === 0, k: seed + k, dir: k % 2 ? 1 : -1, shirt: PLAIN_SHIRT[(seed + k) % PLAIN_SHIRT.length] }); }
    for (let k = 0; k < 3; k++) { const q = P(onR, 0.2 + k * 0.3); folk(q[0] + 2, q[1] - z, { pose: 'hammer', ph: k * 2.1 + 0.5, hat: 'straw', beard: true, k: seed + 5 + k }); }
    for (let k = 0; k < 4; k++) { const q = P(onL, 0.1 + k * 0.26); folk(q[0] - 2, q[1] + 5, { pose: k === 1 ? 'saw' : k === 3 ? 'stand' : 'hammer', item: k === 3 ? 'pitchfork' : null, kid: k === 2, ph: k, hat: 'straw', beard: k === 0, k: seed + 20 + k, dir: 1 }); }
    // a beam being lifted on pike poles
    const lift = (Math.sin(t * 0.6) + 1) / 2, b0 = P(onR, 0.55), b1 = P(onR, 0.95);
    ctx.strokeStyle = '#d2b07a'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(b0[0] + 3, b0[1] + 3 - lift * 5); ctx.lineTo(b1[0] + 3, b1[1] + 3 - lift * 5); ctx.stroke();
  },
  haystack(x, y, def, seed) {
    poly([[x - 11, y + 2], [x - 6, y - 14], [x, y - 19], [x + 6, y - 14], [x + 11, y + 2]], '#d6c06a', 'rgba(120,90,40,0.5)', 0.5);
    ctx.strokeStyle = 'rgba(150,120,50,0.5)'; ctx.lineWidth = 0.4; ctx.beginPath(); for (let k = 0; k < 9; k++) { ctx.moveTo(x - 9 + k * 2.2, y + 1); ctx.lineTo(x - 4 + k * 1.1, y - 15 + Math.abs(k - 4)); } ctx.stroke();
    ctx.strokeStyle = '#8a6236'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(x, y - 19); ctx.lineTo(x, y - 23); ctx.stroke();
    folk(x + 12, y + 5, { item: 'pitchfork', hat: 'straw', kid: seed % 2 === 0, beard: seed % 2 === 1, k: seed, dir: -1 });
  },
  // the kitchen garden: rows of potatoes, beans and cabbages, the mother and children hoeing
  garden(x, y, def, seed) {
    poly([[x, y - HH * 0.8], [x + HW * 0.8, y], [x, y + HH * 0.8], [x - HW * 0.8, y]], '#7a5a3a', null);
    for (let r = 0; r < 5; r++) for (let k = 0; k < 6; k++) {
      const u = -0.65 + k * 0.26, v = -0.6 + r * 0.3, px = x + (u - v) * HW * 0.6, py = y + (u + v) * HH * 0.6;
      ctx.fillStyle = r % 2 ? '#6aa84f' : '#4f8a3c'; ctx.beginPath(); ctx.arc(px, py - 1.2, r === 2 ? 2 : 1.3, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#e87aa8'; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x - 18 + k * 2, y - 1 + k, 0.9, 0, 7); ctx.fill(); }   // a border of flowers
    folk(x - 4, y + 2, { woman: true, pose: 'hoe', k: seed, dir: 1 });
    folk(x + 8, y - 3, { woman: true, kid: true, pose: 'hoe', k: seed + 1, ph: 1, dir: -1 });
    folk(x + 2, y + 8, { kid: true, hat: 'straw', item: 'bucket', k: seed + 2 });
  },
});

// =====================================================================================================
// ---------- railways in the Belgian cities ----------
// Double track on its own strip of tiles (see railOf in maps.js), level crossings with barriers that stop the
// road traffic, steel bridges over the water, catenary masts, island platforms with canopies at the stations,
// and NMBS double-deck trains (M6 coaches with an HLE 18 locomotive) that keep left, as Belgian trains do.
// Brussels' line dives into the North–South junction between Noord and Zuid; Antwerp's comes out of the
// tunnel under Centraal.
const CAR = 0.96, NCAR = 4, TRACK = 0.26;
const STATION_TYPES = new Set(['centraal', 'midi', 'nord', 'stpieters']);
let railKey = '', RAIL = null;
function rail() {
  const k = S.map + '|' + worldGen;
  if (k !== railKey) { railKey = k; RAIL = buildRail(); }
  return RAIL;
}
const railWet = (x, y) => { const R = rail(); const t = R && R.tiles.get(x + y * GRID); return !!t && t.kind === 'bridge'; };
function buildRail() {
  const r = railOf(S.map, GRID);
  if (!r) return null;
  const EXT = 7, half = NCAR * CAR / 2;
  const pts = [], runs = [];
  r.runs.forEach((run, i) => {
    const [ax, ay] = run.a, [bx, by] = run.b, d = [Math.sign(bx - ax), Math.sign(by - ay)];
    // the visible track runs to the board edge, or to a tunnel portal 0.35 tile short of the tile edge
    const ea = run.edgeA ? 0.5 : 0.15, eb = run.edgeB ? 0.5 : 0.15;
    const A = [ax + 0.5 - d[0] * ea, ay + 0.5 - d[1] * ea], B = [bx + 0.5 + d[0] * eb, by + 0.5 + d[1] * eb];
    if (i === 0) pts.push({ x: A[0] - d[0] * EXT, y: A[1] - d[1] * EXT, hid: true });
    pts.push({ x: A[0], y: A[1], hid: true });
    pts.push({ x: B[0], y: B[1], hid: false });
    if (i === r.runs.length - 1) pts.push({ x: B[0] + d[0] * EXT, y: B[1] + d[1] * EXT, hid: true });
    runs.push({ ...run, d, A, B, portalA: !run.edgeA, portalB: !run.edgeB });
  });
  let len = 0; pts[0].s = 0;
  for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); pts[i].s = len; }
  const vis = [];
  for (let i = 1; i < pts.length; i++) if (!pts[i].hid) vis.push([pts[i - 1].s, pts[i].s]);
  runs.forEach((run, i) => { run.s0 = vis[i][0]; run.s1 = vis[i][1]; });
  const R = { pts, len, vis, runs, tiles: r.tiles, half, trains: [], xings: [], stops: [], platforms: [], masts: [], portals: [] };
  // where along the line a board point lies (projected onto the run it is nearest to)
  const onRun = (run, qx, qy) => {
    const t = (qx - run.A[0]) * run.d[0] + (qy - run.A[1]) * run.d[1];
    const off = Math.abs((qx - run.A[0]) * run.d[1] - (qy - run.A[1]) * run.d[0]);
    return { s: run.s0 + Math.max(0, Math.min(run.s1 - run.s0, t)), off };
  };
  for (const t of r.tiles.values()) {
    if (t.kind !== 'cross') continue;
    const run = runs.find((q) => q.cells.some(([x, y]) => x === t.x && y === t.y));
    R.xings.push({ x: t.x, y: t.y, axis: t.axis, s: onRun(run, t.x + 0.5, t.y + 0.5).s, down: false, ang: 0 });
  }
  // a stop beside every station building; the waiting train is kept clear of level crossings where possible
  for (const l of landmarksOf(S.map, GRID)) {
    if (!STATION_TYPES.has(l.type)) continue;
    const cx = l.x + l.size / 2, cy = l.y + l.size / 2;
    let best = null;
    for (const run of runs) { const p = onRun(run, cx, cy); if (!best || p.off < best.off) best = { ...p, run }; }
    if (!best || best.off > l.size / 2 + 1.2) continue;
    const { run } = best, lo = run.s0 + half + 0.05, hi = run.s1 - half - 0.05;
    let s = Math.max(lo, Math.min(hi, best.s));
    for (const X of R.xings) {
      if (Math.abs(X.s - s) >= half + 1.8) continue;
      const t2 = Math.max(lo, Math.min(hi, X.s > s ? X.s - half - 1.8 : X.s + half + 1.8));
      if (Math.abs(t2 - best.s) <= l.size / 2 + half) s = t2;
    }
    R.stops.push(s);
    const cells = run.cells.filter(([x, y]) => { const q = onRun(run, x + 0.5, y + 0.5).s; return q > s - half - 0.3 && q < s + half + 0.3; });
    R.platforms.push({ type: l.type, run, s, cells });
  }
  const onPlatform = new Set(R.platforms.flatMap((p) => p.cells.map(([x, y]) => x + y * GRID)));
  // catenary masts every second tile on plain track, on the right-hand side of the line
  for (const run of runs) run.cells.forEach(([x, y], i) => {
    const t = r.tiles.get(x + y * GRID);
    if (i % 2 || t.kind !== 'track' || onPlatform.has(x + y * GRID)) return;
    if ((i === 0 && run.portalA) || (i === run.cells.length - 1 && run.portalB)) return;
    R.masts.push({ x: x + 0.5, y: y + 0.5, d: run.d, s: onRun(run, x + 0.5, y + 0.5).s });
  });
  for (const run of runs) {
    if (run.portalA) R.portals.push({ cell: run.cells[0], d: [-run.d[0], -run.d[1]], axis: run.axis });
    if (run.portalB) R.portals.push({ cell: run.cells[run.cells.length - 1], d: run.d, axis: run.axis });
  }
  // two trains, one each way
  R.trains.push({ mid: vis[0][0] + (vis[vis.length - 1][1] - vis[0][0]) * 0.3, dir: 1, v: 1.2, wait: 0, served: new Set() });
  R.trains.push({ mid: len + half + 1, dir: -1, v: 0.8, wait: 4, served: new Set() });
  return R;
}
// a point on the line at arc position s, with the direction of travel for increasing s
function railAt(R, s) {
  const P = R.pts;
  let i = 1; while (i < P.length - 1 && P[i].s < s) i++;
  const a = P[i - 1], b = P[i], L = b.s - a.s || 1, t = (s - a.s) / L;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: (b.x - a.x) / L, dy: (b.y - a.y) / L };
}
// cars fade out as they reach the board edge or a tunnel mouth
function carAlpha(R, c) {
  for (const [s0, s1] of R.vis) if (c >= s0 && c <= s1) return Math.max(0, Math.min(1, (Math.min(c - s0, s1 - c) - 0.2) / 0.5));
  return 0;
}
function stepTrains(R, dt) {
  const ACC = 0.45, VMAX = 1.7, half = R.half;
  for (const tr of R.trains) {
    if (tr.wait > 0) { tr.wait -= dt; continue; }
    // never run up behind another train on the same track
    if (R.trains.some((o) => o !== tr && o.dir === tr.dir && (o.mid - tr.mid) * tr.dir > 0 && (o.mid - tr.mid) * tr.dir < 2 * half + 0.8)) { tr.v = 0; continue; }
    let next = null;
    for (const s of R.stops) if ((s - tr.mid) * tr.dir > 0.001 && !tr.served.has(s) && (next === null || Math.abs(s - tr.mid) < Math.abs(next - tr.mid))) next = s;
    tr.v = Math.min(VMAX, tr.v + ACC * dt);
    if (next !== null) tr.v = Math.min(tr.v, Math.sqrt(2 * ACC * Math.abs(next - tr.mid)) + 0.05);
    const ds = tr.v * dt;
    if (next !== null && Math.abs(next - tr.mid) <= ds) { tr.mid = next; tr.v = 0; tr.wait = 7 + Math.random() * 4; tr.served.add(next); continue; }
    tr.mid += ds * tr.dir;
    if ((tr.dir > 0 && tr.mid - half > R.len) || (tr.dir < 0 && tr.mid + half < 0)) { tr.dir = -tr.dir; tr.served.clear(); tr.wait = 6 + Math.random() * 14; tr.v = 1.2; }
  }
}
// level crossings: barriers come down while a train is near, and the crossing is reserved so cars wait
function stepCrossings(R, dt) {
  const half = R.half;
  for (const X of R.xings) {
    X.down = R.trains.some((tr) => tr.mid - half - 2.4 < X.s && tr.mid + half + 2.4 > X.s);
    X.ang += ((X.down ? 1 : 0) - X.ang) * Math.min(1, dt * 2.2 + (sim.speed ? 0 : 1));
    for (let k = 0; k < 5; k++) {
      const key = (X.y * GRID + X.x) * 5 + k;
      if (X.down) { if (slots.get(key) !== X) claim(key, X); } else free(key, X);
    }
  }
}
function railItems(items, dt) {
  const R = rail();
  if (!R) return;
  stepTrains(R, dt);
  stepCrossings(R, frameDt);
  for (const tr of R.trains) for (let j = 0; j < NCAR; j++) {
    const c = tr.mid + (j - (NCAR - 1) / 2) * CAR, a = carAlpha(R, c);
    if (a <= 0) continue;
    const p = railAt(R, c), lx = tr.dir * p.dy, ly = -tr.dir * p.dx;   // keep left
    const pose = { gx: p.x + lx * TRACK, gy: p.y + ly * TRACK, dx: p.dx, dy: p.dy };
    items.push({ d: pose.gx + pose.gy, gx: pose.gx, gy: pose.gy, occ: true, fn: () => trainCar(pose, j, tr, a) });
  }
  for (const X of R.xings) for (const b of barrierPosts(X)) items.push({ d: b.gx + b.gy, gx: b.gx, gy: b.gy, fn: () => barrier(b, X) });
  for (let i = 0; i < R.masts.length; i++) {
    const m = R.masts[i], n = R.masts[i + 1] && Math.abs(R.masts[i + 1].s - m.s) < 2.5 ? R.masts[i + 1] : null;
    const gx = m.x - m.d[1] * 0.47, gy = m.y + m.d[0] * 0.47;
    items.push(still({ d: gx + gy, gx, gy, fn: () => mast(m, n) }, 'ma' + gx + ',' + gy));
  }
  for (const pl of R.platforms) pl.cells.forEach(([x, y], i) => items.push(still({ d: x + y + 1.05, gx: x + 0.5, gy: y + 0.5, fn: () => canopy(x, y, pl, i) }, 'ca' + x + ',' + y)));
  for (const P of R.portals) { const [x, y] = P.cell; items.push({ d: x + y + 1 + 0.5 * (P.d[0] + P.d[1]), gx: x + 0.5, gy: y + 0.5, occ: true, fn: () => portal(P) }); }
}

// ----- the ground part: ballast, sleepers, rails, crossing panels and platforms (baked into the ground layer)
function drawRailBed() {
  const R = rail();
  if (!R) return;
  const onPlatform = new Set(R.platforms.flatMap((p) => p.cells.map(([x, y]) => x + y * GRID)));
  for (const t of R.tiles.values()) {
    const { x, y, axis, kind } = t;
    const P = axis === 'x' ? (a, c) => [x + a, y + c] : (a, c) => [x + c, y + a];
    const rect = (a0, a1, c0, c1, col) => { const p = P(a0, c0), q = P(a1, c1); ctx.fillStyle = col; ctx.fillRect(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])); };
    if (kind === 'bridge') { rect(0, 1, 0.06, 0.94, '#4f555d'); rect(0, 1, 0.1, 0.9, '#857b6e'); }
    else if (kind === 'track') { rect(0, 1, 0.06, 0.94, '#a39a8a'); rect(0, 1, 0.1, 0.9, '#948a7a'); }
    for (const c of [0.5 - TRACK, 0.5 + TRACK]) {
      if (kind === 'cross') rect(0, 1, c - 0.11, c + 0.11, '#8f8c86');
      else for (let k = 0; k < 8; k++) rect(k / 8 + 0.02, k / 8 + 0.08, c - 0.13, c + 0.13, '#5e4c3c');
      rect(0, 1, c - 0.085, c - 0.06, '#d3d6da'); rect(0, 1, c + 0.06, c + 0.085, '#d3d6da');
    }
    if (onPlatform.has(x + y * GRID)) {
      rect(0, 1, 0.385, 0.615, '#d9d2c3');
      rect(0, 1, 0.395, 0.41, '#f2c230'); rect(0, 1, 0.59, 0.605, '#f2c230');
    }
  }
}
// the steel side girders of the rail bridges, seen from the front
function drawRailBridgeEdges() {
  const R = rail();
  if (!R) return;
  for (const t of R.tiles.values()) {
    if (t.kind !== 'bridge') continue;
    const { x, y, axis } = t;
    const seg = axis === 'x' ? [[x, y + 0.94], [x + 1, y + 0.94]] : [[x + 0.94, y], [x + 0.94, y + 1]];
    const [a, b] = seg;
    poly([at(a[0], a[1], 2.5), at(b[0], b[1], 2.5), at(b[0], b[1], -4), at(a[0], a[1], -4)], '#4a515a', '#24282d', 0.6);
    if (lod) continue;
    ctx.strokeStyle = 'rgba(200,205,212,0.55)'; ctx.lineWidth = 0.5; ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const u0 = k / 4, u1 = (k + 1) / 4, p = (u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      const A = at(...p(u0), -3.5), B = at(...p(u1), 2), C = at(...p(u1), -3.5);
      ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]);
    }
    ctx.stroke();
  }
}

// ----- an NMBS double-deck train: M6 coaches in white with the blue skirt and yellow doors, an HLE 18 at the
// +s end, the M6 driving trailer at the other. Lit windows at night, headlights at the leading end.
function trainCar(pose, j, tr, alpha) {
  const pt = frameAng(pose, 0.46, 0.15), loco = j === NCAR - 1, cab = j === 0;
  const H = loco ? 13.5 : 16.5, WHITE = '#eef0ee', BLUE = '#1d4f91', YEL = '#f2c230', GLASS = '#2c3a48';
  ctx.save(); ctx.globalAlpha = alpha;
  const sides = [[[-1, 1], [1, 1]], [[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]]];
  const c0 = pt(0, 0, 0);
  for (const [[u0, v0], [u1, v1]] of sides) {
    const A = pt(u0, v0, 0), B = pt(u1, v1, 0), mx = (A[0] + B[0]) / 2 - c0[0], my = (A[1] + B[1]) / 2 - c0[1];
    if (my < 0) continue;
    const sh = mx > 0 ? -0.05 : -0.16, long = Math.abs(u0 - u1) > 1;
    poly([pt(u0, v0, 0), pt(u1, v1, 0), pt(u1, v1, 1.4), pt(u0, v0, 1.4)], '#2b2d31');
    poly([pt(u0, v0, 1.4), pt(u1, v1, 1.4), pt(u1, v1, H), pt(u0, v0, H)], shade(WHITE, sh), 'rgba(40,45,55,0.35)', 0.3);
    poly([pt(u0, v0, 1.4), pt(u1, v1, 1.4), pt(u1, v1, 4.6), pt(u0, v0, 4.6)], shade(BLUE, sh));
    if (long) {
      const q = (u, z, k = 1.01) => pt(u, v0 * k, z);
      if (loco) {
        // HLE 18: cab windows at both ends, louvres in the middle, the NMBS logo
        for (const e of [-1, 1]) poly([q(e * 0.94, 8.5), q(e * 0.78, 8.5), q(e * 0.78, 11.8), q(e * 0.94, 11.8)], GLASS);
        if (!lod) { ctx.strokeStyle = 'rgba(60,70,85,0.6)'; ctx.lineWidth = 0.4; ctx.beginPath(); for (let k = -5; k <= 5; k++) { const a = q(k * 0.1, 6.5), b = q(k * 0.1, 11); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke(); }
        poly([q(-1, 4.6), q(1, 4.6), q(1, 5.4), q(-1, 5.4)], YEL);
      } else {
        for (const [z0, z1] of [[5.8, 8.9], [10.6, 13.8]]) {
          const W = [q(-0.86, z0), q(0.86, z0), q(0.86, z1), q(-0.86, z1)];
          poly(W, GLASS);
          if (!lod) { ctx.strokeStyle = 'rgba(238,240,238,0.9)'; ctx.lineWidth = 0.5; ctx.beginPath(); for (let k = -3; k <= 3; k++) { const a = q(k * 0.24, z0), b = q(k * 0.24, z1); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); } ctx.stroke(); }
          if (night()) { const L = W.map((p) => [...p]); L.fill = '#ffe2a8'; lights.push(L); }
        }
        for (const du of [-0.64, 0.64]) poly([q(du - 0.07, 1.8, 1.02), q(du + 0.07, 1.8, 1.02), q(du + 0.07, 10, 1.02), q(du - 0.07, 10, 1.02)], YEL, 'rgba(60,50,20,0.4)', 0.3);
      }
      if (!lod && (loco || j === 1)) {
        const L = q(loco ? 0 : -0.3, 2.9, 1.02);
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(L[0], L[1], 1.9, 1.25, 0, 0, 7); ctx.fill();
        ctx.fillStyle = BLUE; ctx.font = '900 2.1px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('B', L[0], L[1] + 0.1);
      }
    } else if ((loco && u0 > 0) || (cab && u0 < 0)) {
      // a driving end: yellow warning panel, big windscreen, lights
      poly([pt(u0, -1, 4.6), pt(u0, 1, 4.6), pt(u0, 1, 8), pt(u0, -1, 8)], YEL);
      poly([pt(u0, -0.85, 9), pt(u0, 0.85, 9), pt(u0, 0.75, H - 1.6), pt(u0, -0.75, H - 1.6)], GLASS);
      ctx.fillStyle = '#f4f4ea'; for (const v of [-0.6, 0.6]) { const L = pt(u0, v, 6.3); ctx.beginPath(); ctx.arc(L[0], L[1], 0.7, 0, 7); ctx.fill(); }
    }
  }
  poly([pt(-1, -1, H), pt(1, -1, H), pt(1, 1, H), pt(-1, 1, H)], loco ? '#9aa0a8' : '#c9ccd0', 'rgba(40,45,55,0.35)', 0.3);
  if (loco && !lod) {
    // pantograph: a folded diamond on the roof
    ctx.strokeStyle = '#2b2d31'; ctx.lineWidth = 0.5; ctx.beginPath();
    const a = pt(-0.3, 0, H), b = pt(0.1, 0, H + 5), c = pt(0.3, 0, H);
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); const e = pt(-0.05, -0.7, H + 5), f = pt(-0.05, 0.7, H + 5); ctx.moveTo(e[0], e[1]); ctx.lineTo(f[0], f[1]); ctx.stroke();
  }
  // lights: white at the leading end, red at the tail
  if (night()) {
    const lead = tr.dir > 0 ? 1 : -1;
    if ((lead > 0 && loco) || (lead < 0 && cab)) glow(pt(lead, 0, 6.3), 13, LIGHT.head, 0.75);
    if ((lead > 0 && cab) || (lead < 0 && loco)) glow(pt(-lead, 0, 6.3), 6, LIGHT.tail, 0.7);
  }
  ctx.restore();
}
// barrier posts: one per approach, on the right-hand pavement, the boom closing that half of the road
function barrierPosts(X) {
  const { x, y, axis } = X;
  return axis === 'y'
    ? [{ gx: x - 0.04, gy: y + 0.9, ex: x - 0.04, ey: y + 0.48 }, { gx: x + 1.04, gy: y + 0.1, ex: x + 1.04, ey: y + 0.52 }]
    : [{ gx: x + 0.1, gy: y - 0.04, ex: x + 0.52, ey: y - 0.04 }, { gx: x + 0.9, gy: y + 1.04, ex: x + 0.48, ey: y + 1.04 }];
}
function barrier(b, X) {
  const p = toScreen(b.gx, b.gy), e = toScreen(b.ex, b.ey);
  ctx.fillStyle = '#f4f4f0'; ctx.fillRect(p.x - 0.6, p.y - 8, 1.2, 8);
  ctx.fillStyle = '#c8202f'; ctx.fillRect(p.x - 0.6, p.y - 3, 1.2, 1); ctx.fillRect(p.x - 0.6, p.y - 6, 1.2, 1);
  // St Andrew's cross on top
  ctx.strokeStyle = '#c8202f'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(p.x - 2.4, p.y - 12.5); ctx.lineTo(p.x + 2.4, p.y - 9.5); ctx.moveTo(p.x + 2.4, p.y - 12.5); ctx.lineTo(p.x - 2.4, p.y - 9.5); ctx.stroke();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.45; ctx.stroke();
  // red lights blink while the barrier is down
  if (X.down && !lod) {
    const on = Math.sin(time * 7) > 0;
    for (const [k, dx] of [[0, -1.3], [1, 1.3]]) {
      const lit = on === !k;
      ctx.fillStyle = lit ? '#ff3a2a' : '#5a1a16'; ctx.beginPath(); ctx.arc(p.x + dx, p.y - 7.2, 0.8, 0, 7); ctx.fill();
      if (lit && night()) glow([p.x + dx, p.y - 7.2], 7, LIGHT.tail, 0.8);
    }
  }
  // the boom swings from upright down to across the lane
  const a = X.ang, z = 6.5, end = [e.x, e.y - z], up = [p.x + 0.8, p.y - z - 15];
  const tip = [up[0] + (end[0] - up[0]) * a, up[1] + (end[1] - up[1]) * a];
  for (let k = 0; k < 6; k++) {
    const t0 = k / 6, t1 = (k + 1) / 6;
    ctx.strokeStyle = k % 2 ? '#ffffff' : '#c8202f'; ctx.lineWidth = 0.9; ctx.beginPath();
    ctx.moveTo(p.x + (tip[0] - p.x) * t0, p.y - z + (tip[1] - p.y + z) * t0); ctx.lineTo(p.x + (tip[0] - p.x) * t1, p.y - z + (tip[1] - p.y + z) * t1); ctx.stroke();
  }
}
// a catenary mast with its cantilever over both tracks, and the contact wires on to the next mast
function mast(m, n) {
  const side = [-m.d[1], m.d[0]];
  const P = (q, o, z) => { const s = toScreen(q.x + side[0] * o, q.y + side[1] * o); return [s.x, s.y - z]; };
  const base = P(m, 0.47, 0), top = P(m, 0.47, 25);
  ctx.strokeStyle = '#7c8088'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(base[0], base[1]); ctx.lineTo(top[0], top[1]); ctx.stroke();
  ctx.lineWidth = 0.5; ctx.beginPath();
  const arm = P(m, -0.4, 22.5); ctx.moveTo(top[0], top[1] + 1); ctx.lineTo(arm[0], arm[1]);
  const st = P(m, 0.47, 20); ctx.moveTo(st[0], st[1]); ctx.lineTo(arm[0], arm[1]); ctx.stroke();
  if (!n || lod) return;
  ctx.strokeStyle = 'rgba(40,42,46,0.75)'; ctx.lineWidth = 0.35; ctx.beginPath();
  for (const o of [TRACK, -TRACK]) { const a = P(m, o, 21), b = P(n, o, 21); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
  ctx.stroke();
}
// platform canopy: steel columns on the island platform and a roof over both tracks. Antwerpen-Centraal gets an
// iron-and-glass barrel vault like its famous train shed; the others a glazed butterfly roof.
function canopy(x, y, pl, i) {
  const axis = pl.run.axis, pt = frameOf(x + 0.5, y + 0.5, { axis }, 0.5, 0.5), IRON = '#4a535c';
  ctx.strokeStyle = IRON; ctx.lineWidth = 0.9; ctx.beginPath();
  for (const u of [-0.5, 0.5]) { const a = pt(u, 0, 1), b = pt(u, 0, 19); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
  ctx.stroke();
  if (pl.type === 'centraal') {
    const NV = 8, z = (v) => 18 + 9 * Math.sqrt(Math.max(0, 1 - v * v));
    for (let k = 0; k < NV; k++) {
      const v0 = -1 + 2 * k / NV, v1 = v0 + 2 / NV, t = (v0 + v1) / 2;
      poly([pt(-1, v0, z(v0)), pt(1, v0, z(v0)), pt(1, v1, z(v1)), pt(-1, v1, z(v1))], `rgba(${180 + 30 * (1 - t * t) | 0},${212 + 18 * (1 - t * t) | 0},226,0.5)`, 'rgba(60,70,80,0.35)', 0.3);
    }
    if (!lod) {
      ctx.strokeStyle = IRON; ctx.lineWidth = 0.6;
      for (const u of [-1, 0, 1]) { ctx.beginPath(); for (let k = 0; k <= NV; k++) { const v = -1 + 2 * k / NV, q = pt(u, v, z(v)); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.stroke(); }
    }
  } else {
    poly([pt(-1, -0.98, 20.5), pt(1, -0.98, 20.5), pt(1, 0, 19), pt(-1, 0, 19)], 'rgba(190,214,226,0.55)', IRON, 0.4);
    poly([pt(-1, 0, 19), pt(1, 0, 19), pt(1, 0.98, 20.5), pt(-1, 0.98, 20.5)], 'rgba(205,226,236,0.55)', IRON, 0.4);
  }
  // the station name on a blue board on the platform, once per station
  if (i === Math.floor(pl.cells.length / 2) && !lod) {
    const name = { centraal: 'Antwerpen-Centraal', midi: 'Brussel-Zuid', nord: 'Brussel-Noord', stpieters: 'Gent-Sint-Pieters' }[pl.type];
    const s = pt(0, 0, 10);
    ctx.fillStyle = '#1d4f91'; ctx.fillRect(s[0] - 6.5, s[1] - 2, 13, 3.4);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 1.9px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, s[0], s[1] - 0.3, 12.4);
  }
}
// a tunnel mouth: a concrete headwall with two dark arches, grass on the cut-and-cover roof behind it
function portal(P) {
  const [x, y] = P.cell, d = P.d, side = [-d[1], d[0]];
  const cx = x + 0.5, cy = y + 0.5;
  const g = (a, c) => [cx + d[0] * a + side[0] * c, cy + d[1] * a + side[1] * c];
  const A = (a, c, z) => { const q = g(a, c); return at(q[0], q[1], z); };
  const a0 = 0.15, a1 = 0.5, W = 0.5, H = 14;
  // the box: visible faces only (those whose outward normal points at the viewer)
  const corners = [[a0, -W], [a1, -W], [a1, W], [a0, W]];
  for (let k = 0; k < 4; k++) {
    const p = corners[k], q = corners[(k + 1) % 4];
    const mid = g((p[0] + q[0]) / 2, (p[1] + q[1]) / 2), ctr = g((a0 + a1) / 2, 0);
    if ((mid[0] - ctr[0]) + (mid[1] - ctr[1]) <= 0) continue;
    poly([A(p[0], p[1], 0), A(q[0], q[1], 0), A(q[0], q[1], H), A(p[0], p[1], H)], shade('#b9b4aa', k % 2 ? -0.05 : -0.15), '#6d685f', 0.5);
  }
  poly(corners.map(([a, c]) => A(a, c, H)), '#7fae5a', '#5e7d44', 0.4);
  // the mouth, if the headwall faces us
  if (-(d[0] + d[1]) > 0) for (const o of [TRACK, -TRACK]) {
    const pts = [A(a0, o - 0.17, 0), A(a0, o + 0.17, 0)];
    for (let k = 0; k <= 8; k++) { const t = k / 8 * Math.PI; pts.push(A(a0, o + 0.17 * Math.cos(t), 8 + 4 * Math.sin(t))); }
    poly(pts, '#17191c', '#6d685f', 0.5);
  }
}

// ---------- the historic station buildings ----------
// shared drawing kit in the landmark's own frame (u, v in tiles around the centre, z in pixels)
function stationKit(x, y, lit) {
  const P = (u, v, z) => [x + (u - v) * HW, y + (u + v) * HH - z];
  const blk = (u0, u1, v0, v1, z0, h, col) => {
    const z1 = z0 + h;
    poly([P(u0, v1, z0), P(u1, v1, z0), P(u1, v1, z1), P(u0, v1, z1)], shade(col, -0.18));
    poly([P(u1, v1, z0), P(u1, v0, z0), P(u1, v0, z1), P(u1, v1, z1)], shade(col, -0.04));
    poly([P(u0, v0, z1), P(u1, v0, z1), P(u1, v1, z1), P(u0, v1, z1)], shade(col, 0.15));
  };
  const fR = (u) => (s, z) => P(u, -s, z);
  const fL = (v) => (s, z) => P(s, v, z);
  const band = (f, s0, s1, z, h, col) => poly([f(s0, z), f(s1, z), f(s1, z + h), f(s0, z + h)], col, null);
  const arch = (f, s0, s1, z0, z1, rise) => {
    const m = (s0 + s1) / 2, r = (s1 - s0) / 2, pts = [f(s0, z0), f(s1, z0)];
    for (let k = 0; k <= 8; k++) { const t = k / 8 * Math.PI; pts.push(f(m + r * Math.cos(t), z1 + rise * Math.sin(t))); }
    return pts;
  };
  const glass = (pts) => {
    if (lit) lights.push(pts);
    if (lod) { poly(pts, '#7fa6bd', null); return; }
    let t = Infinity, b = -Infinity; for (const p of pts) { t = Math.min(t, p[1]); b = Math.max(b, p[1]); }
    const g = ctx.createLinearGradient(0, t, 0, b); g.addColorStop(0, '#e4f3fa'); g.addColorStop(0.5, '#8fbdd6'); g.addColorStop(1, '#4f7d99');
    poly(pts, g, 'rgba(250,246,236,0.9)', 0.5);
  };
  // a mansard roof: steep slate sides up to a flat top, drawn on the two visible sides and the top
  const mansard = (u0, u1, v0, v1, z0, h, d, col) => {
    const z1 = z0 + h;
    poly([P(u0, v1, z0), P(u1, v1, z0), P(u1 - d, v1 - d, z1), P(u0 + d, v1 - d, z1)], shade(col, -0.15));
    poly([P(u1, v1, z0), P(u1, v0, z0), P(u1 - d, v0 + d, z1), P(u1 - d, v1 - d, z1)], shade(col, 0));
    poly([P(u0 + d, v0 + d, z1), P(u1 - d, v0 + d, z1), P(u1 - d, v1 - d, z1), P(u0 + d, v1 - d, z1)], shade(col, 0.15));
  };
  // a pyramid roof or spire over a square
  const spire = (u0, u1, v0, v1, z0, h, col) => {
    const top = P((u0 + u1) / 2, (v0 + v1) / 2, z0 + h);
    poly([P(u0, v1, z0), P(u1, v1, z0), top], shade(col, -0.15));
    poly([P(u1, v1, z0), P(u1, v0, z0), top], shade(col, 0.05));
  };
  const clock = (f, s, z, r) => {
    const c = f(s, z);
    ctx.fillStyle = '#f7f3e8'; ctx.strokeStyle = '#3b2f2a'; ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.ellipse(c[0], c[1], r, r, 0, 0, 7); ctx.fill(); ctx.stroke();
    if (lod) return;
    const ang = (hourNow() / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0] + Math.cos(ang) * r * 0.6, c[1] + Math.sin(ang) * r * 0.6); ctx.moveTo(c[0], c[1]); ctx.lineTo(c[0], c[1] - r * 0.85); ctx.stroke();
  };
  return { P, blk, fR, fL, band, arch, glass, mansard, spire, clock };
}
// Brussel-Noord as it stood on the Rogierplein from 1846 to 1955: a long neoclassical palace in pale stone with a
// colonnaded centre under a clock and statues, end pavilions, and the glazed train shed behind
function nordStation(x, y, lit) {
  const K = stationKit(x, y, lit), STONE = '#ece3cf', BAND = '#cdbf9f', SLATE = '#5d6670';
  // train shed behind: a long glass gable
  K.blk(-0.46, -0.05, -0.4, 0.4, 0, 7, '#c9bc9e');
  const zr = (v) => 7 + 8 * (1 - Math.abs(v) / 0.4);
  for (const [v0, v1] of [[0, 0.4], [-0.4, 0]]) poly([K.P(-0.46, v0, zr(v0)), K.P(-0.05, v0, zr(v0)), K.P(-0.05, v1, zr(v1)), K.P(-0.46, v1, zr(v1))], v0 >= 0 ? 'rgba(150,185,200,0.95)' : 'rgba(185,212,224,0.95)', '#4a535c', 0.4);
  // the long front range with its end pavilions
  K.blk(-0.05, 0.38, -0.44, 0.44, 0, 12, STONE);
  for (const v of [-0.44, 0.31]) K.blk(-0.05, 0.42, v, v + 0.13, 0, 14.5, STONE);
  const F = K.fR(0.38);
  K.band(F, -0.31, 0.31, 6, 0.7, BAND);
  for (let k = 0; k < 8; k++) { const s = -0.27 + k * 0.077; if (Math.abs(s) < 0.12) continue; K.glass(K.arch(F, s - 0.022, s + 0.022, 1.6, 4.6, 1.1)); K.glass(K.arch(F, s - 0.02, s + 0.02, 7.6, 10, 0.9)); }
  for (const s of [-0.375, 0.375]) { const G = K.fR(0.42); K.glass(K.arch(G, s - 0.03, s + 0.03, 2, 6, 1.4)); K.glass(K.arch(G, s - 0.025, s + 0.025, 8, 11.5, 1)); }
  // centre: a portico of columns, three tall arches, an attic with the clock and a statue group
  K.blk(0.38, 0.47, -0.13, 0.13, 0, 15, STONE);
  const C = K.fR(0.47);
  for (const s of [-0.075, 0, 0.075]) K.glass(K.arch(C, s - 0.03, s + 0.03, 1.4, 9, 2));
  if (!lod) {
    ctx.fillStyle = '#f7f1e2';
    for (const s of [-0.115, -0.038, 0.038, 0.115]) { const a = C(s, 0.6), b = C(s, 12); ctx.fillRect(a[0] - 0.7, b[1], 1.4, a[1] - b[1]); }
  }
  K.band(C, -0.13, 0.13, 12, 1, BAND);
  poly([C(-0.13, 15), C(0.13, 15), C(0, 19.5)], shade(STONE, -0.05), '#8a7d62', 0.5);
  K.clock(C, 0, 16.4, 1.5);
  if (!lod) for (const s of [-0.12, 0, 0.12]) statueFig(...C(s, s ? 15 : 19.3), '#cfc3a6');
  // low slate roofs with a balustrade line
  K.mansard(-0.05, 0.38, -0.31, 0.31, 12, 3.5, 0.06, SLATE);
  if (!lod) { ctx.fillStyle = '#f2ecdd'; for (let k = 0; k <= 14; k++) { const q = F(-0.31 + k * 0.0443, 12); ctx.fillRect(q[0] - 0.3, q[1] - 1.6, 0.6, 1.6); } }
}
// Brussel-Zuid as Auguste Payen built it in 1869: the great arched glass end of the train hall between two
// pavilions with French roofs, an arcade below and a sculpture group crowning the arch
function midiStation(x, y, lit) {
  const K = stationKit(x, y, lit), STONE = '#e9dec6', BAND = '#c9b88f', SLATE = '#56606b', IRON = '#46505a';
  // the train hall: side walls and an iron-and-glass barrel vault
  const su0 = -0.48, su1 = 0.22, w = 0.3, NV = 10;
  K.blk(su0, su1, -w - 0.02, w + 0.02, 0, 9, '#cdb98f');
  for (let k = 0; k < 8; k++) { const s = su0 + 0.03 + k * 0.085; K.glass(K.arch(K.fL(w + 0.02), s, s + 0.05, 2, 5.5, 1.5)); }
  const zv = (v) => 9 + 16 * Math.sqrt(Math.max(0, 1 - (v / w) ** 2));
  for (let i = 0; i < NV; i++) {
    const v0 = -w + 2 * w * i / NV, v1 = v0 + 2 * w / NV, t = (v0 + v1) / 2 / w;
    poly([K.P(su0, v0, zv(v0)), K.P(su1, v0, zv(v0)), K.P(su1, v1, zv(v1)), K.P(su0, v1, zv(v1))], shade('#a3bfcc', 0.22 - 0.35 * t * t - 0.15 * Math.max(0, -t)), 'rgba(60,70,80,0.3)', 0.35);
  }
  if (!lod) {
    ctx.strokeStyle = IRON; ctx.lineWidth = 0.5;
    for (let u = su0; u <= su1 + 1e-6; u += 0.07) { ctx.beginPath(); for (let i = 0; i <= NV; i++) { const v = -w + 2 * w * i / NV, p = K.P(u, v, zv(v)); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); } ctx.stroke(); }
  }
  // the two pavilions with mansard roofs, dormers and arched windows; the right one stands behind the centre
  const pavilion = (v0, v1) => {
    K.blk(0.15, 0.46, v0, v1, 0, 18, STONE);
    const G = K.fR(0.46), m = -(v0 + v1) / 2;
    for (const s of [m - 0.05, m + 0.05]) { K.glass(K.arch(G, s - 0.022, s + 0.022, 8, 11.5, 1.2)); K.glass(K.arch(G, s - 0.02, s + 0.02, 13, 15.5, 0.9)); }
    K.band(G, -v1, -v0, 16.8, 1.2, BAND);
    K.mansard(0.15, 0.46, v0, v1, 18, 7, 0.05, SLATE);
    if (!lod) K.glass(K.arch(K.fR(0.43), m - 0.02, m + 0.02, 19.5, 21.8, 0.9));
  };
  pavilion(-0.44, -0.22);
  // the head building: a frontispiece with the giant arch, the vault's end showing through it
  K.blk(0.22, 0.4, -0.22, 0.22, 0, 22, STONE);
  const F = K.fR(0.4);
  K.glass(K.arch(F, -0.15, 0.15, 3.5, 12, 7.5));
  if (!lod) {
    ctx.strokeStyle = 'rgba(250,246,236,0.95)'; ctx.lineWidth = 0.6; ctx.beginPath();
    for (let k = -3; k <= 3; k++) { const s = k * 0.04, top = 12 + 7.5 * Math.sqrt(Math.max(0, 1 - (s / 0.15) ** 2)); const a = F(s, 3.5), b = F(s, top); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    for (const z of [7.5, 12]) { const a = F(-0.15, z), b = F(0.15, z); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
  }
  for (const s of [-0.2, 0.2]) K.band(F, s - 0.02, s + 0.02, 0, 22, shade(STONE, 0.06));   // pilasters
  K.band(F, -0.22, 0.22, 20.5, 1.5, BAND);
  pavilion(0.22, 0.44);
  // arcade at ground level across the front range
  K.blk(0.4, 0.47, -0.44, 0.44, 0, 6.5, STONE);
  const A = K.fR(0.47);
  for (let k = 0; k < 11; k++) { const s = -0.4 + k * 0.08; poly(K.arch(A, s - 0.028, s + 0.028, 0, 3.6, 1.8), '#5a5448', null); }
  K.band(A, -0.44, 0.44, 5.6, 0.9, BAND);
  // the crowning group over the arch, with a flag pole
  if (!lod) {
    for (const s of [-0.09, 0, 0.09]) statueFig(...F(s, 22), '#cfc3a6');
    const m = F(0, 27); ctx.strokeStyle = '#3b2f2a'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(m[0], m[1]); ctx.lineTo(m[0], m[1] - 9); ctx.stroke();
    ctx.fillStyle = '#1e1f22'; ctx.fillRect(m[0], m[1] - 9, 1.3, 2.4); ctx.fillStyle = '#f2c230'; ctx.fillRect(m[0] + 1.3, m[1] - 9, 1.3, 2.4); ctx.fillStyle = '#c8202f'; ctx.fillRect(m[0] + 2.6, m[1] - 9, 1.3, 2.4);
  }
  K.clock(F, 0, 23.5, 1.6);
}
// Gent-Sint-Pieters, built for the 1913 World Fair: an eclectic stone station with a great arched window under a
// steep gable, low wings, verdigris copper roofs and the tall clock tower on the corner
function stPietersStation(x, y, lit) {
  const K = stationKit(x, y, lit), STONE = '#ddd5c2', BAND = '#b9a985', COPPER = '#5f9e8a';
  // wings
  for (const [v0, v1] of [[-0.45, -0.2], [0.2, 0.45]]) {
    K.blk(-0.3, 0.34, v0, v1, 0, 10, STONE);
    const G = K.fR(0.34);
    for (let k = 0; k < 3; k++) { const s = -v1 + 0.04 + k * 0.08; K.glass(K.arch(G, s - 0.02, s + 0.02, 1.8, 5, 1)); K.glass(K.arch(G, s - 0.018, s + 0.018, 6.5, 8.4, 0.7)); }
    K.mansard(-0.3, 0.34, v0, v1, 10, 4, 0.06, COPPER);
  }
  // central hall: steep copper roof running back, a stepped stone gable at the front with the big arched window
  K.blk(-0.36, 0.38, -0.2, 0.2, 0, 16, STONE);
  const R0 = 16, RH = 13;
  poly([K.P(-0.36, 0.2, R0), K.P(0.38, 0.2, R0), K.P(0.38, 0, R0 + RH), K.P(-0.36, 0, R0 + RH)], shade(COPPER, -0.12), '#3d6b5c', 0.5);
  const F = K.fR(0.38);
  poly([F(-0.2, R0), F(0.2, R0), F(0.2, R0 + 2), F(0, R0 + RH + 2), F(-0.2, R0 + 2)], shade(STONE, -0.02), '#8a7d62', 0.5);
  K.glass(K.arch(F, -0.13, 0.13, 3, 12, 8));
  if (!lod) {
    ctx.strokeStyle = 'rgba(250,246,236,0.95)'; ctx.lineWidth = 0.55; ctx.beginPath();
    for (let k = -2; k <= 2; k++) { const s = k * 0.05, top = 12 + 8 * Math.sqrt(Math.max(0, 1 - (s / 0.13) ** 2)); const a = F(s, 3), b = F(s, top); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
    for (const s of [-0.2, 0.2]) { const q = F(s, R0 + 2); pinnacle(q[0], q[1], 0, 4, '#cfc3a6'); }
  }
  K.band(F, -0.2, 0.2, 1.8, 0.8, BAND);
  // the clock tower on the left corner: banded shaft, clocks on both faces, a copper spire with a lantern
  const t0 = 0.2, t1 = 0.4, v0 = 0.24, v1 = 0.44, TH = 38;
  K.blk(t0, t1, v0, v1, 0, TH, STONE);
  for (const z of [10, 20, 30]) { K.band(K.fR(t1), -v1, -v0, z, 0.8, BAND); K.band(K.fL(v1), t0, t1, z, 0.8, BAND); }
  for (const z of [13, 23]) { K.glass(K.arch(K.fR(t1), -0.36, -0.32, z, z + 4, 1)); K.glass(K.arch(K.fL(v1), 0.28, 0.32, z, z + 4, 1)); }
  K.clock(K.fR(t1), -(v0 + v1) / 2, 34, 1.8); K.clock(K.fL(v1), (t0 + t1) / 2, 34, 1.8);
  K.blk(t0 + 0.02, t1 - 0.02, v0 + 0.02, v1 - 0.02, TH, 2, BAND);
  K.spire(t0 + 0.02, t1 - 0.02, v0 + 0.02, v1 - 0.02, TH + 2, 18, COPPER);
  if (!lod) { const tip = K.P((t0 + t1) / 2, (v0 + v1) / 2, TH + 20); ctx.strokeStyle = '#d9b44a'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(tip[0], tip[1]); ctx.lineTo(tip[0], tip[1] - 5); ctx.stroke(); }
}
const HIST_STATIONS = { nord: nordStation, midi: midiStation, stpieters: stPietersStation };
