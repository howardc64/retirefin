"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / ASSUMPTIONS — three panels (index.html): General (one Hide box, state.ui.assumpHide.general; inflation rate, passing ages — household.js),
//   Expenses (living expenses, then the features Long Term Care, expense-shortfall withdrawal order, AUM fee) and
//   Tax & Optimizations (State income tax, SCGL, asset / basis swap, portfolio withdraw, speculative future exemptions and brackets).
// Every feature of the Expenses and Tax & Optimizations panels is its own CARD (featureBlock, controls.js), like an income card: Enable on the left decides whether
// the feature is used in the projection (state.scglEnabled / aumFee.enabled / ltc.enabled / futureTax.enabled / basisSwap / pfWithdraw.enabled /
// withdrawOrder.enabled / stateTax.enabled); Hide on the right collapses just that card (state.ui.assumpHide.<ltc|withdraw|aum|stateTax|scgl|swap|pfWithdraw|futureTax>,
// default hidden). Renderers: renderScglPanel, renderSwapPanel, renderFutureTaxPanel, renderPfWithdrawPanel, renderStateTaxPanel, renderLtcPanel,
// renderWithdrawOrderPanel, renderAumFee, renderGuardrailPanel (Expenses card: spending guardrails, state.guardrail).
// ═══════════════════════════════════════════════════════════════
// Spec §4.5: a speculative, off-by-default "future tax threshold change" scenario. Currently only
// covers the NIIT exemption threshold (start year + today's-$ threshold per filing status); Social
// Security's taxation threshold is a deliberate placeholder ("Not implemented yet" in the spec).
function renderFutureTaxPanel() {
  const ft = state.futureTax || {};
  // The body is always rendered; the card's Hide decides whether it is shown, Enable only whether the feature is used.
  let body = "";
  {
    body = `<div class="item-note" style="margin-top:-2px">Speculative — not current law. Lets you test how the projection would change if Congress enacted a new threshold.</div>
    <div class="field"><label>NIIT threshold change: start year</label>
      <input type="number" min="${THIS_YEAR}" max="${THIS_YEAR + 80}" step="1" value="${ft.niitStartYear}" data-field="futureTax.niitStartYear" oninput="onNumberInput('futureTax.niitStartYear', this.value)"></div>
    <div class="field"><label>Single filing threshold (today's $)</label>
      <input type="number" class="money" min="0" step="5000" value="${ft.niitSingle}" data-field="futureTax.niitSingle" oninput="onNumberInput('futureTax.niitSingle', this.value)"></div>
    <div class="field"><label>Married filing threshold (today's $)</label>
      <input type="number" class="money" min="0" step="5000" value="${ft.niitMarried}" data-field="futureTax.niitMarried" oninput="onNumberInput('futureTax.niitMarried', this.value)"></div>`;
  }
  document.getElementById("futureTaxPanel").innerHTML = featureBlock(
    "futureTax",
    "Speculative future exemptions and brackets",
    "futureTax.enabled",
    !!ft.enabled,
    body,
  );
}
// AUM fee (household, Expenses card, last): charged on the AUM balance = the sum of the balances of every
// portfolio, pre-tax IRA, Roth IRA and inherited IRA whose AUM box is checked. Mode '% AUM balance' (value = percent) or 'Fixed $ / yr' (today's $).
function renderAumFee() {
  const f = state.aumFee || { mode: "pct", value: 0 },
    fixed = f.mode === "fixed";
  const body = `<div class="field full">
      <div class="arow">
        <select id="aumFeeMode" onchange="onAumFeeMode(this.value)">
          <option value="pct">% AUM balance</option>
          <option value="fixed">Fixed $ / yr</option>
        </select>
        <input type="number" class="money" id="aumFeeValue" min="0" step="0.05" value="0" data-field="aumFee.value" oninput="onNumberInput('aumFee.value', this.value)">
      </div>
    </div>
    <div class="item-note">Advisory / management fee. <strong>AUM balance</strong> = the sum of the balances of every <em>Living expense &amp; income</em> brokerage portfolio (IDGT or not), pre-tax IRA, Roth IRA and inherited IRA that has its <em>AUM</em> box checked (the account must also be enabled and held by the household that year, and a portfolio inside its age range and funded). An IRA is counted at its start-of-year balance, before that year's RMD or forced withdrawal. The fee is that balance × the percentage, or a fixed dollar amount per year (entered in today's $, held flat in nominal terms so it shrinks in today's $ with inflation). It is an expense paid like living expenses — household income, then dividends, then asset sales — and is charged on the AUM portfolios pro rata to balance, but as an expense it is paid only by the portfolios with <em>Pay expenses</em> checked, not by the account it is charged on. The Medicare IRMAA surcharge is also always paid as a household expense, so it needs no setting here.</div>`;
  document.getElementById("aumPanel").innerHTML = featureBlock(
    "aum",
    "AUM fee",
    "aumFee.enabled",
    f.enabled !== false,
    body,
  );
  const sel = document.getElementById("aumFeeMode"),
    inp = document.getElementById("aumFeeValue");
  sel.value = fixed ? "fixed" : "pct";
  inp.step = fixed ? 100 : 0.05;
  inp.value = f.value != null ? f.value : 0;
  syncAssumpEnable();
}
// SCGL carryforward (Tax & Optimizations card). The amount is kept while Enable is off but ignored by the projection.
function renderScglPanel() {
  const body = `<div class="field full inline"><label>Suspended Capital-Gain Loss carryforward (SCGL, today's $)</label>
      <input type="number" class="money" id="scglInput" min="0" step="1000" value="${Number(state.scgl) || 0}" data-field="scgl" oninput="onNumberInput('scgl', this.value)"></div>`;
  document.getElementById("scglPanel").innerHTML = featureBlock(
    "scgl",
    "SCGL",
    "scglEnabled",
    state.scglEnabled !== false,
    body,
  );
  syncAssumpEnable();
}
// Grey out the SCGL / AUM inputs while their Enable box is unchecked (values are kept, just not used).
function syncAssumpEnable() {
  const set = (ids, on) =>
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = !on;
    });
  set(["scglInput"], state.scglEnabled !== false);
  set(
    ["aumFeeMode", "aumFeeValue"],
    !(state.aumFee && state.aumFee.enabled === false),
  );
  set(["swapYears"], !!state.basisSwap);
  set(
    ["pfWdSlider", "pfWdNiit", "pfWdTorp"],
    !!(state.pfWithdraw && state.pfWithdraw.enabled),
  );
  set(["stateTaxSel"], !!(state.stateTax && state.stateTax.enabled));
  set(
    ["msAge", "msYears", "msCost", "msWho"],
    !!(state.medShock && state.medShock.enabled),
  );
  set(
    [
      "grDisc",
      "grMode",
      "grTarget",
      "grBand",
      "grCut",
      "grPros",
      "grRaise",
      "grSunset",
      "grExLtc",
    ],
    !!(state.guardrail && state.guardrail.enabled),
  );
}
function onAumFeeMode(mode) {
  setPath("aumFee.mode", mode);
  setPath("aumFee.value", 0); // units change (% vs $), so start fresh
  renderAumFee();
  recompute();
  saveDebounced();
}

