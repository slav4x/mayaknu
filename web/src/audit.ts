import { comparisonPanel } from "./compare";
import { finding, type Finding } from "./audit-findings";
import { checkTarget, interrupted, runCheck, type CheckKind } from "./check";
import { checkFinished, goal, reportOutcome } from "./metrika";
import { renderReport } from "./report";
import { copyButton, element } from "./report-ui";
import { renderSeo, seoFinding } from "./seo-report";
import { pageTools, brokenLinksPath, emailPath, tools } from "./tools";
import "./audit.css";

function probe(kind: Row["kind"]) {
  if (kind === "seo") return "speed";
  return kind === "http-status" || kind === "redirects" ? "availability" : kind;
}

type Row = {
  kind: CheckKind | "seo";
  name: string;
  path?: string;
  box: HTMLElement;
  result?: Finding;
  outcome?: ReturnType<typeof reportOutcome>;
  retryAt?: number;
};

function recommendations(rows: Row[], usable: number) {
  const advice = element("div", "audit-advice");
  const ranked = rows.flatMap(({ result, name, box }) =>
    result?.action ? [{ ...result, name, box, action: result.action }] : [],
  ).sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  const items: string[] = [];
  if (!ranked.length) {
    const clear = rows.every((row) => row.result?.tone === "good");
    const text = clear ? "В этих проверках проблем не обнаружено."
      : !usable ? "Нет данных для вывода. Повторите проверку позже."
      : "Для части проверок есть ограничения. Откройте подробности в списке ниже.";
    advice.dataset.tone = clear ? "good" : "warn";
    advice.append(element("p", "audit-note", text));
    items.push(text);
  } else {
    advice.append(element("h3", "", "Что проверить в первую очередь"));
    const list = element("ol", "audit-priorities");
    for (const { name, box, text, action, tone } of ranked.slice(0, 3)) {
      const label = name + " · " + text;
      const item = element("li", "");
      item.dataset.tone = tone;
      const button = element("button", "", label);
      button.onclick = () => {
        const details = box.querySelector("details");
        if (!details) return;
        details.open = true;
        details.querySelector("summary")?.focus();
        details.scrollIntoView({ block: "start" });
      };
      item.append(button, element("p", "", action));
      list.append(item);
      items.push(label + "\n" + action);
    }
    advice.append(list);
  }
  return { advice, items };
}

