import { checkTarget, interrupted, runCheck } from "./check";
import type { CheckResponse } from "./generated/api/types.gen";
import { goal } from "./metrika";
import { renderReport } from "./report";
import { element } from "./report-ui";
import { tools } from "./tools";
import "./audit.css";

function finding(data: CheckResponse, report: HTMLElement) {
  const heading = report.querySelector("h2")?.textContent ?? "Результат проверки";
  if (data.kind === "robots-txt") {
    if (data.decisions.some((decision) => decision.access === "disallowed"))
      return "Обход страницы ограничен";
    return data.stop === "complete" ? "Обход страницы разрешён" : "Правила обхода определены не полностью";
  }
  if (data.kind === "sitemap") {
    const read = data.maps.filter((map) => map.issue === "").length;
    return read ? "Карт прочитано: " + read : "Не удалось прочитать карту сайта";
  }
  if (data.kind === "speed" && data.stop === "complete")
    return "HTTP-ответ за " + data.durationMs.toLocaleString("ru-RU") + " мс";
  if ("steps" in data && data.kind !== "speed" && data.stop === "complete")
    return "HTTP " + data.steps.at(-1)?.status + " · " + heading;
  return heading;
}

export async function renderAudit(
  out: HTMLElement,
  raw: string,
  url: URL,
  signal: AbortSignal,
  transfer: (target: string) => void,
) {
  const title = element("h2", "audit-title", "Сводка аудита");
  title.tabIndex = -1;
  const progress = element("p", "audit-progress", "Запускаем проверки…");
  progress.setAttribute("role", "status");
  const list = element("div", "audit-list");
  const rows = tools.map(([path, name, kind]) => {
    const row = element("div", "audit-check");
    const label = element("strong", "", name);
    const outcome = element("span", "audit-outcome", "Ожидает запуска");
    row.append(label, outcome);
    list.append(row);
    return { path, kind, row, label, outcome };
  });
  out.replaceChildren(title, element("p", "audit-address", url.origin + url.pathname), progress, list);
  title.focus();

  let finished = 0;
  let completed = 0;
  let reports = 0;
  const queue = rows.values();
  async function runQueue() {
    for (const { path, kind, row, label, outcome } of queue) {
      if (signal.aborted) return;
      outcome.textContent = "Проверяем…";
      const target = kind === "sitemap" ? url.origin : checkTarget(kind, raw, url);
      try {
        const result = await runCheck(kind, target, signal);
        if (signal.aborted) return;
        if (result.data) {
          const data = result.data;
          const report = element("div", "audit-report");
          renderReport(report, data, url.hostname);
          const details = element("details", "audit-details");
          const summary = element("summary", "audit-check");
          summary.dataset.tone = report.dataset.tone;
          outcome.textContent = finding(data, report);
          const link = element("a", "audit-tool-link", "Открыть чекер «" + label.textContent + "»");
          link.href = path;
          link.dataset.checkTarget = target;
          report.append(link);
          for (const link of report.querySelectorAll<HTMLAnchorElement>("a[data-check-target]")) {
            link.onclick = (event) => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                transfer(link.dataset.checkTarget ?? "");
            };
          }
          summary.append(label, outcome);
          details.append(summary, report);
          row.replaceWith(details);
          reports++;
          if (data.stop === "complete") completed++;
        } else {
          outcome.textContent = result.error;
          row.dataset.tone = "warn";
        }
      } catch {
        if (signal.aborted) return;
        outcome.textContent = interrupted;
        row.dataset.tone = "warn";
      }
      finished++;
      progress.textContent = finished === rows.length
        ? completed === rows.length
          ? "Проверки завершены."
          : `Полностью завершено ${completed} из ${rows.length} проверок.`
        : `Проверяем сайт. Обработано ${finished} из ${rows.length} проверок.`;
    }
  }

  // Keep below the API limit of three simultaneous checks per domain.
  await Promise.all([runQueue(), runQueue()]);
  if (signal.aborted) return;
  if (completed === rows.length) goal("check_result", "audit", "complete");
  else goal("check_error", "audit", reports ? "partial" : "error");
}
