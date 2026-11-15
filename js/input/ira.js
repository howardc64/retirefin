"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / PRE-TAX IRA — "Pre-tax IRA / 401(k)" card, including the
// RMD-age default and the annual Roth-conversion field (spec §4.4).
// ═══════════════════════════════════════════════════════════════
function buildIraCard(pid, p, married) {
  const idx = +pid.split(".")[1];
  const rmdAge = rmdAgeForBirthYear(p.birthYear, p.birthMonth);
  return `<div class="item">
      ${cardHeader("Pre-tax IRA / 401(k)", pid + ".ira.enabled", p.ira.enabled, pid + ".ira.hidden", !!p.ira.hidden)}
      <div class="item-body ${p.ira.hidden ? "" : "open"}">
        <div class="field full"><label>Current balance (today's $)</label>
          <input type="number" class="money" min="0" step="5000" value="${p.ira.balance}" oninput="onIraBalance('${pid}', this.value)"></div>
        ${renderAgeRangeRow(
          pid + ".ira.ar",
          p.ira.ar,
          [
            { value: "rmd", label: "RMD age (" + rmdAge + ")" },
            { value: "now", label: "Now" },
            { value: "custom", label: "Custom age" },
          ],
          [
            { value: "passing", label: "Passing" },
            { value: "custom", label: "Custom age" },
          ],
        )}
        ${renderChangeRow(pid + ".ira.growth", p.ira.growth, 1)}
        ${acctAnnualWithdrawField(pid + ".ira", p.ira, { pairId: "conv_" + idx, bounds: { kind: "ira", i: idx } })}
        ${acctWithdrawStartField(pid + ".ira", p.ira, { idx, pairId: "convStart_" + idx, rmdLabel: "RMD start (age " + +resolveAgeRange(p.ira.ar, p)[0].toFixed(1) + ")" })}
        ${acctAumField(pid + ".ira", p.ira)}
        ${acctBeneField(pid + ".ira", p.ira, married)}
        ${acctStretchField(pid + ".ira", p.ira, married)}
      </div>
    </div>`;
}

