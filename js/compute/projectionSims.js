'use strict';
// projectionSims
// PROJECTION SIMULATORS — Social Security, IRA / Roth / inherited-IRA / annuity simulators, portfolio state, event rows, withdraw order.
// Part of the projection engine (split out of the former single compute/projection.js; load order in index.html: projectionCore, projectionSims, projectionYear, projectionTax, projectionClose, projection).

// Social Security: each person's own / spousal monthly amount at claim (today's $), {own, claimAgeEff, …}[] by person.
function projSocialSecurity({married, people, curAges}) {
  const ssMonthly = people.map((p, i) => {
    const s = p.ss;
    if (!s.enabled) return {own: 0, claimAgeEff: Infinity};
    if (s.started) return {own: s.pia, claimAgeEff: curAges[i]};
    const own = s.pia * ssOwnFactor(s.claimAge, s.fra);
    return {own, pia: s.pia, fra: s.fra, claimAgeEff: s.claimAge};
  });
  if (married && people.length === 2) {
    for (let i = 0; i < 2; i++) {
      const other = 1 - i,
        s = people[i].ss,
        so = people[other].ss;
      if (s.enabled && !s.started && so.enabled) {
        const otherPIA = so.pia;
        const spousalFRA = 0.5 * otherPIA;
        const spousalAtClaim = spousalFRA * ssSpousalFactor(s.claimAge, s.fra);
        ssMonthly[i].own = Math.max(ssMonthly[i].own, spousalAtClaim);
      }
    }
  }
  return {ssMonthly};
}

// The annual withdraw of a pre-tax account (the Pre-tax IRA card, and an inherited pre-tax IRA, which has exactly the same fields: conv, convMode, convStartMode…), shared by both sims.
// `toRoth` = the withdraw is a Roth conversion (needs the holder's Roth IRA `roth` to be on; false = an ordinary withdraw, which needs nothing).
// Returns {rothOk: the withdraw is possible, mode: 'fixed' | 'bracket', convAmt: the fixed $ amount (today's $; 0 in bracket mode or when not possible)}.
function convPlan(a, toRoth, roth) {
  const rothOk = toRoth ? !!(roth && roth.enabled) : true;
  const mode = rothOk && a.convMode === 'bracket' ? 'bracket' : 'fixed';
  return {rothOk, mode, convAmt: rothOk && mode === 'fixed' ? Math.max(0, Number(a.conv) || 0) : 0};
}
// A trigger start ('bracket' | 'itemized' | 'ltc') is not age based: the year loop decides, once that year's tax picture is known, whether it is met; null for the age-based starts.
function convTrigger(cMode) {
  return cMode === 'bracket' || cMode === 'itemized' || cMode === 'ltc' ? cMode : null;
}

// Who holds person i's pre-tax IRA (`acct` = p.ira) or Roth IRA (`acct` = p.roth) in year k: the one place that decides it, used by both simulators below.
//   who 'owner'   the owner is alive.
//       'spouse'  the owner has passed, the account is marked "inherited by spouse" (`bene`) and the spouse is alive: the household still holds it (the pre-tax IRA's RMD then follows the spouse's age).
//       'stretch' passed, no living spouse takes it, "IRA stretch" (`stretch`) is checked: held by heirs, no withdrawals, still compounding (STRETCH_YEARS more after the last row, see projStretch).
//       'done'    passed and nothing continues: the account ends.
// Also returns the owner's and the spouse's age in year k (the spouse's is Infinity for a single filer).
function acctHolderIn({married, people, curAges, passAges}, i, k, acct) {
  const ownerAge = curAges[i] + k,
    ownerAlive = ownerAge < passAges[i],
    otherIdx = 1 - i,
    spouseAge = married && people.length === 2 ? curAges[otherIdx] + k : Infinity,
    spouseAlive = married && people.length === 2 && spouseAge < passAges[otherIdx];
  const who = ownerAlive ? 'owner' : acct.bene && spouseAlive ? 'spouse' : acct.stretch ? 'stretch' : 'done';
  return {who, ownerAge, spouseAge};
}
// One year of growth on a balance: bal × (1 + the year's real return `gk` gives this account). Shared by the IRA and Roth simulators (stretch years and post()).
function growAcct(bal, g, key, k, change) {
  return bal * (1 + gk(g, key, k, change));
}

