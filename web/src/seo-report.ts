import type { Finding } from "./audit-findings";
import type { CheckResponse } from "./generated/api/types.gen";
import { element, line, panel } from "./report-ui";

type Speed = Extract<CheckResponse, { kind: "speed" }>;
type Seo = NonNullable<Speed["seo"]>;

const restrictions = {
  not_html: "Сервер вернул документ другого типа",
  too_large: "После распаковки страница больше 2 МиБ",
  unreadable: "Не удалось прочитать HTML",
};

export function indexRule(seo: Seo) {
  const sources = [];
  const restricted = (value: string) => value.split(",").some((part) => {
    // «none» в max-image-preview ограничивает картинку, а не индексацию страницы.
    const rule = part.trim().replace(/^(?:googlebot|yandexbot|yandex|\*):\s*/i, "");
    return /(?:^|\s)noindex(?:$|\s)/i.test(rule) || /^none(?:$|\s)/i.test(rule);
  });
  if (seo.xRobotsTag.some(restricted)) sources.push("X-Robots-Tag");
  if (seo.status === "ok" && seo.robots.some(restricted)) sources.push("meta robots");
  return sources.join(" и ");
}

export function seoFinding(data: Speed): Finding {
  const { seo, steps, stop } = data;
  const last = steps.at(-1);
  if (!seo) {
    const text = stop === "http_status" ? "HTML не проверен · HTTP " + last?.status
      : stop === "body_limit" ? "HTML не проверен · ответ больше 2 МиБ"
      : "HTML не проверен";
    return { tone: "warn", text };
  }
  const warn = (text: string, priority: number, action: string): Finding =>
    ({ tone: "warn", text, priority, action });
  const source = indexRule(seo);
  if (source)
    return warn("Запрет индексации в " + source, 35,
      "Сверьте, для каких роботов действует noindex или none. Если страница нужна в поиске, проверьте настройки индексации.");
  if (seo.status !== "ok") return { tone: "warn", text: restrictions[seo.status] };
  if (seo.canonicalCount > 1)
    return warn("Несколько canonical", 55, "Оставьте одну ссылку на основную версию страницы.");
  if (seo.canonicalCount && !seo.canonical)
    return warn("Некорректный canonical", 55, "Проверьте адрес основной версии в атрибуте href.");
  if (seo.canonical && seo.canonical !== last?.url)
    return warn("Canonical ведёт на другой адрес", 60, "Сверьте адрес с основной версией страницы. Для дубликатов это может быть ожидаемо.");
  if (!seo.title)
    return warn("Не заполнен title", 65, "Добавьте в head название страницы, которое отражает её содержание.");
  if (!seo.h1)
    return warn("Не найден заголовок H1 с текстом", 75, "Проверьте, есть ли основной заголовок в HTML до запуска JavaScript.");
  if (seo.jsonLdErrors)
    return warn("Ошибки синтаксиса JSON-LD", 80, "Проверьте блоки разметки в валидаторе.");
  if (!seo.description)
    return warn("Не заполнен description", 85, "Добавьте краткое описание страницы в meta description.");
  return { tone: "good", text: "Основные теги заполнены" };
}

function openGraph(card: HTMLElement, seo: Seo, host: string) {
  card.append(element("h3", "section-title", "Open Graph"));
  if (!seo.ogTitle && !seo.ogDescription && !seo.ogImage) {
    card.append(element("p", "stamp", "В HTML не найдены заголовок, описание и адрес изображения для карточки ссылки."));
    return;
  }
  const preview = element("div", "seo-preview");
  preview.append(
    element("small", "", host),
    element("strong", "", seo.ogTitle || "Не заполнен og:title"),
    element("span", "", seo.ogDescription || "Не заполнен og:description"),
  );
  card.append(preview, line("og:image", seo.ogImage || "Адрес не найден"),
    element("p", "stamp", "Пример по тегам страницы. Изображение не загружаем. Мессенджер может показать карточку иначе."));
}

function structuredData(card: HTMLElement, seo: Seo) {
  card.append(element("h3", "section-title", "JSON-LD"));
  if (!seo.jsonLdCount) {
    card.append(element("p", "stamp", "В исходном HTML нет блоков JSON-LD."));
    return;
  }
  card.append(line("Блоков разметки", String(seo.jsonLdCount)),
    line("Типы", seo.jsonLdTypes.join(", ") || "Не найдены"),
    line("Ошибок синтаксиса", String(seo.jsonLdErrors)));
  const validators = element("p", "stamp seo-validators", "Проверить поля разметки");
  const links = [
    ["Schema.org", "https://validator.schema.org/"],
    ["Яндекс", "https://webmaster.yandex.ru/tools/microtest/"],
    ["Google", "https://search.google.com/test/rich-results"],
  ];
  for (const [label, href] of links) {
    const link = element("a", "", label);
    link.href = href;
    link.rel = "noreferrer";
    validators.append(link);
  }
  card.append(validators);
}

export function renderSeo(out: HTMLElement, data: Speed, finding: Finding) {
  const last = data.steps.at(-1);
  const { seo } = data;
  const host = last ? new URL(last.url).hostname : "";
  const card = panel(out, finding.tone, finding.text, host, data.location, data.startedAt);
  if (finding.action) card.append(element("p", "advice", finding.action));
  if (!seo) {
    card.append(element("p", "stamp", "Для разбора нужен полный ответ страницы. Откройте отчёт «Скорость», чтобы увидеть этап остановки."));
    return;
  }
  if (last) card.append(line("Конечная страница", last.url), line("Ответ сервера", "HTTP " + last.status));
  card.append(element("h3", "section-title", "Директивы индексации"),
    line("X-Robots-Tag", seo.xRobotsTag.join(" · ") || "Нет заголовка"));
  if (seo.status === "ok")
    card.append(line("Meta robots", seo.robots.join(" · ") || "Нет директив"));
  if (seo.status !== "ok") {
    if (indexRule(seo)) card.append(element("p", "stamp", restrictions[seo.status]));
    return;
  }
  const canonical = seo.canonical || (seo.canonicalCount ? "Адрес не распознан" : "Не указан");
  card.append(
    line("Canonical", canonical + (seo.canonicalCount > 1 ? " · Всего тегов " + seo.canonicalCount : "")),
    element("p", "stamp", "Адреса показаны без параметров и фрагмента. Правила обхода исходного адреса — в отчёте robots.txt. Наличие страницы в поиске проверяйте в кабинете поисковой системы."),
    element("h3", "section-title", "Исходный HTML"),
    line("Title", seo.title || "Нет текста"),
    line("Description", seo.description || "Нет текста"),
    line("H1", seo.h1 || "Нет текста"),
    line("Количество H1", String(seo.h1Count)),
    element("p", "stamp", "Показываем первый H1. JavaScript при проверке не выполняется."),
  );
  openGraph(card, seo, host);
  structuredData(card, seo);
}
