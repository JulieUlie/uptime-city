// The status page (uptime, open problems, incident history, city goals) and the slim bar under the HUD that opens it.
import { BUILDINGS, SERVICES, GOALS, INCIDENTS, SLA, GRID, CUR } from './config.js';
import * as G from './game.js';
import { ratio, serviceOf, goalValue, nextGoal } from './uptime.js';
import { toast } from './ui.js';
import { burst, screenToGrid, cam } from './render.js';
import { makeDialog } from './dialog.js';
import { tr } from './amish.js';

const $ = (s) => document.querySelector(s);
const BARS = 30;
let dialog, onShow;

// 99.97% is not 100%: always rounded down, one decimal
const pct = (v) => (v == null ? '–' : v >= 1 ? '100%' : (Math.floor(v * 1000) / 10).toFixed(1) + '%');
const grade = (v) => (v == null ? 'none' : v >= SLA.goal ? 'good' : v >= 0.95 ? 'fair' : 'poor');
const money = (n) => CUR + Math.round(n).toLocaleString('en-US');
const incName = (x) => (x.id === 'power' ? { icon: '🔌', name: 'Power cut' } : INCIDENTS.find((k) => k.id === x.id));

// what is wrong right now: incidents one by one, missing power and Wi-Fi as one line each. Buildings that never
// worked yet are waiting to be connected: they are listed, but they are not down (uptime.js leaves them out too).
function problems() {
  const out = [], groups = { power: [], net: [], powerWait: [], netWait: [] };
  for (const b of G.buildingsList()) {
    if (!serviceOf(b.type)) continue;
    const why = G.problem(b);
    if (why === 'incident') out.push({ kind: 'incident', i: b.i, type: b.type, inc: INCIDENTS.find((x) => x.id === b.incident.id) });
    else if (why) groups[why + (b.live ? '' : 'Wait')].push(b.i);
  }
  for (const kind in groups) if (groups[kind].length) out.push({ kind, i: groups[kind][0], n: groups[kind].length });
  return out;
}
const GROUP = { power: '🔌 <span>No power</span>', net: '📵 <span>No Wi-Fi</span>', powerWait: '🔌 <span>Waiting for power</span>', netWait: '📵 <span>Waiting for Wi-Fi</span>' };
const waiting = (p) => p.kind.endsWith('Wait');
const downCount = (list) => list.reduce((a, p) => a + (waiting(p) ? 0 : p.n || 1), 0);
const headline = (n, any) => (!any ? 'Nothing is running yet' : !n ? 'All systems running' : n === 1 ? '1 building is down' : `${n} buildings are down`);

export function initStatus(show) {
  onShow = show;
  dialog = makeDialog($('#status'), () => { keys.clear(); renderDialog(); });
  $('#citybar').onclick = dialog.open;
  $('#st-close').onclick = dialog.close;
  $('#status').addEventListener('click', (e) => { if (e.target.id === 'status') dialog.close(); });
  return dialog;
}

// Only touch the page when something changed: buttons keep their focus, and Friedensdaal's live translator
// does not have to translate the same words four times a second.
const keys = new Map();
function put(sel, html) {
  if (keys.get(sel) === html) return false;
  keys.set(sel, html);
  const el = $(sel), had = el.contains(document.activeElement);
  el.innerHTML = html;
  if (had) $('#status .card').focus({ preventScroll: true });
  return true;
}
const barKeys = {};
function text(sel, t) { if (barKeys[sel] !== t || document.body.classList.contains('amish') !== barKeys.amish) { barKeys[sel] = t; $(sel).textContent = tr(t); } }

export function renderStatus() {
  const S = G.S, v = ratio(S.up.today.all), down = downCount(problems()), goal = nextGoal(S);
  $('#citybar').dataset.state = down ? 'poor' : grade(v);
  text('#cb-up', down ? `${down} down` : v == null ? 'Uptime –' : `Uptime ${pct(v)}`);
  text('#cb-goal', goal ? goal.name : 'All goals reached');
  const at = goal ? goalValue(goal, S, G.D) : 1, of = goal ? goal.target : 1;
  text('#cb-num', goal && of > 1 ? `${at.toLocaleString('en-US')}/${of.toLocaleString('en-US')}` : '');
  $('#cb-fill').style.width = (at / of) * 100 + '%';
  barKeys.amish = document.body.classList.contains('amish');
  if (dialog.isOpen()) renderDialog();
}

