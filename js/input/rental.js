"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / RENTAL — "Rental income" card (spec §4.4): one or more rental
// properties per person, added/removed like brokerage portfolios. Each has a
// name, taxable annual amount, annual (non-cash) depreciation, age range,
// annual change and an optional survivor flag.
// ═══════════════════════════════════════════════════════════════
function buildRentalCard(pid, p) {
  const idx = +pid.split(".")[1],
    married = state.filingStatus === "married";
  const rentals = Array.isArray(p.rentals) ? p.rentals : [];
  return `<div class="item">
      <div class="item-head" onclick="toggleItem(this)">
        <label>Rental income</label>
        <button type="button" class="btn" style="padding:3px 9px;font-size:10px" onclick="event.stopPropagation(); addRental(${idx})">＋ Add</button>
      </div>
      <div class="item-body open rental-list">
        ${
          rentals.length
            ? rentals
                .map((r, ri) => {
                  const rp = pid + ".rentals." + ri;
                  return `
          <div class="item rental-card" style="margin:0;padding:10px 11px">
            ${cardHeader(`<span class="rt-title" style="font-size:12px">${escHtml((r.name && r.name.trim()) || "Rental " + (ri + 1))}</span>`, rp + ".enabled", r.enabled !== false, rp + ".hidden", !!r.hidden, `<button type="button" class="btn btn-danger" style="padding:2px 8px;font-size:10px" onclick="removeRental(${idx},${ri})">Remove</button>`)}
            <div class="item-body ${r.hidden ? "" : "open"} rental-fields">
              <div class="field full"><label>Rental name</label><input type="text" maxlength="40" placeholder="Rental ${ri + 1}" value="${escAttr(r.name || "")}" oninput="onRentalName('${pid}',${ri},this.value,this)"></div>
              <div class="field"><label>Taxable annual amount (today's $)</label>
                <input type="number" class="money" min="0" step="500" value="${r.amount || 0}" data-field="${rp}.amount" oninput="onNumberInput('${rp}.amount', this.value)"></div>
              <div class="field"><label>Annual depreciation (today's $) · non-cash</label>
                <input type="number" class="money" min="0" step="500" value="${r.depreciation || 0}" data-field="${rp}.depreciation" oninput="onNumberInput('${rp}.depreciation', this.value)"></div>
              <div class="field full"><div class="item-note">The taxable amount is net of depreciation (Schedule E). Depreciation is cash to the household but untaxed; it is a fixed dollar amount (straight-line), so it shrinks in today's $, and follows this rental's age range.</div></div>
              <div class="field full"><label>Net investment income tax (3.8%)</label>
                <select data-field="${rp}.niitStatus" onchange="onFieldInput('${rp}.niitStatus', this.value)">
                  <option value="passive" ${r.niitStatus !== "business" ? "selected" : ""}>Passive rental — net income is investment income</option>
                  <option value="business" ${r.niitStatus === "business" ? "selected" : ""}>Active trade or business — excluded</option>
                </select>
                <div class="item-note">Most rentals are passive, so the taxable amount above counts toward NIIT once MAGI passes the threshold. Choose <em>Active trade or business</em> only if you materially participate in a rental that is a business (for example a real estate professional, or a rental with substantial services).</div></div>
              ${renderAgeRangeRow(
                rp + ".ar",
                r.ar,
                [
                  { value: "now", label: "Now" },
                  { value: "custom", label: "Custom age" },
                ],
                [
                  { value: "custom", label: "Custom age" },
                  { value: "passing", label: "Passing" },
                ],
              )}
              ${renderChangeRow(rp + ".change", r.change, 0)}
              ${married ? pathCheckField(r.bene, `${rp}.bene`, "Joint owned with spouse") : ""}
            </div>
          </div>`;
                })
                .join("")
            : `<div class="item-note">Add one or more rental properties to include rental income.</div>`
        }
      </div>
    </div>`;
}
