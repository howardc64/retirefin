// Annuity contract types (docs/ANNUITY_DESIGN.md, phase 1): SPIA / DIA income annuities (lifetime payout, escalator, joint life, period certain, refunds, tax by funding),
// MYGA (guarantee period then renewal rate), the Market-linked switch on Custom contracts, and that old (Custom) saves load unchanged.
// Run: node tests/unit/annuity_types_test.js
process.env.PLANNER_ROOT = require('path').join(__dirname, '..', '..');
const {makeCtx, loadPlan, run} = require('../mc/mc_harness');
const fs = require('fs'), path = require('path');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;
const ROOT = process.env.PLANNER_ROOT;
const ctx = makeCtx();
const J = code => run(ctx, code);
const def = JSON.parse(J('JSON.stringify(defaultAnnuity(0))'));
let n = 0;
// A contract from the defaults; nested objects (inc, acc, ar, growth) are merged field by field. Payout window: age 65 up to 100 (the owner's passing ends it).
const mk = over => {
  const a = JSON.parse(JSON.stringify(def));
  a.id = 'a' + n++;
  Object.assign(a.ar, {startMode: 'custom', startVal: 65, endMode: 'custom', endVal: 100});
  for (const k of Object.keys(over)) a[k] = over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && a[k] && typeof a[k] === 'object' ? Object.assign(a[k], over[k]) : over[k];
  return a;
};
// annuityRun[person][index] for one or two people; inflation 0 unless given, so nominal = today's $.
function sim(people, o = {}) {
  const args = {inflation: o.inflation || 0, married: !!o.married, people: people.map((an, i) => ({id: 'p' + i, annuities: an})), curAges: o.curAges || [65, 63], passAges: o.passAges || [90, 95], yearsToProject: o.years || 45};
  const call = `JSON.stringify(projAnnuities(${JSON.stringify(args)}).annuityRun)`;
  return JSON.parse(J(o.hook ? `withEngineHooks(${o.hook}, null, false, () => ${call})` : call));
}
const sum = (yr, f) => yr.reduce((s, y) => s + (y[f] || 0), 0);

// ── SPIA: life-only, after-tax money (exclusion ratio) ──
const spia = mk({type: 'spia', premium: 200000, inc: {amount: 12000}});
let r = sim([[spia]])[0][0];
ok(r.on && r.yr.length === 25, 'SPIA pays one row per year the owner lives (ages 65-89): ' + r.yr.length);
ok(near(sum(r.yr, 'payout'), 300000), 'level payout: 25 x $12,000 = $300,000');
ok(r.yr.every(y => y.bal === 0 && near(y.guaranteed, y.payout)), 'no account value; every payment is the insurer\'s guarantee');
ok(r.mode === 'exclusion' && near(r.yr[0].taxFree, 8000) && near(r.yr[0].taxable, 4000), 'exclusion ratio 200,000 / 300,000: $8,000 tax-free, $4,000 taxable');
ok(near(sum(r.yr, 'taxFree'), 200000), 'the tax-free parts add up to the premium, then nothing more');
ok(r.yr[0].nonQual === true, 'after-tax SPIA payouts are non-qualified (NIIT applies to the taxable part)');
// lives longer (passing age 100): ER = 200,000 / (35 x 12,000); the premium is recovered, later payments are fully taxable
r = sim([[spia]], {passAges: [100, 95]})[0][0];
ok(near(r.yr[0].taxFree, 12000 * 200000 / (35 * 12000)), 'a later passing age lowers the tax-free share (ER = premium / projected payouts)');
ok(near(sum(r.yr, 'taxFree'), 200000), 'tax-free total still equals the premium');
// funding decides the treatment
r = sim([[mk({type: 'spia', premium: 200000, funding: 'ira', inc: {amount: 12000}})]])[0][0];
ok(r.mode === 'taxable' && r.yr[0].taxFree === 0 && near(r.yr[0].taxable, 12000), 'IRA-funded SPIA: fully taxable');
r = sim([[mk({type: 'spia', premium: 200000, funding: 'roth', inc: {amount: 12000}})]])[0][0];
ok(r.mode === 'exempt' && near(r.yr[0].taxFree, 12000) && r.yr[0].taxable === 0, 'Roth-funded SPIA: tax-exempt');
r = sim([[mk({type: 'spia', premium: 200000, funding: 'ira', taxOverride: true, tax: 'exclusion', inc: {amount: 12000}})]])[0][0];
ok(r.mode === 'exclusion', 'Set the tax treatment manually: the old menu wins over funding');
r = sim([[mk({type: 'custom', funding: 'roth', value: 100000, payout: 10000})]])[0][0];
ok(r.mode === 'lifo', 'Custom ignores funding (it keeps its own tax menu)');
ok(sim([[mk({type: 'spia', inc: {amount: 0}})]])[0][0].on === false, 'an income annuity with no payout is ignored');

