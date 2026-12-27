import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSiteContext } from "./test-site.mjs";
const examples = JSON.parse(readFileSync("../contracts/openapi.json", "utf8"))
  .paths["/api/v1/check"].post.responses["200"].content["application/json"]
  .examples;
const expected = {
  dns: "Домен разрешается",
  robots: "Обход страницы по robots.txt",
  sitemap: "Результат проверки Sitemap",
  whois: "Домен зарегистрирован",
  speed: "Результат проверки скорости",
  direct: "Страница доступна",
  missing: "Страница не найдена",
  cycle: "Цикл",
  partial: "вовремя",
  expired: "истёк",
};
const browser = await chromium.launch();
try {
  const { ctx } = await createSiteContext(browser);
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let report;
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({ json: report }),
  );
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  const notice = page.locator("#analytics");
  await notice.waitFor();
  assert.equal(
    await notice.evaluate((el) => getComputedStyle(el).position),
    "fixed",
  );
  await notice.getByRole("button", { name: "Хорошо" }).click();
  for (const [name, { value }] of Object.entries(examples)) {
    report = value;
    await page.goto(
      value.kind === "availability" ? "/" : "/tools/" + value.kind + "/",
    );
    const input = page.getByLabel(
      name === "sitemap" ? "Домен или URL карты" : name === "whois" ? "Домен или URL" : "Адрес страницы",
      { exact: true },
    );
    assert.equal(await input.getAttribute("placeholder"),
      name === "robots" ? "example.com/catalog/" : "example.com");
    await input.fill("example.org");
    await page.click("form button");
    assert.ok((await page.innerText("#result h2")).includes(expected[name]));
    if (name === "cycle") {
      assert.equal(await page.locator(".loop").count(), 1);
      assert.equal(await page.locator("#result .reading").getAttribute("href"), "/blog/err-too-many-redirects/");
    }
    if (name === "robots") {
      const decisions = page.locator(".robots-decision");
      assert.match(await decisions.nth(0).innerText(), /Яндекс[\s\S]*Обход запрещён[\s\S]*Disallow: \/catalog\/private[\s\S]*Строка\s+2/);
      assert.match(await decisions.nth(1).innerText(), /Google[\s\S]*Обход разрешён[\s\S]*Allow: \/catalog\/[\s\S]*Строка\s+5/);
      assert.equal(await page.locator("#result .reading").getAttribute("href"), "/blog/poiskovik-ne-obhodit-stranitsu/");
    }
    if (name === "sitemap") {
      const maps = page.locator(".sitemap-file");
      assert.equal(await maps.count(), 3);
      assert.match(await maps.nth(1).innerText(), /products.xml[\s\S]*URL в файле\s+35/);
      assert.match(await maps.nth(2).innerText(), /news.xml[\s\S]*HTTP 503/);
      assert.equal(await maps.nth(2).getByRole("link", { name: "Проверить редиректы" }).getAttribute("data-check-target"), "https://example.org/news.xml");
      assert.equal(await page.locator("#result .reading").getAttribute("href"), "/blog/sitemap-ne-chitaetsya/");
    }
    if (name === "whois") {
      assert.equal(await page.locator("#result .reading").getAttribute("href"), "/blog/srok-deystviya-domena/");
    }
    if (name === "speed") {
      assert.deepEqual(await page.locator(".metric strong").allTextContents(), ["480 мс", "300 мс", "100 мс", "24 КиБ"]);
      assert.equal(await page.locator(".route .hop").count(), 2);
      assert.equal(await page.locator("#result .reading").getAttribute("href"), "/blog/kak-proverit-skorost-sayta/");
    }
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
  report = {
    ...examples.speed.value,
    stage: "body",
    stop: "body_limit",
    transfer: { bytes: 2097152, durationMs: 200 },
  };
  await page.goto("/tools/speed/");
  await page.fill("#target", "example.org");
  await page.click("form button");
  assert.match(await page.innerText("#result h2"), /Достигнут лимит загрузки/);
  assert.match(await page.locator("#result .advice").first().innerText(), /первые 2 МиБ/);
  report = examples.sitemap.value;
  await page.goto("/tools/sitemap/");
  await page.fill("#target", "example.org");
  await page.click("form button");
  await page.locator(".sitemap-file").last().getByRole("link", { name: "Проверить редиректы" }).click();
  await page.waitForURL("**/tools/redirects/");
  await page.waitForFunction(
    () => document.querySelector("#target")?.value === "https://example.org/news.xml",
  );
  await page.click(".expected summary");
  const expectedAddress = page.locator("#expected");
  await expectedAddress.fill("https://example.org/catalog/?private=hidden#section");
  report = { ...examples.missing.value, kind: "redirects" };
  const submitRedirect = async () => {
    const sent = page.waitForRequest("**/api/v1/check");
    await page.click("form button");
    assert.deepEqual((await sent).postDataJSON(), {kind:"redirects", target:"https://example.org/news.xml"});
    await page.waitForSelector("form button:enabled");
  };
  await submitRedirect();
  const destination = page.locator(".destination");
  assert.match(await destination.innerText(), /другой адрес · HTTP 404/);
  assert.doesNotMatch(await destination.innerText(), /private|hidden|section/);
  const missing = report;
  report = { ...missing, steps: missing.steps.map((step, index) => index ? { ...step, status: 200 } : step) };
  await submitRedirect();
  assert.match(await destination.innerText(), /другой адрес · HTTP 200/);
  assert.equal(await page.locator("#result").getAttribute("data-tone"), "bad");
  report = missing;
  await expectedAddress.fill("https://EXAMPLE.org/?private=hidden");
  await submitRedirect();
  assert.match(await destination.innerText(), /Адрес совпал · HTTP 404/);
  assert.equal(await destination.getAttribute("data-tone"), "bad");
  report = examples.cycle.value;
  await submitRedirect();
  assert.match(await destination.innerText(), /не подтверждён/);
  await page.locator('.actions a[href="/tools/batch/"]').click();
  await page.waitForURL("**/tools/batch/");
  await page.waitForFunction(() => document.querySelector("textarea#target")?.value === "https://example.org/news.xml\thttps://example.org/");
  assert.match(await page.innerText("#batch-guide"), /С ожидаемым адресом — 1/);
  report = examples.sitemap.value;
  await page.goto("/tools/sitemap/");
  await page.fill("#target", "example.org");
  await page.click("form button");
  await page.click(".sitemap-sample summary");
  await page.locator(".sitemap-sample input").last().check();
  await page.click(".sitemap-sample a");
  await page.waitForURL("**/tools/batch/");
  await page.waitForFunction(() => document.querySelector("textarea#target")?.value === "https://example.org/item/2");
  report = {...examples.direct.value,kind:"redirects"};
  await page.click("form button");
  await page.locator("#result tbody tr").waitFor();
  await page.waitForSelector("form button:enabled");
  const events = await page.evaluate(() => window.ym.a.filter((c) => c[1] === "reachGoal"));
  assert.ok(events.some((e) => e[2] === "batch_result" && e[3].outcome === "complete"));
  assert.ok(!JSON.stringify(events).includes("example.org"));
  await page.goto("/tools/whois/");
  await page.fill("#target", "example.org");
  for (const [status, stop, heading] of [
    ["not_found", "complete", "Домен не найден в реестре"],
    ["unknown", "source_unavailable", "Не удалось проверить домен"],
  ]) {
    report = { ...examples.whois.value, stop, registration: { ...examples.whois.value.registration, status } };
    await page.click("form button");
    await page.getByRole("heading", { name: heading }).waitFor();
    assert.equal(await page.locator("#result .reading").getAttribute("href"), "/blog/whois-domen-ne-nayden/");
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

  await page.goto("/blog/dns-probe-finished-nxdomain/");
  await page.locator('article a[href="/tools/dns/"]').first().click();
  await page.waitForURL("**/tools/dns/");
  report = structuredClone(examples.dns.value);
  report.host = "shop.example.org";
  report.answers = report.answers.filter((a) => !a.name.startsWith("www."));
  for (const answer of report.answers) {
    if (!["A", "AAAA", "CNAME", "CAA"].includes(answer.type)) continue;
    answer.name = report.host;
    for (const record of answer.records) record.name = report.host;
  }
  await page.fill("#target", "https://shop.example.org/catalog");
  const dnsRequest = page.waitForRequest("**/api/v1/check");
  await page.click("form button");
  assert.equal((await dnsRequest).postDataJSON().target, report.host);
  await page
    .getByText("MX, NS, SOA и сводка SPF/DMARC относятся к example.org.")
    .waitFor();
  assert.equal(
    await page
      .locator("#result")
      .getByRole("heading", {
        name: "Сравнение с www",
      })
      .count(),
    0,
  );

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
  report.verdict = "invalid";
  for (const [checks, text] of [
    [
      { period: "expired", nameMatch: true, chain: "unknown" },
      "Установите продлённый сертификат",
    ],
    [
      { period: "current", nameMatch: false, chain: "trusted" },
      "Сверьте имя из проверяемой ссылки",
    ],
    [
      { period: "current", nameMatch: true, chain: "untrusted" },
      "Проверьте, передаёт ли сервер промежуточные сертификаты",
    ],
  ]) {
    Object.assign(cert, checks);
    await page.click("form button");
    await page.locator("#result .advice").filter({ hasText: text }).waitFor();
  }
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
  await page.unroute("**/api/v1/check");
  await page.route("**/api/v1/check", (route) =>
    route.fulfill({ json: report }),
  );
  for (const [path, kind] of [
    ["/", "availability"],
    ["/tools/http-status/", "http-status"],
  ]) {
    await page.goto(path);
    await page.fill("#target", "example.org/path");
    for (const code of [403, 404, 500, 502, 503, 504]) {
      report = structuredClone(examples.missing.value);
      report.kind = kind;
      report.steps.at(-1).status = code;
      await page.click("form button");
      const guide = page.getByRole("link", {
        name: `Что делать при ошибке ${code}`,
      });
      await guide.waitFor();
      assert.equal(await guide.getAttribute("href"), `/blog/oshibka-${code}/`);
    }
    report = { ...examples.partial.value, kind };
    await page.click("form button");
    await page.getByText(/Итоговый HTTP-код не получен/).waitFor();
    assert.match(await page.locator("#result").innerText(), /Этап остановки/);
    assert.equal(
      await page.locator('#result a[href^="/blog/oshibka-"]').count(),
      0,
    );
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/blog/ip-domena/");
  const commands = page.locator("article pre code[data-copy-label]");
  assert.equal(await commands.count(), 4);
  for (const [index, command] of (await commands.all()).entries()) {
    const copy = page.locator("article button.copy-table").nth(index);
    await copy.click();
    await copy.filter({ hasText: "Команда скопирована" }).waitFor();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      await command.textContent(),
    );
    assert.ok(
      await command.evaluate((el) => {
        const pre = el.parentElement;
        return pre.scrollWidth === pre.clientWidth;
      }),
    );
  }
  for (const [path, button, done, expected] of [
    [
      "/blog/smena-hostinga/",
      "Скопировать чек-лист",
      "Чек-лист скопирован",
      /Сверить заказы и заявки на обеих копиях сайта/,
    ],
    [
      "/blog/net-zayavok/",
      "Скопировать таблицу",
      "Таблица скопирована",
      /Этап\tВремя\tЧто нашли/,
    ],
  ]) {
    await page.goto(path);
    await page.getByRole("button", { name: button }).click();
    await page.getByRole("button", { name: done }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(
      copied,
      await page.locator("article pre code[data-copy-label]").textContent(),
    );
    assert.match(copied, expected);
    assert.ok(
      await page.locator("article pre").evaluate((pre) => {
        return pre.scrollWidth === pre.clientWidth;
      }),
    );
  }
  assert.equal(await page.locator(".lead-stages dt").count(), 4);
  for (const [path, published] of [
    ...[403, 404].map((code) => [`/blog/oshibka-${code}/`, "2026-12-26"]),
    ["/blog/oshibka-500/", "2026-12-21"],
    ...[502, 503, 504].map((code) => [`/blog/oshibka-${code}/`, "2026-12-20"]),
    ["/blog/site-ne-otkryvaetsya/", "2026-12-18"],
  ]) {
    await page.goto(path);
    assert.equal(
      await page.locator(".byline time").first().getAttribute("datetime"),
      published,
    );
    const support = page.getByRole("region", {
      name: "Что отправить в поддержку",
    });
    await support.getByRole("button", { name: "Скопировать шаблон" }).click();
    await support.getByText("Шаблон скопирован", { exact: true }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copied, await support.locator("pre code").textContent());
    assert.match(copied, /Этап остановки:/);
  }
  await page.unroute("**/api/v1/check");
  const auditReports = {
    availability: { ...examples.missing.value, kind: "availability" },
    ssl: {
      ...examples.expired.value, verdict: "valid",
      certificate: {
        ...examples.expired.value.certificate, chain: "trusted",
        period: "current", notAfter: "2026-12-19T07:00:00Z",
      },
    },
    dns: examples.dns.value,
    "robots-txt": examples.robots.value,
    sitemap: examples.sitemap.value,
    whois: examples.whois.value,
    speed: examples.speed.value,
  };
  const requests = [];
  let active = 0;
  let peak = 0;
  let throttle = true;
  await page.route("**/api/v1/check", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 50));
    active--;
    if (body.kind === "whois" && throttle) {
      throttle = false;
      await route.fulfill({ status: 429, headers: { "Retry-After": "2" }, json: { code: "rate_limited" } });
    } else {
      await route.fulfill({ json: auditReports[body.kind] });
    }
  });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/");
  const address = "https://example.org/catalog/?view=grid";
  await page.fill("#target", address + "#items");
  await page.getByRole("button", { name: "Меню" }).click();
  await page.locator("header").getByRole("link", { name: "Аудит сайта" }).click();
  await page.waitForURL("**/audit/");
  assert.equal(await page.locator("header a[aria-current=page]").textContent(), "Аудит сайта");
  const runAudit = page.getByRole("button", { name: "Запустить аудит" });
  await page.waitForFunction((value) => document.querySelector("#target").value === value, address);
  const sample = page.locator("article .audit-example");
  assert.ok(await sample.isVisible());
  assert.equal(await sample.locator("figure img").getAttribute("src"), "/reports/audit-wp.png");
  await runAudit.click();
  assert.ok(await sample.isHidden());
  const audit = page.locator("#result");
  const progress = audit.getByRole("status");
  await progress.filter({ hasText: "Получено 9 из 10" }).waitFor();
  assert.equal(requests.length, 7);
  assert.equal(peak, 2);
  assert.deepEqual(requests.filter((r) => r.seo), [{kind:"speed", target:address, seo:true}]);
  assert.deepEqual(Object.fromEntries(requests.map(({ kind, target }) => [kind, target])), {
    availability: address,
    ssl: "example.org",
    dns: "example.org",
    "robots-txt": address,
    sitemap: "https://example.org",
    whois: "example.org",
    speed: address,
  });
  assert.equal(await audit.locator(".audit-check").count(), 10);
  assert.equal(await audit.locator(".audit-details").count(), 9);
  assert.match(await audit.innerText(), /Лимит проверок Маякну/);
  assert.doesNotMatch(await audit.innerHTML(), /view=grid|#items/);
  const outcomes = audit.locator(".audit-outcome");
  assert.deepEqual((await outcomes.allTextContents()).slice(0, 4), [
    "Страница не найдена", "301 → 404", "1 переход · постоянный", "Скоро истекает · 1 дн.",
  ]);
  const priorities = audit.locator(".audit-priorities button");
  assert.deepEqual(await priorities.allTextContents(), [
    "Доступность · Страница не найдена", "SSL · Скоро истекает · 1 дн.",
    "robots.txt · Обход запрещён для YandexBot",
  ]);
  const whoisRetry = audit.getByRole("button", { name: /Повторить проверку «WHOIS»/ });
  assert.ok(await whoisRetry.isDisabled());
  assert.match(await whoisRetry.innerText(), /Повтор через/);
  const copyAudit = audit.getByRole("button", { name: "Скопировать сводку" });
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async () => { throw Error("denied"); } },
  }));
  await copyAudit.click();
  const fallback = audit.locator("textarea.ym-disable-keys");
  const snapshot = await fallback.inputValue();
  assert.match(snapshot, /example.org\/catalog\//);
  assert.match(snapshot, /Начало проверки.*Тестовая точка/);
  assert.match(snapshot, /Проверьте адрес назначения/);
  assert.match(snapshot, /301 → 404/);
  assert.doesNotMatch(snapshot, /view=grid|#items|Повторить|Открыть чекер/);
  await page.evaluate(() => delete navigator.clipboard);
  await copyAudit.click();
  await audit.getByText("Скопировано", { exact: true }).waitFor();
  assert.equal(await fallback.count(), 0);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), snapshot);
  await priorities.first().click();
  assert.ok(await audit.locator(".audit-details").first().evaluate((el) => el.open));
  await whoisRetry.click();
  await progress.filter({ hasText: "Получено 10 из 10" }).waitFor();
  assert.equal(requests.length, 8);
  assert.ok(await sample.isHidden());
  assert.deepEqual(requests.at(-1), { kind: "whois", target: "example.org" });
  assert.equal(await outcomes.nth(7).innerText(), "Домен зарегистрирован");
  assert.ok(await copyAudit.isVisible());
  auditReports.availability = examples.direct.value;
  await audit.getByRole("button", { name: "Повторить проверку «Доступность»" }).click();
  await outcomes.first().filter({ hasText: "Страница доступна" }).waitFor();
  assert.deepEqual(requests.slice(8), [{ kind: "availability", target: address }]);
  assert.deepEqual((await outcomes.allTextContents()).slice(1, 3), ["HTTP 200", "Перенаправлений нет"]);
  assert.match(await priorities.first().innerText(), /^SSL/);
  const auditEvents = await page.evaluate(() => window.ym.a
    .filter((c) => c[1] === "reachGoal" && c[3].page_id === "audit").map((c) => c[2]));
  assert.deepEqual(auditEvents, [
    "check_start", "audit_start", "check_result", "audit_result", "result_copy", "check_retry", "check_retry",
  ]);
  const seo = audit.locator(".audit-details").filter({hasText: "SEO и HTML"}).last();
  await seo.locator("summary").click();
  assert.match(await seo.innerText(), /JSON-LD[\s\S]*WebPage/);
  assert.ok(await seo.locator(".seo-preview").isVisible());
  assert.equal(await seo.locator("img").count(), 0);
  auditReports.speed = { ...examples.speed.value, seo: {
    ...examples.speed.value.seo, xRobotsTag: ["noindex"], ogTitle: "<img src=x>",
  }};
  await seo.getByRole("button", {name: /Повторить проверку/}).click();
  await outcomes.last().filter({hasText:"Запрет индексации в X-Robots-Tag"}).waitFor();
  assert.deepEqual(requests.slice(9), [{kind:"speed",target:address,seo:true}]);
  assert.equal(await seo.locator("img").count(), 0);
  const speed = audit.locator(".audit-details").filter({ hasText: "HTTP-ответ за" });
  await speed.locator("summary").click();
  assert.ok(await speed.getByText("Первый байт (TTFB)").isVisible());
  for (const width of [320, 641, 1280]) {
    await page.setViewportSize({ width, height: 680 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await speed.getByRole("link", { name: "Открыть чекер «Скорость»" }).click();
  await page.waitForURL("**/tools/speed/");
  await page.waitForFunction(
    (target) => document.querySelector("#target")?.value === target,
    address,
  );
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