// Expense shortfall withdrawal order (Expenses card, below Long Term Care). Off: the built-in order. On: an ordered list of steps, each naming ONE asset;
// when household income and dividends do not cover the year's expenses, the steps are tried top to bottom, each taking what is still needed from its asset
// (projection.js, runWaterfall). Assets not listed are never drawn on. Step keys: 'pf:<portfolio id>' | 'ira:<person id>' | 'roth:<person id>' | 're:<property id>'.
const WO_TAX_NOTE = {
  pf: "Sold: the gain share of the sale is realized long-term capital gain (SCGL, qualified brackets, NIIT and Social Security taxation all apply). Not available for IDGT portfolios, which never pay expenses.",
  ira: "Withdrawn: taxed as ordinary income (the tax on it is itself an expense, so slightly more is drawn).",
  roth: "Withdrawn: tax-free.",
  re: "Sold whole at the start of the year (a sell event): the gain over the basis and exemption is realized long-term capital gain; whatever the shortfall does not use moves to the property's designated portfolio.",
};
function withdrawAssets() {
  const n = state.filingStatus === "married" ? 2 : 1,
    out = [];
  (state.people || []).slice(0, n).forEach((p, i) => {
    const who = displayPersonName(p, i);
    (p.brokerage || []).forEach((b, bi) =>
      out.push({
        key: "pf:" + b.id,
        type: "pf",
        label:
          who +
          " — " +
          ((b.name && b.name.trim()) || "Portfolio " + (bi + 1)) +
          (b.idgt ? " (IDGT)" : ""),
        warn:
          b.enabled === false
            ? "This portfolio is not enabled — the step is skipped."
            : !b.payExp
              ? "An IDGT portfolio does not pay expenses — the step is skipped."
              : "",
      }),
    );
    out.push({
      key: "ira:" + p.id,
      type: "ira",
      label: who + " — Pre-tax IRA / 401(k)",
      warn:
        p.ira && p.ira.enabled
          ? ""
          : "This account is not enabled — the step is skipped.",
    });
    out.push({
      key: "roth:" + p.id,
      type: "roth",
      label: who + " — Roth IRA",
      warn:
        p.roth && p.roth.enabled
          ? ""
          : "This account is not enabled — the step is skipped.",
    });
    (p.realEstate || []).forEach((r, ri) =>
      out.push({
        key: "re:" + r.id,
        type: "re",
        label:
          who +
          " — " +
          ((r.name && r.name.trim()) || "Property " + (ri + 1)) +
          " (sell)",
        warn:
          r.enabled === false
            ? "This property is not enabled — the step is skipped."
            : "",
      }),
    );
  });
  return out;
}
// The built-in order as steps: every portfolio that pays expenses, then the pre-tax IRAs, then the Roth IRAs (no real estate).
function defaultWithdrawKeys() {
  const list = withdrawAssets();
  const pf = list.filter((a) => a.type === "pf" && !a.warn).map((a) => a.key);
  return pf.concat(
    list.filter((a) => a.type === "ira" && !a.warn).map((a) => a.key),
    list.filter((a) => a.type === "roth" && !a.warn).map((a) => a.key),
  );
}
function woState() {
  if (!state.withdrawOrder || !Array.isArray(state.withdrawOrder.steps))
    state.withdrawOrder = {
      enabled: !!(state.withdrawOrder && state.withdrawOrder.enabled),
      steps: [],
    };
  return state.withdrawOrder;
}
function renderWithdrawOrderPanel() {
  const el = document.getElementById("withdrawPanel");
  if (!el) return;
  const wo = woState(),
    assets = withdrawAssets(),
    byKey = {};
  assets.forEach((a) => {
    byKey[a.key] = a;
  });
  const used = {};
  wo.steps.forEach((s) => {
    used[s.asset] = (used[s.asset] || 0) + 1;
  });
  const dis = wo.enabled ? "" : " disabled";
  const rows = wo.steps
    .map((s, i) => {
      const a = byKey[s.asset];
      const opts =
        (a
          ? ""
          : `<option value="${escAttr(s.asset)}" selected>(no longer available)</option>`) +
        assets
          .map(
            (x) =>
              `<option value="${escAttr(x.key)}" ${x.key === s.asset ? "selected" : ""} ${used[x.key] && x.key !== s.asset ? "disabled" : ""}>${escHtml(x.label)}</option>`,
          )
          .join("");
      const note = a
        ? a.warn || WO_TAX_NOTE[a.type]
        : "This asset no longer exists, or belongs to a person not in the scenario — the step is skipped. Pick another asset or delete the step.";
      const bad = !a || !!a.warn;
      return `<div class="field full" style="margin-bottom:6px">
      <div class="arow"><span style="flex:0 0 18px;font-weight:600;font-size:12px">${i + 1}.</span>
        <select style="flex:1 1 0;width:auto;min-width:0" aria-label="Withdrawal step ${i + 1}" onchange="onWithdrawStepAsset(${i},this.value)"${dis}>${opts}</select>
        <button type="button" class="btn" style="padding:2px 7px" title="Move up" ${i === 0 || !wo.enabled ? "disabled" : ""} onclick="moveWithdrawStep(${i},-1)">▲</button>
        <button type="button" class="btn" style="padding:2px 7px" title="Move down" ${i === wo.steps.length - 1 || !wo.enabled ? "disabled" : ""} onclick="moveWithdrawStep(${i},1)">▼</button>
        <button type="button" class="btn btn-danger" style="padding:2px 7px" title="Delete this step"${dis} onclick="removeWithdrawStep(${i})">✕</button></div>
      <div class="item-note" style="margin:2px 0 0 24px;${bad ? "color:#b45309" : ""}">${escHtml(note)}</div></div>`;
    })
    .join("");
  const free = assets.some((a) => !used[a.key]);
  const body = `<div class="item-note" style="margin-top:-2px">When household income and dividends do not cover the year's expenses (living, LTC, IRMAA, AUM fee and income tax), the shortfall is taken from these assets <strong>in this order</strong>, each step taking what is still needed from its one asset until the shortfall is met. Assets not listed are never drawn on. With this box unchecked the built-in order is used: Living expense &amp; income portfolios (shared pro rata), then the pre-tax IRAs, then the Roth IRAs.</div>
    ${rows || '<div class="item-note">No steps yet — the shortfall would go unfunded. Add a step to choose where it comes from.</div>'}
    <div class="field full"><div class="arow">
      <button type="button" class="btn" ${wo.enabled && free ? "" : "disabled"} onclick="addWithdrawStep()">＋ Add step</button>
      <button type="button" class="btn" ${wo.enabled ? "" : "disabled"} title="Replace the steps with the built-in order" onclick="resetWithdrawSteps()">Reset to built-in order</button></div></div>
    <div class="item-note"><strong>Selling real estate</strong> is a sale of the whole property, even if only a little is needed: its gain is taxed as long-term capital gain in the year of the sale, the sale happens at the start of the year at that year's value, and the property is gone afterwards.</div>`;
  el.innerHTML = featureBlock(
    "withdraw",
    "Expense shortfall withdrawal order",
    "withdrawOrder.enabled",
    !!wo.enabled,
    body,
  );
}
// Re-draw unless the person is working inside the card (a re-draw would close the open drop-down); used after every recompute so asset names stay current.
function refreshWithdrawOrderPanel() {
  const el = document.getElementById("withdrawPanel"),
    a = document.activeElement;
  if (el && a && el.contains(a) && a.tagName !== "BODY") return;
  renderWithdrawOrderPanel();
}
function woChanged() {
  renderWithdrawOrderPanel();
  recompute();
  saveDebounced();
}
function onWithdrawOrderEnabled() {
  const wo = woState();
  if (wo.enabled && !wo.steps.length)
    wo.steps = defaultWithdrawKeys().map((k) => ({ id: uid(), asset: k }));
  renderWithdrawOrderPanel();
}
function onWithdrawStepAsset(i, key) {
  const wo = woState();
  if (wo.steps[i]) {
    wo.steps[i].asset = key;
    woChanged();
  }
}
function addWithdrawStep() {
  const wo = woState(),
    used = {};
  wo.steps.forEach((s) => {
    used[s.asset] = 1;
  });
  const next = withdrawAssets().find((a) => !used[a.key]);
  if (!next) return;
  wo.steps.push({ id: uid(), asset: next.key });
  woChanged();
}
function removeWithdrawStep(i) {
  woState().steps.splice(i, 1);
  woChanged();
}
function moveWithdrawStep(i, d) {
  const st = woState().steps,
    j = i + d;
  if (j < 0 || j >= st.length) return;
  const t = st[i];
  st[i] = st[j];
  st[j] = t;
  woChanged();
}
function resetWithdrawSteps() {
  woState().steps = defaultWithdrawKeys().map((k) => ({ id: uid(), asset: k }));
  woChanged();
}

