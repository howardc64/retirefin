// Real-browser check of the Stock options grant editor (js/input/stock.js + the .stk-* rules in css/styles.css): layout and the edit handlers.
//   node tests/stock/e2e_browser.js [appRoot]   (default: this project); Chart.js and xlsx are replaced by stand-ins, so no network is needed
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
  await page.evaluate(() => {
    stkAdd(0);
    Object.assign(state.people[0].stock.grants[0], { name: "PLTR 2023", shares: 61824, grantPrice: 7, marketPrice: 200, marketFuture: true });
    renderIncomeForms();
  });
  const G = '[data-stk-grant="0_0"]';
  const box = (sel) => page.evaluate(([g, s]) => { const e = document.querySelector(g + " " + s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, h: r.height, w: r.width }; }, [G, sel]);

  // layout: rows are rows, controls share one height, columns line up
  const name = await box(".stk-name"), type = await box(".stk-row:nth-of-type(1) select");
  const shares = await box(".stk-row:nth-of-type(2) .stk-col:nth-child(1) input"), grant = await box(".stk-row:nth-of-type(2) .stk-col:nth-child(2) input");
  const market = await box(".stk-row:nth-of-type(2) .stk-col:nth-child(3) input"), mkIn = await box(".stk-row:nth-of-type(2) .stk-col:nth-child(4) select");
  const year = await box(".stk-y"), qtr = await box(".stk-q");
  ok(name && type && shares && grant && market && mkIn && year && qtr, "all grant controls are present");
  ok(Math.abs(shares.t - grant.t) < 1 && Math.abs(grant.l - shares.r - 8) < 1, "Shares / Grant / Market / Market $ in sit on one row, 8px apart (not stacked)");
  ok(Math.abs(name.t - type.t) < 1 && Math.abs(type.l - name.r - 8) < 1, "Grant name and Type sit on one row, 8px apart");
  ok(Math.abs(type.l - market.l) < 1 && Math.abs(name.r - grant.r) < 1, "Type is above Market; the name box ends where Grant ends");
  ok([name, type, shares, grant, market, mkIn, year, qtr].every((b) => Math.abs(b.h - name.h) < 1), "name, type, number fields, menus and the year / quarter boxes are the same height");
  ok(Math.abs(mkIn.w - market.w) < 1, "Market $ in menu is as wide as the Market field");
  ok(year.l < qtr.l, "year comes before quarter");
  ok(name.w < 260, "grant name box is short");
  const label = await page.evaluate((g) => document.querySelector(g + " .stk-row:nth-of-type(2) .stk-col:nth-child(4) label").textContent, G);
  ok(label === "Market $ in", "the menu is labelled 'Market $ in'");
  ok(await page.evaluate((g) => document.querySelector(g + " .stk-name").maxLength, G) === 20, "grant name is limited to 20 characters");

  // handlers
  const grant0 = () => page.evaluate(() => { const g = state.people[0].stock.grants[0]; return JSON.parse(JSON.stringify(g)); });
  const count = (sel) => page.evaluate(([g, s]) => document.querySelectorAll(g + " " + s).length, [G, sel]);
  await page.fill(G + " .stk-name", "Renamed");
  ok((await grant0()).name === "Renamed" && (await page.textContent(G + " .ttl")) === "Renamed", "editing the name updates the grant and the title in place");
  await page.fill(G + " .stk-row:nth-of-type(2) .stk-col:nth-child(1) input", "1000");
  ok((await grant0()).shares === 1000, "editing shares updates the grant");
  await page.selectOption(G + " .stk-y + .stk-q", "2");
  ok((await grant0()).vestQ === 2, "the vest quarter menu updates vestQ");
  await page.fill(G + " .stk-y", "2024");
  ok((await grant0()).vestY === 2024, "the vest year box updates vestY");
  const ivBefore = await count('.stk-iv');
  await page.click(G + ' button:has-text("Add vest interval")');
  ok((await grant0()).vestIv.length === 2 && (await count(".stk-iv")) === ivBefore + 1, "Add vest interval adds one interval and redraws the grant");
  await page.click(G + " .stk-iv >> nth=0 >> button");
  ok((await grant0()).vestIv.length === 1, "Remove removes an interval");
  ok(await page.isDisabled(G + " .stk-iv >> nth=0 >> button") === true, "the last interval's Remove button is disabled");
  await page.selectOption(G + " .stk-row:nth-of-type(1) select", "sar");
  ok((await grant0()).type === "sar", "changing the type to SAR updates the grant");
  await page.selectOption(G + " .stk-row:nth-of-type(2) .stk-col:nth-child(4) select", "today");
  ok((await grant0()).marketFuture === false, "Market $ in = Today's $ clears marketFuture");
  await page.click(G + ' label:has-text("Exercise on the vest schedule") input');
  ok((await grant0()).excSame === true && (await page.locator(G + ' :text("Exercise start")').count()) === 0, "Exercise on the vest schedule hides the exercise start");
  await page.evaluate(() => stkIvSet(0, 0, "vest", 0, "r", 25)); // the interval left after the Remove above has a 0% rate (the rest of the grant), so give it one: an empty schedule has no table
  await page.click(G + ' label:has-text("Show the complete schedule") input');
  ok((await page.locator(G + " .stk-table").count()) === 1, "Show the complete schedule shows the table");
  await page.evaluate(() => { const g = state.people[0].stock.grants[0]; g.vestY = g.excY = THIS_YEAR + 1; stkUpdateText(0, 0); });
  const mkt = page.locator(G + " .stk-mkt").first();
  const before = await page.locator(G + " [data-stk-val]").first().textContent();
  await mkt.fill("");
  await mkt.pressSequentially("321.5");
  ok(Object.values((await grant0()).marketAdj)[0] === 321.5, "typing a schedule market price stores it for that entry");
  ok((await mkt.evaluate((e) => e === document.activeElement)) && (await page.locator(G + " [data-stk-val]").first().textContent()) !== before, "the field keeps focus and the row value updates");
  await page.locator(G + " .stk-reset").click();
  ok(Object.keys((await grant0()).marketAdj).length === 0, "Reset all clears the adjustments");
  await page.click(G + ' button:has-text("Delete")');
  ok((await page.evaluate(() => state.people[0].stock.grants.length)) === 0, "Delete removes the grant");
  ok(errors.length === 0, "no script errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  await browser.close(); srv.close();
  console.log(fails ? fails + " FAILED" : "all passed");
  process.exit(fails ? 1 : 0);
})();
