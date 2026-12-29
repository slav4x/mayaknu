import { interrupted, runCheck } from "./check";
import { checkFinished, reportOutcome } from "./metrika";
import { markup, metadata, social, headers, bots } from "./page-reports";
import { element, line, panel } from "./report-ui";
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
  checkFinished(kind, complete ? "complete" : "partial");
  return card;
}
