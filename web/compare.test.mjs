import { createGoalPage, recordedGoals } from "./test-site.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const examples = JSON.parse(await readFile("../contracts/openapi.json", "utf8"))
  .paths["/api/v1/check"].post.responses["200"].content["application/json"].examples;
const responses = {
  availability: { ...examples.missing.value, kind: "availability" },
  ssl: examples.expired.value,
  dns: examples.dns.value,
  "robots-txt": examples.robots.value,
  sitemap: examples.sitemap.value,
  whois: examples.whois.value,
  speed: structuredClone(examples.speed.value),
};
const browser = await chromium.launch();
try {
  const page = await createGoalPage(browser);
  await page.setViewportSize({ width: 320, height: 720 });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const calls = [];
  await page.route("**/api/v1/check", async (route) => {
    const { kind } = route.request().postDataJSON();
    calls.push(kind);
    if (!responses[kind])
      return route.fulfill({ status: 503, json: { code: "unavailable" } });
    return route.fulfill({ json: responses[kind] });
  });
  const url = "https://example.org/private-path?token=private-query#fragment";
  const run = async () => {
    await page.goto("/audit/#compare");
    assert.ok(await page.locator("#compare").isVisible());
    await page.fill("#target", url);
    await page.click("form button");
    await page.waitForSelector(".snapshot:not([hidden])");
  };
  responses.speed.seo.description = "private-description";
  await run();
  assert.equal(calls.length, 7);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Сохранить снимок" }).click();
  const file = await download;
  const raw = await readFile(await file.path(), "utf8");
  assert.doesNotMatch(raw, /private-|fragment|example\.org|requestId/);
  assert.ok((await recordedGoals(page)).includes("audit_snapshot_save"));
  await page.locator("summary.audit-check strong").filter({hasText: "DNS"}).click();
  await page.getByRole("link", { name: "Проверить почту домена" }).click();
  await page.waitForURL("**/tools/email/");
  assert.equal(await page.inputValue("#target"), "example.org");
  const saved = JSON.parse(raw);
  assert.equal(saved.values.status, 404);
  assert.equal(saved.values.noindex, false);
  responses.availability = { ...examples.direct.value, kind: "availability" };
  responses.speed.durationMs += 380;
  Object.assign(responses.speed.seo, { h1: "", h1Count: 0, robots: ["noindex"], canonical: "https://other.example.org/" });
  await run();
  const load = (text) => page.locator('.snapshot input[type="file"]').setInputFiles({
    name: "audit.json", mimeType: "application/json", buffer: Buffer.from(text),
  });
  for (const [invalid, reason] of [
    ["{", "прочитать"],
    [" ".repeat(16385), "слишком большой"],
    [JSON.stringify({ ...saved, version: 2 }), "версии 1"],
    [JSON.stringify({ ...saved, page: "0".repeat(64) }), "другой страницы"],
    [JSON.stringify({ ...saved, values: { ...saved.values, h1: "<img>" } }), "версии 1"],
  ]) {
    await load(invalid);
    await page.locator(".snapshot-error").filter({ hasText: reason }).waitFor();
  }
  await load(raw);
  const diff = page.locator(".comparison");
  await diff.waitFor();
  assert.equal(calls.length, 14);
  const text = await diff.innerText();
  assert.match(text, /Новые замечания[\s\S]*noindex[\s\S]*Первый H1/);
  assert.match(text, /Исправлено[\s\S]*404 → 200/);
  assert.match(text, /Переходы · 1 → 0/);
  assert.match(text, /Canonical · Значение изменилось/);
  assert.match(text, /\+380 мс/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  const speed = responses.speed;
  responses.speed = null;
  await page.locator("summary.audit-check").filter({ hasText: "SEO и HTML" }).click();
  await page.getByRole("button", { name: "Повторить проверку «SEO и HTML»" }).click();
  await diff.getByText(/Недостаточно данных.*Первый H1/).waitFor();
  assert.doesNotMatch(await diff.innerText(), /Значение исчезло/);
  responses.speed = speed;
  await page.getByRole("button", { name: "Повторить проверку «Скорость»" }).click();
  await diff.getByText(/Первый H1 · Значение исчезло/).waitFor();
  assert.deepEqual(calls.slice(14), ["speed", "speed"]);
  await page.getByRole("button", { name: "Убрать сравнение" }).click();
  assert.equal(await diff.count(), 0);
  const goals = await recordedGoals(page);
  assert.ok(goals.includes("audit_snapshot_compare"), "audit_snapshot_compare");
  const links = page.getByRole("link", { name: "Найти битые ссылки" });
  if (!await links.isVisible())
    await page.locator("summary.audit-check").filter({ hasText: "SEO и HTML" }).click();
  await links.click();
  await page.waitForURL("**/tools/broken-links/");
  assert.equal(await page.inputValue("#target"), url.split("#")[0]);
  assert.deepEqual(errors, []);
  console.log("Audit snapshot privacy, validation, comparison and retries passed");
} finally {
  await browser.close();
}
