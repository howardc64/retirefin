'use strict';
// projectionYear
// PROJECTION YEAR (1/3) — one year: accounts, income, portfolios, IRMAA / AUM, pools, tax inputs, property sales.
// Part of the projection engine (split out of the former single compute/projection.js; load order in index.html: projectionCore, projectionSims, projectionYear, projectionTax, projectionClose, projection).

// Start of the year: the IRA / Roth / inherited-IRA simulators step to this year (RMDs, start-of-year balances, AUM balances, forced inherited withdrawals) and the invested balance the guardrail rate is measured against.
function projYearAccounts(c, k, m, head) {
  const {G, inhSim, iraSim, iraW, married, people, pfState, reState, rothSim, rothW} = c;
  const {ages, alive} = head;
  // Start-of-year IRA / Roth state (RMDs, AUM balances, room to convert); the conversion itself is decided below, after the year's other income is known.
  // AUM: the start-of-year balance (BEFORE this year's RMD) of a pre-tax / Roth IRA whose AUM box is checked and that the household still holds this year (`open` after pre()).
  const iraBal0 = people.map((p, i) => iraSim[i].bal),
    rothBal0 = people.map((p, i) => rothSim[i].bal);
  people.forEach((p, i) => {
    iraSim[i].pre(k);
    rothSim[i].pre(k);
  });
  // The planned Roth IRA distribution (Roth IRA card, "Distribution"): taken from the start-of-year balance in rothSim.pre(); tax-free spendable household cash.
  const rothDistByPerson = people.map((p, i) => rothW[i][k] || 0),
    rothDist = rothDistByPerson.reduce((a, b) => a + b, 0);
  const aumIra = people.map((p, i) => (p.ira && p.ira.aum && iraSim[i].open && iraBal0[i] > 0 ? iraBal0[i] : 0));
  const aumRoth = people.map((p, i) => (p.roth && p.roth.aum && rothSim[i].open && rothBal0[i] > 0 ? rothBal0[i] : 0));
  // Inherited assets arriving this year (a portfolio / property that is not yet there has no balance).
  people.forEach((p, i) => {
    pfState[i].forEach(t => {
      if (t.pendK != null && k >= t.pendK) {
        t.bal = t.bal0;
        t.basis = t.bas0;
        t.pendK = null;
      }
    });
    reState[i].forEach(t => {
      if (t.pendK != null && k >= t.pendK) {
        t.bal = t.bal0;
        t.basis = t.bas0;
        t.pendK = null;
      }
    });
  });
  // Inherited IRAs: this year's forced withdrawal (see inhSim above). Pre-tax ones join their holder's IRA distributions.
  const inhIraWdByPerson = people.map(() => 0),
    inhRothWdByPerson = people.map(() => 0);
  people.forEach((p, i) =>
    inhSim[i].forEach((sm, ii) => {
      sm.wd = 0;
      sm.eoy = 0;
      sm.live = false;
      sm.open = false;
      sm.room = 0;
      sm.fixed = 0;
      sm.aumB = 0;
      if (!sm.on || sm.done) return;
      if (!alive[sm.holder]) {
        const o = 1 - sm.holder;
        if (sm.bene && sm.holder === i && married && people.length === 2 && alive[o])
          sm.holder = o; // inherited by the surviving spouse: same schedule and deadline, the spouse's age and Roth IRA
        else {
          sm.done = true;
          sm.bal = 0;
          return;
        } // otherwise it ends (the 10 years never extend, even to another plan)
      }
      if (k < sm.kS) return;
      if (k === sm.kS) sm.bal = sm.bal0;
      sm.live = true;
      const h = sm.holder,
        age = ages[h],
        holderP = people[h];
      let w = 0;
      if (k > sm.kS) {
        const lastK = sm.kS + INH_IRA_YEARS;
        if (k >= lastK)
          w = sm.bal; // year 10: whatever is left
        else if (sm.dist && rothDistReady(sm.dist, age)) {
          // Roth IRA with a planned distribution (Inheritance card): from the year after arrival (or the holder's custom start age), the same amounts as the Roth IRA card (rothDistAmount)
          // with the years left to the deadline; year 10 still takes everything left
          w = rothDistAmount(sm.dist, sm.g, lastK - k + 1, sm.bal);
        } else if (sm.rmdOn && sm.bal > 0) {
          // RMDs had started: an annual RMD in years 1–9, by the Single Life Expectancy table (IRS Table I), not the owner's Uniform Lifetime Table
          // Fixed-term method (non-spouse beneficiary): look the factor up once, for the holder's age in the first RMD year, then subtract 1 each later year (never back to the table).
          // A spouse who takes over after the holder passes continues the same schedule (a successor beneficiary uses the remaining period of the original).
          if (sm.sle == null) sm.sle = sleFactor(age); // k = kS+1 here: the first RMD year
          const div = Math.max(1, sm.sle - (k - sm.kS - 1));
          w = Math.min(sm.bal / div, sm.bal);
        }
      }
      w = Math.min(w, sm.bal);
      sm.wd = w;
      sm.aumB = p.inhIras[ii] && p.inhIras[ii].aum ? sm.bal : 0; // AUM: this inherited IRA's start-of-year balance (before the withdrawal) when its AUM box is checked
      sm.bal -= w;
      sm.open = true;
      if (sm.kind === 'roth') inhRothWdByPerson[h] += w;
      else {
        inhIraWdByPerson[h] += w;
        iraW[h][k] = (iraW[h][k] || 0) + w;
      }
      if (sm.kind === 'ira') {
        // room to convert into the holder's Roth IRA this year
        const x = p.inhIras[ii],
          hr = holderP.roth;
        sm.toRoth = false; // an inherited IRA cannot be converted to a Roth IRA: its annual withdraw is always an ordinary taxable withdrawal (older saves that had it ticked are ignored)
        const plan = convPlan(x, sm.toRoth, hr);
        sm.rothOk = plan.rothOk;
        sm.mode = plan.mode;
        sm.convAmt = plan.convAmt;
        const startAge = sm.cMode === 'custom' ? Number(x.convStart) || 0 : 0; // 'rmd' (older saves) and 'now' = when inherited; the triggers decide for themselves
        sm.room = (sm.trigger ? sm.started : age >= startAge) ? sm.bal : 0;
        sm.fixed = Math.min(sm.convAmt, sm.room);
      }
    })
  );
  const inhRothWd = inhRothWdByPerson.reduce((a, b) => a + b, 0),
    inhIraWd = inhIraWdByPerson.reduce((a, b) => a + b, 0);
  // Roth cash income = the tax-free Roth money that becomes spendable household cash this year: the inherited Roth IRAs' 10-year-rule withdraw plus the Roth IRA card's
  // planned distribution. Both stay separate in the rows (own chart bands / Excel columns); every place that needs their sum uses this (rothCashOf(row) for a finished row).
  const rothCash = inhRothWd + rothDist;
  // QLAC purchases (compute/annuitySim.js): the premium leaves the pre-tax IRA / inherited pre-tax IRA after this year's RMD and before conversions, growth and the expense draw.
  const qlacByPerson = projQlacPurchases(c, k, alive);
  // Start-of-year balances (after the RMD) that could be sold to pay expenses if the portfolios run out. Captured now because post() below
  // advances the balances. A conversion leaves the pre-tax IRA and lands in the Roth IRA the same year, so it is netted/added in runWaterfall.
  const iraStart = people.map((p, i) => (iraSim[i].open ? Math.max(0, iraSim[i].bal) : 0));
  const rothStart = people.map((p, i) => (rothSim[i].open ? Math.max(0, rothSim[i].bal) : 0));
  // Invested balance at the START of this year (same set of accounts as mcMeasure's `fin`): the denominator of the guardrail withdrawal rate.
  m.gBal0 = 0;
  if (G) {
    pfState.forEach(l =>
      l.forEach(t => {
        if (t.bal > 0) m.gBal0 += t.bal;
      })
    );
    iraStart.forEach(v => {
      m.gBal0 += v;
    });
    rothStart.forEach(v => {
      m.gBal0 += v;
    });
    inhSim.forEach(l =>
      l.forEach(sm => {
        if (sm.open && sm.bal > 0) m.gBal0 += sm.bal;
      })
    );
  }
  return {aumIra, aumRoth, inhIraWdByPerson, inhRothWdByPerson, inhRothWd, inhIraWd, iraStart, rothStart, rothDistByPerson, rothDist, rothCash, qlacByPerson};
}

