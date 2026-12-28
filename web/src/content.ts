import { readFileSync } from "node:fs";
import { auditPath, siteTools as tools } from "./tools";
import { Marked } from "marked";
import seo from "../../docs/copy/seo.json";
export const pages: Record<
  string,
  { h1: string; title: string; description: string }
> = {
  ...seo,
  "/blog/": {
    h1: "Блог Маякну",
    title: "Блог Маякну — как проверить сайт и найти причину сбоя",
    description:
      "Почему сайт не открывается на телефоне или в браузере, как проверить DNS и HTTPS и выяснить, куда пропадают заявки с формы.",
  },
};
const read = (file: string) =>
  readFileSync("../docs/copy/" + file + ".md", "utf8");
export const articles = Array.from(
  read("README").matchAll(/\]\((blog\/[\w-]+)\.md\) \| [^|]+\| (.+?) \|/g),
  (m) => ({ url: "/" + m[1] + "/", excerpt: m[2] }),
);
const pageSize = 10;
export const blogPages = Array.from(
  { length: Math.ceil(articles.length / pageSize) },
  (_, index) => {
    const number = index + 1;
    const url = index === 0 ? "/blog/" : `/blog/page/${number}/`;
    const items = articles.slice(index * pageSize, number * pageSize);
    if (index > 0) {
      pages[url] = {
        h1: pages["/blog/"].h1,
        title: `Блог Маякну — страница ${number} | Инструкции по проверке сайтов`,
        description: `Страница ${number} блога Маякну. ${items[0].excerpt}`,
      };
    }
    return { number, url, items };
  },
);
export const blogPage = (path: string) =>
  blogPages.find((page) => page.url === path);

const escapeText = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");

function pngSize(path: string) {
  const png = readFileSync("public" + path);
  if (
    png.toString("ascii", 1, 4) !== "PNG" ||
    png.toString("ascii", 12, 16) !== "IHDR"
  )
    throw Error("Ожидается PNG " + path);
  return `width="${png.readUInt32BE(16)}" height="${png.readUInt32BE(20)}"`;
}

const markdown = new Marked({
  walkTokens(token) {
    if (
      token.type === "link" &&
      token.href.startsWith("/") &&
      !pages[token.href.split("#")[0]]
    )
      throw Error(token.href);
  },
  renderer: {
    paragraph({ tokens }) {
      const [image] = tokens;
      if (
        tokens.length !== 1 ||
        image.type !== "image" ||
        !image.href.startsWith("/reports/")
      )
        return false;
      const { href, text, title } = image;
      if (!/^\/reports\/[a-z0-9-]+\.png$/.test(href) || !text || !title)
        throw Error("Проверьте ссылку и подпись скриншота " + href);
      const mobile = href.replace("/reports/", "/reports/mobile/");
      return `<figure>
<picture>
<source media="(max-width: 560px)" srcset="${mobile}" ${pngSize(mobile)}>
<img src="${href}" ${pngSize(href)} alt="${escapeText(text)}" loading="lazy" decoding="async">
</picture>
<figcaption>${escapeText(title)}</figcaption>
</figure>\n`;
    },
  },
});

export function content(path: string) {
  const tool = tools.find((t) => t[0] === path);
  const formKind = tool?.[2] ?? (path === auditPath ? "audit" : undefined);
  const raw = blogPage(path) || path === "/tools/" ? "" : read(tool?.[3] ?? path.slice(1, -1));
  const parts = raw.split(/^# /m)[1]?.split("\n\n") ?? [];
  const [heading, lead, field, ...rest] = parts;
  if (raw && heading !== pages[path].h1) throw Error(path);
  const text = formKind ? rest.join("\n\n") : parts.slice(1).join("\n\n");
  const [label, example, button] =
    field
      ?.split("\n")[0]
      .replace(/^> /, "")
      .replaceAll("*", "")
      .trim()
      .split(" · ") ?? [];
  return {
    tool,
    formKind,
    lead,
    label,
    example,
    button,
    markdown: text,
    html: markdown
      .parse(text, { async: false })
      .replace("<h2>Частые вопросы</h2>", '<h2 id="faq">Частые вопросы</h2>'),
  };
}

export { tools };

export function previewId(path: string) {
  return path === "/" ? "home" : path.slice(1, -1).replaceAll("/", "-");
}

export const info = [
  ["/about/", "О проекте"],
  ["/how-it-works/", "Как работает"],
  ["/contacts/", "Контакты"],
  ["/privacy/", "Конфиденциальность"],
] as const;

export function articleInfo(path: string) {
  if (!articles.some((a) => a.url === path)) return null;
  const raw = read(path.slice(1, -1));
  const published = raw.match(/^Published (\S+)$/m)?.[1];
  const modified = raw.match(/^Modified (\S+)$/m)?.[1];
  for (const value of [published, modified]) {
    if (
      value &&
      (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d))?$/.test(
        value,
      ) ||
        isNaN(Date.parse(value)) ||
        (value.length === 10 &&
          !new Date(value).toISOString().startsWith(value)))
    )
      throw Error("Неверная дата статьи " + path);
  }
  if (
    modified &&
    (!published ||
      (published.length === 10 || modified.length === 10
        ? modified.slice(0, 10) < published.slice(0, 10)
        : Date.parse(modified) < Date.parse(published)))
  )
    throw Error("Проверьте даты " + path);
  const words = raw.split("\n# ")[1].match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  return {
    author: "Маякну",
    shortTitle: raw.match(/^ShortTitle (.+)$/m)?.[1],
    published,
    modified,
    minutes: Math.max(1, Math.ceil(words / 200)),
  };
}
