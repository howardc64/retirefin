# Annuity types (design, proposal — nothing here is built yet)

Goal: let the planner model the annuities households actually hold or consider (SPIA, DIA / QLAC, MYGA / fixed deferred, fixed indexed, variable with an income rider), not only the one generic
account-value contract the Annuity card supports today. This document fixes the data model, the engine changes, the UI and the test plan **before** any implementation.

| Phase | Scope | Monte Carlo | Status |
|---|---|---|---|
| 0 | Move `simulateAnnuity` to its own file, no behavior change (pure refactor, golden tests prove it) | none | **done** (`compute/annuitySim.js`) |
| 1 | Income annuities: contract-type picker, lifetime guarantee, payout escalator, joint-life survivor %, period certain / refund, SPIA / DIA / MYGA presets, simpler tax menu; plus a *Market-linked* switch on Custom contracts (§6.5) | the switch only | **built** except the items listed under *Phase 1 notes* |
| 2a | **QLAC**: a DIA bought later with pre-tax IRA money (own or inherited), premium out of the IRA, payout by 85 | none | **built** (§13) |
| 2b | Future purchase from other accounts (Roth, brokerage, cash), 1035 exchange, surrender / early-withdrawal costs, exit (surrender) event | none | not started |
| 3 | Market-linked products: fixed indexed (FIA), variable (VA) with income (GLWB) and death (GMDB) riders | yes (`gk()` keys, §6.5) | not started |

Each phase ships on its own, keeps every earlier plan file loading unchanged, and ends with the test list in §10.

## 1. Scope

**In scope:** the products in §3; their payout, accumulation, rider, surrender and death-benefit rules; their tax treatment; how they behave in the deterministic projection, in Monte Carlo (longevity and
market risk) and in the stress test; the Excel export, Formulas page, chat snapshot and LLM tools.

**Out of scope (by design):**
- *Pricing and mortality.* The app does not price a contract. The person enters what the insurer quotes (payout, rates, rider terms). The Monte Carlo lifespan draw is what makes "pays for life" matter.
- Insurer credit risk, state guaranty limits, premium taxes, product bonuses (maybe later as a field), long-term-care hybrids, structured settlements, pension buy-outs, buffered "RILA" products (a later variant of §6.5).

## 2. What exists today

One generic contract per `person.annuities[]` entry (`js/input/annuity.js`, `defaultAnnuity` in `js/core/defaults.js`, `simulateAnnuity` in `js/compute/projectionSims.js`):

- Account value `value` grows at a constant credited rate `growth` (net of fees; a Change spec). Not routed through `gk()`, so it never moves in Monte Carlo or the stress test.
- Payout over an age range `ar`: a fixed **nominal** $ (`payout`, no COLA) or a % of the account value, never more than the account value.
- Tax mode `tax`: `lifo`, `exclusion`, `taxable`, `exempt` (+ `exemptPct`). Taxable part is ordinary income; non-qualified taxable part is also NII; the tax-free part is not added to MAGI or provisional income.
- Passing benefit `pb` (`fixed` / `initial` / `value`) paid on the contract's last live year; `bene` = the contract continues to the spouse.
- Simulated once, up front, in today's $, independent of tax. Consumed per year by `projectionYear.js` (`annuitiesByPerson`).

**Limits this design removes:**

| # | Limit | Why it matters |
|---|---|---|
| L1 | Payout ends when the account value reaches 0 | A life annuity / guaranteed-withdrawal rider pays on after that |
| L2 | No escalator (only fixed nominal $) | COLA, fixed % raises and CPI-linked payouts are common |
| L3 | No joint-life survivor %, period certain or refund | Standard SPIA / DIA elections |
| L4 | Must already own the contract (`value` > 0 today) | The planning question is usually "buy one at 65 from my IRA?" |
| L5 | No market link | Indexed and variable products |
| L6 | No rider base, surrender charges or 10% early-withdrawal penalty (not found in the compute code) | Deferred-product mechanics |
| L7 | One long tax menu (truncated in the card) | The right treatment follows from the contract and the money used |

## 3. Product matrix