// Asset / basis swap (Tax & Optimizations card; off by default). One input: how many years before the last passing to swap (the swap after the
// first passing, for a married household, needs no value). See projection.js, "Asset / basis swap".
function renderSwapPanel() {
  const yrs = Math.max(
    1,
    Math.round(Number(state.basisSwapYears) || BASIS_SWAP_YEARS_DEFAULT),
  );
  const body = `<div class="field full inline"><label>Swap this many years before the last passing</label>
      <input type="number" id="swapYears" min="1" max="60" step="1" value="${yrs}" data-field="basisSwapYears" oninput="onNumberInput('basisSwapYears', this.value)"></div>
    <div class="item-note">Swaps <em>Living expense &amp; income</em> portfolio assets, value for value, with <em>IDGT</em> assets, and the basis moves in proportion to the assets traded: the IDGT ends up with the high-basis assets and the living portfolio with the low-basis ones, which step up at the last passing. It is done once, that many years before the last person passes (single or married). If married, it is also done the year after the first person passes, when that person's portfolio steps up (no value needed). A swap only happens where the IDGT's assets have a lower basis % than the living portfolio's; the amount is the smaller of the two values, and when there are several IDGTs it is prorated across all of them (by the value each has left). A swap is between portfolios held by the same person: a portfolio marked <em>Joint owned with spouse</em> is held by the spouse once its owner has passed (one without it is gone, so it cannot be swapped).</div>`;
  document.getElementById("swapPanel").innerHTML = featureBlock(
    "swap",
    "Asset / basis swap",
    "basisSwap",
    !!state.basisSwap,
    body,
  );
  syncAssumpEnable();
}
// State income tax (Tax & Optimizations card; off by default). One choice: California, Washington, New York State or New York State + New York City. The tax is paid as a household
// expense (like federal tax) and is drawn on the Total Income Tax chart as a green dashed line stacked above the tax bands.
function renderStateTaxPanel() {
  const st = state.stateTax || { enabled: false, state: "CA" };
  const opts = STATE_TAX_OPTIONS.map(
    ([c, n]) =>
      `<option value="${c}" ${st.state === c ? "selected" : ""}>${n}</option>`,
  ).join("");
  const body = `<div class="field full"><label>State</label>
      <select id="stateTaxSel" onchange="onStateTaxSelect(this.value)">${opts}</select></div>
    ${
      st.state === "WA"
        ? checkField(
            st.waLtcExempt,
            "Exempt from the WA Cares long-term-care premium (0.58% of wages; needs an approved private LTC policy)",
            { id: "waLtcExempt", onchange: "onWaLtcExempt(this.checked)" },
          )
        : ""
    }
    <div class="item-note"><strong>California</strong>: the 2026 state brackets (1%–12.3%, plus 1% over $1M) on federal AGI less taxable Social Security (California does not tax it) and the larger of the state standard deduction and the Long Term Care medical itemized deduction (cost above 7.5% of that income), less the personal and age-65 exemption credits; capital gains are taxed as ordinary income. <strong>New York State</strong> (and, with the second choice, <strong>New York City resident</strong> tax on top): 2026 state brackets (3.9%–10.9%) on federal AGI less taxable Social Security and the $20,000 pension / annuity exclusion for each person 59½ or older (taken from their pension, annuity and pre-tax IRA income), less the larger of the standard deduction and the Long Term Care medical deduction, plus the high-income tax-benefit recapture (above $107,650 of NY AGI the lower brackets are phased out, so high earners pay a flat rate); the city adds 3.078%–3.876% on the same taxable income. New York does not index its brackets or deductions, so they shrink in today's $. <strong>Washington</strong>: no income tax, but a capital-gains excise tax of 7% on realized long-term gains from portfolio sales above $278,000 a year (one deduction per couple) and 9.9% on the part of the taxable gain above $1M; real estate and retirement accounts are exempt. State figures are held flat in today's $ (the states index them). The tax is paid as a household expense, like federal tax, and is not part of Total Tax (TT) or the effective rate.</div>`;
  document.getElementById("stateTaxPanel").innerHTML = featureBlock(
    "stateTax",
    "State income tax",
    "stateTax.enabled",
    !!st.enabled,
    body,
  );
  syncAssumpEnable();
}
function onWaLtcExempt(on) {
  setPath("stateTax.waLtcExempt", !!on);
  recompute();
  saveDebounced();
}
function onStateTaxSelect(code) {
  setPath("stateTax.state", code);
  renderStateTaxPanel();
  chartYMax.tax = null;
  recompute();
  saveDebounced();
}

