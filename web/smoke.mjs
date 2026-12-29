import { assertContract } from "./contract.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: "http://127.0.0.1:4321",
    deviceScaleFactor: 2,
    viewport: { width: 1366, height: 840 },
  });
  await page.route("https://mc.yandex.ru/metrika/tag.js?id=115193251", (route) =>
    route.fulfill({ contentType: "application/javascript", body: "" }),
  );
  for (const [status, body, type] of [
    [400, "{}", "application/json"],
    [
      403,
      JSON.stringify({ kind: "ssl", target: "mayaknu.ru" }),
      "application/json",
    ],
    [413, "x".repeat(8193), "application/json"],
    [415, "{}", "text/plain"],
  ]) {
    const res = await page.request.post("/api/v1/check", {
      headers: { "Content-Type": type },
      data: body,
    });
    assert.equal(res.status(), status);
    assertContract(status, await res.json());
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  page.setDefaultTimeout(18000);
  await page.goto("/");
  await page.waitForTimeout(500);
  const nav = page.getByRole("navigation", { name: "Основная навигация", includeHidden: true });
  const tools = nav.locator("#tools-menu");
  const summary = tools.locator("summary");
  assert.deepEqual(await nav.locator(":scope > a").allTextContents(), [
    "Доступность сайта", "Аудит сайта", "Блог", "Как работает",
  ]);
  assert.deepEqual(await tools.locator("a").allTextContents(), [
    "Все инструменты", "Проверка кода ответа", "Проверка редиректов", "Проверка SSL-сертификата",
    "Проверка DNS-записей", "Проверка robots.txt", "Проверка Sitemap", "Проверка WHOIS",
    "Проверка скорости сайта", "Проверка микроразметки", "Проверка метатегов и H1–H6",
    "Проверка Open Graph", "Проверка HTTP-заголовков", "Доступ для роботов", "Редактор robots.txt",
    "Проверка почты домена", "Проверка битых ссылок", "Массовая проверка",
  ]);
  const lastTool = tools.getByRole("link", { name: "Массовая проверка", exact: true });
  const sslTool = tools.getByRole("link", { name: "Проверка SSL-сертификата", exact: true });
  const dropdown = tools.locator("ul");
  const sslLineCount = () => sslTool.evaluate((link) => {
    const text = document.createRange();
    text.selectNodeContents(link);
    return text.getClientRects().length;
  });
  await summary.press("Enter");
  assert.ok(await lastTool.isVisible());
  await page.keyboard.press("Escape");
  assert.equal(await tools.getAttribute("open"), null);
  assert.ok(await summary.evaluate((node) => node === document.activeElement));
  await summary.click();
  await page.locator("h1").click();
  assert.equal(await tools.getAttribute("open"), null);
  await summary.hover();
  assert.ok(await lastTool.isVisible());
  assert.equal(await sslLineCount(), 1);
  assert.equal(await dropdown.evaluate((node) => getComputedStyle(node).animationName), "tools-dropdown-enter");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await dropdown.evaluate((node) => getComputedStyle(node).animationName), "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const toggleBox = await summary.boundingBox();
  const dropdownBox = await dropdown.boundingBox();
  await page.mouse.move(toggleBox.x + toggleBox.width / 2, (toggleBox.y + toggleBox.height + dropdownBox.y) / 2);
  assert.ok(await lastTool.isVisible());
  await lastTool.hover();
  assert.ok(await lastTool.isVisible());
  assert.equal(await lastTool.evaluate((link) => getComputedStyle(link.parentElement).marginBottom), "0px");
  await page.locator("h1").hover();
  assert.equal(await tools.getAttribute("open"), null);
  await page.setViewportSize({ width: 641, height: 780 });
  assert.ok(await nav.isVisible());
  await summary.hover();
  assert.equal(await sslLineCount(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 641);
  await page.locator("header img").hover();
  await page.setViewportSize({ width: 320, height: 780 });
  const menu = page.getByRole("button", { name: "Меню" });
  assert.equal(await nav.isVisible(), false);
  await menu.click();
  await summary.click();
  assert.equal(await sslLineCount(), 1);
  await page.keyboard.press("Escape");
  assert.ok(await nav.isVisible());
  assert.equal(await tools.getAttribute("open"), null);
  await page.keyboard.press("Escape");
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  assert.ok(await menu.evaluate((node) => node === document.activeElement));
  await menu.click();
  await summary.click();
  await tools.getByRole("link", { name: "Проверка DNS-записей", exact: true }).click();
  await page.waitForURL("**/tools/dns/");
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  assert.equal(await tools.locator('[aria-current="page"]').getAttribute("href"), "/tools/dns/");
  await page.setViewportSize({ width: 1366, height: 840 });
  await page.goto("/");
  if (process.env.SHOTS)
    await page.screenshot({ path: "../.local/desktop.png" });
  for (const [path, target] of [
    ["/", "example.com"],
    ["/tools/http-status/", "http://example.com"],
    ["/tools/redirects/", "http://example.com"],
    ["/tools/ssl/", "example.com"],
    ["/tools/dns/", "example.org"],
    ["/tools/robots-txt/", "example.org/catalog"],
    ["/tools/sitemap/", "example.org"],
    ["/tools/whois/", "example.org"],
    ["/tools/speed/", "example.org"],
  ]) {
    await page.goto(path);
    if (path === "/") {
      await page.waitForSelector(".sky canvas[style]");
      assert.equal(await page.locator("#pause").count(), 0);
      assert.equal(await page.locator(".sky canvas").evaluateAll((layers) =>
        layers.length === 2 && layers.every((layer) =>
          layer.clientWidth === layer.parentElement.clientWidth &&
          layer.clientHeight === layer.parentElement.clientHeight
        )
      ), true);
    }
    await page.fill("#target", target);
    const response = page.waitForResponse("**/api/v1/check");
    await page.click("form button");
    const result = await response;
    const report = await result.json();
    assertContract(result.status(), report);
    assert.equal(result.status(), 200, path);
    if (path === "/tools/speed/") {
      assert.equal(report.stop, "complete");
      assert.ok(report.transfer.bytes > 0);
    }
    await page.waitForSelector("#result h2");
    console.log(path, await page.innerText("#result h2"));
    if (path === "/") {
      if (process.env.SHOTS)
        await page.screenshot({ path: "../.local/result.png" });
      await page.click('.actions a[href="/tools/ssl/"]');
      await page.waitForURL("**/tools/ssl/");
      await page.waitForFunction(
        () => document.querySelector("input")?.value === "example.com",
      );
    }
  }
  const xml = await (await page.request.get("/sitemap.xml")).text();
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(
    (m) => new URL(m[1]).pathname,
  );
  assert.equal(urls.length, 89);
  const storiesPerPage = new Map([
    ["/blog/", 10],
    ["/blog/page/2/", 10],
    ["/blog/page/3/", 10],
    ["/blog/page/4/", 10],
    ["/blog/page/5/", 10],
    ["/blog/page/6/", 9],
  ]);
  await page.setViewportSize({ width: 360, height: 780 });
  for (const path of urls) {
    assert.equal((await page.goto(path)).status(), 200);
    assert.equal(await page.locator("h1").count(), 1);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
        path,
      );
    }
    await page.setViewportSize({ width: 360, height: 780 });
    if (storiesPerPage.has(path)) {
      assert.equal(await page.locator(".story").count(), storiesPerPage.get(path));
      assert(await page.locator(".pagination").isVisible());
    }
    if (path === "/" && process.env.SHOTS)
      await page.screenshot({ path: "../.local/mobile.png" });
  }
  assert.equal((await page.goto("/gone/")).status(), 404);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
