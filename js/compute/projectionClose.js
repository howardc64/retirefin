'use strict';
// projectionClose
// PROJECTION YEAR (3/3) — tax result, excess / marginal, portfolio end, closing the books, the row.
// Part of the projection engine (split out of the former single compute/projection.js; load order in index.html: projectionCore, projectionSims, projectionYear, projectionTax, projectionClose, projection).

// The year's tax result, the guardrail decision for next year and the SCGL carry-forward.
function projYearTaxResult(c, k, m, carry, income, taxInp, solved) {
  const {G, lastRowK} = c;
  const {totalSS, pension, rental, rentalDep, annuity, annuityTE} = income;
  const {wageTotal, gUsed, gDisc} = taxInp;
  const {wf, tx, expTotal} = solved;
  // Guardrail decision for NEXT year. Portfolio-funded spending = all expenses (living, LTC, IRMAA, AUM fee, tax) less income that does not come out of the
  // portfolios (wages, Social Security, pension, rental, annuity); tax-exempt interest and IRA / Roth / portfolio distributions are portfolio money. It is
  // independent of which account paid, so it is not distorted by planned withdraws or Roth conversions.
  let guard = null;
  if (G) {
    const nonPf = wageTotal + income.stockLtcg + income.stockBasisCash + totalSS + pension + rental + rentalDep + annuity + annuityTE;
    const draw = Math.max(0, expTotal - (G.excludeLtc ? m.expLtc : 0) - nonPf);
    const wr = m.gBal0 > 0 ? draw / m.gBal0 : draw > 0 ? Infinity : 0,
      band = Math.max(0, Number(G.band) || 0) / 100;
    if (carry.gIwr == null && wageTotal < 0.5 && draw > 0 && isFinite(wr)) carry.gIwr = wr; // the first year without wages that draws on the portfolios sets the baseline
    let move = 0;
    if (carry.gIwr != null && k + 1 <= lastRowK - Math.max(0, Math.round(Number(G.sunsetYears) || 0))) {
      if (wr > carry.gIwr * (1 + band)) {
        carry.gMult = Math.max(0, carry.gMult * (1 - Math.max(0, Number(G.cutPct) || 0) / 100));
        move = -1;
        carry.gCutYears++;
      } else if (G.prosperity && wr < carry.gIwr * (1 - band) && carry.gMult < 1) {
        carry.gMult = Math.min(1, carry.gMult * (1 + Math.max(0, Number(G.raisePct) || 0) / 100));
        move = 1;
      }
    }
    // tripwire: the invested balance at the start of next year below which that year's rate (at this year's spending) passes the cut line
    guard = {
      mult: gUsed,
      nextMult: carry.gMult,
      wr,
      iwr: carry.gIwr,
      bandPct: band * 100,
      draw,
      bal0: m.gBal0,
      move,
      cutAmt: gDisc * (1 - gUsed),
      tripwire: carry.gIwr != null ? draw / (carry.gIwr * (1 + band)) : null,
      cutYears: carry.gCutYears
    };
  }
  const {
    scglUsed,
    ltcg,
    qualIncome,
    qualTaxable,
    qdivT,
    ltcgT,
    qualTax,
    taxableSS,
    provisional,
    ordIncome,
    agi,
    incomeTax,
    niiIncome,
    niit,
    totalTax,
    stateTax,
    agiFloor,
    itemized,
    usedItemized,
    ded,
    seniorDed,
    ordTI,
    ordTax
  } = tx;
  const ltcgGross = wf.ltcgGross;
  carry.scglRemaining = Math.max(0, carry.scglRemaining - scglUsed);
  return {
    guard,
    scglUsed,
    ltcg,
    qualIncome,
    qualTaxable,
    qdivT,
    ltcgT,
    qualTax,
    taxableSS,
    provisional,
    ordIncome,
    agi,
    incomeTax,
    niiIncome,
    niit,
    totalTax,
    stateTax,
    agiFloor,
    itemized,
    usedItemized,
    ded,
    seniorDed,
    ordTI,
    ordTax,
    ltcgGross
  };
}