// Pre-tax IRA / 401(k) simulators, one per person: RMD schedule plus the optional annual withdraw / Roth conversion, stepped a year at a time with pre(k) then post(k, conv, draw). Also returns the per-person withdrawal and balance records the year loop reads.
//
// The "annual Roth conversion" settings are an annual WITHDRAW from the pre-tax IRA (all parameters unchanged). `ira.convToRoth` (default true): checked = the
// withdrawn amount is a Roth conversion (it moves into the holder's Roth IRA, which must be enabled); unchecked = it is an ordinary withdrawal (taxed the same
// way, but it becomes household cash income and needs no Roth IRA). Internally the names conv* / rothConv* still mean "this annual withdraw".
// Continue RMDs after an owner's death by transferring the remaining
// balance to the spouse when the IRA is marked to continue to spouse.
// A Roth conversion moves money out of the pre-tax IRA and into this person's Roth IRA each year the pre-tax IRA still has a
// balance (from the conversion start age, independent of the RMD/withdrawal age window) as long as the Roth IRA below is enabled;
// the converted amount is added to ordinary income for tax purposes (§9.4). Two modes (`ira.convMode`):
//   'fixed'   — a flat today's-$ amount per year (spec §4.4), capped at the balance left after the RMD.
//   'bracket' — as much as fits under the IRMAA % and ordinary-bracket % entered. That depends on the year's other income, taxable
//               Social Security, realized LTCG and the tax itself, so it is solved inside the year loop (see "Roth conversion
//               solve" below); the IRA / Roth balances are therefore advanced one year at a time: pre(k) = RMD and start-of-year
//               balances, post(k, conv) = apply the conversion and grow. Every other mode behaves exactly as when the whole
//               schedule was simulated up front.
function projIraSims({inflation, married, people, curAges, passAges}) {
  const hh = {married, people, curAges, passAges}; // the household facts acctHolderIn needs
  const iraW = people.map(() => ({})),
    iraBal = people.map(() => ({})),
    iraConv = people.map(() => ({}));
  const iraSim = people.map((p, i) => {
    const sim = {
      bal: 0,
      done: true,
      open: false,
      room: 0,
      fixed: 0,
      mode: 'fixed',
      trigger: null,
      started: false,
      startedK: null,
      live: false,
      rothOk: false,
      toRoth: true,
      convAmt: 0,
      pre() {},
      post() {}
    };
    if (!p.ira.enabled) return sim;
    sim.bal = Number(p.ira.balance) || 0;
    sim.done = false;
    const [startAge, ownerEndAge] = resolveAgeRange(p.ira.ar, p);
    const g = realGrowth(p.ira.growth, inflation);
    const toRoth = p.ira.convToRoth !== false;
    const {rothOk, mode: convMode, convAmt} = convPlan(p.ira, toRoth, p.roth);
    sim.toRoth = toRoth;
    sim.mode = convMode;
    // Conversion start: 'rmd' (default) = the IRA's own Start age (the RMD start), 'now' = today, 'custom' = ira.convStart.
    // Never earlier than the owner's current age.
    // Trigger starts ('bracket' | 'itemized' | 'ltc') are not age based: the year loop below decides, once that year's tax picture is known,
    // whether the trigger is met; from then on (`started`) the IRA converts every year like 'now' would.
    const cMode = p.ira.convStartMode || 'rmd';
    sim.trigger = convTrigger(cMode);
    sim.rothOk = rothOk;
    sim.convAmt = convAmt;
    const convStartAge = Math.max(
      curAges[i],
      cMode === 'custom' ? Number(p.ira.convStart) || 0 : cMode === 'now' || sim.trigger ? 0 : startAge
    );
    // Start of year k: AUM balance, RMD, and the room left for a conversion. `open` = a conversion decision is pending (post() finishes the year).
    sim.pre = function (k) {
      sim.open = false;
      sim.room = 0;
      sim.fixed = 0;
      sim.live = false;
      if (sim.done) return;
      const {who, ownerAge, spouseAge} = acctHolderIn(hh, i, k, p.ira);

      // While the owner is alive, use the owner's RMD schedule and the
      // owner's configured end age.  Once the owner passes, an IRA marked
      // for spouse continuation becomes an inherited IRA and keeps paying
      // RMDs while the spouse is alive.  Crucially, the owner's passing age
      // is NOT reused as the inherited IRA's end age. Conversions stop at death.
      if (who !== 'owner') {
        iraConv[i][k] = 0;
        if (who !== 'spouse') {
          // Not (or no longer) inherited by a living spouse. Normally the account ends here; with the
          // "IRA stretch" box checked it is instead held by heirs: no RMDs/withdrawals, still compounding
          // (through the last passing here, then STRETCH_YEARS more in the stretch block at the end).
          if (who === 'done') {
            sim.done = true;
            return;
          }
          iraW[i][k] = 0;
          sim.bal = growAcct(sim.bal, g, 'ira:' + p.id, k, p.ira.growth);
          iraBal[i][k] = sim.bal;
          return;
        }
        if (sim.bal <= 0) {
          iraW[i][k] = 0;
          iraBal[i][k] = 0;
          return;
        }
        const div = rmdDivisor(spouseAge);
        const wd = div ? Math.min(sim.bal / div, sim.bal) : 0;
        iraW[i][k] = wd;
        sim.bal = Math.max(0, sim.bal - wd);
        sim.open = true; // growth is applied in post(), after any draw to pay household expenses (no conversion: room and fixed stay 0)
        return;
      }

      if (ownerAge >= ownerEndAge) {
        iraW[i][k] = 0;
      } else if (ownerAge >= startAge && sim.bal > 0) {
        const div = rmdDivisor(ownerAge),
          wd = div ? Math.min(sim.bal / div, sim.bal) : 0;
        iraW[i][k] = wd;
        sim.bal = Math.max(0, sim.bal - wd);
      } else {
        iraW[i][k] = 0;
      }
      sim.open = true;
      sim.live = true;
      sim.room = (sim.trigger ? sim.started : ownerAge >= convStartAge) ? sim.bal : 0; // the most that could be converted this year
      sim.fixed = Math.min(convAmt, sim.room); // 'fixed' mode amount (0 for 'bracket' mode)
    };
    // `draw` = pre-tax IRA withdrawn this year to pay household expenses once the portfolios are exhausted (expense funding waterfall below).
    // `contrib` = this year's pre-tax IRA/401(k) contribution from the wage (Wage card): it is added with the year's growth, after the withdraw and conversion are taken out.
    sim.post = function (k, conv, draw, contrib) {
      if (!sim.open) return;
      iraConv[i][k] = conv;
      sim.bal = growAcct(Math.max(0, sim.bal - conv - (draw || 0) + (contrib || 0)), g, 'ira:' + p.id, k, p.ira.growth);
      iraBal[i][k] = sim.bal;
    };
    return sim;
  });
  return {iraW, iraBal, iraSim};
}