// Long Term Care (Expenses card, first feature after Living expenses): per person start age (own age) + cost + new living expenses once LTC starts.
function renderLtcPanel() {
  const l = state.ltc || {},
    n = state.filingStatus === "married" ? 2 : 1;
  let html = ""; // always rendered; the card's Hide decides whether it is shown (Enable only decides whether it is used)
  {
    for (let i = 0; i < n; i++) {
      const L = l.people[i],
        b = personAgeBounds(i),
        nm = escHtml(state.people[i].name || "Person " + (i + 1));
      html += `${n > 1 ? `<div class="field full"><label><strong id="ltcName_${i}">${nm}</strong></label></div>` : ""}
      <div class="field full"><label>LTC start age</label>
        ${pairHtml("ltcStart_" + i, "ltc.people." + i + ".startAge", b[0], b[1], 1, Math.min(b[1], Math.max(b[0], Number(L.startAge) || b[0])), { kind: "person", i })}</div>
      <div class="field full inline"><label>LTC cost ($/yr, today's $)</label>
        <input type="number" class="money" min="0" step="1000" value="${L.cost || 0}" data-field="ltc.people.${i}.cost" oninput="onNumberInput('ltc.people.${i}.cost', this.value)"></div>`;
    }
    html += `<div class="field full inline"><label>${n > 1 ? "1st LTC living expenses" : "LTC living expenses"} ($/yr, today's $)</label>
      <input type="number" class="money" id="ltcLiving1" min="0" step="1000" value="${l.living1 != null ? l.living1 : ltcLiving1Default(n > 1)}" data-field="ltc.living1" oninput="onNumberInput('ltc.living1', this.value)"></div>`;
    if (n > 1)
      html += `<div class="field full inline"><label>2nd LTC living expenses ($/yr, today's $)</label>
      <input type="number" class="money" min="0" step="1000" value="${l.living2 != null ? l.living2 : LTC_LIVING2_DEFAULT}" data-field="ltc.living2" oninput="onNumberInput('ltc.living2', this.value)"></div>`;
  }
  document.getElementById("ltcPanel").innerHTML = featureBlock(
    "ltc",
    "Long Term Care (LTC)",
    "ltc.enabled",
    !!l.enabled,
    html,
  );
}

