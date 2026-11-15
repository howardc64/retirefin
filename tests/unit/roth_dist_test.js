// Tests for the Roth IRA "Distribution" feature (Roth IRA / 401(k) card): the 10-year complete steady distribution and the annual withdraw %.
// Run: node tests/unit/roth_dist_test.js
process.env.PLANNER_ROOT = require('path').join(__dirname, '..', '..');
const {makeCtx, loadPlan, run} = require('../mc/mc_harness');
const fs = require('fs'), path = require('path');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b, t = 0.5) => Math.abs(a - b) <= t;
const ROOT = process.env.PLANNER_ROOT;
const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'Samples', 'Couple_Heir.json'), 'utf8'));
const ctx = makeCtx();
const J = code => run(ctx, code);
const S = code => J('(()=>{' + code + '})()'); // statements, in their own scope (const/let in the vm context would otherwise persist)
// A clean base: the sample plan with no pre-tax IRA withdraws or conversions feeding the Roth IRA, and a $500,000 Roth IRA for person 0 only.
function fresh(extra) {
  loadPlan(ctx, plan);
  S(`state.people.forEach(p=>{ p.ira.conv=0; p.ira.convMode='fixed'; p.roth.enabled=false; p.roth.balance=0; p.roth.stretch=false; p.roth.bene=false; });
     const r=state.people[0].roth; r.enabled=true; r.balance=500000; r.growth=defaultChange('offset',3);`);
  if (extra) S(extra);
}
const rows = () => JSON.parse(J(`JSON.stringify(computeProjection().rows.map(r=>({k:r.k,age:r.ages[0],d:r.rothDist,dp:r.rothDistByPerson,bal:r.rothBalByPerson[0]||0,cash:r.cashIncome,ord:r.nonSSOrdinary,magi:r.magi,tax:r.totalTax,exp:r.expTotal,alive:r.alive})))`));

// ── default: nothing is distributed ──
fresh();
let R = rows();
ok(JSON.parse(J('JSON.stringify(state.people[0].roth.dist)')).mode === 'none', 'default distribution mode is none');
ok(R.every(r => r.d === 0), 'mode none: no distribution in any year');
const base = R;
// Tax-free check: with no expenses, no AUM fee and no portfolios (nothing to draw or reinvest, no dividends or gains to change), the distribution is surplus cash. If it were taxable it would show up in
// ordinary income, MAGI and tax.
const QUIET = `state.living=0; state.aumFee.enabled=false; state.people.forEach(p=>{ p.brokerage=[]; p.rentals=[]; p.ira.aum=false; p.roth.aum=false; });`;
fresh(QUIET);
const quietBase = rows();
// (care costs late in life are real expenses the pre-tax IRA would otherwise pay, so only the years with no expense are compared)
const quietSame = (R2) => { const idx = quietBase.map((r, i) => i).filter(i => quietBase[i].exp === 0); return idx.length >= 10 && idx.every(i => near(R2[i].ord, quietBase[i].ord, 0.01) && near(R2[i].magi, quietBase[i].magi, 0.01) && near(R2[i].tax, quietBase[i].tax, 0.01)); };

// ── steady: equal yearly amounts, empty after exactly 10 years ──
fresh(`state.people[0].roth.dist.mode='steady'`);
R = rows();
const first10 = R.slice(0, 10);
ok(first10.every(r => r.d > 0), 'steady: a distribution in each of the first 10 years');
ok(R.slice(10).every(r => r.d === 0), 'steady: nothing from year 11 on');
ok(near(Math.max(...first10.map(r => r.d)), Math.min(...first10.map(r => r.d)), 0.01 * first10[0].d), 'steady: the yearly amounts are equal (today\'s $)');
ok(near(first10[9].bal, 0, 0.01), 'steady: the Roth IRA is empty after the 10th year');
// expected level amount: annuity-due payment of $500,000 at the expected real growth
const g = J(`realGrowth(state.people[0].roth.growth, state.inflation)`);
const v = 1 / (1 + g), pmt = 500000 * (1 - v) / (1 - Math.pow(v, 10));
ok(near(first10[0].d, pmt, 1), 'steady: yearly amount = level payment that empties $500,000 in 10 years at the growth rate');
ok(near(first10.reduce((a, r) => a + r.d, 0) / 10, pmt, 1), 'steady: average amount equals the level payment');
ok(R[0].cash - base[0].cash === R[0].d, 'steady: the distribution is added to household cash income');
fresh(QUIET + `state.people[0].roth.dist.mode='steady'`);
ok(quietSame(rows()), 'steady: tax-free, so ordinary income, MAGI and tax are unchanged');

