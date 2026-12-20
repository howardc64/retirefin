'use strict';
// projection
// PROJECTION ENTRY — IRA stretch years, computeProjection() (the year loop) and the age-axis name helpers.
// Part of the projection engine (split out of the former single compute/projection.js; load order in index.html: projectionCore, projectionSims, projectionYear, projectionTax, projectionClose, projection).

// Legacy 'stretch' years after the household's last passing (STRETCH_YEARS): see the comment above for what carries on. Returns the stretch rows ([] when nothing continues).
// ── Legacy "stretch": the 10 years after the household's last passing (STRETCH_YEARS). Two things carry on, with no
// expenses, withdrawals or RMDs modeled (heirs' own taxes are out of scope):
//   • every non-IDGT brokerage portfolio still holding a balance in the last row keeps compounding at its own real
//     growth rate, with its basis stepped up to value at the passing (spec §4.6) and then eroding by inflation, so
//     the unrealized gain in these years is only growth since the passing. IDGT portfolios are outside the estate
//     and stop at the last row, as before.
//   • any pre-tax / Roth IRA with its own "IRA stretch" checkbox on (`ira.stretch` / `roth.stretch`) and a balance.
// These are NOT projection rows (income/tax charts and the Excel summary never see them); they're returned
// separately as `stretch` for the asset chart / export. Stretch year 1 is the balance at the passing itself.
function projStretch({inflation, people, curAges, idxP0, rows}) {
  const stretch = [];
  if (rows.length) {
    const last = rows[rows.length - 1];
    const gIra = people.map(p => realGrowth(p.ira.growth, inflation));
    const gRoth = people.map(p => (p.roth && p.roth.growth ? realGrowth(p.roth.growth, inflation) : 0));
    const gPf = people.map(p => (p.brokerage || []).map(b => realGrowth(b.growth, inflation)));
    const gRe = people.map(p => (p.realEstate || []).map(r => realGrowth(r.growth, inflation)));
    let any = false;
    for (let n = 1; n <= STRETCH_YEARS; n++) {
      const k = last.k + n,
        ages = curAges.map(a => a + k);
      // A pre-tax IRA / Roth IRA kept by heirs (`acct.stretch`): the last row's balance compounding for n more years; 0 for anything else.
      const stretched = (acct, b, g) => (acct && acct.enabled && acct.stretch && b > 0 ? b * Math.pow(1 + g, n) : 0);
      const iraBalByPerson = people.map((p, i) => stretched(p.ira, last.iraBalByPerson[i] || 0, gIra[i]));
      const rothBalByPerson = people.map((p, i) => stretched(p.roth, last.rothBalByPerson[i] || 0, gRoth[i]));
      // null = this portfolio does not continue (IDGT, disabled, or already gone at the last row).
      const portfoliosByPerson = (last.portfoliosByPerson || []).map((list, i) =>
        list.map((e, bi) => {
          if (!e || e.idgt || !(e.balance > 0)) return null;
          const g = gPf[i][bi],
            balance = e.balance * Math.pow(1 + g, n),
            basis = (e.balance * (1 + g)) / Math.pow(1 + inflation, n - 1);
          any = true;
          return {
            id: e.id,
            name: e.name,
            balance,
            idgt: false,
            aum: false,
            payExp: false,
            feeDrag: 0,
            ltcg: 0,
            tracked: true,
            basis: Math.min(basis, balance),
            unrealizedGain: Math.max(0, balance - basis),
            steppedUp: n === 1,
            divUsed: 0,
            divReinvested: 0,
            sold: 0,
            growthPct: g * 100,
            netGrowthPct: g * 100
          };
        })
      );
      // Real estate still held at the last row carries on like a non-IDGT portfolio: basis stepped up at the passing, then eroding by inflation.
      const realEstateByPerson = (last.realEstateByPerson || []).map((list, i) =>
        list.map((e, ri) => {
          if (!e || !(e.balance > 0)) return null;
          const g = gRe[i][ri],
            balance = e.balance * Math.pow(1 + g, n),
            basis = (e.balance * (1 + g)) / Math.pow(1 + inflation, n - 1);
          any = true;
          return {
            id: e.id,
            name: e.name,
            balance,
            basis: Math.min(basis, balance),
            unrealizedGain: Math.max(0, balance - basis),
            steppedUp: n === 1,
            growthPct: g * 100
          };
        })
      );
      if (iraBalByPerson.some(v => v > 0) || rothBalByPerson.some(v => v > 0)) any = true;
      stretch.push({
        k,
        stretchYear: n,
        age0: ages[idxP0],
        ages,
        alive: ages.map(() => false),
        iraBalByPerson,
        rothBalByPerson,
        portfoliosByPerson,
        realEstateByPerson
      });
    }
    if (!any) stretch.length = 0;
  }
  return {stretch};
}