// Planned distribution from a Roth account ("Distribution" on the Roth IRA card and on inherited Roth IRAs; both use these two functions).
// The "steady" schedule is ROTH_STEADY_YEARS (10) long on the Roth IRA card; an inherited Roth IRA has to be empty at its 10-year deadline, so it passes the years left to that.
const ROTH_STEADY_YEARS = 10;
// 'steady' = the 10-year complete steady distribution: equal yearly amounts in today's $ (at the account's expected real growth `g`) that leave exactly nothing after the last year. `left` = the years
//   still to pay, this one included. The amount is re-worked every year from the balance then left and the years remaining (growth is credited after the withdrawal, so each payment is an annuity-due
//   of the balance), so a year of unexpected returns (Monte Carlo, stress tests) moves the later amounts instead of leaving money behind or running short; the last year takes whatever is left.
// 'pct'    = a fixed share of the start-of-year balance each year (the account shrinks but never runs out by itself; `left` is not used).
function rothDistAmount(dist, g, left, bal) {
  if (!(bal > 0)) return 0;
  if (dist.mode === 'pct') return Math.min(bal, (bal * Math.min(100, Math.max(0, Number(dist.pct) || 0))) / 100);
  if (dist.mode !== 'steady' || !(left >= 1)) return 0;
  if (left <= 1) return bal;
  if (!(g > -0.999) || Math.abs(g) < 1e-9) return bal / left;
  const v = 1 / (1 + g);
  return Math.min(bal, (bal * (1 - v)) / (1 - Math.pow(v, left)));
}
// A planned distribution is on, and the account's holder (`age`) has reached its start ('now' = from the start; 'custom' = the first year the holder's age reaches `dist.start`).
function rothDistReady(dist, age) {
  if (dist.mode !== 'steady' && dist.mode !== 'pct') return false;
  return dist.startMode !== 'custom' || age >= (Number(dist.start) || 0);
}