// The "Withdraw is Roth conversion" box under the annual-withdraw amount (pre-tax IRA card and inherited pre-tax IRA cards). Checked (default) = the withdrawn
// amount moves into the holder's Roth IRA (which must be enabled); unchecked = an ordinary withdrawal: the same ordinary income, but spendable household cash.
function convToRothHtml(base, ira) {
  const on = ira.convToRoth !== false;
  return `${checkLabel(on, "Withdraw is Roth conversion", { field: `${base}.convToRoth`, onchange: `onBeneToggle('${base}.convToRoth', this.checked)`, cls: "chk-top" })}
    <div class="cn" style="margin-top:2px">${on ? "The withdrawn amount is added to the Roth IRA (which must be enabled) and is not spendable." : "The withdrawn amount is taxed as ordinary income and is spendable household cash."}</div>`;
}
// Discrete slider for one "below bracket" limit. `which` = 'ord' (ordinary income tax bracket) or 'irmaa' (IRMAA bracket, Part B % over standard).
function convStopText(which, v) {
  const married = state.filingStatus === "married",
    st = married ? "Married" : "Single";
  if (which === "ord") {
    if (v == null) return "No ordinary income limit";
    if (!(v > 0)) return "Below the 0 bracket \u2014 no conversion";
    const top = convOrdTop(v, married ? MFJ_ORD : SGL_ORD);
    return `Below the ${v}% bracket \u00b7 taxable ordinary income \u2264 $${Math.round(top).toLocaleString()} (${st})`;
  }
  if (v == null) return "No IRMAA limit";
  if (!(v > 0)) return "Below the standard bracket \u2014 no conversion";
  const cap = convMagiCap(v, married ? IRMAA_MFJ : IRMAA_SGL) + 1;
  return `Below the +${v}% IRMAA bracket \u00b7 MAGI < $${Math.round(cap).toLocaleString()} (${st})`;
}
// Extra control under "Conversion start" for the three trigger starts. Each trigger is tested on the year's tax with no conversion; once it is
// met the IRA converts every later year too.
function convStartBracketText(v) {
  const married = state.filingStatus === "married",
    st = married ? "Married" : "Single";
  const top = convOrdTop(v, married ? MFJ_ORD : SGL_ORD);
  return `Starts when taxable ordinary income is below the ${v}% bracket \u00b7 \u2264 $${Math.round(top).toLocaleString()} (${st})`;
}
// `base` = the state path of the account that owns these fields ('people.0.ira', or 'people.0.inhIras.2' for an inherited pre-tax IRA); `ira` = that object.
// Both kinds of account share these controls, so an inherited IRA offers exactly the Roth-conversion settings of the Pre-tax IRA card.
function convDomId(base) {
  return String(base).replace(/\./g, "_");
}
function convStartTriggerHtml(base, ira) {
  const mode = ira.convStartMode;
  const note = (t) => `<div class="cn" style="margin-top:4px">${t}</div>`;
  if (mode === "bracket") {
    const stops = CONV_START_BRACKET_STOPS,
      idx = convStopIndex(stops, ira.convStartBracket),
      v = stops[idx];
    return `<div style="margin-top:8px"><label style="font-weight:400;font-size:11px">Ordinary income tax bracket</label>
      <input type="range" data-field="${base}.convStartBracket" min="0" max="${stops.length - 1}" step="1" value="${idx}" oninput="onConvStartBracket('${base}',this.value)">
      <div class="cn" id="convStartLbl_${convDomId(base)}" style="margin-top:2px">${convStartBracketText(v)}</div></div>
      ${note("Withdrawals start the first year the household's taxable ordinary income (before any conversion) is that low, then continue every year. Dollar amounts follow the Single / Married setting.")}`;
  }
  if (mode === "itemized") {
    const std = state.filingStatus === "married" ? STD_MFJ : STD_SGL;
    return `<div style="margin-top:8px"><label style="font-weight:400;font-size:11px">Itemized deductions exceed (today's $)</label>
      <input type="number" class="money" min="0" step="1000" value="${Number(ira.convStartItemized) || 0}" data-field="${base}.convStartItemized" oninput="onNumberInput('${base}.convStartItemized', this.value)"></div>
      ${note("Itemized deductions here are the Long Term Care cost above 7.5% of AGI (the standard deduction is $" + Math.round(std).toLocaleString() + "). Withdrawals start the first year it exceeds this value, then continue every year.")}`;
  }
  if (mode === "ltc") {
    const on = !!(state.ltc && state.ltc.enabled);
    return note(
      "Withdrawals start the year the first Long Term Care start age is reached, then continue every year." +
        (on
          ? ""
          : " <strong>Long Term Care is not enabled in the Expenses panel, so withdrawals never start.</strong>"),
    );
  }
  return "";
}
function onConvStartBracket(base, idx) {
  const v = CONV_START_BRACKET_STOPS[+idx];
  setPath(base + ".convStartBracket", v);
  const el = document.getElementById("convStartLbl_" + convDomId(base));
  if (el) el.textContent = convStartBracketText(v);
  saveDebounced();
  window.liveDrag = true;
  recompute();
  window.liveDrag = false;
}
function convSliderHtml(base, which, ira) {
  const stops = which === "ord" ? CONV_ORD_STOPS : CONV_IRMAA_STOPS;
  const v = which === "ord" ? ira.convOrdPct : ira.convIrmaaPct;
  const idx = convStopIndex(stops, v),
    val = stops[idx];
  const title =
    which === "ord"
      ? "Ordinary income tax bracket"
      : "IRMAA bracket (Part B %)";
  return `<div style="flex:1 1 0;min-width:0"><label style="font-weight:400;font-size:11px">${title}</label>
    <input type="range" data-field="${base}.${which === "ord" ? "convOrdPct" : "convIrmaaPct"}" min="0" max="${stops.length - 1}" step="1" value="${idx}" oninput="onConvStop('${base}','${which}',this.value)">
    <div class="cn" id="convLbl_${convDomId(base)}_${which}" style="margin-top:2px">${convStopText(which, val)}</div></div>`;
}
function onConvStop(base, which, idx) {
  const stops = which === "ord" ? CONV_ORD_STOPS : CONV_IRMAA_STOPS;
  const v = stops[+idx];
  setPath(base + "." + (which === "ord" ? "convOrdPct" : "convIrmaaPct"), v);
  const el = document.getElementById(
    "convLbl_" + convDomId(base) + "_" + which,
  );
  if (el) el.textContent = convStopText(which, v);
  saveDebounced();
  window.liveDrag = true;
  recompute();
  window.liveDrag = false;
}
function onConvMode(base, mode) {
  setPath(base + ".convMode", mode);
  renderIncomeForms();
  recompute();
  saveDebounced();
}
function onIraBalance(pid, val) {
  onNumberInput(pid + ".ira.balance", val);
  const idx = +pid.split(".")[1],
    max = Math.max(0, +val || 0);
  const r = document.getElementById("conv_" + idx + "_r");
  if (r) {
    r.max = max;
    if (+r.value > max) {
      setPair("conv_" + idx, max);
      setPath(pid + ".ira.conv", max);
    }
  }
}