// ── escalators ──
r = sim([[mk({type: 'spia', funding: 'ira', inc: {amount: 12000, esc: {mode: 'custom', value: 3}}})]])[0][0];
ok(near(r.yr[0].payout, 12000) && near(r.yr[1].payout, 12360) && near(r.yr[10].payout, 12000 * Math.pow(1.03, 10)), '3% a year escalator from the first payment');
r = sim([[mk({type: 'spia', funding: 'ira', inc: {amount: 12000}})]], {inflation: 0.03})[0][0];
ok(near(r.yr[10].payout, 12000 / Math.pow(1.03, 10)), 'level payout loses value in today\'s $ (12,000 / 1.03^10)');
r = sim([[mk({type: 'spia', funding: 'ira', inc: {amount: 12000, esc: {mode: 'inflation', value: 0}}})]], {inflation: 0.03})[0][0];
ok(near(r.yr[10].payout, 12000) && near(r.yr[20].payout, 12000), 'CPI-linked payout keeps its value in today\'s $');

// ── DIA: starts later; the escalator counts from the first payment ──
r = sim([[mk({type: 'dia', funding: 'ira', premium: 100000, inc: {amount: 20000, esc: {mode: 'custom', value: 3}}, ar: {startVal: 70}})]])[0][0];
ok(r.yr[4].payout === 0 && near(r.yr[5].payout, 20000) && near(r.yr[6].payout, 20600), 'DIA: nothing before age 70; $20,000 at 70, then +3% a year');

// ── joint life ──
const joint = pct => mk({type: 'spia', funding: 'ira', inc: {amount: 12000, jointAnnuitant: true, survivorPct: pct}});
r = sim([[joint(75)], []], {married: true})[0][0];
ok(near(r.yr[24].payout, 12000) && near(r.yr[25].payout, 9000) && near(r.yr[31].payout, 9000) && r.yr.length === 32, 'joint life, 75% to the survivor: 12,000 while both live, 9,000 after the owner passes (age 90), ends with the spouse (age 95)');
r = sim([[joint(100)], []], {married: true})[0][0];
ok(near(r.yr[30].payout, 12000), '100% survivor: unchanged');
r = sim([[joint(75)], []], {married: false})[0][0];
ok(r.yr.length === 25, 'not married: the joint-life flag is ignored');

