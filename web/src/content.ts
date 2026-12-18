import { readFileSync } from "node:fs";
import { tools } from "./tools";
import { marked } from "marked";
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
      "Инструкции для владельцев сайтов. Как проверить доступность страницы, разобраться с HTTPS и выяснить, куда пропадают заявки с формы.",
  },
};
const read = (file: string) =>
  readFileSync("../docs/copy/" + file + ".md", "utf8");
export const articles = Array.from(
  read("README").matchAll(/\]\((blog\/[\w-]+)\.md\) \| [^|]+\| (.+?) \|/g),
  (m) => ({ url: "/" + m[1] + "/", excerpt: m[2] }),
);
export function content(path: string) {
  const tool = tools.find((t) => t[0] === path);
  const raw = path === "/blog/" ? "" : read(tool?.[3] ?? path.slice(1, -1));
  const parts = raw.split(/^# /m)[1]?.split("\n\n") ?? [];
  const [heading, lead, field, ...rest] = parts;
  if (raw && heading !== pages[path].h1) throw Error(path);
  const text = tool ? rest.join("\n\n") : parts.slice(1).join("\n\n");
  for (const match of text.matchAll(/\]\((\/[^)]+)\)/g))
    if (!pages[match[1]]) throw Error(match[1]);
  const [label, example, button] =
    field
      ?.split("\n")[0]
      .replace(/^> /, "")
      .replaceAll("*", "")
      .trim()
      .split(" · ") ?? [];
  return {
    tool,
    lead,
    label,
    example,
    button,
    markdown: text,
    html: marked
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
      (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/.test(value) ||
        isNaN(Date.parse(value)))
    )
      throw Error("Неверная дата статьи " + path);
  }
  if (modified && (!published || Date.parse(modified) < Date.parse(published)))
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