// Excess income reinvested, LTCG by person, and the marginal rates.
function projYearExcessAndMarginal(c, m, income, pools, taxInp, resales, solved, taxRes) {
  const {people} = c;
  const {totalSS} = income;
  const {teIncome, pfx} = pools;
  const {qdiv, filing, ssThresholdFactor, seniorOf, ordBrk, qBrk} = taxInp;
  const {reSales} = resales;
  const {wf, nonSSOrdinary, expTotal} = solved;
  const {scglUsed, ltcg, qualTax, incomeTax, ded, ltcgGross} = taxRes;
  // Excess income: household cash income left after ALL expenses (living, LTC, IRMAA, AUM fee and this year's tax) are paid.
  // It is only positive when income alone covered every expense, so no dividends were used and no shares sold that year.
  // It is reinvested at year-end into the live, in-range portfolios with \"Reinvest excess income\" checked, shared pro rata to
  // start-of-year balance. With no such portfolio the excess simply leaves the model (as before this option existed).
  const excessIncome = Math.max(0, m.cashIncome - expTotal);
  const reinvPf = [];
  pfx.forEach(list =>
    list.forEach(x => {
      if (x && x.active && x.reinvest) reinvPf.push(x);
    })
  );
  const reinvBase = reinvPf.reduce((a, x) => a + x.bal, 0);
  if (excessIncome > 0 && reinvBase > 0)
    reinvPf.forEach(x => {
      x.excessIn = (excessIncome * x.bal) / reinvBase;
    });
  const excessReinvested = reinvBase > 0 ? excessIncome : 0;
  // Per-person gross LTCG, then prorate the SCGL shield across people/portfolios so the per-person breakdown
  // (used by the income chart's tooltip) still sums to the net total above.
  const ltcgByPersonGross = people.map((p, i) => {
    let t = 0;
    pfx[i].forEach(x => {
      if (x) t += x.ltcg;
    });
    reSales.forEach(x => {
      if (x.i === i) t += x.gain;
    });
    wf.reShort.forEach(x => {
      if (x.i === i) t += x.gain;
    });
    t += income.stockLtcgByPerson[i] || 0; // stock-option gains taxed as capital gains
    return t;
  });
  const shieldFrac = ltcgGross > 0 ? scglUsed / ltcgGross : 0;
  const ltcgByPerson = ltcgByPersonGross.map(v => v * (1 - shieldFrac));
  const {sst, marginalRate, sstOrdTI, sstTaxNoSS, mProv, mTSS, mTI, mQT, mTax, sstQT} = computeSSTAndMarginal(
    nonSSOrdinary,
    totalSS,
    filing,
    qdiv,
    ltcg,
    ded,
    ordBrk,
    qBrk,
    incomeTax,
    ssThresholdFactor,
    seniorOf,
    teIncome
  );

  // Split of the marginal rate: the part from the ordinary brackets (incl. the SS torpedo) and the part from ordinary income pushing qualified income into a higher tier.
  const marginalQual = Math.max(0, (calcQualTax(mTI, mQT, qBrk) - qualTax) / 100),
    marginalOrd = marginalRate - marginalQual;
  return {
    excessIncome,
    excessReinvested,
    ltcgByPerson,
    sst,
    marginalRate,
    sstOrdTI,
    sstTaxNoSS,
    mProv,
    mTSS,
    mTI,
    mQT,
    mTax,
    sstQT,
    marginalQual,
    marginalOrd
  };
}

// End-of-year portfolio entries and the cost-basis bookkeeping.
function projYearPortfolioEnd(c, pfv, resales, solved) {
  const {people, pfState} = c;
  const {pfBalNow} = pfv;
  const {reSales, reGainTotal} = resales;
  const {reSaleTax} = solved;
  // Brokerage portfolio asset value (today's $), including the IDGT flag so charts can split them.
  const portfoliosByPerson = people.map((p, i) =>
    (p.brokerage || []).map((b, bi) => {
      const st = pfState[i][bi],
        bal = pfBalNow[i][bi],
        tracked = !!st.tracked && bal > 0;
      return {
        id: b.id,
        name: (b.name && b.name.trim()) || 'Portfolio ' + (bi + 1),
        balance: bal,
        idgt: !!b.idgt,
        aum: !!b.aum,
        payExp: !!b.payExp,
        feeDrag: 0,
        ltcg: 0,
        // Cost-basis tracking (spec §4.6, cost basis) — start-of-year values, after any step-up this year.
        tracked,
        basis: tracked ? st.basis : null,
        unrealizedGain: tracked ? Math.max(0, bal - st.basis) : null,
        steppedUp: tracked && !!st.steppedNow,
        swapAmt: tracked ? st.swapAmt || 0 : 0,
        reSaleIn: st.saleIn || [], // properties sold into this portfolio (value after the sale tax, and its basis), received at the start of this year
        divUsed: 0,
        divReinvested: 0,
        sold: 0,
        withdrawn: 0,
        excessReinvested: 0,
        taxExempt: 0,
        reinvest: !!b.reinvest // expense waterfall (filled in the roll-forward below): dividends used, dividends reinvested, shares sold
      };
    })
  );
  pfState.forEach(list =>
    list.forEach(t => {
      t.saleIn = [];
    })
  ); // consumed above; sales made at the end of this year are added below and show up next year
  // Share the sale tax across this year's sales by gain, and set what each forwards: value after tax (step 3).
  reSales.forEach(x => {
    x.tax = reGainTotal > 0 ? (reSaleTax * x.gain) / reGainTotal : 0;
    x.net = x.valEnd - x.tax;
  });
  return {portfoliosByPerson};
}

