'use strict';
// projectionCore
// PROJECTION CORE — growth-rate helpers, Monte Carlo / stress hooks (MC_HOOK, MC_INFL, withEngineHooks), shared constants.
// Part of the projection engine (split out of the former single compute/projection.js; load order in index.html: projectionCore, projectionSims, projectionYear, projectionTax, projectionClose, projection).

// ═══════════════════════════════════════════════════════════════
// COMPUTE / PROJECTION ENGINE — builds one row per year, all values
// in today's $ (spec §2, §8, §9, §10). This is the app's core model;
// everything under js/display/ just reads its output rows.
// ═══════════════════════════════════════════════════════════════

// Real (today's-dollar) annual growth rate implied by a "change" spec.
// change = {mode:'fixed'|'inflation'|'offset'|'custom', value:number(percent)}
function realGrowth(change, inflation) {
  if (!change) return 0;
  switch (change.mode) {
    case 'fixed':
      return 1 / (1 + inflation) - 1; // nominal 0% growth, so it erodes with inflation
    case 'inflation':
      return 0;
    case 'offset':
      return (change.value || 0) / 100 / (1 + inflation); // nominal = inflation + offset
    case 'custom':
      return (1 + (change.value || 0) / 100) / (1 + inflation) - 1;
    default:
      return 0;
  }
}

// ── Monte Carlo hook (see js/compute/monteCarlo.js) ─────────────────────────────────────────
// MC_HOOK is null in normal use, so every gk() call returns its input unchanged and the projection is
// identical to before. During a Monte Carlo trial it is set to f(g, key, k) -> the real growth rate for
// that asset (`key`) in year row `k`. It MUST be a pure function of (key, k) within one trial: the engine
// evaluates the same year's growth several times (tax <-> LTCG iterations).
let MC_HOOK = null;
// REC_RATES / GROWTH_REC: computeProjection() also records the real growth rate every asset actually got in each year (proj.rates[k][key]) for the Market return chart.
// Monte Carlo trials switch recording off (mcRunTrial) except a replay, so thousands of trials do not pay for it.
let REC_RATES = true,
  GROWTH_REC = null;
function gk(g, key, k, ch) {
  const v = MC_HOOK ? MC_HOOK(g, key, k, ch) : g;
  if (GROWTH_REC) {
    (GROWTH_REC[k] || (GROWTH_REC[k] = {}))[key] = v;
  }
  return v;
} // ch = the Change spec the rate came from (the hook re-prices 'fixed' / 'custom' nominal rates by the year's actual inflation)
// MC_INFL = null normally. In a Monte Carlo trial: {pi: inflation rate of year k, cpi: price level at the START of year k (cpi[0]=1)}.
// cpiAt/infAt replace every `(1+inflation)^k` and per-year `/(1+inflation)` in the engine, so fixed-dollar items (no-COLA pension, un-indexed
// thresholds, cost basis, depreciation, fixed AUM fee, home-sale exemption) follow the random price level. With MC_INFL=null they equal the old constant-rate formulas.
let MC_INFL = null;
// withEngineHooks(hook, infl, record, fn): the ONE way to run computeProjection() under a market / inflation overlay. Sets MC_HOOK / MC_INFL / REC_RATES, runs fn(), and always puts them
// back (MC_HOOK and MC_INFL to null, REC_RATES to true), so a stress test, a Monte Carlo trial, a chat scenario or an outside (MCP) client can never leave a hook behind.
function withEngineHooks(hook, infl, record, fn) {
  MC_HOOK = hook || null;
  MC_INFL = infl || null;
  REC_RATES = !!record;
  try {
    return fn();
  } finally {
    MC_HOOK = null;
    MC_INFL = null;
    REC_RATES = true;
  }
}
function cpiAt(k, inflation) {
  return MC_INFL ? MC_INFL.cpi[k] : Math.pow(1 + inflation, k);
}
function infAt(k, inflation) {
  return MC_INFL ? MC_INFL.pi[k] : inflation;
}
// Today's-$ multiplier of an amount after k years for a Change spec; nominal-fixed modes ('fixed', 'custom') follow the actual price level.
function growIdx(change, g, k, inflation) {
  if (MC_INFL && change) {
    if (change.mode === 'fixed') return 1 / cpiAt(k, inflation);
    if (change.mode === 'custom') return Math.pow(1 + (change.value || 0) / 100, k) / cpiAt(k, inflation);
  }
  return Math.pow(1 + g, k);
}

// Share of a portfolio's value that is unrealized gain (average-cost method): 0 when basis >= value.
function pfGainFraction(bal, basis) {
  return bal > 0 ? Math.max(0, (bal - basis) / bal) : 0;
}

// Years an IRA keeps compounding after the household's last passing (see the stretch block at the end).
const STRETCH_YEARS = 10;
// Inherited IRAs (Inheritance card): the account must be emptied by the end of the 10th year after it is inherited (SECURE Act 10-year rule).
const INH_IRA_YEARS = 10;
// Row (0 = this year) in which an inherited asset enters the scenario, from its `startYear` (calendar year of the last passing in the scenario it comes from).
function inhStartRow(item) {
  const y = Number(item && item.startYear);
  return item && item.inh && Number.isFinite(y) ? Math.max(0, Math.round(y - THIS_YEAR)) : 0;
}
// Tax↔LTCG fixed-point iteration (see computeProjection): stop when the tax moves less than TAX_TOL dollars, at most TAX_MAX_ITERS rounds.
const TAX_TOL = 0.005,
  TAX_MAX_ITERS = 60;