// Roth IRA simulators, one per person, stepped like the pre-tax IRA (pre(k) then post(k, conv, draw)).
//
// amount converted from the matching pre-tax IRA above this year. No RMDs are modeled. Two withdrawals come out: the owner's planned distribution (`roth.dist`, taken in pre(k) like an RMD;
// tax-free household cash, see rothDistAmount) and the last-resort draw that pays household expenses once the portfolios and the
// pre-tax IRA are exhausted. It otherwise grows until its owner (or, if "continues to spouse", the
// surviving spouse) passes. Stepped like the pre-tax IRA: pre(k) then post(k, conv).
// The distribution starts in the first year the owner's age reaches `dist.start` ('custom'; 'now' = this year) with a balance, and runs while the household holds the account (the owner, or the
// spouse after a "continues to spouse" passing). It stops with the account when it ends at the passing, and is not taken from the heirs' IRA-stretch years. 'steady' ends after its 10th year.
function projRothSims({inflation, married, people, curAges, passAges}) {
  const hh = {married, people, curAges, passAges}; // the household facts acctHolderIn needs
  const rothBal = people.map(() => ({}));
  const rothW = people.map(() => ({})); // the planned distribution of each year, by person (row k)
  const rothSim = people.map((p, i) => {
    const sim = {bal: 0, done: true, open: false, wd: 0, pre() {}, post() {}};
    if (!(p.roth && p.roth.enabled)) return sim;
    sim.bal = Number(p.roth.balance) || 0;
    sim.done = false;
    const g = realGrowth(p.roth.growth, inflation);
    const dist = Object.assign(defaultRothDist(), p.roth.dist || {});
    sim.dStartK = null; // the year the distribution began
    // This year's planned distribution: taken from the start-of-year balance, before growth.
    const distribute = (k, ownerAge) => {
      if (!(sim.bal > 0) || !rothDistReady(dist, ownerAge)) return;
      if (sim.dStartK == null) sim.dStartK = k;
      const w = Math.min(sim.bal, rothDistAmount(dist, g, ROTH_STEADY_YEARS - (k - sim.dStartK), sim.bal));
      sim.wd = w;
      sim.bal -= w;
      rothW[i][k] = w;
    };
    sim.pre = function (k) {
      sim.open = false;
      sim.wd = 0;
      rothW[i][k] = 0;
      if (sim.done) return;
      const {who, ownerAge} = acctHolderIn(hh, i, k, p.roth);

      if (who !== 'owner') {
        if (who !== 'spouse') {
          // Same "IRA stretch" rule as the pre-tax IRA above: held by heirs and still compounding.
          if (who === 'done') {
            sim.done = true;
            return;
          }
          sim.bal = growAcct(sim.bal, g, 'roth:' + p.id, k, p.roth.growth);
          rothBal[i][k] = sim.bal;
          return;
        }
        distribute(k, ownerAge); // inherited by the living spouse: the schedule carries on
        sim.open = true; // inherited by the living spouse: growth is applied in post(), after any draw to pay household expenses
        return;
      }
      distribute(k, ownerAge);
      sim.open = true;
    };
    sim.post = function (k, conv, draw) {
      if (!sim.open) return; // `conv` = everything that enters the account this year: Roth conversions and the Roth IRA/401(k) contribution from the wage
      sim.bal = growAcct(Math.max(0, sim.bal + conv - (draw || 0)), g, 'roth:' + p.id, k, p.roth.growth);
      rothBal[i][k] = sim.bal;
    };
    return sim;
  });
  return {rothBal, rothSim, rothW};
}

