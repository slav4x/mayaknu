import { createGoalPage, recordedGoals } from "./test-site.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { assertContract } from "./contract.mjs";

const browser = await chromium.launch();
try {
  const page = await createGoalPage(browser);
  await page.setViewportSize({ width: 320, height: 720 });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const host = "shop.example.org";
  function answer(name, type, ...values) {
    return {
      name,
      type,
      status: values.length ? "ok" : "nodata",
      records: values.map((value) => ({ name, type, value, ttl: 600 })),
    };
  }
  const data = {
    requestId: "test-email",
    startedAt: "2026-12-27T15:00:00Z",
    durationMs: 80,
    location: "Тестовая точка",
    kind: "email",
    host,
    selector: "",
    stage: "dns",
    stop: "complete",
    answers: [
      answer(host, "MX", "10 mail.example.org"),
      answer(host, "TXT", "v=spf1 -all", "unrelated-marker"),
      answer("_dmarc." + host, "TXT", "v=DMARC1; p=reject; rua=mailto:private@example.org"),
    ],
  };
  const sent = [];
  await page.route("**/api/v1/check", (route) => {
    sent.push(route.request().postDataJSON());
    assertContract(200, data);
    return route.fulfill({ json: data });
  });
  await page.goto("/tools/email/");
  const submit = page.locator("form button");
  const out = page.locator("#result");
  const selector = page.locator("#selector");
  const target = page.locator("#target");
  await target.fill("user@example.org");
  await submit.click();
  assert.ok(await target.evaluate((el) => !el.validity.valid));
  await target.fill("https://" + host + "/path?marker=1");
  await selector.fill("s._domainkey");
  await submit.click();
  assert.ok(await selector.evaluate((el) => !el.validity.valid));
  assert.equal(sent.length, 0);
  await selector.fill("");
  await submit.click();
  await out.locator("h2").waitFor();
  assert.deepEqual(sent, [{ kind: "email", target: host }]);
  assert.match(await out.innerText(), /DKIM · Не проверено/);
  assert.match(await out.innerText(), /Политика p=reject/);
  assert.doesNotMatch(await out.innerHTML(), /unrelated-marker|path\?marker/);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  await page.getByText("Скопировать сводку", { exact: true }).click();
  const copy = await page.evaluate(() => window.copied);
  assert.match(copy, /MX[\s\S]*SPF[\s\S]*DMARC[\s\S]*DKIM/);
  assert.doesNotMatch(copy, /private|marker/);
  data.selector = "mail.2026";
  data.answers = [
    answer(host, "MX", "0 .", "10 mail.example.org"),
    answer(host, "TXT", "v=spf1 -all", "v=spf1 +all"),
    answer("_dmarc." + host, "TXT", "v=DMARC1; p=none", "v=DMARC1; p=reject"),
    answer(data.selector + "._domainkey." + host, "TXT", "v=DKIM1; p="),
  ];
  await selector.fill("Mail.2026");
  await submit.click();
  await out.locator("h2").waitFor();
  assert.deepEqual(sent[1], { kind: "email", target: host, selector: data.selector });
  assert.match(
    await out.innerText(),
    /Конфликт MX[\s\S]*Несколько записей SPF[\s\S]*Конфликт записей DMARC[\s\S]*Ключ отозван/,
  );
  data.answers[0] = answer(host, "MX", "0 .");
  data.answers[1] = answer(host, "TXT", "v=spf1 +all");
  data.answers[2] = { ...answer("_dmarc." + host, "TXT"), status: "timeout" };
  data.answers[3] = answer(data.selector + "._domainkey." + host, "TXT", "v=DKIM1; p=" + "A".repeat(512));
  data.stop = "partial";
  await out.getByText("Повторить", { exact: true }).click();
  await out.getByText("Часть данных DNS недоступна", { exact: true }).waitFor();
  assert.match(
    await out.innerText(),
    /Приём почты отключён[\s\S]*любого IP[\s\S]*timeout[\s\S]*Запись с ключом найдена/,
  );
  await out.locator("summary").last().click();
  for (const width of [320, 641, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  const goals = await recordedGoals(page);
  assert.ok(goals.includes("email_start"), "email_start");
  assert.ok(goals.includes("email_result"), "email_result");
  await page.locator('#result a[href="/tools/dns/"]').click();
  await page.waitForURL("**/tools/dns/");
  assert.equal(await page.inputValue("#target"), host);
  assert.deepEqual(errors, []);
  console.log("Email validation, DNS conflicts, DKIM, partial response and copy passed");
} finally {
  await browser.close();
}