// Living expenses input: while the 1st LTC living expenses has not been set by the user it follows this value.
function onLivingInput(val) {
  onNumberInput("living", val);
  const el = document.getElementById("ltcLiving1");
  if (el && state.ltc && state.ltc.living1 == null)
    el.value = ltcLiving1Default(state.filingStatus === "married");
}

// Portfolio withdraw (Tax & Optimizations card; off by default). One LTCG-bracket slider that applies to every non-IDGT portfolio: each year, in portfolio order,
// each live (enabled, in its own age range, funded) portfolio sells as much as fits with taxable income staying within the chosen bracket (projection.js,
// "Brokerage withdraws"). The proceeds are household cash income; the gain share is realized LTCG. No start / end age, no fixed amount.
function renderPfWithdrawPanel() {
  const w = state.pfWithdraw || { enabled: false, ltcgPct: 0 };
  const idx = convStopIndex(LTCG_STOPS, w.ltcgPct),
    val = LTCG_STOPS[idx];
  const body = `<div class="field full"><label style="font-weight:400;font-size:11px">LTCG bracket to fill</label>
      <input type="range" id="pfWdSlider" min="0" max="${LTCG_STOPS.length - 1}" step="1" value="${idx}" oninput="onPfWithdrawStop(this.value)">
      <div class="cn" id="pfWdLbl" style="margin-top:2px">${ltcgStopText(val)}</div></div>
    ${checkField(w.acceptNiit, "Accept NIIT", { id: "pfWdNiit", onclick: "onPfAccept('acceptNiit',this.checked)" })}
    <div class="item-note">Unchecked (default): a sale is also limited so it does not push MAGI over the 3.8% Net Investment Income Tax threshold, even under the 20% (no limit) bracket. Checked: sell up to the bracket and pay the NIIT.</div>
    ${checkField(w.acceptTorpedo, "Accept Social Security Tax Torpedo", { id: "pfWdTorp", onclick: "onPfAccept('acceptTorpedo',this.checked)" })}
    <div class="item-note">Unchecked (default): a sale is also limited so it does not increase the year's taxable Social Security (no effect when there is no Social Security). Checked: the sale may pull more Social Security into taxable income (up to 85%).</div>
    <div class="item-note">Applies to <strong>every portfolio that is not an IDGT</strong>. Each year a portfolio sells as much as fits with taxable income (ordinary + qualified dividends + LTCG) staying within the chosen bracket, after any Roth conversion; the portfolios are taken in order, so a later one only gets what room is left. It applies only while a portfolio is inside its own age range. The proceeds count as household cash income (paying expenses first, any excess reinvested) and the gain share of the sale is realized long-term capital gain.</div>`;
  const el = document.getElementById("pfWithdrawPanel");
  if (!el) return;
  el.innerHTML = featureBlock(
    "pfWithdraw",
    "Portfolio withdraw",
    "pfWithdraw.enabled",
    !!w.enabled,
    body,
  );
  syncAssumpEnable();
}
// The two "Accept …" checkboxes recompute like every other feature toggle (onEnableToggle): the charts tween smoothly (450 ms). A toggle can move MAGI across an IRMAA tier
// and so add / remove the IRMAA or State tax line; updateChartInPlace (chartHelpers.js) keeps the surviving datasets so that does not rebuild the Total tax card.
function onPfAccept(field, on) {
  setPath("pfWithdraw." + field, !!on);
  saveDebounced();
  recompute();
}
function onPfWithdrawStop(idx) {
  const v = LTCG_STOPS[+idx];
  setPath("pfWithdraw.ltcgPct", v);
  const el = document.getElementById("pfWdLbl");
  if (el) el.textContent = ltcgStopText(v);
  saveDebounced();
  window.liveDrag = true;
  recompute();
  window.liveDrag = false;
}

