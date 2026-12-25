'use strict';
// Wage contributions, payroll tax, NY / NYC state tax and Stock options.   PLANNER_ROOT=. node tests/unit/payroll_ny_stock_test.js
const {makeCtx, run} = require('../mc/mc_harness');
const ctx = makeCtx(), J = c => run(ctx, c);
let bad = 0;
const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) bad++; };
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;
// NY worked example (joint, NY AGI $150,000, taxable income $133,950): $7,182.43; flat-rate effect at high income
ok('NY recapture example', near(J('nyTax(133950,150000,true)'), 7182.4275, 0.005));
ok('NY flat 5.9% at high NY AGI', near(J('nyTax(100000,300000,false)'), 5900, 0.01));
ok('NY no recapture at NY AGI 100k', near(J('nyTax(100000,100000,false)'), J('calcOrdTax(100000,NY_ORD_SGL)'), 0.01));
// payroll
const pr = JSON.parse(J('JSON.stringify(computePayrollTax([250000,0],"single",1))'));
ok('payroll SS+Medicare+Addl+FUTA', near(pr.ss, 11439) && near(pr.med, 3625) && near(pr.addlMedicare, 450) && near(pr.futa, 42));
// stock schedule (a grant saved in the old format, migrated): 1600 shares, 16 quarters from Q1 2025, release from Q1 2026 -> first release 5 installments
const s = JSON.parse(J('JSON.stringify(stockSchedule(migrateStockGrant({shares:1600,vestQ:1,vestY:2025,vestN:16,relQ:1,relY:2026}),new Date(2026,9,25)))'));
ok('first release = 5 installments', s[0].shares === 500 && s.reduce((a, r) => a + r.shares, 0) === 1600);
ok('earlier quarters of this tax year are not past', s.every(r => !r.past));
const s27 = JSON.parse(J('JSON.stringify(stockSchedule(migrateStockGrant({shares:1600,vestQ:1,vestY:2025,vestN:16,relQ:1,relY:2026}),new Date(2027,0,2)))'));
ok('earlier years are past', s27.filter(r => r.past).length === s27.filter(r => r.y < 2027).length && s27.some(r => r.past));
// tax-year ages and Social Security claim year
ok('age is the age on 12/31, whatever the birth month', J('currentAge({birthYear:THIS_YEAR-73,birthMonth:12})') === 73);
const mo = (bm, age) => J(`ssMonthsInYear({birthMonth:${bm},ss:{claimAge:67,started:false}},${age})`);
ok('SS claim year is prorated by birth month', mo(1,66) === 0 && mo(1,67) === 12 && mo(9,67) === 4 && mo(12,67) === 1 && mo(12,68) === 12);
// projection
J(`state=defaultState(); state.filingStatus='single'; state.living=60000;
 const a=state.people[0]; a.birthYear=THIS_YEAR-45; state.passing={p1:80,p2:80};
 a.wage.enabled=true;a.wage.amount=200000;a.wage.pretax=20000;a.wage.roth=6000;a.wage.ar=defaultAgeRange('now',0,'custom',60);
 a.ira.enabled=true;a.roth.enabled=true;
 const p1=defaultBrokeragePortfolio(900000); p1.basisPct=60; a.brokerage=[p1];`);
const r = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('pre-tax contribution reduces wage base', near(r.pretaxContribTotal, 20000) && near(r.grossWageTotal, 200000));
ok('payroll tax is an expense, wage is not reduced', near(r.wageTotal, 180000, 0.01) && r.payrollTax > 13000 && near(r.expPayroll, r.payrollTax, 0.01));
ok('Roth contribution is an expense', near(r.expRoth, 6000) && r.expTotal >= 66000);
ok('IRA / Roth balances grow by contributions', r.iraBalByPerson[0] > 20000 && r.rothBalByPerson[0] > 6000);
J(`state.people[0].roth.enabled=false`);
ok('contribution ignored while the Roth card is off', near(JSON.parse(J('JSON.stringify(computeProjection().rows[1])')).expRoth, 0));
J(`state.people[0].roth.enabled=true; state.stateTax={enabled:true,state:'NY'}`);
const ny = JSON.parse(J('JSON.stringify(computeProjection().rows[1])')).stateTax;
J(`state.stateTax={enabled:true,state:'NYC'}`);
const nyc = JSON.parse(J('JSON.stringify(computeProjection().rows[1])')).stateTax;
ok('NYC tax > NY tax > 0', ny > 5000 && nyc > ny * 1.3);
// stock options: wage vs capital gain
J(`state.stateTax={enabled:false,state:'CA'}; const g=defaultStockGrant(); g.shares=400;g.marketPrice=50;g.grantPrice=0;g.marketFuture=false;g.vestY=THIS_YEAR;g.vestQ=4;g.vestIv=[{p:1,n:4,r:25}];g.excY=THIS_YEAR;g.excQ=4;g.excIv=[{p:1,n:4}];
 state.people[0].stock={enabled:true,hidden:false,grants:[g]};`);
