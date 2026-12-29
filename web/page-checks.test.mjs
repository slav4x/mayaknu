import { createGoalPage, recordedGoals } from "./test-site.mjs";
import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const examples = JSON.parse(await readFile("../contracts/openapi.json", "utf8"))
  .paths["/api/v1/check"].post.responses["200"].content["application/json"]
  .examples;
for (const [engine, width] of [
  [chromium, 1280],
  [webkit, 320],
]) {
  const browser = await engine.launch();
  try {
    const page = await createGoalPage(browser);
    await page.setViewportSize({ width, height: 720 });
    page.setDefaultTimeout(4500);
    const calls = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().includes("example.org")) errors.push(r.url());
    });
    const preview = await page.evaluate(() =>
      document.createElement("canvas").toDataURL("image/jpeg"),
    );
    const speed = structuredClone(examples.speed.value);
    speed.seo.xRobotsTag = [
      "Yandex: max-image-preview: none",
      "Googlebot: noindex",
    ];
    speed.seo.headings.push({ level: 3, text: "Раздел" });
    speed.seo.headingCount++;
    speed.headers = [
      { name: "Cache-Control", value: "private, no-cache, max-age=0" },
    ];
    let reject = false;
    await page.route("**/api/v1/check", (route) => {
      const body = route.request().postDataJSON();
      calls.push(body);
      if (body.kind === "robots-txt")
        return route.fulfill({ json: examples.robots.value });
      if (reject)
        return route.fulfill({
          status: 429,
          headers: { "Retry-After": "9" },
          json: { code: "rate_limited" },
        });
      return route.fulfill({
        json: body.preview ? { ...speed, preview } : speed,
      });
    });
    const report = page.locator("#result");
    for (const [kind, match] of [
      ["schema", /WebPage/],
      ["meta-tags", /пропуск уровня/],
      ["open-graph", /Пример страницы/],
      ["headers", /no-cache требует/],
      ["bot-access", /Запрещён/],
    ]) {
      calls.length = 0;
      await page.goto("/tools/" + kind + "/");
      await page.fill("#target", "example.org/path#private");
      await page.click("form button");
      await report.locator("h2").waitFor();
      const text = await report.innerText();
      assert.match(text, match);
      assert.equal(calls.length, kind === "bot-access" ? 2 : 1);
      assert.equal(
        calls.find((c) => c.kind === "speed").seo,
        kind === "headers" ? undefined : true,
      );
      assert.ok(calls.every((c) => c.target === "example.org/path"));
      const guide = {
        schema: "proverka-mikrorazmetki",
        "meta-tags": "zagolovki-h1-h6",
        "open-graph": "net-prevyu-ssylki",
        headers: "cache-control",
        "bot-access": "robots-txt-user-agent-allow-disallow",
      }[kind];
      assert.equal(
        await report.locator(".reading").getAttribute("href"),
        "/blog/" + guide + "/",
      );
      const prefix = kind.replaceAll("-", "_");
      assert.deepEqual(await recordedGoals(page), [
        "check_start",
        prefix + "_start",
        "check_result",
        prefix + "_result",
      ]);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        kind,
      );
      if (kind === "schema") {
        speed.seo.jsonLdErrors = 1;
        await report.getByText("Повторить").click();
        await report.locator('a[href="/blog/oshibki-json-ld/"]').waitFor();
        speed.seo.jsonLdErrors = 0;
      }
      if (kind === "open-graph") {
        await report.locator(".share-cover button").click();
        await report.locator("img").evaluate((img) => img.decode());
        assert.deepEqual(calls.at(-1), {
          target: speed.seo.ogImage,
          kind: "speed",
          preview: true,
        });
      }
      if (kind === "headers") {
        speed.headers[0].value = "no-store, max-age=100";
        speed.steps.at(-1).status = 404;
        speed.stop = "http_status";
        await report.getByText("Повторить").click();
        await report.getByText(/no-store запрещает/).waitFor();
        assert.match(await report.innerText(), /HTTP 404/);
        assert.equal(await report.getAttribute("data-tone"), "warn");
        speed.steps.at(-1).status = 200;
        speed.stop = "complete";
      }
      if (kind === "bot-access") {
        assert.equal(text.match(/Есть noindex/g)?.length, 1);
        assert.match(text, /Не обнаружен/);
        examples.robots.value.decisions[0].access = "allowed";
        await report.getByText("Повторить").click();
        await report.locator('a[href="/blog/noindex-x-robots-tag/"]').waitFor();
        examples.robots.value.decisions[0].access = "disallowed";
      }
    }
    reject = true;
    await report.getByText("Повторить").click();
    await report.getByText(/Лимит проверок/).waitFor();
    assert.match(await report.innerText(), /YandexBot/);
    await report.locator('a[href="/tools/schema/"]').click();
    await page.waitForURL("**/tools/schema/");
    await page.waitForFunction(
      () => document.querySelector("#target")?.value === "example.org/path",
    );
    await page.click("form button");
    await report.getByText(/Лимит проверок/).waitFor();
    assert.equal((await recordedGoals(page)).at(-1), "check_error");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
console.log("Page reports, partial failures, preview and goals passed");