// Spending guardrails (Expenses card, after the withdrawal order; off by default). Each year the withdrawal rate — what the portfolios must pay for the year's
// spending, over the invested balance at the start of the year — is compared with the initial rate. Too high: next year's discretionary spending is cut. See projection.js (`G`).
function renderGuardrailPanel() {
  const g = state.guardrail || {},
    num = (
      id,
      label,
      path,
      v,
      min,
      max,
      step,
      unit,
    ) => `<div class="field full inline"><label>${label}${unit ? " (" + unit + ")" : ""}</label>
      <input type="number" id="${id}" min="${min}" max="${max}" step="${step}" value="${v}" data-field="guardrail.${path}" oninput="onNumberInput('guardrail.${path}', this.value)"></div>`;
  const chk = (id, label, path, on) =>
    checkField(on, label, { id, onclick: `onGuardrailFlag('${path}',this.checked)` });
  const body = `${num("grDisc", "Discretionary share of living expenses", "discPct", g.discPct, 0, 100, 5, "%")}
    <div class="field full inline"><label>Starting withdrawal rate</label>
      <select id="grMode" onchange="onGuardrailMode(this.value)"><option value="initial" ${g.iwrMode !== "target" ? "selected" : ""}>First year without wages</option><option value="target" ${g.iwrMode === "target" ? "selected" : ""}>Target rate</option></select></div>
    ${num("grTarget", "Target rate", "targetWR", g.targetWR, 0.5, 20, 0.1, "%")}
    ${num("grBand", "Cut when the rate is above the starting rate by", "band", g.band, 0, 200, 5, "%")}
    ${num("grCut", "Cut discretionary spending by", "cutPct", g.cutPct, 0, 100, 1, "%")}
    ${chk("grPros", "Prosperity rule: raise spending when the rate falls by the same margin", "prosperity", !!g.prosperity)}
    ${num("grRaise", "Raise by", "raisePct", g.raisePct, 0, 100, 1, "%")}
    ${num("grSunset", "No changes in the last", "sunsetYears", g.sunsetYears, 0, 40, 1, "years")}
    ${chk("grExLtc", "Leave the Long Term Care cost out of the rate", "excludeLtc", !!g.excludeLtc)}
    <div class="item-note">Instead of spending the same amount until the money runs out, the household cuts back. The rate is what the portfolios pay for the year (living expenses, LTC, IRMAA, fees and tax, less Social Security, pensions, wages, rent and annuities) divided by the invested balance at the start of the year. When it is more than the chosen margin above the starting rate, <strong>next year's</strong> discretionary spending is cut; the essential part of living expenses is never cut. Cuts stay unless the prosperity rule is on. The Stress test card shows the balance at which the first cut fires; the Monte Carlo card shows how often and how deep the cuts go.</div>`;
  const el = document.getElementById("guardrailPanel");
  if (!el) return;
  el.innerHTML = featureBlock(
    "guardrail",
    "Spending guardrails",
    "guardrail.enabled",
    !!g.enabled,
    body,
  );
  syncAssumpEnable();
  syncGuardrailFields();
}
function syncGuardrailFields() {
  const g = state.guardrail || {},
    on = !!g.enabled,
    t = document.getElementById("grTarget"),
    r = document.getElementById("grRaise");
  if (t) t.disabled = !on || g.iwrMode !== "target";
  if (r) r.disabled = !on || !g.prosperity;
}
function onGuardrailMode(v) {
  setPath("guardrail.iwrMode", v);
  syncGuardrailFields();
  recompute();
  saveDebounced();
}
function onGuardrailFlag(path, v) {
  setPath("guardrail." + path, !!v);
  syncGuardrailFields();
  recompute();
  saveDebounced();
}