// Inherited pre-tax / Roth IRAs (Inheritance card): one simulator per inherited account, emptied by the 10th year after it arrives.
//
// Each arrives in its start row with its balance (today's $), grows at its own real rate, and must be emptied by the end of the 10th year after it
// arrived (the original owner's passing). The schedule is automatic — there is no withdraw option:
//   • the deceased had already started RMDs (`rmdStarted`, set from the source plan on import; pre-tax only): from the year after arrival the current holder takes
//     an RMD every year, by the HOLDER's own age (rmdDivisor). If the holder passes and the spouse inherits (`bene`), the spouse continues the RMDs by the
//     spouse's age; the year-10 deadline never moves. Year 10 takes whatever is left.
//   • otherwise (RMDs not started, and always for a Roth IRA) nothing is forced until year 10, which takes all of it.
// A pre-tax withdrawal is ordinary income (added to the person's IRA distributions, so it flows into AGI, tax and cash
// income); a Roth withdrawal is untaxed household cash. The account ends with its heir's passing.
// An inherited Roth IRA may also have a planned distribution (`dist`, as on the Roth IRA card): 'steady' pays 10 level yearly amounts (years 1–10 after arrival, so exactly empty at the
// deadline), 'pct' pays that % of the balance each year with year 10 taking the rest; 'none' (default) keeps the old behaviour (everything in year 10).
// It carries the same parameters as the Pre-tax IRA / Roth IRA cards:
//   • (pre-tax, when the deceased had started RMDs) an RMD is taken every year from the year after arrival to year 10, by the holder's current age. There is no
//     start / end age to choose: everything starts when it is inherited and is over by year 10.
//   • Roth conversion (pre-tax): converts into the holder's Roth IRA exactly like the Pre-tax IRA card ('fixed' $/yr or 'bracket'; any start mode), from what is
//     left after that year's withdrawal. It is solved in the "Roth conversion solve" below together with the people's own IRAs.
//   • `bene`: when its holder passes with the spouse alive, the spouse becomes the holder (same schedule and the same year-10 deadline, the spouse's age and Roth IRA).
//   • There is no stretch: the 10 years never extend, whoever inherits it next. With no spouse taking over, the account ends with its holder's passing.
// `sm.bal` is the start-of-year balance after this year's withdrawal while a conversion is pending (`open`); post-step growth is applied after the conversion.
function projInheritedIras({inflation, people}) {
  const inhSim = people.map((p, i) =>
    (p.inhIras || []).map(x => {
      const bal0 = Math.max(0, Number(x && x.balance) || 0);
      const kind = x && x.kind === 'roth' ? 'roth' : 'ira';
      const cMode = (x && x.convStartMode) || 'rmd';
      return {
        on: !!x && x.enabled !== false && bal0 > 0,
        kind,
        rmdOn: kind === 'ira' && !(x && x.rmdStarted === false),
        dist: kind === 'roth' ? Object.assign(defaultRothDist(), (x && x.dist) || {}) : null, // Roth only: planned distribution (steady / pct), see rothDistAmount
        kS: inhStartRow(x || {inh: 1}),
        bal0,
        bal: 0,
        g: realGrowth(x && x.growth, inflation),
        gch: x && x.growth,
        wd: 0,
        eoy: 0,
        live: false,
        done: false,
        name: (x && x.name && x.name.trim()) || '',
        holder: i,
        bene: !!(x && x.bene),
        sle: null,
        // conversion state (pre-tax only), same names as iraSim's so the conversion solve treats both alike
        open: false,
        room: 0,
        fixed: 0,
        mode: 'fixed',
        trigger: convTrigger(cMode),
        cMode,
        started: false,
        startedK: null,
        rothOk: false,
        toRoth: false,
        convAmt: 0
      };
    })
  );
  return {inhSim};
}

