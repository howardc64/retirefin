// QLAC (docs/ANNUITY_DESIGN.md §7): a deferred income annuity bought later with pre-tax IRA money. The premium leaves the owner's pre-tax IRA or an inherited pre-tax IRA after the year's RMD,
// is capped by the lifetime limit and the account balance, shrinks later RMDs, and the contract pays fully taxable income from the start age (at most 85).
// Run: node tests/unit/qlac_test.js
process.env.PLANNER_ROOT = require('path').join(__dirname, '..', '..');
{ const RD = Date, FIXED = new RD(2026, 5, 15, 12).getTime(); // freeze "today" so ages are the same on any day
  globalThis.Date = class extends RD { constructor(...a) { if (a.length === 0) super(FIXED); else super(...a); } static now() { return FIXED; } }; }
const {makeCtx, loadPlan, run} = require('../mc/mc_harness');
const fs = require('fs'), path = require('path');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t = 0.5) => Math.abs(a - b) <= t;
const ROOT = process.env.PLANNER_ROOT;
const ctx = makeCtx();
const J = code => run(ctx, code);
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'Samples', 'Couple_Heir.json'), 'utf8'));
const def = JSON.parse(J('JSON.stringify(defaultAnnuity(0))'));
const inhDef = JSON.parse(J('JSON.stringify(defaultInheritedIra())'));
let n = 0;
// Robert (person 0, born 1965, $1M pre-tax IRA at 7% nominal, RMD from 75): no conversions, no inflation, so every number is easy to check.
function plan(over = {}) {
  const p = JSON.parse(JSON.stringify(base));
  p.inflation = 0;
  const r = p.people[0];
  Object.assign(r.ira, {convMode: 'fixed', conv: 0, convStartMode: 'custom', convStart: 200, aum: false, stretch: false});
  r.ira.growth = {mode: 'custom', value: 0};
  p.aumFee = {mode: 'pct', value: 0};
  r.annuities = [];
  return p;
}
const qlac = (o = {}) => {
  const a = JSON.parse(JSON.stringify(def));
  a.id = 'q' + n++; a.type = 'qlac';
  Object.assign(a.inc, {amount: 40000, refund: 'none', lifeContingent: true});
  Object.assign(a.ar, {startMode: 'custom', startVal: 80, endMode: 'passing'});
  a.qlac = Object.assign({buyMode: 'now', buyAge: 70, premium: 100000, from: 'ira'}, o.qlac || {});
  for (const k of Object.keys(o)) if (k !== 'qlac') a[k] = o[k];
  return a;
};
const project = p => { loadPlan(ctx, p); return JSON.parse(J('JSON.stringify(computeProjection().rows)')); };
const withAnn = (list, mod) => { const p = plan(); p.people[0].annuities = list; if (mod) mod(p); return p; };

