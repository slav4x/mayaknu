import { interrupted, parseAddress, runCheck } from "./check";
import { downloadCSV } from "./csv";
import type { CheckResponse } from "./generated/api/types.gen";
import { checkStarted, checkFinished, goal } from "./metrika";
import { errors, status } from "./report";
import { element } from "./report-ui";

type Speed = Extract<CheckResponse, { kind: "speed" }>;
type Links = NonNullable<Speed["links"]>;
type Item = Links["items"][number];
interface Result {
  message: string;
  tone: "good" | "warn" | "bad";
  codes?: string;
  finalUrl?: string;
  missing?: boolean;
  redirects?: boolean;
}

function describe(data: CheckResponse): Result {
  if (!("steps" in data)) return { message: interrupted, tone: "warn" };
  const last = data.steps.at(-1);
  const codes = data.steps.map((step) => step.status).join(" → ");
  const redirects = data.transitions > 0;
  if (!last || data.stop !== "complete") {
    const message = data.stop === "loop" ? "Цикл переходов" : errors[data.stop] ?? "Проверка прервана";
    return { message, tone: "warn", codes, redirects };
  }
  const missing = last.status === 404 || last.status === 410;
  return {
    message: status(last.status), finalUrl: last.url, codes, redirects, missing,
    tone: missing ? "bad" : last.status >= 300 || redirects ? "warn" : "good",
  };
}

function createRow(item: Item) {
  const label = element("label", "link-row");
  const checkbox = element("input", "ym-disable-keys");
  checkbox.type = "checkbox";
  const name = element("span", "");
  name.append(
    element("strong", "", item.text || "Без текста"),
    element("span", "", item.url),
    element("small", "", (item.external ? "Внешняя" : "Внутренняя") + " · строка " + item.line),
  );
  const answer = element("span", "");
  label.append(checkbox, name, answer);
  return { item, label, checkbox, answer, result: undefined as Result | undefined };
}
type Row = ReturnType<typeof createRow>;

