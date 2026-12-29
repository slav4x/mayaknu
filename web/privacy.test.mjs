import { assertContract } from "./contract.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const baseURL = "http://127.0.0.1:4321";
const localhost = "http://localhost:4321";
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  await page.route("https://mc.yandex.ru/**", (route) => route.abort());
  const thirdParty = new Set(),
    responses = [];
  page.on("request", (req) => {
    const origin = new URL(req.url()).origin;
    if (origin !== baseURL && origin !== localhost) thirdParty.add(origin);
  });
  const collectCookie = (resp) => responses.push(resp.headerValue("set-cookie"));
  page.on("response", collectCookie);
  const xml = await (await page.request.get("/sitemap.xml")).text();
  const paths = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(
    (m) => new URL(m[1]).pathname,
  );
  assert.equal(paths.length, 100);
  const marker = "test-check-576";
  const newChecks = process.argv.includes("--page-checks");
  const selected = paths.filter(path =>
    /^\/tools\/(schema|meta-tags|open-graph|headers|bot-access)\/$/.test(path) === newChecks
  );
  assert.equal(selected.length, newChecks ? 5 : 95);
  for (const path of selected) {
    await page.goto(path);
    if (path === "/contacts/") {
      assert.equal(
        await page.locator('a[href="mailto:support@mayaknu.ru"]').count(),
        1,
      );
      assert.equal(await page.locator('a[href*="github.com"]').count(), 0);
    }
    if (path !== "/tools/robots-editor/" && await page.locator("form").count()) {
      const hostOnly = ["/tools/email/", "/tools/ssl/", "/tools/dns/", "/tools/whois/"].includes(path);
      const target = "https://example.com/?test=" + marker;
      await page.fill("#target", target + "#private-fragment");
      const reports = [];
      const capture = (r) => {
        if (r.url() === baseURL + "/api/v1/check") reports.push(r);
      };
      page.on("response", capture);
      await page.click("form button");
      await page.waitForSelector("form button:enabled", { timeout: 75000 });
      page.off("response", capture);
      assert.equal(reports.length, path === "/audit/" ? 7 : path === "/tools/bot-access/" ? 2 : 1);
      for (const res of reports) {
        assert.equal(res.status(), 200);
        const body = res.request().postDataJSON();
        const expected = path === "/audit/"
          ? ["ssl", "dns", "whois"].includes(body.kind) ? "example.com"
            : body.kind === "sitemap" ? "https://example.com" : target
          : hostOnly ? "example.com" : target;
        assert.equal(body.target, expected);
        if (path === "/tools/broken-links/") assert.equal(body.links, true);
        if (path === "/tools/email/") assert.equal(body.kind, "email");
        assertContract(res.status(), await res.json());
        assert.equal(await res.request().headerValue("cookie"), null);
        assert.equal((await res.text()).includes(marker), false);
      }
      await page.waitForSelector("#result h2");
      assert.equal((await page.innerHTML("#result")).includes(marker), false);
      if (path === "/") {
        await page.click('.actions a[href="/tools/ssl/"]');
        await page.waitForURL("**/tools/ssl/");
        await page.waitForFunction(
          () => document.querySelector("#target")?.value === "example.com",
        );
      }
    }
    assert.equal(await page.isVisible("#analytics"), false, path);
    assert.equal(await page.evaluate(() => typeof window.ym), "undefined", path);
    const state = await page.evaluate(async () => ({
      storage: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      values: Object.values(sessionStorage),
      db: await indexedDB.databases(),
      caches: await caches.keys(),
      workers: (await navigator.serviceWorker.getRegistrations()).length,
    }));
    assert(state.session.every((k) => k.startsWith("astro:scroll-positions:")));
    assert(!JSON.stringify(state.values).includes(marker));
    assert.equal(
      state.storage.length +
        state.db.length +
        state.caches.length +
        state.workers,
      0,
    );
  }
  await page.goto(localhost + "/");
  assert.equal(await page.evaluate(() => typeof window.ym), "undefined");
  assert.equal(await page.isVisible("#analytics"), false);
  await page.evaluate(() => {
    window.calls = [];
    window.ym = (...args) => window.calls.push(args);
  });
  await page.locator('header a[href="/audit/"]').click();
  await page.waitForURL(localhost + "/audit/");
  await page.locator(".audit-example img").evaluate((image) => image.decode());
  page.off("response", collectCookie);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  assert.equal((await ctx.cookies()).length, 0);
  assert((await Promise.all(responses)).every((h) => h === null));
  assert.deepEqual([...thirdParty], []);
  console.log("Privacy checks passed on", selected.length, "pages");
} finally {
  await browser.close();
}
