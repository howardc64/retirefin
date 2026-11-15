"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / ROTH IRA/401(k) — "Roth IRA / 401(k)" card (spec §4.4).
// ═══════════════════════════════════════════════════════════════
function buildRothCard(pid, p, married) {
  const idx = +pid.split(".")[1];
  return `<div class="item">
      ${cardHeader("Roth IRA / 401(k)", pid + ".roth.enabled", p.roth.enabled, pid + ".roth.hidden", !!p.roth.hidden)}
      <div class="item-body ${p.roth.hidden ? "" : "open"}">
        <div class="field full"><label>Current balance (today's $)</label>
          <input type="number" class="money" min="0" step="5000" value="${p.roth.balance || 0}" data-field="${pid}.roth.balance" oninput="onNumberInput('${pid}.roth.balance', this.value)"></div>
        ${renderChangeRow(pid + ".roth.growth", p.roth.growth, 1)}
        ${acctDistributionField(pid + ".roth", p.roth, { idx, pairId: "rothDistStart_" + idx })}
        ${acctAumField(pid + ".roth", p.roth)}
        ${acctBeneField(pid + ".roth", p.roth, married)}
        ${acctStretchField(pid + ".roth", p.roth, married)}
      </div>
    </div>`;
}
