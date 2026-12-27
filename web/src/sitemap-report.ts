import type { CheckResponse } from "./generated/api/types.gen";
import { batchPath } from "./tools";
import { element, line, metrics, panel } from "./report-ui";

type SitemapReport = Extract<CheckResponse, { kind: "sitemap" }>;

const sources = {
  direct: "Указана вручную",
  robots: "Найдена в robots.txt",
  default: "Стандартный адрес",
  index: "Дочерняя карта",
};

const issues: Record<string, string> = {
  not_checked: "Не проверена в пределах этого запуска",
  file_too_large: "Файл больше 2 МиБ",
  invalid_xml: "Ошибка синтаксиса XML",
  invalid_sitemap: "XML прочитан, но структура Sitemap некорректна",
  unsupported_format: "Ожидается XML-карта или индекс карт",
  nested_index: "Дочерний файл сам является индексом карт",
  http_status: "Файл не вернул HTTP 200",
  limit: "Больше пяти перенаправлений",
  loop: "Цикл перенаправлений",
};

export function renderSitemap(
  root: HTMLElement,
  report: SitemapReport,
  host: string,
  errors: Record<string, string>,
) {
  const checked = report.maps.filter((map) => map.issue !== "not_checked");
  const successful = checked.filter((map) => map.issue === "");
  const tone = report.truncated || successful.length !== checked.length
    ? successful.length ? "warn" : "bad"
    : "good";
  const card = panel(root, tone, "Результат проверки Sitemap", host, report.location, report.startedAt);
  metrics(card, [
    ["Файлов проверено", String(checked.length)],
    ["Карт прочитано", String(successful.length)],
    ["Проблемных файлов", String(checked.length - successful.length)],
  ]);
  if (report.robotsUrl) {
    const status = report.robotsStatus ? ` · HTTP ${report.robotsStatus}` : "";
    card.append(line("Поиск в robots.txt", report.robotsUrl + status));
    if (report.robotsIssue)
      card.append(element("p", "advice", "Не удалось прочитать robots.txt."));
  }
  if (report.truncated)
    card.append(element("p", "advice", "Проверка охватила часть файлов. За один запуск запрашиваем до 12 карт и индексов, в отчёте показываем до 50 адресов."));

  for (const map of report.maps) {
    const section = element("section", "sitemap-file");
    section.append(element("h3", "section-title address", map.url));
    section.append(element("small", "stamp", sources[map.source]));
    if (map.parent) section.append(line("Индекс", map.parent));
    if (map.finalUrl && map.finalUrl !== map.url)
      section.append(line("Конечный адрес", map.finalUrl));
    if (map.httpStatus !== null) section.append(line("Код ответа", "HTTP " + map.httpStatus));
    if (map.format) {
      section.append(line("Формат", map.format === "sitemapindex" ? "Индекс карт" : "XML-карта"));
      section.append(line(map.format === "sitemapindex" ? "Записей в индексе" : "URL в файле", String(map.entries)));
    }
    if (map.issue) {
      section.append(element("p", "advice", issues[map.issue] ?? errors[map.issue] ?? map.issue));
      if (map.httpStatus !== null) {
        const links = element("div", "actions");
        for (const [path, label] of [
          ["/tools/http-status/", "Проверить код ответа"],
          ["/tools/redirects/", "Проверить редиректы"],
        ]) {
          const link = element("a", "", label);
          link.href = path;
          link.dataset.checkTarget = map.url;
          links.append(link);
        }
        section.append(links);
      }
    } else {
      section.append(element("p", "", "Структура Sitemap корректна"));
      if (map.sampleUrls?.length) {
        const sample = element("details", "sitemap-sample");
        sample.append(element("summary", "", "Выбрать страницы для массовой проверки"));
        const selected = new Set<string>();
        const actions = element("div", "actions");
        const link = element("a", "", "Открыть список →");
        link.href = batchPath;
        actions.hidden = true;
        actions.append(link);
        for (const url of map.sampleUrls) {
          const label = element("label", "");
          const box = element("input", "ym-disable-keys");
          box.type = "checkbox";
          box.onchange = () => {
            if (box.checked) selected.add(url);
            else selected.delete(url);
            link.dataset.checkTarget = [...selected].join("\n");
            actions.hidden = !selected.size;
          };
          label.append(box, url);
          sample.append(label);
        }
        link.dataset.checkTarget = "";
        sample.append(actions);
        section.append(sample);
      }
    }
    card.append(section);
  }
}
