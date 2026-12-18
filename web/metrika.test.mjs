import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const baseURL = "http://127.0.0.1:4321";
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const external = [];
  await ctx.route("**/*", (route) => {
    const url = route.request().url();
    if (new URL(url).origin === baseURL) return route.continue();
    external.push(url);
    if (url === "https://mc.yandex.ru/metrika/tag.js?id=115193251")
      return route.fulfill({
        contentType: "application/javascript",
        body: 'window.calls=window.ym.a; window.ym=(...args)=>window.calls.push(args); document.cookie="_ym_uid=demo; Path=/"',
      });
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  await page.goto("/?private=marker#marker");
  await page.click("#analytics [value=no]");
  await page.reload();
  await page.waitForSelector("#cookies");
  assert.deepEqual(external, []);
  assert.equal(await page.isVisible("#analytics"), false);
  assert.equal(
    await page
      .locator(
        "form.ym-hide-content input.ym-disable-keys, #result.ym-hide-content",
      )
      .count(),
    2,
  );
  await page.click("#cookies");
  await page.click("#analytics [value=yes]");
  await page.waitForFunction(() => window.calls?.length === 2);
  await page.locator('header a[href="/tools/ssl/"]').click();
  await page.waitForFunction(() => window.calls?.length === 3);
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(
    calls.map((c) => c[1]),
    ["init", "hit", "hit"],
  );
  assert.ok(calls.every((c) => c[0] === 115193251));
  assert.ok(calls[0][2].webvisor && calls[0][2].defer);
  assert.equal(calls[2][2], baseURL + "/tools/ssl/");
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({ status: 503, json: { code: "unavailable" } }),
  );
  await page.fill("#target", "marker.example.org");
  await page.click("form button");
  await page.waitForFunction(() => window.calls.length === 5);
  const events = await page.evaluate(() => window.calls);
  assert.deepEqual(
    events.slice(3).map((c) => c[2]),
    ["check_start", "check_error"],
  );
  assert.ok(!JSON.stringify(events).includes("marker"));
  const direct = JSON.parse(readFileSync("../contracts/openapi.json")).paths[
    "/api/v1/check"
  ].post.responses[200].content["application/json"].examples.direct.value;
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({ json: direct }),
  );
  await page.goto("/blog/site-ne-otkryvaetsya/");
  await page.waitForFunction(() => window.calls?.length === 2);
  await page.locator('article a[href="/"]:not(.crumb a)').first().click();
  await page.fill("#target", "example.org");
  await page.click("form button");
  await page.getByRole("button", { name: "Повторить" }).click();
  await page.waitForSelector("#result h2");
  const goals = await page.evaluate(() =>
    window.calls.filter((c) => c[1] === "reachGoal").map((c) => c[2]),
  );
  assert.deepEqual(goals, [
    "article_tool_click",
    "check_start",
    "check_result",
    "check_retry",
    "check_start",
    "check_result",
  ]);
  await page.click("#cookies");
  await Promise.all([
    page.waitForEvent("load"),
    page.click("#analytics [value=no]"),
  ]);
  await page.waitForSelector("#cookies");
  assert.equal(external.length, 2);
  assert.equal((await ctx.cookies()).length, 0);
  assert.equal(await page.evaluate(() => typeof window.ym), "undefined");
  console.log("Consent, masked forms, SPA hits and withdrawal passed");
} finally {
  await browser.close();
}
