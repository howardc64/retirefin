'use strict';
// projectionTax
// PROJECTION YEAR (2/3) — the year's tax solve (expense funding waterfall, tax <-> LTCG iteration).
// Part of the projection engine (split out of the former single compute/projection.js; load order in index.html: projectionCore, projectionSims, projectionYear, projectionTax, projectionClose, projection).

// The year's tax functions, built once per year from the same inputs projYearSolveTax gets: nyPensionExclusion(conv, iraExp) and taxOn(ltcgGross, conv, iraExp, reGainAll, reNiitExcl).
// Both only read the year's state (taxOn is pure: it does not consume the SCGL pool), so they live outside the solver and the solver just calls them.
function projYearTaxModel(c, k, m, carry, head, acct, income, pools, taxInp, resales) {
  const {people} = c;
  const {alive} = head;
  const {iraStart} = acct;
  const {totalSS, rentalNII, annuityNII} = income;
  const {teIncome} = pools;
  const {qdiv, odivNQ, foreignTaxCredit, filing, ssThresholdFactor, nonSSBase, std, seniorOf, ordBrk, stCode, stN, stSenior, qBrk} = taxInp;
  const {reGainTotal} = resales;
  // New York's pension / annuity exclusion (today's $): up to $20,000 (not indexed, so deflated by f) for each living person aged 59½ or more, out of that person's own pension, taxable annuity payouts
  // and pre-tax IRA income (RMDs, plus this year's IRA withdraw / Roth conversion `conv` and the IRA draw for expenses `iraExp`, shared between the people in proportion to their pre-tax IRA balances).
  function nyPensionExclusion(conv, iraExp) {
    const extra = Math.max(0, (conv || 0) + (iraExp || 0)),
      bal = iraStart.reduce((a, b) => a + b, 0),
      nAl = alive.filter(Boolean).length;
    let tot = 0;
    people.forEach((p, i) => {
      // 59½ is reached in the year of the 59th birthday for January–June births, otherwise the year after
      if (!alive[i] || !(head.ages[i] >= 60 || (head.ages[i] >= 59 && (p.birthMonth || 1) <= 6))) return;
      const share = bal > 0 ? iraStart[i] / bal : nAl > 0 ? 1 / nAl : 0;
      const ret = (income.pensionByPerson[i] || 0) + (income.annuityByPerson[i] || 0) + (taxInp.iraByPerson[i] || 0) + extra * share;
      tot += Math.min(ret, NY_PENSION_EXCL * ssThresholdFactor);
    });
    return tot;
  }
  // The year's tax given gross realized LTCG. Spec §8.3: available SCGL (suspended capital-gain loss
  // carryforward) eliminates realized LTCG dollar-for-dollar, before tax, so only the net-of-SCGL amount is taxed.
  // Pure (does not consume the SCGL pool) — the pool is drawn down once, after the iteration converges.
  // `reNiitExcl` = the part of the property-sale gain in this call (`reGainAll`) that is not net investment income (see `niitStatus` on a property); 0 when omitted.
  function taxOn(ltcgGross, conv, iraExp, reGainAll, reNiitExcl) {
    const nonSSOrdinary = nonSSBase + conv + (iraExp || 0); // ordinary income excluding Social Security, including this year's Roth conversion and any pre-tax IRA withdraw for expenses
    const scglUsed = Math.min(carry.scglRemaining, Math.max(0, ltcgGross));
    const ltcg = Math.max(0, ltcgGross - scglUsed); // net-of-SCGL LTCG — what's actually taxed/displayed
    const qualIncome = qdiv + ltcg;
    // Provisional income = ALL non-SS income in AGI (ordinary, QDIV, net LTCG) + tax-exempt income + 50% of SS, so taxable SS
    // moves with the realized LTCG and is solved inside the same tax ↔ LTCG iteration.
    const {taxableSS, provisional} = computeTaxableSS(nonSSOrdinary + qdiv + ltcg + teIncome, totalSS, filing, ssThresholdFactor);
    const ordIncome = nonSSOrdinary + taxableSS;
    const agi = nonSSOrdinary + taxableSS + qdiv + ltcg;
    const agiFloor = 0.075 * Math.max(0, agi);
    const itemized = Math.max(0, m.expLtc - agiFloor);
    const usedItemized = itemized > std;
    const ded = Math.max(std, itemized);
    const seniorDed = seniorOf(agi); // on top of the standard/itemized deduction; does not reduce AGI
    const ordTI = Math.max(0, ordIncome - ded - seniorDed);
    const ordTax = calcOrdTax(ordTI, ordBrk);
    const qualTaxable = qualTaxableAmt(ordIncome, qualIncome, ded + seniorDed); // the deduction's excess over ordinary income shelters qualified income (worksheet)
    const {qdiv: qdivT, ltcg: ltcgT} = qualTaxableSplit(qdiv, ltcg, qualTaxable);
    const qualTax = calcQualTax(ordTI, qualTaxable, qBrk);
    const incomeTax = ordTax + qualTax; // ordinary + qualified only — the SST hypothetical below mirrors this basis
    // §9.4 NIIT: 3.8% of the lesser of net investment income (ODIV−QDIV + QDIV + LTCG) or MAGI (~AGI)
    // over the un-indexed threshold. Added on top of ordinary + qualified tax for Total Tax (TT).
    // Also in NII: net rental income of passive rentals (rentalNII), and the gain on a property sold this year (it is inside `ltcg`) except the part from property used in a
    // business the owner materially participates in. The home-sale exclusion (`exempt`) is already out of that gain.
    const niiIncome = odivNQ + qdiv + Math.max(0, ltcg - (reNiitExcl || 0)) + annuityNII + rentalNII;
    const niit = computeNIIT(niiIncome, agi, filing, ssThresholdFactor, state.futureTax, THIS_YEAR + k);
    // §9.4: foreign tax credit offsets the ordinary+qualified tax (not NIIT), floored at 0.
    const totalTax = Math.max(0, incomeTax - foreignTaxCredit) + niit;
    // State tax (not part of totalTax). Washington taxes only portfolio gains, so a property sale's gain (and the SCGL it uses first) is left out.
    const stateTax = stCode
      ? computeStateTax(stCode, {
          agi,
          taxableSS,
          nyPensionExcl: stCode === 'NY' || stCode === 'NYC' ? nyPensionExclusion(conv, iraExp || 0) : 0,
          expLtc: m.expLtc,
          ltcgPortfolio: Math.max(0, ltcgGross - (reGainAll == null ? reGainTotal : reGainAll) - scglUsed),
          filing,
          nAlive: stN,
          nSenior: stSenior,
          f: ssThresholdFactor
        })
      : 0;
    return {
      stateTax,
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
      agiFloor,
      itemized,
      usedItemized,
      ded,
      seniorDed,
      ordTI,
      ordTax
    };
  }
  return {nyPensionExclusion, taxOn};
}

