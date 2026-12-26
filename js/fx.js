// Pictures for the effects: smoke, fire, flying rubble, lightning, the twister, cracks and the flying saucer.
// Only drawing: it knows nothing about the game, the camera or the particle list. render.js decides when and where.
const rgbOf = (col) => {
  if (col[0] === '#') { const h = col.length === 4 ? col.replace(/[^#]/g, '$&$&') : col, n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255, 1]; }
  const m = col.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1];
};
const tone = ([r, g, b], f) => { const t = f < 0 ? 0 : 255, k = Math.abs(f); return `${(r + (t - r) * k) | 0},${(g + (t - g) * k) | 0},${(b + (t - b) * k) | 0}`; };
const dice = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const HOT = new Set(['#fff2b0', '#ffd34d', '#ff9a3c', '#e8502a', '#ffcf6a', '#b6ff9c']);
export const isHot = (col) => HOT.has(col);

// ---------- smoke, steam and dust: a heap of rounded heads, lit from the upper left, in four shapes per colour ----------
export const PUFFS = 4;
const puffArt = new Map();
export function puffSprite(col, v = 0) {
  const key = col + v; let c = puffArt.get(key); if (c) return c;
  const N = 80, base = rgbOf(col), a = base[3], hot = isHot(col), rnd = dice(v * 7919 + 101);
  c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d');
  const soft = (x, y, r, rgb, o) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(${rgb},${o})`); gr.addColorStop(0.55, `rgba(${rgb},${o * 0.72})`); gr.addColorStop(1, `rgba(${rgb},0)`); g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  const heads = Array.from({ length: 9 }, (_, i) => { const an = i / 9 * 6.28 + rnd() * 0.7, d = i ? N * (0.1 + rnd() * 0.12) : 0; return [N / 2 + Math.cos(an) * d, N / 2 + Math.sin(an) * d, N * (0.15 + rnd() * 0.11)]; }).sort((p, q) => q[1] - p[1]);
  soft(N / 2, N / 2, N * 0.46, tone(base, hot ? -0.12 : -0.2), 0.5);
  for (const [x, y, r] of heads) {
    soft(x, y, r, tone(base, hot ? -0.06 : -0.2), 0.6);
    soft(x - r * 0.2, y - r * 0.26, r * 0.76, tone(base, hot ? 0.12 : 0.1), 0.6);
    soft(x - r * 0.32, y - r * 0.4, r * 0.4, tone(base, hot ? 0.6 : 0.36), 0.5);
  }
  if (a < 1) { g.globalCompositeOperation = 'destination-in'; g.fillStyle = `rgba(0,0,0,${a})`; g.fillRect(0, 0, N, N); }
  puffArt.set(key, c); return c;
}

// ---------- flames: tongues with a white-hot foot ----------
const flameArt = [];
export function flameSprite(v) {
  let c = flameArt[v]; if (c) return c;
  const w = 48, h = 88, rnd = dice(v * 131 + 17);
  c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const lean = (rnd() - 0.5) * 16, wob = 5 + rnd() * 6;
  for (const [k, rgb, o, blur] of [[1, '214,58,22', 0.75, 5], [0.8, '246,116,32', 0.85, 3.5], [0.58, '255,190,62', 0.9, 2.5], [0.34, '255,247,206', 0.95, 2]]) {
    const top = h * (1 - 0.92 * k), foot = h - 7, half = w * 0.36 * k, cx = w / 2;
    g.filter = `blur(${blur}px)`; g.fillStyle = `rgba(${rgb},${o})`; g.beginPath(); g.moveTo(cx + lean * k, top + 5);
    g.bezierCurveTo(cx + half * 0.3 + wob * k, top + (foot - top) * 0.35, cx + half * 1.5, foot - (foot - top) * 0.3, cx + half * 0.6, foot);
    g.quadraticCurveTo(cx, foot + 6, cx - half * 0.6, foot);
    g.bezierCurveTo(cx - half * 1.5, foot - (foot - top) * 0.34, cx - half * 0.1 - wob * k, top + (foot - top) * 0.45, cx + lean * k, top + 5);
    g.fill();
  }
  g.filter = 'none';
  return (flameArt[v] = c);
}

// ---------- rubble: a block tumbling freely, seen from every side ----------
const FACES = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
const NORMAL = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
export function chunk(ctx, x, y, size, a, b, col, slab = 0.6) {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), rgb = rgbOf(col);
  // turn about the upright axis, then tip over; the camera looks along +y, a little from above
  const turn = ([px, py, pz]) => { const x1 = px * ca - py * sa, y1 = px * sa + py * ca; return [x1 * cb + pz * sb, y1, pz * cb - x1 * sb]; };
  const P = []; for (let i = 0; i < 8; i++) { const q = turn([(i & 4 ? 1 : -1), (i & 2 ? 1 : -1) * 0.8, (i & 1 ? 1 : -1) * slab]); P.push([x + q[0] * size, y + (q[1] * 0.5 - q[2] * 0.86) * size]); }
  FACES.forEach((f, i) => {
    const n = turn(NORMAL[i]); if (n[1] * 0.86 + n[2] * 0.5 <= 0) return;
    const light = -0.3 * n[0] + 0.12 * n[1] + 0.62 * n[2];
    ctx.fillStyle = `rgb(${tone(rgb, Math.max(-0.5, Math.min(0.4, light * 0.55 - 0.08)))})`;
    ctx.beginPath(); f.forEach((k, j) => (j ? ctx.lineTo(P[k][0], P[k][1]) : ctx.moveTo(P[k][0], P[k][1]))); ctx.closePath(); ctx.fill();
  });
}
// a spark: a short hot line along the way it flies
export function spark(ctx, p, life) {
  const l = 1.6, rgb = rgbOf(p.col);
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(${tone(rgb, -0.1)},0.45)`; ctx.lineWidth = 2.6 * Math.min(1, life + 0.2); ctx.beginPath(); ctx.moveTo(p.x - p.vx * l * 1.6, p.y - p.vy * l * 1.6); ctx.lineTo(p.x, p.y); ctx.stroke();
  ctx.strokeStyle = `rgb(${tone(rgb, 0.55)})`; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(p.x - p.vx * l * 0.6, p.y - p.vy * l * 0.6); ctx.lineTo(p.x, p.y); ctx.stroke();
  ctx.lineCap = 'butt';
}

// ---------- lightning: a main channel with side branches ----------
export function makeBolt(x, y0, y1) {
  const path = (ax, ay, bx, by, rough) => { let pts = [[ax, ay], [bx, by]]; for (let l = 0; l < 6; l++) { const n = [pts[0]]; for (let i = 1; i < pts.length; i++) { const [px, py] = pts[i - 1], [qx, qy] = pts[i], d = Math.hypot(qx - px, qy - py); n.push([(px + qx) / 2 + (Math.random() - 0.5) * d * rough, (py + qy) / 2 + (Math.random() - 0.5) * d * rough * 0.3], pts[i]); } pts = n; } return pts; };
  const main = path(x, y0, x + (Math.random() - 0.5) * 160, y1, 0.42), out = [{ pts: main, w: 2.4 }], len = y1 - y0;
  const grow = (from, n, reach) => { for (let i = 0; i < n; i++) { const p = from.pts[Math.floor(from.pts.length * (0.15 + Math.random() * 0.65))], lean = (i % 2 ? 1 : -1) * (0.35 + Math.random() * 0.7), r = reach * (0.6 + Math.random() * 0.8), b = { pts: path(p[0], p[1], p[0] + Math.sin(lean) * r, p[1] + Math.cos(lean) * r, 0.5), w: from.w * 0.42 }; out.push(b); if (from === out[0]) grow(b, 2, reach * 0.45); } };
  grow(out[0], 5, len * 0.24);
  return out;
}
export function drawBolt(ctx, tree, a) {
  ctx.save(); ctx.lineJoin = ctx.lineCap = 'round';
  for (const b of tree) {
    ctx.beginPath(); b.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    for (const [k, c, o] of [[9, '120,150,255', 0.12], [4, '170,196,255', 0.3], [1, '255,253,244', 1]]) { ctx.strokeStyle = `rgba(${c},${o * a})`; ctx.lineWidth = b.w * k; ctx.stroke(); }
  }
  ctx.restore();
}

// ---------- the twister: a stack of turning rings, back halves first, so you look into and around it ----------
export function twister(ctx, x, y, t, a) {
  const N = 60, H = 150, ring = (i) => { const h = i / N; return { x: x + Math.sin(t * 2.1 + h * 3.2) * 11 * h, y: y - h * H, r: 4 + 9 * h + 40 * Math.pow(h, 2.3), h }; };
  ctx.save(); ctx.lineCap = 'round';
  for (const front of [false, true]) for (let i = 0; i <= N; i++) {
    const q = ring(i), s = t * (11 - q.h * 5) + q.h * 9;
    if (!front) { ctx.fillStyle = `rgba(74,80,88,${0.1 * a})`; ctx.beginPath(); ctx.ellipse(q.x, q.y, q.r, q.r * 0.3, 0, 0, 7); ctx.fill(); }
    for (let k = 0; k < 3; k++) {
      // three bands of dust wind round it; each is drawn as the piece of the ring that is on this side
      const a0 = (s + k * 2.09) % 6.283, a1 = a0 + 1.5, side = Math.sin(a0 + 0.75) > 0; if (side !== front) continue;
      const light = 0.5 - 0.5 * Math.cos(a0 + 0.75);
      ctx.strokeStyle = `rgba(${(112 + 84 * light) | 0},${(114 + 82 * light) | 0},${(116 + 78 * light) | 0},${(front ? 0.6 : 0.34) * a})`;
      ctx.lineWidth = 2.6 + q.h * 3.4; ctx.beginPath(); ctx.ellipse(q.x, q.y, q.r, q.r * 0.3, 0, a0, a1); ctx.stroke();
    }
  }
  // things it picked up, circling in front of it and behind it
  for (let k = 0; k < 14; k++) {
    const h = 0.12 + ((k * 0.618) % 1) * 0.8, q = ring(h * N), an = t * (7 - h * 3) + k * 2.4, r = q.r * 1.18;
    ctx.globalAlpha = a * (Math.sin(an) > 0 ? 1 : 0.35);
    chunk(ctx, q.x + Math.cos(an) * r, q.y + Math.sin(an) * r * 0.3, 1.3 + (k % 4) * 0.55, t * 6 + k, t * 4 + k * 2, ['#8a7a66', '#a0573f', '#c2b49a', '#6e6259'][k % 4], k % 3 ? 0.6 : 0.2);
  }
  ctx.restore();
}

// ---------- cracks in the ground: a dark gap with a lit far edge, forking as it runs ----------
export function crack(ctx, pts, w, a) {
  const run = (dy) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1] + dy) : ctx.moveTo(p[0], p[1] + dy))); };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  run(w * 0.45); ctx.strokeStyle = `rgba(226,206,176,${0.55 * a})`; ctx.lineWidth = w * 1.15; ctx.stroke();
  run(0); ctx.strokeStyle = `rgba(66,48,36,${0.9 * a})`; ctx.lineWidth = w; ctx.stroke();
  run(-w * 0.12); ctx.strokeStyle = `rgba(18,12,10,${a})`; ctx.lineWidth = w * 0.5; ctx.stroke();
  ctx.lineCap = 'butt';
}

