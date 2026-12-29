import { chromium, webkit } from "playwright-core";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createGoalPage, recordedGoals } from "./test-site.mjs";

for (const [engine, width] of [[chromium, 1280], [webkit, 320]]) {
  const browser = await engine.launch();
  try {
    const page = await createGoalPage(browser);
    await page.setViewportSize({ width, height: 800 });
    page.setDefaultTimeout(5000);
    const errors = [];
    const traffic = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (r.url().includes("/api/") || r.url().includes("private-marker")) traffic.push(r.url());
    });
    await page.goto("/tools/robots-editor/");
    const source = page.locator("#target");
    const run = page.locator(".robots-run button");
    const out = page.locator("#result");
    const builder = page.getByRole("button", { name: "Создать файл" });
    await builder.waitFor();
    await source.fill("Disallow: /private-marker/\nUser-agent: *\nAllow: wrong\nSitemap: /map\nNoindex: /");
    await run.click();
    assert.match(await out.innerText(), /строка 1[\s\S]*строка 3[\s\S]*строка 4[\s\S]*строка 5/);
    assert.equal(await out.locator("button").count(), 0);
    assert.equal(await out.locator(".reading").getAttribute("href"), "/blog/noindex-x-robots-tag/");
    await source.fill("User-agent: *\nDisallow: /\nAllow: /\nAllow: /\n");
    assert.ok(await out.isHidden());
    await run.click();
    assert.equal(await out.locator(".reading").getAttribute("href"), "/blog/robots-txt-user-agent-allow-disallow/");
    assert.match(await out.innerText(), /весь сайт[\s\S]*Allow и Disallow[\s\S]*Повтор/);
    await source.fill("User-agent: *\nDisallow: /private-marker/ # note\nAllow: /public/\nUser-agent: Googlebot\nAllow: /");
    await run.click();
    assert.match(await out.innerText(), /Групп — 2 · Правил — 3/);
    await builder.click();
    await run.click();
    assert.equal(await out.locator("pre").textContent(), "User-agent: *\nAllow: /\n");
    await page.selectOption("#robots-agent", "YandexBot");
    await page.fill("#robots-deny", "private-marker");
    await run.click();
    assert.ok(await out.isHidden());
    await page.fill("#robots-deny", "/private-marker/\n/cart/");
    await page.fill("#robots-allow", "/private-marker/help/");
    await page.fill("#robots-map", "https://user:pass@example.org/map.xml");
    await run.click();
    assert.ok(await out.isHidden());
    await page.fill("#robots-map", "https://example.org/sitemap.xml");
    await run.click();
    const text = "User-agent: YandexBot\nDisallow: /private-marker/\nDisallow: /cart/\nAllow: /private-marker/help/\n\nSitemap: https://example.org/sitemap.xml\n";
    assert.equal(await out.locator("pre").textContent(), text);
    const [download] = await Promise.all([page.waitForEvent("download"), out.getByText("Скачать robots.txt").click()]);
    assert.equal(download.suggestedFilename(), "robots.txt");
    assert.equal(await readFile(await download.path(), "utf8"), text);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.locator(".robots-mode button").first().click();
    assert.match(await source.inputValue(), /Googlebot/);
    await source.fill("я".repeat(256001));
    await run.click();
    assert.match(await out.innerText(), /500 КиБ/);
    const goals = await recordedGoals(page);
    assert.ok(goals.includes("robots_editor_start"));
    assert.ok(goals.includes("robots_editor_result"));
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(window.ym.a)), /private-marker/);
    assert.deepEqual(traffic, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
console.log("Local robots.txt editing, rules, export, privacy and goals passed");
