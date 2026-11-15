'use strict';
// ═══════════════════════════════════════════════════════════════
// INPUT / ROTH IRA/401(k) — "Roth IRA / 401(k)" card (spec §4.4).
// ═══════════════════════════════════════════════════════════════
function buildRothCard(pid, p, married) {
  return `<div class="item">
      ${cardHeader('Roth IRA / 401(k)', pid + '.roth.enabled', p.roth.enabled, pid + '.roth.hidden', !!p.roth.hidden)}
      <div class="item-body ${p.roth.hidden ? '' : 'open'}">
        <div class="field full"><label>Current balance (today's $)</label>
          <input type="number" class="money" min="0" step="5000" value="${p.roth.balance || 0}" oninput="onNumberInput('${pid}.roth.balance', this.value)"></div>
        ${renderChangeRow(pid + '.roth.growth', p.roth.growth, 1)}
        ${rothDistHtml(pid, p)}
        <div class="field full"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;text-transform:none;letter-spacing:normal;font-size:12px"><input type="checkbox" ${p.roth.aum ? 'checked' : ''} onchange="onBeneToggle('${pid}.roth.aum', this.checked)"> AUM (this balance counts toward the AUM balance the AUM fee is charged on)</label></div>
        ${married ? `<div class="field full"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;text-transform:none;letter-spacing:normal;font-size:12px"><input type="checkbox" ${p.roth.bene ? 'checked' : ''} onchange="onBeneToggle('${pid}.roth.bene', this.checked)"> Inherited by spouse</label></div>` : ''}
        <div class="field full"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;text-transform:none;letter-spacing:normal;font-size:12px"><input type="checkbox" ${p.roth.stretch ? 'checked' : ''} onchange="onBeneToggle('${pid}.roth.stretch', this.checked)"> IRA stretch: keep growing until 10 years after ${married ? 'the 2nd' : "this person's"} passing</label></div>
      </div>
    </div>`;
}

// "Distribution" (planned withdrawals from the Roth IRA / 401(k)): none, the 10-year complete steady distribution, or an annual withdraw % of the balance. The money is tax-free,
// spendable household cash (compute/projection.js projRothSims has the rules). Fields: roth.dist = {mode, pct, startMode, start}.
function rothDistHtml(pid, p) {
  const idx = +pid.split('.')[1],
    ab = personAgeBounds(idx),
    d = Object.assign(defaultRothDist(), p.roth.dist || {});
  const sel = (v, label) => `<option value="${v}" ${d.mode === v ? 'selected' : ''}>${label}</option>`;
  const note = t => `<div class="cn" style="margin-top:4px">${t}</div>`;
  const on = d.mode === 'steady' || d.mode === 'pct';
  return `<div class="field full"><label>Distribution</label>
      <select onchange="onRothDistMode('${pid}', this.value)">
        ${sel('none', 'None (only pays expenses as a last resort)')}
        ${sel('steady', '10-year complete steady distribution')}
        ${sel('pct', 'Annual withdraw %')}
      </select>
      ${
        d.mode === 'pct'
          ? `<div style="margin-top:8px"><label style="font-weight:400;font-size:11px">Withdraw each year (% of the balance)</label>
               <input type="number" min="0" max="100" step="0.5" value="${Number(d.pct) || 0}" oninput="onRothDistPct('${pid}', this.value)"></div>
             ${note('Each year takes this share of the start-of-year balance. The account shrinks but never runs out on its own.')}`
          : ''
      }
      ${d.mode === 'steady' ? note("Empties the account in 10 years: equal yearly amounts in today's $ (at the growth rate entered above) and the 10th year takes whatever is left, so it ends at exactly zero.") : ''}
      ${
        on
          ? `<div style="margin-top:8px"><label style="font-weight:400;font-size:11px">Distribution start</label>
               <select onchange="onAgeRangeMode('${pid}.roth.dist','startMode',this.value)">
                 <option value="now" ${d.startMode !== 'custom' ? 'selected' : ''}>Now</option>
                 <option value="custom" ${d.startMode === 'custom' ? 'selected' : ''}>Custom age</option>
               </select>
               ${d.startMode === 'custom' ? pairHtml('rothDistStart_' + idx, pid + '.roth.dist.start', ab[0], ab[1], 1, Math.min(ab[1], Math.max(ab[0], Number(d.start) || ab[0])), {kind: 'person', i: idx}) : ''}</div>
             ${note('Tax-free spendable household cash; it pays expenses first, so portfolios and other accounts are drawn less. Treated as a qualified distribution: the 59\u00bd and 5-year rules are not modeled. It stops when the account ends (at the passing, unless inherited by the spouse) and is not taken during the IRA-stretch years.')}`
          : ''
      }
    </div>`;
}
function onRothDistMode(pid, mode) {
  setPath(pid + '.roth.dist.mode', mode);
  renderIncomeForms();
  recompute();
  saveDebounced();
}
function onRothDistPct(pid, val) {
  setPath(pid + '.roth.dist.pct', Math.min(100, Math.max(0, +val || 0)));
  recomputeDebounced();
  saveDebounced();
}
