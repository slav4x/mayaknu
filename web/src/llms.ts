import { marked } from "marked";
import { articles, content, info, pages, tools } from "./content";
import { catalog } from "./catalog";
import { auditPath, catalogPath } from "./tools";

const intro = `# Маякну

> Бесплатные разовые проверки сайтов и доменов и инструкции по диагностике сбоев.

Маякну выполняет замеры из одной точки. В отчёте указаны время и точка проверки. Чекер скорости измеряет HTTP-ответ страницы. Загрузку ресурсов и отрисовку можно проверить в браузере.`;

const toolPaths = [catalogPath, auditPath, ...tools.map(([path]) => path)];
const infoPaths = info.map(([path]) => path);

function indexSection(site: URL, title: string, paths: readonly string[]) {
  return [
    `## ${title}`,
    ...paths.map((path) => {
      const { h1, description } = pages[path];
      return `- [${h1}](${new URL(path, site)}): ${description}`;
    }),
  ].join("\n");
}

export function llmsIndex(site: URL) {
  const guides = [
    "/blog/net-prevyu-ssylki/",
    "/blog/proverka-mikrorazmetki/",
    "/blog/sayt-pokazyvaet-staruyu-versiyu/",
    "/blog/kak-sozdat-robots-txt/",
    "/blog/zagolovki-h1-h6/",
    "/blog/proverka-http-zagolovkov/",
    "/blog/noindex-x-robots-tag/",
    "/blog/nastroyka-open-graph/",
    "/blog/oshibki-json-ld/",
    "/blog/cache-control/",
    "/blog/proverka-dkim/",
    "/blog/kak-nayti-bitye-ssylki/",
    "/blog/proverka-redirektov-posle-pereezda/",
    "/blog/proverka-sayta-posle-obnovleniya/",
    "/blog/title-description-h1/",
    "/blog/proverka-canonical/",
    "/blog/pisma-popadayut-v-spam/",
    "/blog/massovaya-proverka-http-kodov/",
    "/blog/tehnicheskiy-audit-sayta/",
    "/blog/err-connection-timed-out/",
    "/blog/err-connection-reset/",
    "/blog/err-name-not-resolved/",
    "/blog/err-ssl-version-or-cipher-mismatch/",
    "/blog/err-connection-refused/",
    "/blog/ochistit-kesh-dns/",
    "/blog/err-cert-authority-invalid/",
    "/blog/err-ssl-protocol-error/",
    "/blog/err-connection-closed/",
    "/blog/site-ne-otkryvaetsya/",
    "/blog/dns-probe-finished-nxdomain/",
    "/blog/oshibka-403/",
    "/blog/oshibka-404/",
    "/blog/oshibka-500/",
    "/blog/err-too-many-redirects/",
    "/blog/kak-proverit-skorost-sayta/",
    "/blog/kak-proverit-robots-txt/",
    "/blog/kak-proverit-sitemap-xml/",
    "/blog/kak-proverit-whois/",
  ];
  return [
    intro,
    indexSection(site, "Инструменты", toolPaths),
    indexSection(site, "Инструкции", guides),
    indexSection(site, "О сервисе", infoPaths),
    `## Все материалы\n- [Блог](${new URL("/blog/", site)}): Все публичные инструкции.\n- [llms-full.txt](${new URL("/llms-full.txt", site)}): Тексты чекеров, статей и справочных страниц в одном файле.`,
  ].join("\n\n") + "\n";
}

function fullPage(site: URL, path: string) {
  const url = new URL(path, site);
  const { formKind, lead, markdown } = content(path);
  const directory = catalog.map(({title, path, text}) => `- [${title}](${path}) — ${text}`).join("\n");
  const body = (path === catalogPath ? directory : formKind ? `${lead}\n\n${markdown}` : markdown)
    .replace(/^<h2 id="compare">(.+)<\/h2>$/gm, "## $1")
    .replace(/^<section class="audit-example">|^<\/section>$/gm, "")
    .replace(/<pre\b[^>]*><code\b[^>]*>([\s\S]*?)<\/code><\/pre>/g, "```text\n$1\n```")
    .replace(/<dl\b[^>]*>([\s\S]*?)<\/dl>/g, (_, list: string) =>
      Array.from(list.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g),
        ([, title, detail]) => `- **${title}** — ${detail}`,
      ).join("\n"),
    );
  const text = marked.lexer(body).map((token) => {
    if (token.type === "code") return token.raw;
    const raw = token.raw.replace(/\]\(((?:\/(?!\/)|#)[^\s)]*)(?=\s"|\))/g,
      (_, target: string) => `](${new URL(target, url)}`,
    );
    return token.type === "heading" ? raw.replace(/^#{1,5}(?= )/, "$&#") : raw;
  }).join("").trim();
  return `## [${pages[path].h1}](${url})\n\n${text}`;
}

export function llmsFull(site: URL) {
  const paths = [...toolPaths, ...infoPaths, ...articles.map((article) => article.url)];
  return [intro, ...paths.map((path) => fullPage(site, path))].join("\n\n---\n\n") + "\n";
}