// Annuities (per person, any number), simulated up front year by year: payout, account value, passing benefit and the payout's taxable / tax-exempt split. Returns annuityRun[person][index].
//
// Simulated up front, year by year, in today's $ — an annuity's path does not depend on the tax calculation, so it is
// computed once here and the projection loop below just reads it. Per year (V = start-of-year account value):
//   • Payout (inside the Start–End age range): either a fixed nominal $ amount (no inflation / COLA, so it shrinks in
//     today's $) or a % of the account value that year; never more than the account holds.
//   • V(next) = (V − payout) × (1 + credited growth) — the credited growth is already net of all fees.
//   • Passing benefit: paid to heirs when the contract ends (the owner's passing, or the surviving spouse's if the contract
//     continues to the spouse): a fixed nominal $ amount, the initial account value (nominal), or the account value then.
//     It is information for the legacy (not household cash flow); its taxable / tax-exempt split is computed below.
// Tax treatment of the payout (nominal $ bookkeeping, results converted back to today's $):
//   taxable   — qualified / IRA annuity: 100% ordinary income.
//   lifo      — non-qualified deferred: withdrawals come out gain first (taxable), then return of premium (tax-free).
//   exclusion — non-qualified annuitized: tax-free share = premium ÷ expected total payout (to the owner's passing age),
//               until the premium is recovered, then fully taxable.
//   exempt    — a fixed % of every payout is tax-exempt (e.g. a Roth or tax-free contract).
// Passing benefit tax: qualified → all taxable; non-qualified → taxable above the remaining premium (premium returned
// tax-free); exempt → the exempt % is tax-free.
function projAnnuities({inflation, married, people, curAges, passAges, yearsToProject}) {
  function simulateAnnuity(a, i) {
    const none = {on: false, yr: []};
    if (!a || a.enabled === false) return none;
    const V0 = Math.max(0, Number(a.value) || 0);
    if (!(V0 > 0)) return none;
    const hasPrem = a.premium != null && a.premium !== '' && Number.isFinite(Number(a.premium));
    const prem0 = Math.max(0, hasPrem ? Number(a.premium) : V0);
    const g = realGrowth(a.growth, inflation);
    const byPct = a.payoutMode === 'pct',
      fixedNom = Math.max(0, Number(a.payout) || 0),
      pct = clamp(Number(a.payoutPct) || 0, 0, 100) / 100;
    let V = V0,
      endK = null;
    const yr = [];
    for (let k = 0; k <= yearsToProject; k++) {
      const ownerAge = curAges[i] + k,
        ownerAlive = ownerAge < passAges[i];
      const spouseAlive = married && people.length === 2 && curAges[1 - i] + k < passAges[1 - i];
      if (!(ownerAlive || (a.bene && spouseAlive))) {
        endK = k;
        break;
      } // the contract ends with its owner unless it continues to the spouse
      const [sA, eA] = resolveAgeRange(a.ar, people[i]);
      const rangeAge = ownerAlive ? ownerAge : passAges[i] - 1;
      const inWindow = rangeAge >= sA && rangeAge < eA;
      let payout = 0;
      if (inWindow && V > 0) payout = byPct ? V * pct : Math.min(fixedNom / cpiAt(k, inflation), V);
      yr[k] = {bal: V, payout, fromV: payout};
      V = Math.max(0, V - payout) * (1 + g);
    }
    // Tax split of each payout.
    const mode = a.tax || 'lifo',
      exPct = clamp(Number(a.exemptPct != null ? a.exemptPct : 100) || 0, 0, 100) / 100;
    let premRem = prem0,
      expTotalNom = 0;
    yr.forEach((y, k) => {
      expTotalNom += y.payout * cpiAt(k, inflation);
    });
    const ER = expTotalNom > 0 ? Math.min(1, prem0 / expTotalNom) : 0;
    yr.forEach((y, k) => {
      const nk = cpiAt(k, inflation),
        payNom = y.payout * nk,
        vNom = y.bal * nk;
      let taxNom = payNom,
        freeNom = 0,
        embedded = y.bal;
      if (mode === 'exempt') {
        freeNom = payNom * exPct;
        taxNom = payNom - freeNom;
        embedded = y.bal * (1 - exPct);
      } else if (mode === 'exclusion') {
        embedded = Math.max(0, vNom - premRem) / nk;
        freeNom = Math.min(ER * payNom, premRem);
        premRem -= freeNom;
        taxNom = payNom - freeNom;
      } else if (mode === 'lifo') {
        const gain = Math.max(0, vNom - premRem),
          fromVNom = y.fromV * nk;
        const taxFromV = Math.min(fromVNom, gain),
          ret = fromVNom - taxFromV;
        embedded = gain / nk;
        premRem = Math.max(0, premRem - ret);
        freeNom = ret;
        taxNom = taxFromV;
      }
      y.taxable = taxNom / nk;
      y.taxFree = freeNom / nk;
      y.taxableEmbedded = embedded;
      y.nonQual = mode === 'lifo' || mode === 'exclusion';
      y.passing = null;
    });
    // Passing benefit, recorded on the contract's last live year.
    if (endK !== null && endK >= 1 && yr[endK - 1]) {
      const nk = cpiAt(endK, inflation),
        opt = a.pb || 'value';
      const bNom = opt === 'fixed' ? Math.max(0, Number(a.pbFixed) || 0) : opt === 'initial' ? V0 : V * nk;
      let tax = bNom,
        free = 0;
      if (mode === 'exempt') {
        free = bNom * exPct;
        tax = bNom - free;
      } else if (mode !== 'taxable') {
        free = Math.min(bNom, premRem);
        tax = bNom - free;
      }
      yr[endK - 1].passing = {amount: bNom / nk, taxable: tax / nk, taxFree: free / nk, option: opt};
    }
    return {on: true, yr, mode};
  }
  const annuityRun = people.map((p, i) => (p.annuities || []).map(a => simulateAnnuity(a, i)));
  return {annuityRun};
}

