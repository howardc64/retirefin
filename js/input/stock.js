"use strict";
// ═══════════════════════════════════════════════════════════════
// INPUT / STOCK OPTIONS — "Stock options" card: any number of grants per person (name, type RSU / SAR, shares, grant price, market price, vest start + vest intervals,
// exercise start + exercise intervals, "gains count as wage", optional complete schedule). The schedule and value rules are in compute/stockOptions.js; the projection counts only
// exercises of this calendar year and later. Edits that only change numbers or text rewrite the summary and schedule in place (focus and scroll position stay); adding / removing an interval or
// changing the type redraws just that grant.
// ═══════════════════════════════════════════════════════════════
function stkMoney(v) {
  return "$" + Math.round(v).toLocaleString("en-US");
}
function stkShares(v) {
  return (Math.round(v * 100) / 100).toLocaleString("en-US");
}
function stkQ(r) {
  return "Q" + r.q + " " + r.y;
}
// The release fields stockGain / stockBasis read, for one grant.
function stkRel(g, shares, qi) {
  return {
    type: g.type === "sar" ? "sar" : "rsu",
    shares,
    market: stockMarketAt(g, qi),
    grant: Math.max(0, +g.grantPrice || 0),
    marketFuture: !!g.marketFuture,
  };
}
function stkCpi(r) {
  return Math.pow(1 + state.inflation, Math.max(0, r.y - THIS_YEAR));
}
// Summary of a grant's exercises from this tax year on (value in today's $).
function stkSummary(g) {
  const sched = stockSchedule(g, stockToday());
  const live = sched.filter((r) => !r.past);
  if (!sched.length) return "No exercises yet: enter the number of shares, and at least one vest and one exercise.";
  const value = live.reduce((a, r) => a + stockGain(stkRel(g, r.shares, r.qi), stkCpi(r)), 0);
  const sh = live.reduce((a, r) => a + r.shares, 0);
  const skipped = sched.length - live.length;
  const wage = g.wage !== false;
  return (
    live.length +
    " exercise" +
    (live.length === 1 ? "" : "s") +
    " from " + THIS_YEAR + " on (" +
    stkShares(sh) +
    " shares), value " +
    stkMoney(value) +
    " in today's $" +
    (live.length
      ? ", first " + stkQ(live[0]) + ", last " + stkQ(live[live.length - 1])
      : "") +
    (skipped
      ? "; " + skipped + " earlier exercise" + (skipped === 1 ? "" : "s") + " skipped (before " + THIS_YEAR + ")"
      : "") +
    (Math.abs((sched.ratePct || 0) - 100) > 0.005
      ? "; WARNING: the vest rates add up to " + stkShares(sched.ratePct || 0) + "% of the grant, not 100%"
      : "") +
    (sched.unexercised > 0.005
      ? "; " + stkShares(sched.unexercised) + " shares vest after the last exercise and are never exercised"
      : "") +
    ". " +
    (wage
      ? "Counted as wage (ordinary income + payroll tax)."
      : g.type === "sar"
        ? "Counted as a long-term capital gain."
        : "Counted as a long-term capital gain of value − basis.")
  );
}
function stkScheduleHtml(g, i, gi) {
  const sched = stockSchedule(g, stockToday());
  if (!sched.length) return "";
  const rows = sched
    .map((r) => {
      const gain = stockGain(stkRel(g, r.shares, r.qi), stkCpi(r));
      const adj = g.marketAdj && g.marketAdj[r.qi] !== undefined;
      const price = r.past
        ? "—"
        : `<input type="number" class="stk-mkt${adj ? " stk-adj" : ""}" min="0" step="0.01" value="${stockMarketAt(g, r.qi)}" aria-label="Market price per share, ${stkQ(r)}" oninput="stkMktSet(${i},${gi},${r.qi},this)" onchange="stkMktDone(${i},${gi},${r.qi},this)">`;
      return `<tr class="${r.past ? "stk-past" : ""}"><td>${stkQ(r)}<br><small>${r.date.toLocaleDateString("en-US")}</small></td><td>${stkShares(r.shares)}</td><td>${stkShares(r.vestedTotal)}</td><td>${stkShares(r.exercisedTotal)}</td><td>${price}</td><td${r.past ? "" : ` data-stk-val="${r.qi}"`}>${r.past ? "skipped (past)" : stkMoney(gain)}</td></tr>`;
    })
    .join("");
  const reset = `<button type="button" class="btn stk-btn stk-reset" onclick="stkMktReset(${i},${gi})">Reset all to grant's market price</button>`;
  return `${reset}<table class="stk-table"><thead><tr><th>Exercise</th><th>Shares</th><th>Vested</th><th>Exercised</th><th>Market $/share</th><th>Value (today's $)</th></tr></thead><tbody>${rows}</tbody></table>`;
}
// Markup helpers. Layout lives in css/styles.css (.stk-*); the column widths there keep the name box over the Shares + Grant columns, so Type sits above Market.
const stkOn = (cond) => (cond ? "selected" : "");
function stkField(w, label, control) {
  return `<div class="field stk-col" style="--stk-w:${w}"><label>${label}</label>${control}</div>`;
}
function stkNum(i, gi, field, label, step, val, w) {
  return stkField(
    w,
    label,
    `<input type="number" min="0" step="${step}" value="${val}" oninput="stkSet(${i},${gi},'${field}',this.value)">`,
  );
}
function stkQuarterSelect(i, gi, field, val) {
  const opts = [1, 2, 3, 4].map((q) => `<option value="${q}" ${stkOn(+val === q)}>Q${q}</option>`).join("");
  return `<select class="stk-q" onchange="stkSet(${i},${gi},'${field}',this.value)">${opts}</select>`;
}
// One interval per line: every [p] qtrs  [n] vests  [r] %  (Remove). p: 2 digits, n: 3 digits, r: up to 100.00.
function stkIntervalsHtml(i, gi, kind, ivs) {
  const vest = kind === "vest";
  const noun = vest ? "vests" : "exercises";
  const box = (ii, field, val, attrs) =>
    `<input type="number" class="stk-iv-${field}" ${attrs} value="${val}" oninput="stkIvSet(${i},${gi},'${kind}',${ii},'${field}',this.value)">`;
  const rows = ivs
    .map((iv, ii) => {
      const pct = vest ? ` ${box(ii, "r", Math.round((+iv.r || 0) * 100) / 100, 'min="0" max="100" step="0.01"')} %` : "";
      return `<div class="stk-iv">every ${box(ii, "p", iv.p, 'min="1" max="99" step="1"')} qtrs ${box(ii, "n", iv.n, 'min="1" max="999" step="1"')} ${noun}${pct}
        <button type="button" class="btn btn-danger stk-btn" ${ivs.length < 2 ? "disabled" : ""} onclick="stkIvRemove(${i},${gi},'${kind}',${ii})">Remove</button></div>`;
    })
    .join("");
  return `${rows}<button type="button" class="btn stk-btn" onclick="stkIvAdd(${i},${gi},'${kind}')">＋ Add ${kind} interval</button>`;
}
// A start (year, quarter) row plus its intervals.
function stkWhenHtml(i, gi, g, kind, label, qf, yf, ivs) {
  return `<div class="field full"><label>${label} start (year, quarter)</label>
      <div class="arow"><input type="number" class="stk-y" min="1990" max="2100" step="1" value="${g[yf]}" oninput="stkSet(${i},${gi},'${yf}',this.value)">${stkQuarterSelect(i, gi, qf, g[qf])}</div>
      <div class="stk-ivs">${stkIntervalsHtml(i, gi, kind, ivs)}</div></div>`;
}
function stkGrantHtml(i, gi, g) {
  const id = i + "_" + gi;
  const rsu = g.type !== "sar";
  const exercise =
    checkField(!!g.excSame, "Exercise on the vest schedule (each vest is exercised in the quarter it vests)", { onchange: `stkExcSame(${i},${gi},this.checked)` }) +
    (g.excSame ? "" : stkWhenHtml(i, gi, g, "exercise", "Exercise", "excQ", "excY", g.excIv));
  const wageLabel = rsu
    ? "Value counts as wage (ordinary income and payroll tax); unchecked: long-term capital gain of value − basis"
    : "Gains count as wage (ordinary income and payroll tax); unchecked: long-term capital gain";
  const nameBox = stkField(
    "auto",
    "Grant name",
    `<input type="text" class="stk-name" maxlength="20" placeholder="Grant ${gi + 1}" value="${escAttr(g.name || "")}" oninput="stkSet(${i},${gi},'name',this.value)">`,
  );
  const typeBox = stkField(
    "var(--stk-w-type)",
    "Type",
    `<select title="RSU: Restricted Stock Unit Grant. SAR: Stock Appreciation Right Grant." onchange="stkSetType(${i},${gi},this.value)">
          <option value="rsu" ${stkOn(rsu)} title="Restricted Stock Unit Grant">RSU</option>
          <option value="sar" ${stkOn(!rsu)} title="Stock Appreciation Right Grant">SAR</option></select>`,
  );
  const marketIn = stkField(
    "var(--stk-w-market)",
    "Market $ in",
    `<select onchange="stkMarketIn(${i},${gi},this.value)"><option value="today" ${stkOn(!g.marketFuture)}>Today's $</option><option value="future" ${stkOn(g.marketFuture)}>Future $</option></select>`,
  );
  return `<div class="item rental-card stk-grant" data-stk-grant="${id}">
    <div class="item-head"><label><span class="ttl" id="stk_title_${id}">${escHtml(stkTitle(g, gi))}</span></label>
      <div class="item-head-right"><button type="button" class="btn btn-danger stk-btn" onclick="stkRemove(${i},${gi})">Delete</button></div></div>
    <div class="item-body open rental-fields">
      <div class="field full stk-row">${nameBox}${typeBox}</div>
      <div class="field full stk-row">
        ${stkNum(i, gi, "shares", "Shares", 1, g.shares || 0, "var(--stk-w-shares)")}
        ${stkNum(i, gi, "grantPrice", "Grant ($/share)", 0.01, g.grantPrice || 0, "var(--stk-w-grant)")}
        ${stkNum(i, gi, "marketPrice", "Market ($/share)", 0.01, g.marketPrice || 0, "var(--stk-w-market)")}
        ${marketIn}
      </div>
      ${stkWhenHtml(i, gi, g, "vest", "Vest", "vestQ", "vestY", g.vestIv)}
      ${exercise}
      ${checkField(g.wage !== false, wageLabel, { onchange: `stkToggle(${i},${gi},'wage',this.checked)` })}
      ${checkField(g.showAll, "Show the complete schedule", { onchange: `stkShowAll(${i},${gi},this.checked)` })}
      <div class="field full"><div class="item-note stk-sum" data-stk-sum="${id}">${escHtml(stkSummary(g))}</div></div>
      <div class="field full stk-sched" data-stk-sched="${id}">${g.showAll ? stkScheduleHtml(g, i, gi) : ""}</div>
    </div></div>`;
}
const STK_NOTE =
  "A grant is an RSU (value = market price per share; the grant price is its basis) or a SAR (value = market price − grant price). Each has a vest start and an exercise start (year, quarter), and any number of intervals (or tick \"Exercise on the vest schedule\" to exercise each vest the quarter it vests): each interval is a number of vests (or exercises), one every so many quarters; the first one is that many quarters after the start, and the next interval continues from the last one. Each vest releases its interval's rate (% of the grant); the rates should add up to 100%. An exercise delivers every share that has vested and not yet been exercised (shares vesting after the last exercise are never exercised). The market price is in future $ (a fixed nominal price) or today's $ (held flat in today's dollars), as chosen in the menu; the grant price is a fixed nominal amount, so it shrinks with inflation. In the complete schedule, each exercise that is not skipped has its own market price: it starts at the grant's market price and follows it until you change it (changed prices are highlighted; empty the field to go back). Every exercise of this calendar year counts, including ones already past; earlier years are skipped. Cash-less exercise is assumed: the value is the cash. An RSU's value is wage by default; counted as a capital gain instead, only value − basis is taxed.";