// Roth cash income of a finished projection row (inherited Roth withdraw + planned Roth distribution; see projYearAccounts). The one place that adds the two.
function rothCashOf(r) {
  return (r.inhRothWd || 0) + (r.rothDist || 0);
}

// This year's income sources per person: wages, Social Security, pension, rental (and its depreciation add-back, NIIT part) and annuity payouts.
function projYearIncome(c, k, head) {
  const {annuityRun, inflation, married, people, personAgedItemActive, ssMonthly, sumArr} = c;
  const {ages, alive} = head;
  // wages. The entered wage is GROSS. From it come (1) the pre-tax IRA/401(k) contribution (today's $, flat in today's $, at most the wage; it goes into the person's Pre-tax IRA/401(k) account, so it needs
  // that card turned on); stock-option gains that count as wages are added; then (2) payroll tax (FICA, Additional Medicare Tax, FUTA) is taken off that payroll wage. What is left is the ordinary-income
  // wage component (`wageByPerson`) that is taxed and spent. The Roth IRA/401(k) contribution (needs the Roth card on) is not taken from the wage: it is a household expense paid from after-tax money.
  const filingNow = married && alive[0] && alive[1] ? 'married' : 'single';
  const fNow = 1 / cpiAt(k, inflation);
  const grossWageByPerson = people.map((p, i) => {
    if (!p.wage.enabled || !alive[i]) return 0;
    const [sA, eA] = resolveAgeRange(p.wage.ar, p);
    if (ages[i] < sA || ages[i] >= eA) return 0;
    const g = realGrowth(p.wage.change, inflation);
    return p.wage.amount * growIdx(p.wage.change, g, k, inflation);
  });
  const pretaxByPerson = people.map((p, i) =>
    grossWageByPerson[i] > 0 && p.ira && p.ira.enabled ? Math.min(Math.max(0, Number(p.wage.pretax) || 0), grossWageByPerson[i]) : 0
  );
  const rothContribByPerson = people.map((p, i) =>
    grossWageByPerson[i] > 0 && p.roth && p.roth.enabled
      ? Math.min(Math.max(0, Number(p.wage.roth) || 0), grossWageByPerson[i] - pretaxByPerson[i])
      : 0
  );
  // Stock options: this year's releases (those of earlier years are already left out, see stockReleasesByRow). A gain flagged as wage is payroll wage; the others are long-term capital gains.
  const stockWageByPerson = people.map(() => 0),
    stockLtcgByPerson = people.map(() => 0),
    stockSharesByPerson = people.map(() => 0);
  let stockBasisCash = 0; // an RSU's basis when the value is taxed as a capital gain (value − basis): cash, but not income
  people.forEach((p, i) => {
    if (!alive[i]) return;
    const rels = (c.stockRel && c.stockRel[i] && c.stockRel[i][k]) || [];
    rels.forEach(rel => {
      const cpi = cpiAt(k, inflation),
        gain = stockGain(rel, cpi);
      if (rel.isWage) stockWageByPerson[i] += gain;
      else {
        const basis = stockBasis(rel, cpi);
        stockLtcgByPerson[i] += gain - basis;
        stockBasisCash += basis;
      }
      stockSharesByPerson[i] += rel.shares;
    });
  });
  const payrollBaseByPerson = people.map((p, i) => Math.max(0, grossWageByPerson[i] - pretaxByPerson[i]) + stockWageByPerson[i]);
  const payroll = computePayrollTax(payrollBaseByPerson, filingNow, fNow, state.stateTax && state.stateTax.enabled ? state.stateTax : null);
  // Payroll tax is NOT deductible from income: the ordinary-income wage is the whole payroll base (gross wage − pre-tax contribution + stock wage). `wageByPerson` is the cash
  // wage left after payroll tax (what the household can spend, shown on the income chart); `wageTaxableByPerson` is what income tax is computed on.
  // The payroll tax itself is a household expense (`expPayroll`, funded by the waterfall like any expense), so the wage in income is the whole taxable wage.
  const wageTaxableByPerson = payrollBaseByPerson.slice();
  const wageByPerson = payrollBaseByPerson.slice();
  const stockLtcg = sumArr(stockLtcgByPerson);

  // social security (with survivor switch-over)
  const ssByPerson = people.map((p, i) => {
    if (!alive[i] || !p.ss.enabled) return 0;
    const months = ssMonthsInYear(p, ages[i]);
    if (!months) return 0;
    let amt = ssMonthly[i].own * 12;
    if (married && people.length === 2) {
      const other = 1 - i;
      if (!alive[other] && people[other].ss.enabled) {
        const deceasedAmt = ssMonthly[other].own * 12;
        amt = Math.max(amt, deceasedAmt);
      }
    }
    return (amt * months) / 12;
  });
  const totalSS = ssByPerson.reduce((a, b) => a + b, 0);

  // pension / rental — always per person
  const pensionByPerson = people.map((p, i) => personAgedItemActive(p.pension, i, k));
  const pension = pensionByPerson.reduce((a, b) => a + b, 0);

  // Rental properties: any number per person; each has its own on/off, age range, annual change and survivor flag.
  const rentalByPerson = people.map((p, i) => (p.rentals || []).reduce((a, r) => a + personAgedItemActive(r, i, k), 0));
  const rental = rentalByPerson.reduce((a, b) => a + b, 0);
  // Rental depreciation: a non-cash expense already deducted in the entered (taxable) rental income, so it is added back to the
  // household's cash income stream but is never taxed (it is not part of `nonSSOrdinary` / AGI).
  const rentalDepByPerson = people.map((p, i) => (p.rentals || []).reduce((a, r) => a + personAgedItemActive(r, i, k, true), 0));
  const rentalDep = rentalDepByPerson.reduce((a, b) => a + b, 0);
  // Net investment income from rentals (NIIT): the entered amount is already net of depreciation and expenses (Schedule E). A rental classed 'business' (a trade or
  // business the owner materially participates in) is excluded; every other rental is passive, so its net income is NII. The amount cannot be negative, so there
  // is no rental loss to offset other NII.
  const rentalNII = people.reduce(
    (a, p, i) => a + (p.rentals || []).reduce((b, r) => b + (r && r.niitStatus === 'business' ? 0 : personAgedItemActive(r, i, k)), 0),
    0
  );

  // Annuity payouts this year (see simulateAnnuity). The taxable part is ordinary income; the tax-exempt part is untaxed but is
  // household cash income, but it is a return of the owner's own after-tax premium, so — unlike tax-exempt interest (`teIncome`) — it is NOT added to
  // provisional income (SS taxation) or to MAGI (IRMAA).
  // Non-qualified taxable payouts are also net investment income (NIIT).
  const annuitiesByPerson = people.map((p, i) =>
    (p.annuities || []).map((a, ai) => {
      const run = annuityRun[i][ai],
        y = run && run.on ? run.yr[k] : null;
      const nm = (a && a.name && a.name.trim()) || 'Annuity ' + (ai + 1);
      if (!y)
        return {
          id: a && a.id,
          name: nm,
          balance: 0,
          payout: 0,
          taxable: 0,
          taxFree: 0,
          taxableEmbedded: 0,
          passing: null,
          nonQual: false,
          live: false
        };
      return {
        id: a.id,
        name: nm,
        balance: y.bal,
        payout: y.payout,
        taxable: y.taxable,
        taxFree: y.taxFree,
        taxableEmbedded: y.taxableEmbedded,
        passing: y.passing,
        nonQual: y.nonQual,
        live: true
      };
    })
  );
  const annuityByPerson = annuitiesByPerson.map(l => sumArr(l.map(e => e.taxable)));
  const annuityTEByPerson = annuitiesByPerson.map(l => sumArr(l.map(e => e.taxFree)));
  const annuity = sumArr(annuityByPerson),
    annuityTE = sumArr(annuityTEByPerson);
  const annuityNII = sumArr(annuitiesByPerson.map(l => sumArr(l.map(e => (e.nonQual ? e.taxable : 0)))));
  const annuityBalance = sumArr(annuitiesByPerson.map(l => sumArr(l.map(e => e.balance))));
  return {
    wageByPerson,
    wageTaxableByPerson,
    grossWageByPerson,
    pretaxByPerson,
    rothContribByPerson,
    stockWageByPerson,
    stockLtcgByPerson,
    stockSharesByPerson,
    stockLtcg,
    stockBasisCash,
    payrollBaseByPerson,
    payroll,
    ssByPerson,
    totalSS,
    pensionByPerson,
    pension,
    rentalByPerson,
    rental,
    rentalDepByPerson,
    rentalDep,
    rentalNII,
    annuitiesByPerson,
    annuityByPerson,
    annuityTEByPerson,
    annuity,
    annuityTE,
    annuityNII,
    annuityBalance
  };
}