// ---------- the flying saucer: a turned metal body, so it can spin a full circle ----------
export function saucer(ctx, x, y, t, seed) {
  const E = 0.3, oval = (yy, r, a0 = 0, a1 = 7) => { ctx.beginPath(); ctx.ellipse(0, yy, r, r * E, 0, a0, a1); };
  const band = (y0, r0, y1, r1, fill) => { ctx.beginPath(); ctx.ellipse(0, y0, r0, r0 * E, 0, Math.PI, 0, true); ctx.ellipse(0, y1, r1, r1 * E, 0, 0, Math.PI); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
  const metal = (l, m, d) => { const g = ctx.createLinearGradient(-25, 0, 25, 0); g.addColorStop(0, d); g.addColorStop(0.28, l); g.addColorStop(0.45, m); g.addColorStop(0.72, d); g.addColorStop(0.9, m); g.addColorStop(1, d); return g; };
  const spin = t * 1.7 + seed;
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 1.9 + seed) * 0.05);
  ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.ellipse(0, 70, 18, 6, 0, 0, 7); ctx.fill();
  // underside with the glowing engine ring
  band(1.2, 25, 7.2, 10, metal('#8a94a2', '#626c7a', '#39424f'));
  const eng = ctx.createRadialGradient(0, 7, 0, 0, 7, 11); eng.addColorStop(0, 'rgba(230,255,214,0.95)'); eng.addColorStop(0.5, 'rgba(130,240,110,0.6)'); eng.addColorStop(1, 'rgba(110,230,90,0)');
  ctx.fillStyle = eng; ctx.beginPath(); ctx.ellipse(0, 8, 11, 4, 0, 0, 7); ctx.fill();
  // upper hull, with panel seams that turn with it
  oval(0, 25); ctx.fillStyle = metal('#f6f9fc', '#c3ccd6', '#7d8896'); ctx.fill(); ctx.strokeStyle = 'rgba(30,36,46,0.55)'; ctx.lineWidth = 0.5; ctx.stroke();
  oval(-3.2, 15.5); ctx.fillStyle = metal('#ffffff', '#d5dce4', '#939eac'); ctx.fill(); ctx.stroke();
  for (let k = 0; k < 12; k++) {
    const a = spin + k / 12 * 6.283, c = Math.cos(a), s = Math.sin(a);
    ctx.strokeStyle = 'rgba(48,56,68,0.4)'; ctx.lineWidth = 0.35; ctx.beginPath(); ctx.moveTo(c * 25, s * 25 * E); ctx.lineTo(c * 15.5, s * 15.5 * E - 3.2); ctx.stroke();
    if (s > -0.1) { ctx.fillStyle = 'rgba(34,46,60,0.85)'; ctx.beginPath(); ctx.ellipse(c * 20.4, s * 20.4 * E - 1.5, Math.max(0.25, 1.5 * Math.abs(s)), 0.75, 0, 0, 7); ctx.fill(); }
  }
  // glass dome: far wall, the pilot (who looks around), near wall with reflections
  const dome = () => { ctx.beginPath(); ctx.ellipse(0, -4, 9.2, 9.4, 0, Math.PI, 0); ctx.ellipse(0, -4, 9.2, 9.2 * E, 0, 0, Math.PI); ctx.closePath(); };
  dome(); ctx.fillStyle = 'rgba(60,96,118,0.75)'; ctx.fill();
  const look = Math.sin(t * 1.1 + seed) * 1.3;
  ctx.fillStyle = '#4f9c3a'; ctx.beginPath(); ctx.ellipse(0, -3.4, 3, 2.4, 0, 0, 7); ctx.fill();
  const skin = ctx.createRadialGradient(-1, -9, 0.3, 0, -7.6, 3.6); skin.addColorStop(0, '#c4f59b'); skin.addColorStop(0.6, '#7ed957'); skin.addColorStop(1, '#458f2e');
  ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(0, -7.4, 2.9, 3.3, 0, 0, 7); ctx.fill();
  for (const d of [-1.15, 1.15]) { ctx.fillStyle = '#10160f'; ctx.beginPath(); ctx.ellipse(d + look, -7.2, 0.75, 1.15, d * 0.25, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(d + look - 0.4, -7.9, 0.4, 0.4); }
  dome(); const gl = ctx.createLinearGradient(-9, -13, 8, 0); gl.addColorStop(0, 'rgba(255,255,255,0.62)'); gl.addColorStop(0.35, 'rgba(190,232,250,0.14)'); gl.addColorStop(1, 'rgba(120,190,220,0.4)'); ctx.fillStyle = gl; ctx.fill(); ctx.strokeStyle = 'rgba(235,248,255,0.75)'; ctx.lineWidth = 0.45; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 0.9; ctx.lineCap = 'round'; ctx.beginPath(); ctx.ellipse(0, -4, 7.2, 7.4, 0, 3.5, 4.3); ctx.stroke(); ctx.lineCap = 'butt';
  // lamps run round the rim and disappear behind it
  for (let k = 0; k < 14; k++) {
    const a = -spin * 1.6 + k / 14 * 6.283, s = Math.sin(a); if (s < -0.12) continue;
    const lx = Math.cos(a) * 24, ly = s * 24 * E + 1, on = (k + Math.floor(t * 6)) % 2, c = on ? '255,214,84' : '255,92,92';
    const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, 3.2); g.addColorStop(0, `rgba(${c},0.9)`); g.addColorStop(1, `rgba(${c},0)`); ctx.fillStyle = g; ctx.fillRect(lx - 3.2, ly - 3.2, 6.4, 6.4);
    ctx.fillStyle = '#fffbe6'; ctx.beginPath(); ctx.arc(lx, ly, 0.7, 0, 7); ctx.fill();
  }
  ctx.restore();
}
