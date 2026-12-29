import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";

for (const [engine, width] of [[chromium, 1366], [webkit, 320]]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ baseURL: "http://127.0.0.1:4321", viewport: { width, height: 720 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/tools/schema/");
    if (width <= 640) await page.locator("#menu").click();
    const menu = page.locator("#tools-menu");
    await menu.locator("summary").click();
    assert.equal(await menu.locator("a").count(), 7);
    assert.equal(await menu.locator('a[href="/tools/schema/"]').count(), 0);
    await menu.getByRole("link", { name: "Все инструменты" }).click();
    const search = page.getByRole("searchbox");
    const visible = page.locator(".directory .cards a:visible");
    await search.waitFor();
    assert.equal(await visible.count(), 20);
    for (const [term, path] of [
      ["ERR_CONNECTION_RESET", "/"], ["Microdata", "/tools/schema/"], ["ETag", "/tools/headers/"], ["DKIM", "/tools/email/"],
      ["письма в спаме", "/tools/email/"], ["битая ссылка", "/tools/broken-links/"], ["до и после", "/audit/#compare"],
    ]) {
      await search.fill(term);
      assert.equal(await visible.count(), 1, term);
      assert.equal(await visible.getAttribute("href"), path);
    }
    await page.getByRole("button", {name: "Домен и почта"}).click();
    assert.equal(await visible.count(), 0);
    await page.getByText("Сбросить поиск и фильтр").click();
    assert.equal(await visible.count(), 20);
    await page.getByRole("button", {name: "Ссылки и переезд"}).click();
    assert.equal(await visible.count(), 3);
    await visible.filter({hasText: "Битые ссылки"}).click();
    await page.waitForURL("**/tools/broken-links/");
    await page.locator('.crumb a[href="/tools/"]').click();
    await search.fill("сравнить");
    await visible.click();
    await page.waitForURL("**/audit/#compare");
    await page.locator("#compare").waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
console.log("Catalog search, filters, navigation and comparison link passed");
