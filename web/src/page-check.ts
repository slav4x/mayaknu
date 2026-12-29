import { interrupted, runCheck } from "./check";
import { checkFinished, reportOutcome } from "./metrika";
import {
  markup,
  metadata,
  social,
  headers,
  bots,
  noindex,
} from "./page-reports";
import { element, guideLink, line, panel } from "./report-ui";
import { pageTools } from "./tools";

type Kind = (typeof pageTools)[number][2];
export function isPageKind(kind: string): kind is Kind {
  return pageTools.some((tool) => tool[2] === kind);
}

export async function renderPageCheck(
  out: HTMLElement,
  kind: Kind,
  raw: string,
  url: URL,
  signal: AbortSignal,
) {
  const failed = () => ({ error: interrupted, data: undefined });
  const [response, rules] = await Promise.all([
    runCheck(
      "speed",
      raw,
      signal,
      kind === "headers" ? {} : { seo: true },
    ).catch(failed),
    kind === "bot-access"
      ? runCheck("robots-txt", raw, signal).catch(failed)
      : undefined,
  ]);
  if (signal.aborted) return;
  out.replaceChildren();
  out.classList.add("page-report");
  const data = response.data?.kind === "speed" ? response.data : undefined;
  const robots = rules?.data?.kind === "robots-txt" ? rules.data : undefined;
  const source = data ?? robots;
  const last = data?.steps.at(-1);
  if (!source || (!last && (!robots || reportOutcome(robots) === "error"))) {
    out.dataset.tone = "bad";
    out.append(
      element(
        "h2",
        "",
        response.error ??
          rules?.error ??
          "Сервер не ответил. Проверьте адрес и доступность сайта.",
      ),
    );
    checkFinished(kind, "error");
    return;
  }
  const details = element("div", "page-details");
  const seo = data?.seo;
  let complete = data?.stop === "complete";
  function report(): ReturnType<typeof markup> {
    if (kind === "bot-access") {
      complete &&=
        !!robots &&
        reportOutcome(robots) === "complete" &&
        seo?.status === "ok";
      if (response.error || rules?.error)
        details.append(
          element("p", "page-note", response.error ?? rules?.error),
        );
      return bots(details, data, robots);
    }
    if (kind === "headers" && data && (complete || data.headers))
      return headers(details, data);
    if (!complete || !seo || seo.status !== "ok") {
      complete = false;
      return [
        seo?.status === "too_large" || data?.stop === "body_limit"
          ? "Страница больше 2 МиБ"
          : seo?.status === "not_html"
            ? "Сервер вернул не HTML"
            : "Не удалось получить HTML страницы",
        "warn",
      ];
    }
    if (kind === "schema") return markup(details, seo);
    if (kind === "meta-tags") return metadata(details, seo);
    return social(
      details,
      seo,
      last ? new URL(last.url).hostname : url.hostname,
      signal,
    );
  }
  const [title, tone] = report();
  const card = panel(
    out,
    tone,
    title,
    url.hostname,
    source.location,
    source.startedAt,
  );
  if (last) card.append(line("HTTP " + last.status, last.url));
  card.append(details);

  function reading() {
    if (last && [403, 404, 500, 502, 503, 504].includes(last.status))
      return guideLink(
        "oshibka-" + last.status,
        "Что делать при ошибке " + last.status,
      );
    if (kind === "headers") {
      const policy = data?.headers?.find(
        (h) => h.name === "Cache-Control",
      )?.value;
      if (!policy)
        return guideLink(
          "proverka-http-zagolovkov",
          "Как читать HTTP-заголовки",
        );
      return /(?:^|,)\s*max-age\s*=\s*"?[1-9]/i.test(policy) &&
        !/no-store|no-cache/i.test(policy)
        ? guideLink(
            "sayt-pokazyvaet-staruyu-versiyu",
            "Почему видна старая версия сайта",
          )
        : guideLink("cache-control", "Как настроить Cache-Control");
    }
    if (kind === "bot-access") {
      if (robots?.decisions.some((d) => d.access === "disallowed"))
        return guideLink(
          "robots-txt-user-agent-allow-disallow",
          "Как проверить запрет обхода в robots.txt",
        );
      const directives = [...(seo?.robots ?? []), ...(seo?.xRobotsTag ?? [])];
      return ["YandexBot", "Googlebot"].some((agent) =>
        noindex(directives, agent),
      )
        ? guideLink("noindex-x-robots-tag", "Как найти источник noindex")
        : guideLink(
            "poiskovik-ne-obhodit-stranitsu",
            "Почему поисковик не обходит страницу",
          );
    }
    if (seo?.status !== "ok")
      return guideLink(
        "proverka-http-zagolovkov",
        "Как проверить тип ответа сервера",
      );
    if (kind === "schema")
      return seo.jsonLdErrors ||
        seo.jsonLdBlocks?.some((block) => block.issues.length)
        ? guideLink("oshibki-json-ld", "Как исправить ошибки JSON-LD")
        : guideLink(
            "proverka-mikrorazmetki",
            "Как читать отчёт о микроразметке",
          );
    if (kind === "meta-tags")
      return seo.h1Count !== 1 ||
        !seo.h1 ||
        !seo.title ||
        !seo.description ||
        (seo.titleCount ?? 0) > 1 ||
        (seo.descriptionCount ?? 0) > 1
        ? guideLink(
            "title-description-h1",
            "Как проверить Title, Description и H1",
          )
        : guideLink("zagolovki-h1-h6", "Как проверить вложенность H1–H6");
    return !seo.ogImage || tone === "good"
      ? guideLink("net-prevyu-ssylki", "Почему у ссылки нет картинки")
      : guideLink("nastroyka-open-graph", "Как заполнить поля Open Graph");
  }
  out.append(reading());
  checkFinished(kind, complete ? "complete" : "partial");
  return card;
}