// Embedded gains, short-fall property sales, real estate balances and the sales' tax: closes the year's books.
function projYearCloseBooks(c, k, m, head, pfv, pools, resales, solved, taxRes, pfEnd) {
  const {inflation, married, people, pfState, reState} = c;
  const {alive} = head;
  const {pfBalNow} = pfv;
  const {pfx} = pools;
  const {reSales, reGainTotal, reGainNiitExcl} = resales;
  const {taxOn, rothConvTotal, wf, tx} = solved;
  const {ltcgGross} = taxRes;
  const {portfoliosByPerson} = pfEnd;
  // Household embedded (unrealized) gain across tracked portfolios, split by whether basis steps up at death.
  m.embeddedGain = 0;
  m.embeddedGainIdgt = 0;
  portfoliosByPerson.forEach(list =>
    list.forEach(e => {
      if (e.tracked) {
        if (e.idgt) m.embeddedGainIdgt += e.unrealizedGain;
        else m.embeddedGain += e.unrealizedGain;
      }
    })
  );

  // Roll each brokerage balance forward one year: growth − (dividends used for expenses + shares sold), from the
  // household waterfall above. Basis (average-cost method): sales remove basis in proportion to cost share
  // (1 − gain fraction); dividends not needed for expenses are reinvested (already-taxed income, adds basis);
  // and because everything is in today's $ while basis is a fixed nominal amount, basis erodes by inflation.
  // Growth is total return, so dividends used vs. shares sold move the balance identically; only basis and
  // realized gain differ.
  people.forEach((p, i) =>
    (p.brokerage || []).forEach((b, bi) => {
      const st = pfState[i][bi],
        bal = pfBalNow[i][bi],
        x = pfx[i][bi];
      if (st.dead || !(bal > 0) || !x) {
        st.bal = 0;
        st.basis = 0;
        return;
      }
      st.bal = Math.max(0, x.avail - x.divUsed - x.sold - x.wd - x.te + x.excessIn); // tax-exempt income is paid out to the household   // excess income is added at year-end, like the sales come out
      const reinvested = Math.max(0, x.odiv - x.divUsed);
      // Reinvested dividends and reinvested excess income are after-tax money put in, so both add cost basis.
      if (st.tracked)
        st.basis = clamp((st.basis - (x.sold + x.wd) * (1 - x.f) + reinvested + x.excessIn) / (1 + infAt(k, inflation)), 0, st.bal);
      const entry = portfoliosByPerson[i][bi];
      entry.feeDrag = x.feeD;
      entry.growthPct = x.g * 100;
      entry.divUsed = x.divUsed;
      entry.divReinvested = reinvested;
      entry.sold = x.sold;
      entry.withdrawn = x.wd;
      entry.excessReinvested = x.excessIn;
      entry.taxExempt = x.te;
      entry.ltcg = x.ltcg;
      entry.cgd = x.cgd || 0; // the exact (pre-SCGL) gain realized and taxed this year (cgd = the distributed part of it)
      // Net growth after expenses paid from this portfolio (dividends used + shares sold) — actual balance change.
      entry.netGrowthPct = (st.bal / bal - 1) * 100;
    })
  );

  // Properties sold at the start of this year to cover the shortfall: show them in the asset chart's sale line, and share the tax their gain added
  // (this year's tax with the gain minus without it, informational) across them by gain.
  const shortGainTotal = wf.reShortGain;
  let shortTax = 0;
  if (shortGainTotal > 0) {
    const u = taxOn(ltcgGross - shortGainTotal, rothConvTotal, wf.expFromIra, reGainTotal, reGainNiitExcl);
    shortTax = Math.max(0, tx.totalTax + tx.stateTax - (u.totalTax + u.stateTax));
  }
  const reShortSales = wf.reShort.map(x =>
    Object.assign({}, x, {
      valEnd: x.value,
      basEnd: x.basis,
      tax: shortGainTotal > 0 ? (shortTax * x.gain) / shortGainTotal : 0,
      net: x.excess,
      atStart: true,
      shortfall: true
    })
  );
  // Real estate, start-of-year values (today's $) for the asset chart, then roll each property forward one year.
  const realEstateByPerson = people.map((p, i) =>
    (p.realEstate || []).map((r, ri) => {
      const st = reState[i][ri],
        on = !!r && r.enabled !== false;
      st.steppedNow = false;
      if (on) {
        const spouseAlive = married && people.length === 2 && alive[1 - i];
        if (!alive[i] && !(r.bene && spouseAlive)) st.dead = true;
        const jointSpouseGone = !!r.bene && married && people.length === 2 && alive[i] && !alive[1 - i]; // jointly owned: steps up at the spouse's passing too
        if ((!alive[i] || jointSpouseGone) && !st.dead && !st.stepped) {
          st.stepped = true;
          st.basis = st.bal;
          st.steppedNow = true;
        }
      }
      const bal = on && !st.dead ? st.bal : 0;
      return {
        id: r.id,
        name: (r.name && r.name.trim()) || 'Property ' + (ri + 1),
        balance: bal,
        basis: bal > 0 ? Math.min(st.basis, bal) : 0,
        unrealizedGain: bal > 0 ? Math.max(0, bal - st.basis) : 0,
        steppedUp: bal > 0 && st.steppedNow,
        growthPct: realGrowth(r.growth, inflation) * 100,
        sale: reSales.find(x => x.i === i && x.ri === ri) || reShortSales.find(x => x.i === i && x.ri === ri) || null
      }; // sold at the end of THIS year: {valEnd, basEnd, gain, tax, net, to}
    })
  );
  people.forEach((p, i) =>
    (p.realEstate || []).forEach((r, ri) => {
      const st = reState[i][ri],
        e = realEstateByPerson[i][ri];
      if (!(e.balance > 0)) {
        st.bal = 0;
        st.basis = 0;
        return;
      }
      st.bal = e.balance * (1 + gk(realGrowth(r.growth, inflation), 're:' + r.id, k, r.growth));
      st.basis = clamp(st.basis / (1 + infAt(k, inflation)), 0, st.bal);
    })
  );
  // Property sales made at the end of this year (step 3): the value after the sale tax, at a 100% basis, joins the designated portfolio (added after that
  // portfolio's own roll-forward above, so it is in the balance from the start of next year); the property is gone.
  // A property sold to cover a shortfall (start of the year): the part of the proceeds the shortfall did not use joins the designated portfolio.
  reShortSales.forEach(x => {
    const st = reState[x.i][x.ri];
    if (x.ti != null && x.excess > 0.005) {
      const T = pfState[x.ti][x.bi];
      T.bal += x.excess;
      T.basis += x.excess;
      T.saleIn = (T.saleIn || []).concat([{name: x.name, value: x.excess, basis: x.excess, gain: x.gain, tax: x.tax}]);
    }
    st.sold = true;
    st.dead = true;
    st.bal = 0;
    st.basis = 0;
  });
  reSales.forEach(x => {
    const st = reState[x.i][x.ri],
      T = pfState[x.ti][x.bi];
    T.bal += x.net;
    T.basis += x.net;
    T.saleIn = (T.saleIn || []).concat([{name: x.name, value: x.net, basis: x.net, gain: x.gain, tax: x.tax}]);
    st.sold = true;
    st.dead = true;
    st.bal = 0;
    st.basis = 0;
  });
  return {shortGainTotal, realEstateByPerson};
}