let r1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('stock gain counts as wage (checked)', near(r1.stockWageTotal, 20000, 0.5) && r1.stockLtcgTotal === 0);
J('state.people[0].stock.grants[0].wage=false');
r1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('stock gain as capital gain (unchecked)', r1.stockWageTotal === 0 && near(r1.stockLtcgTotal, 20000, 0.5) && r1.ltcg >= 20000);
J('state.people[0].stock.grants[0].vestY=2020; state.people[0].stock.grants[0].excY=2020');
ok('releases before today skipped', JSON.parse(J('JSON.stringify(computeProjection().rows.reduce((a,r)=>a+r.stockWageTotal+r.stockLtcgTotal,0))')) === 0);
// market price adjusted on single schedule entries
J('const s0=state.people[0].stock.grants[0]; s0.vestY=THIS_YEAR; s0.excY=THIS_YEAR; s0.wage=true');
J('const s1=state.people[0].stock.grants[0]; stockSchedule(s1).forEach(r=>{ if(r.y===THIS_YEAR+1) s1.marketAdj[r.qi]=80; })');
r1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('adjusted entry prices used by the projection', near(r1.stockWageTotal, 32000, 0.5));
ok('adjustments survive save / load', J('JSON.stringify(hydrateState(JSON.parse(JSON.stringify(state))).people[0].stock.grants[0].marketAdj)===JSON.stringify(state.people[0].stock.grants[0].marketAdj)'));
// save / load keeps grants and fills fields
J(`state=hydrateState(JSON.parse(JSON.stringify(Object.assign(defaultState(),{people:[Object.assign(defaultPerson(0),{stock:{enabled:true,hidden:false,grants:[{name:'x',shares:5}]}}),defaultPerson(1)]}))))`);
ok('hydrate fills grant fields', J('state.people[0].stock.grants[0].wage') === true && J('state.people[0].stock.grants[0].vestIv[0].n') === 16 && J('state.people[0].stock.grants[0].type') === 'rsu');
ok('income card order has stock after wage', J('normalizeIncomeOrder(["wage","ss"]).slice(0,3).join()') === 'wage,stock,ss');

// payroll tax is not deductible: income tax is computed on the wage after the pre-tax contribution, not on the wage after payroll tax
J(`state=defaultState(); state.filingStatus='single'; state.living=60000; state.stateTax={enabled:false,state:'CA'};
 state.people[0].birthYear=THIS_YEAR-45; state.passing={p1:80,p2:80};
 state.people[0].wage.enabled=true;state.people[0].wage.amount=200000;state.people[0].wage.pretax=20000;state.people[0].wage.ar=defaultAgeRange('now',0,'custom',60);
 state.people[0].ira.enabled=true; state.people[0].brokerage=[Object.assign(defaultBrokeragePortfolio(900000),{basisPct:60})];`);
const w1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('taxable wage = gross - pre-tax contribution (payroll tax not deducted)', near(w1.wageTaxableTotal, 180000) && near(w1.wageTotal, 180000, 0.01) && w1.expTotal >= 60000 + w1.payrollTax - 0.01);
ok('income tax base includes the whole taxable wage', w1.nonSSOrdinary >= 180000 - 0.01);
// California SDI 1.3% of all wages
const ca = JSON.parse(J('JSON.stringify(computePayrollTax([250000,0],"single",1,{enabled:true,state:"CA"}))'));
ok('CA SDI 1.3% on all wages', near(ca.caSdi, 3250) && near(ca.total, 11439 + 3625 + 450 + 42 + 3250));
// Washington PFML (employee 71.43% of 1.13%, to the SS base) + WA Cares 0.58% (no cap); exemption removes WA Cares
const wa = JSON.parse(J('JSON.stringify(computePayrollTax([250000,0],"single",1,{enabled:true,state:"WA"}))'));
ok('WA PFML to SS base + WA Cares on all wages', near(wa.waPfml, 0.0113 * 0.7143 * 184500, 0.01) && near(wa.waCares, 1450, 0.01));
const wx = JSON.parse(J('JSON.stringify(computePayrollTax([250000,0],"single",1,{enabled:true,state:"WA",waLtcExempt:true}))'));
ok('WA Cares exemption', wx.waCares === 0 && near(wx.waPfml, wa.waPfml, 0.01));
const off = JSON.parse(J('JSON.stringify(computePayrollTax([250000,0],"single",1,{enabled:false,state:"CA"}))'));
ok('no state payroll tax while State income tax is off', off.stateTotal === 0);
// stock: market price in future $ is a fixed nominal price
ok('stockGain today\'s $ default', near(J('stockGain({shares:100,market:50,grant:0},1.5)'), 5000));
ok('stockGain future $ divides by price level', near(J('stockGain({shares:100,market:50,grant:0,marketFuture:true},1.25)'), 4000));
ok('new grant defaults to future $', J('defaultStockGrant(1).marketFuture') === true);