// Returns personAgedItemActive(item, i, k): whether an age-ranged income item (wage, pension, rental) is paying for person i in year row k.
//
// `depreciation` = true returns the item's annual depreciation instead of its income amount (same on/off rules and age range).
function projPersonAgedItemActive({inflation, married, people, curAges, passAges}) {
  function personAgedItemActive(item, ownerIdx, k, depreciation) {
    if (!item.enabled) return 0;
    const owner = people[ownerIdx];
    const age = curAges[ownerIdx] + k;
    const ownerAlive = age < passAges[ownerIdx];
    if (!ownerAlive) {
      // Owner has passed: this income only continues if it's marked as
      // going to the spouse on passing, we're married, and the spouse
      // is still alive; otherwise it stops.
      if (!married || !item.bene) return 0;
      const otherIdx = 1 - ownerIdx;
      if (!(curAges[otherIdx] + k < passAges[otherIdx])) return 0;
    }
    const [sA, eA] = resolveAgeRange(item.ar, owner);
    // Judge the owner's age range at the owner's LAST living year once they've passed, so a
    // survivor benefit isn't cut off by an end age of "passing" (= the owner's own passing age).
    const rangeAge = ownerAlive ? age : passAges[ownerIdx] - 1;
    if (rangeAge < sA || rangeAge >= eA) return 0;
    if (depreciation) {
      // Straight-line depreciation is a fixed nominal dollar amount, so in today's $ it shrinks by inflation each year
      // (same convention as the fixed-$ AUM fee). Entered in today's $ for year 0.
      return Math.max(0, Number(item.depreciation) || 0) / cpiAt(k, inflation);
    }
    const g = realGrowth(item.change, inflation);
    return item.amount * growIdx(item.change, g, k, inflation);
  }
  return {personAgedItemActive};
}

// Starting state of every brokerage portfolio and property (balance, basis, flags), plus the rows of the last passing and the basis-swap year.
//
// Balances are simulated year by year. Change per year = growth − (dividends used for expenses + shares sold).
// ALL expenses — the household living expenses (state.living), the household IRMAA surcharge, the AUM fee on the
// AUM-checked portfolios and IRAs, and the year's income tax — are pooled and funded in this order (spec §4.6):
//   (1) household income (wages, Social Security, pension, rental, IRA RMDs), then
//   (2) portfolio dividends (ODIV) — any dividend not needed is reinvested (adds cost basis), then
//   (3) portfolio asset sales for whatever is left, which realize LTCG from the tracked cost basis.
// Only portfolios with "Pay expenses" checked (IDGT or not) supply dividends and asset sales to that pool; no portfolio pays
// any expense on its own account, so the AUM fee is paid by the pay-expenses portfolios, not by the portfolio it is charged on.
// Cost basis is tracked in today's $ alongside every portfolio's balance: `basis` starts at the entered cost
// basis % × start balance (blank = no unrealized gain today, i.e. basis = balance), clamped to [0, balance].
// `stepped` marks that the owner-death step-up has been considered; `steppedNow` flags the year it applied.
// Asset / basis swap timing: row of the last passing (first row with nobody alive) minus `basisSwapYears` (at least 1), not before row 0.
function projPortfolioState({people, curAges, passAges}) {
  const lastPassRow = Math.max(...people.map((p, i) => Math.max(0, Math.ceil(passAges[i] - curAges[i] - 1e-9))));
  const swapRow = Math.max(0, lastPassRow - Math.max(1, Math.round(Number(state.basisSwapYears) || BASIS_SWAP_YEARS_DEFAULT)));
  const pfState = people.map(p =>
    (p.brokerage || []).map(b => {
      const bal0 = Number(b && b.balance) || 0,
        tracked = pfTracksBasis(b);
      const bas0 = tracked ? clamp(pfBasisEntered(b) ? (bal0 * Number(b.basisPct)) / 100 : bal0, 0, bal0) : 0;
      // An inherited portfolio enters the scenario in its start row (`pendK`): until then it has no balance; then it arrives at `bal0` with cost basis `bas0`.
      const pendK = inhStartRow(b);
      return {
        bal: pendK > 0 ? 0 : bal0,
        bal0,
        bas0,
        pendK: pendK > 0 ? pendK : null,
        dead: false,
        tracked,
        basis: pendK > 0 ? 0 : bas0,
        stepped: false,
        steppedNow: false,
        swapAmt: 0
      };
    })
  );
  // Real estate: a passive asset (no income, no expenses paid from it, never sold). Value grows at its own real rate; cost basis (blank = no
  // unrealized gain today) is a fixed nominal amount, so in today's $ it erodes by inflation, and it steps up to value when the owner passes
  // (a property not jointly owned leaves the scenario at that point, like a brokerage portfolio).
  const reState = people.map(p =>
    (p.realEstate || []).map(r => {
      const bal0 = Math.max(0, Number(r && r.balance) || 0);
      const bas0 = clamp(reBasisEntered(r) ? Number(r.basis) : bal0, 0, bal0); // dollars, today's $; blank = no unrealized gain
      const pendK = inhStartRow(r); // an inherited property enters the scenario in its start row (see pfState above)
      return {
        bal: pendK > 0 ? 0 : bal0,
        bal0,
        bas0,
        pendK: pendK > 0 ? pendK : null,
        dead: false,
        basis: pendK > 0 ? 0 : bas0,
        stepped: false,
        steppedNow: false,
        sold: false
      };
    })
  );
  return {lastPassRow, swapRow, pfState, reState};
}