function renderDialog() {
  const S = G.S, U = S.up, list = problems(), down = downCount(list), today = ratio(U.today.all);
  const running = down > 0 || G.buildingsList().some((b) => serviceOf(b.type) && !G.problem(b));
  put('#st-banner', `<div class="st-banner ${!running ? 'none' : down ? 'poor' : 'good'}"><i aria-hidden="true">${down ? '!' : running ? '✓' : '–'}</i><b>${headline(down, running)}</b></div>`);

  const days = U.hist.filter((h) => h.all != null), avg = days.length ? days.reduce((a, h) => a + h.all, 0) / days.length : null;
  put('#st-tiles', [
    ['Uptime today', pct(today)],
    ['Past days', pct(avg)],
    ['Days in a row at 99%', U.streak],
    ['Average repair time', U.fixes ? `${(U.fixHours / U.fixes).toFixed(1)} h` : '–'],
  ].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join(''));

  put('#st-problems', list.length ? `<h3>Right now</h3>${list.slice(0, 6).map((p) => {
    const t = p.kind === 'incident' ? `<b>${p.inc.icon} <span>${p.inc.name}</span></b><small>${BUILDINGS[p.type].name}</small>`
      : `<b>${GROUP[p.kind]}</b><small>${p.n === 1 ? '1 building' : `${p.n} buildings`}</small>`;
    return `<div class="st-row${waiting(p) ? ' wait' : ''}"><div>${t}</div><button class="btn small" data-show="${p.i}">Show</button>${p.kind === 'incident' ? `<button class="btn small warn" data-patch="${p.i}">🛠️ Patch for ${money(p.inc.fix)}</button>` : ''}</div>`;
  }).join('')}${list.length > 6 ? `<p class="muted">${list.length - 6} more</p>` : ''}` : '') && bindProblems();

  // one row per service, one bar per day: a worse day is a shorter bar as well as another colour
  const past = U.hist.slice(-(BARS - 1));
  put('#st-services', Object.entries(SERVICES).map(([k, s]) => {
    const cells = [...past.map((h) => ({ d: h.d, v: h[k] ?? null })), { d: S.day, v: ratio(U.today[k]) }];
    const now = cells[cells.length - 1].v;
    const bars = Array.from({ length: BARS - cells.length }, () => '<i class="none"></i>').join('') + cells.map((c) => `<i class="${grade(c.v)}" title="Day ${c.d}: ${c.v == null ? 'no data' : pct(c.v)}"></i>`).join('');
    return `<div class="st-svc"><span class="nm">${s.icon} <span>${s.name}</span></span><b>${pct(now)}</b><div class="bars" aria-hidden="true">${bars}</div></div>`;
  }).join(''));

  const open = GOALS.filter((g) => !S.goals[g.id]), done = GOALS.filter((g) => S.goals[g.id]);
  put('#st-goalcount', `${done.length}/${GOALS.length}`);
  put('#st-goals', open.slice(0, 4).map((g) => {
    const at = goalValue(g, S, G.D);
    return `<li><i aria-hidden="true">${g.icon}</i><div><b>${g.name}</b><small>${g.hint}</small>${g.target > 1 ? `<div class="gbar"><i style="width:${(at / g.target) * 100}%"></i></div>` : ''}</div>
      <span class="rw"><b>+${money(g.reward)}</b>${g.target > 1 ? `<small>${at.toLocaleString('en-US')}/${g.target.toLocaleString('en-US')}</small>` : ''}</span></li>`;
  }).join('') || '<li><i aria-hidden="true">🏆</i><div><b>All goals reached</b></div></li>');
  put('#st-done', done.map((g) => `<li>✓ <span>${g.name}</span></li>`).join(''));
  $('#st-donebox').hidden = !done.length;

  const now = S.day * 24 + S.hour, clock = (t) => `D${Math.floor(t / 24)} ${String(t % 24).padStart(2, '0')}:00`;
  put('#st-history', U.incidents.slice(0, 8).map((x) => {
    const n = incName(x), h = (x.to ?? now) - x.from;
    const how = x.to == null ? 'still open' : x.id === 'power' ? `lasted ${h} h` : x.how === 'gone' ? 'building removed' : h < 1 ? 'fixed at once' : `fixed in ${h} h`;
    return `<li><span class="tm">${clock(x.from)}</span><span class="wh"><b>${n.icon} <span>${n.name}</span></b> <small>${x.id === 'power' ? (x.n === 1 ? '1 building' : `${x.n} buildings`) : BUILDINGS[x.b]?.name ?? ''}</small></span><span class="hw">${how}</span></li>`;
  }).join('') || '<li class="muted">No incidents so far.</li>');
}
function bindProblems() {
  $('#st-problems').querySelectorAll('[data-show]').forEach((b) => b.onclick = () => { dialog.close(); onShow(+b.dataset.show); });
  $('#st-problems').querySelectorAll('[data-patch]').forEach((b) => b.onclick = () => { const e = G.patch(+b.dataset.patch); if (e) toast(e, 'err'); renderStatus(); });
}

// a goal is reached: say so, and throw confetti where the player is looking
export function celebrate(id) {
  const g = GOALS.find((x) => x.id === id);
  toast(`🎯 ${g.name}: +${money(g.reward)}`, 'ok');
  const { gx, gy } = screenToGrid(cam.w / 2, cam.h / 2), at = (v) => Math.max(0, Math.min(GRID - 1, Math.floor(v)));
  burst(at(gx), at(gy), 'confetti');
  const bar = $('#citybar'); bar.classList.remove('won'); void bar.offsetWidth; bar.classList.add('won');
}
