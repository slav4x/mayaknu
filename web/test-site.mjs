export const productionOrigin = "https://mayaknu.ru";

// Keep production URLs in Chromium but fetch only local files from Compose.
export async function createSiteContext(browser, tagScript = "") {
  const ctx = await browser.newContext({ baseURL: productionOrigin, serviceWorkers: "block" });
  const external = [];
  await ctx.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === productionOrigin && request.method() === "GET") {
      const response = await route.fetch({
        url: "http://127.0.0.1:4321" + url.pathname + url.search,
        maxRedirects: 0,
      });
      return route.fulfill({ response });
    }
    external.push(request.url());
    if (request.url() === "https://mc.yandex.ru/metrika/tag.js?id=115193251")
      return route.fulfill({ contentType: "application/javascript", body: tagScript });
    return route.abort();
  });
  return { ctx, external };
}

export async function createGoalPage(browser) {
  const { ctx } = await createSiteContext(browser);
  await ctx.addInitScript(() => localStorage.setItem("mayaknu.cookieNotice.v1", "seen"));
  return ctx.newPage();
}

export async function recordedGoals(page) {
  return page.evaluate(() => (window.ym?.a ?? [])
    .filter(([, method]) => method === "reachGoal")
    .map(([, , name]) => name));
}