// Late-life medical shock (Expenses card, after the guardrails; off by default): an extra itemized medical cost for a few years late in life. It is added to the Long Term Care
// cost line, so the itemized deduction (above 7.5% of AGI) and the state medical deduction apply, and it is paid by the withdrawal order like any expense. See projection.js (`expMed`).
// The Stress test card's "Late-life medical shock" shows what it forces (sales, gains, tax) without putting it in the scenario.
function renderMedShockPanel() {
  const m = state.medShock || {},
    married =
      state.filingStatus === "married" && (state.people || []).length > 1;
  const num = (
    id,
    label,
    path,
    v,
    min,
    max,
    step,
    unit,
  ) => `<div class="field full inline"><label>${label}${unit ? " (" + unit + ")" : ""}</label>
      <input type="number" id="${id}" min="${min}" max="${max}" step="${step}" value="${v}" data-field="medShock.${path}" oninput="onNumberInput('medShock.${path}', this.value)"></div>`;
  const who = married
    ? `<div class="field full inline"><label>Whose age</label><select id="msWho" onchange="onMedShockWho(this.value)">${(
        state.people || []
      )
        .slice(0, 2)
        .map(
          (p, i) =>
            `<option value="${i}" ${(m.person === 1 ? 1 : 0) === i ? "selected" : ""}>${displayPersonName(p, i)}</option>`,
        )
        .join("")}</select></div>`
    : "";
  const body = `${who}${num("msAge", "Starts at age", "age", m.age, 50, 110, 1, "")}${num("msYears", "Lasts", "years", m.years, 1, 15, 1, "years")}${num("msCost", "Extra medical cost per year", "cost", m.cost, 0, 2000000, 5000, "today's $")}
    <div class="item-note">A sudden, large medical cost late in life, on top of any Long Term Care card above. It counts as an itemized medical deduction (the part above 7.5% of AGI), is paid from your accounts in the withdrawal order, and living expenses stay as they are. Selling taxable holdings to pay it realises capital gains; the Stress test card's <i>Late-life medical shock</i> shows how much, what tax follows, and which withdrawal order costs least.</div>`;
  const el = document.getElementById("medShockPanel");
  if (!el) return;
  el.innerHTML = featureBlock(
    "medShock",
    "Late-life medical shock",
    "medShock.enabled",
    !!m.enabled,
    body,
  );
  syncAssumpEnable();
}
function onMedShockWho(v) {
  setPath("medShock.person", parseInt(v, 10) === 1 ? 1 : 0);
  recompute();
  saveDebounced();
}
