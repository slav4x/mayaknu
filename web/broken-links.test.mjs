import { createGoalPage, recordedGoals } from "./test-site.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assertContract } from "./contract.mjs";

const examples = JSON.parse(await readFile("../contracts/openapi.json", "utf8"))
  .paths["/api/v1/check"].post.responses["200"].content["application/json"].examples;
const browser = await chromium.launch();
try {
  const page = await createGoalPage(browser);
  page.setDefaultTimeout(5000);
  const items = Array.from({length: 7}, (_, i) => ({
    url: "https://" + (i === 6 ? "other" : "example") + ".org/" + i,
    line: i+12, text: i === 0 ? "=1+2" : i === 2 ? "<img src=x>" : "Каталог " + i,
    external: i === 6,
  }));
  const report = { ...examples.speed.value, links: {status:"ok", items, skippedQueries:2, truncated:false} };
  assertContract(200, report);
  const requests = [];
  let active = 0, peak = 0;
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1/check", async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (body.kind === "speed") return route.fulfill({ json: report });
    assert.equal(body.kind, "redirects");
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 40));
    active--;
    const i = Number(body.target.slice(-1));
    if (i === 6) return route.fulfill({status:429,headers:{"Retry-After":"1"},json:{code:"rate_limited"}});
    const json = i === 0 ? examples.missing.value : i === 4 ? examples.cycle.value : examples.direct.value;
    const steps = i === 0 ? json.steps : i === 4 ? json.steps :
      [{ ...json.steps[0], status:[404,403,429,500,0,200][i] }];
    return route.fulfill({ json: { ...json, kind:"redirects", steps } });
  });
  await page.goto("/tools/broken-links/");
  await page.fill("#target", "example.org/list?secret=1#fragment");
  await page.click("form button");
  const rows = page.locator(".link-row");
  await rows.last().waitFor();
  assert.deepEqual(requests,[{kind:"speed", target:"example.org/list?secret=1",links:true}]);
  assert.equal(await rows.count(),7);
  assert.equal(await page.locator("#result img").count(),0);
  assert.doesNotMatch(await page.innerText("#result"),/secret|fragment/);
  const batchLink = page.locator('#result a[href="/tools/batch/"]');
  assert.ok(await batchLink.isHidden());
  const run = page.locator("#links-run");
  await page.click("#links-first");
  assert.ok(await rows.nth(5).locator("input").isDisabled());
  await run.click();
  await page.waitForSelector("#links-csv:enabled");
  assert.equal(peak,2);
  assert.equal(requests.length,6);
  const picker = page.locator(".link-picker select");
  await picker.selectOption("missing");
  assert.equal(await page.locator(".link-row:visible").count(),1);
  assert.match(await rows.first().innerText(),/301 → 404/);
  const [download] = await Promise.all([page.waitForEvent("download"),page.click("#links-csv")]);
  const csv = await readFile(await download.path(),"utf8");
  assert.equal(csv.split("\r\n").length,6);
  assert.match(csv,/"'=1\+2"/);
  assert.match(csv,/Цикл переходов/);
  assert.match(csv,/Сайт ограничил частоту/);
  assert.doesNotMatch(csv,/secret|fragment/);
  await picker.selectOption("external");
  await page.click("#links-first");
  await run.click();
  await page.locator('small[role="status"]').filter({hasText:"Лимит Маякну"}).waitFor();
  assert.ok(await run.isDisabled());
  for (const width of [320, 720, 1280]) {
    await page.setViewportSize({width,height:720});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
  }
  assert.ok(await batchLink.isVisible());
  assert.equal(await batchLink.getAttribute("data-check-target"), items[0].url);
  await page.fill("#target","another.example.org");
  assert.ok(await page.locator("#result").isHidden());
  const goals = await recordedGoals(page);
  assert.ok(goals.includes("broken_links_start"), "broken_links_start");
  assert.ok(goals.includes("broken_links_result"), "broken_links_result");
  assert.ok(goals.includes("links_check"), "links_check");
  assert.ok(goals.includes("links_export"), "links_export");
  assert.deepEqual(errors,[]);
  console.log("Broken links selection, HTTP errors, limits, CSV and privacy passed");
} finally {
  await browser.close();
}
