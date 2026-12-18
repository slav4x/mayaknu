import { defineConfig } from "astro/config";
const site = new URL(process.env.SITE_ORIGIN || "https://mayaknu.ru");
if (
  !["https:", "http:"].includes(site.protocol) ||
  site.href !== site.origin + "/"
) {
  throw Error("SITE_ORIGIN должен содержать только протокол и домен");
}
export default defineConfig({
  site: site.origin,
  trailingSlash: "always",
  vite: { server: { proxy: { "/api": "http://localhost:8080" } } },
});
