"use strict";
// ═══════════════════════════════════════════════════════════════
// DISPLAY / ANNUAL HOUSEHOLD INCOME CHART — stacked income sources
// with IRMAA-tier overlay (spec §8.3).
// ═══════════════════════════════════════════════════════════════
const CI_INCOME = [
  [
    /Social Security/i,
    "Social Security benefit paid to this person. Only part of it is taxable (0%, up to 50% or up to 85%, depending on provisional income) — the taxable part is what appears on the MAGI and taxable ordinary income charts.",
  ],
  [/^Pension/, "Pension income. Taxed as ordinary income."],
  [
    /^Annuity payout \(taxable\)/,
    "Taxable payout from an annuity. Taxed as ordinary income (and counted as net investment income for NIIT when the annuity is non-qualified).",
  ],
  [
    /^Annuity payout \(tax-exempt/,
    "Tax-exempt part of an annuity payout (return of principal). It is cash income but is not taxed and, being a return of the owner's own premium, does not count toward provisional income or IRMAA MAGI.",
  ],
  [
    /^Wage from stock options/,
    "Value of the RSU / SAR exercises that count as wages (Stock options card) in the exercise year: an RSU is worth shares × market price, a SAR shares × (market price − grant price). Taxed as ordinary income and subject to payroll tax (a household expense), like the salary wage. Gains set to count as long-term capital gains are not here; they appear in the Long-term gains band.",
  ],
  [
    /^Wage/,
    "Salary wages after the pre-tax IRA/401(k) contribution (before payroll tax, which is a household expense), not counting stock-option gains (their own band). Taxed as ordinary income; payroll tax is not deductible.",
  ],
  [
    /^Pre-tax IRA withdraw \(for expenses\)/,
    "Money withdrawn from a pre-tax IRA/401(k) to pay household expenses when income, dividends and asset sales were not enough. Taxed as ordinary income.",
  ],
  [
    /^Roth conversion/,
    'The part of the annual pre-tax IRA/401(k) withdraw that is converted to a Roth IRA ("Withdraw is Roth conversion" ticked). It is taxed as ordinary income in the year it converts, so it counts toward AGI, MAGI (IRMAA), taxable Social Security and the ordinary tax brackets, but it moves into the Roth IRA and is not spendable. An inherited IRA cannot be converted.',
  ],
  [
    /^Pre-tax IRA withdraw/,
    "Annual pre-tax IRA/401(k) withdrawal set on the IRA card (on top of the RMD), the part that is not a Roth conversion. Taxed as ordinary income and spendable as household cash.",
  ],
  [
    /^IRA RMD/,
    "Required minimum distribution from a pre-tax IRA/401(k), forced by the IRS from the RMD age onward. Taxed as ordinary income.",
  ],
  [
    /^Rental income/,
    "Taxable rental income, net of depreciation. Taxed as ordinary income.",
  ],
  [
    /^Rental depreciation/,
    "Non-cash depreciation on a rental property. It is cash you actually receive but is not taxed, so it is shown separately from the taxable rental income.",
  ],
  [
    /^Tax-exempt income/,
    "Tax-exempt income, e.g. municipal-bond interest paid out by a portfolio. Not taxed, but it counts toward household income, provisional income and IRMAA MAGI.",
  ],
  [
    /^Inherited IRA withdraw/,
    "Withdrawal from a pre-tax IRA inherited through the Inheritance card. An inherited IRA must be emptied by the end of the 10th year after it was inherited. Taxed as ordinary income.",
  ],
  [
    /^Inherited Roth IRA withdraw/,
    "Withdrawal from a Roth IRA inherited through the Inheritance card. It must be emptied by the end of the 10th year after it was inherited. Tax-free, so it adds nothing to AGI or MAGI.",
  ],
  [
    /^Roth IRA distribution/,
    "Planned distribution from a Roth IRA, set on the Roth IRA card (10-year complete steady distribution, or an annual withdraw %). Tax-free, so it adds nothing to AGI or MAGI; it is household cash income that pays expenses first.",
  ],
  [
    /^Roth IRA withdraw/,
    "Money withdrawn from a Roth IRA to pay household expenses. Tax-free, so it adds nothing to AGI.",
  ],
  [
    /^Qual\. dividends/,
    "Qualified dividends (QDIV) paid by your brokerage portfolios. Taxed at the preferential 0% / 15% / 20% rates, and part of net investment income.",
  ],
  [
    /^Ordinary dividends/,
    "The non-qualified part of portfolio dividends (ordinary dividends minus qualified dividends). Taxed as ordinary income and part of net investment income.",
  ],
  [
    /^SCGL remaining/,
    "The suspended capital-gain loss (SCGL) carryforward still unused at the end of the year, in today's dollars. Realized long-term gains use it up dollar for dollar before they are taxed, so the line falls as gains are realized and ends when it is used up.",
  ],
  [
    /^Long-term gains/,
    "Long-term capital gains realized when portfolio assets are sold (to pay expenses). Taxed at the preferential 0% / 15% / 20% rates, net of any short-term capital loss (SCGL) carry-forward used.",
  ],
];
const CI_MAGI =
  "This band is the part of this income source that goes into modified adjusted gross income (MAGI). Medicare IRMAA surcharges are set by the MAGI of two years earlier; the thin solid IRMAA lines mark where each surcharge tier starts.";
const CI_ORD =
  "This band is the part of this source that is taxable ordinary income after the deduction was taken off the bottom of the stack. The thin solid dark lines are the ordinary tax-bracket limits, labeled with the rate that applies above each line.";
// Chart Element text of the Annual Household Income chart's lines: stamped onto its datasets as ds.info by upsertLineChart (chartHelpers.js), read by chartInfo.js.
const infoIncome = (ds) => infoFromTable(CI_INCOME, ds);
// the MAGI chart: the income text plus what MAGI means
const infoMagi = (ds) => {
  const t = infoFromTable(CI_INCOME, ds);
  return t ? t + " " + CI_MAGI : null;
};
// Chart Element text of the taxable ordinary income chart's lines: stamped onto its datasets as ds.info by upsertLineChart (chartHelpers.js), read by chartInfo.js.
const infoOrd = (ds) => {
  if (ds.ordLabel)
    return (
      "Federal ordinary tax bracket limit. Taxable ordinary income above this line is taxed at " +
      ds.ordLabel +
      " (the limit for the filing status in force that year)."
    );
  if (ds.label === "Deduction")
    return "Top of the gross ordinary income: the gap between the stack and this red line is the deduction (standard or itemized, plus the senior deduction) absorbed that year.";
  const t = infoFromTable(CI_INCOME, ds);
  return t ? t + " " + CI_ORD : null;
};
// Chart Element text of the taxable qualified income chart's lines: stamped onto its datasets as ds.info by upsertLineChart (chartHelpers.js), read by chartInfo.js.
const infoQual = (ds) => {
  if (ds.label === "Deduction")
    return "Qualified income before the deduction: the gap between the stack and this red line is the part of the deduction left over after ordinary income (e.g. itemized LTC costs), which shelters qualified income (LTCG first).";
  if (ds.ordLabel)
    return (
      "Qualified-income tax threshold: where the " +
      ds.ordLabel +
      " rate starts. The bracket limit applies to total taxable income and qualified income sits on top of the taxable ordinary income (Qualified Dividends and Capital Gain Tax Worksheet), so this line is the limit minus that year's taxable ordinary income — it moves with the ordinary income. Qualified dividends and long-term gains stacked above it are taxed at " +
      ds.ordLabel +
      "."
    );
  return infoFromTable(CI_INCOME, ds);
};
const VZ = {
  pen: "#D06A18",
  ann: "#B8860B",
  annTE: "#8FBC8F",
  wg: "#7B5EA7",
  stk: "#C0392B",
  iraW: "#C79A3E",
  rothIn: "#E07B00",
  rmd: "#E85D9A",
  iraExp: "#8E3B5E",
  rothExp: "#5C6BC0",
  rothDist: "#3F4BA8",
  inhIra: "#B03A8C",
  inhRoth: "#7E8CD8",
  rent: "#A0522D",
  rentDep: "#D2A488",
  te: "#2A9D8F",
  qdiv: "#2E86AB",
  odivNQ: "#1A5276",
  ltcg: "#6C3483",
  ssP0: "#0F6E56",
  ssOther: "#3DB08A",
};
// THE REGISTRY of the Annual Household Income chart's stacked bands, in stack order. One entry per income source:
//   key     the band's id (also the ciKey the tooltip and the MAGI / ordinary / qualified charts use)
//   label   the legend / tooltip text (the two Social Security labels are filled in per plan by updateIncomeLabels)
//   color   the band color (VZ)
//   by      the projection-row array that splits the band between the people (tooltip per-person lines), when there is one
//   series  (r, c) => the band's amount on projection row r; c = {idxP0, otherIdx}
//   magi    false = not part of MAGI (untaxed: Roth withdraws / distributions, rental depreciation), so the MAGI chart leaves the band out
// A new income source is added here once (plus its row field in compute/projection.js); INC_KEYS / INC_LABELS / INC_COLORS / INC_BYPERSON_FIELD below derive from this table.
// The stock-option gains that count as wages are their own band, so Wage is the salary only; a Roth conversion is the part of the annual pre-tax IRA withdraw that moves into a Roth IRA.
const incStockWage = (r) =>
  Math.min(Math.max(0, r.stockWageTotal || 0), r.wageTotal || 0);
const incRothIn = (r) => Math.min(r.rothInTotal || 0, r.rothConvTotal || 0);
const INCOME_SOURCES = [
  {
    key: "pension",
    label: "Pension",
    color: VZ.pen,
    by: "pensionByPerson",
    series: (r) => r.pension,
  },
  {
    key: "annuity",
    label: "Annuity payout (taxable)",
    color: VZ.ann,
    by: "annuityByPerson",
    series: (r) => r.annuity || 0,
  },
  {
    key: "annuityTE",
    label: "Annuity payout (tax-exempt, untaxed)",
    color: VZ.annTE,
    by: "annuityTEByPerson",
    series: (r) => r.annuityTE || 0,
  },
  {
    key: "wageTotal",
    label: "Wage",
    color: VZ.wg,
    by: "wageByPerson",
    series: (r) => incSalary(r.wageTotal, incStockWage(r)),
  },
  {
    key: "stockWage",
    label: "Wage from stock options",
    color: VZ.stk,
    by: "stockWageByPerson",
    series: (r) => incStockWage(r),
  },
  {
    key: "rothIn",
    label: "Roth conversion (taxed as ordinary income)",
    color: VZ.rothIn,
    by: "rothInByPerson",
    series: (r) => incRothIn(r),
  },
  {
    key: "rothConv",
    label: "Pre-tax IRA withdraw",
    color: VZ.iraW,
    by: "rothWdOnlyByPerson",
    series: (r) => Math.max(0, (r.rothConvTotal || 0) - incRothIn(r)),
  },
  {
    key: "iraTotal",
    label: "IRA RMD",
    color: VZ.rmd,
    by: "iraByPerson",
    series: (r) => Math.max(0, r.iraTotal - (r.inhIraWd || 0)),
  },
  {
    key: "iraExp",
    label: "Pre-tax IRA withdraw (for expenses)",
    color: VZ.iraExp,
    by: "iraExpByPerson",
    series: (r) => r.iraExpTotal || 0,
  },
  {
    key: "rental",
    label: "Rental income",
    color: VZ.rent,
    by: "rentalByPerson",
    series: (r) => r.rental,
  },
  {
    key: "rentDep",
    label: "Rental depreciation (non-cash, untaxed)",
    color: VZ.rentDep,
    by: "rentalDepByPerson",
    series: (r) => r.rentalDep || 0,
    magi: false,
  },
  {
    key: "te",
    label: "Tax-exempt income (untaxed)",
    color: VZ.te,
    by: "teByPerson",
    series: (r) => r.teIncome || 0,
  },
  {
    key: "rothExp",
    label: "Roth IRA withdraw (tax-exempt, untaxed)",
    color: VZ.rothExp,
    by: "rothExpByPerson",
    series: (r) => r.rothExpTotal || 0,
    magi: false,
  },
  {
    key: "rothDist",
    label: "Roth IRA distribution (planned; tax-exempt, untaxed)",
    color: VZ.rothDist,
    by: "rothDistByPerson",
    series: (r) => r.rothDist || 0,
    magi: false,
  },
  {
    key: "inhIra",
    label: "Inherited IRA withdraw (10-year rule)",
    color: VZ.inhIra,
    by: "inhIraWdByPerson",
    series: (r) => r.inhIraWd || 0,
  },
  {
    key: "inhRoth",
    label: "Inherited Roth IRA withdraw (10-year rule, untaxed)",
    color: VZ.inhRoth,
    by: "inhRothWdByPerson",
    series: (r) => r.inhRothWd || 0,
    magi: false,
  },
  {
    key: "qdiv",
    label: "Qual. dividends (QDIV)",
    color: VZ.qdiv,
    by: "qdivByPerson",
    series: (r) => r.qdiv,
  },
  {
    key: "odivNQ",
    label: "Ordinary dividends (ODIV\u2212QDIV)",
    color: VZ.odivNQ,
    by: "odivNQByPerson",
    series: (r) => r.odivNQ,
  },
  {
    key: "ltcg",
    label: "Long-term gains (LTCG)",
    color: VZ.ltcg,
    by: "ltcgByPerson",
    series: (r) => r.ltcg,
  },
  {
    key: "ssP0",
    label: "",
    color: VZ.ssP0,
    series: (r, c) => r.ssByPerson[c.idxP0] || 0,
  },
  {
    key: "ssOther",
    label: "",
    color: VZ.ssOther,
    series: (r, c) => r.ssByPerson[c.otherIdx] || 0,
  },
];
const INC_SOURCE = Object.fromEntries(INCOME_SOURCES.map((x) => [x.key, x]));
const INC_KEYS = INCOME_SOURCES.map((x) => x.key);
const INC_LABELS = Object.fromEntries(
  INCOME_SOURCES.map((x) => [x.key, x.label]),
);
const INC_COLORS = Object.fromEntries(
  INCOME_SOURCES.map((x) => [x.key, x.color]),
);
// Maps a stacked income key to the per-person breakdown array on each projection row, so the tooltip can attribute the amount to whichever person(s) it belongs to.
const INC_BYPERSON_FIELD = Object.fromEntries(
  INCOME_SOURCES.filter((x) => x.by).map((x) => [x.key, x.by]),
);
// Single source of truth for the SS dataset labels, since they're read both
// when building the stacked datasets (buildIncomeChart) and the legend HTML
// (buildIncomeLegend). Must be refreshed before dataset construction on every
// build — including right after a file load — or the chart/tooltip bakes in
// stale names from whatever plan was loaded previously.
function updateIncomeLabels(proj) {
  if (!proj) return;
  INC_LABELS.ssP0 = p0Name(proj) + "'s Social Security (SS)";
  INC_LABELS.ssOther = proj.married
    ? displayPersonName(proj.people[1 - proj.idxP0], 1 - proj.idxP0) +
      "'s Social Security (SS) / survivor"
    : "";
}
// The stock-option gains that count as wages are drawn as their own band, so the Wage band is the salary only: the row's wage minus the stock-option wage.
const incSalary = (total, stock) => Math.max(0, (total || 0) - (stock || 0));
// What one stacked income band holds for one person (the tooltip's per-person lines): the row's per-person array, with the stock-option wage taken out of Wage.
function incPersonAmounts(key, r) {
  const arr = r && INC_BYPERSON_FIELD[key] ? r[INC_BYPERSON_FIELD[key]] : null;
  if (!Array.isArray(arr)) return null;
  return key === "wageTotal"
    ? arr.map((v, i) =>
        incSalary(v, r.stockWageByPerson && r.stockWageByPerson[i]),
      )
    : arr;
}
// One filled band of a stacked income chart (primary, MAGI, ordinary): the source's color, the given label, data and stack key.
const incBand = (k, label, data, stack, extra) => ({
  label,
  data,
  borderColor: INC_COLORS[k],
  backgroundColor: INC_COLORS[k] + "bb",
  borderWidth: THIN_W,
  pointRadius: 0,
  tension: 0.25,
  fill: true,
  spanGaps: false,
  stack,
  ciKey: k, // tooltip (chartInfo.js): lets the Value line name the person the income belongs to, with that person's age
  ...extra,
});
// A source's band label on the charts that count only the taxable part of Social Security.
const taxableLabel = (k) =>
  k === "ssP0" || k === "ssOther"
    ? INC_LABELS[k] + " \u2014 taxable part"
    : INC_LABELS[k];
function buildIncomeChart() {
  if (typeof Chart === "undefined" || !lastProjection) return;
  const proj = lastProjection,
    rows = proj.rows;
  if (!rows.length) {
    return;
  }
  updateIncomeLabels(proj); // refresh before any dataset reads INC_LABELS[k] below
  const idxP0 = proj.idxP0,
    otherIdx = proj.married ? 1 - idxP0 : null;
  const labels = ageLabelRange(chartMinAge(proj), chartMaxAge(proj)); // spec §5: shared X axis
  const keys = proj.married
    ? INC_KEYS
    : INC_KEYS.filter((k) => k !== "ssOther");
  const seriesByKey = {};
  keys.forEach((k) => (seriesByKey[k] = []));
  const ages = rows.map((r) => r.age0);
  rows.forEach((r) => {
    keys.forEach((k) =>
      seriesByKey[k].push(INC_SOURCE[k].series(r, { idxP0, otherIdx })),
    );
  });
  const aligned = {};
  keys.forEach((k) => {
    aligned[k] = alignToAges(ages, seriesByKey[k], labels);
  });

  // SCGL carryforward still unused at the end of each year (today's $), drawn as a dashed ink line with a white halo, on top of the bands, while any is left.
  const scglAligned = alignToAges(
    ages,
    rows.map((r) => ((r.scglRemaining || 0) > 0.5 ? r.scglRemaining : null)),
    labels,
  );
  const hasScgl = scglAligned.some((v) => v != null);
  const Y_MAX = lockedYMax("income", () => {
    let maxT = 0;
    scglAligned.forEach((v) => {
      if (v != null) maxT = Math.max(maxT, v);
    }); // keep the line on the chart
    for (let i = 0; i < labels.length; i++) {
      let t = 0,
        any = false;
      keys.forEach((k) => {
        const v = aligned[k][i];
        if (v != null) {
          t += v;
          any = true;
        }
      });
      if (any) maxT = Math.max(maxT, t);
    }
    return maxT > 150000 ? Math.ceil(maxT / 10000) * 10000 + 15000 : 150000;
  });

  // filing-status split (for the MFJ→single boundary on the chart)
  let swIdx = labels.length;
  const rowByAge = {};
  rows.forEach((r) => (rowByAge[Math.round(r.age0)] = r));
  for (let i = 0; i < labels.length; i++) {
    const r = rowByAge[labels[i]];
    if (r && r.filing !== "married") {
      swIdx = i;
      break;
    }
    if (!r) {
      swIdx = Math.min(swIdx, i);
      break;
    }
  }

  const datasets = keys.map((k) =>
    incBand(k, INC_LABELS[k], aligned[k], "inc"),
  );
  if (hasScgl)
    datasets.push({
      label: "SCGL remaining",
      data: scglAligned,
      ciStock: true,
      halo: true,
      borderColor: BRACKET_COLOR,
      backgroundColor: "transparent",
      borderWidth: THIN_W,
      borderDash: [6, 4],
      pointRadius: 0,
      tension: 0,
      fill: false,
      spanGaps: false,
      stack: "scgl",
      order: -1,
    }); // own stack key keeps it off the income bands; order -1 draws it on top of them

  // Built fresh on every call (not just on first creation) so the tooltip never closes
  // over a stale rowByAge/labels/aligned from an earlier render after a slider change.
  const tooltipCallbacks = {
    title: (i) => {
      const idx = i[0] ? i[0].dataIndex : 0;
      const r = rowByAge[labels[idx]];
      return r ? popupPersonAgeLines(proj, r) : [];
    },
    label: (ctx) => {
      if (ctx.raw == null || ctx.raw === 0 || ctx.datasetIndex >= keys.length)
        return null; // the SCGL line is reported by the footer
      const key = keys[ctx.datasetIndex];
      const r = rowByAge[labels[ctx.dataIndex]];
      const byPerson = incPersonAmounts(key, r);
      if (byPerson) {
        const lines = [];
        byPerson.forEach((v, pIdx) => {
          if (v > 0.5)
            lines.push(
              mrow(
                "  " +
                  ctx.dataset.label +
                  " — " +
                  displayPersonName(proj.people[pIdx], pIdx),
                fmt(v) + "/yr",
              ),
            );
        });
        if (lines.length) return lines;
      }
      // ssP0/ssOther already carry the person's name in the dataset label itself.
      return mrow("  " + ctx.dataset.label + "", fmt(ctx.raw) + "/yr");
    },
    footer: (items) => {
      const idx = items[0] ? items[0].dataIndex : 0;
      const r = rowByAge[labels[idx]];
      if (!r) return [];
      const total = keys.reduce((s, k) => s + (aligned[k][idx] || 0), 0);
      // §8.3: total income and remaining SCGL always shown; filing status and AGI are shown only
      // when Popup Details is on.
      const lines = ["", mrow("Total income", fmt(total) + "/yr")];
      if (r.scglRemaining > 0 || r.scglUsed > 0)
        lines.push(
          mrow(
            "Suspended Capital-Gain Loss (SCGL) remaining (today's $)",
            fmt(r.scglRemaining),
          ),
        );
      if (showDetails) {
        if ((r.stockWageTotal || 0) > 0.5) {
          const sh = (r.stockSharesByPerson || []).reduce(
            (x, y) => x + (y || 0),
            0,
          );
          lines.push(
            mrow(
              "Stock-option wage (taxed as wage)",
              fmt(r.stockWageTotal) +
                "/yr" +
                (sh > 0
                  ? " · " + Math.round(sh).toLocaleString() + " shares released"
                  : ""),
            ),
          );
        }
        lines.push(
          mrow("Filing", r.filing === "married" ? "Married (MFJ)" : "Single"),
        );
        lines.push(mrow("AGI", fmt(r.agi) + "/yr"));
        if (r.teIncome > 0)
          lines.push(
            mrow("MAGI (AGI + tax-exempt interest)", fmt(r.magi) + "/yr"),
          );
        // Taxable-income numbers (the Taxable Ordinary Income chart's own popup shows only the deduction and the ordinary total).
        if (r.taxableSS > 0.5)
          lines.push(mrow("Taxable Social Security", fmt(r.taxableSS) + "/yr"));
        lines.push(mrow("Taxable ordinary income", fmt(r.ordTI || 0) + "/yr"));
        if ((r.qualIncome || 0) > 0.5) {
          lines.push(
            mrow("Qualified income (QDIV + LTCG)", fmt(r.qualIncome) + "/yr"),
          );
          lines.push(
            mrow(
              "Taxable income (ordinary + qualified)",
              fmt(
                (r.ordTI || 0) +
                  (r.qualTaxable != null ? r.qualTaxable : r.qualIncome || 0),
              ) + "/yr",
            ),
          );
        }
        // Household expense funding (income → dividends → asset sales), when there are any expenses.
        if (r.expTotal > 0) {
          lines.push(mrow("Household expenses", fmt(r.expTotal) + "/yr"));
          lines.push(mrow("  incl. income tax", fmt(r.expTax) + "/yr"));
          if (r.expIrmaa > 0)
            lines.push(
              mrow("  incl. IRMAA surcharge", fmt(r.expIrmaa) + "/yr"),
            );
          if (r.expAum > 0)
            lines.push(mrow("  incl. AUM fee", fmt(r.expAum) + "/yr"));
          if (r.expPayroll > 0)
            lines.push(mrow("  incl. payroll tax", fmt(r.expPayroll) + "/yr"));
          lines.push(
            mrow("  paid by household income", fmt(r.expFromIncome) + "/yr"),
          );
          if (r.brokerageWd > 0.5)
            lines.push(
              mrow("    incl. portfolio withdraw", fmt(r.brokerageWd) + "/yr"),
            );
          lines.push(mrow("  paid by dividends", fmt(r.expFromDiv) + "/yr"));
          lines.push(
            mrow("  paid by asset sales", fmt(r.expFromSales) + "/yr"),
          );
          if (r.expFromIra > 0.5)
            lines.push(
              mrow("  paid by pre-tax IRA", fmt(r.expFromIra) + "/yr"),
            );
          if (r.expFromRoth > 0.5)
            lines.push(mrow("  paid by Roth IRA", fmt(r.expFromRoth) + "/yr"));
          if (r.expFromRe > 0.5)
            lines.push(
              mrow("  paid by property sale", fmt(r.expFromRe) + "/yr"),
            );
          if (r.expUnfunded > 1)
            lines.push(
              mrow("  unfunded shortfall", fmt(r.expUnfunded) + "/yr"),
            );
        }
      }
      r.iraBalByPerson.forEach((bal, i) => {
        if (bal > 1)
          lines.push(
            mrow(displayPersonName(proj.people[i], i) + " IRA bal.", fmt(bal)),
          );
      });
      const irmaaT = (r.filing === "married" ? IRMAA_MFJ : IRMAA_SGL)
        .slice()
        .reverse()
        .find((t) => (r.magi != null ? r.magi : r.agi) >= t.magi);
      // This year's MAGI sets the premium two years later, per person on Medicare (the Household Expenses chart charges the tier from two years earlier × people 65+).
      if (irmaaT)
        lines.push(
          `⚠ IRMAA tier reached by this year's MAGI: +${fmt(irmaaT.surch)}/person/yr (billed 2 yrs later)`,
        );
      return lines;
    },
  };

  upsertLineChart("income", {
    canvasId: "incomeChart",
    info: infoIncome,
    labels,
    datasets,
    yMax: Y_MAX,
    tooltip: tooltipCallbacks,
    createOptions: () => ({
      ...CHART_BASE,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        // External (HTML) tooltip: the primary is now half the section width, and the built-in canvas popup is clipped at the canvas edge.
        tooltip: {
          ...TIP_STYLE,
          enabled: false,
          external: externalTooltip,
          callbacks: justifyTip(tooltipCallbacks),
        },
      },
      scales: {
        x: ageXAxis(ageAxisLabel(proj)),
        y: {
          stacked: true,
          min: 0,
          max: Y_MAX,
          title: axisTitle("Annual income (today's $)"),
          ticks: yAxisTicks,
          grid: AXIS_GRID,
        },
      },
    }),
  });

  // ── Half-size companion chart (right side): household MAGI stack with IRMAA tier lines ──
  // Same labels (X scale), same locked Y scale (YM) and same 1:1 aspect ratio as the primary chart,
  // sparser axis ticks, no legend/note (the primary's legend covers it). The stack uses the primary's colors and order
  // and sums exactly to MAGI = AGI + tax-exempt income: the same sources as the primary except that untaxed
  // rental depreciation is left out and Social Security counts only its taxable part (split between the two
  // people in proportion to their benefits). Dashed IRMAA lines follow the filing status in force (MFJ until switchIdx,
  // Single after), each labeled with the bracket's MAGI value and the Part B premium % over standard.
  // Beneficiary pays 25% of the Part B cost at the standard tier and 35/50/65/80/85% at IRMAA tiers 1–5,
  // so the Part B premium is 40/100/160/220/240% above standard.
  const mKeys = keys.filter((k) => INC_SOURCE[k].magi !== false); // untaxed bands (Roth IRA withdraw / distribution, rental depreciation) are not part of MAGI
  const mSeries = {};
  mKeys.forEach((k) => (mSeries[k] = []));
  const taxSSPart = (r, idx) => {
    const tot = r.totalSS || 0;
    return tot > 0 ? (r.taxableSS || 0) * ((r.ssByPerson[idx] || 0) / tot) : 0;
  };
  rows.forEach((r) => {
    mKeys.forEach((k) => {
      if (k === "ssP0") mSeries[k].push(taxSSPart(r, idxP0));
      else if (k === "ssOther") mSeries[k].push(taxSSPart(r, otherIdx));
      else mSeries[k].push(seriesByKey[k][mSeries[k].length]);
    });
  });
  const mAligned = {};
  mKeys.forEach((k) => {
    mAligned[k] = alignToAges(ages, mSeries[k], labels);
  });
  // Own scale (locked until Rescale; chartHelpers.js shares it with the other income / expense charts while that Scale button is on).
  const YM = lockedYMax("incomeMagi", () => {
    let m = 0;
    for (let i = 0; i < labels.length; i++) {
      let t = 0;
      mKeys.forEach((k) => {
        t += mAligned[k][i] || 0;
      });
      m = Math.max(m, t);
    }
    return niceMax(m, 50000);
  });
  const irmaaMFJ = IRMAA_MFJ.map((l, i) => ({ ...l, tier: i })).filter(
    (l) => l.magi < YM,
  );
  const irmaaSgl = IRMAA_SGL.map((l, i) => ({ ...l, tier: i })).filter(
    (l) => l.magi < YM,
  );
  const withPct = (a) =>
    a.map((l) => ({
      ...l,
      pct: IRMAA_PART_B_INCREASE[
        Math.min(l.tier, IRMAA_PART_B_INCREASE.length - 1)
      ],
    }));
  // IRMAA lines only matter while someone is on (or about to be on) Medicare: this year's MAGI sets the premium two years later, so the
  // lines show from the year a living person is 63 (65 two years on, the same exposure rule the Roth-conversion IRMAA limit uses) until the last passing.
  let irmFrom = -1,
    irmTo = -1;
  labels.forEach((lb, i) => {
    const r = rowByAge[lb];
    if (!r || !r.alive || !r.ages) return;
    if (r.alive.some((al, j) => al && r.ages[j] + 2 >= 65)) {
      if (irmFrom < 0) irmFrom = i;
      irmTo = i;
    }
  });
  // Only the IRMAA lines nearest the MAGI stack (within the Medicare window above) are drawn, at most 3 per filing status: see crowdedBracketKeep.
  const magiTops = (fs) => {
    const t = [];
    for (let i = Math.max(irmFrom, 0); i <= irmTo; i++) {
      const r = rowByAge[labels[i]];
      if (r && (r.filing === "married") === fs)
        t.push(r.magi != null ? r.magi : r.agi || 0);
    }
    return t;
  };
  const irmaaKeep = crowdedBracketKeep(
    [
      rows.some((r) => r.filing === "married")
        ? { vals: IRMAA_MFJ.map((l) => l.magi), tops: magiTops(true) }
        : null,
      rows.some((r) => r.filing !== "married")
        ? { vals: IRMAA_SGL.map((l) => l.magi), tops: magiTops(false) }
        : null,
    ],
    YM,
  );
  const magiOv = {
    irmaaMFJ: withPct(irmaaMFJ.filter((l) => irmaaKeep.has(l.tier))),
    irmaaSgl: withPct(irmaaSgl.filter((l) => irmaaKeep.has(l.tier))),
    switchIdx: swIdx,
    fromIdx: irmFrom < 0 ? labels.length : irmFrom,
    toIdx: irmTo,
  };
  const magiDs = mKeys.map((k) =>
    incBand(k, taxableLabel(k), mAligned[k], "magi"),
  );
  // Popup shows the scenario owner(s) and age, then only the MAGI value and the IRMAA surcharge for the tier that MAGI reaches (nothing else, regardless
  // of Popup Details); every other value is in the primary chart's popup.
  const magiTip = {
    title: tooltipCallbacks.title, // owners + ages, as on the primary
    label: () => null,
    footer: (items) => {
      const idx = items[0] ? items[0].dataIndex : 0;
      const r = rowByAge[labels[idx]];
      if (!r) return [];
      const m = r.magi != null ? r.magi : r.agi;
      const lines = [mrow("MAGI", fmt(m) + "/yr")];
      const irmaaT = (r.filing === "married" ? IRMAA_MFJ : IRMAA_SGL)
        .slice()
        .reverse()
        .find((t) => m >= t.magi);
      if (irmaaT)
        lines.push(
          mrow(
            "IRMAA tier reached (billed 2 yrs later)",
            "+" + fmt(irmaaT.surch) + "/person/yr",
          ),
        );
      return lines;
    },
  };
  upsertLineChart("incomeMagi", {
    canvasId: "incomeMagiChart",
    info: infoMagi,
    labels,
    datasets: magiDs,
    yMax: YM,
    tooltip: magiTip,
    refresh: (o) => {
      o.plugins.magiOverlay = magiOv;
    },
    createOptions: () => ({
      ...CHART_BASE,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        magiOverlay: magiOv,
        tooltip: {
          ...TIP_STYLE,
          enabled: false,
          external: externalTooltip,
          callbacks: justifyTip(magiTip),
        },
      },
      scales: {
        x: ageXAxis(ageAxisLabel(proj)),
        y: {
          stacked: true,
          min: 0,
          max: YM,
          title: axisTitle("MAGI (today's $)"),
          ticks: yAxisTicks,
          grid: AXIS_GRID,
        },
      },
    }),
  });

  // ── Second half-size companion chart, under the MAGI chart: taxable ORDINARY income ──
  // The height is the year's taxable ordinary income (`row.ordTI` = ordinary income − the standard/itemized + senior deduction, floored at 0). Qualified
  // income (QDIV + net LTCG) is not drawn: it is taxed at its own rates, so it does not belong against the ordinary brackets (it is in the main popup's
  // Show Details). The band colors/order are the primary's: pension, taxable annuity, wages, pre-tax IRA withdraw, IRA RMDs, rental, non-qualified
  // dividends and the taxable part of Social Security (per person, as in the MAGI stack). The deduction is applied to the stack from the bottom up
  // (brackets fill from the bottom too), so the bands are each source's taxable portion and they sum exactly to `ordTI`, which is what the Roth
  // conversion "below ordinary bracket" limit tests. Same X labels, Y scale and 1:1 ratio as the primary. Black dashed lines = ordinary bracket starts, labeled
  // with the rate that applies above them, for the filing status in force each year. A red dashed line marks the deduction stacked on top of the stack. The popup lists only the owners' ages, the deduction and the taxable ordinary income.
  const ordOnlyKeys = [
    "pension",
    "annuity",
    "wageTotal",
    "stockWage",
    "rothIn",
    "rothConv",
    "iraTotal",
    "inhIra",
    "iraExp",
    "rental",
    "odivNQ",
    "ssP0",
    "ssOther",
  ].filter((k) => mKeys.includes(k));
  const ordKeys = ordOnlyKeys;
  const taxPortion = {};
  ordKeys.forEach((k) => (taxPortion[k] = []));
  rows.forEach((r, ri) => {
    let skip = Math.max(0, (r.ordIncome || 0) - (r.ordTI || 0)); // deduction actually absorbed by ordinary income
    ordKeys.forEach((k) => {
      const g = mSeries[k][ri] || 0,
        used = Math.min(g, skip);
      skip -= used;
      taxPortion[k].push(g - used);
    });
  });
  const ordAligned = {};
  ordKeys.forEach((k) => {
    ordAligned[k] = alignToAges(ages, taxPortion[k], labels);
  });
  const YO = lockedYMax("incomeOrd", () => {
    let m = 0;
    rows.forEach((r, ri) => {
      if (!rowInAgeRange(proj, r)) return; // only the years shown (Age range)
      let t = 0;
      ordKeys.forEach((k) => {
        t += taxPortion[k][ri] || 0;
      });
      m = Math.max(
        m,
        t,
        (r.ordIncome || 0) > (r.ordTI || 0) + 0.5 ? r.ordIncome || 0 : 0,
      );
    }); // stack, or the red deduction line above it
    return niceMax(m, 20000);
  });
  const ordDs = ordKeys.map((k) =>
    incBand(k, taxableLabel(k), ordAligned[k], "ord", { order: 3 }),
  );
  const nBrk = MFJ_ORD.length - 1;
  // Only the bracket lines nearest the taxable-ordinary-income stack are drawn (at most 3 per filing status; none far above it in empty space or buried deep inside it): see crowdedBracketKeep.
  const ordTops = (fs) =>
    rows
      .filter((r) => (r.filing === "married") === fs)
      .map((r) => r.ordTI || 0);
  const brkKeep = crowdedBracketKeep(
    [
      rows.some((r) => r.filing === "married")
        ? {
            vals: MFJ_ORD.slice(0, nBrk).map((b) => b.lim),
            tops: ordTops(true),
          }
        : null,
      rows.some((r) => r.filing !== "married")
        ? {
            vals: SGL_ORD.slice(0, nBrk).map((b) => b.lim),
            tops: ordTops(false),
          }
        : null,
    ],
    YO,
  ); // the top bracket (37%) has no upper limit, so there is no line above the 35% bracket's end
  // Every bracket line is ALWAYS a dataset (all-null when it is off the chart's scale or dropped by the crowding limit): a fixed dataset count lets Chart.js
  // update the chart in place, so a Rescale / scale change tweens the lines instead of rebuilding (and re-animating) the whole chart.
  for (let j = 0; j < nBrk; j++) {
    const vals = rows.map(
      (r) => (r.filing === "married" ? MFJ_ORD : SGL_ORD)[j].lim,
    );
    const off = Math.min(...vals) >= YO || !brkKeep.has(j); // off the chart's scale, or dropped by the crowding limit
    const rate = Math.round(MFJ_ORD[j + 1].r * 100) + "%";
    ordDs.push({
      data: off ? labels.map(() => null) : alignToAges(ages, vals, labels),
      label: rate,
      ordLabel: rate,
      borderWidth: THIN_W,
      pointRadius: 0,
      tension: 0,
      fill: false,
      spanGaps: false,
      borderDash: ORD_DASH,
      thin: true,
      borderColor: BRACKET_COLOR,
      stack: "ol" + j,
      order: 0,
    });
  }
  // Red dashed line: the deduction stacked on top of the taxable ordinary income, i.e. taxable ordinary income + the deduction absorbed (the same
  // "Deduction" the popup shows) = the year's gross ordinary income (`ordIncome`). The gap between the top of the stack and the line is the deduction.
  // Left out (null) in years where no deduction is absorbed. Its own stack key keeps it from stacking on the bands.
  const dedLine = rows.map((r) => {
    const d = Math.max(0, (r.ordIncome || 0) - (r.ordTI || 0));
    return d > 0.5 ? (r.ordTI || 0) + d : null;
  });
  const dedAmt = rows.map((r) => {
    const d = Math.max(0, (r.ordIncome || 0) - (r.ordTI || 0));
    return d > 0.5 ? d : null;
  }); // the deduction itself (the line is plotted at taxable ordinary income + it)
  ordDs.push({
    data: alignToAges(ages, dedLine, labels),
    ciValues: alignToAges(ages, dedAmt, labels),
    label: "Deduction",
    borderWidth: THIN_W,
    pointRadius: 0,
    tension: 0,
    fill: false,
    spanGaps: false,
    borderDash: [],
    thin: true,
    borderColor: DEDUCTION_COLOR,
    stack: "ded",
    order: 0,
  });
  const nStack = ordKeys.length;
  const ordTip = {
    title: tooltipCallbacks.title, // owners + ages
    // Kept simple: owners + ages, ordinary income before deduction (the red line), the deduction and the taxable ordinary income. The other numbers (taxable Social Security, qualified income,
    // total taxable income) are in the main Annual Household Income popup under Show Details.
    label: () => null,
    footer: (items) => {
      const r = rowByAge[labels[items[0] ? items[0].dataIndex : 0]];
      if (!r) return [];
      const ded = Math.max(0, (r.ordIncome || 0) - (r.ordTI || 0));
      const lines = [""];
      // Ordinary income before the deduction = the height of the red dashed line (taxable ordinary income + deduction).
      if (ded > 0) {
        lines.push(
          mrow(
            "Ordinary income before deduction",
            fmt((r.ordTI || 0) + ded) + "/yr",
          ),
        );
        lines.push(mrow("Deduction", "\u2212" + fmt(ded) + "/yr"));
      }
      lines.push(mrow("Taxable ordinary income", fmt(r.ordTI || 0) + "/yr"));
      return lines;
    },
  };
  upsertLineChart("incomeOrd", {
    canvasId: "incomeOrdChart",
    info: infoOrd,
    labels,
    datasets: ordDs,
    yMax: YO,
    tooltip: ordTip,
    createOptions: () => ({
      ...CHART_BASE,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TIP_STYLE,
          enabled: false,
          external: externalTooltip,
          callbacks: justifyTip(ordTip),
        },
      },
      scales: {
        x: ageXAxis(ageAxisLabel(proj)),
        y: {
          stacked: true,
          min: 0,
          max: YO,
          title: axisTitle("Taxable ordinary income (today's $)"),
          ticks: yAxisTicks,
          grid: AXIS_GRID,
        },
      },
    }),
  });

  // ── Fourth equal-size chart: taxable QUALIFIED income (QDIV + LTCG net of SCGL) ──
  // Only the TAXABLE qualified income is stacked (QDIV, LTCG, in the primary's colors); ordinary income is not drawn. The lines are the qualified
  // tax brackets: where the 15% and the 20% rate start, each labeled with that rate. The bracket limits (MFJ_QDIV / SGL_QDIV `lim`, filing status in force) apply to TOTAL taxable income
  // and the qualified income sits on top of the taxable ordinary income (Qualified Dividends and Capital Gain Tax Worksheet), so on this chart a line is the limit minus that year's taxable
  // ordinary income, floored at 0: the room left for qualified income before the rate steps up. The lines therefore move with the year's ordinary income (they are not flat). A line above the chart's Y scale is not
  // drawn. Same X labels, Y scale and 1:1 ratio as the other charts. The popup lists every qualified component with its color.
  const qualKeys = ["qdiv", "ltcg"];
  const qualSeries = {
    qdiv: rows.map((r) => (r.qdivT != null ? r.qdivT : r.qdiv || 0)),
    ltcg: rows.map((r) => (r.ltcgT != null ? r.ltcgT : r.ltcg || 0)),
  }; // taxable parts (a deduction larger than ordinary income shelters qualified income)
  const qLimOf = (r, j) =>
    Math.max(
      0,
      (r.filing === "married" ? MFJ_QDIV : SGL_QDIV)[j].lim - (r.ordTI || 0),
    ); // room under bracket j's limit once the ordinary income has used its share
  const nQ = MFJ_QDIV.length - 1; // the top tier (20%) has no upper limit, so the last line is where the 15% tier ends = where the 20% rate starts
  const qLineVals = Array.from({ length: nQ }, (_, j) =>
    rows.map((r) => qLimOf(r, j)),
  );
  const qualAligned = {};
  qualKeys.forEach((k) => {
    qualAligned[k] = alignToAges(ages, qualSeries[k], labels);
  });
  // Red dashed line (as on the ordinary chart): the excess deduction that shelters qualified income, stacked on top of the taxable qualified income, i.e. the qualified income before the
  // deduction (`qualIncome`). The gap between the top of the stack and the line is the part of the deduction left over after ordinary income (itemized LTC / medical costs, say). Null where nothing is sheltered.
  const qualShel = rows.map((r) => {
    const d = Math.max(
      0,
      (r.qualIncome || 0) -
        (r.qualTaxable != null ? r.qualTaxable : r.qualIncome || 0),
    );
    return d > 0.5 ? d : null;
  });
  const qualDedLine = rows.map((r, ri) =>
    qualShel[ri] != null
      ? (r.qualTaxable != null ? r.qualTaxable : r.qualIncome || 0) +
        qualShel[ri]
      : null,
  );
  const YQ = lockedYMax("incomeQual", () => {
    let m = 0;
    rows.forEach((r, ri) => {
      if (!rowInAgeRange(proj, r)) return;
      m = Math.max(
        m,
        qualSeries.qdiv[ri] + qualSeries.ltcg[ri],
        qualDedLine[ri] || 0,
      );
    }); // stack, or the red deduction line above it
    const data = m;
    qLineVals.forEach((vs) => {
      const lm = Math.max(...vs, 0);
      if (lm <= Math.max(1.5 * data, 20000)) m = Math.max(m, lm * 1.05);
    }); // a line is brought on scale only when it is close to the data (so the 20% start shows when the stack gets near it). A far-off line (the 20% start is often 3x+ the data) is left off the chart: pulling the scale up to it would also stretch every chart the Same-scale buttons share it with
    return niceMax(m, 5000);
  });
  const qualDs = qualKeys.map((k) =>
    incBand(k, INC_LABELS[k], qualAligned[k], "qual", { order: 3 }),
  );
  for (let j = 0; j < nQ; j++) {
    const vals = qLineVals[j]; // limit − taxable ordinary income, per year (the filing status in force)
    const off = Math.min(...vals) >= YQ; // off the chart's scale: all-null, but still a dataset (fixed dataset count, see the ordinary chart); both lines are otherwise always drawn
    const rate = Math.round(MFJ_QDIV[j + 1].r * 100) + "%";
    qualDs.push({
      data: off ? labels.map(() => null) : alignToAges(ages, vals, labels),
      label: rate,
      ordLabel: rate,
      borderWidth: THIN_W,
      pointRadius: 0,
      tension: 0,
      fill: false,
      spanGaps: false,
      borderDash: QUAL_DASH,
      thin: true,
      borderColor: BRACKET_COLOR,
      stack: "ql" + j,
      order: 0,
    });
  }
  qualDs.push({
    data: alignToAges(ages, qualDedLine, labels),
    ciValues: alignToAges(ages, qualShel, labels),
    label: "Deduction",
    borderWidth: THIN_W,
    pointRadius: 0,
    tension: 0,
    fill: false,
    spanGaps: false,
    borderDash: [],
    thin: true,
    borderColor: DEDUCTION_COLOR,
    stack: "ded",
    order: 0,
  });
  const qualTip = {
    title: tooltipCallbacks.title, // owners + ages
    // One colored line per qualified component (the tier lines have no label of their own).
    label: (ctx) => {
      if (
        ctx.raw == null ||
        ctx.raw < 0.5 ||
        qualKeys[ctx.datasetIndex] == null
      )
        return null;
      return mrow("  " + ctx.dataset.label, fmt(ctx.raw) + "/yr");
    },
    footer: (items) => {
      const r = rowByAge[labels[items[0] ? items[0].dataIndex : 0]];
      if (!r) return [];
      const lines = [""];
      if ((r.scglUsed || 0) > 0.5)
        lines.push(
          mrow(
            "  LTCG realized (gross, before SCGL)",
            fmt(
              r.ltcgGross != null
                ? r.ltcgGross
                : (r.ltcg || 0) + (r.scglUsed || 0),
            ) + "/yr",
          ),
          mrow("  SCGL used", "\u2212" + fmt(r.scglUsed) + "/yr"),
        );
      const shel = Math.max(
        0,
        (r.qualIncome || 0) -
          (r.qualTaxable != null ? r.qualTaxable : r.qualIncome || 0),
      );
      if (shel > 0.5)
        lines.push(
          mrow(
            "  Qualified income before deduction (red line)",
            fmt(r.qualIncome || 0) + "/yr",
          ),
          mrow("  Excess deduction (sheltered)", "\u2212" + fmt(shel) + "/yr"),
        );
      lines.push(
        mrow(
          "Taxable qualified income",
          fmt(r.qualTaxable != null ? r.qualTaxable : r.qualIncome || 0) +
            "/yr",
        ),
      );
      lines.push(
        mrow("  Taxable ordinary income (below it)", fmt(r.ordTI || 0) + "/yr"),
      );
      if ((r.qualTax || 0) > 0.5)
        lines.push(mrow("Qualified tax", fmt(r.qualTax) + "/yr"));
      return lines;
    },
  };
  upsertLineChart("incomeQual", {
    canvasId: "incomeQualChart",
    info: infoQual,
    labels,
    datasets: qualDs,
    yMax: YQ,
    tooltip: qualTip,
    createOptions: () => ({
      ...CHART_BASE,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TIP_STYLE,
          enabled: false,
          external: externalTooltip,
          callbacks: justifyTip(qualTip),
        },
      },
      scales: {
        x: ageXAxis(ageAxisLabel(proj)),
        y: {
          stacked: true,
          min: 0,
          max: YQ,
          title: axisTitle("Taxable qualified income (today's $)"),
          ticks: yAxisTicks,
          grid: AXIS_GRID,
        },
      },
    }),
  });
}