// Rows where events happen: the last row of the projection, and the row of each property's age / LTC / passing sale.
//
//   'age'     — the first row the OWNER is at least `sellAge` (row 0 if already past it);
//   'ltc'     — the row the LAST person to start long-term care starts it (the latest start row among the people whose LTC starts; never if LTC is off);
//   'passing' — the last row of the scenario, the year the last person passes.
// Order of a sale: (1) the basis is adjusted for a passing — stepped up to value if the owner has passed (a 'passing' sale is made at the passing, so it is
// always stepped up first); (2) any taxable gain (value − basis) is realized LTCG that year, so it goes through the household's tax like portfolio LTCG
// (SCGL shield, qualified brackets, NIIT, taxable Social Security); the tax it adds is paid out of the sale; (3) the remaining value (value − that tax) and
// a 100% after-tax basis are forwarded to the designated portfolio. An 'age' / 'ltc' sale is made at the END of its year at that year's end value (so
// the tax is known and the property's band runs to the end of its last year); the portfolio has the money from the next year. A 'passing' sale is at
// the start of the last year, already stepped up, so it has no gain and no tax.
function projEventRows({people, curAges, passAges, lastPassRow}) {
  const lastRowK = Math.max(0, lastPassRow - 1);
  const ltcStartRows =
    state.ltc && state.ltc.enabled
      ? people
          .map((p, j) => {
            const L = (state.ltc.people && state.ltc.people[j]) || {},
              sAge = Number(L.startAge) || 0;
            return sAge < passAges[j] ? Math.max(0, Math.ceil(sAge - curAges[j] - 1e-9)) : null;
          })
          .filter(v => v != null)
      : [];
  const reSaleRow = people.map((p, i) =>
    (p.realEstate || []).map(r => {
      const mode = (r && r.sellMode) || 'never';
      if (mode === 'age') {
        const a = Number(r.sellAge);
        return a > 0 ? Math.max(0, Math.ceil(a - curAges[i] - 1e-9)) : null;
      }
      if (mode === 'ltc') return ltcStartRows.length ? Math.max(...ltcStartRows) : null;
      if (mode === 'passing') return lastRowK;
      return null;
    })
  );
  return {lastRowK, reSaleRow};
}

// The user's expense-shortfall withdrawal order (Expenses panel) as a list of asset references, or null when the built-in order is used.
//
// Off (default): the built-in order — pay-expenses portfolios pro rata, then the pre-tax IRAs, then the Roth IRAs. On: the user's steps
// are tried one at a time in order, each drawing what is still needed from its one asset; an asset that is not listed is never drawn on.
// Asset keys: 'pf:<portfolio id>', 'ira:<person id>', 'roth:<person id>', 're:<property id>'. A key that no longer exists (or belongs to a
// person not in the household) is skipped, as is a repeat.
function projWithdrawOrder({people}) {
  const woIdx = {};
  people.forEach((p, i) => {
    (p.brokerage || []).forEach((b, bi) => {
      if (b && b.id != null) woIdx['pf:' + b.id] = {t: 'pf', i, bi};
    });
    woIdx['ira:' + p.id] = {t: 'ira', i};
    woIdx['roth:' + p.id] = {t: 'roth', i};
    (p.realEstate || []).forEach((r, ri) => {
      if (r && r.id != null) woIdx['re:' + r.id] = {t: 're', i, ri};
    });
  });
  const woSteps =
    state.withdrawOrder && state.withdrawOrder.enabled
      ? (() => {
          const seen = {},
            out = [];
          (state.withdrawOrder.steps || []).forEach(s => {
            const key = s && s.asset;
            if (key && woIdx[key] && !seen[key]) {
              seen[key] = 1;
              out.push(woIdx[key]);
            }
          });
          return out;
        })()
      : null;
  return {woSteps};
}
