"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / SHARED ACCOUNT CONTROLS — the fields that the Pre-tax IRA card, the Roth IRA card and the Inheritance card's inherited IRA items
// all offer. Each builder takes `base` (the state path of the account that owns the fields: 'people.0.ira', 'people.0.roth' or
// 'people.0.inhIras.2') and `a` (that object), so the three kinds of account draw the same control the same way and a new field is added once.
//   `o.inherited` = an inherited account: no start / end age range and no IRA stretch, it starts when inherited and is empty by year 10 (texts follow).
// The state defaults for these fields are in core/defaults.js (defaultAccountParams); the engine side is convPlan / rothDistAmount in compute/projection.js.
// ═══════════════════════════════════════════════════════════════
// A "field full" row holding one check box that sets the boolean at `path` (pathCheckField, input/controls.js).
function acctCheckField(on, path, label) {
  return pathCheckField(on, path, label);
}
function acctAumField(base, a) {
  return acctCheckField(
    a.aum,
    `${base}.aum`,
    "AUM (this balance counts toward the AUM balance the AUM fee is charged on)",
  );
}
function acctBeneField(base, a, married) {
  return married
    ? acctCheckField(a.bene, `${base}.bene`, "Inherited by spouse")
    : "";
}
// IRA stretch: the Pre-tax IRA and Roth IRA cards only (an inherited account never goes beyond 10 years).
function acctStretchField(base, a, married) {
  return acctCheckField(
    a.stretch,
    `${base}.stretch`,
    `IRA stretch: keep growing until 10 years after ${married ? "the 2nd" : "this person's"} passing`,
  );
}

// "Annual withdraw" (pre-tax accounts): $/yr or "below IRMAA & tax brackets", plus (Pre-tax IRA card only) the "Withdraw is Roth conversion" box.
//   o = {pairId, bounds, inherited}: the id of the $ slider/number pair and its bounds record (it follows the balance box).
function acctAnnualWithdrawField(base, a, o) {
  const bracket = a.convMode === "bracket";
  return `<div class="field full"><label>Annual withdraw</label>
          <select data-field="${base}.convMode" onchange="onConvMode('${base}',this.value)">
            <option value="fixed" ${(a.convMode || "fixed") === "fixed" ? "selected" : ""}>$/yr, today's $</option>
            <option value="bracket" ${bracket ? "selected" : ""}>Below IRMAA &amp; tax brackets</option>
          </select>
          ${
            bracket
              ? `<div class="conv-sliders">${convSliderHtml(base, "ord", a)}${convSliderHtml(base, "irmaa", a)}</div>
               <div class="cn" style="margin-top:4px">Withdraws as much ${o.inherited ? "of this IRA" : "pre-tax IRA"} as fits <strong>below both</strong> brackets: taxable ordinary income stays below the chosen ordinary bracket, and MAGI stays below the chosen IRMAA bracket${o.inherited ? "" : " (the line labeled with that Part B % on the MAGI chart)"}. Slide to 0 to block withdrawals, or to the end for no limit.${o.inherited ? "" : " Dollar amounts follow the Single / Married setting."}</div>`
              : pairHtml(
                  o.pairId,
                  base + ".conv",
                  0,
                  Math.max(0, Number(a.balance) || 0),
                  1000,
                  a.conv || 0,
                  o.bounds,
                  true,
                )
          }
          ${
            o.inherited
              ? '<div class="cn" style="margin-top:8px">An inherited IRA cannot be converted to a Roth IRA: the withdrawn amount is taxed as ordinary income and is spendable household cash.</div>'
              : convToRothHtml(base, a)
          }</div>`;
}

// "Withdraw start" (pre-tax accounts). o = {idx (person), pairId, inherited, rmdLabel (Pre-tax IRA card: "RMD start (age 75)")}.
function acctWithdrawStartField(base, a, o) {
  const ab = personAgeBounds(o.idx),
    mode = a.convStartMode;
  const opt = (v, label, sel) =>
    `<option value="${v}" ${sel ? "selected" : ""}>${label}</option>`;
  const first = o.inherited
    ? opt("now", "When inherited", (mode || "now") === "now" || mode === "rmd")
    : opt("rmd", o.rmdLabel, (mode || "rmd") === "rmd") +
      opt("now", "Now", mode === "now");
  return `<div class="field full"><label>Withdraw start</label>
          <select data-field="${base}.convStartMode" onchange="onAgeRangeMode('${base}','convStartMode',this.value)">
            ${first}
            ${opt("custom", "Custom age", mode === "custom")}
            ${opt("bracket", "When tax bracket is below x%", mode === "bracket")}
            ${opt("itemized", "When itemized deductions &gt; a value", mode === "itemized")}
            ${opt("ltc", "When LTC starts", mode === "ltc")}
          </select>
          ${mode === "custom" ? pairHtml(o.pairId, base + ".convStart", ab[0], ab[1], 1, Math.min(ab[1], Math.max(ab[0], Number(a.convStart) || ab[0])), { kind: "person", i: o.idx }) : ""}
          ${convStartTriggerHtml(base, a)}</div>`;
}