// ── term certain, period certain, refunds (the owner passes at 70, five payments made) ──
r = sim([[mk({type: 'spia', funding: 'ira', inc: {amount: 12000, lifeContingent: false, certainYears: 10}})]])[0][0];
ok(near(r.yr[9].payout, 12000) && r.yr[10].payout === 0, 'term certain 10: ten payments, then nothing while the owner is alive');
r = sim([[mk({type: 'spia', premium: 200000, inc: {amount: 12000, certainYears: 10}})]], {passAges: [70, 95]})[0][0];
let pb = r.yr[4].passing;
ok(pb && pb.option === 'certain' && near(pb.amount, 12000 * (1 - Math.pow(1.03, -5)) / 0.03, 0.5), 'period certain 10, owner passes after 5 payments: heirs get the 5 remaining payments commuted at 3% ($54,956)');
r = sim([[mk({type: 'spia', premium: 200000, inc: {amount: 12000, refund: 'cash'}})]], {passAges: [70, 95]})[0][0];
pb = r.yr[4].passing;
ok(pb && pb.option === 'refund' && near(pb.amount, 140000), 'cash refund: premium 200,000 - 5 x 12,000 paid = $140,000 to heirs');
ok(near(pb.taxFree + pb.taxable, pb.amount) && pb.taxFree > 0, 'the refund is split tax-free / taxable like a passing benefit');
r = sim([[mk({type: 'spia', premium: 200000, inc: {amount: 12000}})]], {passAges: [70, 95]})[0][0];
ok(r.yr[4].passing === null, 'life only: nothing to heirs');
r = sim([[mk({type: 'dia', premium: 100000, inc: {amount: 20000, refund: 'cash'}, ar: {startVal: 75}})]], {passAges: [70, 95]})[0][0];
ok(near(r.yr[4].passing.amount, 100000), 'DIA that never started: the whole premium is refunded');

// ── MYGA ──
r = sim([[mk({type: 'myga', value: 100000, growth: {mode: 'custom', value: 4}, acc: {guaranteeYears: 3, renew: {mode: 'custom', value: 2}}, payout: 0})]])[0][0];
ok(near(r.yr[3].bal, 100000 * Math.pow(1.04, 3)) && near(r.yr[4].bal, 100000 * Math.pow(1.04, 3) * 1.02), 'MYGA: 4% for 3 years, then the 2% renewal rate');
ok(r.mode === 'lifo', 'MYGA after-tax: LIFO withdrawals');

// ── Custom is unchanged, and Market-linked follows the market ──
const custom = mk({type: 'custom', value: 100000, growth: {mode: 'custom', value: 4}, payout: 10000});
r = sim([[custom]])[0][0];
ok(near(r.yr[0].payout, 10000) && near(r.yr[1].bal, 90000 * 1.04), 'Custom: fixed payout from an account growing 4% (as before)');
const hook = '(g, key, k) => key.indexOf("ann:") === 0 ? g - 0.30 : g';
const linked = Object.assign(JSON.parse(JSON.stringify(custom)), {marketLinked: true, id: 'ml1'});
const plain = Object.assign(JSON.parse(JSON.stringify(custom)), {id: 'pl1'});
r = sim([[linked, plain]], {hook});
ok(near(r[0][1].yr[1].bal, 90000 * 1.04), 'a Custom contract that is not market-linked ignores a market shock');
ok(r[0][0].yr[1].bal < 90000 * 1.04 - 20000, 'a market-linked Custom contract takes the shock like a portfolio: ' + Math.round(r[0][0].yr[1].bal));
r = sim([[linked]]);
ok(near(r[0][0].yr[1].bal, 90000 * 1.04), 'with no shock, market-linked equals plain (randomness off = deterministic)');

// ── old saves load as Custom with the new fields defaulted ──
const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'Samples', 'Couple_Heir.json'), 'utf8'));
const old = JSON.parse(JSON.stringify(def));
['type', 'marketLinked', 'funding', 'taxOverride', 'inc', 'acc'].forEach(k => delete old[k]);
old.value = 50000;
plan.people[0].annuities = [old];
loadPlan(ctx, plan);
const loaded = JSON.parse(J('JSON.stringify(state.people[0].annuities[0])'));
ok(loaded.type === 'custom' && loaded.marketLinked === false && loaded.inc.refund === 'none' && loaded.acc.guaranteeYears === 5 && loaded.value === 50000, 'an annuity saved before the types existed loads as Custom, new fields defaulted');
ok(J('computeProjection().rows.length') > 0, 'the plan still projects');

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
