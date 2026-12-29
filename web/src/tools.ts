export const auditPath = "/audit/";

export const tools = [
  ["/", "Доступность", "availability", "home", "Доступность сайта"],
  ["/tools/http-status/", "Код ответа", "http-status", "http-status", "Проверка кода ответа"],
  ["/tools/redirects/", "Редиректы", "redirects", "redirects", "Проверка редиректов"],
  ["/tools/ssl/", "SSL", "ssl", "ssl", "Проверка SSL-сертификата"],
  ["/tools/dns/", "DNS", "dns", "dns", "Проверка DNS-записей"],
  ["/tools/robots-txt/", "robots.txt", "robots-txt", "robots-txt", "Проверка robots.txt"],
  ["/tools/sitemap/", "Sitemap", "sitemap", "sitemap", "Проверка Sitemap"],
  ["/tools/whois/", "WHOIS", "whois", "whois", "Проверка WHOIS"],
  ["/tools/speed/", "Скорость", "speed", "speed", "Проверка скорости сайта"],
] as const;

export const catalogPath = "/tools/";
export const emailPath = "/tools/email/";
export const brokenLinksPath = "/tools/broken-links/";
export const batchPath = "/tools/batch/";
export const editorPath = "/tools/robots-editor/";
export const pageTools = [
  ["/tools/schema/", "Микроразметка", "schema", "schema", "Проверка микроразметки"],
  ["/tools/meta-tags/", "Метатеги", "meta-tags", "meta-tags", "Проверка метатегов и H1–H6"],
  ["/tools/open-graph/", "Open Graph", "open-graph", "open-graph", "Проверка Open Graph"],
  ["/tools/headers/", "HTTP-заголовки", "headers", "headers", "Проверка HTTP-заголовков"],
  ["/tools/bot-access/", "Доступ роботов", "bot-access", "bot-access", "Доступ для роботов"],
] as const;
export const siteTools = [
  ...tools,
  ...pageTools,
  [editorPath, "Редактор robots.txt", "robots-editor", "robots-editor", "Редактор robots.txt"],
  [emailPath, "Почта", "email", "email", "Проверка почты домена"],
  [brokenLinksPath, "Битые ссылки", "broken-links", "broken-links", "Проверка битых ссылок"],
  [batchPath, "Список URL", "batch", "batch", "Массовая проверка"],
] as const;
