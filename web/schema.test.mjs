import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: "http://127.0.0.1:4321",
    javaScriptEnabled: false,
  });
  const xml = await (await page.request.get("/sitemap.xml")).text();
  const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.equal(urls.length, 8);
  let count = 0;
  for (const url of urls) {
    const { pathname } = new URL(url);
    assert.equal((await page.goto(pathname)).status(), 200);
    const raw = await page
      .locator('script[type="application/ld+json"]')
      .textContent();
    const doc = JSON.parse(raw);
    assert.equal(doc["@context"], "https://schema.org");
    const nodes = doc["@graph"];
    assert.equal(new Set(nodes.map((n) => n["@id"])).size, nodes.length);
    const byType = (type) => nodes.find((n) => n["@type"] === type);
    const h1 = await page.locator("h1").textContent();
    const current = nodes.find((n) => n["@id"] === url + "#page");
    assert.equal(current.name, h1);
    assert.equal(
      current.url,
      await page.locator('[rel="canonical"]').getAttribute("href"),
    );
    assert.equal(byType("WebSite").name, "Маякну");
    const main = nodes.find((n) => n["@id"] === current.mainEntity["@id"]);
    assert.equal(main.url, url);
    assert.equal(main.name, h1);
    assert.equal(await page.locator('[property="og:locale"]').count(), 1);
    if (pathname !== "/") {
      const trail = byType("BreadcrumbList").itemListElement;
      assert.deepEqual(
        trail.map((x) => x.name),
        await page.locator(".crumb a,.crumb span").allTextContents(),
      );
      assert.equal(trail.at(-1).item, url);
      trail.forEach((x, i) => {
        assert.equal(x.position, i + 1);
        assert(urls.includes(x.item));
      });
    }
    if (pathname === "/blog/") {
      assert.deepEqual(
        main.blogPost.map((n) => n.url),
        await page
          .locator(".story")
          .evaluateAll((els) =>
            els.map(
              (el) =>
                new URL(
                  el.pathname,
                  document.querySelector("[rel=canonical]").href,
                ).href,
            ),
          ),
      );
    } else if (pathname.startsWith("/blog/")) {
      assert.equal(main["@type"], "BlogPosting");
      assert.equal(main.headline, h1);
    } else {
      assert.equal(main["@type"], "WebApplication");
      assert.equal(main.offers.price, 0);
      const visible = await page.locator("#faq").evaluate((el) => {
        const result = [];
        for (
          let n = el.nextElementSibling;
          n && n.tagName !== "H2";
          n = n.nextElementSibling
        ) {
          if (n.tagName === "H3") result.push([n.textContent, ""]);
          else result.at(-1)[1] += n.outerHTML;
        }
        return result;
      });
      const faq = byType("FAQPage").mainEntity;
      assert.deepEqual(
        faq.map((q) => [q.name, q.acceptedAnswer.text.replaceAll("\n", "")]),
        visible,
      );
      count += faq.length;
    }
    console.log(pathname, main["@type"]);
  }
  assert.equal(count, 12);
  await page.goto("/gone/");
  assert.equal(
    await page.locator('script[type="application/ld+json"]').count(),
    0,
  );
} finally {
  await browser.close();
}