// A property that could be sold to cover an expense shortfall: reShortInfo(i, ri) -> its sale (value, basis, exemption, gain, target portfolio) or null. See the comment on the function.
function projYearReShortInfoFn(c, k, head, pfv, resales) {
  const {inflation, married, people, reState} = c;
  const {alive} = head;
  const {pickSaleTarget, saleLabel} = pfv;
  const {aliveNext, reSales} = resales;
  // Real estate sold to cover an expense shortfall (a 'sell' step in the withdrawal order). The whole property is sold at the START of this year at its
  // start-of-year value, so the proceeds are available for this year's expenses: (1) the basis is stepped up to value if the owner has passed; (2) the gain
  // over the (inflation-eroded) basis and the exemption is realized LTCG this year, taxed with everything else (the tax is an ordinary household expense,
  // paid by the same waterfall); (3) what the shortfall does not use goes to the designated portfolio at a 100% basis (it is in the balance from next year;
  // with no portfolio to take it, it leaves the model). A property with a scheduled sale this year (age / LTC / passing) is left to that sale.
  function reShortInfo(i, ri) {
    const r = (people[i].realEstate || [])[ri],
      st = reState[i][ri];
    if (!r || r.enabled === false || st.dead || st.sold || !(st.bal > 0)) return null;
    const spouseAlive = married && people.length === 2 && alive[1 - i];
    if (!alive[i] && !(r.bene && spouseAlive)) return null;
    if (reSales.some(x => x.i === i && x.ri === ri)) return null;
    const jointSpouseGone = !!r.bene && married && people.length === 2 && alive[i] && !alive[1 - i];
    const value = st.bal,
      basis = clamp((!alive[i] || jointSpouseGone) && !st.stepped ? st.bal : st.basis, 0, value);
    const ownersAlive = (alive[i] ? 1 : 0) + (r.bene && married && people.length === 2 && alive[1 - i] ? 1 : 0);
    const exempt = (Math.max(0, Number(r.exempt) || 0) / cpiAt(k, inflation)) * ownersAlive;
    const pick = pickSaleTarget(i, r, aliveNext);
    return {
      i,
      ri,
      ti: pick ? pick.ti : null,
      bi: pick ? pick.bi : null,
      name: saleLabel(r, ri),
      value,
      basis,
      exempt,
      ownersAlive,
      gain: Math.max(0, value - exempt - basis),
      niitExcl: r.niitStatus === 'business'
    };
  }
  return reShortInfo;
}

