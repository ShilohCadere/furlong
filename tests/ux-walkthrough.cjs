// Run from the repo root with Node, Playwright Chromium and the Python app dependencies.
// No production credentials or existing trips are used.
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const serve = `
import os
from werkzeug.serving import make_server
os.environ['FURLONG_SECRET_KEY'] = 'isolated-smoke-test'
import app
app.email_configured = lambda: False
server = make_server('127.0.0.1', 0, app.app, threaded=True)
print(server.server_port, flush=True)
server.serve_forever()
`;
(async () => {
  const directory = require("node:fs").mkdtempSync(
    require("node:path").join(require("node:os").tmpdir(), "furlong-ux-"),
  );
  const server = spawn(process.env.PYTHON || "python", ["-c", serve], {
    env: { ...process.env, FURLONG_DATA_DIR: directory },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let browser;
  try {
    const port = await Promise.race([
      once(createInterface({ input: server.stdout }), "line").then(([line]) =>
        Number(line),
      ),
      once(server, "exit").then(() => {
        throw Error("Test server failed to start");
      }),
    ]);
    assert(Number.isInteger(port));
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));

    const click = (s) => p.locator(s).first().click(),
      act = (a) => click('[data-action="' + a + '"]'),
      fill = (s, v) => p.fill(s, v),
      btn = (name) =>
        p.getByRole("button", { name, exact: true }).first().click();
    const user = "case_" + Date.now(),
      pass = "test_UX_1234",
      url = "http://127.0.0.1:" + port;
    await p.goto(url + "/register", { waitUntil: "domcontentloaded" });
    await fill("[name=username]", user);
    await fill("[name=email]", user + "@example.test");
    await fill("[name=password]", pass);
    await click("form button");
    await click("#empty-new-trip-btn");
    await fill("#trip-name", "Scotland");
    await btn("Create trip");
    await p.locator(".start-guide").getByText(/1 of 5/).waitFor();
    await act("add-idea");
    await fill("#new-idea [name=name]", "Edinburgh Castle");
    await click("#new-idea button.primary");
    await act("add-stop");
    await fill("#stop-form [name=name]", "Edinburgh");
    await fill("#stop-form [name=notes]", "PRIVATE_CHECK");
    await click("#stop-form button.primary");
    await act("add-day");
    await click("#day-form button.primary");
    await act("day-idea");
    await p.selectOption("#simple-form select", { index: 1 });
    await click("#simple-form button.primary");
    await click("#activity-form button.primary");
    await p.waitForSelector(".itinerary-day");
    await p.getByText("Saved", { exact: true }).first().waitFor();
    console.log(
      "day saved",
      await p.locator(".plan-preview").innerText(),
      await p.evaluate(() => document.documentElement.scrollWidth),
    );
    const day = p.locator(".itinerary-day").first();
    const stays = p.locator(".stay-fold").first();
    assert((await day.boundingBox()).y < (await stays.boundingBox()).y);
    await click(".stay-fold > summary");
    await p.locator(".city-lodging").first().waitFor();
    await click(".city-tools > summary");
    await p.locator(".city-tools [data-action=stop]").first().waitFor();
    await click(".city-tools > summary");
    await click(".view-options > summary");
    await p.locator(".view-options [data-action=density]").first().waitFor();
    await click(".view-options > summary");
    await act("collapse-cities");
    await click(".plan-preview [data-action=jump]");
    await day.waitFor();
    await act("day");
    await act("archive-day");
    await p
      .getByText(/0 days planned/)
      .first()
      .waitFor();
    await act("undo");
    await p.waitForSelector(".itinerary-day");
    await act("trip-summary");
    const frame = p.frameLocator("#summary-frame");
    await frame
      .getByText(/Edinburgh Castle/)
      .first()
      .waitFor();
    let str = await frame.locator("body").innerText();
    console.log(str);
    assert(!/PRIVATE_CHECK|Group estimate/.test(str));
    await click("#summary-costs");
    await frame.getByText(/Group estimate/).waitFor();
    await click("[data-close-editor]");
    await click("nav [data-view=ideas]");
    await fill("#idea-search", "zzzznothing");
    await act("clear-ideas");
    await p.getByText("Edinburgh Castle", { exact: true }).first().waitFor();
    await click("nav [data-view=budget]");
    await act("budget-start");
    await fill("#budget-food-input", "19990.38");
    let budget = await p.locator("#budget-summary").innerText();
    console.log("Budget check", budget.replaceAll("\n", " "));
    assert(budget.includes("19,990.38") && budget.includes("9.62"));
    await act("budget-discard");
    assert(
      !(await p.locator("#budget-summary").innerText()).includes("19,990.38"),
    );
    await p.setViewportSize({ width: 1366, height: 850 });
    await click("nav [data-view=compare]");
    await act("duplicate-scenario");
    await act("duplicate-scenario");
    const section = key => click('[data-action="compare-section"][data-id="'+key+'"]');
    const table = p.locator(".ux-compare");
    assert.equal(await table.locator("thead th").count(),4);
    assert.equal(await table.locator(".compare-best").count(),0);
    const original = await p.inputValue("[name=compare-baseline]");
    await section("days");
    await table.getByText("Edinburgh Castle").first().waitFor();
    await click("#different-only");
    for(const key of ["route","days","cost","review","overview"]){
      await section(key);
      await table.getByText("No differences in this view.").waitFor();
    }
    await click("#different-only");
    await section("review");
    await table.getByText("Edinburgh Castle").first().waitFor();
    await p.setViewportSize({width:390,height:844});
    await p.locator("[name=compare-phone]").waitFor();
    assert.equal(await table.locator("thead th").count(),3);
    await p.selectOption("[name=compare-phone]",{index:1});
    await p.selectOption("[name=compare-baseline]",{index:1});
    assert.notEqual(await p.inputValue("[name=compare-baseline]"),await p.inputValue("[name=compare-phone]"));
    await p.selectOption("[name=compare-baseline]",original);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.setViewportSize({width:1366,height:850});
    await section("overview");
    await p.locator('[data-action="compare-open"]').last().click();
    await act("add-activity");
    await fill("#activity-form [name=name]", "Canal tour");
    await fill("#activity-form [name=quote_amount]", "35");
    await click("#activity-form button.primary");
    await click("nav [data-view=compare]");
    await click("#different-only");
    await section("days");
    await table.getByText(/Canal tour/).waitFor();
    assert(!/Edinburgh Castle/.test(await table.innerText()));
    await section("cost");
    assert((await table.innerText()).includes("+$35.00"));
    await click("#different-only");
    await act("trip-summary");
    await p.selectOption("[name=summary-route]", "*");
    await frame.locator("h2").nth(2).waitFor();
    assert.equal(await frame.locator("h2").count(), 3);
    assert(
      !(await frame.locator("body").innerText()).includes("Group estimate"),
    );
    console.log("3 summaries OK");
    await click("[data-close-editor]");
    for (const key of [
      "ideas",
      "compare",
      "tasks",
      "budget",
      "travel",
      "settings",
    ])
      await click('nav [data-view="' + key + '"]');
    await p.getByText("Offline & backups", { exact: true }).first().click();
    await act("download-offline");
    await p
      .getByText("Ready offline", { exact: true })
      .waitFor({ timeout: 5000 });
    await ctx.setOffline(true);
    await p.reload({ waitUntil: "domcontentloaded" });
    await p.waitForSelector(".itinerary-day");
    console.log("offline OK");
    await ctx.setOffline(false);
    await p.reload();
    await p.waitForSelector(".itinerary-day");
    await p.setViewportSize({ width: 1300, height: 900 });
    await click(".sidebar-footer [data-action=logout]");
    await p.waitForURL("**/login");
    await fill("[name=username]", user);
    await fill("[name=password]", pass);
    await click("form button");
    await click('a[href$="/plan"]');
    await p.waitForSelector(".itinerary-day");
    console.log(
      "fresh login",
      await p.locator(".itinerary-day").first().innerText(),
    );
    assert(
      (await p.locator(".itinerary-day").first().innerText()).includes(
        "Edinburgh Castle",
      ),
    );
    // A route with more than three days must not strand the shortcuts at stop one.
    assert.equal(await p.locator(".start-guide").count(), 0);
    await click(".sidebar-footer a");
    await click("#new-trip-btn");
    await fill("#trip-name", "Route test");
    await click(".trip-setup summary");
    await fill("#route-stops", "Dublin | 3\nEnnis | 2\nLondon | 4");
    await fill("#route-start", "2027-08-30");
    await btn("Create trip");
    const panel = p.locator(".city-shortcuts");
    await panel.getByText("Dublin", {exact:true}).waitFor();
    assert.equal(await panel.locator("button").count(), 3);
    await p.getByRole("button", {name:/Jump to Ennis/}).click();
    await panel.getByText("Ennis", {exact:true}).waitFor();
    assert.equal(await panel.locator("button").count(), 2);
    assert.equal(await p.locator("[data-action=route-stop][aria-current=location]").getAttribute("data-id"),
                 await panel.getAttribute("data-city"));
    await p.selectOption('[name="jump-day"]', {index:9});
    await panel.getByText("London", {exact:true}).waitFor();
    assert.equal(await panel.locator("button").count(), 4);
    await p.locator(".itinerary-day[open]").filter({hasText:"Day 09"}).waitFor();
    await p.reload();
    await panel.getByText("London", {exact:true}).waitFor();
    await p.locator(".itinerary-day[open]").filter({hasText:"Day 09"}).waitFor();
    await click("nav [data-view=ideas]");
    assert.equal(await p.getByText("Edinburgh Castle").count(), 0);
    await click("nav [data-view=plan]");
    await panel.getByText("London", {exact:true}).waitFor();
    await p.keyboard.press("Home");
    await panel.getByText("Dublin", {exact:true}).waitFor();
    await click(".trip-map-link");
    await p.locator(".address-map").waitFor();
    await click(".sidebar-footer a");
    await click("#new-trip-btn");
    await fill("#trip-name", "Ideas first");
    await btn("Create trip");
    await act("skip-guide");
    await p.reload();
    await p.locator(".plan-timeline").waitFor();
    assert.equal(await p.locator(".start-guide").count(),0);
    await act("add-idea");
    await fill("#new-idea [name=name]", "Castle gardens");
    await click("#new-idea button.primary");
    await click("nav [data-view=ideas]");
    await act("quick-day");
    await click("[data-new-day]");
    await fill("#stop-form [name=name]", "York");
    await click("#stop-form button.primary");
    await click("#day-form button.primary");
    await p.locator(".itinerary-day").getByText(/Castle gardens/).waitFor();
    await p.locator(".plan-review summary").click();
    await p.locator(".plan-review .notice").first().waitFor();
    await act("day-idea");
    assert(!/Edinburgh Castle/.test(await p.locator("#simple-form").innerText()));
    await click("[data-close-editor]");
    await act("add-idea");
    await fill("#new-idea [name=name]", "York Minster");
    await click("#new-idea button.primary");
    await click("nav [data-view=ideas]");
    await act("quick-day");
    await click("[data-destination]");
    await p.locator(".itinerary-day").getByText(/York Minster/).waitFor();
    await p.getByText("Saved",{exact:true}).first().waitFor();
    await p.reload();
    await p.locator(".itinerary-day").getByText(/York Minster/).waitFor();
    assert.equal(await p.locator(".itinerary-activity").count(),2);
    await act("review-prices");
    const missing = p.locator(".pg-warning[open]");
    await missing.getByRole("button", {name:"Castle gardens"}).click();
    await fill("#activity-quote [name=amount]", "0");
    await click("#activity-quote button.primary");
    await click("[data-close-editor]");
    await click("nav [data-view=plan]");
    assert.match(await p.locator('[data-action=review-prices]').innerText(), /1 missing price/);
    assert.deepEqual(errors, []);
  } finally {
    server.kill();
    await browser?.close();
    require("node:fs").rmSync(directory, { recursive: true, force: true });
  }
})();
