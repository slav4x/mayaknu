import { interrupted, parseAddress, runCheck } from "./check";
import { compareDestination, publicAddress } from "./destination";
import type { CheckResponse } from "./generated/api/types.gen";
import { errors, status } from "./report";
import { element } from "./report-ui";

type BatchEvent = "start" | "result" | "partial" | "error" | "cancel" | "retry" | "export";
type Chain = Extract<CheckResponse, { kind: "availability" | "redirects" | "http-status" }>;
type Row = {
  number: number;
  source: URL;
  expected?: URL;
  data?: Chain;
  error?: string;
};

function parseRows(text: string) {
  if (text.length > 50 * (2 * 2048 + 2)) return "Список слишком длинный. Вставьте до 50 строк с повторами.";
  const rows: Row[] = [];
  const addresses = new Set<string>();
  const lines = text.trimEnd().split("\n");
  if (lines.length > 50) return "Вставьте до 50 строк с повторами.";
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const [first, second, ...extra] = line.split("\t").map((cell) => cell.trim());
    const source = parseAddress(first)?.url;
    const expected = second ? parseAddress(second)?.url : undefined;
    if (!source || (second && !expected) || extra.length || first.length > 2048 || second?.length > 2048)
      return "Строка " + (index + 1) + ". Укажите один адрес или два адреса в соседних столбцах.";
    addresses.add(source.href);
    if (addresses.size > 5) return "За один раз можно проверить до 5 разных исходных адресов.";
    rows.push({ number: index + 1, source, expected });
  }
  return rows.length ? rows : "Добавьте хотя бы один адрес.";
}

function result(row: Row) {
  const { data, expected, error } = row;
  const last = data?.stop === "complete" ? data.steps.at(-1) : undefined;
  const comparison = data && expected ? compareDestination(data, expected) : undefined;
  const mismatch = comparison?.match === false;
  const http = !!last && last.status >= 400;
  const loop = data?.stop === "loop";
  const issue = loop ? "Цикл редиректов" : data ? errors[data.stop] : error;
  const failed = !last || mismatch || http;
  const temporary = comparison && data?.steps.some(({ status }) => [302, 303, 307].includes(status));
  const reason = last
    ? [status(last.status), comparison?.message, temporary ? "Временный переход" : ""].filter(Boolean).join(". ")
    : issue ?? (data ? "Проверка не завершена" : "В очереди");
  const values = [
    String(row.number), publicAddress(row.source), expected ? publicAddress(expected) : "",
    last ? publicAddress(new URL(last.url)) : "", last ? String(last.status) : "",
    data ? String(data.transitions) : "", reason,
  ];
  return { values, failed, mismatch, http, loop, incomplete: !last };
}

