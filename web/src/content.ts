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
  const parts = raw.split("\n# ")[1]?.split("\n\n") ?? [];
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
