import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: "http://127.0.0.1:4321",
    javaScriptEnabled: false,
  });
  const xml = await (await page.request.get("/sitemap.xml")).text();
  const entries = await page.evaluate((source) => {
    const sitemap = new DOMParser().parseFromString(source, "application/xml");
    return Array.from(sitemap.querySelectorAll("url"), (entry) => [
      entry.querySelector("loc").textContent,
      Array.from(entry.querySelectorAll("lastmod"), (date) => date.textContent),
    ]);
  }, xml);
  const urls = entries.map(([url]) => url);
  assert.equal(urls.length, 100);
  const auditArticle = "/blog/tehnicheskiy-audit-sayta/";
  const httpArticles = ["/blog/oshibka-403/", "/blog/oshibka-404/"];
  const december26 = [auditArticle, ...httpArticles];
  const guides = new Map([
    ["/blog/err-connection-timed-out/", "/"],
    ["/blog/err-connection-reset/", "/"],
    ["/blog/err-name-not-resolved/", "/tools/dns/"],
    ["/blog/err-ssl-version-or-cipher-mismatch/", "/tools/ssl/"],
    ["/blog/err-connection-refused/", "/"],
    ["/blog/ochistit-kesh-dns/", "/tools/dns/"],
    ["/blog/err-cert-authority-invalid/", "/tools/ssl/"],
    ["/blog/err-ssl-protocol-error/", "/tools/ssl/"],
    ["/blog/err-connection-closed/", "/"],
  ]);
  const pageGuides = new Map([
    ["net-prevyu-ssylki", "open-graph"],
    ["proverka-mikrorazmetki", "schema"],
    ["sayt-pokazyvaet-staruyu-versiyu", "headers"],
    ["kak-sozdat-robots-txt", "robots-editor"],
    ["zagolovki-h1-h6", "meta-tags"],
    ["proverka-http-zagolovkov", "headers"],
    ["noindex-x-robots-tag", "bot-access"],
    ["nastroyka-open-graph", "open-graph"],
    ["oshibki-json-ld", "schema"],
    ["cache-control", "headers"],
  ].map(([slug, tool]) => [`/blog/${slug}/`, `/tools/${tool}/`]));
  const refreshed = [
    "tehnicheskiy-audit-sayta", "proverka-sayta-posle-obnovleniya", "title-description-h1",
    "proverka-canonical", "kak-proverit-robots-txt", "robots-txt-user-agent-allow-disallow",
    "sitemap-v-robots-txt", "poiskovik-ne-obhodit-stranitsu", "kak-umenshit-ttfb", "kak-proverit-skorost-sayta",
  ].map(slug => `/blog/${slug}/`);
  const latestArticles = [
    "proverka-dkim", "kak-nayti-bitye-ssylki", "proverka-redirektov-posle-pereezda",
    "proverka-sayta-posle-obnovleniya", "title-description-h1", "proverka-canonical",
    "pisma-popadayut-v-spam", "massovaya-proverka-http-kodov",
  ].map(slug => `/blog/${slug}/`);
  const revised = [
    "mx-zapisi", "spf-dmarc", "txt-zapis", "oshibka-404", "err-too-many-redirects",
    "smena-hostinga", "www-bez-www", "tehnicheskiy-audit-sayta", "kak-proverit-sitemap-xml",
    "poiskovik-ne-obhodit-stranitsu",
  ].map(slug => `/blog/${slug}/`);
  const updatedArticles = [
    "/blog/smena-hostinga/", "/blog/www-bez-www/",
    "/blog/browser/", "/blog/https/", "/blog/obnovlenie-dns/",
    "/blog/site-ne-otkryvaetsya/", "/blog/dns-probe-finished-nxdomain/", "/blog/oshibka-500/",
  ];
  const reportArticles = [
    ...pageGuides.keys(), ...refreshed,
    ...latestArticles,
    ...revised,
    ...guides.keys(),
    ...december26,
    "/blog/oshibka-500/",
    "/blog/site-ne-otkryvaetsya/",
    "/blog/srok-deystviya-domena/",
    "/blog/android/",
  ];
  const speedArticles = [
    "/blog/kak-proverit-skorost-sayta/",
    "/blog/kak-umenshit-ttfb/",
    "/blog/sayt-dolgo-zagruzhaetsya/",
  ];
  const whoisArticles = [
    "/blog/kak-proverit-whois/",
    "/blog/srok-deystviya-domena/",
    "/blog/kak-uznat-registratora-domena/",
    "/blog/whois-domen-ne-nayden/",
  ];
  const sitemapArticles = [
    "/blog/kak-proverit-sitemap-xml/",
    "/blog/sitemap-ne-chitaetsya/",
    "/blog/indeks-sitemap/",
    "/blog/kak-otpravit-sitemap/",
  ];
  const robotsArticles = [
    "/blog/kak-proverit-robots-txt/",
    "/blog/robots-txt-user-agent-allow-disallow/",
    "/blog/poiskovik-ne-obhodit-stranitsu/",
    "/blog/sitemap-v-robots-txt/",
  ];
  const blogIndexPaths = ["/blog/", "/blog/page/2/", "/blog/page/3/", "/blog/page/4/", "/blog/page/5/", "/blog/page/6/", "/blog/page/7/"];
  const previews = new Set();
  const origin = new URL(urls[0]).origin;
  const [indexResponse, fullResponse] = await Promise.all([
    page.request.get("/llms.txt"),
    page.request.get("/llms-full.txt"),
  ]);
  for (const response of [indexResponse, fullResponse]) {
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-type"], /^text\/plain\b/);
  }
  const indexText = await indexResponse.text();
  const fullText = await fullResponse.text();
  assert.match(indexText, /^# Маякну\n\n> /);
  assert.ok(indexText.length < fullText.length);
  const indexLinks = [...indexText.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);
  assert.ok(indexLinks.includes(origin + "/llms-full.txt"));
  assert.ok(indexLinks.includes(origin + "/audit/"));
  assert.ok(indexLinks.includes(origin + "/tools/batch/"));
  for (const path of [...pageGuides.keys(), ...latestArticles, ...guides.keys(), ...december26]) assert.ok(indexLinks.includes(origin + path));
  for (const link of indexLinks) {
    assert.ok(urls.includes(link) || link === origin + "/llms-full.txt", link);
  }
  const fullPages = [...fullText.matchAll(/^## \[[^\n]+?\]\(([^)]+)\)$/gm)].map((match) => match[1]);
  const publicContent = urls.filter((url) => !/^\/blog\/(?:page\/\d+\/)?$/.test(new URL(url).pathname));
  assert.deepEqual(fullPages.sort(), publicContent.sort());
  assert.ok(fullText.includes(origin + "/blog/site-ne-otkryvaetsya/#support-template"));
  assert.ok(fullText.includes("```text\nResolve-DnsName example.com -Type A"));
  assert.doesNotMatch(fullText, /data-copy-label|<section|<pre\b|<dl\b/);
  assert.ok(
    (await (await page.request.get("/robots.txt")).text()).includes(
      "Sitemap: " + origin + "/sitemap.xml",
    ),
  );
  const listed = [];
  const posts = [];
  const toolPages = new Set();
  const linkedFromArticle = new Map();
  const incoming = new Set();
  const anchors = new Set();
  const targets = new Set();
  const byTopic = [];
  const titles = new Set();
  const descriptions = new Set();
  let count = 0;
  for (const [url, lastmod] of entries) {
    const { pathname } = new URL(url);
    assert.equal((await page.goto(pathname)).status(), 200);
    if (pathname === "/") {
      const footer = page.locator("footer");
      const links = footer.getByRole("navigation", { name: "Информация о проекте" }).getByRole("link");
      assert.deepEqual(await links.evaluateAll((items) => items.map((item) => item.pathname)), [
        "/tools/", "/about/", "/how-it-works/", "/contacts/", "/privacy/",
      ]);
      const labels = ["Все инструменты", "О проекте", "Как работает", "Контакты", "Конфиденциальность"];
      assert.deepEqual(await links.allTextContents(), labels);
      assert.equal((await footer.textContent()).replace(/\s+/g, ""), labels.join("").replace(/\s+/g, ""));
    }
    const raw = await page
      .locator('script[type="application/ld+json"]')
      .textContent();
    const doc = JSON.parse(raw);
    assert.equal(doc["@context"], "https://schema.org");
    const nodes = doc["@graph"];
    assert.equal(new Set(nodes.map((n) => n["@id"])).size, nodes.length);
    const byType = (type) => nodes.find((n) => n["@type"] === type);
    const post = byType("BlogPosting");
    assert.deepEqual(lastmod, post ? [post.dateModified ?? post.datePublished] : [], url);
    const h1 = await page.locator("h1").textContent();
    const current = nodes.find((n) => n["@id"] === url + "#page");
    assert.equal(current.name, h1);
    assert.equal(
      current.url,
      await page.locator('[rel="canonical"]').getAttribute("href"),
    );
    assert.equal(await page.locator('link[rel="describedby"]').getAttribute("href"), origin + "/llms.txt");
    assert.equal(byType("WebSite").name, "Маякну");
    const main = nodes.find((n) => n["@id"] === current.mainEntity?.["@id"]);
    const preview = await page
      .locator('[property="og:image"]')
      .getAttribute("content");
    assert.equal(new URL(preview).origin, origin);
    assert.equal(current.image, preview);
    previews.add(preview);
    const image = await page.request.get(new URL(preview).pathname);
    assert.equal(image.headers()["content-type"], "image/png");
    const png = await image.body();
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    const hrefs = await page
      .locator("a[href]")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    for (const href of hrefs) {
      assert(!/example\.(ru|com)/.test(href), href);
      if (href.startsWith("/"))
        assert(urls.includes(origin + new URL(href, origin).pathname), href);
    }
    for (const id of await page.locator("[id]").evaluateAll(els => els.map(el => el.id)))
      anchors.add(pathname + "#" + id);
    for (const href of hrefs)
      if (/^\/(?!\/).*#.+/.test(href)) targets.add(href);
    if (post || await page.locator("form[data-kind]").count()) {
      // Only editorial content counts. Menu, breadcrumbs and blog listings cannot mask orphans.
      const links = await page.locator('article a[href^="/"]:not(.crumb a,.byline a)').evaluateAll(
        items => items.map(item => ({ path: item.pathname, related: !!item.closest(".related") })));
      for (const { path, related } of links) {
        if (path === pathname) continue;
        incoming.add(path);
        if (post && !related) {
          if (!linkedFromArticle.has(path)) linkedFromArticle.set(path, new Set());
          linkedFromArticle.get(path).add(pathname);
        }
      }
      if (post) {
        const related = await page.locator(".related a").evaluateAll(items => items.map(item => item.pathname));
        assert.equal(new Set(related).size, 2, pathname);
        assert.ok(related.every(link => link !== pathname && link.startsWith("/blog/")), pathname);
        assert.ok(links.some(({ path }) => path === "/" || path === "/audit/" || /^\/tools\/[^/]+\/$/.test(path)), pathname);
      } else {
        toolPages.add(pathname);
        assert.ok(await page.getByRole("heading", { name: "Полезные инструкции", exact: true }).count(), pathname);
        assert.ok(links.some(({ path }) => path.startsWith("/blog/")), pathname);
      }
    }
    if (reportArticles.includes(pathname) || pathname === "/audit/" || await page.locator("article figure").count()) {
      const figures = page.locator("article figure");
      assert.ok(await figures.count(), pathname);
      assert.equal(await figures.locator("a, button").count(), 0);
      for (const figure of await figures.all()) {
        const image = figure.locator("img");
        const src = await image.getAttribute("src");
        assert.match(src, /^\/reports\/[a-z0-9-]+\.png$/);
        assert.ok(fullText.includes(`](${origin}${src} "`), src);
        const mobile = figure.locator("picture source");
        const small = src.replace("/reports/", "/reports/mobile/");
        assert.equal(await mobile.getAttribute("srcset"), small);
        const png = await (await page.request.get(small)).body();
        assert.equal(png.readUInt32BE(16), Number(await mobile.getAttribute("width")));
        assert.equal(png.readUInt32BE(20), Number(await mobile.getAttribute("height")));
        assert.ok((await image.getAttribute("alt")).trim(), src);
        assert.ok((await figure.locator("figcaption").textContent()).trim(), src);
        assert.ok(await image.evaluate((img) =>
          img.naturalWidth > 0 && img.naturalHeight > 0 &&
          img.naturalWidth === Number(img.getAttribute("width")) &&
          img.naturalHeight === Number(img.getAttribute("height")),
        ), src);
      }
    }
    for (const suffix of ["index.html?keep=1", "/?keep=1"]) {
      const res = await page.request.get(
        "http://127.0.0.1:4321" + pathname + suffix,
        { maxRedirects: 0 },
      );
      assert.equal(res.status(), 308);
      assert.equal(res.headers().location, pathname + "?keep=1");
    }
    if (!main) {
      assert(
        ["AboutPage", "ContactPage", "WebPage"].includes(current["@type"]),
      );
      assert(
        !pathname.startsWith("/blog/") &&
          !pathname.startsWith("/tools/") &&
          pathname !== "/",
      );
    } else {
      assert.equal(main.url, url);
      assert.equal(main.name, h1);
    }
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
    titles.add(await page.title());
    descriptions.add(
      await page.locator("meta[name=description]").getAttribute("content"),
    );
    if (pathname === "/tools/") {
      assert.equal(current["@type"], "CollectionPage");
      assert.equal(main["@type"], "ItemList");
      const links = await page.locator(".directory .cards a").evaluateAll((items) =>
        items.map((item) => item.pathname + item.hash));
      assert.deepEqual(main.itemListElement.map((item) => item.url), links.map((path) => origin + path));
      assert.equal(new Set(links).size, 20);
      for (const link of links) assert.ok(urls.includes(origin + link.split("#")[0]), link);
    } else if (main?.["@type"] === "Blog") {
      assert.equal(current["@type"], "CollectionPage");
      assert.equal(h1, "Блог Маякну");
      assert.deepEqual(await page.locator(".crumb a,.crumb span").allTextContents(), [
        "Маякну", "Блог Маякну",
      ]);
      listed.push(...main.blogPost.map((n) => n.url));
      const index = blogIndexPaths.indexOf(pathname);
      assert.notEqual(index, -1);
      const topics = page.getByRole("navigation", { name: "Темы блога" });
      if (index === 0) {
        assert.equal(await topics.getByRole("heading").count(), 14);
        byTopic.push(...await topics.locator('a[href^="/blog/"]').evaluateAll(links => links.map(a => a.pathname)));
        assert.deepEqual(
          main.blogPost.map((post) => post.url),
          [...pageGuides.keys()].map((path) => origin + path),
        );
        const topic = (name) => topics.locator("div").filter({
          has: page.getByRole("heading", { name, exact: true }),
        });
        assert.equal(
          await topic("Аудит сайта").getByRole("link", { name: "Как провести аудит" }).getAttribute("href"),
          auditArticle,
        );
        for (const href of httpArticles)
          assert.equal(await topic("HTTP-ошибки").locator(`a[href="${href}"]`).count(), 1);
        for (const href of [
          "/blog/https/",
          "/blog/net-zayavok/",
          "/blog/oshibka-502/",
          "/blog/oshibka-500/",
          "/blog/err-too-many-redirects/",
          "/blog/mobile/",
          "/tools/dns/",
          "/blog/kak-proverit-robots-txt/",
          "/blog/poiskovik-ne-obhodit-stranitsu/",
          ...latestArticles,
          ...guides.keys(),
          ...sitemapArticles,
          ...whoisArticles,
          ...speedArticles,
        ]) {
          assert.equal(await topics.locator(`a[href="${href}"]`).count(), 1);
        }
      } else {
        assert.equal(await topics.count(), 0);
        assert.equal(
          await page
            .getByRole("link", { name: "К темам блога" })
            .getAttribute("href"),
          "/blog/#blog-topics",
        );
      }
      for (const [rel, other] of [
        ["prev", blogIndexPaths[index - 1]],
        ["next", blogIndexPaths[index + 1]],
      ]) {
        const head = page.locator(`head link[rel=${rel}]`);
        const link = page.locator(`.pagination a[rel=${rel}]`);
        if (other) {
          assert.equal(await head.getAttribute("href"), origin + other);
          assert.equal(await link.getAttribute("href"), other);
        } else {
          assert.equal(await head.count(), 0);
          assert.equal(await link.count(), 0);
        }
      }
      assert.equal(
        await page.locator(".pagination [aria-current]").textContent(),
        String(index + 1),
      );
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
      if (pathname === "/blog/oshibka-500/" || httpArticles.includes(pathname))
        assert.equal(await page.locator('article a[href="/tools/http-status/"]').count(), 1);
      if (pathname === auditArticle)
        assert.ok(await page.locator('article a[href="/audit/"]').count());
      if (pathname === "/blog/err-too-many-redirects/")
        assert.equal(await page.locator('article a[href="/tools/redirects/"]').count(), 1);
      if (speedArticles.includes(pathname))
        assert.equal(await page.locator('article a[href="/tools/speed/"]').count(), 1);
      if (whoisArticles.includes(pathname))
        assert.equal(await page.locator('article a[href="/tools/whois/"]').count(), 1);
      if (sitemapArticles.includes(pathname))
        assert.equal(await page.locator('article a[href="/tools/sitemap/"]').count(), 1);
      if (robotsArticles.includes(pathname))
        assert.equal(await page.locator('article a[href="/tools/robots-txt/"]').count(), 1);
      posts.push(url);
      assert.equal(main["@type"], "BlogPosting");
      assert.equal(main.headline, h1);
      assert.equal(main.image, preview);
      assert.equal(
        main.author.name,
        await page.locator(".byline a").textContent(),
      );
      assert.ok(main.datePublished, pathname);
      assert.deepEqual(
        await page.locator(".byline time").evaluateAll((times) => times.map((time) => time.dateTime)),
        [main.datePublished, main.dateModified].filter(Boolean),
        pathname,
      );
      for (const [field, expected] of [["published", main.datePublished], ["modified", main.dateModified]]) {
        assert.deepEqual(
          await page.locator(`meta[property="article:${field}_time"]`).evaluateAll((tags) => tags.map((tag) => tag.content)),
          expected ? [expected] : [],
          pathname,
        );
      }
      if ([...speedArticles, ...whoisArticles, ...sitemapArticles, ...robotsArticles].includes(pathname))
        assert.equal(main.datePublished, "2026-12-21", pathname);
      if (guides.has(pathname)) {
        assert.equal(main.datePublished, "2026-12-27", pathname);
        assert.ok(await page.locator(`article a[href="${guides.get(pathname)}"]:not(.crumb a)`).count(), pathname);
      }
      if (latestArticles.includes(pathname)) assert.equal(main.datePublished, "2026-12-28", pathname);
      if (pageGuides.has(pathname)) {
        assert.equal(main.datePublished, "2026-12-29", pathname);
        assert.ok(await page.locator(`article a[href="${pageGuides.get(pathname)}"]`).count(), pathname);
      } else if (refreshed.includes(pathname)) assert.equal(main.dateModified, "2026-12-29", pathname);
      else if (revised.includes(pathname)) assert.equal(main.dateModified, "2026-12-28", pathname);
      else if (updatedArticles.includes(pathname))
        assert.equal(main.dateModified, "2026-12-27", pathname);
      else if (reportArticles.includes(pathname) && !guides.has(pathname) && !latestArticles.includes(pathname) && !december26.includes(pathname))
        assert.equal(main.dateModified, "2026-12-26", pathname);
      assert.match(main.timeRequired, /^PT[1-9]\d*M$/);
      if (december26.includes(pathname)) assert.equal(main.datePublished, "2026-12-26");
      if (
        [
          "/blog/https/",
          "/blog/net-zayavok/",
          "/blog/site-ne-otkryvaetsya/",
        ].includes(pathname)
      ) {
        assert.equal(main.datePublished, "2026-12-18");
      }
    } else if (pathname === "/audit/") {
      assert.equal(main["@type"], "WebApplication");
      assert.equal(main.offers.price, 0);
      assert.equal(await page.locator("form[data-kind=audit]").count(), 1);
      for (const tool of new Set(pageGuides.values()))
        assert.ok(await page.locator(`article a[href="${tool}"]`).count(), tool);
      assert.equal(await page.locator("header a[aria-current=page]").getAttribute("href"), pathname);
      assert.equal(await page.locator(`article a[href="${auditArticle}"]`).count(), 1);
    } else if (main) {
      if (pathname === "/tools/http-status/")
        for (const href of [...httpArticles, "/blog/oshibka-500/"])
          assert.equal(await page.locator(`article a[href="${href}"]`).count(), 1);
      if (pathname === "/tools/redirects/")
        assert.equal(await page.locator('article a[href="/blog/err-too-many-redirects/"]').count(), 1);
      if (pathname === "/tools/speed/")
        for (const article of speedArticles)
          assert.equal(await page.locator(`article a[href="${article}"]`).count(), 1);
      if (pathname === "/tools/whois/")
        for (const article of whoisArticles)
          assert.equal(await page.locator(`article a[href="${article}"]`).count(), 1);
      if (pathname === "/tools/sitemap/")
        for (const article of sitemapArticles)
          assert.equal(await page.locator(`article a[href="${article}"]`).count(), 1);
      if (pathname === "/tools/robots-txt/")
        for (const article of robotsArticles)
          assert.equal(await page.locator(`article a[href="${article}"]`).count(), 1);
      assert.equal(main["@type"], "WebApplication");
      for (const [guide, tool] of [...guides, ...pageGuides]) {
        if (tool === pathname)
          assert.ok(await page.locator(`article a[href="${guide}"]`).count(), guide);
      }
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
    console.log(pathname, (main ?? current)["@type"]);
  }
  assert.equal(titles.size, urls.length);
  assert.equal(descriptions.size, urls.length);
  assert.equal(posts.length, 69);
  for (const guide of pageGuides.keys())
    assert.ok(linkedFromArticle.get(guide)?.size >= 2, "Меньше двух контекстных ссылок на " + guide);
  for (const tool of new Set(pageGuides.values()))
    assert.ok(linkedFromArticle.get(tool)?.size >= 3, "Меньше трёх статей со ссылкой на " + tool);
  assert.deepEqual(byTopic.sort(), posts.map(url => new URL(url).pathname).sort());
  for (const post of posts) assert.ok(incoming.has(new URL(post).pathname), "Нет входящей ссылки " + post);
  for (const path of [...toolPages, "/tools/"])
    assert.ok(linkedFromArticle.has(path), "Нет ссылки из статьи " + path);
  for (const href of targets) assert.ok(anchors.has(href), "Нет якоря " + href);
  for (const path of reportArticles) assert.ok(posts.includes(origin + path), path);
  assert.deepEqual(listed.sort(), posts.sort());
  assert.equal(count, 48);
  assert.equal(previews.size, urls.length);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/tools/dns/");
  assert.ok(await page.locator("#links").isVisible());
  await page.locator("#tools-menu summary").press("Enter");
  assert.ok(await page.locator('#tools-menu a[href="/tools/dns/"][aria-current="page"]').isVisible());
  for (const path of ["/blog/page/1/", `/blog/page/${blogIndexPaths.length + 1}/`, "/404.html", "/gone/"])
    assert.equal((await page.goto(path)).status(), 404);
  assert.equal(
    await page.locator('script[type="application/ld+json"]').count(),
    0,
  );
} finally {
  await browser.close();
}