// ── computeProjection(): one projection row per year, in today's $ ──
// Set-up (above): the household facts and the account simulators (proj* functions: Social Security, IRAs, Roth IRAs, inherited IRAs, annuities, portfolio and
// property state, event rows, withdrawal order). Then, for each year k, a fixed pipeline of phase functions (projYear*); each reads what it needs and returns the
// values later phases use, as a named group object:
//   c      the set-up above, read-only (people, ages, simulators, `rows` so far …)
//   carry  state that lives across years (SCGL carry-forward, guardrail multiplier and rates)
//   m      this year's mutable record: the few values that several phases write, or that a closure reads before the phase that defines them has run
//   head, acct, income, pfv, aumG, pools, taxInp, resales, solved, taxRes, excess, pfEnd, closing   the groups returned by the phases of the same names
// Every phase keeps the original statements unchanged: the tax <-> LTCG fixed-point iteration lives in projYearSolveTax, the year's output row in projYearRow.
function computeProjection() {
  const carry = {scglRemaining: undefined, gMult: undefined, gIwr: undefined, gCutYears: undefined};
  const inflation = state.inflation;
  GROWTH_REC = REC_RATES ? [] : null;
  const married = state.filingStatus === 'married';
  const people = married ? state.people : [state.people[0]];
  const curAges = people.map(p => currentAge(p));
  const passAges = people.map(p => (state.passing[p.id] != null ? state.passing[p.id] : 95));
  const idxP0 = married ? (curAges[0] >= curAges[1] ? 0 : 1) : 0;
  const yearsToProject = Math.max(1, Math.ceil(Math.max(...people.map((p, i) => passAges[i] - curAges[i]))));

  // ── Social Security: own/spousal amount at claim, per person (monthly, today's $) ──
  const {ssMonthly} = projSocialSecurity({married, people, curAges});

  // ── Pre-tax IRA / 401(k) RMD schedule, plus optional annual withdraw (optionally a Roth conversion) ──
  const {iraW, iraBal, iraSim} = projIraSims({inflation, married, people, curAges, passAges});

  // ── Roth IRA: tax-free growth, funded by its starting balance plus any Roth conversion
  const {rothBal, rothSim, rothW} = projRothSims({inflation, married, people, curAges, passAges});

  // ── Inherited IRAs (Inheritance card: pre-tax IRA / Roth IRA from another plan) ──
  const {inhSim} = projInheritedIras({inflation, people});

  // ── Annuities (per person, any number) ──
  const {annuityRun, qlacStart, qlacUsed, qlacRoom} = projAnnuities({inflation, married, people, curAges, passAges, yearsToProject});

  // ── Pension / rental: always per-person ──
  const {personAgedItemActive} = projPersonAgedItemActive({inflation, married, people, curAges, passAges});

  // ── Brokerage portfolio balances (today's $) ──
  const {lastPassRow, swapRow, pfState, reState} = projPortfolioState({people, curAges, passAges});
  // Selling a property (optional, per property; default never). The row it is sold in, by `sellMode`:
  const {lastRowK, reSaleRow} = projEventRows({people, curAges, passAges, lastPassRow});

  // ── Suspended Capital-Gain Loss (SCGL) carryforward, spec §4.5/§8.3 ──
  // A household-level pool (today's $) that shields realized LTCG from tax, dollar-for-dollar,
  // until it's exhausted. Tracked as a running balance across years, consumed before growth/
  // inflation considerations apply (it's a fixed today's-$ pool, not itself inflation-adjusted).
  carry.scglRemaining = state.scglEnabled === false ? 0 : Math.max(0, Number(state.scgl) || 0); // unchecked Enable → no SCGL

  // ── Expense-shortfall withdrawal order (Expenses panel → "Expense shortfall withdrawal order") ──
  const {woSteps} = projWithdrawOrder({people});

  const sumArr = a => a.reduce((x, y) => x + y, 0);
  // Stock option releases still to come (those dated before today are dropped), per person and year row: see compute/stockOptions.js.
  const stockToday0 = stockToday();
  const stockRel = people.map(p => stockReleasesByRow(p, stockToday0));
  const rows = [];
  // Spending guardrails (state.guardrail; null = off, and then nothing below changes). gMult = the multiplier on the discretionary part of living expenses
  // (1 = the plan's amount), decided at the END of each year for the next one. iwr = the initial withdrawal rate the later rates are compared with.
  const G = state.guardrail && state.guardrail.enabled ? state.guardrail : null;
  carry.gMult = 1;
  carry.gIwr = G && G.iwrMode === 'target' && Number(G.targetWR) > 0 ? Number(G.targetWR) / 100 : null;
  carry.gCutYears = 0;
  const c = {
    annuityRun,
    qlacStart,
    qlacUsed,
    qlacRoom,
    curAges,
    G,
    idxP0,
    inflation,
    inhSim,
    iraBal,
    iraSim,
    iraW,
    lastRowK,
    married,
    passAges,
    people,
    personAgedItemActive,
    pfState,
    reSaleRow,
    reState,
    rothBal,
    rothSim,
    rothW,
    rows,
    ssMonthly,
    stockRel,
    sumArr,
    swapRow,
    woSteps
  };
  for (let k = 0; k <= yearsToProject; k++) {
    const ages = people.map((p, i) => curAges[i] + k);
    const alive = people.map((p, i) => ages[i] < passAges[i]);
    if (!alive.some(Boolean)) break;
    const head = {ages, alive};
    const m = {
      gBal0: undefined,
      cashIncome: undefined,
      convCash: undefined,
      expLtc: undefined,
      ltcStarted: undefined,
      convTrials: undefined,
      embeddedGain: undefined,
      embeddedGainIdgt: undefined
    };
    const acct = projYearAccounts(c, k, m, head);
    const income = projYearIncome(c, k, head);
    const pfv = projYearPortfolios(c, k, head);
    const aumG = projYearIrmaaAum(c, k, head, acct, pfv);
    const pools = projYearPools(c, k, m, acct, income, pfv, aumG);
    const taxInp = projYearTaxInputs(c, k, m, carry, head, income, pfv, aumG);
    const resales = projYearPropertySales(c, k, head, pfv);
    const solved = projYearSolveTax(c, k, m, carry, head, acct, income, pfv, pools, taxInp, resales);
    const taxRes = projYearTaxResult(c, k, m, carry, income, taxInp, solved);
    const excess = projYearExcessAndMarginal(c, m, income, pools, taxInp, resales, solved, taxRes);
    const pfEnd = projYearPortfolioEnd(c, pfv, resales, solved);
    const closing = projYearCloseBooks(c, k, m, head, pfv, pools, resales, solved, taxRes, pfEnd);
    rows.push(projYearRow(c, k, m, carry, head, acct, income, aumG, pools, taxInp, resales, solved, taxRes, excess, pfEnd, closing));
  }
  // ── Legacy "stretch" years after the last passing (see projStretch) ──
  const {stretch} = projStretch({inflation, people, curAges, idxP0, rows});
  const rates = GROWTH_REC;
  GROWTH_REC = null;
  // rates[k][assetKey] = real (today's $) growth in year row k; inflRate[k] = that year's inflation (the trial's own in a Monte Carlo trial): nominal = (1+real)(1+inflRate)-1
  return {rows, stretch, people, idxP0, married, rates, inflRate: rates ? rows.map((r, i) => infAt(i, inflation)) : null};
}

function displayPersonName(person, idx) {
  const entered = person && typeof person.name === 'string' ? person.name.trim() : '';
  return entered || `Person ${idx + 1}`;
}
function p0Name(proj) {
  return displayPersonName(proj.people[proj.idxP0], proj.idxP0);
}
// X-axis title shared by every age-axis chart: the older person's (P0's) name, then the younger person's, then "age", e.g. "Alice, Bob age" (one person: "Alice age").
// On the charts the older name is drawn black and the younger dark blue (ageAxisTitle plugin, overlayPlugin.js); this is the plain-text form (Excel, tooltips, other charts).
function ageAxisNames(proj) {
  if (!proj || !proj.people) return [];
  const n = proj.rows && proj.rows[0] && proj.rows[0].ages ? proj.rows[0].ages.length : proj.people.length,
    io = proj.idxP0 || 0,
    out = [displayPersonName(proj.people[io], io)];
  if (n > 1) {
    const iy = io === 0 ? 1 : 0;
    out.push(displayPersonName(proj.people[iy], iy));
  }
  return out;
}
function ageAxisLabel(proj) {
  return proj ? ageAxisNames(proj).join(', ') + ' age' : 'Age';
}