export async function renderAudit(
  out: HTMLElement,
  raw: string,
  url: URL,
  submit: HTMLButtonElement,
  signal: AbortSignal,
  transfer: (target: string) => void,
) {
  const title = element("h2", "audit-title", "Сводка аудита");
  title.tabIndex = -1;
  const address = url.origin + url.pathname;
  const head = element("div", "audit-head");
  const identity = element("div", "identity");
  identity.append(title, element("p", "audit-address", address));
  const controls = element("div", "controls");
  head.append(identity, controls);
  const progress = element("p", "audit-progress", "Запускаем проверки…");
  progress.setAttribute("role", "status");
  const overview = element("div", "audit-overview");
  const list = element("div", "audit-list");
  const checks = [...tools, [undefined, "SEO и HTML", "seo"]] as const;
  const rows: Row[] = checks.map(([path, name, kind]) => {
    const box = element("div", "audit-item");
    const row = element("div", "audit-check");
    row.append(element("strong", "", name), element("span", "audit-outcome", "Ожидает запуска"));
    box.append(row);
    list.append(box);
    return { path, kind, name, box };
  });
  const comparison = comparisonPanel(out, url, signal);
  out.replaceChildren(head, progress, overview, comparison.root, list);
  title.focus();

  let busy = true;
  let stamp = "";
  let timer: number | undefined;
  signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
  function updateButtons() {
    window.clearTimeout(timer);
    let waiting = false;
    for (const row of rows) {
      const button = row.box.querySelector<HTMLButtonElement>(".audit-retry");
      if (!button) continue;
      const seconds = Math.ceil(((row.retryAt ?? 0) - Date.now()) / 1000);
      button.disabled = busy || seconds > 0;
      button.textContent = seconds > 0 ? "Повтор через " + seconds + " с" : "Повторить";
      button.setAttribute("aria-label", "Повторить проверку «" + row.name + "»" +
        (seconds > 0 ? " через " + seconds + " с" : ""));
      if (seconds > 0) waiting = true;
    }
    if (waiting) timer = window.setTimeout(updateButtons, 1000);
  }

  function summarize() {
    const complete = rows.filter((r) => r.outcome === "complete").length;
    const partial = rows.filter((r) => r.outcome === "partial").length;
    const usable = complete + partial;
    const status = "Получено " + usable + " из " + rows.length + " отчётов" +
      (partial ? " · Неполных — " + partial : "");
    progress.textContent = status;
    const { advice, items } = recommendations(rows, usable);
    overview.replaceChildren(advice);
    controls.replaceChildren();
    if (usable) {
      const summary = [
        "Маякну · Аудит сайта", address, stamp, status, "", ...items, "",
        ...rows.map((row) => row.name + " — " + row.result!.text),
      ].join("\n");
      controls.append(copyButton(overview, summary, "audit", "Скопировать сводку"));
    }
    updateButtons();
    void comparison.update();
    return complete === rows.length ? "complete" : usable ? "partial" : "error";
  }

  function show(row: Row, target: string, result: Awaited<ReturnType<typeof runCheck>>) {
    const { box, name, path, kind } = row;
    let data = result.data;
    if (data?.kind === "availability" && (kind === "http-status" || kind === "redirects"))
      data = { ...data, kind };
    if (data && data.kind !== (kind === "seo" ? "speed" : kind)) throw Error("Unexpected report kind");
    row.retryAt = result.retryAfter ? Date.now() + result.retryAfter * 1000 : undefined;
    const page = kind === "seo" && data?.kind === "speed" ? data : undefined;
    if (page) {
      row.result = seoFinding(page);
      row.outcome = !page.seo ? "error" : page.seo.status === "ok" ? "complete" : "partial";
    } else {
      row.outcome = data ? reportOutcome(data) : "error";
      row.result = data ? finding(data) : {
        tone: "warn", text: result.retryAfter ? "Лимит проверок Маякну" : result.error!,
      };
    }
    const summary = element(data ? "summary" : "div", "audit-check");
    summary.dataset.tone = row.result.tone;
    summary.append(element("strong", "", name), element("span", "audit-outcome", row.result.text));
    const retry = element("button", "audit-retry", "Повторить");
    retry.disabled = true;
    retry.onclick = () => repeat(row);
    if (!data) {
      summary.append(retry);
      box.replaceChildren(summary);
      return;
    }
    const report = element("div", "audit-report");
    if (page) renderSeo(report, page, row.result);
    else renderReport(report, data, url.hostname);
    const actions = element("div", "audit-actions");
    actions.append(retry);
    if (path) {
      const link = element("a", "audit-tool-link", "Открыть чекер «" + name + "»");
      link.href = path;
      actions.append(link);
    }
    if (kind === "seo") {
      for (const [path, name] of pageTools) {
        const link = element("a", "audit-tool-link", name);
        link.href = path;
        actions.append(link);
      }
    }
    if (kind === "seo" || kind === "dns") {
      const mail = kind === "dns";
      const link = element("a", "audit-tool-link", mail ? "Проверить почту домена" : "Найти битые ссылки");
      link.href = mail ? emailPath : brokenLinksPath;
      actions.append(link);
    }
    if (probe(kind) === "availability")
      actions.append(element("small", "", "Повтор обновит доступность, код ответа и редиректы."));
    if (probe(kind) === "speed")
      actions.append(element("small", "", "Повтор обновит скорость и отчёт «SEO и HTML»."));
    report.append(actions);
    for (const a of report.querySelectorAll<HTMLAnchorElement>("a[data-check-target], .audit-tool-link")) {
      a.onclick = (event) => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
          transfer(a.dataset.checkTarget ?? target);
      };
    }
    const details = element("details", "audit-details");
    details.open = !!box.querySelector("details[open]");
    details.append(summary, report);
    box.replaceChildren(details);
  }

  async function run(kind: CheckKind) {
    comparison.reports.delete(kind);
    const group = rows.filter((row) => probe(row.kind) === kind);
    const target = kind === "sitemap" ? url.origin : checkTarget(kind, raw, url);
    for (const { box } of group) {
      box.querySelector(".audit-outcome")!.textContent = "Проверяем…";
      box.setAttribute("aria-busy", "true");
    }
    try {
      const result = await runCheck(kind, target, signal, kind === "speed" ? { seo: true } : {});
      if (signal.aborted) return;
      if (!stamp && result.data) {
        const when = new Date(result.data.startedAt).toLocaleString("ru-RU", {
          dateStyle: "long", timeStyle: "long",
        });
        stamp = "Начало проверки · " + when + " · " + result.data.location;
      }
      for (const row of group) show(row, target, result);
      if (result.data) comparison.reports.set(kind, result.data);
    } catch {
      if (signal.aborted) return;
      for (const row of group) show(row, target, { error: interrupted, retryAfter: 0 });
    } finally {
      for (const { box } of group) box.removeAttribute("aria-busy");
    }
  }

  async function repeat(row: Row) {
    if (busy || signal.aborted) return;
    busy = submit.disabled = true;
    comparison.pause();
    goal("check_retry", "audit");
    controls.replaceChildren();
    overview.querySelector("textarea")?.remove();
    updateButtons();
    const kind = probe(row.kind);
    progress.textContent = kind === "availability"
      ? "Обновляем доступность, код ответа и редиректы…"
      : kind === "speed" ? "Обновляем скорость и отчёт «SEO и HTML»…"
      : "Повторяем проверку «" + row.name + "»…";
    await run(kind);
    if (signal.aborted) return;
    busy = submit.disabled = false;
    summarize();
    row.box.querySelector<HTMLElement>("summary, .audit-retry")?.focus({ preventScroll: true });
  }

  const queue = new Set(rows.map((row) => probe(row.kind))).values();
  async function runQueue() {
    for (const kind of queue) {
      if (signal.aborted) return;
      await run(kind);
      if (signal.aborted) return;
      progress.textContent = "Проверяем сайт. Обработано " +
        rows.filter((row) => row.outcome).length + " из " + rows.length + " проверок.";
    }
  }

  await Promise.all([runQueue(), runQueue()]);
  if (signal.aborted) return;
  busy = false;
  checkFinished("audit", summarize());
}
