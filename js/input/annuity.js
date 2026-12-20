"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / ANNUITY — "Annuity" card: one or more annuity contracts per
// person, added/removed like brokerage portfolios. Each has a name and a contract type
// (docs/ANNUITY_DESIGN.md): Custom (account value, credited growth net of fees, payout fixed $ or % of the value,
// payout tax treatment, passing benefit — the original card), SPIA / DIA (income annuity: premium, quoted payout,
// escalator, joint-life, period certain / refund), MYGA (a rate guaranteed for some years, then a renewal rate).
// Only the fields of the chosen type are shown; switching types never clears a value. The projection is in
// compute/annuitySim.js (simulateAnnuity).
// ═══════════════════════════════════════════════════════════════
const ANN_TYPES = [
  ["custom", "Custom (account value)"],
  ["spia", "Immediate income annuity (SPIA)"],
  ["dia", "Deferred income annuity (DIA)"],
  ["myga", "Fixed deferred (MYGA)"],
];
const annOpt = (v, cur, t) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${t}</option>`;
const annSelect = (label, path, cur, opts, handler, full) =>
  `<div class="field${full ? " full" : ""}"><label>${label}</label><select data-field="${path}" onchange="${handler || "onAnnuitySelect"}('${path}', this.value)">${opts.map(([v, t]) => annOpt(v, cur, t)).join("")}</select></div>`;
const annNum = (label, path, val, o) =>
  `<div class="field"><label>${label}</label><input type="number"${o && o.money ? ' class="money"' : ""} min="${o && o.min != null ? o.min : 0}"${o && o.max != null ? ` max="${o.max}"` : ""} step="${(o && o.step) || 1}"${o && o.ph ? ` placeholder="${o.ph}"` : ""} value="${val}" data-field="${path}" oninput="onNumberInput('${path}', this.value)"></div>`;
const annChange = (path, change, defPct, label, fixedLabel) =>
  renderChangeRow(path, change, defPct, fixedLabel).replace("<label>Annual change</label>", `<label>${label}</label>`);
const annAgeRange = ap =>
  [
    [{ value: "now", label: "Now" }, { value: "custom", label: "Custom age" }],
    [{ value: "custom", label: "Custom age" }, { value: "passing", label: "Passing" }],
  ];
function annAge(ap, a) {
  const [s, e] = annAgeRange(ap);
  return renderAgeRangeRow(ap + ".ar", a.ar, s, e);
}
function annPremium(ap, a, label, ph) {
  const hasPrem = a.premium != null && a.premium !== "";
  return `<div class="field"><label>${label}</label><input type="number" class="money" min="0" step="5000" placeholder="${ph}" value="${hasPrem ? a.premium : ""}" oninput="onAnnuityOptional('${ap}.premium', this.value)"></div>`;
}
// Payout: fixed nominal $ or a % of the account value (Custom and MYGA).
function annPayout(ap, a) {
  const pm = a.payoutMode === "pct" ? "pct" : "fixed";
  return (
    annSelect("Annual payout", ap + ".payoutMode", pm, [["fixed", "Fixed $ (no COLA)"], ["pct", "% of annual account value"]]) +
    (pm === "pct"
      ? annNum("Payout % of account value / yr", ap + ".payoutPct", a.payoutPct != null ? a.payoutPct : 5, { max: 100, step: 0.1 })
      : annNum("Fixed annual payout ($)", ap + ".payout", a.payout || 0, { money: true, step: 500 }))
  );
}
const annTaxMenu = (ap, a) => {
  const tax = a.tax || "lifo";
  return (
    annSelect(
      "Payout tax treatment",
      ap + ".tax",
      tax,
      [
        ["lifo", "Non-qualified withdrawals (gain first)"],
        ["exclusion", "Non-qualified annuitized (exclusion ratio)"],
        ["taxable", "Qualified / IRA (fully taxable)"],
        ["exempt", "Tax-exempt (% of each payout)"],
      ],
      null,
      true,
    ) +
    (tax === "exempt"
      ? `<div class="field full"><label>Tax-exempt % of each payout and of the passing benefit (untaxed; payouts still count toward MAGI / SS taxation)</label><input type="number" min="0" max="100" step="1" value="${a.exemptPct != null ? a.exemptPct : 100}" data-field="${ap}.exemptPct" oninput="onNumberInput('${ap}.exemptPct', this.value)"></div>`
      : "")
  );
};
// Types other than Custom: the tax treatment follows from the money used (after-tax → exclusion ratio / LIFO, IRA → taxable, Roth → exempt); "manually" brings back the full menu.
function annFunding(ap, a) {
  return (
    annSelect("Funded with", ap + ".funding", a.funding || "aftertax", [["aftertax", "After-tax money (non-qualified)"], ["ira", "IRA / 401(k) (qualified)"], ["roth", "Roth"]], null, true) +
    checkField(a.taxOverride === true, "Set the tax treatment manually", { field: ap + ".taxOverride", onchange: `onAnnuityToggle('${ap}.taxOverride', this.checked)` }) +
    (a.taxOverride === true ? annTaxMenu(ap, a) : "")
  );
}
function annPassing(ap, a, married) {
  const pb = a.pb || "value";
  return `${annSelect("Passing benefit (paid to heirs)", ap + ".pb", pb, [["fixed", "Fixed $ (no COLA)"], ["initial", "Initial account value (not adjusted)"], ["value", "Account value at passing"]])}
    ${pb === "fixed" ? annNum("Fixed passing benefit ($)", ap + ".pbFixed", a.pbFixed || 0, { money: true, step: 5000 }) : ""}
    <div class="field full"><div class="item-note">Passing benefit is paid when the contract ends (this person's passing, or the spouse's if it continues). Taxable part: all of it if qualified; the amount above the remaining premium if non-qualified. It is shown for the legacy and is not household cash flow.</div></div>
    ${married ? pathCheckField(a.bene, `${ap}.bene`, "Joint owned with spouse") : ""}`;
}
function annCustomFields(ap, a, married) {
  return `${annNum("Account value (today's $)", ap + ".value", a.value || 0, { money: true, step: 5000 })}
    ${annPremium(ap, a, "Premium paid / cost basis ($) · optional", "Blank = value")}
    ${annChange(ap + ".growth", a.growth, 4, "Credited growth (nominal, net of fees)")}
    ${checkField(a.marketLinked === true, "Market-linked: the account value follows the market scenario (stress test, market path, Monte Carlo) like a portfolio", { field: ap + ".marketLinked", onchange: `onAnnuityToggle('${ap}.marketLinked', this.checked)` })}
    ${annAge(ap, a)}
    ${annPayout(ap, a)}
    ${annTaxMenu(ap, a)}
    ${annPassing(ap, a, married)}`;
}
function annMygaFields(ap, a, married) {
  const acc = a.acc || {};
  return `${annNum("Account value (today's $)", ap + ".value", a.value || 0, { money: true, step: 5000 })}
    ${annPremium(ap, a, "Premium paid / cost basis ($) · optional", "Blank = value")}
    ${annChange(ap + ".growth", a.growth, 4, "Guaranteed rate (nominal, net of fees)")}
    ${annNum("Years left in the rate guarantee", ap + ".acc.guaranteeYears", acc.guaranteeYears != null ? acc.guaranteeYears : 5, { max: 60 })}
    ${annChange(ap + ".acc.renew", acc.renew || { mode: "custom", value: 3 }, 3, "Rate after the guarantee ends (nominal)")}
    ${annAge(ap, a)}
    ${annPayout(ap, a)}
    ${annFunding(ap, a)}
    ${annPassing(ap, a, married)}`;
}
function annIncomeFields(ap, a, married, type) {
  const inc = a.inc || {},
    life = inc.lifeContingent !== false,
    joint = married && inc.jointAnnuitant === true,
    certain = Number(inc.certainYears) || 0;
  return `${annPremium(ap, a, "Premium paid ($)", "Basis for the tax-free part")}
    ${annNum("Annual payout at the first payment ($, as quoted)", ap + ".inc.amount", inc.amount || 0, { money: true, step: 500 })}
    ${annChange(ap + ".inc.esc", inc.esc || { mode: "fixed", value: 0 }, 3, "Payout change after the first payment", "Level (no increase)")}
    ${annAge(ap, a)}
    ${annSelect("Payments", ap + ".inc.lifeContingent", life ? "true" : "false", [["true", "For life"], ["false", "Term certain"]], "onAnnuityBool")}
    ${annNum(life ? "Years guaranteed to heirs (0 = none)" : "Term (years)", ap + ".inc.certainYears", certain, { max: 60 })}
    ${married ? checkField(joint, "Joint life with spouse (the payout continues to the survivor)", { field: ap + ".inc.jointAnnuitant", onchange: `onAnnuityToggle('${ap}.inc.jointAnnuitant', this.checked)` }) : ""}
    ${joint ? annSelect("Payout to the survivor", ap + ".inc.survivorPct", inc.survivorPct != null ? inc.survivorPct : 100, [[100, "100%"], [75, "75%"], [50, "50%"], [0, "None"]], "onAnnuityNumSelect") : ""}
    ${annSelect("Refund to heirs", ap + ".inc.refund", inc.refund || "none", [["none", "None"], ["cash", "Cash refund"], ["installment", "Installment refund"]])}
    ${certain > 0 || (inc.refund && inc.refund !== "none") ? annNum("Rate for the heirs' lump sum (%)", ap + ".inc.commuteRate", inc.commuteRate != null ? inc.commuteRate : 3, { max: 20, step: 0.25 }) : ""}
    ${annFunding(ap, a)}
    <div class="field full"><div class="item-note">${type === "dia" ? "Set the payout Start age to when the income begins; the premium is already paid." : "Set Start to Now if the payments have begun."} Enter what the insurer quotes. The payout continues for as long as the annuitant lives (there is no account value). With after-tax money the tax-free part is the premium ÷ the projected total payouts until the premium is recovered, then everything is taxable. What is still owed to heirs (the unpaid premium of a refund, the remaining guaranteed payments) is shown as the passing benefit, as a lump sum.</div></div>`;
}
function buildAnnuityCard(pid, i, p, married) {
  const annuities = Array.isArray(p.annuities) ? p.annuities : [];
  return `<div class="item">
      <div class="item-head" onclick="toggleItem(this)">
        <label>Annuity</label>
        <button type="button" class="btn" style="padding:3px 9px;font-size:10px" onclick="event.stopPropagation(); addAnnuity(${i})">＋ Add</button>
      </div>
      <div class="item-body open annuity-list">
        ${
          annuities.length
            ? annuities
                .map((a, ai) => {
                  const ap = pid + ".annuities." + ai,
                    type = ANN_TYPES.some(t => t[0] === a.type) ? a.type : "custom";
                  const fields = type === "spia" || type === "dia" ? annIncomeFields(ap, a, married, type) : type === "myga" ? annMygaFields(ap, a, married) : annCustomFields(ap, a, married);
                  return `
          <div class="item annuity-card" style="margin:0;padding:10px 11px">
            ${cardHeader(`<span class="an-title" style="font-size:12px">${escHtml((a.name && a.name.trim()) || "Annuity " + (ai + 1))}</span>`, ap + ".enabled", a.enabled !== false, ap + ".hidden", !!a.hidden, `<button type="button" class="btn btn-danger" style="padding:2px 8px;font-size:10px" onclick="removeAnnuity(${i},${ai})">Remove</button>`)}
            <div class="item-body ${a.hidden ? "" : "open"} annuity-fields">
              <div class="field full"><label>Annuity name</label><input type="text" maxlength="40" placeholder="Annuity ${ai + 1}" value="${escAttr(a.name || "")}" oninput="onAnnuityName('${pid}',${ai},this.value,this)"></div>
              ${annSelect("Contract type", ap + ".type", type, ANN_TYPES, null, true)}
              ${fields}
            </div>
          </div>`;
                })
                .join("")
            : `<div class="item-note">Add one or more annuities to include annuity payouts and their account value.</div>`
        }
      </div>
    </div>`;
}