| Product | Mechanics the engine needs | Typical tax | Phase |
|---|---|---|---|
| **SPIA** — single-premium immediate | Premium → payout for life (or term). No account value. Level / escalating. Life-only, joint-life, period certain, cash / installment refund | After-tax: exclusion ratio. IRA: fully taxable. Roth: exempt | 1 |
| **DIA** — deferred income | As SPIA, starts later (set by `ar`). Premium paid now | Same as SPIA | 1 (owned) / 2 (purchase) |
| **QLAC** | DIA funded from an IRA; premium leaves the RMD base; payout must start by 85 | Fully taxable | 2 |
| **MYGA / fixed deferred** | Declared rate for a guarantee period, then a renewal rate; surrender schedule; free-withdrawal %; optional annuitization | Withdrawals LIFO; annuitized → exclusion ratio; 10% penalty before 59½ | 1 (rates) / 2 (surrender, penalty) |
| **FIA** — fixed indexed | Annual credit = clamp(participation × index return − spread, floor, cap). Optional income rider | As MYGA | 3 |
| **VA + GLWB / GMDB** | Subaccount returns less fees; benefit base with roll-up and step-up; lifetime withdrawal %; rider fee; death benefit | Withdrawals LIFO until the account is empty, then fully taxable | 3 |
| **Custom** | Exactly today's card | As today | — |

## 4. Rules the design must keep

- **R1 Compatibility.** A plan saved today has no `type`; it loads as `custom` and produces identical numbers (`projection_golden`, `baseline.json` unchanged). New fields get defaults through the existing `merge(a, defaultAnnuity(0))` in `core/state.js`.
- **R2 One engine.** Every type runs through the same year loop and returns the same row shape; types differ in how the payout, the account and the guarantee are derived, not in how the rest of the app consumes them.
- **R3 Up front, tax-independent.** A contract is simulated from its own inputs only (no income, tax or portfolio state). This is what lets `projectionYear.js` read `annuityRun[i][ai].yr[k]`. The one exception is a purchase funded from an account (§7), which keeps the *simulation* independent and moves only the *funding transfer* into the year loop.
- **R4 Today's $.** Rows are in today's $. Contract terms the insurer quotes are **nominal at the first payment**; they are converted with `cpiAt(k)` (so Monte Carlo inflation applies).
- **R5 Randomness off = deterministic.** With every Monte Carlo part off, a trial equals the deterministic projection, for every type.
- **R6 Parity.** A new field is persisted, in the Excel Inputs sheet, in the chat snapshot / MCP tools, and (if it changes a number) on the Formulas page.
- **R7 Honest approximations.** Where the model simplifies (§6.7, §11) the card's note says so.

## 5. Data model

New fields are grouped in sub-objects. The existing flat fields stay and are used as-is by `custom`.

```js
annuity = {
  // unchanged: id, enabled, hidden, name, value, premium, growth, ar, payoutMode, payout, payoutPct,
  //            tax, exemptPct, pb, pbFixed, bene
  type: 'custom',               // 'custom' | 'spia' | 'dia' | 'myga' | 'fia' | 'va'   (missing = 'custom')
  marketLinked: false,          // custom only: the account value follows the market scenario like any other asset (§6.5). false = today's behavior
  funding: 'aftertax',          // 'aftertax' | 'ira' | 'roth'  → default tax mode for the new types (§6.6)
  taxOverride: false,           // true shows the old four-way `tax` menu (Advanced)

  inc: {                        // income terms (spia, dia; also term-certain)
    amount: 0,                  // annual payout at the FIRST payment, quoted nominal $
    esc: {mode:'fixed', value:0}, // a Change spec, anchored at the first payment: fixed = level, inflation = CPI-linked, custom = x %/yr
    lifeContingent: true,       // false = term certain: pays `certainYears` then stops
    jointAnnuitant: false,      // married only: the spouse is the joint annuitant
    survivorPct: 100,           // % of the payout that continues to the survivor (100 | 75 | 50 | 0)
    certainYears: 0,            // period certain (life-contingent) / the term (term certain)
    refund: 'none',             // 'none' | 'cash' | 'installment'
    commuteRate: 3              // % used to turn the remaining certain / refund payments into a lump sum
  },
  acc: {                        // accumulation terms (myga, fia, va)
    crediting: 'declared',      // 'declared' | 'index' | 'sub'
    guaranteeYears: 5,          // myga: years at `growth`, then `renew`
    renew: {mode:'custom', value:3},
    index: {expReturn:7, part:100, cap:null, floor:0, spread:0},   // % ; expReturn = the index's expected nominal return; cap null = none
    sub:   {expReturn:6, fees:{me:1.25, admin:0.15, fund:0.6}},  // % : expected nominal return of the subaccounts BEFORE fees, and the fees (%/yr of account value)
    surrender: [],              // % charge by contract year, e.g. [7,6,5,4,3,2,1]; [] = none
    freeWdPct: 10               // % of the account value withdrawable each year without a charge
  },
  rider: {                      // income / death riders (fia, va)
    type: 'none',               // 'none' | 'glwb' | 'gmdb'
    base: 'premium',            // starting benefit base
    rollup: {pct:5, years:10, compound:true},
    stepUp: true,               // base resets up to the account value on each anniversary
    fee: 1.0,                   // % of the benefit base per year, charged to the account
    wd: [{age:55,pct:4.0},{age:60,pct:4.5},{age:65,pct:5.0},{age:70,pct:5.5}],  // placeholders: the person types the contract's table
    survivorPct: 100,           // joint-life rider: % of the withdrawal continuing to the survivor
    gmdb: 'premium'             // 'premium' | 'ratchet' | 'rollup'
  },
  start: {mode:'owned'},        // phase 2: {mode:'purchase', premium, from:{kind:'ira'|'roth'|'brokerage'|'cash'|'annuity', id}, qlac:false}
}
```