// Brokerage portfolios at the start of the year: balances (dead / alive), property sales made at the passing, the asset / basis swap with an IDGT.
function projYearPortfolios(c, k, head) {
  const {curAges, married, passAges, people, pfState, reSaleRow, reState, swapRow} = c;
  const {alive} = head;
  // Brokerage portfolio income — each portfolio produces ODIV and QDIV (and a foreign tax credit).
  // Realized LTCG is NOT computed here: it comes from the household expense waterfall below (asset sales).
  // `active` = the portfolio is inside its age range (or continuing to a surviving spouse); an inactive
  // portfolio just compounds — it produces no dividends and is not touched to fund expenses.
  const NOPF = {odiv: 0, qdiv: 0, ftc: 0, te: 0, cgd: 0, active: false};
  function brokerageValues(portfolio, ownerIdx, k, bal) {
    if (!portfolio || !portfolio.enabled || !(bal > 0)) return NOPF;

    const ownerAge = curAges[ownerIdx] + k;
    const ownerAlive = ownerAge < passAges[ownerIdx];
    const otherIdx = 1 - ownerIdx;
    const spouseAlive = married && people.length === 2 && curAges[otherIdx] + k < passAges[otherIdx];

    // Before the owner passes, use the portfolio's configured age range.
    if (ownerAlive) {
      const [sA, eA] = resolveAgeRange(portfolio.ar, people[ownerIdx]);
      if (ownerAge < sA || ownerAge >= eA) return NOPF;
    } else {
      // If inheritance is enabled, the portfolio continues for the spouse
      // after the owner passes. Do not re-apply the deceased owner's
      // "end age = passing" check, which would otherwise stop the income.
      if (!(portfolio.bene && spouseAlive)) return NOPF;
    }

    // `bal` is this year's starting balance from the running simulation above;
    // spouse continuation therefore keeps the same projected portfolio.
    const odiv = Math.max(0, (bal * (Number(portfolio.yield) || 0)) / 100);
    const qdiv = (odiv * clamp(Number(portfolio.qdivPct) || 0, 0, 100)) / 100;
    // Foreign tax credit (spec §4.4, §9.4): always active, independent of the AUM box
    // and the IDGT flag. Subtracted from the household's Total Tax, not added to income.
    const ftc = (((bal * clamp(Number(portfolio.foreignPct) || 0, 0, 100)) / 100) * clamp(Number(portfolio.ftcPct) || 0, 0, 100)) / 100;
    // Tax-exempt income (e.g. municipal-bond interest): a yield on the start-of-year balance, paid out of the portfolio's total
    // return to the household. It is untaxed (never in AGI) but counts as household cash income (see cashIncome below).
    const te = Math.max(0, (bal * (Number(portfolio.teYield) || 0)) / 100);
    // Distributed LTCG (a fund's capital-gain distribution): a % of the start-of-year balance, or a fixed amount in today's $ (the projection is in today's $, so
    // that already tracks inflation). It is realized LTCG this year whether or not shares are sold (taxOn), and — like a dividend — cash the household can spend
    // (x.odiv below); what is not spent is reinvested and adds cost basis.
    const cgd = Math.min(
      bal,
      Math.max(0, portfolio.cgdMode === 'amt' ? Number(portfolio.cgdAmt) || 0 : (bal * (Number(portfolio.cgdPct) || 0)) / 100)
    );
    return {odiv, qdiv, ftc, te, cgd, active: true};
  }
  // Real estate sales, part 1 — a 'passing' sale (start of the last year): the basis is stepped up to value first, so there is no gain and no tax; the whole
  // value, at a 100% basis, goes to the designated portfolio. (Sales on an age / LTC date are made at year-end, below, because they are taxed.)
  // The designated portfolio: the one chosen on the property (`sellTo`), else the owner's first non-IDGT portfolio, else the spouse's; it must be enabled and held.
  const pfHeldAt = (ti, b, aliveArr) => {
    const st = pfState[ti][(people[ti].brokerage || []).indexOf(b)];
    return (
      !!b && b.enabled !== false && !!st && !st.dead && (aliveArr[ti] || (b.bene && married && people.length === 2 && aliveArr[1 - ti]))
    );
  };
  const pickSaleTarget = (i, r, aliveArr) => {
    const cands = [];
    people.forEach((q, ti) =>
      (q.brokerage || []).forEach((b, bi) => {
        if (b && !b.idgt) cands.push({ti, bi, b});
      })
    );
    return (
      (r.sellTo && cands.find(c => c.b.id === r.sellTo && pfHeldAt(c.ti, c.b, aliveArr))) ||
      cands.find(c => c.ti === i && pfHeldAt(c.ti, c.b, aliveArr)) ||
      cands.find(c => pfHeldAt(c.ti, c.b, aliveArr)) ||
      null
    );
  };
  const saleLabel = (r, ri) => (r.name || '').trim() || 'Property ' + (ri + 1);
  people.forEach((p, i) =>
    (p.realEstate || []).forEach((r, ri) => {
      const st = reState[i][ri];
      if (!r || r.enabled === false || r.sellMode !== 'passing' || st.dead || st.sold || !(st.bal > 0) || reSaleRow[i][ri] !== k) return;
      const spouseAlive = married && people.length === 2 && alive[1 - i];
      if (!alive[i] && !(r.bene && spouseAlive)) return; // already gone with its owner; the normal path below marks it dead
      const pick = pickSaleTarget(i, r, alive);
      if (!pick) return;
      const T = pfState[pick.ti][pick.bi],
        value = st.bal;
      T.bal += value;
      T.basis += value; // basis stepped up at the passing, then carried at 100%
      T.saleIn = (T.saleIn || []).concat([{name: saleLabel(r, ri), value, basis: value, gain: 0, tax: 0}]);
      st.sold = true;
      st.dead = true;
      st.bal = 0;
      st.basis = 0;
    })
  );
  // Start-of-year balance for every portfolio. A portfolio stops existing once its owner has
  // passed unless it is marked to continue to a surviving spouse.
  const pfBalNow = people.map((p, i) =>
    (p.brokerage || []).map((b, bi) => {
      const st = pfState[i][bi];
      if (!b || !b.enabled) return 0;
      const spouseAlive = married && people.length === 2 && alive[1 - i];
      if (!alive[i] && !(b.bene && spouseAlive)) st.dead = true;
      // Step-up in basis (spec §4.6, cost basis): the year the owner has passed and the portfolio continues to
      // the surviving spouse, a tracked, non-IDGT portfolio's basis resets to its value (unrealized
      // gain → 0). IDGT assets are outside the owner's estate, so they keep their carryover basis.
      st.steppedNow = false;
      st.swapAmt = 0;
      // A jointly owned portfolio ("Joint owned with spouse") also steps up when the SPOUSE passes first (the owner is still alive): the
      // whole balance is treated as jointly held, so the survivor gets a full step-up at either passing (community-property style).
      const jointSpousePassed = !!b.bene && married && people.length === 2 && alive[i] && !alive[1 - i];
      if ((!alive[i] || jointSpousePassed) && !st.dead && st.tracked && !st.stepped) {
        st.stepped = true;
        if (!b.idgt) {
          st.basis = st.bal;
          st.steppedNow = true;
        }
      }
      return st.dead ? 0 : st.bal;
    })
  );
  // Asset / basis swap (Tax & Optimizations panel, off by default). The IDGT's swap power lets the household trade assets of equal value with the IDGT, so the
  // low-basis assets end up in the owner's estate (stepped up at the last passing) and the high-basis assets in the IDGT (carryover basis).
  // A swap of `S` of value moves the basis in proportion to the assets traded: the living portfolio gives up S × its basis ratio and takes S × the
  // IDGT's basis ratio, the IDGT the reverse, so total basis is unchanged and so are both balances (growth/dividends are unaffected).
  // It happens at the start of the year, (A) when a living-expense portfolio's basis steps up after the first passing (married; no setting), and
  // (B) `basisSwapYears` years before the last passing (single or married). Done only when it helps and is possible: the living portfolio and the
  // IDGT both exist (not dead), are funded and track cost basis, and the IDGT's basis ratio is lower than the living portfolio's. A swap is between
  // assets held by the same person: a portfolio is held by its owner while alive and, after the owner passes, by the spouse if its "Joint owned
  // with spouse" box is checked (otherwise it is gone, `dead`, and cannot be swapped).
  // The living portfolios with the highest basis % go first; each one's swap amount S = min(its value, the IDGTs' value left) is prorated across all eligible IDGTs by the value each has left.
  if (state.basisSwap) {
    // Current holder of a portfolio: its owner while alive; once the owner has passed, the spouse if "Joint owned with spouse" is checked.
    const holder = (i, b) => (alive[i] ? i : b && b.bene && married && people.length === 2 && alive[1 - i] ? 1 - i : -1);
    const swapWith = living => {
      const idgts = [];
      people.forEach((p, j) =>
        (p.brokerage || []).forEach((b, bj) => {
          const t = pfState[j][bj];
          const own = holder(j, b); // who holds it now (-1 = nobody: it has gone)
          if (b && b.enabled && b.idgt && !t.dead && own >= 0 && t.tracked && t.bal > 0.005) idgts.push({s: t, cap: t.bal, own});
        })
      );
      if (!idgts.length || !living.length) return;
      living.sort((x, y) => y.t.basis / y.t.bal - x.t.basis / x.t.bal);
      living.forEach(Lx => {
        const L = Lx.t;
        const rL = L.basis / L.bal;
        // Every IDGT held by the same person whose basis % is lower than this portfolio's takes part; the amount (the smaller of this portfolio's value and the IDGTs' total value left)
        // is prorated across them by the value each has left.
        const el = idgts.filter(g => g.own === Lx.own && g.cap > 0.005 && g.s.basis / g.s.bal < rL - 1e-9);
        const capSum = el.reduce((a, g) => a + g.cap, 0);
        if (!(L.bal > 0.005) || !(capSum > 0.005)) return;
        const tot = Math.min(L.bal, capSum);
        el.forEach(g => {
          const amt = (tot * g.cap) / capSum,
            shift = amt * (rL - g.s.basis / g.s.bal);
          L.basis -= shift;
          g.s.basis += shift;
          L.swapAmt += amt;
          g.s.swapAmt += amt;
          g.cap -= amt;
        });
      });
    };
    const livingStates = pick => {
      const out = [];
      people.forEach((p, i) =>
        (p.brokerage || []).forEach((b, bi) => {
          const t = pfState[i][bi];
          if (b && b.enabled && !b.idgt && !t.dead && t.tracked && t.bal > 0.005 && pick(t)) {
            const own = holder(i, b);
            if (own >= 0) out.push({t, own});
          }
        })
      );
      return out;
    };
    swapWith(livingStates(t => t.steppedNow)); // (A) after the first passing (the stepped-up portfolio)
    if (k === swapRow) swapWith(livingStates(() => true)); // (B) N years before the last passing
  }
  // Dividends / foreign tax credit per portfolio (independent of expenses).
  const pfVals = people.map((p, i) => (p.brokerage || []).map((b, bi) => brokerageValues(b, i, k, pfBalNow[i][bi])));
  return {pickSaleTarget, saleLabel, pfBalNow, pfVals};
}

