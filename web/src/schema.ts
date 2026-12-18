import { marked } from "marked";
import { articles, pages, tools } from "./content";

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
  const tool = tools.find((t) => t[0] === path);
  const index = path === "/blog/";
  const crumbs = [
    { name: "Маякну", path: "/" },
    ...(!tool && !index ? [{ name: "Блог", path: "/blog/" }] : []),
    { name: h1, path },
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
    "@type": index ? "CollectionPage" : "WebPage",
    name: h1,
    url,
    description,
    inLanguage: "ru",
    isPartOf: ref("/#website"),
    mainEntity: ref("#main"),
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
  } else if (index) {
    graph.push({
      ...main,
      "@type": "Blog",
      blogPost: articles.map(({ url, excerpt }) => ({
        ...ref(url + "#main"),
        "@type": "BlogPosting",
        headline: pages[url].h1,
        url: absolute(url),
        description: excerpt,
      })),
    });
  } else {
    graph.push({
      ...main,
      "@type": "BlogPosting",
      headline: h1,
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
