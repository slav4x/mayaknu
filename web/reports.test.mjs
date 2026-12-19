import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const examples = JSON.parse(readFileSync("../contracts/openapi.json", "utf8"))
  .paths["/api/v1/check"].post.responses["200"].content["application/json"]
  .examples;
const expected = {
  dns: "Домен разрешается",
  direct: "Страница доступна",
  missing: "Страница не найдена",
  cycle: "Цикл",
  partial: "вовремя",
  expired: "истёк",
};
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: "http://127.0.0.1:4321" });
  await page.route(
    "https://mc.yandex.ru/metrika/tag.js?id=115193251",
    (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" }),
  );
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() =>
    localStorage.setItem("mayaknu.cookieNotice.v1", "seen"),
  );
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
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  report = structuredClone(examples.dns.value);
  await page.goto("/tools/dns/");
  await page.fill("input", "https://example.org/private?marker=1");
  await page.click("form button");
  await page.getByText("Почта", { exact: true }).click();
  assert.equal(await page.locator(".dns-copy").count(), 2);
  await page.locator(".dns-copy").first().click();
  await page.waitForFunction(
    () => document.querySelector(".dns-copy").textContent === "✓",
  );
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    "v=spf1 mx -all",
  );
  await page.getByText("Скопировать", { exact: true }).click();
  await page.getByText("Скопировано", { exact: true }).waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /192\.0\.2\.10/,
  );
  report.stop = "partial";
  const mx = report.answers.find((a) => a.type === "MX");
  mx.status = "timeout";
  mx.records = [];
  await page.click("form button");
  await page.getByText("Получена часть DNS-записей").waitFor();
  assert.equal(await page.locator(".metric strong").nth(2).innerText(), "—");
  report.stop = "complete";
  for (const a of report.answers) {
    a.status = "nxdomain";
    a.records = [];
  }
  await page.click("form button");
  await page.getByText("Доменное имя не найдено", { exact: true }).waitFor();
  assert.equal(await page.locator(".dns-copy").count(), 0);
  await page.goto("/tools/ssl/");
  await page.fill("input", "example.org");
  report = structuredClone(examples.expired.value);
  report.verdict = "valid";
  const cert = report.certificate;
  cert.period = "current";
  cert.names = Array.from(
    { length: 50 },
    (_, i) => "test" + i + ".example.org",
  );
  cert.truncated = true;
  for (const [seconds, text] of [
    [14 * 86400, "14 дн."],
    [86400, "1 дн."],
    [3600, "1 ч."],
    [3599, "59 мин."],
    [20, "меньше минуты"],
  ]) {
    cert.notAfter = new Date(
      Date.parse(report.checkedAt) + seconds * 1000,
    ).toISOString();
    await page.click("form button");
    await page.getByText("Скоро истекает · " + text, { exact: true }).waitFor();
  }
  await page.getByText("Скопировать", { exact: true }).click();
  await page.getByText("Скопировано", { exact: true }).waitFor();
  assert.ok(
    (await page.evaluate(() => navigator.clipboard.readText())).includes(
      cert.names.at(-1),
    ),
  );
  await page.goto("/tools/http-status/");
  report = structuredClone(examples.missing.value);
  for (const status of [404, 410]) {
    report.steps.at(-1).status = status;
    await page.fill("input", "example.org/path");
    await page.click("form button");
    const next = page.waitForRequest("**/api/v1/check");
    await page.getByRole("button", { name: /Проверить главную/ }).click();
    assert.equal((await next).postDataJSON().target, "https://example.org/");
    await page.waitForSelector("#result h2");
  }
  report.steps.at(-1).status = 429;
  await page.click("form button");
  await page.waitForSelector("#result h2");
  assert.match(await page.innerText("#result h2"), /Сайт ограничил/);
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({
      status: 429,
      headers: { "Retry-After": "37" },
      json: { code: "rate_limited" },
    }),
  );
  await page.click("form button");
  await page.getByText(/через 37 с/).waitFor();
  const plain = await browser.newPage({
    baseURL: "http://127.0.0.1:4321",
    javaScriptEnabled: false,
    viewport: { width: 320, height: 680 },
  });
  await plain.goto("/");
  assert.ok(await plain.locator("nav a").first().isVisible());
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