const none = project(plan());
const age0 = none[0].ages[0];
// ── a QLAC bought now from the own IRA ──
let rows = project(withAnn([qlac()]));
ok(near(rows[0].qlacByPerson[0], 100000) && near(rows[0].qlacTotal, 100000), 'premium $100,000 leaves the IRA in the purchase year');
ok(rows.slice(1).every(r => r.qlacTotal === 0), 'and only once');
ok(near(none[0].iraBalByPerson[0] - rows[0].iraBalByPerson[0], 100000), 'the end-of-year IRA balance is $100,000 lower (0% growth): ' + Math.round(none[0].iraBalByPerson[0] - rows[0].iraBalByPerson[0]));
const firstRmd = none.findIndex(r => r.iraByPerson[0] > 0);
ok(firstRmd > 0 && rows[firstRmd].iraByPerson[0] < none[firstRmd].iraByPerson[0] * 0.95, 'the first RMD is smaller: ' + Math.round(rows[firstRmd].iraByPerson[0]) + ' vs ' + Math.round(none[firstRmd].iraByPerson[0]));
const paying = r => r.annuitiesByPerson[0][0].payout > 0;
const live = rows.filter(paying);
ok(live.length > 0 && live[0].ages[0] >= 80 && live[0].ages[0] < 81.5, 'payments start at the Start age (80): first at ' + (live[0] && live[0].ages[0].toFixed(1)));
ok(live.every(r => near(r.annuitiesByPerson[0][0].payout, 40000) && near(r.annuitiesByPerson[0][0].taxable, 40000) && r.annuitiesByPerson[0][0].taxFree === 0), 'payout $40,000 a year, all taxable, nothing tax-free');
ok(!paying(rows[0]) && rows[0].annuity === 0, 'no income in the purchase year');
// the premium itself is not income
ok(near(rows[0].nonSSOrdinary, none[0].nonSSOrdinary) && near(rows[0].totalTax, none[0].totalTax, 1), 'the premium is not income: same ordinary income and tax in the purchase year');
// ── bought at an age ──
rows = project(withAnn([qlac({qlac: {buyMode: 'age', buyAge: 72}})]));
const kb = rows.findIndex(r => r.qlacTotal > 0);
ok(kb === Math.ceil(72 - age0 - 1e-9), 'bought in the row where the owner reaches 72: row ' + kb);
// ── the lifetime limit ──
rows = project(withAnn([qlac({qlac: {premium: 300000}})]));
ok(near(rows[0].qlacTotal, 210000), 'a $300,000 premium is limited to $210,000');
const pl = project(withAnn([qlac({qlac: {premium: 150000}}), qlac({qlac: {premium: 150000}})]));
ok(near(pl[0].qlacTotal, 210000), 'two QLACs of one person share the limit: $150,000 + $60,000 = ' + Math.round(pl[0].qlacTotal));
ok(near(pl[0].annuitiesByPerson[0][1].payout + 0, 0) && pl.some(r => near(r.annuitiesByPerson[0][1].payout, 40000 * 60000 / 150000)), 'the second contract is the smaller one: payout scales with the premium actually paid');
// ── the limit is per person and changes with the year: $210,000 in 2026, $220,000 in 2027, then indexed ──
{
  const ys = Object.keys(JSON.parse(J('JSON.stringify(QLAC_LIMITS)'))).join(',');
  ok(ys === '2026,2027' && J('qlacLimitNominal(2026, 0.03)') === 210000 && J('qlacLimitNominal(2027, 0.03)') === 220000, 'published limits: 2026 $210,000, 2027 $220,000');
  ok(J('qlacLimitNominal(2030, 0.03)') === 240000 && J('qlacLimitNominal(2028, 0)') === 220000, 'after 2027 the limit grows with inflation in $10,000 steps (2030 at 3%: $240,000)');
  const q27 = qlac({qlac: {buyMode: 'age', buyAge: Math.ceil(age0) + 1, premium: 300000}});
  rows = project(withAnn([q27]));
  const k27 = rows.findIndex(r => r.qlacTotal > 0);
  ok(k27 === 1 && near(rows[1].qlacTotal, 220000), 'bought in 2027: the limit is $220,000: ' + Math.round(rows[k27] ? rows[k27].qlacTotal : 0));
  rows = project(withAnn([q27], p => { p.inflation = 0.03; }));
  ok(near(rows[1].qlacTotal, 220000 / 1.03, 1), 'with 3% inflation the $220,000 nominal limit is $213,592 in today\'s $: ' + Math.round(rows[1].qlacTotal));
  rows = project(withAnn([qlac({qlac: {premium: 150000}}), qlac({qlac: {buyMode: 'age', buyAge: Math.ceil(age0) + 1, premium: 150000}})]));
  ok(near(rows[0].qlacTotal, 150000) && near(rows[1].qlacTotal, 70000), 'a second QLAC a year later gets what is left of that year\'s limit: $220,000 − $150,000 = ' + Math.round(rows[1].qlacTotal));
  const p2 = plan(); const sp = p2.people[1];
  sp.ira = JSON.parse(JSON.stringify(p2.people[0].ira)); sp.ira.enabled = true; sp.ira.balance = 600000;
  p2.people[0].annuities = [qlac({qlac: {premium: 300000}})]; sp.annuities = [qlac({qlac: {premium: 300000}})];
  rows = project(p2);
  ok(near(rows[0].qlacByPerson[0], 210000) && near(rows[0].qlacByPerson[1], 210000) && near(rows[0].qlacTotal, 420000), 'a married couple can each buy up to the limit: $210,000 + $210,000 = $420,000');
}
// ── the balance limits the premium ──
rows = project(withAnn([qlac({qlac: {premium: 200000}})], p => { p.people[0].ira.balance = 50000; }));
ok(near(rows[0].qlacTotal, 50000), 'the account holds less than the premium: only the balance is paid');
ok(rows.some(r => near(r.annuitiesByPerson[0][0].payout, 40000 * 50000 / 200000)), 'and the payout shrinks in proportion: $10,000');
// ── the RMD is never used for the premium ──
rows = project(withAnn([qlac({qlac: {buyMode: 'age', buyAge: 75, premium: 100000}})], p => { p.people[0].ira.balance = 1000000; p.people[0].ira.growth = {mode: 'custom', value: 0}; }));
const kr = rows.findIndex(r => r.qlacTotal > 0);
ok(near(rows[kr].iraByPerson[0], none[kr].iraByPerson[0]), 'the purchase year RMD is unchanged (it is taken first): ' + Math.round(rows[kr].iraByPerson[0]));
ok(rows[kr + 1].iraByPerson[0] < none[kr + 1].iraByPerson[0], 'the next year RMD is smaller');
// ── the premium comes out before a Roth conversion / withdraw: that can only use what is left ──
rows = project(withAnn([qlac({qlac: {premium: 90000}})], p => { const i = p.people[0].ira; i.balance = 100000; Object.assign(i, {convMode: 'fixed', conv: 30000, convToRoth: false, convStartMode: 'now'}); }));
ok(near(rows[0].qlacTotal, 90000) && rows[0].convMainByPerson[0] <= 10000 + 0.5, 'the annual withdraw after the premium is limited to the $10,000 left: ' + Math.round(rows[0].convMainByPerson[0]));
// ── age 85 ──
rows = project(withAnn([qlac({qlac: {buyMode: 'age', buyAge: 86}})]));
ok(rows.every(r => r.qlacTotal === 0 && !paying(r)), 'bought at 85 or later: never bought');
rows = project(withAnn([qlac({ar: {startMode: 'custom', startVal: 90, endMode: 'passing'}})]));
const l2 = rows.filter(paying);
ok(l2.length && l2[0].ages[0] < 86.5, 'a Start age after 85 is treated as 85: first payment at ' + (l2[0] && l2[0].ages[0].toFixed(1)));
// ── inherited pre-tax IRA as the source ──
const inh = () => { const x = JSON.parse(JSON.stringify(inhDef)); x.id = 'inh1'; x.name = 'Dad IRA'; x.kind = 'ira'; x.balance = 150000; x.startYear = null; x.growth = {mode: 'custom', value: 0}; x.rmdStarted = false; x.enabled = true; return x; };
rows = project(withAnn([qlac({qlac: {from: 'inh1', premium: 100000}})], p => { p.people[0].inhIras = [inh()]; }));
ok(near(rows[0].qlacTotal, 100000) && near(rows[0].inhIraByPerson[0][0].qlac, 100000), 'premium paid from the inherited IRA: ' + Math.round(rows[0].qlacTotal));
ok(near(rows[0].iraBalByPerson[0], none[0].iraBalByPerson[0]), 'the person\'s own IRA is untouched');
ok(near(rows[0].inhIraByPerson[0][0].balance, 50000), 'the inherited IRA is down to $50,000');
let rothInh = JSON.parse(JSON.stringify(inh())); rothInh.kind = 'roth';
rows = project(withAnn([qlac({qlac: {from: 'inh1', premium: 100000}})], p => { p.people[0].inhIras = [rothInh]; }));
ok(rows.every(r => r.qlacTotal === 0), 'a Roth inherited account cannot fund a QLAC: nothing bought');
rows = project(withAnn([qlac({qlac: {from: 'gone', premium: 100000}})]));
ok(rows.every(r => r.qlacTotal === 0), 'a source that does not exist: nothing bought');
// ── the spouse (person 1) with her own IRA ──
{
  const p = plan(); const s = p.people[1];
  s.ira = JSON.parse(JSON.stringify(p.people[0].ira)); s.ira.enabled = true; s.ira.balance = 400000;
  const a = qlac({qlac: {premium: 120000}}); s.annuities = [a];
  rows = project(p);
  ok(near(rows[0].qlacByPerson[1], 120000) && rows[0].qlacByPerson[0] === 0, 'a spouse buys from her own IRA');
}
// ── off / old saves ──
rows = project(withAnn([qlac({type: 'dia'})]));
ok(rows.every(r => r.qlacTotal === 0) && rows.some(r => r.annuitiesByPerson[0][0].payout > 0), 'a plain DIA (even with QLAC terms stored) buys nothing and pays from its Start age');
const old = JSON.parse(JSON.stringify(def)); delete old.qlac; old.type = 'dia'; old.inc.amount = 10000;
rows = project(withAnn([old]));
ok(JSON.parse(J('JSON.stringify(state.people[0].annuities[0])')).type === 'dia' && rows.every(r => r.qlacTotal === 0), 'an annuity saved before QLACs stays a DIA');
const legacy = JSON.parse(JSON.stringify(def)); legacy.type = 'dia'; legacy.inc.amount = 40000; legacy.qlac = {on: true, buyMode: 'now', buyAge: 70, premium: 100000, from: 'ira'};
rows = project(withAnn([legacy]));
ok(JSON.parse(J('JSON.stringify(state.people[0].annuities[0].type)')) === 'qlac' && near(rows[0].qlacTotal, 100000), 'a plan saved with the old QLAC box (a DIA with qlac.on) loads as a QLAC and still buys it');
// ── Monte Carlo ──
loadPlan(ctx, withAnn([qlac()]));
J(`globalThis.__cfg=JSON.parse(JSON.stringify(MC_DEFAULTS)); __cfg.trials=4;`);
const t = J('mcReplayTrial(__cfg, 1).proj.rows.map(r => r.qlacTotal)');
ok(Array.from(t).filter(v => v > 0).length === 1, 'Monte Carlo trials buy the QLAC once as well');

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
