// Uptime, the incident history and the city goals. Pure rules, like game.js: no DOM or canvas in here.
// Everything is measured per building-hour: a building that ran for an hour adds one good hour, a building that
// was down (incident, no power, or no Wi-Fi where it needs it) adds one bad hour.
import { BUILDINGS, SERVICES, GOALS, SLA } from './config.js';

const DAYS = 30;        // how many closed days the status page remembers
const INCIDENTS = 20;   // and how many incidents

export const newUptime = () => ({ today: {}, hist: [], streak: 0, best: 0, nights: 0, nightOk: false, incidents: [], fixes: 0, fixHours: 0 });
export const newTally = () => ({ crafted: 0, sales: 0, fired: 0 });

const stampOf = (S) => S.day * 24 + S.hour;
// which service a building belongs to (null: parks, landmarks and the houses that were already there)
export function serviceOf(type) {
  const d = BUILDINGS[type];
  if (!d || d.landmark || d.base) return null;
  return Object.keys(SERVICES).find((k) => SERVICES[k].kinds.includes(d.kind)) || null;
}
// up / total as 0..1, or null when nothing was measured
export const ratio = (c) => (c && c[1] ? c[0] / c[1] : null);

// The hour that has just passed. A building counts from the first hour it works: one that is still waiting for
// its first power or Wi-Fi is being connected, not down.
export function measure(S, list, problem) {
  const U = S.up, t = U.today;
  const add = (k, ok) => { const c = (t[k] ||= [0, 0]); c[1]++; if (ok) c[0]++; };
  let dark = 0, users = 0;
  for (const b of list) {
    const svc = serviceOf(b.type);
    if (!svc) continue;
    const bad = problem(b), tile = S.tiles[b.i];
    if (!bad) tile.live = true; else if (!tile.live) continue;
    add('all', !bad);
    if (svc !== 'pow') add(svc, !bad);
    // Power is about the grid: do the buildings on it get their power, and do the generators run?
    const uses = BUILDINGS[b.type].power < 0;
    if (uses) users++;
    if (bad === 'power') dark++;
    if (svc === 'pow' || uses) add('pow', bad !== 'power' && !(svc === 'pow' && bad));
  }
  // a power cut is an incident of its own, from the first dark building to the last
  const cut = U.incidents.find((x) => x.id === 'power' && x.to == null);
  if (dark && !cut) openIncident(S, { id: 'power', n: dark });
  else if (dark) cut.n = Math.max(cut.n, dark);
  else if (cut) cut.to = stampOf(S);
  // incidents that went away with their building (demolished, or hit by a disaster)
  for (const x of U.incidents) if (x.to == null && x.id !== 'power' && S.tiles[x.i]?.incident?.since !== x.from) { x.to = stampOf(S); x.how = 'gone'; }
  // a night runs from 20:00 to 07:00 and needs at least five buildings on the grid
  if (S.hour === 20) U.nightOk = users >= 5;
  if ((S.hour >= 20 || S.hour < 7) && dark) U.nightOk = false;
  if (S.hour === 6) { if (U.nightOk) U.nights++; U.nightOk = false; }
}

export function openIncident(S, x) {
  S.up.incidents.unshift({ from: stampOf(S), to: null, ...x });
  if (S.up.incidents.length > INCIDENTS) S.up.incidents.pop();
}
export function fixIncident(S, i, since, auto) {
  const U = S.up, x = U.incidents.find((y) => y.i === i && y.to == null);
  if (x) { x.to = stampOf(S); x.how = auto ? 'auto' : 'fixed'; }
  U.fixes++; U.fixHours += Math.max(0, stampOf(S) - since);
}

// Closes a day: files its numbers, moves the streak and returns the bonus the residents pay for good service.
// Days with fewer than five buildings running all day are too small to judge.
export function closeDay(S, pop) {
  const U = S.up, all = U.today.all, v = ratio(all), rec = { d: S.day - 1 };
  for (const k in U.today) rec[k] = ratio(U.today[k]);
  U.hist.push(rec);
  if (U.hist.length > DAYS) U.hist.shift();
  U.today = {};
  if (v == null || all[1] < SLA.minHours) return 0;
  U.streak = v >= SLA.goal ? U.streak + 1 : 0;
  U.best = Math.max(U.best, U.streak);
  const tier = SLA.tiers.find((x) => v >= x.min);
  return tier ? Math.round(pop * tier.perResident) : 0;
}

// ---------- city goals ----------
// what each goal counts; the goals themselves (target, reward, text) are in config.js
const METRICS = {
  signal: (S, D) => (D.covered.size ? 1 : 0),
  pop: (S) => S.peakPop,
  nights: (S) => S.up.nights,
  crafted: (S) => S.tally.crafted,
  sales: (S) => Math.floor(S.tally.sales),
  fired: (S) => S.tally.fired,
  fixes: (S) => S.up.fixes,
  streak: (S) => S.up.best,
  integrations: (S) => Object.keys(S.integrations).length,
  hubs: (S, D) => D.counts.dc || 0,
};
export const goalValue = (g, S, D) => Math.min(g.target, METRICS[g.metric](S, D));
export const goalsReached = (S, D) => GOALS.filter((g) => !S.goals[g.id] && goalValue(g, S, D) >= g.target);
export const nextGoal = (S) => GOALS.find((g) => !S.goals[g.id]) || null;
