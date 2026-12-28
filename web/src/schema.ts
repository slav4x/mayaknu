import { marked } from "marked";
import { articleInfo, previewId, blogPage, pages } from "./content";
import { catalog } from "./catalog";
import { auditPath, catalogPath, siteTools as tools } from "./tools";

function faqFromMarkdown(markdown: string) {
  const section = markdown
    .split(/^## Частые вопросы\s*$/m)[1]
    ?.split(/^## /m)[0];
  if (!section) return [];
  return section
    .split(/^### /m)
    .slice(1)
    .map((part) => {
      const [question, ...lines] = part.trim().split("\n");
      const answer = lines.join("\n").trim();
      if (!question || !answer) throw Error("Неполный ответ FAQ");
      return {
        "@type": "Question",
        name: question.trim(),
        acceptedAnswer: {
          "@type": "Answer",
          text: marked.parse(answer, { async: false }).trim(),
        },
      };
    });
}

export function structuredData(canonical: URL, markdown: string) {
  const path = canonical.pathname;
  const { h1, description } = pages[path];
  const url = canonical.href;
  const absolute = (ref: string) => new URL(ref, canonical).href;
  const ref = (id: string) => ({ "@id": absolute(id) });
  const tool = path === auditPath || tools.some((t) => t[0] === path);
  const index = blogPage(path);
  const directory = path === catalogPath;
  const article = articleInfo(path);
  const image = absolute("/og/" + previewId(path) + ".png");
  const author = {
    "@type": "Organization",
    name: "Маякну",
    url: absolute("/about/"),
  };
  const meta = (article: NonNullable<ReturnType<typeof articleInfo>>) => ({
    author,
    datePublished: article.published,
    dateModified: article.modified,
    timeRequired: "PT" + article.minutes + "M",
  });
  const crumbs = [
    { name: "Маякну", path: "/" },
    ...(tool && path !== "/" ? [{ name: "Инструменты", path: catalogPath }] : []),
    ...(article ? [{ name: "Блог", path: "/blog/" }] : []),
    { name: article?.shortTitle ?? h1, path },
  ];
  const site = {
    ...ref("/#website"),
    "@type": "WebSite",
    name: "Маякну",
    url: absolute("/"),
    inLanguage: "ru",
  };
  const page = {
    ...ref("#page"),
    "@type": index || directory
      ? "CollectionPage"
      : path === "/about/"
        ? "AboutPage"
        : path === "/contacts/"
          ? "ContactPage"
          : "WebPage",
    name: h1,
    url,
    description,
    inLanguage: "ru",
    isPartOf: ref("/#website"),
    ...(tool || index || article || directory ? { mainEntity: ref("#main") } : {}),
    image,
    ...(path !== "/" && { breadcrumb: ref("#breadcrumbs") }),
  };
  const graph: Record<string, unknown>[] = [site, page];
  if (path !== "/") {
    graph.push({
      ...ref("#breadcrumbs"),
      "@type": "BreadcrumbList",
      itemListElement: crumbs.map(({ name, path }, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name,
        item: absolute(path),
      })),
    });
  }
  const main = {
    ...ref("#main"),
    name: h1,
    url,
    description,
    inLanguage: "ru",
    image,
    mainEntityOfPage: ref("#page"),
  };
  if (tool) {
    graph.push({
      ...main,
      "@type": "WebApplication",
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any",
      browserRequirements: "JavaScript",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: 0, priceCurrency: "RUB" },
    });
    const questions = faqFromMarkdown(markdown);
    if (questions.length) {
      graph.push({
        ...ref("#faq"),
        "@type": "FAQPage",
        name: "Частые вопросы",
        inLanguage: "ru",
        isPartOf: ref("#page"),
        mainEntity: questions,
      });
    }
  } else if (directory) {
    graph.push({
      ...main,
      "@type": "ItemList",
      itemListElement: catalog.map(({ title, path }, i) => ({
        "@type": "ListItem", position: i + 1, name: title, url: absolute(path),
      })),
    });
  } else if (index) {
    graph.push({
      ...main,
      "@type": "Blog",
      blogPost: index.items.map(({ url, excerpt }) => ({
        ...ref(url + "#main"),
        "@type": "BlogPosting",
        headline: pages[url].h1,
        url: absolute(url),
        description: excerpt,
        image: absolute("/og/" + previewId(url) + ".png"),
        ...meta(articleInfo(url)!),
      })),
    });
  } else if (article) {
    graph.push({
      ...main,
      "@type": "BlogPosting",
      headline: h1,
      ...meta(article),
      isPartOf: ref("/blog/#main"),
      isAccessibleForFree: true,
    });
  }
  return {
    crumbs: path === "/" ? [] : crumbs.slice(0, -1),
    json: JSON.stringify({
      "@context": "https://schema.org",
      "@graph": graph,
    }).replaceAll("<", "\\u003c"),
  };
}
