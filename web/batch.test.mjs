import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: "http://127.0.0.1:4321" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const calls = [];
  let active = 0;
  let peak = 0;
  await page.route("**/api/v1/check", async (route) => {
    const { kind, target } = route.request().postDataJSON();
    calls.push({ kind, target });
    const url = new URL(target);
    const path = url.pathname;
    if (path === "/hang") return;
    if (path === "/limit")
      return route.fulfill({
        status: 429,
        headers: { "Retry-After": "1" },
        json: { code: "rate_limited" },
      });
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 70));
    active--;
    const status = path === "/missing" ? 404 : path === "/busy" ? 429 : 200;
    const loop = path === "/loop";
    const first = { url: target, status: 301 };
    const last = { url: "https://example.org/new?omit=private", status };
    return route.fulfill({
      json: {
        kind, stop: loop ? "loop" : "complete", steps: loop ? [first] : [first, last],
        transitions: 1,
      },
    });
  });
  await page.goto("/tools/batch/");
  const input = page.getByLabel("Список адресов");
  const submit = page.locator("form button");
  const result = page.locator("#result");
  const rows = result.locator("tbody tr");
  const filter = result.locator("select");
  const retry = page.locator("#batch-retry");
  const stop = page.locator("#batch-stop");
  const check = async (value) => {
    await input.fill(value);
    await submit.click();
  };
  assert.ok(await input.evaluate((el) => el.matches(".ym-hide-content .ym-disable-keys")));
  assert.ok(await result.evaluate((el) => el.classList.contains("ym-hide-content")));
  for (const bad of [
    "example.org\nnot-a-url",
    "example.org\n".repeat(51),
    "example.org\tbad",
    "example.org\texample.org\texample.org",
    Array.from({ length: 6 }, (_, id) => "example.org/" + id).join("\n"),
  ]) {
    await check(bad);
    assert.ok(await input.evaluate((el) => !el.validity.valid));
    assert.equal(calls.length, 0);
  }

  await check([
    "example.org/old?x=private\texample.org/new?id=private",
    "example.org/old?x=private\texample.org/other",
    "example.org/old?x=2",
    "example.org/missing\texample.org/new",
    "example.org/busy",
    "example.org/loop",
  ].join("\n"));
  await stop.waitFor({ state: "hidden" });
  assert.equal(peak, 2);
  assert.equal(calls.length, 5);
  assert.ok(calls.every(({ kind }) => kind === "redirects"));
  assert.ok(calls.every(({ target }) => !target.includes("other") && !target.includes("/new")));
  assert.equal(await rows.count(), 6);
  assert.match(await rows.nth(0).innerText(), /совпал/);
  assert.match(await rows.nth(1).innerText(), /другой адрес/);
  assert.match(await rows.nth(3).innerText(), /404[\s\S]*совпал/);
  assert.match(await rows.nth(4).innerText(), /429[\s\S]*Сайт ограничил/);
  assert.doesNotMatch(await result.innerText(), /private/);
  for (const width of [320, 390, 801, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (process.env.SHOTS) await result.screenshot({path: "../.local/batch-" + width + ".png"});
  }
  for (const [value, count] of Object.entries({ http: 2, incomplete: 1, loop: 1, mismatch: 1 })) {
    await filter.selectOption(value);
    assert.equal(await rows.count(), count);
  }
  const downloaded = page.waitForEvent("download");
  await page.click("#batch-download");
  const body = await readFile(await (await downloaded).path(), "utf8");
  assert.doesNotMatch(body, /private|missing/);
  assert.match(body, /example.org\/other/);
  assert.equal(body.split("\r\n").length, 2);
  calls.length = 0;
  await retry.click();
  await stop.waitFor({ state: "hidden" });
  assert.equal(calls.length, 4);
  assert.ok(!calls.some(({ target }) => target.endsWith("?x=2")));
  assert.equal(await rows.count(), 6);

  await check("example.org/limit\nexample.org/ok\nexample.org/skip");
  await stop.waitFor({ state: "hidden" });
  assert.match(await rows.first().innerText(), /Лимит проверок Маякну/);
  assert.match(await rows.last().innerText(), /из-за лимита/);
  assert.ok(await retry.isDisabled());
  await page.waitForSelector("#batch-retry:enabled");

  await check("example.org/ok\nexample.org/hang");
  await rows.first().getByText("200").waitFor();
  await stop.click();
  assert.match(await rows.first().innerText(), /200/);
  assert.match(await rows.last().innerText(), /Остановлено/);
  assert.ok(await input.isEditable());

  await check("example.org/hang");
  await page.locator('article a[href="/tools/redirects/"]').click();
  await page.waitForURL("**/tools/redirects/");
  assert.deepEqual(errors, []);
  console.log("Batch validation, concurrency, retry, filters, privacy, CSV and cancellation passed");
} finally {
  await browser.close();
}