// One pass of the year's expense funding waterfall: projYearWaterfallFn(...) returns runWaterfall(taxExp), which resets and refills every pool portfolio's divUsed / sold / ltcg and returns the funding split.
// `conv` = {main, roth}: the per-person arrays of this year's annual IRA withdraw (the part that leaves the person's own pre-tax IRA / the part that enters the Roth IRA); the solver fills them in place, so they are read when the waterfall runs.
function projYearWaterfallFn(c, k, m, head, acct, income, pfv, pools, taxInp, resales, reShortInfo, conv) {
  const {people, woSteps} = c;
  const {iraStart, rothStart} = acct;
  const {stockLtcg} = income;
  const {cashBase, pfx, poolPf, wdList} = pools;
  const {expLiving, expIrmaa, expAum, expRoth, expPayroll} = taxInp;
  const {reGainTotal} = resales;
  const convMainByPerson = conv.main,
    convRothByPerson = conv.roth;
  // One pass of the funding waterfall for a given income-tax expense `taxExp`. Resets and refills every pool
  // portfolio's divUsed / sold / ltcg and returns the funding split.
  function runWaterfall(taxExp) {
    const expTotal = expLiving + m.expLtc + expIrmaa + expAum + expRoth + expPayroll + taxExp;
    poolPf.forEach(x => {
      x.divUsed = 0;
      x.sold = 0;
      x.ltcg = 0;
    });
    const wdCash = wdList.reduce((a, e) => a + e.amt, 0);
    m.cashIncome = cashBase + wdCash + m.convCash; // withdraw proceeds (brokerage, and the pre-tax IRA's non-Roth annual withdraw) are household cash income
    const expFromIncome = Math.min(expTotal, m.cashIncome);
    let expNeed = expTotal - expFromIncome;
    // (2) dividends, shared pro rata to each portfolio's ODIV
    const divRoom = x => Math.max(0, Math.min(x.odiv, x.avail - x.te - x.wd)); // a withdraw leaves less than the full dividend to take
    const poolOdiv = poolPf.reduce((a, x) => a + divRoom(x), 0);
    const expFromDiv = Math.min(poolOdiv, expNeed);
    if (poolOdiv > 0)
      poolPf.forEach(x => {
        x.divUsed = (expFromDiv * divRoom(x)) / poolOdiv;
      });
    expNeed -= expFromDiv;
    // (3) asset sales, shared pro rata to balance; a portfolio that runs out hands its remainder to the others
    const needBeforeSales = expNeed;
    let cand = woSteps ? [] : poolPf.filter(x => x.avail - x.divUsed - x.te - x.wd > 0.005),
      guard = 0; // (with a withdrawal order, the steps below do the selling)   // tax-exempt income is paid out of the same total return, so it is reserved before any sale
    while (expNeed > 0.005 && cand.length && guard++ < 8) {
      const B = cand.reduce((a, x) => a + x.bal, 0);
      let given = 0;
      const next = [];
      cand.forEach(x => {
        const room = Math.max(0, x.avail - x.divUsed - x.te - x.wd - x.sold),
          amt = Math.min((expNeed * x.bal) / B, room);
        x.sold += amt;
        given += amt;
        if (room - amt > 0.005) next.push(x);
      });
      expNeed -= given;
      cand = next;
    }
    // (4) pre-tax IRA, then (5) Roth IRA, for what the portfolios could not cover. Each is shared pro rata to balance across the
    // people's accounts. A pre-tax IRA withdraw is ordinary income (taxOn adds it, and the tax-expense iteration grosses it up); a Roth IRA
    // sale is tax-free. Withdrawn dollars have left the pre-tax IRA; the ones that are a Roth conversion sit in the Roth IRA the same year.
    const iraAvail = iraStart.map((b, i) => Math.max(0, b - (convMainByPerson[i] || 0)));
    const rothAvail = rothStart.map((b, i) => b + (convRothByPerson[i] || 0));
    const drawPro = (avail, need) => {
      const tot = avail.reduce((a, b) => a + b, 0),
        amt = Math.min(Math.max(0, need), tot);
      return avail.map(v => (tot > 0 ? (amt * v) / tot : 0));
    };
    let expFromSales,
      iraExpByPerson,
      rothExpByPerson,
      expFromIra,
      expFromRoth,
      expFromRe = 0,
      reShort = [];
    if (!woSteps) {
      expFromSales = needBeforeSales - Math.max(0, expNeed);
      iraExpByPerson = drawPro(iraAvail, expNeed);
      expFromIra = iraExpByPerson.reduce((a, b) => a + b, 0);
      expNeed -= expFromIra;
      rothExpByPerson = drawPro(rothAvail, expNeed);
      expFromRoth = rothExpByPerson.reduce((a, b) => a + b, 0);
      expNeed -= expFromRoth;
    } else {
      // The user's withdrawal order replaces (3)–(5) and the pro-rata sharing: the shortfall that dividends left is taken from the listed assets one at a
      // time, in order, each as far as it can go. Tax follows the asset: a portfolio sale realizes LTCG on its gain share (and must be a Living expense & income portfolio — payExp, as
      // always); a pre-tax IRA draw is ordinary income; a Roth IRA draw is tax-free; a property is sold whole (see reShortInfo).
      poolPf.forEach(x => {
        x.sold = 0;
      });
      expNeed = needBeforeSales;
      iraExpByPerson = people.map(() => 0);
      rothExpByPerson = people.map(() => 0);
      let sales = 0;
      for (const s of woSteps) {
        if (!(expNeed > 0.005)) break;
        if (s.t === 'pf') {
          const x = pfx[s.i][s.bi];
          if (!x || !x.active || !x.payExp) continue;
          const amt = Math.min(expNeed, Math.max(0, x.avail - x.divUsed - x.te - x.wd - x.sold));
          x.sold += amt;
          sales += amt;
          expNeed -= amt;
        } else if (s.t === 'ira') {
          const amt = Math.min(expNeed, iraAvail[s.i]);
          iraExpByPerson[s.i] += amt;
          expNeed -= amt;
        } else if (s.t === 'roth') {
          const amt = Math.min(expNeed, rothAvail[s.i]);
          rothExpByPerson[s.i] += amt;
          expNeed -= amt;
        } else {
          const c = reShortInfo(s.i, s.ri);
          if (!c) continue;
          const applied = Math.min(expNeed, c.value);
          expNeed -= applied;
          expFromRe += applied;
          reShort.push(Object.assign({}, c, {applied, excess: c.value - applied}));
        }
      }
      expFromSales = sales;
      expFromIra = iraExpByPerson.reduce((a, b) => a + b, 0);
      expFromRoth = rothExpByPerson.reduce((a, b) => a + b, 0);
    }
    const expUnfunded = Math.max(0, expNeed);
    // Realized LTCG = sold × gain fraction, for every portfolio (IDGT included, on its own sales).
    pfx.forEach(list =>
      list.forEach(x => {
        if (x) x.ltcg = (x.sold + x.wd) * x.f + (x.cgd || 0);
      })
    ); // a withdraw is a sale like any other; + the distributed LTCG (taxed whether or not anything is sold)
    const reShortGain = reShort.reduce((a, x) => a + x.gain, 0),
      reShortNiitExcl = reShort.reduce((a, x) => a + (x.niitExcl ? x.gain : 0), 0);
    let ltcgGross = reGainTotal + reShortGain + stockLtcg; // + the stock-option gains taxed as capital gains (Stock options card)
    pfx.forEach(list =>
      list.forEach(x => {
        if (x) ltcgGross += x.ltcg;
      })
    ); // portfolio sales' LTCG + the gain on a property sold this year (step 2)
    return {
      wdCash,
      expTotal,
      expFromIncome,
      expFromDiv,
      expFromSales,
      expFromIra,
      expFromRoth,
      expFromRe,
      expUnfunded,
      ltcgGross,
      iraExpByPerson,
      rothExpByPerson,
      reShort,
      reShortGain,
      reShortNiitExcl
    };
  }
  return runWaterfall;
}