`wd` rates and every default above are **placeholders for the form**; the app ships no product rate tables (§1).

**Field visibility** (○ shown, — hidden):

| Field group | custom | spia | dia | myga | fia | va |
|---|---|---|---|---|---|---|
| Premium / account value / basis | ○ | premium | premium | ○ | ○ | ○ |
| Credited growth (`growth`) | ○ | — | — | ○ (+ guarantee years, renewal) | — | — |
| Index terms | — | — | — | — | ○ | — |
| Subaccount mix and fees | — | — | — | — | — | ○ |
| Payout start / end (`ar`) | ○ | start | start | ○ | ○ | ○ |
| Old payout (fixed $ / %) | ○ | — | — | ○ | ○ | — |
| Income terms (`inc`) | — | ○ | ○ | — | — | — |
| Surrender and free withdrawal | — | — | — | ○ | ○ | ○ |
| Rider (`rider`) | — | — | — | — | ○ | ○ |
| Funding / tax | tax menu | funding | funding | funding | funding | funding |
| Passing benefit | ○ | refund / certain | refund / certain | ○ | ○ | ○ (+ GMDB) |

Changing the type only shows or hides fields; **no value is cleared**, so switching back and forth loses nothing.

## 6. Engine

### 6.1 Structure

- Phase 0: move `simulateAnnuity` (about 90 lines) out of `projectionSims.js` (621 lines) into `js/compute/annuitySim.js`; `projAnnuities` stays as the caller. `custom` keeps using the moved code unchanged.
- Phase 1+: `simulateContract(a, i)` handles the other types and returns the same row shape.

### 6.2 Row shape

Existing: `{bal, payout, fromV, taxable, taxFree, taxableEmbedded, nonQual, passing}`. New, all optional (absent = 0 / null):

| Field | Meaning |
|---|---|
| `guaranteed` | Part of `payout` the insurer pays beyond the account value (`payout = fromV + guaranteed`) |
| `base` | Benefit base (real $) |
| `charge`, `penalty` | Surrender charge and 10% early-withdrawal penalty (real $) |
| `rate` | Credited rate used that year (real), for the Market return chart and the Excel export |

`charge` + `penalty` are booked as a household **expense** (`expAnnuityFees`, part of `expTotal`, funded by the waterfall), the same way payroll tax is (`expPayroll`): income and tax inputs are unchanged and no existing consumer needs to know about them.

### 6.3 One year of a contract (order of steps)

For year row `k` (same loop as today, `k0` = first row of the contract, `j = k − k0`):

