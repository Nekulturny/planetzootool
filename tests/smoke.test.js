// Smoke test for dist/zoopedia-finder.html. Run: npm test (builds first).
// Loads the built page in jsdom, drives the UI the way a user would and checks
// known results from the current data set. Update the expected numbers when the
// data is refreshed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "..", "dist", "zoopedia-finder.html"), "utf8");
const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", e => errors.push(e.message));
// The artifact host wraps the file in <html><head><body>; mimic that here.
const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`, {
  runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, url: "https://example.test/"
});
const w = dom.window, d = w.document;
w.scrollTo = () => {};
w.HTMLElement.prototype.scrollIntoView = function () {};

const $ = id => d.getElementById(id);
const text = id => $(id).textContent.replace(/\s+/g, " ").trim();
const click = el => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const choose = (id, value) => { const s = $(id); s.value = value; s.dispatchEvent(new w.Event("change", { bubbles: true })); };
const cardNames = () => [...d.querySelectorAll(".card h3")].map(x => x.textContent);
const planRows = () => [...d.querySelectorAll("#rvSpecies .sprow")];
const row = name => planRows().find(r => r.querySelector(".sp-name").textContent === name);
const statusOf = name => row(name).querySelector(".stp").textContent;
const tick = (name, on = true) => { const cb = row(name).querySelector("input[data-rel]"); cb.checked = on; cb.dispatchEvent(new w.Event("change", { bubbles: true })); };

let passed = 0;
function test(name, fn) { fn(); passed++; console.log("ok -", name); }
const asyncTests = []; // run after the synchronous tests, in order
function testAsync(name, fn) { asyncTests.push([name, fn]); }
const nextTick = () => new Promise(r => setTimeout(r, 0));
const readBlob = (win, blob) => new Promise((res, rej) => { const r = new win.FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(blob); });

test("page loads without script errors", () => assert.deepEqual(errors, []));

// CR-001: version label in the masthead (rule spec §0a)
test("masthead shows the version, species count and export date", () =>
  assert.equal(text("bandMeta"), "R1.1.0 · 137 species · data export 24 Nov 2026"));

test("species tab shows all 137 species", () => assert.match(text("count"), /^137 of 137 species/));

test("walk-through filter", () => {
  click(d.querySelector('[data-walk="yes"]'));
  assert.match(text("count"), /^42 /);
  click(d.querySelector('[data-walk="any"]'));
});

test("shares-a-habitat-with filter (thriving only)", () => {
  const sel = $("compatAdd");
  sel.value = [...sel.options].find(o => o.textContent.startsWith("Blue Wildebeest ")).value;
  sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  click(d.querySelector('[data-cm="thriving"]'));
  assert.match(text("count"), /^11 /);
  click($("resetAll"));
});

test("every species detail panel opens", () => {
  for (let i = 0; i < 137; i++) w.eval(`openDetail(${i})`);
  w.eval("closeDetail()");
  assert.deepEqual(errors, []);
});

test("Franchise tier limit hides higher-tier species", () => {
  choose("tierSel", "2");
  // Update 1 Franchise tiers 1-5: 50 / 35 / 21 / 22 / 9 (rule spec §3)
  assert.match(text("count"), /^85 of 137 species · 52 above Franchise Tier 2 hidden/);
  choose("tierSel", "4");
  assert.match(text("count"), /^128 of 137/);
});

test("Career mode uses Career tiers", () => {
  choose("modeSel", "career");
  choose("tierSel", "1");
  assert.ok(cardNames().includes("Lion"));
  assert.ok(!cardNames().includes("Black Wildebeest"));
  assert.ok(cardNames().includes("Cheetah")); // Career tier not yet known: never hidden (spec §3)
  choose("tierSel", "4");
  assert.match(text("count"), /^137 of 137 species$/);
  choose("modeSel", "franchise");
  choose("tierSel", "0");
});

test("reserve planner: Great Rift Valley starting state", () => {
  click($("tabReserves"));
  click(d.querySelector('[data-res="grv"]'));
  assert.match(text("rvSummary"), /0\/28Released 19Ready now 9Waiting/);
  assert.equal(statusOf("Lion"), "Waiting");
});

// CR-003: Update 1 adds the Cheetah as a provisional species (rule spec §1a, §3, §5.2a)
test("Cheetah detail: Franchise Tier 2, Career tier not yet known, provisional release data", () => {
  w.eval('openDetail(A.findIndex(a => a.n === "Cheetah"))');
  const t = text("drawer");
  assert.match(t, /Franchise Tier 2 · Career tier not yet known/);
  assert.match(t, /Provisional/);
  assert.match(t, /Great Rift Valley Reserve, Tanzania Reserve/);
  w.eval("closeDetail()");
});

test("Cheetah in the planner: provisional, waits for Small Prey, an Aardvark unlocks it", () => {
  const c = row("Cheetah").textContent;
  assert.equal(statusOf("Cheetah"), "Waiting");
  assert.match(c, /Provisional/);
  assert.match(c, /Needs Small Prey/);
  assert.match(c, /Build Grassland or Shrubland or Savannah/);
  assert.match(row("Aardvark").textContent, /Releasing this unlocks .*Cheetah/); // Aardvark fills Small Prey
  tick("Aardvark");
  assert.equal(statusOf("Cheetah"), "Ready now");
  tick("Aardvark", false);
  assert.equal(statusOf("Cheetah"), "Waiting");
});

test("reserve planner: prerequisites unlock the Lion", () => {
  ["Blue Wildebeest", "Black Rhinoceros", "Secretarybird"].forEach(n => tick(n));
  assert.equal(statusOf("Lion"), "Ready now");
});

test("reserve planner respects the tier limit", () => {
  choose("tierSel", "3");
  const leopard = row("African Leopard").textContent;
  assert.match(leopard, /only available from Tier 4/); // Dense Forest needs a High Browser (giraffes are Tier 4)
  choose("tierSel", "0");
});

test("plan export and import round trip", () => {
  choose("modeSel", "career"); choose("tierSel", "3");
  click(d.querySelector('[data-io="export"]'));
  // jsdom has no URL.createObjectURL: no file route, so the panel offers the text (spec §6.2)
  assert.equal(d.querySelector('[data-io="save"]'), null);
  const exported = $("ioOut").value;
  const plan = JSON.parse(exported);
  assert.equal(plan.kind, "reserve-plan");
  assert.equal(plan.mode, "career");
  assert.equal(plan.tier, 3);
  assert.deepEqual(plan.released["Great Rift Valley Reserve"], ["Black Rhinoceros", "Blue Wildebeest", "Secretarybird"]);

  w.eval('rv.released = {}; saveRv(); renderReserves();');
  choose("modeSel", "franchise"); choose("tierSel", "0");
  click(d.querySelector('[data-io="import"]'));
  $("ioIn").value = "not a plan";
  click(d.querySelector('[data-io="readtext"]'));
  assert.match(text("rvIO"), /isn't plan text from this page/);
  $("ioIn").value = exported;
  click(d.querySelector('[data-io="readtext"]'));
  click(d.querySelector('[data-io="apply"]'));
  assert.equal($("modeSel").value, "career");
  assert.equal($("tierSel").value, "3");
  assert.match(text("rvSummary"), /^Great Rift Valley Reserve.*3\/28Released/);
});

// CR-004: Export plan produces a file (rule spec §6.2)
testAsync("outside claude.ai, Export plan downloads a JSON file straight away", async () => {
  const downloads = []; let blob = null;
  w.URL.createObjectURL = b => { blob = b; return "blob:zoopedia-test"; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, href: this.getAttribute("href") }); };
  click(d.querySelector('[data-res="grv"]'));
  click(d.querySelector('[data-io="export"]'));
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].name, /^zoopedia-reserve-plan-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(downloads[0].href, "blob:zoopedia-test");
  assert.equal(blob.type, "application/json");
  assert.match(text("rvIO"), /Plan file downloaded: zoopedia-reserve-plan-/);
  const plan = JSON.parse(await readBlob(w, blob));
  assert.equal(plan.kind, "reserve-plan");
  assert.equal(plan.version, 1);
  assert.deepEqual(plan.released["Great Rift Valley Reserve"], ["Black Rhinoceros", "Blue Wildebeest", "Secretarybird"]);
  click(d.querySelector('[data-io="save"]')); // Download again
  assert.equal(downloads.length, 2);
  click(d.querySelector('[data-io="export"]')); // every click makes a fresh file
  assert.equal(downloads.length, 3);
  assert.ok(d.querySelector("#ioOut")); // text stays available
});

testAsync("inside claude.ai, Export plan saves through the downloads capability", async () => {
  const saved = [], anchorClicks = [];
  const cw = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://example.test/",
    beforeParse(win) {
      win.claude = { use: async name => name === "downloads" ? { save: async o => { saved.push(o); return { status: "saved" }; } } : null };
      win.scrollTo = () => {}; win.HTMLElement.prototype.scrollIntoView = function () {};
      win.URL.createObjectURL = () => { throw new Error("must not use a blob download inside claude.ai"); };
      win.HTMLAnchorElement.prototype.click = function () { anchorClicks.push(this.download); };
    }
  }).window;
  const cd = cw.document;
  await nextTick();
  cd.getElementById("tabReserves").dispatchEvent(new cw.MouseEvent("click", { bubbles: true }));
  cd.querySelector('[data-io="export"]').dispatchEvent(new cw.MouseEvent("click", { bubbles: true }));
  await nextTick();
  assert.equal(saved.length, 1);
  assert.match(saved[0].filename, /^zoopedia-reserve-plan-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(JSON.parse(saved[0].data).kind, "reserve-plan");
  assert.deepEqual(anchorClicks, []);
  assert.match(cd.getElementById("rvIO").textContent, /Plan file saved/);
});

test("every reserve renders at every tier in both modes", () => {
  for (const mode of ["franchise", "career"]) {
    choose("modeSel", mode);
    for (const t of ["0", "1", "2", "3", "4", "5"]) {
      choose("tierSel", t);
      for (const r of ["grv", "tz", "sum", "sco", "swe", "pol"]) click(d.querySelector(`[data-res="${r}"]`));
    }
  }
  assert.deepEqual(errors, []);
});

// CR-002: standalone build for the public site and for opening from disk (rule spec §8a).
// Loaded exactly as a browser gets it from GitHub Pages: no wrapper added here.
const site = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const siteErrors = [];
const svc = new VirtualConsole();
svc.on("jsdomError", e => siteErrors.push(e.message));
const sw = new JSDOM(site, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: svc, url: "https://example.test/" }).window;
const sd = sw.document;
const shown = id => sw.getComputedStyle(sd.getElementById(id)).display !== "none";

test("standalone page wraps the same page as the artifact build", () => {
  assert.match(site, /^<!doctype html>\n/);
  assert.equal(site.slice(site.indexOf("<body>\n") + 7, site.lastIndexOf("\n</body>")), html);
});

test("standalone page is a complete document: standards mode, UTF-8, phone viewport", () => {
  assert.equal(sd.compatMode, "CSS1Compat");
  assert.equal(sd.documentElement.lang, "en");
  assert.equal(sd.querySelector("head meta[charset]").getAttribute("charset"), "utf-8");
  assert.equal(sd.querySelector('head meta[name="viewport"]').getAttribute("content"), "width=device-width, initial-scale=1");
});

test("standalone page loads without script errors and shows the version", () => {
  assert.deepEqual(siteErrors, []);
  assert.equal(sd.getElementById("bandMeta").textContent, "R1.1.0 · 137 species · data export 24 Nov 2026");
});

test("standalone page shows only the open tab; hidden panels stay hidden", () => {
  assert.ok(shown("speciesView"));
  assert.ok(!shown("reserveView"));
  assert.ok(!shown("rvIO"));
  sd.getElementById("tabReserves").dispatchEvent(new sw.MouseEvent("click", { bubbles: true }));
  assert.ok(!shown("speciesView"));
  assert.ok(shown("reserveView"));
  assert.ok(!shown("rvIO"));
});

(async () => {
  for (const [name, fn] of asyncTests) { await fn(); passed++; console.log("ok -", name); }
  console.log(`\n${passed} tests passed`);
})().catch(e => { console.error(e); process.exit(1); });