// The household's IRMAA surcharge (from the AGI two years back) and the AUM fee charged on the checked accounts.
function projYearIrmaaAum(c, k, head, acct, pfv) {
  const {inflation, inhSim, people, pfState, rows} = c;
  const {ages, alive} = head;
  const {aumIra, aumRoth} = acct;
  const {pfBalNow, pfVals} = pfv;
  // Household IRMAA surcharge for this year (today's $; the tier tables are indexed, so they aren't deflated):
  // the tier reached by the MAGI (AGI + tax-exempt income) from TWO years earlier (IRMAA's real look-back: the premium for year Y is set from the
  // tax return for year Y−2; it also means this year's AGI — which depends on this year's LTCG, which depends on asset
  // sales, which fund this surcharge — is never needed, so there is no circularity) × the number of living people age 65+.
  // Years 0 and 1 have no projected AGI two years back (the model has no pre-projection history), so they are $0.
  // The tier table (joint or single) is the one for the filing status of the SAME year's return that the MAGI comes from (rows[k-2].filing), not this
  // year's: after a spouse dies, the premium of the next two years is still set from the earlier joint return, so the survivor is looked up in the joint
  // table (SSA's "life-changing event" request to use a newer, single-filer return is not modeled — this keeps the conservative, default determination).
  // IRMAA's MAGI = AGI + tax-exempt interest, so the tax-exempt income of that year counts toward the tier. (The tax-free part of annuity payouts is not added.)
  const priorAGI = k >= 2 && rows[k - 2] ? (rows[k - 2].agi || 0) + (rows[k - 2].teIncome || 0) : 0;
  const irmaaEnrolled = people.reduce((n, p, i) => n + (alive[i] && ages[i] >= 65 ? 1 : 0), 0);
  const irmaaFiling = k >= 2 && rows[k - 2] ? rows[k - 2].filing : 'single'; // filing status of the return the MAGI comes from
  const irmaaTier = (irmaaFiling === 'married' ? IRMAA_MFJ : IRMAA_SGL)
    .slice()
    .reverse()
    .find(t => priorAGI >= t.magi);
  const irmaaSurcharge = irmaaTier ? irmaaTier.surch * irmaaEnrolled : 0;
  // The IRMAA surcharge is always a household expense (no per-portfolio opt-in); it is paid by the pool below.
  // AUM fee (spec §4.6): a household assumption (`state.aumFee`) charged on the AUM balance = the start-of-year
  // balances of every portfolio (IDGT or not) whose AUM box is checked (and that is enabled, inside its age range and funded), plus every pre-tax IRA, Roth IRA and inherited IRA whose AUM box is checked (its balance BEFORE the year's RMD / forced withdrawal; held by the household that year).
  // '% AUM balance' × that sum, or a fixed $/yr (entered in today's $ for year 0, flat nominal, so it shrinks with inflation).
  // The charge is split across the checked accounts pro rata to balance (for display); the whole fee is a household expense
  // paid by the pool below — i.e. only by portfolios with "Pay expenses" checked.
  const aumMode = state.aumFee && state.aumFee.mode === 'fixed' ? 'fixed' : 'pct';
  const aumVal = state.aumFee && state.aumFee.enabled === false ? 0 : Math.max(0, Number(state.aumFee && state.aumFee.value) || 0); // unchecked Enable → no fee
  const aumBase = people.map((p, i) =>
    (p.brokerage || []).map((b, bi) =>
      b && b.aum && pfVals[i][bi].active && !pfState[i][bi].dead && pfBalNow[i][bi] > 0 ? pfBalNow[i][bi] : 0
    )
  );
  const aumBalPf = aumBase.reduce((a, row) => a + row.reduce((x, y) => x + y, 0), 0);
  const aumBalIra = aumIra.reduce((a, v) => a + v, 0),
    aumBalRoth = aumRoth.reduce((a, v) => a + v, 0),
    aumBalInh = inhSim.reduce((a, l) => a + l.reduce((x, sm) => x + (sm.aumB || 0), 0), 0);
  const aumBalance = aumBalPf + aumBalIra + aumBalRoth + aumBalInh;
  const aumFee = aumBalance > 0 ? (aumMode === 'pct' ? (aumBalance * aumVal) / 100 : aumVal / cpiAt(k, inflation)) : 0;
  return {irmaaSurcharge, aumBase, aumBalPf, aumBalIra, aumBalRoth, aumBalInh, aumBalance, aumFee};
}