function buildStockCard(pid, i, p, married) {
  const st = p.stock || { enabled: false, hidden: true, grants: [] };
  return `<div class="item">
      ${cardHeader("Stock options", pid + ".stock.enabled", st.enabled, pid + ".stock.hidden", !!st.hidden)}
      <div class="item-body ${st.hidden ? "" : "open"}">
        <div class="field full" style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn" style="padding:3px 9px;font-size:10px" onclick="stkAdd(${i})">＋ Add grant</button>
        </div>
        <div class="field full">${st.grants.length ? st.grants.map((g, gi) => stkGrantHtml(i, gi, g)).join("") : '<div class="item-note">Add a grant to include stock-option exercises.</div>'}</div>
        <div class="field full"><div class="item-note">${STK_NOTE}</div></div>
      </div>
    </div>`;
}
function stkTitle(g, gi) {
  return (g.name && g.name.trim()) || "Grant " + (gi + 1);
}
function stkGrant(i, gi) {
  const p = state.people[i];
  return p && p.stock && p.stock.grants[gi];
}
// Redraw the whole card list (a grant added or deleted); the scroll position is put back afterwards.
function stkRefresh(i, full) {
  if (!full) return;
  const x = window.scrollX,
    y = window.scrollY;
  renderIncomeForms();
  window.scrollTo(x, y);
}
// Redraw one grant only (a type change, an interval added or removed): nothing else on the page moves.
function stkRerenderGrant(i, gi) {
  const g = stkGrant(i, gi),
    el = document.querySelector(`[data-stk-grant="${i}_${gi}"]`);
  if (!g || !el) return stkRefresh(i, true);
  el.outerHTML = stkGrantHtml(i, gi, g);
}
// Rewrite a grant's title, summary and (if shown) complete schedule in place.
function stkUpdateText(i, gi) {
  const g = stkGrant(i, gi);
  if (!g) return;
  const id = i + "_" + gi,
    sum = document.querySelector(`[data-stk-sum="${id}"]`),
    sch = document.querySelector(`[data-stk-sched="${id}"]`),
    ttl = document.getElementById("stk_title_" + id);
  if (sum) sum.textContent = stkSummary(g);
  if (sch) sch.innerHTML = g.showAll ? stkScheduleHtml(g, i, gi) : "";
  if (ttl) ttl.textContent = stkTitle(g, gi);
}
function stkChanged(i, gi, now) {
  stkUpdateText(i, gi);
  if (now) recompute();
  else recomputeDebounced();
  saveDebounced();
}
// Numeric / text field edits: no redraw of the inputs (focus stays); only the summaries and the schedule are rewritten.
function stkSet(i, gi, field, val) {
  const g = stkGrant(i, gi);
  if (!g) return;
  if (field === "name") g.name = val;
  else if (field === "grantPrice" || field === "marketPrice" || field === "shares")
    g[field] = val === "" ? 0 : Math.max(0, +val || 0);
  else g[field] = Math.round(+val) || 0;
  if (field === "vestQ" || field === "excQ") g[field] = Math.min(4, Math.max(1, g[field]));
  stkChanged(i, gi, false);
}
// A market price typed in the schedule. Only that row's value and the summary are rewritten, so the field keeps focus. An empty field, or the grant's own price, clears the adjustment.
function stkMktSet(i, gi, qi, el) {
  const g = stkGrant(i, gi);
  if (!g) return;
  if (!g.marketAdj) g.marketAdj = {};
  const v = Math.max(0, +el.value || 0);
  if (el.value === "" || v === Math.max(0, +g.marketPrice || 0)) delete g.marketAdj[qi];
  else g.marketAdj[qi] = v;
  el.classList.toggle("stk-adj", g.marketAdj[qi] !== undefined);
  const id = i + "_" + gi,
    r = stockSchedule(g, stockToday()).find((x) => x.qi === qi),
    cell = document.querySelector(`[data-stk-sched="${id}"] [data-stk-val="${qi}"]`),
    sum = document.querySelector(`[data-stk-sum="${id}"]`);
  if (r && cell) cell.textContent = stkMoney(stockGain(stkRel(g, r.shares, qi), stkCpi(r)));
  if (sum) sum.textContent = stkSummary(g);
  recomputeDebounced();
  saveDebounced();
}
// Leaving the field: show the price actually in use (e.g. the grant's price after the field was emptied).
function stkMktDone(i, gi, qi, el) {
  const g = stkGrant(i, gi);
  if (g) el.value = stockMarketAt(g, qi);
}
function stkMktReset(i, gi) {
  stkEdit(i, gi, (g) => void (g.marketAdj = {}));
}
// Apply `fn(grant)` to one grant, optionally redraw that grant, then recompute and save. fn may return false to cancel.
function stkEdit(i, gi, fn, redraw) {
  const g = stkGrant(i, gi);
  if (!g || fn(g) === false) return;
  if (redraw) stkRerenderGrant(i, gi);
  stkChanged(i, gi, true);
}
function stkSetType(i, gi, val) {
  stkEdit(i, gi, (g) => void (g.type = val === "sar" ? "sar" : "rsu"), true);
}
// "Market price in" menu: Today's $ (held flat in today's dollars) or Future $ (a fixed nominal price).
function stkMarketIn(i, gi, val) {
  stkEdit(i, gi, (g) => void (g.marketFuture = val === "future"));
}
function stkToggle(i, gi, field, checked) {
  stkEdit(i, gi, (g) => void (g[field] = !!checked));
}
// "Show the complete schedule": only the table is shown or hidden: no redraw of the card, so the page does not jump.
function stkShowAll(i, gi, checked) {
  const g = stkGrant(i, gi);
  if (!g) return;
  g.showAll = !!checked;
  stkUpdateText(i, gi);
  saveDebounced();
}
// "Exercise on the vest schedule": the exercise start and intervals are hidden while it is on.
function stkExcSame(i, gi, checked) {
  stkEdit(i, gi, (g) => void (g.excSame = !!checked), true);
}
function stkIvList(g, kind) {
  return kind === "vest" ? g.vestIv : g.excIv;
}
function stkIvSet(i, gi, kind, ii, field, val) {
  const g = stkGrant(i, gi),
    iv = g && stkIvList(g, kind)[ii];
  if (!iv) return;
  iv[field] = field === "r" ? Math.min(100, Math.max(0, +val || 0)) : Math.max(1, Math.round(+val) || 1);
  stkChanged(i, gi, false);
}
function stkIvAdd(i, gi, kind) {
  stkEdit(
    i,
    gi,
    (g) => {
      const l = stkIvList(g, kind);
      const left = kind === "vest" ? Math.max(0, Math.round((100 - l.reduce((a, v) => a + v.n * v.r, 0)) * 1e4) / 1e4) : undefined; // the rest of the grant
      l.push(defaultStockInterval(l.length ? l[l.length - 1].p : 1, 1, left));
    },
    true,
  );
}
function stkIvRemove(i, gi, kind, ii) {
  stkEdit(
    i,
    gi,
    (g) => {
      const l = stkIvList(g, kind);
      if (l.length < 2) return false; // a schedule keeps at least one interval
      l.splice(ii, 1);
    },
    true,
  );
}
function stkAdd(i) {
  const p = state.people[i];
  if (!p.stock) p.stock = { enabled: false, hidden: true, grants: [] };
  p.stock.grants.push(defaultStockGrant(p.stock.grants.length + 1));
  if (!p.stock.enabled) {
    p.stock.enabled = true;
    p.stock.hidden = false;
  }
  stkRefresh(i, true);
  recompute();
  saveDebounced();
}
function stkRemove(i, gi) {
  state.people[i].stock.grants.splice(gi, 1);
  stkRefresh(i, true);
  recompute();
  saveDebounced();
}
