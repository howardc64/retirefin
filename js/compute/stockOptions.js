// ═══════════════════════════════════════════════════════════════
// COMPUTE / STOCK OPTIONS — the vest and exercise schedule of a stock grant (Stock options card, input/stock.js) and the exercises the projection counts.
// Pure functions, no DOM. A grant is {type, shares, grantPrice, marketPrice, marketFuture, vestQ, vestY, vestIv, excQ, excY, excIv, wage, showAll} (see defaultStockGrant).
//
// Types: 'rsu' (Restricted Stock Unit grant) is worth the market price per share, and the grant price is its basis; 'sar' (Stock Appreciation Right grant) is worth market price − grant price.
//
// Vesting: a start quarter and a list of intervals {p, n, r}: each interval is n vests, one every p quarters, each r % of the grant. The first vest is p quarters after the start (an interval continues from the
// last vest of the one before it); a vest is dated the last day of its quarter, and vests r % of the grant (the rates should add up to 100: more is capped at the grant, less never vests).
// Exercise: the same start + intervals, or (excSame) one exercise in each vest's quarter. An exercise delivers every share that has vested by its date and has not been exercised yet; shares that vest after the last exercise are never exercised.
// The value of an exercise is in today's $ (the market price is held flat in today's $, or flat in nominal $ when the grant's "future $" box is checked; the grant price is a fixed nominal
// amount, so it shrinks with inflation — projection.js). The projection counts whole tax years: it skips only exercises of earlier years.
// Taxes (projectionYear.js): wage → the whole value is wage; otherwise a long-term capital gain of value − basis (RSU; basis = shares × grant price, capped at the value), the basis being untaxed cash.
// ═══════════════════════════════════════════════════════════════
function stockQuarterIndex(q, y) {
  return (Math.round(Number(y)) || 0) * 4 + ((Math.min(4, Math.max(1, Math.round(Number(q)) || 1)) || 1) - 1);
}
// Last day (local date, 00:00) of the quarter with this index.
function stockQuarterEnd(qi) {
  const y = Math.floor(qi / 4),
    q = qi - y * 4;
  return new Date(y, q * 3 + 3, 0);
}
function stockToday() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
// The quarter indexes of a start + intervals list: [{p, n}] → every event, in order (a period of at least one quarter).
function stockEventIndexes(q, y, ivs) {
  const out = [];
  let qi = stockQuarterIndex(q, y);
  (Array.isArray(ivs) ? ivs : []).forEach(iv => {
    const p = Math.max(1, Math.round(Number(iv && iv.p)) || 1),
      n = Math.max(0, Math.round(Number(iv && iv.n)) || 0);
    for (let j = 0; j < n; j++) out.push((qi += p));
  });
  return out;
}
// The vests of a grant, in date order: [{qi, shares}] — each interval's rate × the grant's shares, capped so that no more than the grant vests.
function stockVests(g) {
  const total = Math.max(0, Number(g.shares) || 0),
    out = [];
  let qi = stockQuarterIndex(g.vestQ, g.vestY),
    got = 0;
  (Array.isArray(g.vestIv) ? g.vestIv : []).forEach(iv => {
    const p = Math.max(1, Math.round(Number(iv && iv.p)) || 1),
      n = Math.max(0, Math.round(Number(iv && iv.n)) || 0),
      per = (total * Math.max(0, Number(iv && iv.r) || 0)) / 100;
    for (let j = 0; j < n; j++) {
      qi += p;
      const sh = Math.min(per, total - got);
      got += sh;
      out.push({qi, shares: sh});
    }
  });
  return out;
}
// Every exercise of one grant, in date order: [{qi, q, y, date, shares, vestedTotal, exercisedTotal, past}]. `today` (a Date) marks the exercises that are past: those of earlier calendar years.
// An exercise takes what has vested and not yet been exercised; `unexercised` on the returned array is the number of shares never exercised (they vest after the last exercise).
function stockSchedule(g, today) {
  const out = [];
  out.unexercised = 0;
  if (!g) return out;
  const total = Math.max(0, Number(g.shares) || 0),
    vests = stockVests(g),
    excs = g.excSame ? vests.map(v => v.qi) : stockEventIndexes(g.excQ, g.excY, g.excIv),
    t0 = today || stockToday();
  if (!(total > 0) || !vests.length) return out;
  out.ratePct = (Array.isArray(g.vestIv) ? g.vestIv : []).reduce((a, iv) => a + Math.max(0, Number(iv && iv.n) || 0) * Math.max(0, Number(iv && iv.r) || 0), 0);
  let done = 0;
  excs.forEach(qi => {
    if (out.length && out[out.length - 1].qi === qi) return; // two exercises in one quarter are one
    const vested = vests.reduce((a, v) => a + (v.qi <= qi ? v.shares : 0), 0),
      sh = vested - done;
    if (!(sh > 1e-9)) return;
    const y = Math.floor(qi / 4),
      date = stockQuarterEnd(qi);
    done += sh;
    out.push({qi, q: qi - y * 4 + 1, y, date, shares: sh, vestedTotal: vested, exercisedTotal: done, past: y < t0.getFullYear()});
  });
  out.unexercised = Math.max(0, vests.reduce((a, v) => a + v.shares, 0) - done);
  return out;
}
// The market price of the exercise in quarter `qi`: the price typed for that entry in the schedule (g.marketAdj[qi]), else the grant's market price. Same $ basis as the grant (marketFuture).
function stockMarketAt(g, qi) {
  const a = g && g.marketAdj && g.marketAdj[qi];
  return Math.max(0, Number(a === undefined || a === null || a === '' ? g.marketPrice : a) || 0);
}
// What the projection counts for one person: byRow[k] = list of {type, shares, market, grant, isWage, marketFuture, name} for the exercises in calendar year THIS_YEAR + k of this tax year and later (this year's earlier exercises are included).
// Exercises of a grant with no shares or a disabled card are not included.
function stockReleasesByRow(person, today) {
  const byRow = {};
  const st = person && person.stock;
  if (!st || !st.enabled || !Array.isArray(st.grants)) return byRow;
  st.grants.forEach((g, gi) => {
    const nm = (g && g.name && g.name.trim()) || 'Grant ' + (gi + 1);
    stockSchedule(g, today).forEach(r => {
      if (r.past) return;
      const k = r.y - THIS_YEAR;
      if (k < 0) return;
      (byRow[k] || (byRow[k] = [])).push({
        type: g.type === 'sar' ? 'sar' : 'rsu',
        shares: r.shares,
        market: stockMarketAt(g, r.qi),
        grant: Math.max(0, Number(g.grantPrice) || 0),
        isWage: g.wage !== false,
        marketFuture: !!g.marketFuture,
        name: nm
      });
    });
  });
  return byRow;
}
// The value of an exercise in today's $ in year row k, `cpi` = the price level of that year. The market price is in today's $ (held flat in real terms) unless `rel.marketFuture`: then it is a price
// in the dollars of the exercise date (held flat in nominal terms), so in today's $ it is market / cpi. The grant price is a fixed nominal amount: grant / cpi.
// RSU: shares × market price. SAR (and any grant without a type): shares × max(0, market price − grant price).
function stockGain(rel, cpi) {
  const c = cpi > 0 ? cpi : 1,
    m = rel.marketFuture ? rel.market / c : rel.market;
  return rel.type === 'rsu' ? rel.shares * Math.max(0, m) : rel.shares * Math.max(0, m - rel.grant / c);
}
// An RSU's basis (shares × grant price, in today's $, at most its value); 0 for a SAR. With "gains count as wage" off it is not taxed: the taxable gain is value − basis.
function stockBasis(rel, cpi) {
  if (rel.type !== 'rsu') return 0;
  const c = cpi > 0 ? cpi : 1;
  return Math.min(stockGain(rel, cpi), rel.shares * Math.max(0, rel.grant) / c);
}