// Household cash income and the per-portfolio working entries the expense waterfall uses (tax-exempt income, dividends, withdraw sizing).
function projYearPools(c, k, m, acct, income, pfv, aumG) {
  const {inflation, iraW, people, pfState, sumArr} = c;
  const {rothCash} = acct;
  const {wageByPerson, totalSS, pension, rental, rentalDep, annuity, annuityTE} = income;
  const {pfBalNow, pfVals} = pfv;
  const {aumBase, aumBalance, aumFee} = aumG;
  // ── Household expense funding waterfall (spec §4.6) ──
  // Expenses = household living expenses (today's $, flat in real terms) + the household IRMAA surcharge + the
  // AUM fee + THIS YEAR'S INCOME TAX (tax drag is an expense). Funded by, in order: (1) household
  // income, (2) portfolio dividends (leftovers are reinvested), (3) portfolio asset sales (each sale realizes
  // LTCG = amount sold × the portfolio's unrealized-gain fraction), then — only once the portfolios are exhausted —
  // (4) pre-tax IRA withdraw (ordinary income, so it adds to the tax that is itself an expense) and (5) Roth IRA withdrawn (tax-free).
  // Circularity: tax ← LTCG ← asset sales ← expenses ← tax. It is resolved by fixed-point iteration (see the
  // solver below): guess the tax, run the waterfall, recompute the tax, repeat until it stops changing.
  // Household cash income: wages, Social Security, pension, rental (+ its depreciation add-back), tax-exempt income, IRA RMDs and the planned Roth IRA distribution (tax-free). The Roth-conversion
  // amount is excluded (it moves to the Roth IRA, it isn't spendable). Gross — the tax it triggers is itself
  // one of the expenses it pays for.
  // Tax-exempt income per person (portfolio `teYield` × start-of-year balance, capped at what the portfolio can pay out). It is
  // untaxed — never in AGI — but is household cash income, so it pays expenses and any excess can be reinvested.
  const teByPerson = people.map((p, i) =>
    (p.brokerage || []).reduce((a, b, bi) => {
      const v = pfVals[i][bi];
      if (!v.active || pfState[i][bi].dead) return a;
      const avail = Math.max(0, pfBalNow[i][bi] * (1 + gk(realGrowth(b.growth, inflation), 'pf:' + b.id, k, b.growth)));
      return a + Math.min(v.te || 0, avail);
    }, 0)
  );
  const teIncome = teByPerson.reduce((a, b) => a + b, 0);
  const cashBase =
    sumArr(wageByPerson) +
    income.stockLtcg + // stock-option gains taxed as capital gains (cashless exercise: the value is the cash)
    income.stockBasisCash + // + an RSU's basis (untaxed) when its value is taxed as a capital gain
    totalSS +
    pension +
    rental +
    rentalDep +
    teIncome +
    annuity +
    annuityTE +
    rothCash +
    people.reduce((a, p, i) => a + (iraW[i][k] || 0), 0);
  m.cashIncome = cashBase; // + this year's brokerage withdraws and non-Roth pre-tax IRA annual withdraw (set at the top of every waterfall pass, see runWaterfall)
  m.convCash = 0; // this year's annual pre-tax IRA withdraw that is NOT a Roth conversion: taxed as ordinary income, spendable household cash (set by syncConv below)
  // Per-portfolio working entries. Only live, funded portfolios have one.
  const pfx = people.map(() => []);
  const poolPf = []; // portfolios inside their age range with "Pay expenses" checked — the only sources for household expenses
  people.forEach((p, i) =>
    (p.brokerage || []).forEach((b, bi) => {
      const st = pfState[i][bi],
        bal = pfBalNow[i][bi];
      if (st.dead || !(bal > 0)) return;
      const v = pfVals[i][bi];
      const g = gk(realGrowth(b.growth, inflation), 'pf:' + b.id, k, b.growth),
        avail = Math.max(0, bal * (1 + g));
      const feeShare = aumBalance > 0 ? (aumFee * aumBase[i][bi]) / aumBalance : 0; // this portfolio's share of the AUM fee
      const feeD = feeShare; // informational: the AUM fee charged on this balance (paid by the pool, not by this portfolio)
      const x = {
        active: v.active,
        idgt: !!b.idgt,
        payExp: !!b.payExp,
        reinvest: !!b.reinvest,
        feeShare,
        bal,
        g,
        avail,
        feeD,
        odiv: v.odiv + (v.cgd || 0),
        cgd: v.cgd || 0,
        te: Math.min(v.te || 0, avail),
        f: st.tracked ? pfGainFraction(bal, st.basis) : 0,
        divUsed: 0,
        sold: 0,
        wd: 0,
        ltcg: 0,
        excessIn: 0
      };
      pfx[i][bi] = x;
      // Only portfolios with "Pay expenses" checked contribute dividends and asset sales to household expenses.
      if (x.active && x.payExp) poolPf.push(x);
    })
  );
  // Portfolio withdraw (Tax & Optimizations panel): when enabled, every live (enabled, in its own age range, funded), non-IDGT portfolio sells each year as much as
  // fits with taxable income (ordinary + qualified: QDIV + net LTCG) staying within the chosen LTCG bracket (`state.pfWithdraw.ltcgPct`; 20 = no limit), sized by the
  // bracket solve below, in portfolio order (a later portfolio only gets what room is left). There is no age window beyond the portfolio's own range. The proceeds are
  // household cash income (they pay expenses first; any excess is reinvested like other excess income) and the sale realizes LTCG on the portfolio's gain share.
  const wdList = [];
  const pfw = state.pfWithdraw;
  if (pfw && pfw.enabled) {
    const pctW = Number.isFinite(Number(pfw.ltcgPct)) ? Number(pfw.ltcgPct) : 0;
    people.forEach((p, i) =>
      (p.brokerage || []).forEach((b, bi) => {
        const x = pfx[i][bi];
        if (!x || !x.active || x.idgt) return;
        wdList.push({x, i, bi, wi: 0, mode: 'bracket', amt: 0, want: 0, pct: pctW});
      })
    );
  }
  // Sale events (Brokerage card, `sells`): each sells `pct` % of the portfolio's start-of-year balance `years` years from now, whether or not expenses need the cash. Like a
  // bracket withdraw it is a sale: household cash income (pays expenses first, the excess is reinvested), realizing LTCG on the gain share and removing basis.
  people.forEach((p, i) =>
    (p.brokerage || []).forEach((b, bi) => {
      const x = pfx[i][bi];
      if (!x || !x.active || x.idgt || !Array.isArray(b.sells)) return;
      b.sells.forEach(ev => {
        const pct = clamp(Number(ev && ev.pct) || 0, 0, 100);
        if (pct > 0 && Math.round(Number(ev.years) || 0) === k) wdList.push({x, i, bi, wi: 1, mode: 'amount', amt: 0, want: (x.bal * pct) / 100, pct: 0});
      });
    })
  );
  // Share of a portfolio's tax-exempt-reserved balance still free for withdraws: what it holds after growth, less its tax-exempt payout and other withdraws.
  const wdRoom = e => Math.max(0, e.x.avail - e.x.te - wdList.reduce((a, o) => a + (o !== e && o.x === e.x ? o.amt : 0), 0));
  function setWd(e, v) {
    e.amt = Math.min(Math.max(0, v), wdRoom(e));
    e.x.wd = wdList.reduce((a, o) => a + (o.x === e.x ? o.amt : 0), 0);
  }
  wdList.forEach(e => {
    if (e.mode === 'amount') setWd(e, e.want);
  });
  return {teByPerson, teIncome, cashBase, pfx, poolPf, wdList, wdRoom, setWd};
}

