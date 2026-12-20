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
  ok(errors.length === 0, "no script errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  await browser.close(); srv.close();
  console.log(fails ? fails + " FAILED" : "all passed");
  process.exit(fails ? 1 : 0);
})();
