// Real-browser check of the Annuity card (js/input/annuity.js): the contract-type menu shows the right fields per type, nothing is cleared when switching, and the edit handlers reach the projection.
//   node tests/annuity/e2e_browser.js [appRoot]   (default: this project); Chart.js and xlsx are replaced by stand-ins, so no network is needed
// Needs playwright(-core) and a Chromium (CHROMIUM=/path/to/chrome to choose one). Not run by run_all.js (see tests/README.md).
const http = require("http"), fs = require("fs"), path = require("path");
let pw; try { pw = require("playwright-core"); } catch (e) { pw = require("playwright"); }
const { chromium } = pw;
const APP = path.resolve(process.argv[2] || path.join(__dirname, "..", ".."));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".md": "text/markdown", ".png": "image/png" };
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log("  FAIL: " + m); } else console.log("  ok: " + m); };
const srv = http.createServer((q, r) => {
  let f = path.join(APP, decodeURIComponent(q.url.split("?")[0])); if (f.endsWith("/")) f += "index.html";
  if (!f.startsWith(APP) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});
const CHART_STUB = `window.Chart=class Chart{constructor(c,cfg){this.canvas=c;this.config=cfg;this.data=cfg&&cfg.data;this.options=cfg&&cfg.options;} update(){} destroy(){} resize(){} toBase64Image(){return ''} };
Chart.registry={plugins:{get(){return null}}}; Chart.register=()=>{}; Chart.defaults={font:{},plugins:{legend:{labels:{}}}}; Chart.instances={}; Chart.getChart=()=>null;`;
const XLSX_STUB = "window.XLSX={utils:{},write(){},writeFile(){}};";
(async () => {
  await new Promise((r) => srv.listen(0, r)); const port = srv.address().port;
  const launch = { args: ["--no-sandbox"] }; if (process.env.CHROMIUM) launch.executablePath = process.env.CHROMIUM;
  const browser = await chromium.launch(launch);
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = []; page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.route("**/*", (route) => { const u = route.request().url(); const local = u.startsWith("http://127.0.0.1");
    if (!local && /cdnjs\.cloudflare\.com.*Chart\.js/i.test(u)) return route.fulfill({ contentType: "text/javascript", body: CHART_STUB });
    if (!local && /cdnjs\.cloudflare\.com.*xlsx/i.test(u)) return route.fulfill({ contentType: "text/javascript", body: XLSX_STUB });
    return local ? route.continue() : route.abort(); });
  await page.goto("http://127.0.0.1:" + port + "/index.html"); await page.waitForTimeout(500);
  const P = "people.0.annuities.0", A = () => page.evaluate(() => JSON.parse(JSON.stringify(state.people[0].annuities[0])));
  const has = (label) => page.evaluate((l) => [...document.querySelectorAll(".annuity-card label")].some((e) => e.textContent.trim().startsWith(l)), label);
  const pick = async (path, val) => { await page.selectOption(`.annuity-card [data-field="${path}"]`, val); await page.waitForTimeout(80); };
  await page.evaluate(() => { state.people[0].annuities = []; addAnnuity(0); });
  ok((await A()).type === "custom" && (await has("Account value")), "a new annuity is Custom with the original fields");
  ok(await has("Payout tax treatment") && !(await has("Funded with")), "Custom keeps the full tax menu (no Funded with)");
  await page.fill(`.annuity-card [data-field="${P}.value"]`, "100000");
  await pick(P + ".type", "spia");
  ok((await A()).type === "spia" && (await has("Annual payout at the first payment")) && !(await has("Account value")), "SPIA shows the income terms and hides the account value");
  ok((await has("Funded with")) && !(await has("Payout tax treatment")), "SPIA: Funded with replaces the tax menu");
  ok((await A()).value === 100000, "switching type clears nothing: the account value is still stored");
  await page.fill(`.annuity-card [data-field="${P}.inc.amount"]`, "12000");
  await page.fill(`.annuity-card input[placeholder="Basis for the tax-free part"]`, "200000");
  const pay = () => page.evaluate(() => { const r = computeProjection().rows; return r.reduce((s, x) => s + (x.annuity || 0) + (x.annuityTE || 0), 0); });
  ok((await pay()) > 100000, "the SPIA's payouts reach the projection");
  await pick(P + ".funding", "roth");
  ok((await A()).funding === "roth", "Funded with = Roth is stored");
  await page.click(`.annuity-card [data-field="${P}.taxOverride"]`);
  ok((await A()).taxOverride === true && (await has("Payout tax treatment")), "Set the tax treatment manually brings back the old menu");
  await pick(P + ".inc.lifeContingent", "false");
  ok((await has("Term (years)")), "Term certain asks for the term");
  await pick(P + ".inc.refund", "cash");
  ok((await has("Rate for the heirs")), "a refund asks for the heirs' lump-sum rate");
  const joint = await page.evaluate(() => state.filingStatus === "married");
  if (joint) {
    await page.click(`.annuity-card [data-field="${P}.inc.jointAnnuitant"]`);
    ok((await A()).inc.jointAnnuitant === true && (await has("Payout to the survivor")), "Joint life shows the survivor payout");
    await pick(P + ".inc.survivorPct", "75");
    ok((await A()).inc.survivorPct === 75, "survivor % is stored as a number");
  }
  await pick(P + ".type", "myga");
  ok((await has("Years left in the rate guarantee")) && (await has("Rate after the guarantee ends")), "MYGA shows the guarantee years and renewal rate");
  await pick(P + ".type", "custom");
  await page.click(`.annuity-card [data-field="${P}.marketLinked"]`);
  ok((await A()).marketLinked === true, "Custom: the Market-linked box is stored");
  await pick(P + ".type", "dia");
  ok((await has("Annual payout at the first payment")), "DIA uses the income terms too");
  // QLAC is its own contract type: the DIA's fields, with the premium out of the IRA. The QLAC-only inputs sit where "Funded with" is, at the width of the premium field.
  const geo = (label) => page.evaluate((l) => { const f = [...document.querySelectorAll(".annuity-card .field")].find((e) => { const lb = e.querySelector("label"); return lb && lb.textContent.trim().startsWith(l); }); if (!f) return null; const r = f.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width) }; }, label);
  const diaRows = ["Premium paid ($)", "Annual payout at the first payment", "Payout change after the first payment", "Start", "Payments", "Refund to heirs"];
  const diaGeo = []; for (const l of diaRows) diaGeo.push(await geo(l));
  const diaFund = await geo("Funded with");
  await page.evaluate(() => { const p = state.people[0]; p.ira.enabled = true; p.ira.balance = 500000; p.ira.convMode = "fixed"; p.ira.conv = 0; p.annuities[0].inc.amount = 30000; });
  await pick(P + ".type", "qlac");
  ok((await A()).type === "qlac" && (await has("Premium (today")) && (await has("Premium paid from")) && !(await has("Funded with")) && !(await has("QLAC:")), "Contract type QLAC: premium and source fields show, no Funded with, no checkbox");
  const qlGeo = []; for (const l of ["Premium (today", "Annual payout at the first payment", "Payout change after the first payment", "Start", "Payments", "Refund to heirs"]) qlGeo.push(await geo(l));
  ok(JSON.stringify(qlGeo) === JSON.stringify(diaGeo), "the QLAC's premium, payout, change, Start, Payments and Refund fields are at the same place and width as the DIA's: " + JSON.stringify(qlGeo[0]));
  const from = await geo("Premium paid from");
  ok(from && from.w === diaGeo[0].w && from.x === diaGeo[0].x, "Premium paid from has the width (and left edge) of the Premium field: " + from.w + " vs " + diaGeo[0].w);
  ok(from && diaFund && from.y === diaFund.y && from.x === diaFund.x, "Premium paid from is on the row where the DIA has Funded with");
  await page.fill(`.annuity-card [data-field="${P}.qlac.premium"]`, "120000");
  await page.waitForTimeout(250);
  const bought = () => page.evaluate(() => computeProjection().rows.reduce((s, r) => s + (r.qlacTotal || 0), 0));
  ok(Math.abs((await bought()) - 120000) < 1, "the premium typed in the card leaves the IRA in the projection");
  await pick(P + ".qlac.buyMode", "age");
  ok((await has("Age when bought")), "Bought at an age asks for the age");
  await page.fill(`.annuity-card [data-field="${P}.qlac.premium"]`, "300000");
  await page.waitForTimeout(250);
  const lim = await page.evaluate(() => { const r = computeProjection().rows, k = r.findIndex((x) => x.qlacTotal > 0); return { paid: r[k].qlacTotal, cap: qlacLimitNominal(THIS_YEAR + k, state.inflation) / Math.pow(1 + state.inflation, k) }; });
  ok(Math.abs(lim.paid - lim.cap) < 1 && lim.paid < 300000, "a $300,000 premium is limited to the lifetime limit in force that year: $" + Math.round(lim.paid));
  await page.evaluate(() => { state.people[0].inhIras = [Object.assign(defaultInheritedIra(), { id: "i1", name: "Dad IRA", kind: "ira", balance: 80000 })]; renderIncomeForms(); });
  const opts = await page.evaluate(() => [...document.querySelectorAll('.annuity-card select[data-field$="qlac.from"] option')].map((o) => o.textContent));
  ok(opts.length === 2 && opts[1] === "Dad IRA", "the source menu lists the owner's IRA and each inherited pre-tax IRA: " + opts.join(" | "));
  await pick(P + ".qlac.from", "i1");
  ok(await page.evaluate(() => { const e = document.querySelector('.annuity-card select[data-field$="qlac.from"]'); return e.title === "Dad IRA" && document.querySelector(".annuity-card").textContent.includes("The premium leaves Dad IRA"); }), "the chosen source is named in the menu tooltip and in the note under the card");
    ok((await A()).qlac.from === "i1" && (await page.evaluate(() => document.body.innerText.includes("non-spouse inherited IRA cannot actually buy"))), "choosing an inherited IRA shows the legal caveat");
  ok(errors.length === 0, "no script errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  await browser.close(); srv.close();
  console.log(fails ? fails + " FAILED" : "all passed");
  process.exit(fails ? 1 : 0);
})();