// The year's tax solve: the solver's building blocks (a property sold to cover a shortfall, one pass of the expense funding waterfall, the tax for a given realized LTCG, the tax <-> LTCG fixed-point iteration), then the Roth conversion solve (bracket / itemized / LTC triggers included), the LTCG-bracket brokerage withdraws and the final tax pass. Advances the IRA / Roth balances with this year's draws.
function projYearSolveTax(c, k, m, carry, head, acct, income, pfv, pools, taxInp, resales) {
  const {curAges, inhSim, iraSim, married, passAges, people, rothSim, rows} = c;
  const {alive} = head;
  const {totalSS} = income;
  const {teIncome, wdList, wdRoom, setWd} = pools;
  const {filing, ssThresholdFactor, nonSSBase, ordBrk, qBrk} = taxInp;
  const {reGainTotal, reGainNiitExcl} = resales;
  const {taxOn} = projYearTaxModel(c, k, m, carry, head, acct, income, pools, taxInp, resales);
  const reShortInfo = projYearReShortInfoFn(c, k, head, pfv, resales);
  const convByPerson = people.map(() => 0),
    convMainByPerson = people.map(() => 0),
    convRothByPerson = people.map(() => 0); // every annual withdraw by its holder (taxed) / the part that leaves the person's own IRA / the part that is a Roth conversion (enters the holder's Roth IRA)
  const waterfallConv = {main: convMainByPerson, roth: convRothByPerson};
  const runWaterfall = projYearWaterfallFn(c, k, m, head, acct, income, pfv, pools, taxInp, resales, reShortInfo, waterfallConv);

  // ── Tax ↔ LTCG fixed-point iteration ──
  // T_{n+1} = Tax( LTCG( Waterfall( living + IRMAA + AUM fee + T_n ) ) ). More tax → more expenses → more shares
  // sold → more LTCG → more tax, but each extra tax dollar creates well under a dollar of new tax (LTCG is
  // taxed at ≤ ~24% including NIIT, and only the gain share of a sale is LTCG), so the map is a contraction:
  // the error shrinks ~4× per round and a few rounds settle it to the cent. Warm-started from last year's tax
  // (and, during the conversion search below, from the previous trial).
  let taxIn = k > 0 && rows[k - 1] ? (rows[k - 1].totalTax || 0) + (rows[k - 1].stateTax || 0) : 0;
  function solveTax(convTotal) {
    let it = 0,
      ok = false,
      w,
      t,
      saleTax = 0;
    while (it < TAX_MAX_ITERS) {
      w = runWaterfall(taxIn);
      t = taxOn(w.ltcgGross, convTotal, w.expFromIra, reGainTotal + w.reShortGain, reGainNiitExcl + w.reShortNiitExcl);
      it++;
      // The tax a property sale adds (this year's tax with the gain minus without it) is paid out of the sale, so the waterfall funds only the rest.
      // (A property sold to cover a shortfall is not netted here: its tax is an ordinary expense, paid by the same waterfall.)
      saleTax =
        reGainTotal > 0
          ? Math.max(
              0,
              t.totalTax +
                t.stateTax -
                (() => {
                  const u = taxOn(w.ltcgGross - reGainTotal, convTotal, w.expFromIra, w.reShortGain, w.reShortNiitExcl);
                  return u.totalTax + u.stateTax;
                })()
            )
          : 0;
      const funded = t.totalTax + t.stateTax - saleTax;
      if (Math.abs(funded - taxIn) < TAX_TOL) {
        ok = true;
        break;
      }
      taxIn = funded;
    }
    return {wf: w, tx: t, saleTax, iters: it, converged: ok};
  }

  // ── Roth conversion solve ──
  // 'fixed' IRAs convert their flat amount. 'bracket' IRAs convert as much as fits under BOTH limits entered (AND — the stricter limit
  // sets the amount), one person at a time in person order (each given the conversions already settled): the largest amount c in
  // [0, room after RMD] with
  //   • taxable ordinary income stays BELOW the chosen ordinary bracket, i.e. ≤ where that bracket starts (stop 0 = nothing converts;
  //     the first bracket's start is $0, which fills just the standard deduction; no-limit stop = no ceiling), and
  //   • MAGI (AGI + tax-exempt interest; the tax-free part of an annuity payout is not added) stays BELOW the IRMAA line labeled with the chosen Part B % (stop 0 = nothing converts; no-limit
  //     stop = no ceiling). IRMAA looks back two years, so this year's MAGI sets the premium of year k+2: it applies to anyone alive
  //     now and 63+ (on Medicare by then), using this year's filing status (the return that sets that premium).
  // Both measures rise with c, but c also moves taxable Social Security, the tax, the asset sales that fund it and so the realized LTCG
  // — a circular dependence — so each trial c runs the full tax ↔ LTCG iteration above, and the search over c is iterated too
  // (false position with bisection safeguards) until the largest feasible c is pinned to a few cents.
  // Conversion units: each person's own pre-tax IRA first, then every inherited pre-tax IRA still pending this year (converted by its current holder).
  // A unit has the conversion state the solve reads (live, rothOk, bal, trigger, started, room, fixed, mode) and `par`, the object holding its limits / trigger values.
  const convUnits = people.map((p, i) => ({i, main: true, sim: iraSim[i], par: p.ira}));
  people.forEach((p, i) =>
    inhSim[i].forEach((sm, ii) => {
      if (sm.open && sm.kind === 'ira') convUnits.push({i: sm.holder, main: false, sim: sm, par: p.inhIras[ii]});
    })
  );
  const convByUnit = convUnits.map(() => 0);
  const syncConv = () => {
    convByPerson.fill(0);
    convMainByPerson.fill(0);
    convRothByPerson.fill(0);
    m.convCash = 0;
    convUnits.forEach((u, ui) => {
      const v = convByUnit[ui];
      convByPerson[u.i] += v;
      if (u.main) convMainByPerson[u.i] += v;
      if (u.sim.toRoth) convRothByPerson[u.i] += v;
      else m.convCash += v;
    });
  };
  const convTotalOf = () => convByPerson.reduce((a, b) => a + b, 0);
  // Trigger starts: an IRA whose conversion start is 'bracket' / 'itemized' / 'ltc' and has not started yet checks its trigger against this year's
  // tax with NO conversion (everyone's conversion held at 0, so the test is on the household's own income and deductions). Once met it stays started.
  //   bracket  — taxable ordinary income stays at or below where the chosen bracket starts (same reading as the "below bracket" limit).
  //   itemized — the itemized deduction (LTC cost above the 7.5%-of-AGI floor), in today's $, exceeds the entered value.
  //   ltc      — the first LTC start has been reached (needs Long Term Care enabled).
  const trigPending = u => {
    const s = u.sim;
    return !!(s.trigger && !s.started && s.live && s.rothOk && s.bal > 0);
  };
  let noConvOrdTI = null,
    noConvItemized = null; // the no-conversion tax picture the triggers test (exported for reference)
  // Solved whenever a Roth conversion is possible this year (any start mode), so the export always shows the no-conversion picture.
  const trigLive = convUnits.some(u => u.sim.live && u.sim.rothOk && u.sim.bal > 0);
  if (trigLive) {
    const r0 = solveTax(0);
    noConvOrdTI = r0.tx.ordTI;
    noConvItemized = r0.tx.itemized;
    convUnits.forEach(u => {
      if (!trigPending(u)) return;
      const sim = u.sim;
      let go = false;
      if (sim.trigger === 'ltc') go = m.ltcStarted >= 1;
      else if (sim.trigger === 'bracket') {
        const b = Number(u.par.convStartBracket);
        go = r0.tx.ordTI <= convOrdTop(Number.isFinite(b) ? b : 24, ordBrk) + 0.005;
      } else go = r0.tx.itemized > (Number(u.par.convStartItemized) || 0);
      if (go) {
        sim.started = true;
        sim.startedK = k;
        sim.room = sim.bal;
        sim.fixed = Math.min(sim.convAmt, sim.room);
      }
    });
  }
  convUnits.forEach((u, ui) => {
    convByUnit[ui] = u.sim.fixed || 0;
  });
  syncConv();
  m.convTrials = 0;
  function convLimits(par) {
    const num = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const ordIn = num(par.convOrdPct),
      irmIn = num(par.convIrmaaPct);
    let ordTop = Infinity,
      magiCap = Infinity,
      ordOn = false,
      magiOn = false;
    if (ordIn != null) {
      ordOn = true;
      ordTop = convOrdTop(ordIn, ordBrk);
    }
    if (irmIn != null) {
      // This year's MAGI sets the IRMAA premium of year k+2, for anyone who will be on Medicare (65+) then. A person alive now and 63+ is
      // exposed whether or not they live to k+2 — so the limit keeps applying right up to the last years (no end-of-plan conversion
      // spike). The tier table is the one for THIS year's filing status, since this year's return is the one that sets that premium.
      const exposed = people.some((q, j) => curAges[j] + k < passAges[j] && curAges[j] + k + 2 >= 65);
      if (exposed) {
        magiCap = convMagiCap(irmIn, filing === 'married' ? IRMAA_MFJ : IRMAA_SGL);
        magiOn = true;
      }
    }
    return {ordTop, magiCap, ordOn, magiOn};
  }
  convUnits.forEach((u, ui) => {
    const sim = u.sim;
    if (sim.mode !== 'bracket' || !(sim.room > 0)) return;
    const lim = convLimits(u.par);
    if (!lim.ordOn && !lim.magiOn) {
      convByUnit[ui] = sim.room;
      syncConv();
      return;
    } // no limit applies (both sliders at "no limit", or only an IRMAA limit and nobody is IRMAA-exposed yet): convert it all
    // Headroom under the stricter active limit when person i converts c (negative = over a limit). Non-increasing in c.
    const slack = c => {
      convByUnit[ui] = c;
      syncConv();
      m.convTrials++;
      const r = solveTax(convTotalOf());
      const so = lim.ordOn ? lim.ordTop - r.tx.ordTI : Infinity,
        sm = lim.magiOn ? lim.magiCap - (r.tx.agi + teIncome) : Infinity;
      return Math.min(so, sm);
    };
    const hi = sim.room;
    let a = 0,
      fa = slack(0);
    if (fa < 0) {
      convByUnit[ui] = 0;
      syncConv();
      return;
    } // already over a limit before converting anything
    let b = hi,
      fb = slack(b);
    if (fb >= 0) {
      convByUnit[ui] = hi;
      syncConv();
      return;
    } // the whole balance fits
    let side = 0;
    for (let n = 0; n < 60 && b - a > 0.01; n++) {
      let c = a + ((b - a) * fa) / (fa - fb); // false position
      if (!(c > a && c < b) || n % 4 === 3) c = (a + b) / 2; // safeguard: bisect now and then / if the interpolation misbehaves
      const fc = slack(c);
      if (fc >= 0) {
        a = c;
        fa = fc;
        if (side === 1) fb /= 2;
        side = 1;
        if (fc < 0.005) break;
      } else {
        b = c;
        fb = fc;
        if (side === -1) fa /= 2;
        side = -1;
      }
    }
    convByUnit[ui] = a;
    syncConv(); // the largest amount known to fit
  });
  const rothConvByPerson = convByPerson.slice(); // the annual pre-tax IRA withdraw per holder (Roth conversion or not)
  const rothInByPerson = convRothByPerson.slice(); // the part of it that enters the holder's Roth IRA
  const iraConvByPerson = convMainByPerson.slice(); // the part of it that leaves each person's own pre-tax IRA (the rest leaves an inherited IRA, below)
  const rothConvTotal = convTotalOf();
  // ── Brokerage withdraws sized by an LTCG bracket ──
  // After the Roth conversions are settled, each 'bracket' withdraw (in portfolio order) sells the largest amount w for which the year's taxable income
  // (ordinary taxable income + qualified income: QDIV + net LTCG) stays within the top of the chosen LTCG bracket (0% / 15%; 20% = no limit = sell all that is
  // free). Like the conversion search, every trial w runs the full tax ↔ LTCG iteration, because w moves the LTCG, the tax, and the asset sales that tax funds.
  wdList.forEach(e => {
    if (e.mode !== 'bracket') return;
    const j = e.pct >= 20 ? -1 : e.pct >= 15 ? 1 : 0,
      top = j < 0 ? Infinity : qBrk[j].lim;
    const hi = wdRoom(e);
    if (!(hi > 0)) return;
    // "Accept NIIT" unchecked (default): the sale must also keep MAGI (AGI) at or under the NIIT threshold, so it adds no Net Investment Income Tax. A portfolio with no
    // unrealized gain realizes nothing (no new net investment income), so it is not capped by NIIT.
    const niitTop =
      !state.pfWithdraw.acceptNiit && e.x.f > 0 ? niitThreshold(filing, ssThresholdFactor, state.futureTax, THIS_YEAR + k) : Infinity;
    // "Accept Social Security tax torpedo" unchecked (default): the sale must not raise this year's taxable Social Security above what it is before this portfolio sells
    // (a sale's LTCG is in provisional income, so inside the 50% / 85% phase-in each extra dollar makes up to 85c of Social Security taxable). Taxable SS only rises with the sale,
    // so the limit is the value at w = 0. Once taxable SS is already at its cap (85%), or provisional income is under the base threshold, there is room up to that point.
    const noTorpedo = !state.pfWithdraw.acceptTorpedo && totalSS > 0;
    if (!isFinite(top) && !isFinite(niitTop) && !noTorpedo) {
      setWd(e, hi);
      return;
    }
    let ssTop = Infinity;
    if (noTorpedo) {
      setWd(e, 0);
      ssTop = solveTax(rothConvTotal).tx.taxableSS + 0.01;
    }
    const slack = w => {
      setWd(e, w);
      const r = solveTax(rothConvTotal);
      return Math.min(
        isFinite(top) ? top - (r.tx.ordTI + r.tx.qualTaxable) : Infinity,
        isFinite(niitTop) ? niitTop - r.tx.agi : Infinity,
        ssTop - r.tx.taxableSS
      );
    };
    let a = 0,
      fa = slack(0);
    if (fa < 0) {
      setWd(e, 0);
      return;
    } // already over the bracket before selling anything
    let b = hi,
      fb = slack(b);
    if (fb >= 0) {
      setWd(e, hi);
      return;
    } // everything free fits
    let side = 0;
    for (let n = 0; n < 60 && b - a > 0.01; n++) {
      let c = a + ((b - a) * fa) / (fa - fb);
      if (!(c > a && c < b) || n % 4 === 3) c = (a + b) / 2;
      const fc = slack(c);
      if (fc >= 0) {
        a = c;
        fa = fc;
        if (side === 1) fb /= 2;
        side = 1;
        if (fc < 0.005) break;
      } else {
        b = c;
        fb = fc;
        if (side === -1) fa /= 2;
        side = -1;
      }
    }
    setWd(e, a); // the largest amount known to fit
  });
  const fin = solveTax(rothConvTotal);
  const wf = fin.wf,
    tx = fin.tx,
    taxIters = fin.iters,
    taxConverged = fin.converged,
    reSaleTax = fin.saleTax;
  // Advance the IRA / Roth balances one year now that this year's expense draws are known (conversion and draw both leave the pre-tax IRA;
  // the conversion enters the Roth IRA, and the Roth draw leaves it).
  people.forEach((p, i) => {
    iraSim[i].post(k, iraConvByPerson[i], wf.iraExpByPerson[i], income.pretaxByPerson[i]);
    rothSim[i].post(k, rothInByPerson[i] + income.rothContribByPerson[i], wf.rothExpByPerson[i]);
  });
  // Inherited IRAs: take this year's conversion out of what is left after the withdrawal, then grow it.
  convUnits.forEach((u, ui) => {
    if (!u.main) u.sim.convOut = convByUnit[ui];
  });
  inhSim.forEach(list =>
    list.forEach(sm => {
      if (!sm.open) return;
      sm.bal = Math.max(0, sm.bal - (sm.convOut || 0)) * (1 + gk(sm.g, 'inh:' + sm.holder + ':' + sm.name, k, sm.gch));
      sm.convOut = 0;
      sm.eoy = sm.bal;
      if (k >= sm.kS + INH_IRA_YEARS) sm.done = true;
    })
  );
  const iraExpByPerson = wf.iraExpByPerson,
    iraExpTotal = wf.expFromIra,
    rothExpByPerson = wf.rothExpByPerson,
    rothExpTotal = wf.expFromRoth;
  const nonSSOrdinary = nonSSBase + rothConvTotal + iraExpTotal;
  // wf was funded with `taxIn`; tx is the tax that wf produces (they differ by < TAX_TOL once converged).
  const expTax = taxIn;
  // Split of the income-tax expense into its state and federal parts (a property sale's tax, already netted out of expTax, is shared pro rata).
  const taxBoth = (tx.totalTax || 0) + (tx.stateTax || 0);
  const expTaxState = taxBoth > 0 ? Math.min(expTax, (expTax * (tx.stateTax || 0)) / taxBoth) : 0;
  const expTaxFed = expTax - expTaxState;
  const {expTotal, expFromIncome, expFromDiv, expFromSales, expFromIra, expFromRoth, expFromRe, expUnfunded} = wf;
  return {
    taxOn,
    convMainByPerson,
    noConvOrdTI,
    noConvItemized,
    rothConvByPerson,
    rothInByPerson,
    rothConvTotal,
    wf,
    tx,
    taxIters,
    taxConverged,
    reSaleTax,
    iraExpByPerson,
    iraExpTotal,
    rothExpByPerson,
    rothExpTotal,
    nonSSOrdinary,
    expTax,
    expTaxFed,
    expTaxState,
    expTotal,
    expFromIncome,
    expFromDiv,
    expFromSales,
    expFromIra,
    expFromRoth,
    expFromRe,
    expUnfunded
  };
}