export function initBrokenLinks(initial: string) {
  const form = document.querySelector<HTMLFormElement>("form[data-kind=broken-links]")!;
  const input = form.querySelector("input")!;
  const submit = form.querySelector("button")!;
  const out = document.querySelector<HTMLElement>("#result")!;
  const title = out.querySelector("h2")!;
  const source = out.querySelector<HTMLElement>(".link-source")!;
  const picker = out.querySelector<HTMLElement>(".link-picker")!;
  const message = picker.querySelector<HTMLElement>('[role="status"]')!;
  const list = picker.querySelector<HTMLElement>(".link-rows")!;
  const filter = picker.querySelector("select")!;
  const first = picker.querySelector<HTMLButtonElement>("#links-first")!;
  const run = picker.querySelector<HTMLButtonElement>("#links-run")!;
  const save = picker.querySelector<HTMLButtonElement>("#links-csv")!;
  const batch = picker.querySelector<HTMLAnchorElement>("a[data-check-target]")!;
  let rows: Row[] = [];
  let pageUrl = "";
  let controller: AbortController | undefined;
  let checking = false;
  let retryAt = 0;
  let timer: number | undefined;

  function visible({ item, result }: Row) {
    switch (filter.value) {
      case "missing": return !!result?.missing;
      case "redirects": return !!result?.redirects;
      case "unchecked": return !result;
      case "external": return item.external;
      case "internal": return !item.external;
      default: return true;
    }
  }

  function render() {
    const count = rows.filter((row) => row.checkbox.checked).length;
    const checked = rows.filter((row) => row.result).length;
    const missing = rows.filter((row) => row.result?.missing);
    batch.hidden = checking || !missing.length;
    batch.dataset.checkTarget = missing.slice(0, 5).map(row => row.item.url).join("\n");
    batch.textContent = missing.length > 5 ? "Перепроверить первые 5 битых ссылок →" : "Перепроверить битые ссылки списком →";
    const shown = rows.filter(visible);
    const remaining = Math.ceil((retryAt - Date.now()) / 1000);
    const waiting = remaining > 0;
    filter.disabled = checking;
    first.disabled = checking || !shown.length;
    first.textContent = count ? "Снять выбор" : shown.length > 5 ? "Выбрать первые 5" : "Выбрать все";
    save.disabled = checking || !checked;
    run.disabled = !checking && (!count || waiting);
    run.textContent = checking ? "Остановить" : "Проверить выбранные";
    message.textContent = (waiting ? "Лимит Маякну. Повтор через " + remaining + " с. " : "") +
      (shown.length ? "Выбрано " + count + " из 5" : "По этому фильтру ссылок нет") +
      " · Обработано " + checked + " из " + rows.length + " · Битых " + missing.length;
    for (const row of rows) {
      if (!checking) row.label.hidden = !visible(row);
      row.checkbox.disabled = checking || (!row.checkbox.checked && count >= 5);
    }
    window.clearTimeout(timer);
    if (waiting) timer = window.setTimeout(render, 1000);
  }

  function reset() {
    controller?.abort();
    window.clearTimeout(timer);
    checking = false;
    rows = [];
    list.replaceChildren();
    submit.disabled = false;
    picker.hidden = out.hidden = true;
    filter.value = "all";
    source.textContent = "";
    input.setCustomValidity("");
  }

  input.value = initial;
  input.oninput = reset;
  submit.disabled = false;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const parsed = parseAddress(input.value);
    if (!parsed) {
      input.setCustomValidity(errors.invalid_input);
      input.reportValidity();
      return;
    }
    reset();
    const { signal } = controller = new AbortController();
    checkStarted("broken-links", parsed.url);
    submit.disabled = true;
    out.hidden = false;
    title.textContent = "Ищем ссылки…";
    out.focus();
    let outcome: "complete" | "partial" | "error" = "error";
    try {
      const { data, error } = await runCheck("speed", parsed.raw, signal, { links: true });
      if (signal.aborted) return;
      if (data?.kind !== "speed") {
        title.textContent = error ?? interrupted;
        return;
      }
      const last = data.steps.at(-1);
      const links = data.links;
      if (last) outcome = "partial";
      if (!links || links.status !== "ok") {
        title.textContent = "Не удалось получить ссылки";
        source.textContent = links?.status === "not_html" ? "Сервер вернул другой тип документа."
          : links?.status === "too_large" || data.stop === "body_limit" ? "Страница больше 2 МиБ."
          : data.stop === "http_status" && last ? "HTTP " + last.status + " · " + status(last.status)
          : errors[data.stop] ?? "Не удалось прочитать HTML страницы.";
        return;
      }
      outcome = links.truncated ? "partial" : "complete";
      pageUrl = last!.url;
      rows = links.items.map(createRow);
      title.textContent = rows.length ? "Ссылок для проверки — " + rows.length : "Подходящих ссылок не найдено";
      source.textContent = pageUrl + (links.truncated ? " · Показаны первые 100 адресов" : "") +
        (links.skippedQueries ? " · Пропущено с параметрами — " + links.skippedQueries : "");
      if (!rows.length) return;
      for (const row of rows) {
        row.checkbox.onchange = render;
        list.append(row.label);
      }
      picker.hidden = false;
      render();
    } catch {
      if (!signal.aborted) title.textContent = interrupted;
    } finally {
      if (!signal.aborted) {
        submit.disabled = false;
        checkFinished("broken-links", outcome);
      }
    }
  };

  filter.onchange = () => {
    for (const row of rows) row.checkbox.checked = false;
    render();
  };
  first.onclick = () => {
    const select = !rows.some((row) => row.checkbox.checked);
    rows.filter(visible).forEach((row, i) => row.checkbox.checked = select && i < 5);
    render();
  };

  function update(row: Row, result: Result) {
    row.result = result;
    row.answer.dataset.tone = result.tone;
    row.answer.replaceChildren(element("strong", "", [result.codes, result.message].filter(Boolean).join(" · ")));
    if (result.finalUrl && result.redirects)
      row.answer.append(element("small", "", result.finalUrl));
    row.checkbox.checked = false;
  }

  run.onclick = async () => {
    if (checking) {
      controller?.abort();
      checking = submit.disabled = false;
      render();
      return;
    }
    goal("links_check", "broken-links");
    const selected = rows.filter((row) => row.checkbox.checked);
    const { signal } = controller = new AbortController();
    checking = submit.disabled = true;
    render();
    const queue = selected.values();
    async function worker() {
      for (const row of queue) {
        if (signal.aborted || retryAt > Date.now()) return;
        try {
          const { data, error, retryAfter } = await runCheck("redirects", row.item.url, signal);
          if (signal.aborted) return;
          if (retryAfter) retryAt = Math.max(retryAt, Date.now() + retryAfter * 1000);
          update(row, data ? describe(data) : { message: retryAfter ? "Лимит Маякну" : error ?? interrupted, tone: "warn" });
        } catch {
          if (signal.aborted) return;
          update(row, { message: interrupted, tone: "warn" });
        }
        render();
      }
    }
    await Promise.all([worker(), worker()]);
    if (signal.aborted) return;
    checking = submit.disabled = false;
    filter.value = "all";
    render();
  };
  save.onclick = () => {
    const records = [["Страница", "Строка", "Текст", "Тип", "Ссылка", "Коды HTTP", "Конечный адрес", "Результат"]];
    for (const { item, result } of rows) {
      if (!result) continue;
      records.push([pageUrl, String(item.line), item.text, item.external ? "Внешняя" : "Внутренняя",
        item.url, result.codes ?? "", result.finalUrl ?? "", result.message]);
    }
    downloadCSV(records, "mayaknu-links.csv");
    goal("links_export", "broken-links");
  };
  return reset;
}
