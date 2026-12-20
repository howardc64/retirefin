"use strict";
// ═══════════════════════════════════════════════════════════════
// COMPUTE / ANNUITY SIM — simulate every annuity contract up front (annuityRun[person][index]); see docs/ANNUITY_DESIGN.md.
// Part of the projection engine (split out of projectionSims.js; load order in index.html: projectionCore, projectionSims, annuitySim, projectionYear, ...).
// ═══════════════════════════════════════════════════════════════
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
// Contract kinds (`type`; a missing type is 'custom'): 'custom' = the original account-value contract; 'myga' = the same engine with a rate that changes after the guarantee
// period; 'spia' / 'dia' = income annuities (premium → payout for life or a term, no account value). The rest of this file is the one shared year loop (docs/ANNUITY_DESIGN.md §6).
// Payout tax treatment {mode, exPct}: Custom (or "set manually") uses `tax` / `exemptPct` as always; the other types derive it from `funding`:
// after-tax money → exclusion ratio (income types) or LIFO (MYGA); IRA / 401(k) money → fully taxable; Roth → tax-exempt.
// QLAC (contract type 'qlac' = a DIA bought later with pre-tax IRA money, docs/ANNUITY_DESIGN.md §13): its terms {buyMode, buyAge, premium, from} (missing fields defaulted), else null.
// Every other part of a QLAC (payout, escalator, joint life, refund, Start age) is the DIA's, so the income-annuity code below treats the two types alike (isIncomeType).
const isIncomeType = t => t === 'spia' || t === 'dia' || t === 'qlac';
function qlacOf(a) {
  return a && a.type === 'qlac' ? Object.assign({buyMode: 'now', buyAge: 70, premium: 0, from: 'ira'}, a.qlac || {}) : null;
}
function annuityTaxTreatment(a) {
  if (qlacOf(a)) return {mode: 'taxable', exPct: 1}; // IRA money: every payout is ordinary income
  const manual = !a || (a.type || 'custom') === 'custom' || a.taxOverride === true;
  if (manual) return {mode: (a && a.tax) || 'lifo', exPct: clamp(Number(a && a.exemptPct != null ? a.exemptPct : 100) || 0, 0, 100) / 100};
  if (a.funding === 'ira') return {mode: 'taxable', exPct: 1};
  if (a.funding === 'roth') return {mode: 'exempt', exPct: 1};
  return {mode: isIncomeType(a.type) ? 'exclusion' : 'lifo', exPct: 1};
}
// Does this contract produce anything? An income annuity needs a payout; the others need an account value.
function annuityActive(a) {
  if (!a || a.enabled === false) return false;
  if (qlacOf(a)) return Number(a.inc && a.inc.amount) > 0 && Number(qlacOf(a).premium) > 0;
  return isIncomeType(a.type) ? Number(a.inc && a.inc.amount) > 0 : Number(a.value) > 0;
}
function projAnnuities({inflation, married, people, curAges, passAges, yearsToProject}) {
  // `opt` (QLAC only): {startK, scale, premNom} = the row the contract was bought in, the share of the requested premium actually paid (the quoted payout scales with it) and the nominal premium.
  function simulateAnnuity(a, i, opt) {
    const none = {on: false, yr: []};
    if (!a || a.enabled === false) return none;
    const q = qlacOf(a);
    if (q && !opt) {
      // Not bought yet: the contract appears when projQlacPurchases takes the premium out of the IRA (the amount actually paid is known only then).
      if (!(Number(a.inc && a.inc.amount) > 0) || !(Number(q.premium) > 0)) return none;
      const kP = q.buyMode === 'age' ? Math.max(0, Math.ceil((Number(q.buyAge) || 0) - curAges[i] - 1e-9)) : 0;
      return {on: true, yr: [], mode: 'taxable', qlac: {state: 'pending', kP}};
    }
    const startK = q ? opt.startK : 0;
    const type = a.type || 'custom',
      income = isIncomeType(type),
      inc = a.inc || {},
      acc = a.acc || {};
    const V0 = income ? 0 : Math.max(0, Number(a.value) || 0); // an income annuity has no account value: its premium is only the tax basis
    const A = income ? Math.max(0, Number(inc.amount) || 0) * (q ? opt.scale : 1) : 0; // first payment, quoted nominal $ per year (a QLAC: scaled to the premium actually paid)
    if (income ? !(A > 0) : !(V0 > 0)) return none;
    const hasPrem = a.premium != null && a.premium !== '' && Number.isFinite(Number(a.premium));
    const prem0 = q ? opt.premNom : Math.max(0, hasPrem ? Number(a.premium) : V0);
    // Credited growth: constant (as always); a MYGA switches to its renewal rate after the guarantee period; a Custom contract that is Market-linked is an ordinary market asset (shocked through gk()).
    const g = realGrowth(a.growth, inflation),
      gRenew = type === 'myga' ? realGrowth(acc.renew || a.growth, inflation) : g,
      guarYears = type === 'myga' ? Math.max(0, Math.round(Number(acc.guaranteeYears) || 0)) : Infinity,
      linked = type === 'custom' && a.marketLinked === true;
    const rateAt = k => (linked ? gk(g, 'ann:' + a.id, k, a.growth) : k < guarYears ? g : gRenew);
    const byPct = a.payoutMode === 'pct',
      fixedNom = Math.max(0, Number(a.payout) || 0),
      pct = clamp(Number(a.payoutPct) || 0, 0, 100) / 100;
    // Income terms.
    const joint = income && inc.jointAnnuitant === true && married && people.length === 2,
      survivor = clamp(Number(inc.survivorPct != null ? inc.survivorPct : 100) || 0, 0, 100) / 100,
      lifeContingent = inc.lifeContingent !== false,
      certain = Math.max(0, Math.round(Number(inc.certainYears) || 0)),
      esc = inc.esc || {mode: 'fixed', value: 0},
      escVal = (Number(esc.value) || 0) / 100;
    // Nominal payout factor j payments after the first (k = this row, kS = the first payment's row): level / x % a year / tracks CPI (± x %).
    const escAt = (j, k, kS) =>
      esc.mode === 'custom'
        ? Math.pow(1 + escVal, j)
        : esc.mode === 'inflation'
          ? cpiAt(k, inflation) / cpiAt(kS, inflation)
          : esc.mode === 'offset'
            ? (cpiAt(k, inflation) / cpiAt(kS, inflation)) * Math.pow(1 + escVal / (1 + inflation), j)
            : 1;
    let V = V0,
      endK = null,
      kS = null, // row of the first payment (income types)
      paidNom = 0,
      paidCount = 0;
    const yr = [];
    for (let k = startK; k <= yearsToProject; k++) {
      const ownerAge = curAges[i] + k,
        ownerAlive = ownerAge < passAges[i];
      const spouseAlive = married && people.length === 2 && curAges[1 - i] + k < passAges[1 - i];
      // f = share of the payout that continues: 1 while the annuitant(s) live, the survivor % after the first death of a joint-life contract, 0 = the contract is over.
      const f = income
        ? joint
          ? ownerAlive && spouseAlive
            ? 1
            : ownerAlive || spouseAlive
              ? survivor
              : 0
          : ownerAlive
            ? 1
            : 0
        : ownerAlive || (a.bene && spouseAlive)
          ? 1
          : 0;
      if (f === 0) {
        endK = k;
        break;
      } // the contract ends with its owner unless it continues to the spouse
      const [sA, eA] = resolveAgeRange(a.ar, people[i]);
      const rangeAge = ownerAlive ? ownerAge : passAges[i] - 1;
      // A QLAC pays from the first row after the purchase and must start by age 85 (QLAC_MAX_START_AGE): a later Start age is treated as 85.
      const inWindow = rangeAge >= (q ? Math.min(sA, QLAC_MAX_START_AGE) : sA) && rangeAge < eA && (!q || k > startK);
      if (income) {
        let payout = 0;
        if (inWindow) {
          if (kS === null) kS = k;
          const j = k - kS;
          if (lifeContingent || j < certain) {
            const nom = A * escAt(j, k, kS) * f;
            payout = nom / cpiAt(k, inflation);
            paidNom += nom;
            paidCount++;
          }
        }
        yr[k] = {bal: 0, payout, fromV: 0, guaranteed: payout}; // nothing is paid out of an account: the insurer pays for as long as the contract runs
      } else {
        let payout = 0;
        if (inWindow && V > 0) payout = byPct ? V * pct : Math.min(fixedNom / cpiAt(k, inflation), V);
        yr[k] = {bal: V, payout, fromV: payout};
        V = Math.max(0, V - payout) * (1 + rateAt(k));
      }
    }
    // Tax split of each payout.
    const {mode, exPct} = annuityTaxTreatment(a);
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
        const gNom = (y.guaranteed || 0) * nk; // paid by the insurer beyond any account value: what is left of the premium comes back first, the rest is gain
        if (gNom > 0) {
          const back = Math.min(gNom, premRem);
          premRem -= back;
          freeNom += back;
          taxNom += gNom - back;
        }
      }
      y.taxable = taxNom / nk;
      y.taxFree = freeNom / nk;
      y.taxableEmbedded = embedded;
      y.nonQual = mode === 'lifo' || mode === 'exclusion';
      y.passing = null;
    });
    // Passing benefit, recorded on the contract's last live year.
    if (endK !== null && endK >= 1 && yr[endK - 1]) {
      const nk = cpiAt(endK, inflation);
      let opt = a.pb || 'value',
        bNom;
      if (income) {
        // Heirs get what the contract still owes: the premium not yet paid back (cash / installment refund) or the remaining certain payments commuted at `commuteRate`, whichever is larger (a lump sum; the real contract may keep paying the heirs).
        const c = Math.max(0, Number(inc.commuteRate != null ? inc.commuteRate : 3) || 0) / 100;
        const left = certain > 0 ? Math.max(0, certain - paidCount) : 0;
        let certainNom = 0;
        for (let t = 1; t <= left; t++) {
          const j = paidCount + t - 1;
          const fac = esc.mode === 'custom' ? Math.pow(1 + escVal, j) : esc.mode === 'inflation' || esc.mode === 'offset' ? Math.pow(1 + inflation + (esc.mode === 'offset' ? escVal : 0), j) : 1;
          certainNom += (A * fac) / Math.pow(1 + c, t);
        }
        const refundNom = inc.refund === 'cash' || inc.refund === 'installment' ? Math.max(0, prem0 - paidNom) : 0;
        bNom = Math.max(certainNom, refundNom);
        opt = refundNom >= certainNom ? 'refund' : 'certain';
      } else bNom = opt === 'fixed' ? Math.max(0, Number(a.pbFixed) || 0) : opt === 'initial' ? V0 : V * nk;
      if (bNom > 0) {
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
    }
    return {on: true, yr, mode, qlac: q ? {state: 'bought', kP: startK} : undefined};
  }
  const annuityRun = people.map((p, i) => (p.annuities || []).map(a => simulateAnnuity(a, i)));
  // Lifetime QLAC premium already paid, per person, nominal $ (the limit applies to all of a person's QLACs together, and to each person separately).
  const qlacUsed = people.map(() => 0);
  // What the person may still pay into a QLAC in row k, in today's $: the limit in force that year (qlacLimitNominal) less the premiums already paid.
  const qlacRoom = (i, k) => Math.max(0, qlacLimitNominal(THIS_YEAR + k, inflation) - qlacUsed[i]) / cpiAt(k, inflation);
  // Start a QLAC bought in row k for `premReal` (today's $) of the `req` requested: the contract run replaces the placeholder.
  const qlacStart = (i, ai, k, premReal, req) => {
    qlacUsed[i] += premReal * cpiAt(k, inflation);
    return simulateAnnuity(people[i].annuities[ai], i, {startK: k, scale: req > 0 ? premReal / req : 0, premNom: premReal * cpiAt(k, inflation)});
  };
  return {annuityRun, qlacStart, qlacUsed, qlacRoom};
}
// QLAC purchases, once per year after the IRA simulators have taken the year's RMD (so the RMD itself is never used for the premium): in the first year (the purchase year, or later when the
// source is not there yet) the pre-tax IRA / inherited pre-tax IRA named by `qlac.from` is held by the owner with a balance, the premium (limited by what is left of the owner's QLAC limit (qlacLimitNominal)
// and by the account balance) leaves that account, and the contract starts from the amount actually paid. The premium is a direct transfer: not income, no tax, no cash flow. It is gone from
// the account before conversions and growth, so every later RMD (and the Roth-conversion room) is smaller. A person who reaches 85 (QLAC_MAX_START_AGE) before buying never buys.
// Returns the premium paid per person; `iraSim[i].qlac` / `inhSim[i][ii].qlac` hold what left each account this year.
function projQlacPurchases(c, k, alive) {
  const {annuityRun, curAges, inhSim, iraSim, people, qlacStart, qlacUsed, qlacRoom} = c;
  const paid = people.map(() => 0);
  people.forEach((p, i) => {
    iraSim[i].qlac = 0;
    inhSim[i].forEach(sm => (sm.qlac = 0));
  });
  people.forEach((p, i) =>
    (p.annuities || []).forEach((a, ai) => {
      const q = qlacOf(a),
        run = annuityRun[i][ai];
      if (!q || !run || !run.qlac || run.qlac.state !== 'pending' || k < run.qlac.kP) return;
      if (!alive[i] || curAges[i] + k >= QLAC_MAX_START_AGE) {
        run.qlac.state = 'void';
        return;
      }
      let src = null;
      if (q.from && q.from !== 'ira') {
        const ii = (p.inhIras || []).findIndex(x => x && x.id === q.from);
        const sm = ii >= 0 ? inhSim[i][ii] : null;
        if (!sm || sm.kind !== 'ira' || sm.done || !sm.on) {
          run.qlac.state = 'void'; // the account is gone, never was, or is a Roth IRA (a QLAC is bought with pre-tax money): no purchase
          return;
        }
        if (sm.open && sm.holder === i && sm.bal > 0) src = sm;
      } else if (iraSim[i].open && iraSim[i].live && iraSim[i].bal > 0) src = iraSim[i];
      if (!src) return; // not there yet: try again next year
      const req = Math.max(0, Number(q.premium) || 0),
        amt = Math.min(req, qlacRoom(i, k), src.bal);
      if (!(amt > 0)) {
        run.qlac.state = 'void';
        return;
      }
      src.bal -= amt;
      src.room = Math.min(src.room, src.bal);
      src.fixed = Math.min(src.fixed, src.room);
      src.qlac = (src.qlac || 0) + amt;
      paid[i] += amt;
      Object.assign(run, qlacStart(i, ai, k, amt, req));
    })
  );
  return paid;
}