// The year's tax inputs and expenses: dividends, foreign tax credit, IRA totals, filing status and deductions, Long Term Care and medical-shock costs, bracket tables, living expenses (guardrail-adjusted), IRMAA and AUM expense.
function projYearTaxInputs(c, k, m, carry, head, income, pfv, aumG) {
  const {G, inflation, iraW, married, passAges, people, sumArr} = c;
  const {ages, alive} = head;
  const {wageByPerson, wageTaxableByPerson, pension, rental, annuity} = income;
  const {pfVals} = pfv;
  const {irmaaSurcharge, aumFee} = aumG;
  // Dividends / foreign tax credit per person — independent of the waterfall and of LTCG.
  const brokerageByPerson = people.map((p, i) => {
    let odiv = 0,
      qdiv = 0,
      ftc = 0;
    (p.brokerage || []).forEach((b, bi) => {
      const v = pfVals[i][bi];
      odiv += v.odiv;
      qdiv += v.qdiv;
      ftc += v.ftc;
    });
    return {odiv, qdiv, ftc};
  });
  const odivByPerson = brokerageByPerson.map(v => v.odiv);
  const qdivByPerson = brokerageByPerson.map(v => v.qdiv);
  const odivNQByPerson = people.map((p, i) => Math.max(0, odivByPerson[i] - qdivByPerson[i]));
  const odiv = odivByPerson.reduce((a, b) => a + b, 0),
    qdiv = qdivByPerson.reduce((a, b) => a + b, 0);
  const odivNQ = odivNQByPerson.reduce((a, b) => a + b, 0);
  // Foreign tax credit (spec §4.4, §9.4): summed across every brokerage portfolio (both people),
  // then subtracted from Total Tax below — a nonrefundable credit against regular income tax,
  // not against NIIT (mirrors how the real-world credit doesn't offset the investment surtax).
  const ftcByPerson = brokerageByPerson.map(v => v.ftc);
  const foreignTaxCredit = ftcByPerson.reduce((a, b) => a + b, 0);

  // IRA withdrawals, plus any Roth conversion amount (taxed as ordinary income, spec §4.4)
  const iraByPerson = people.map((p, i) => iraW[i][k] || 0);

  const wageTotal = wageByPerson.reduce((a, b) => a + b, 0);
  const wageTaxableTotal = wageTaxableByPerson.reduce((a, b) => a + b, 0);
  const iraTotal = iraByPerson.reduce((a, b) => a + b, 0);

  // Ordinary side of the return that does not depend on LTCG, computed once outside the iteration. (Taxable Social Security does
  // depend on LTCG — provisional income includes QDIV and LTCG — so it is computed inside taxOn() below.)
  const filing = married && alive[0] && alive[1] ? 'married' : 'single';
  const ssThresholdFactor = 1 / cpiAt(k, inflation); // un-indexed SS-tax thresholds, in today's $
  const nonSSBase = wageTaxableTotal + pension + rental + annuity + iraTotal + odivNQ; // + the Roth conversion (decided below) = nonSSOrdinary
  // Standard deduction = the basic amount + the additional amount for age 65 or older, per living person who is 65 by the end of the tax year (birth year
  // + 65 ≤ year, the same rule as the senior deduction below; the additional amount for blindness is not modeled). The additional amount is $1,650 per person
  // on a joint return and $2,050 for a single filer, so it follows the filing status in force (the survivor gets the single amount). Indexed, like the basic amount.
  const taxYear = THIS_YEAR + k;
  const age65N = people.reduce((n, p, i) => n + (alive[i] && (Number(p.birthYear) || 0) + 65 <= taxYear ? 1 : 0), 0);
  const std = filing === 'married' ? STD_MFJ + STD_AGE65_MFJ * age65N : STD_SGL + STD_AGE65_SGL * age65N;
  // Long Term Care: from the LTC start age (older person's age) the LTC cost is an extra expense and the household
  // living expense switches to the post-LTC amount. Both are today's $ (flat in real terms = inflating in future $).
  // Per person: triggered once that person (alive at the start) reaches their own LTC start age; the cost runs while they are alive.
  // The household living expense becomes the 1st-LTC amount once the first LTC has started, and the 2nd-LTC amount once the second has.
  const ltc = state.ltc || {};
  m.expLtc = 0;
  m.ltcStarted = 0;
  const ltcCostByPerson = people.map(() => 0);
  if (ltc.enabled)
    people.forEach((p, i) => {
      const L = (ltc.people && ltc.people[i]) || {},
        sAge = Number(L.startAge) || 0;
      if (!(sAge < passAges[i]) || ages[i] < sAge) return;
      m.ltcStarted++;
      if (alive[i]) {
        ltcCostByPerson[i] = Math.max(0, Number(L.cost) || 0);
        m.expLtc += ltcCostByPerson[i];
      }
    });
  // Late-life medical shock (state.medShock; off = nothing here changes). Counted inside the Long Term Care cost (expLtc / ltcCostByPerson) so the itemized deduction,
  // California medical deduction, expense chart and Excel sheet all see it, but ltcStarted is untouched: household living expenses do not switch to the care amount.
  let expMed = 0;
  {
    const M = state.medShock;
    if (M && M.enabled) {
      const mi = M.person === 1 && people.length > 1 ? 1 : 0,
        a0 = Number(M.age) || 0,
        yrs = Math.max(1, Math.round(Number(M.years) || 1));
      if (alive[mi] && ages[mi] >= a0 && ages[mi] < a0 + yrs) {
        expMed = Math.max(0, Number(M.cost) || 0);
        ltcCostByPerson[mi] += expMed;
        m.expLtc += expMed;
      }
    }
  }
  const ltcLiving =
    m.ltcStarted >= 2
      ? Math.max(0, Number(ltc.living2) || 0)
      : m.ltcStarted === 1
        ? Math.max(0, Number(ltc.living1 != null ? ltc.living1 : ltcLiving1Default(married)) || 0)
        : null;
  const ltcActive = ltcLiving !== null;
  // Itemized deduction = LTC cost above the 7.5%-of-AGI floor; AGI includes realized LTCG, so it is computed inside taxOn() below.
  // Enhanced deduction for seniors (Schedule 1-A Part V): each living person who is 65 by the end of this tax year (birth year
  // + 65 ≤ year; the model tracks birth year and month only, so a Jan 1 birthday exactly 65 years earlier is not picked up),
  // for tax years 2025–2028 only. The amount depends on AGI, so it is evaluated inside taxOn() and in the SST/marginal helper.
  const seniorN =
    taxYear >= SENIOR_FIRST_YEAR && taxYear <= SENIOR_LAST_YEAR
      ? people.reduce((n, p, i) => n + (alive[i] && (Number(p.birthYear) || 0) + 65 <= taxYear ? 1 : 0), 0)
      : 0;
  const seniorOf = agiX => computeSeniorDeduction(seniorN, agiX, filing, ssThresholdFactor);
  const ordBrk = filing === 'married' ? MFJ_ORD : SGL_ORD;
  // State income tax (Tax & Optimizations panel): off unless enabled. Paid like federal tax (a household expense funded by the waterfall),
  // but kept apart from Total Tax (TT) so the Total Income Tax chart can stack it on top as its own line.
  const stCode = state.stateTax && state.stateTax.enabled ? state.stateTax.state : null;
  const stN = people.reduce((n, p, i) => n + (alive[i] ? 1 : 0), 0),
    stSenior = people.reduce((n, p, i) => n + (alive[i] && ages[i] >= 65 ? 1 : 0), 0);
  const qBrk = filing === 'married' ? MFJ_QDIV : SGL_QDIV;
  const baseLiving = Math.max(0, Number(ltcActive ? ltcLiving : state.living) || 0);
  const gUsed = carry.gMult,
    gDisc = G ? (baseLiving * Math.max(0, Math.min(100, Number(G.discPct) || 0))) / 100 : 0; // the discretionary part and the multiplier this year runs with
  const expLiving = baseLiving - gDisc * (1 - gUsed);
  const expIrmaa = irmaaSurcharge;
  // The whole AUM fee is a household expense (paid by the pay-expenses portfolios via the waterfall).
  const expAum = aumFee;
  // Roth IRA/401(k) contributions from the Wage card are an expense (after-tax money): funded by the waterfall like the others, and added to the Roth account at the end of the year.
  const expRoth = sumArr(income.rothContribByPerson);
  const expPayroll = income.payroll.total; // payroll tax (FICA, Additional Medicare, FUTA, CA SDI / WA PFML + WA Cares): an expense
  return {
    odivByPerson,
    qdivByPerson,
    odivNQByPerson,
    odiv,
    qdiv,
    odivNQ,
    ftcByPerson,
    foreignTaxCredit,
    iraByPerson,
    wageTotal,
    wageTaxableTotal,
    iraTotal,
    filing,
    ssThresholdFactor,
    nonSSBase,
    age65N,
    std,
    ltcCostByPerson,
    expMed,
    seniorN,
    seniorOf,
    ordBrk,
    stCode,
    stN,
    stSenior,
    qBrk,
    gUsed,
    gDisc,
    expLiving,
    expIrmaa,
    expAum,
    expRoth,
    expPayroll
  };
}