// The state object at a path such as 'people.0.roth' or 'people.0.inhIras.2'.
function acctObj(base) {
  return String(base)
    .split(".")
    .reduce((o, k) => (o == null ? undefined : o[k]), state);
}
// "Distribution" (Roth accounts): planned, tax-free withdrawals: none, the 10-year complete steady distribution, or an annual withdraw % of the balance.
//   Field: <account>.dist = {mode, pct, startMode, start}. The rules (and how an inherited account differs: it begins the year after it arrives and year 10 still empties it)
//   are in compute/projection.js (rothDistAmount, projRothSims, projYearAccounts). o = {idx (person), pairId (start-age pair), inherited}.
function acctDistributionField(base, a, o) {
  const ab = personAgeBounds(o.idx),
    d = Object.assign(defaultRothDist(), a.dist || {}),
    inh = !!o.inherited;
  const sel = (v, label) =>
    `<option value="${v}" ${d.mode === v ? "selected" : ""}>${label}</option>`;
  const note = (t) => `<div class="cn" style="margin-top:4px">${t}</div>`;
  const on = d.mode === "steady" || d.mode === "pct";
  return `<div class="field full"><label>Distribution</label>
      <select data-field="${base}.dist.mode" onchange="onAcctDistMode('${base}', this.value)">
        ${sel("none", inh ? "None (all in year 10)" : "None (only pays expenses as a last resort)")}
        ${sel("steady", "10-year complete steady distribution")}
        ${sel("pct", "Annual withdraw %")}
      </select>
      ${
        d.mode === "pct"
          ? `<div style="margin-top:8px"><label style="font-weight:400;font-size:11px">Withdraw each year (% of the balance)</label>
               <input type="number" data-field="${base}.dist.pct" min="0" max="100" step="0.5" value="${Number(d.pct) || 0}" oninput="onAcctDistPct('${base}', this.value)"></div>
             ${note(inh ? "Each year takes this share of the start-of-year balance; year 10 takes whatever is left." : "Each year takes this share of the start-of-year balance. The account shrinks but never runs out on its own.")}`
          : ""
      }
      ${
        d.mode === "steady"
          ? note(
              inh
                ? "Equal yearly amounts in today's $ (at the growth rate entered above) that leave exactly zero at the year-10 deadline."
                : "Empties the account in 10 years: equal yearly amounts in today's $ (at the growth rate entered above) and the 10th year takes whatever is left, so it ends at exactly zero. Money added later (Roth conversions, contributions) raises the later amounts.",
            )
          : ""
      }
      ${
        on
          ? `<div style="margin-top:8px"><label style="font-weight:400;font-size:11px">Distribution start</label>
               <select data-field="${base}.dist.startMode" onchange="onAgeRangeMode('${base}.dist','startMode',this.value)">
                 <option value="now" ${d.startMode !== "custom" ? "selected" : ""}>${inh ? "When inherited" : "Now"}</option>
                 <option value="custom" ${d.startMode === "custom" ? "selected" : ""}>Custom age</option>
               </select>
               ${d.startMode === "custom" ? pairHtml(o.pairId, base + ".dist.start", ab[0], ab[1], 1, Math.min(ab[1], Math.max(ab[0], Number(d.start) || ab[0])), { kind: "person", i: o.idx }) : ""}</div>
             ${note(
               inh
                 ? "Tax-free spendable household cash. It begins the year after the account arrives (or at the custom age of its holder) and the 10-year deadline never moves: year 10 takes everything left."
                 : "Tax-free spendable household cash; it pays expenses first, so portfolios and other accounts are drawn less. Treated as a qualified distribution: the 59½ and 5-year rules are not modeled. It stops when the account ends (at the passing, unless inherited by the spouse) and is not taken during the IRA-stretch years.",
             )}`
          : ""
      }
    </div>`;
}
function onAcctDistMode(base, mode) {
  const a = acctObj(base);
  if (!a) return;
  if (!a.dist) a.dist = defaultRothDist(); // saves from before the setting
  a.dist.mode = mode;
  renderIncomeForms();
  recompute();
  saveDebounced();
}
function onAcctDistPct(base, val) {
  const a = acctObj(base);
  if (!a) return;
  if (!a.dist) a.dist = defaultRothDist();
  a.dist.pct = Math.min(100, Math.max(0, +val || 0));
  recomputeDebounced();
  saveDebounced();
}