function downloadCSV(records: string[][]) {
  const quote = (value: string) => {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = records.map((line) => line.map(quote).join(";")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "mayaknu.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function initBatch(initial: string, onEvent: (name: BatchEvent) => void) {
  const form = document.querySelector<HTMLFormElement>("form[data-kind=batch]")!;
  const input = form.querySelector("textarea")!;
  const submit = form.querySelector("button")!;
  const guide = form.querySelector<HTMLElement>("#batch-guide")!;
  const defaultGuide = guide.textContent;
  const out = document.querySelector<HTMLElement>("#result")!;
  const headline = out.querySelector("h2")!;
  const filter = out.querySelector("select")!;
  const table = out.querySelector("table")!;
  const headings = Array.from(table.querySelectorAll("th"), (cell) => cell.textContent ?? "");
  const empty = out.querySelector<HTMLElement>("#batch-empty")!;
  const stop = out.querySelector<HTMLButtonElement>("#batch-stop")!;
  const retry = out.querySelector<HTMLButtonElement>("#batch-retry")!;
  const download = out.querySelector<HTMLButtonElement>("#batch-download")!;
  let rows: Row[] = [];
  let active: AbortController | undefined;
  let retryAt = 0;
  let timer: number | undefined;

  function buttons() {
    const remaining = Math.ceil((retryAt - Date.now()) / 1000);
    submit.disabled = !!active || remaining > 0;
    retry.disabled = submit.disabled;
    guide.textContent = remaining > 0 ? "Лимит Маякну. Новый запуск через " + remaining + " с." : columnHint();
    retry.textContent = remaining > 0 ? "Повтор через " + remaining + " с" : "Повторить проблемные";
    if (remaining > 0) timer = window.setTimeout(buttons, 1000);
  }

  function visible() {
    return rows.map(result).filter((entry) => {
      switch (filter.value) {
        case "mismatch": return entry.mismatch;
        case "http": return entry.http;
        case "loop": return entry.loop;
        case "incomplete": return entry.incomplete;
        default: return true;
      }
    });
  }

  function render() {
    const done = rows.filter((row) => row.data || row.error).length;
    const issues = rows.filter((row) => result(row).failed).length;
    headline.textContent = active
      ? "Обработано " + done + " из " + rows.length
      : issues ? "Проблемные строки · " + issues + " из " + rows.length : "Все строки без ошибок";
    stop.hidden = !active;
    retry.hidden = !!active || !issues;
    const records = visible();
    table.hidden = !records.length;
    empty.hidden = !!records.length;
    download.disabled = !!active || !records.length;
    table.tBodies[0].replaceChildren(...records.map((record) => {
      const tr = element("tr", "");
      tr.dataset.tone = record.incomplete ? "warn" : record.failed ? "bad" : "good";
      record.values.forEach((value, i) => {
        const cell = element("td", "", value || "—");
        cell.dataset.label = headings[i];
        tr.append(cell);
      });
      return tr;
    }));
  }

  async function start(selected: Row[]) {
    const queue = new Map<string, Row[]>();
    for (const row of selected) {
      delete row.data;
      delete row.error;
      const key = row.source.href;
      if (!queue.has(key)) queue.set(key, []);
      queue.get(key)!.push(row);
    }
    const controller = new AbortController();
    active = controller;
    input.readOnly = true;
    filter.value = "all";
    out.hidden = false;
    buttons();
    render();
    out.focus();
    onEvent("start");
    const jobs = queue.entries();
    async function worker() {
      for (const [target, group] of jobs) {
        if (controller.signal.aborted || retryAt > Date.now()) break;
        try {
          const { data, error, retryAfter } = await runCheck("redirects", target, controller.signal);
          if (controller.signal.aborted) return;
          if (retryAfter) retryAt = Math.max(retryAt, Date.now() + retryAfter * 1000);
          for (const row of group) {
            if (data && "steps" in data && data.kind !== "speed") row.data = data;
            else row.error = retryAfter ? "Лимит проверок Маякну" : error ?? interrupted;
          }
        } catch {
          if (controller.signal.aborted) return;
          for (const row of group) row.error = interrupted;
        }
        render();
      }
    }
    await Promise.all([worker(), worker()]);
    if (controller.signal.aborted) return;
    for (const row of selected) {
      if (!row.data && !row.error) row.error = "Не проверено из-за лимита Маякну";
    }
    const useful = selected.some((row) => row.data?.steps.length);
    const complete = selected.every((row) => row.data?.stop === "complete" && row.data.steps.length);
    finish(complete ? "result" : useful ? "partial" : "error");
  }

  function finish(event: BatchEvent) {
    active = undefined;
    input.readOnly = false;
    buttons();
    render();
    onEvent(event);
  }

  function columnHint() {
    const rows = input.value.split("\n").filter((line) => line.trim());
    const pairs = rows.filter((line) => line.split("\t")[1]?.trim());
    return pairs.length
      ? "Строк в списке — " + rows.length + ". С ожидаемым адресом — " + pairs.length + "."
      : defaultGuide;
  }
  input.value = initial;
  buttons();
  input.oninput = () => {
    if (retryAt <= Date.now()) guide.textContent = columnHint();
    input.setCustomValidity("");
    out.hidden = true;
    rows = [];
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const parsed = parseRows(input.value);
    if (typeof parsed === "string") {
      input.setCustomValidity(parsed);
      input.reportValidity();
      return;
    }
    rows = parsed;
    void start(rows);
  };
  filter.onchange = render;
  stop.onclick = () => {
    active?.abort();
    for (const row of rows) {
      if (!row.data && !row.error) row.error = "Остановлено";
    }
    finish("cancel");
  };
  retry.onclick = () => {
    onEvent("retry");
    void start(rows.filter((row) => result(row).failed));
  };
  download.onclick = () => {
    downloadCSV([headings, ...visible().map((entry) => entry.values)]);
    onEvent("export");
  };
  return () => {
    active?.abort();
    clearTimeout(timer);
  };
}