// The year's output row (every value the charts, exports and measures read).
function projYearRow(c, k, m, carry, head, acct, income, aumG, pools, taxInp, resales, solved, taxRes, excess, pfEnd, closing) {
  const {idxP0, inhSim, iraBal, iraSim, people, rothBal, rows} = c;
  const iraBalByPerson = people.map((p, i) => (iraBal[i][k] != null ? iraBal[i][k] : 0));
  const rothBalByPerson = people.map((p, i) => (rothBal[i][k] != null ? rothBal[i][k] : 0));
  return {
    k,
    age0: idxP0 != null ? head.ages[idxP0] : head.ages[0],
    ages: head.ages,
    alive: head.alive,
    filing: taxInp.filing,
    wageByPerson: income.wageByPerson,
    wageTotal: taxInp.wageTotal,
    wageTaxableTotal: taxInp.wageTaxableTotal,
    grossWageByPerson: income.grossWageByPerson,
    grossWageTotal: income.grossWageByPerson.reduce((a, b) => a + b, 0),
    pretaxContribByPerson: income.pretaxByPerson,
    pretaxContribTotal: income.pretaxByPerson.reduce((a, b) => a + b, 0),
    rothContribByPerson: income.rothContribByPerson,
    rothContribTotal: income.rothContribByPerson.reduce((a, b) => a + b, 0),
    stockWageByPerson: income.stockWageByPerson,
    stockWageTotal: income.stockWageByPerson.reduce((a, b) => a + b, 0),
    stockLtcgByPerson: income.stockLtcgByPerson,
    stockLtcgTotal: income.stockLtcg,
    stockSharesByPerson: income.stockSharesByPerson,
    stockSharesTotal: income.stockSharesByPerson.reduce((a, b) => a + b, 0),
    stockBasisCashTotal: income.stockBasisCash,
    payrollBaseByPerson: income.payrollBaseByPerson,
    payrollTax: income.payroll.total,
    payrollTaxByPerson: income.payroll.byPerson,
    payrollSS: income.payroll.ss,
    payrollMedicare: income.payroll.med,
    payrollFica: income.payroll.fica,
    payrollAddlMedicare: income.payroll.addlMedicare,
    payrollFuta: income.payroll.futa,
    payrollState: income.payroll.stateTotal,
    payrollCaSdi: income.payroll.caSdi,
    payrollWaPfml: income.payroll.waPfml,
    payrollWaCares: income.payroll.waCares,
    ssByPerson: income.ssByPerson,
    totalSS: income.totalSS,
    pension: income.pension,
    rental: income.rental,
    pensionByPerson: income.pensionByPerson,
    rentalByPerson: income.rentalByPerson,
    rentalDep: income.rentalDep,
    rentalDepByPerson: income.rentalDepByPerson,
    teIncome: pools.teIncome,
    teByPerson: pools.teByPerson,
    annuity: income.annuity,
    annuityTE: income.annuityTE,
    annuityByPerson: income.annuityByPerson,
    annuityTEByPerson: income.annuityTEByPerson,
    annuitiesByPerson: income.annuitiesByPerson,
    annuityBalance: income.annuityBalance,
    odiv: taxInp.odiv,
    qdiv: taxInp.qdiv,
    odivNQ: taxInp.odivNQ,
    ltcg: taxRes.ltcg,
    ltcgGross: taxRes.ltcgGross,
    reSaleGain: resales.reGainTotal + closing.shortGainTotal,
    reSaleTax: solved.reSaleTax,
    scglUsed: taxRes.scglUsed,
    scglRemaining: carry.scglRemaining,
    odivByPerson: taxInp.odivByPerson,
    qdivByPerson: taxInp.qdivByPerson,
    odivNQByPerson: taxInp.odivNQByPerson,
    ltcgByPerson: excess.ltcgByPerson,
    ftcByPerson: taxInp.ftcByPerson,
    foreignTaxCredit: taxInp.foreignTaxCredit,
    qlacByPerson: acct.qlacByPerson,
    qlacTotal: acct.qlacByPerson.reduce((a, b) => a + b, 0),
    inhIraWdByPerson: acct.inhIraWdByPerson,
    inhIraWd: acct.inhIraWd,
    inhRothWdByPerson: acct.inhRothWdByPerson,
    inhRothWd: acct.inhRothWd,
    rothDistByPerson: acct.rothDistByPerson,
    rothDist: acct.rothDist,
    inhIraByPerson: inhSim.map(l => l.map(sm => ({balance: sm.live ? sm.eoy : 0, live: sm.live, wd: sm.wd, qlac: sm.qlac || 0, kind: sm.kind, name: sm.name}))),
    iraByPerson: taxInp.iraByPerson,
    iraTotal: taxInp.iraTotal,
    iraExpByPerson: solved.iraExpByPerson,
    iraExpTotal: solved.iraExpTotal,
    rothExpByPerson: solved.rothExpByPerson,
    rothExpTotal: solved.rothExpTotal,
    iraBalByPerson,
    rothConvByPerson: solved.rothConvByPerson,
    convMainByPerson: solved.convMainByPerson.slice(),
    rothConvTotal: solved.rothConvTotal,
    rothWdOnlyByPerson: solved.rothConvByPerson.map((v, i) => Math.max(0, v - (solved.rothInByPerson[i] || 0))),
    rothInByPerson: solved.rothInByPerson,
    rothInTotal: solved.rothInByPerson.reduce((a, b) => a + b, 0),
    convCashTotal: m.convCash,
    rothBalByPerson,
    portfoliosByPerson: pfEnd.portfoliosByPerson,
    realEstateByPerson: closing.realEstateByPerson,
    embeddedGain: m.embeddedGain,
    embeddedGainIdgt: m.embeddedGainIdgt,
    nonSSOrdinary: solved.nonSSOrdinary,
    taxableSS: taxRes.taxableSS,
    provisional: taxRes.provisional,
    ordIncome: taxRes.ordIncome,
    std: taxRes.ded,
    seniorDeduction: taxRes.seniorDed,
    seniorEligible: taxInp.seniorN,
    stdDeduction: taxInp.std,
    age65Eligible: taxInp.age65N,
    ltcStarted: m.ltcStarted,
    ltcCostByPerson: taxInp.ltcCostByPerson,
    noConvOrdTI: solved.noConvOrdTI,
    noConvItemized: solved.noConvItemized,
    convTriggerStartedByPerson: iraSim.map(s => s.startedK === k),
    agiFloor: taxRes.agiFloor,
    itemized: taxRes.itemized,
    usedItemized: taxRes.usedItemized,
    ordTI: taxRes.ordTI,
    ordTax: taxRes.ordTax,
    qualIncome: taxRes.qualIncome,
    qualTaxable: taxRes.qualTaxable,
    qdivT: taxRes.qdivT,
    ltcgT: taxRes.ltcgT,
    qualTax: taxRes.qualTax,
    sst: excess.sst,
    marginalRate: excess.marginalRate,
    marginalOrd: excess.marginalOrd,
    marginalQual: excess.marginalQual,
    sstOrdTI: excess.sstOrdTI,
    sstTaxNoSS: excess.sstTaxNoSS,
    mProv: excess.mProv,
    mTSS: excess.mTSS,
    mTI: excess.mTI,
    mQT: excess.mQT,
    mTax: excess.mTax,
    sstQT: excess.sstQT,
    niiIncome: taxRes.niiIncome,
    niit: taxRes.niit,
    rentalNII: income.rentalNII,
    reNiitExcl: resales.reGainNiitExcl + solved.wf.reShortNiitExcl,
    irmaaSurcharge: aumG.irmaaSurcharge,
    ...(taxRes.guard ? {guard: taxRes.guard} : {}),
    ...(taxInp.expMed ? {expMed: taxInp.expMed} : {}),
    expLiving: taxInp.expLiving,
    expLtc: m.expLtc,
    expIrmaa: taxInp.expIrmaa,
    expAum: taxInp.expAum,
    expRoth: taxInp.expRoth,
    expPayroll: taxInp.expPayroll,
    aumBalance: aumG.aumBalance,
    aumBalPf: aumG.aumBalPf,
    aumBalIra: aumG.aumBalIra,
    aumBalRoth: aumG.aumBalRoth,
    aumBalInh: aumG.aumBalInh,
    aumFee: aumG.aumFee,
    expTax: solved.expTax,
    expTaxFed: solved.expTaxFed,
    expTaxState: solved.expTaxState,
    expTotal: solved.expTotal,
    expFromIncome: solved.expFromIncome,
    expFromDiv: solved.expFromDiv,
    expFromSales: solved.expFromSales,
    expFromIra: solved.expFromIra,
    expFromRoth: solved.expFromRoth,
    expFromRe: solved.expFromRe,
    expUnfunded: solved.expUnfunded,
    cashIncome: m.cashIncome,
    brokerageWd: solved.wf.wdCash,
    brokerageWdByPerson: people.map((p, i) => pools.wdList.reduce((a, e) => a + (e.i === i ? e.amt : 0), 0)),
    excessIncome: excess.excessIncome,
    excessReinvested: excess.excessReinvested,
    taxIters: solved.taxIters,
    taxConverged: solved.taxConverged,
    convTrials: m.convTrials,
    totalTax: taxRes.totalTax,
    stateTax: taxRes.stateTax,
    stateCode: taxInp.stCode,
    agi: taxRes.agi,
    magi: taxRes.agi + pools.teIncome
  };
}
