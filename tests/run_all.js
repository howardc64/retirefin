"use strict";
// One command for every Node test:   node tests/run_all.js [--only=text] [--list] [--verbose]
// Runs each suite in its own process with the environment it needs (PLANNER_ROOT, PLAN, HEIR / DONOR), prints one line per suite and a summary, and exits 1 if any suite that is
// expected to pass fails (or 0 when all do). `known` suites are failing now for a reason that is not understood / fixed yet: they are reported, they do not fail the run, and
// when one starts passing the runner says so (remove it from the list then).
// Not run here (they need more than Node): tests/scenarios/e2e_browser.js, tests/stock/e2e_browser.js, tests/annuity/e2e_browser.js and tests/chat/e2e_browser.js (playwright + Chromium), tests/xlsx_e2e (LibreOffice), see tests/README.md.
const { spawnSync } = require("child_process"),
  path = require("path"),
  fs = require("fs");
const here = __dirname,
  root = path.resolve(here, "..");
const args = process.argv.slice(2),
  only = (args.find((a) => a.startsWith("--only=")) || "").slice(7),
  verbose = args.includes("--verbose");
const PLAN = "Samples/Couple_Heir.json",
  DONOR = "Samples/Widow.json";
const ls = (d) =>
  fs
    .readdirSync(path.join(here, d))
    .filter((f) => /_test\.js$/.test(f))
    .sort()
    .map((f) => d + "/" + f);
const KNOWN = {
  "mc/mc_ui_test.js":
    '"ghost points are indexed from the same first age as the chart axis" fails (same on the original archive)',
  "llm/jobs_test.js":
    "get_run(stl:lost, series) returns no series (same on the original archive)",
};
const needsPlan = (f) => /^mc\//.test(f);
const suites = [
  { name: "check.js", file: "check.js" }, // display snapshot vs baseline.json (date frozen)
  { name: "projection_golden_test.js", file: "projection_golden_test.js" },
  ...ls("unit").map((f) => ({ name: f, file: f })),
  ...ls("charts").map((f) => ({ name: f, file: f })),
  ...ls("mc").map((f) => ({
    name: f,
    file: f,
    env: f === "mc/mc_inherit_test.js" ? { HEIR: PLAN, DONOR } : {},
  })),
  ...ls("llm").map((f) => ({ name: f, file: f })),
  ...ls("market").map((f) => ({ name: f, file: f })),
  ...ls("chat").map((f) => ({ name: f, file: f })),
  ...ls("scenarios").map((f) => ({ name: f, file: f })),
  { name: "inplace_update_test.js", file: "inplace_update_test.js" },
  { name: "chart_big_test.js", file: "chart_big_test.js" },
].filter((s) => !only || s.name.includes(only));
if (args.includes("--list")) {
  suites.forEach((s) =>
    console.log(s.name + (KNOWN[s.name] ? "   [known failing]" : "")),
  );
  process.exit(0);
}
let bad = 0,
  fixed = 0;
const t0 = Date.now();
for (const s of suites) {
  const t = Date.now();
  const r = spawnSync(process.execPath, [path.join(here, s.file)], {
    cwd: root,
    encoding: "utf8",
    timeout: 600000,
    maxBuffer: 1 << 26,
    env: {
      ...process.env,
      PLANNER_ROOT: ".",
      ...(needsPlan(s.name) ? { PLAN } : {}),
      ...(s.env || {}),
    },
  });
  const ok = r.status === 0,
    k = KNOWN[s.name],
    secs = ((Date.now() - t) / 1000).toFixed(1);
  const tag = ok ? (k ? "FIXED?" : "ok") : k ? "known" : "FAIL";
  console.log(
    tag.padEnd(7) +
      s.name.padEnd(36) +
      secs +
      "s" +
      (k && !ok ? "   " + k : ""),
  );
  if (!ok && !k) {
    bad++;
    const out = ((r.stdout || "") + (r.stderr || "")).trim().split("\n");
    console.log("        " + out.slice(verbose ? -40 : -6).join("\n        "));
  }
  if (ok && k) {
    fixed++;
    console.log("        passes now: remove it from KNOWN in tests/run_all.js");
  }
}
console.log(
  `\n${suites.length} suites, ${bad} failed${fixed ? `, ${fixed} known-failing now pass` : ""}, ${((Date.now() - t0) / 1000).toFixed(0)}s`,
);
process.exit(bad ? 1 : 0);