// ── grant types, interval schedules, migration, basis ──
const SCH = (g, extra) => JSON.parse(J(`(()=>{const g=Object.assign(defaultStockGrant(),${g});const s=stockSchedule(g,new Date(2000,0,1));return JSON.stringify({rows:s.map(r=>[r.y,r.q,Math.round(r.shares*100)/100,Math.round(r.vestedTotal*100)/100,Math.round(r.exercisedTotal*100)/100]),un:Math.round(s.unexercised*100)/100})})()`));
// 1-year cliff (1 vest after 4 quarters), then 12 quarterly vests; exercise once a year, 3 times, starting a year after the grant
let sc = SCH(`{shares:1000,vestQ:1,vestY:2030,vestIv:[{p:4,n:1,r:10},{p:1,n:12,r:7.5}],excQ:1,excY:2030,excIv:[{p:4,n:3}]}`);
ok('cliff: first exercise 4 quarters after start delivers the cliff vest (10%)', sc.rows[0][0] === 2031 && sc.rows[0][1] === 1 && sc.rows[0][2] === 100 && sc.rows[0][3] === 100);
ok('yearly exercise 2 = 4 quarterly vests', sc.rows[1][0] === 2032 && sc.rows[1][2] === 300 && sc.rows[1][4] === 400);
ok('exercise 3 takes the next 4; the rest never exercised', sc.rows.length === 3 && sc.rows[2][4] === 700 && sc.un === 300);
// the same quarter twice (period never below 1) and an exercise before anything vests
sc = SCH(`{shares:100,vestQ:1,vestY:2030,vestIv:[{p:1,n:4,r:25}],excQ:1,excY:2030,excIv:[{p:1,n:6}]}`);
ok('exercises from the first vest on, extra exercises with nothing new are dropped', sc.rows.length === 4 && sc.rows.every(r => r[2] === 25) && sc.un === 0);
// intervals: periods stack from the last event of the previous interval
ok('stockEventIndexes stacks intervals', J('stockEventIndexes(1,2030,[{p:4,n:1},{p:2,n:2}]).map(i=>i-2030*4).join()') === '4,6,8');
// types
ok('RSU value = market price', near(J('stockGain({type:"rsu",shares:100,market:50,grant:20},1)'), 5000));
ok('SAR value = market − grant price', near(J('stockGain({type:"sar",shares:100,market:50,grant:20},1)'), 3000));
ok('SAR underwater is worth 0', J('stockGain({type:"sar",shares:100,market:10,grant:20},1)') === 0);
ok('RSU basis = grant price (nominal, deflated)', near(J('stockBasis({type:"rsu",shares:100,market:50,grant:20},1.25)'), 1600) && J('stockBasis({type:"sar",shares:100,market:50,grant:20},1)') === 0);
ok('a rel without a type is a SAR (old behaviour)', near(J('stockGain({shares:100,market:50,grant:20},1)'), 3000));
// RSU through the projection: wage = whole value; capital gain = value − basis, the basis is cash
J(`state=defaultState(); state.filingStatus='single'; state.stateTax={enabled:false,state:'CA'}; state.inflation=0;
 const g2=defaultStockGrant(); g2.type='rsu'; g2.shares=400;g2.marketPrice=50;g2.grantPrice=10;g2.marketFuture=false;
 g2.vestY=THIS_YEAR;g2.vestQ=4;g2.vestIv=[{p:1,n:4,r:25}];g2.excY=THIS_YEAR;g2.excQ=4;g2.excIv=[{p:1,n:4}];
 state.people[0].stock={enabled:true,hidden:false,grants:[g2]};`);
