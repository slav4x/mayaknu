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
  await page.waitForFunction(() => window.calls?.length === 2);
  assert.equal(await page.locator("#cookies").count(), 0);
  assert.equal(await page.locator("#analytics a").getAttribute("href"), "/privacy/");
  assert.deepEqual(await page.locator("#analytics button").allTextContents(), ["Хорошо"]);
  await page.click("#analytics button");
  assert.equal(await page.isVisible("#analytics"), false);
  assert.equal(
    await page
      .locator(
        "form.ym-hide-content input.ym-disable-keys, #result.ym-hide-content",
      )
      .count(),
    2,
  );
  await page.locator("#tools-menu summary").click();
  await page.locator('header a[href="/tools/ssl/"]').click();
  await page.waitForFunction(() => window.calls?.length === 4);
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(
    calls.map((c) => c[1]),
    ["init", "hit", "reachGoal", "hit"],
  );
  assert.ok(calls.every((c) => c[0] === 115193251));
  assert.ok(calls[0][2].webvisor && calls[0][2].defer);
  assert.deepEqual(calls[2].slice(2), [
    "tool_switch",
    { page_id: "home", kind: "ssl" },
  ]);
  assert.equal(calls[3][2], baseURL + "/tools/ssl/");
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({ status: 503, json: { code: "unavailable" } }),
  );
  await page.fill("#target", "marker.example.org");
  await page.click("form button");
  await page.waitForFunction(() => window.calls.length === 7);
  const events = await page.evaluate(() => window.calls);
  assert.deepEqual(
    events.slice(4).map((c) => c[2]),
    ["check_start", "ssl_start", "check_error"],
  );
  assert.ok(!JSON.stringify(events).includes("marker"));
  const examples = JSON.parse(readFileSync("../contracts/openapi.json")).paths[
    "/api/v1/check"
  ].post.responses[200].content["application/json"].examples;
  const direct = examples.direct.value;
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
    "availability_start",
    "check_result",
    "availability_result",
    "check_retry",
    "check_start",
    "availability_start",
    "check_result",
    "availability_result",
  ]);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw Error("denied");
        },
      },
      configurable: true,
    }),
  );
  const copy = page.getByRole("button", { name: "Скопировать", exact: true });
  await copy.click();
  const manual = page.getByRole("textbox", {
    name: "Текст отчёта для ручного копирования",
  });
  await manual.waitFor();
  await copy.click();
  await page.waitForFunction(
    () => document.activeElement?.tagName === "TEXTAREA",
  );
  assert.equal(await page.locator("#result textarea").count(), 1);
  assert.ok(
    await manual.evaluate(
      (field) =>
        field.readOnly &&
        field.selectionStart === 0 &&
        field.selectionEnd === field.value.length,
    ),
  );
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => {} },
    }),
  );
  await copy.click();
  await page.getByText("Скопировано", { exact: true }).waitFor();
  assert.equal(await manual.count(), 0);
  for (const host of [
    "http://www.EXAMPLE.org./path?a=marker",
    "marker.example.net",
    "marker.example.net/other",
  ]) {
    await page.fill("#target", host);
    await page.click("form button");
    await page.waitForSelector("#result h2");
  }
  await page.locator('.actions a[href="/tools/ssl/"]').click();
  await page.waitForURL("**/tools/ssl/");
  const extra = await page.evaluate(
    (offset) => window.calls.filter((c) => c[1] === "reachGoal").slice(offset),
    goals.length,
  );
  assert.deepEqual(
    extra.map((c) => c[2]),
    [
      "result_copy",
      "check_start",
      "availability_start",
      "check_result",
      "availability_result",
      "check_start",
      "availability_start",
      "new_domain_check",
      "check_result",
      "availability_result",
      "check_start",
      "availability_start",
      "check_result",
      "availability_result",
      "tool_switch",
    ],
  );
  assert.ok(!JSON.stringify(extra).includes("marker"));
  assert.deepEqual(extra[7][3], { page_id: "home", kind: "availability" });
  const speed404 = {
    ...examples.missing.value,
    kind: "speed",
    stop: "http_status",
    transfer: null,
  };
  const robotsError = {
    ...examples.robots.value,
    httpStatus: 503,
    stop: "robots_http_error",
    decisions: examples.robots.value.decisions.map(({ agent }) => ({
      agent, access: "unknown", reason: "unavailable", group: "", rule: null,
    })),
  };
  const cases = [
    ["/tools/dns/", "dns", examples.dns.value],
    ["/tools/robots-txt/", "robots_txt", examples.robots.value],
    ["/tools/sitemap/", "sitemap", examples.sitemap.value],
    ["/tools/whois/", "whois", examples.whois.value],
    ["/tools/speed/", "speed", examples.speed.value],
    ["/tools/ssl/", "ssl", examples.expired.value],
    ["/tools/http-status/", "http_status", examples.missing.value],
    ["/tools/redirects/", "redirects", { ...direct, kind: "redirects" }],
    ["/tools/redirects/", "redirects", examples.cycle.value, "partial"],
    ["/tools/http-status/", "http_status", examples.partial.value, "partial"],
    ["/tools/http-status/", "http_status", { ...examples.partial.value, steps: [] }, "error"],
    ["/tools/speed/", "speed", speed404, "partial"],
    ["/tools/robots-txt/", "robots_txt", robotsError, "partial"],
    ["/tools/robots-txt/", "robots_txt", { ...robotsError, httpStatus: null, stop: "timeout" }, "error"],
    ["/tools/dns/", "dns", {
      ...examples.dns.value,
      stop: "partial",
      answers: examples.dns.value.answers.map((a) =>
        a.type === "MX" ? { ...a, status: "timeout", records: [] } : a),
    }, "partial"],
    ["/tools/sitemap/", "sitemap", {
      ...examples.sitemap.value,
      stop: "sitemap_unavailable",
      maps: [{ ...examples.sitemap.value.maps[0], httpStatus: null, issue: "timeout", format: "", entries: 0 }],
    }, "partial"],
  ];
  for (const [path, prefix, report, outcome = "complete"] of cases) {
    await page.route(
      "**/api/v1/check",
      (route) => route.fulfill({ json: report }),
      { times: 1 },
    );
    await page.goto(path);
    await page.waitForFunction(() => window.calls?.length === 2);
    await page.fill("#target", "marker.example.org");
    await page.click("form button");
    await page.waitForSelector("#result h2");
    const calls = await page.evaluate(() => window.calls.slice(2));
    assert.deepEqual(
      calls.map((c) => c[2]),
      [
        "check_start",
        prefix + "_start",
        ...(outcome === "error" ? ["check_error"] : ["check_result", prefix + "_result"]),
      ],
    );
    for (const call of calls.slice(2)) assert.equal(call[3].outcome, outcome);
    assert.ok(!JSON.stringify(calls).includes("marker"));
  }
  await page.goto("/");
  await page.waitForFunction(() => window.calls?.length === 2);
  const target = "https://marker.example.org/path?key=marker";
  await page.fill("#target", target);
  await page.click("form button");
  await page.locator('.actions a[href="/audit/"]').click();
  await page.waitForURL("**/audit/");
  await page.waitForFunction((value) => document.querySelector("#target")?.value === value, target);
  const switches = await page.evaluate(() => window.calls.filter((c) => c[2] === "tool_switch"));
  assert.deepEqual(switches.map((c) => c[3]), [{ page_id: "home", kind: "audit" }]);
  const audit = {
    availability: direct,
    ssl: examples.expired.value,
    dns: examples.dns.value,
    "robots-txt": examples.robots.value,
    sitemap: examples.sitemap.value,
    whois: examples.whois.value,
    speed: examples.speed.value,
  };
  const audit404 = {
    ...audit,
    availability: { ...examples.missing.value, kind: "availability" },
    speed: speed404,
  };
  for (const [reports, outcome] of [[audit404, "partial"], [audit, "complete"], [null, "error"]]) {
    await page.unroute("**/api/v1/check");
    const kinds = [];
    await page.route("**/api/v1/check", (route) => {
      const { kind } = route.request().postDataJSON();
      kinds.push(kind);
      return route.fulfill(reports
        ? { json: reports[kind] }
        : { status: 503, json: { code: "unavailable" } });
    });
    const offset = await page.evaluate(() => window.calls.length);
    await page.click("form button");
    await page.waitForSelector("form button:enabled");
    assert.deepEqual(kinds.sort(), Object.keys(audit).sort());
    const events = await page.evaluate((start) => window.calls.slice(start), offset);
    const params = { page_id: "audit", kind: "audit" };
    const result = { ...params, outcome };
    assert.deepEqual(events.map((c) => c.slice(2)), [
      ["check_start", params],
      ["audit_start", params],
      ...(outcome === "error"
        ? [["check_error", result]]
        : [["check_result", result], ["audit_result", result]]),
    ]);
  }
  assert.ok(!JSON.stringify(await page.evaluate(() => window.calls)).includes("marker"));
  await page.goto("/blog/tehnicheskiy-audit-sayta/");
  await page.waitForFunction(() => window.calls?.length === 2);
  await page.locator('article a[href="/audit/"]').first().click();
  await page.waitForURL("**/audit/");
  await page.waitForFunction(() => window.calls.at(-1)?.[1] === "hit" && window.calls.length > 2);
  const articleGoals = await page.evaluate(() =>
    window.calls.filter((c) => c[1] === "reachGoal").map((c) => c.slice(2)),
  );
  assert.deepEqual(articleGoals, [
    ["article_tool_click", { page_id: "article", kind: "audit" }],
  ]);
  assert.equal(await page.isVisible("#analytics"), false);
  assert.equal(external.length, 4 + cases.length);
  const old = await ctx.newPage();
  await old.addInitScript(() => localStorage.setItem("mayaknu.analytics.v1", "no"));
  await old.goto("/");
  await old.waitForLoadState("networkidle");
  assert.equal(await old.evaluate(() => typeof window.ym), "undefined");
  assert.equal(external.length, 4 + cases.length);
  console.log("Automatic analytics, notice, SPA hits and previous opt-out passed");
} finally {
  await browser.close();
}