// Properties sold at the end of this year (age / LTC date): their realized gain, which joins the household's LTCG.
function projYearPropertySales(c, k, head, pfv) {
  const {inflation, lastRowK, married, passAges, people, reSaleRow, reState} = c;
  const {ages, alive} = head;
  const {pickSaleTarget, saleLabel} = pfv;
  // Real estate sales, part 2 — taxed sales on an age / LTC date, made at the END of this year at the year-end value. (1) The basis steps up to value if the
  // owner has already passed (the property continues only with a surviving spouse, if jointly owned); (2) the gain over the (inflation-eroded) basis is realized
  // LTCG this year (value − exemption × owners alive − basis), added to the portfolio sales' LTCG in the waterfall below; (3) after the tax it adds, the rest goes to the designated portfolio (which must
  // still be held next year) at a 100% basis. The last year of the scenario is excluded (the owner's passing then steps the basis up anyway).
  const aliveNext = people.map((p, i) => ages[i] + 1 < passAges[i]);
  const reSales = [];
  people.forEach((p, i) =>
    (p.realEstate || []).forEach((r, ri) => {
      const st = reState[i][ri];
      if (
        !r ||
        r.enabled === false ||
        r.sellMode === 'passing' ||
        st.dead ||
        st.sold ||
        !(st.bal > 0) ||
        reSaleRow[i][ri] !== k ||
        k >= lastRowK
      )
        return;
      const spouseAlive = married && people.length === 2 && alive[1 - i];
      if (!alive[i] && !(r.bene && spouseAlive)) return;
      const pick = pickSaleTarget(i, r, aliveNext);
      if (!pick) return;
      const valEnd = st.bal * (1 + gk(realGrowth(r.growth, inflation), 're:' + r.id, k, r.growth));
      const jointSpouseGone = !!r.bene && married && people.length === 2 && alive[i] && !alive[1 - i];
      const basisNow = (!alive[i] || jointSpouseGone) && !st.stepped ? st.bal : st.basis; // (1) stepped up on the owner's passing (or the spouse's, if jointly owned)
      const basEnd = clamp(basisNow / (1 + infAt(k, inflation)), 0, valEnd);
      // Exemption per living owner (this property's owner, plus the spouse when it is jointly owned). It is a fixed nominal amount, so like the cost basis it
      // erodes with inflation in today's $: the amount entered, divided by (1 + inflation) for each year up to this year's end.
      const ownersAlive = (alive[i] ? 1 : 0) + (r.bene && married && people.length === 2 && alive[1 - i] ? 1 : 0);
      const exempt = (Math.max(0, Number(r.exempt) || 0) / cpiAt(k + 1, inflation)) * ownersAlive;
      reSales.push({
        i,
        ri,
        ti: pick.ti,
        bi: pick.bi,
        name: saleLabel(r, ri),
        valEnd,
        basEnd,
        ownersAlive,
        exempt,
        gain: Math.max(0, valEnd - exempt - basEnd),
        niitExcl: r.niitStatus === 'business',
        tax: 0,
        net: valEnd
      });
    })
  );
  const reGainTotal = reSales.reduce((a, x) => a + x.gain, 0);
  const reGainNiitExcl = reSales.reduce((a, x) => a + (x.niitExcl ? x.gain : 0), 0);
  return {aliveNext, reSales, reGainTotal, reGainNiitExcl};
}