// ── steady, zero growth: 1/10 of the balance a year ──
fresh(`state.people[0].roth.dist.mode='steady'; state.people[0].roth.growth=defaultChange('inflation',0);`);
R = rows();
ok(R.slice(0, 10).every(r => near(r.d, 50000, 0.01)), 'steady at 0% real growth: $50,000 a year');
ok(near(R[9].bal, 0, 0.01), '… and the account ends at zero');

// ── steady with a later start (custom age) ──
fresh(`state.people[0].roth.dist.mode='steady'; state.people[0].roth.dist.startMode='custom'; state.people[0].roth.dist.start=70;`);
R = rows();
const firstK = R.findIndex(r => r.d > 0);
ok(firstK > 0 && R[firstK].age >= 70 && R[firstK - 1].age < 70, 'custom start: the first distribution is the first year the owner reaches the start age (age ' + (R[firstK] && R[firstK].age.toFixed(2)) + ')');
ok(R.slice(firstK, firstK + 10).every(r => r.d > 0) && R.slice(firstK + 10).every(r => r.d === 0), 'custom start: exactly 10 years of distributions');
ok(near(R[firstK + 9].bal, 0, 0.01), 'custom start: empty after the 10th year');

// ── annual withdraw % ──
fresh(`const d=state.people[0].roth.dist; d.mode='pct'; d.pct=5;`);
R = rows();
ok(near(R[0].d, 25000, 0.01), 'pct 5%: year 1 takes 5% of the $500,000');
ok(R.slice(0, 15).every((r, i) => i === 0 || r.d > 0), 'pct: keeps distributing every year');
ok(near(R[1].d / ((R[0].bal)), 0.05, 1e-6), 'pct 5%: year 2 takes 5% of the start-of-year balance (= year 1 end balance)');
fresh(QUIET + `const d=state.people[0].roth.dist; d.mode='pct'; d.pct=5;`);
ok(quietSame(rows()), 'pct: tax-free, ordinary income, MAGI and tax unchanged');
fresh(`const d=state.people[0].roth.dist; d.mode='pct'; d.pct=100;`);
R = rows();
ok(near(R[0].d, 500000, 0.01) && R.slice(1).every(r => r.d === 0), 'pct 100%: everything the first year, then the account is empty');
fresh(`const d=state.people[0].roth.dist; d.mode='pct'; d.pct=0;`);
R = rows();
ok(R.every(r => r.d === 0), 'pct 0%: no distribution');

// ── the account ends at the owner\'s passing unless the spouse inherits or the IRA stretch applies ──
const passK = () => Math.round(J(`state.passing[state.people[0].id]`) - J(`currentAge(state.people[0])`));
fresh(`const d=state.people[0].roth.dist; d.mode='pct'; d.pct=3; state.people[1].roth.enabled=false;`);
R = rows();
const ownerDeadK = R.findIndex(r => !r.alive[0]);
ok(ownerDeadK > 0 && R.slice(ownerDeadK).every(r => r.dp[0] === 0), 'no bene, no stretch: no distribution once the owner has passed (from year ' + ownerDeadK + ')');
fresh(`const d=state.people[0].roth.dist; d.mode='pct'; d.pct=3; state.people[0].roth.bene=true;`);
R = rows();
const k2 = R.findIndex(r => !r.alive[0]), spouseAlive = R.findIndex(r => !r.alive[1]);
ok(k2 > 0 && R[k2].alive[1] && R[k2].dp[0] > 0, 'inherited by the spouse: the distribution carries on while the spouse is alive');
ok(spouseAlive < 0 || R.slice(spouseAlive).every(r => r.dp[0] === 0), 'inherited by the spouse: it stops when the spouse passes too');
fresh(`const d=state.people[0].roth.dist; d.mode='pct'; d.pct=3; state.people[0].roth.stretch=true;`);
R = rows();
const k3 = R.findIndex(r => !r.alive[0]);
ok(k3 > 0 && R.slice(k3).every(r => r.dp[0] === 0), 'IRA stretch: heirs take no planned distribution once the owner has passed');

// ── Monte Carlo: random returns still empty a steady distribution in exactly 10 years ──
fresh(`state.people[0].roth.dist.mode='steady'; state.people[0].roth.dist.startMode='custom'; state.people[0].roth.dist.start=66;
  const cfg=JSON.parse(JSON.stringify(MC_DEFAULTS)); cfg.trials=12; globalThis.__mcfg=cfg;`);
