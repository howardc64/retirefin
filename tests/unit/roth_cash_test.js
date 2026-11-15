// Roth cash income: the inherited Roth IRAs' 10-year-rule withdraw (row.inhRothWd) and the Roth IRA card's planned distribution (row.rothDist) are summed in ONE place,
// rothCashOf(row) / acct.rothCash in compute/projection.js. This checks the sum, that it reaches household cash income, and that the scenario really has both sources in the same years.
// Run: node tests/unit/roth_cash_test.js
process.env.PLANNER_ROOT = require('path').join(__dirname, '..', '..');
const {makeCtx, loadPlan, run} = require('../mc/mc_harness');
const fs = require('fs'), path = require('path');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const plan = JSON.parse(fs.readFileSync(path.join(process.env.PLANNER_ROOT, 'Samples', 'Couple_Heir.json'), 'utf8'));
const ctx = makeCtx();
const J = code => run(ctx, code);
const S = code => J('(()=>{' + code + '})()');
const rows = () => JSON.parse(J(`JSON.stringify(computeProjection().rows.map(r=>({rd:r.rothDist,ri:r.inhRothWd,rc:rothCashOf(r),cash:r.cashIncome})))`));

loadPlan(ctx, plan);
let R = rows();
ok(R.every(r => r.rc === 0), 'sample plan: no Roth cash income in any year');

loadPlan(ctx, plan);
S(`const [a,b]=state.people; a.roth.enabled=true; a.roth.balance=400000; a.roth.dist.mode='steady';
   b.roth.enabled=true; b.roth.balance=150000; b.roth.dist.mode='pct'; b.roth.dist.pct=8;
   const x=defaultInheritedIra(); x.kind='roth'; x.balance=300000; x.dist.mode='pct'; x.dist.pct=10; a.inhIras=[x];`);
R = rows();
ok(R.some(r => r.rd > 0 && r.ri > 0), 'scenario: some years have both a planned distribution and an inherited Roth withdraw');
ok(R.every(r => r.rc === r.rd + r.ri), 'rothCashOf(row) = inherited Roth withdraw + planned distribution, every year');
ok(R.every(r => r.cash >= r.rc - 1e-6), 'household cash income includes the Roth cash income, every year');
S(`state.people.forEach(p=>{ p.roth.dist.mode='none'; });`);
const R0 = rows();
ok(R0.every(r => r.rd === 0) && R0.some(r => r.ri > 0) && R0.every(r => r.rc === r.ri), 'with the distribution off, Roth cash income is just the inherited Roth withdraw');
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