1. **Alive.** Owner alive, or the joint annuitant / spouse alive when the contract continues. None alive → contract ends at `k` (passing benefit, §6.5).
2. **Survivor factor** `f`: 1 while the annuitant(s) the contract is written on are alive; after the first death `survivorPct / 100` (joint-life) ; 0 for life-only after the owner's death.
3. **Scheduled payout** `S_k` (real $), only inside the `ar` window:
   - `custom`: as today.
   - Income (spia, dia): `S_k = A × esc(j) × f / cpiAt(k)` with `esc(j) = 1` (fixed/level), `(1+r)^j` (custom x %), `cpiAt(k)/cpiAt(k0)` (inflation / CPI-linked). Term certain: zero after `certainYears`.
   - Deferred with a rider (glwb): `S_k = f × wdPct × BB_k / cpiAt(k)` (§6.4).
   - Deferred without a rider (myga, fia, va): the existing fixed / % payout.
4. **Split.** `fromV = min(S_k, V_k)`; `guaranteed = S_k − fromV` **only** when a lifetime guarantee applies (income types always; rider types while an annuitant is alive); otherwise the payout is capped at `V_k` as today.
5. **Account value** (accumulation types): `V_{k+1} = max(0, (V_k − fromV) × (1 + g_k) − feeRider_k)`, with `g_k` from §6.5 (credit after the withdrawal, as today).
6. **Benefit base** (§6.4).
7. **Surrender / penalty** (phase 2): charge = surrender[`j`]% of the part of `fromV` above `freeWdPct × V_k`; penalty = 10% of the taxable part when the owner is under 59½.
8. **Tax split** (§6.6) and the passing benefit (§6.5).

Income types start with no account: `V = 0`, `premium` carries the basis. The current guard `if (!(V0 > 0)) return none` becomes "no value **and** no premium **and** no income terms".

### 6.4 GLWB (benefit base)

All base amounts are nominal, converted with `cpiAt(k)`:

- `BB_0` = premium (or the initial account value).
- Roll-up while `j < rollup.years` and before the first withdrawal: `BB ← BB × (1 + pct)` (compound) or `BB + pct × BB_0` (simple).
- Step-up (if `stepUp`) on each anniversary: `BB ← max(BB, V)`.
- The withdrawal rate is the table entry for the age at the **first** withdrawal (locked); a later step-up raises the dollar amount, not the rate.
- Fee: `feeRider_k = fee% × BB` (start-of-year base), charged to the account at year end.
- When `V` reaches 0 the insurer continues the payout `S_k` while the annuitant(s) live: `guaranteed > 0`.
- Excess withdrawals (above the guaranteed amount) are **not** modeled: with a rider the payout is the guaranteed amount.

Worked example (test fixture): purchase $100,000 at 60, 5 % compound roll-up for 10 years, 5 % withdrawal rate from 70, fee 1 % of base, net return 0 %.
Start of 70: account $87,422.11, base $162,889.46, payout $8,144.47 / yr. Account at the end of ages 70 … 77: 77,648.74 · 67,875.37 · 58,102.00 · 48,328.64 · 38,555.27 · 28,781.90 · 19,008.53 · 9,235.17; age 78 empties the account; from age 79 the insurer pays $8,144.47 / yr (`guaranteed`) for life.

### 6.5 Market and inflation exposure, crediting, death benefit

