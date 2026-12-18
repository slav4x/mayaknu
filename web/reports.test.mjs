import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const examples = JSON.parse(readFileSync("../contracts/openapi.json", "utf8"))
  .paths["/api/v1/check"].post.responses["200"].content["application/json"]
  .examples;
const expected = {
  direct: "Страница доступна",
  missing: "Страница не найдена",
  cycle: "Цикл",
  partial: "вовремя",
  expired: "истёк",
};
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: "http://127.0.0.1:4321" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let report;
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({ json: report }),
  );
  for (const [name, { value }] of Object.entries(examples)) {
    report = value;
    await page.goto(
      value.kind === "availability" ? "/" : "/tools/" + value.kind + "/",
    );
    await page.fill("input", "example.org");
    await page.click("form button");
    assert.ok((await page.innerText("#result h2")).includes(expected[name]));
    if (name === "cycle") assert.equal(await page.locator(".loop").count(), 1);
    if (name === "partial")
      assert.equal(
        await page.locator(".metric strong").nth(1).innerText(),
        "—",
      );
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        name,
      );
      if (process.env.SHOTS)
        await page
          .locator("#result")
          .screenshot({ path: "../.local/" + name + width + ".png" });
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