let q1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('RSU wage = shares × market price (grant price not subtracted)', near(q1.stockWageTotal, 20000, 0.5) && q1.stockLtcgTotal === 0);
J('state.people[0].stock.grants[0].wage=false');
q1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('RSU as capital gain: taxable = value − basis', q1.stockWageTotal === 0 && near(q1.stockLtcgTotal, 16000, 0.5));
J('state.people[0].stock.grants[0].type="sar"');
q1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('SAR as capital gain: gain = market − grant', near(q1.stockLtcgTotal, 16000, 0.5));
J('state.people[0].stock.grants[0].type="sar"; state.people[0].stock.grants[0].wage=true');
q1 = JSON.parse(J('JSON.stringify(computeProjection().rows[1])'));
ok('SAR as wage: market − grant', near(q1.stockWageTotal, 16000, 0.5));
// migration of a grant saved before the interval schedules: the same dates
const mg = JSON.parse(J(`JSON.stringify(migrateStockGrant({name:'old',shares:160,grantPrice:1,marketPrice:5,vestQ:2,vestY:2030,vestN:16,relQ:3,relY:2031,wage:true,showAll:false}))`));
ok('migration → sar, today\'s $, one 1-quarter interval each', mg.type === 'sar' && mg.marketFuture === false && mg.vestIv.length === 1 && mg.vestIv[0].p === 1 && mg.vestIv[0].n === 16 && mg.vestN === undefined && mg.relQ === undefined);
const oldRel = JSON.parse(J(`(()=>{ // the old rules, written out: installment j at the end of quarter v0+j; first release catches up, then one a quarter
  const v0=2030*4+1,r0=2031*4+2,n=16,per=10,out=[];const last=Math.max(v0+n-1,r0);
  out.push([r0,per*Math.max(0,Math.min(n,r0-v0+1))]);for(let q=r0+1;q<=last;q++)if(q>=v0&&q<v0+n)out.push([q,per]);return JSON.stringify(out)})()`));
const newRel = JSON.parse(J(`(()=>{const g=migrateStockGrant({shares:160,vestQ:2,vestY:2030,vestN:16,relQ:3,relY:2031});return JSON.stringify(stockSchedule(g,new Date(2000,0,1)).map(r=>[r.qi,r.shares]))})()`));
ok('migrated schedule has the old dates and shares', JSON.stringify(oldRel) === JSON.stringify(newRel) && newRel.length > 5);
const hy = JSON.parse(J(`JSON.stringify(hydrateState(JSON.parse(JSON.stringify(Object.assign(defaultState(),{people:[Object.assign(defaultPerson(0),{stock:{enabled:true,hidden:false,grants:[{name:'old',shares:8,vestQ:1,vestY:2030,vestN:8,relQ:1,relY:2030}]}}),defaultPerson(1)]})))).people[0].stock.grants[0])`));
ok('hydrate migrates an old grant', hy.type === 'sar' && hy.marketFuture === false && hy.vestIv[0].n === 8 && hy.excIv.length === 1);
// vest rate (% of the grant per vest): unequal rates, a total over 100 % is capped, under 100 % leaves shares unvested
sc = SCH(`{shares:200,vestQ:1,vestY:2030,vestIv:[{p:1,n:1,r:50},{p:1,n:2,r:20}],excQ:1,excY:2030,excIv:[{p:1,n:4}]}`);
ok('unequal vest rates', sc.rows.length === 3 && sc.rows[0][2] === 100 && sc.rows[1][2] === 40 && sc.rows[2][4] === 180 && sc.un === 0);
sc = SCH(`{shares:200,vestQ:1,vestY:2030,vestIv:[{p:1,n:3,r:50}],excQ:1,excY:2030,excIv:[{p:1,n:4}]}`);
ok('rates over 100% are capped at the grant', sc.rows[sc.rows.length - 1][4] === 200 && sc.rows.length === 2);
ok('stockSchedule reports the rate total', J('stockSchedule(Object.assign(defaultStockGrant(),{shares:10}),new Date()).ratePct') === 100);
const fmt = JSON.parse(J(`JSON.stringify(migrateStockGrant({shares:8,vestQ:1,vestY:2030,vestIv:[{p:4,n:1},{p:1,n:3}],excQ:1,excY:2030,excIv:[{p:1,n:2}],type:'rsu',marketFuture:true}).vestIv)`));
ok('intervals saved without a rate get equal installments', fmt.length === 2 && fmt.every(iv => iv.r === 25));
ok('migrated old grant has rate 100/n', J('migrateStockGrant({shares:8,vestQ:1,vestY:2030,vestN:8}).vestIv[0].r') === 12.5);
ok('new vest interval default 6.25 x 16', J('defaultStockGrant().vestIv[0].r') === 6.25);
// exercise on the vest schedule
sc = SCH(`{shares:100,vestQ:1,vestY:2030,vestIv:[{p:4,n:1,r:40},{p:2,n:2,r:30}],excSame:true,excQ:1,excY:2000,excIv:[{p:1,n:1}]}`);
ok('excSame: one exercise per vest, same dates and shares', sc.rows.length === 3 && sc.rows.map(r => r[2]).join() === '40,30,30' && sc.rows[0][0] === 2031 && sc.rows[1][1] === 3 && sc.un === 0);
console.log(bad ? bad + ' FAILED' : 'all passed');
process.exit(bad ? 1 : 0);