**Rule: a market-linked contract is an ordinary market asset.** It gets its growth through `gk()` like a brokerage portfolio, an IRA or a Roth, so every market scenario (the Stress card, saved market paths, what-if levers, Monte Carlo) shocks it with no special case. Today that is every asset whose key does not start with `re` (property keeps the plan's own rate); the global *equity share* of the scenario decides how much of each asset earns the shock, and the contract does **not** carry its own equity / bond split.

Which products respond to what:

| Product | Market shock (`gk()`) | Inflation path (`cpiAt`) | What the shock does |
|---|---|---|---|
| SPIA, DIA / QLAC | no (insurer's general account) | **yes**: a level payout loses real value; CPI-linked does not | Inflation is the risk, not the market |
| MYGA, Custom (default) | no | yes, as today (a fixed rate is nominal) | Nothing in a market crash |
| Custom with *Market-linked* on | **yes**, whole account value | yes | Lets today's card model a variable annuity without a new type |
| FIA | through the index credit only | yes | A bad year credits the floor (0 %), never a loss; the account is not marked down, but the credits lost are real |
| **VA, no rider** | **yes**, whole account value | yes | The account falls and recovers with the market, net of fees |
| **VA + GLWB** | **yes**, account value | yes | The account falls; the **benefit base does not** (it only rolls up or steps up), so the guarantee takes over earlier; the guaranteed payout is unchanged |

So the market shock matters mostly for variable annuities, and it matters a lot there: it is exactly what the guarantee insures against. The fixed products are exposed to inflation and longevity (through `cpiAt` and the lifespan draw), not to the equity shock.

- **declared** (myga, custom): `g_k = realGrowth(growth, inflation)`; MYGA switches to `renew` after `guaranteeYears`. Not market-driven, so not shocked (as today), unless `marketLinked` on a Custom contract: then `g_k = gk(realGrowth(growth, inflation), 'ann:<id>', k, growth)`, exactly like a portfolio (`'pf:' + id`).
- **sub** (va): one asset, one key `'ann:<id>'`: `g_k = gk(g_exp, 'ann:<id>', k, ch)` where `g_exp` is the expected return `sub.expReturn` as a real rate. The fees (`me + admin + fund`) are subtracted from the shocked nominal return, because they are charged in a crash as well: `g_k = (1 + shockedNominal − fees)/(1 + π_k) − 1`.
- **index** (fia): the credit needs the index's own return, not an asset blended with the plan's rate. Key `'idx:<id>'` gets the **full** shock (equity share 100 %, no blend with the plan's rate). Nominal index return `r_k = (1 + e_k)(1 + π_k) − 1` with `e_k = gk(expReturn_real, 'idx:<id>', k)`; credit `c_k = clamp(part × r_k − spread, floor, cap)`; `g_k = (1 + c_k)/(1 + π_k) − 1`.
  The deterministic projection uses the expected return through the same formula, so a cap lowers it, but the expected credit under randomness is not the credit at the expected return: the card says so, and Monte Carlo shows the distribution.
- **Hook changes (phase 3):** `stHook` (stressTest.js), `msHook` (marketScenario.js) and the Monte Carlo hook treat an `idx:` key as 100 % equity; `ann:` keys need nothing (they already count as non-property assets in all three; `mcFactor` only special-cases `re…` keys). A new test pins this (§10).
- Monte Carlo adds the mean-1 lognormal factor with the shared market shock to both key kinds, so a variable annuity has the same market risk as any other non-property asset.
- Longevity: income types and riders respond automatically to the Gompertz lifespan draw (a long life pays more).
- The recorded `proj.rates[k]['ann:<id>']` / `['idx:<id>']` appear in the Market return chart; `display/marketChart.js` needs a label for both.
- **Passing benefit** (recorded on the last live year, taxed as today):
  - existing `pb` options for custom / deferred types;
  - income types: `refund = 'cash'` → `max(0, premium − payments received)`; `'installment'` and period certain → the remaining certain payments commuted at `commuteRate` into a lump sum (an approximation: the real contract keeps paying the heirs);
  - GMDB: `premium` (premium less withdrawals), `ratchet` (highest anniversary value), `rollup` (the base); the larger of that and the account value.

### 6.6 Tax

The row fields `taxable`, `taxFree`, `taxableEmbedded`, `nonQual` are unchanged, so IRMAA, provisional income, NIIT and the state exclusions need no change.

Default mode from `funding` (the Advanced override restores today's menu):

| Type | After-tax money | IRA / 401(k) | Roth |
|---|---|---|---|
| spia, dia | `exclusion` | `taxable` | `exempt` 100 % |
| myga, fia, va (withdrawals) | `lifo` | `taxable` | `exempt` 100 % |
| any, once an annuitized / guaranteed payment is beyond the account | basis returned first, the rest fully taxable | `taxable` | `exempt` |

- `exclusion`: keep today's approximation `ER = premium / Σ projected nominal payouts to the contract's end`, tax-free = `min(ER × payout, premium remaining)`. Example (fixture): premium $200,000, level $12,000 / yr from 65, passing age 90 → 25 payments, total $300,000, `ER = 66.67 %`: $8,000 tax-free and $4,000 taxable a year; payment 26 onward is fully taxable.
- Guaranteed payments (`guaranteed`) have no account behind them: `free = min(guaranteed, premium remaining)`, the rest taxable.
- Differences from the IRS rule (expected-return multiples) are noted on the card (R7).

## 7. Future purchase (phase 2)

`start = {mode:'purchase', premium (today's $), from:{kind, id}}`, start age or year from `ar`.

- **Simulation stays up front (R3).** The contract run starts at row `k0` with nominal premium `P × cpiAt(k0)`; before `k0` it reports `live:false`.
- **Funding is the only year-loop piece.** At row `k0` a forced withdrawal of the premium from the source, using the existing machinery: IRA → ordinary income (like `iraW`); Roth → tax-free (`rothW`); brokerage portfolio → asset sale with LTCG from its tracked basis; `cash` → a one-time expense. The tax on it is paid through the normal waterfall, not out of the premium. `annuity` (1035) is a tax-free exchange: the old contract ends at `k0`, the new one inherits its remaining basis.
- **Shortfall rule (open question, §11):** if the source holds less than the premium at `k0`, the contract is sized to what was actually withdrawn. This needs the contract run to be created at `k0` (a lazy `startContract(k0, premiumActual)`), which is safe because a contract run depends on nothing but its own inputs and the trial's `(key, k)` factors.
- **QLAC (built, §13):** `qlac:{on:true, …}`, a DIA, funding IRA. The premium is removed from the IRA balance used for the RMD base; the lifetime limit caps it; payout must start by 85.
- **Exit event:** an optional "surrender at age X" for deferred types: proceeds net of the charge, gain taxed as ordinary income, cash to a chosen pay-expenses portfolio.
- The engine evaluates a year several times (tax ↔ LTCG iteration); the purchase withdrawal must be a pure function of start-of-year balances, like the Roth conversion amount.

## 8. UI

- Card order: **Contract type** menu first, then groups: Contract (premium / value, funding), Income or Growth, Rider, Surrender, Taxes and death benefit. Only the groups of the chosen type show.
- A read-only line under the form: implied payout rate (`amount / premium`), break-even age, first-year taxable / tax-free split, and "guaranteed vs account-funded" income once the account is empty.
- Labels say what the number is: "Annual payout at the first payment (quoted, nominal $)".
- The long tax menu is replaced by *Funded with* (after-tax / IRA / Roth); the four-way menu moves under *Advanced*.
- Layout follows the Stock options card: `.ann-*` classes in `css/styles.css` (no inline styles), compact 3px 4px controls, one height per row, short menu labels (the "Fixed $ (not adjusted for inflation / COLA)" label is truncated today).
- Per-type help note under a "More" link, as now.

## 9. Touch points

| File | Change | Phase |
|---|---|---|
| `js/compute/annuitySim.js` (new) | moved `simulateAnnuity`; `simulateContract` | 0 / 1 |
| `js/compute/projectionSims.js` | `projAnnuities` calls the new file | 0 |
| `js/core/defaults.js` | `defaultAnnuity` (+ the schema comment), `defaultAnnuityTerms(type)` | 1 |
| `js/core/state.js` | clamps / validation for the new fields | 1 |
| `js/input/annuity.js`, `incomeForms.js` | type-driven render, `onAnnuityType`, grouped handlers | 1 |
| `js/compute/projectionYear.js` | `guaranteed`, `expAnnuityFees` in `annuitiesByPerson`; purchase withdrawal | 1 / 2 |
| `js/compute/projectionClose.js` | new row outputs | 1 |
| `js/display/incomeChart.js`, `assetChart.js` | annuity band split into account-funded / guaranteed; account bands unchanged | 1 |
| `js/display/excel*.js` | new columns; new types may be exported as **values** with a note, like the NY tax, while `custom` keeps its formulas; `tests/xlsx_e2e` decides | 1 |
| `js/display/formulasSections.js` | one formula block per mechanic (§6) | each phase |
| `js/display/chatSnapshot.js`, `js/compute/scenarioSpec.js`, `server/mcp.js` | expose the new fields | 1 |
| `js/compute/stressTest.js` (`stHook`), `js/compute/marketScenario.js` (`msHook`), `js/compute/monteCarlo.js` | `idx:` keys earn the full equity shock; `ann:` keys listed | 3 |
| `js/display/marketChart.js` | labels for `ann:*` / `idx:*` | 3 |
| `js/compute/annuitySim.js` | `marketLinked` on Custom routes the growth through `gk()` | 1 |
| `docs/ARCHITECTURE.md` §5.4a, `docs/MONTE_CARLO.md` | update when each phase lands | each phase |

## 10. Tests

- **Golden and baseline unchanged** after every phase (R1); phase 0 proves the move is exact.
- `tests/unit/annuity_types_test.js`, with the §6 fixtures: SPIA exclusion ratio (25 payments, $8,000 / $4,000); escalators (level, 3 %, CPI); joint-life survivor 75 %; period certain with the owner dying inside it; cash refund; GLWB example of §6.4 (every figure listed); FIA clamp (cap and floor hit); VA fee drag; MYGA renewal; surrender charge and free withdrawal; penalty before 59½; funding tax per source (phase 2).
- Monte Carlo: randomness off = deterministic for every type (R5); a long lifespan raises a life annuity's total payout.
- Market scenarios (Stress card, a saved market path, Monte Carlo): a −30 % first-year shock lowers a VA's account value exactly like a brokerage portfolio of the same expected return; the GLWB payout and benefit base do not move and `guaranteed` starts earlier; an FIA credits its floor and keeps its account; SPIA, DIA, MYGA and Custom (not market-linked) are unchanged by the equity shock; a high-inflation path lowers a level SPIA's real payout but not a CPI-linked one; Custom with *Market-linked* behaves like a portfolio.
- UI: `tests/annuity/e2e_browser.js` in the style of `tests/stock/e2e_browser.js` (type switch shows / hides the right groups, no value cleared, one row, one height).
- Excel: `tests/xlsx_e2e` comparison for each type (formulas or the documented value export).

## 11. Open questions and risks

1. **Shortfall at purchase** (§7): size the contract to what the source holds (proposed), or stop and flag the plan.
2. **Exclusion ratio:** keep the projected-payout approximation (proposed) or add the IRS life-expectancy multiples table.
3. **Index credit nonlinearity** (§6.5): offer an "expected credit %" override for the deterministic run?
4. **One market setting for every asset.** The scenario's global equity share (and the single Monte Carlo equity volatility) apply to a variable annuity exactly as to a portfolio. A conservative subaccount mix cannot have a lower volatility than an aggressive one until the app has per-asset allocation; that is an app-wide limit, not an annuity one.
5. **Certain-period / refund payments to heirs** are commuted into a lump sum at the passing (approximation).
6. **Quote consistency:** changing the premium does not change a quoted payout; the card shows the implied rate and says so.
7. **Placeholder rates** (`wd` table, fees, caps): defaults must be obviously placeholders, never presented as product data.
8. **Spousal continuation** for riders: one `survivorPct` is assumed; contracts with different single / joint rates would need a second table.
9. **Excel parity** is the largest unknown in cost: decided per type after phase 1 (§9).

## 12. Phase 1 notes (as built)

Built: contract-type menu (Custom, SPIA, DIA, MYGA); lifetime guarantee for income annuities (`guaranteed` in the row); escalator (level / CPI-linked / x %, counted from the first payment); joint-life survivor %; term certain and years guaranteed to heirs; cash / installment refund; the *Funded with* tax default and the *Set the tax treatment manually* override; MYGA guarantee years and renewal rate; the *Market-linked* switch on Custom (key `ann:<id>`, labelled on the Market return chart); an Excel sheet for income annuities.

Differences from the plan above, and what is left:
- `acc` holds only `guaranteeYears` and `renew` for now; `index`, `sub`, `surrender` and `freeWdPct` arrive with phases 2 and 3.
- A MYGA's early-withdrawal penalty, surrender schedule and the 10% penalty before 59½ are phase 2; until then a MYGA withdrawal is only taxed (LIFO).
- Not yet exposed to the chat / MCP what-if levers; the chat snapshot already carries the new fields. Excel exports the new types as values (the annuity sheets always were), with the inputs dumped on the Inputs sheet.
- The *passing benefit* of an income annuity (refund / certain) is a lump sum at the passing year; `inc.commuteRate` sets its discount rate.
- `golden` hashes of the kitchen-sink plans changed only because the annuity inputs gained fields; with those fields ignored all 84 projections are byte-identical to the previous golden file.

## 13. QLAC (phase 2a, as built)

A QLAC is its own contract type (`type:'qlac'`, in the Contract type menu) that shares everything with the DIA: the same income fields (`annIncomeFields`), the same engine (`isIncomeType`: SPIA, DIA and QLAC are the income annuities), the same payout, escalator, joint-life and refund options. Its own terms are `qlac:{buyMode:'now'|'age', buyAge, premium, from}` (defaults in `defaultAnnuity`). In the card the premium is in the DIA's *Premium paid* slot and *Premium paid from* / *Bought* are where the DIA has *Funded with* (same widths; `tests/annuity/e2e_browser.js` compares the positions). A plan saved while the QLAC was a box on the DIA (`type:'dia'`, `qlac.on`) is converted to `type:'qlac'` when loaded (`state.js`). Code: `qlacOf`, `simulateAnnuity(a, i, opt)`, `projQlacPurchases` in `compute/annuitySim.js`; the call is in `projYearAccounts` (`projectionYear.js`); the card parts are `annQlacSource` / `annQlacNote` in `input/annuity.js`.

- **When.** The contract is a placeholder (`run.qlac.state:'pending'`, no payouts) until `projQlacPurchases` finds, in a row `k ≥ kP` (the row where the owner reaches `buyAge`, or 0), that the source account is held by the owner with a balance. It runs once per year **after the year's RMD** (so the RMD is never used for the premium) and before conversions, withdraws, the expense draw and growth. Then state is `bought`; a person alive at 85 or older, a vanished / Roth source or a zero premium makes it `void` (never bought).
- **Source (`from`).** `'ira'` = the owner's pre-tax IRA / 401(k) (`iraSim[i]`, owner living); or the id of one of the owner's inherited pre-tax IRAs (`inhSim[i][ii]`, `kind:'ira'`, held by the owner; if it has not arrived yet the purchase waits). Each person's QLAC is funded from that person's own accounts, so either spouse can buy one. A non-spouse inherited IRA cannot buy a QLAC in real life: the card allows it (what-if) and says so.
- **Premium.** `min(requested, the limit in force that year − the person's QLAC premiums already paid, source balance after the RMD)`, today's $. The limit is **per person** (a couple can each buy one: $420,000 in 2026, $440,000 in 2027): `QLAC_LIMITS = {2026: 210000, 2027: 220000}` and `qlacLimitNominal(year, inflation)` in `constants.js` (after 2027 the last figure grows with inflation, rounded down to $10,000); the limit of the purchase year applies to all that person's premiums so far (`qlacUsed`, nominal; `qlacRoom(i, k)`, today's $). `QLAC_MAX_START_AGE = 85` is also in `constants.js`. It leaves the account as a transfer: not income, no tax, no cash flow; `room` / `fixed` of the account are capped by what is left, so the Roth-conversion / withdraw cannot use it.
- **Contract.** `qlacStart` re-runs `simulateAnnuity` from the purchase row with the quoted payout scaled by `premium paid ÷ requested` and the nominal premium `P × cpiAt(k0)` (basis of any refund benefit). Payments start in the first row after the purchase at or after the Start age, at the latest at 85 (`QLAC_MAX_START_AGE`); the quoted first payment is in the dollars of that date (like every DIA). All payouts are fully taxable (`annuityTaxTreatment`). Lifetime / joint-life / survivor % / escalator / refund options are the DIA's.
- **Rows.** `qlacByPerson`, `qlacTotal`; an inherited account's `inhIraByPerson[ii].qlac`. The Excel IRA and inherited-IRA sheets get a *QLAC premium* column (only when there is one) and the balance formula includes it (checked with LibreOffice).
- **Not done.** Surrender / exit, other funding sources (Roth, brokerage, cash), 1035 exchange (phase 2b). The chat / MCP levers do not expose the QLAC yet.
- **Tests.** `tests/unit/qlac_test.js` (premium out of the IRA, smaller RMD, the per-person limit by year ($210,000 / $220,000, indexed after), shared limit, a couple's $420,000, shortfall, age 85, inherited source, Roth source, spouse, Monte Carlo), `tests/annuity/e2e_browser.js` (the card). With the new row fields ignored, all 84 golden projections are identical to the previous file.