let mcOk = true, mcVar = false;
for (let t = 0; t < 8; t++) {
  const rr = JSON.parse(J(`JSON.stringify(mcReplayTrial(__mcfg,${t}).proj.rows.map(r=>({d:r.rothDist,bal:r.rothBalByPerson[0]||0,alive:r.alive[0]})))`));
  const kk = rr.findIndex(r => r.d > 0);
  if (kk < 0) { mcOk = false; continue; }
  const seg = rr.slice(kk, kk + 10);
  // trials in which the owner passes inside the 10 years legitimately stop early
  if (seg.length === 10 && seg.every(r => r.alive)) { if (!(near(seg[9].bal, 0, 0.01) && rr.slice(kk + 10).every(r => r.d === 0))) mcOk = false; if (Math.abs(seg[9].d - seg[0].d) > 1) mcVar = true; }
}
ok(mcOk, 'Monte Carlo (8 trials): the account is empty after the 10th year and nothing follows');
ok(mcVar, 'Monte Carlo: yearly amounts re-adjust to the returns actually earned');


// ── inherited Roth IRA (Inheritance card) ──
function inhFresh(dist) {
  loadPlan(ctx, plan);
  S(`state.people.forEach(p=>{ p.ira.conv=0; p.ira.convMode='fixed'; p.inhIras=[]; });
     const x=defaultInheritedIra(); x.kind='roth'; x.balance=300000; x.startYear=THIS_YEAR+1; x.growth=defaultChange('inflation',0); x.dist=${JSON.stringify(dist)}; state.people[0].inhIras=[x];`);
  return JSON.parse(J(`JSON.stringify(computeProjection().rows.map(r=>({k:r.k,w:r.inhRothWd,bal:r.inhIraByPerson[0][0].balance})))`));
}
let I = inhFresh({mode: 'none', pct: 4, startMode: 'now', start: 0});
let nz = I.filter(r => r.w > 0);
ok(nz.length === 1 && near(nz[0].w, 300000, 0.01), 'inherited Roth, None: everything in year 10 only (unchanged behaviour)');
const kArr = nz[0].k;
I = inhFresh({mode: 'steady', pct: 4, startMode: 'now', start: 0});
nz = I.filter(r => r.w > 0);
ok(nz.length === 10 && nz.every(r => near(r.w, 30000, 0.01)), 'inherited Roth, steady (0% growth): 10 equal payments of $30,000');
ok(nz[9].k === kArr && near(nz[9].bal, 0, 0.01), 'inherited Roth, steady: the last payment is the year-10 deadline and the account is empty');
I = inhFresh({mode: 'pct', pct: 20, startMode: 'now', start: 0});
nz = I.filter(r => r.w > 0);
ok(nz.length === 10 && near(nz[0].w, 60000, 0.01) && nz[9].k === kArr && near(nz[9].bal, 0, 0.01), 'inherited Roth, 20%: 20% of the balance a year from year 1, year 10 takes the rest');


// inherited Roth IRA with a custom start age: steady payments begin when the holder reaches it and still end at the year-10 deadline
{
  const age0 = J('Math.floor(currentAge(state.people[0]))');
  I = inhFresh({mode: 'steady', pct: 4, startMode: 'custom', start: age0 + 5});
  nz = I.filter(r => r.w > 0);
  ok(nz.length >= 2 && nz.length < 10 && nz.every(r => near(r.w, nz[0].w, 0.01)) && nz[nz.length - 1].k === kArr && near(nz[nz.length - 1].bal, 0, 0.01) && near(nz.reduce((a, r) => a + r.w, 0), 300000, 0.01),
    'inherited Roth, steady from a custom age: fewer, larger equal payments that still empty it at the deadline (' + nz.length + ' payments of $' + Math.round(nz[0] && nz[0].w) + ')');
  I = inhFresh({mode: 'pct', pct: 10, startMode: 'custom', start: age0 + 5});
  nz = I.filter(r => r.w > 0);
  ok(nz.length >= 2 && nz[nz.length - 1].k === kArr && near(nz[nz.length - 1].bal, 0, 0.01) && near(nz[0].w, 30000, 0.01), 'inherited Roth, 10% from a custom age: 10% of the balance from that age, year 10 takes the rest');
}
// an inherited item saved before the setting (no `dist`) behaves as None
{
  loadPlan(ctx, plan);
  S(`state.people.forEach(p=>{ p.inhIras=[]; }); const x=defaultInheritedIra(); x.kind='roth'; x.balance=300000; x.startYear=THIS_YEAR+1; x.growth=defaultChange('inflation',0); delete x.dist; state.people[0].inhIras=[x];`);
  const old = JSON.parse(J(`JSON.stringify(computeProjection().rows.map(r=>r.inhRothWd))`)).filter(w => w > 0);
  ok(old.length === 1 && near(old[0], 300000, 0.01), 'inherited Roth saved without dist: everything in year 10 (None)');
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
