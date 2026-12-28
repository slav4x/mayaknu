import type { CheckResponse } from "./generated/api/types.gen";
import { goal } from "./metrika";
import { element } from "./report-ui";
import { indexRule } from "./seo-report";

type Metric = number | boolean | string | null;
const fields = {
  status: "Итоговый HTTP-код",
  redirects: "Переходы",
  destination: "Конечный адрес",
  loop: "Цикл редиректов",
  noindex: "Запрет индексации (noindex)",
  title: "Title",
  description: "Description",
  h1: "Первый H1",
  headings: "Количество H1",
  canonical: "Canonical",
  jsonErrors: "Ошибки синтаксиса JSON-LD",
  yandex: "Обход Яндексом",
  google: "Обход Google",
  ssl: "Действующий сертификат",
  dns: "IP-адрес найден",
  registration: "Домен зарегистрирован",
  sitemap: "Ошибки в картах сайта",
  duration: "Время HTTP-ответа",
  firstByte: "Первый байт (TTFB)",
};
type Field = keyof typeof fields;
type Values = Record<Field, Metric>;
type Snapshot = { version: 1; page: string; created: string; values: Values };
const names = Object.keys(fields) as Field[];
const digestPattern = /^[a-f0-9]{64}$/;

async function fingerprint(value: string) {
  if (!value) return "";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
}

async function snapshot(url: URL, reports: Map<string, CheckResponse>): Promise<Snapshot> {
  const values = Object.fromEntries(names.map((key) => [key, null])) as Values;
  for (const data of reports.values()) {
    const complete = data.stop === "complete";
    switch (data.kind) {
      case "availability": {
        if (data.stop === "loop") values.loop = true;
        const last = data.steps.at(-1);
        if (!complete || !last) break;
        values.loop = false;
        values.status = last.status;
        values.redirects = data.transitions;
        values.destination = await fingerprint(last.url);
        break;
      }
      case "speed": {
        if (!complete) break;
        values.duration = data.durationMs;
        values.firstByte = data.steps.at(-1)?.ttfbMs ?? null;
        const seo = data.seo;
        if (!seo || seo.status !== "ok") break;
        values.noindex = !!indexRule(seo);
        values.headings = seo.h1Count;
        values.jsonErrors = seo.jsonLdErrors;
        values.title = await fingerprint(seo.title);
        values.description = await fingerprint(seo.description);
        values.h1 = await fingerprint(seo.h1);
        values.canonical = await fingerprint(seo.canonical);
        break;
      }
      case "robots-txt":
        for (const { agent, access } of data.decisions) {
          if (access !== "unknown")
            values[agent === "YandexBot" ? "yandex" : "google"] = access === "allowed";
        }
        break;
      case "ssl":
        if (data.verdict !== "unknown") values.ssl = data.verdict === "valid";
        break;
      case "dns":
        if (complete) values.dns = data.answers.some((answer) =>
          answer.name === data.host && ["A", "AAAA"].includes(answer.type) && answer.records.length > 0);
        break;
      case "whois":
        if (complete && data.registration.status !== "unknown")
          values.registration = data.registration.status === "registered";
        break;
      case "sitemap":
        if (complete && !data.truncated)
          values.sitemap = data.maps.filter((map) => map.issue).length;
    }
  }
  return { version: 1, page: await fingerprint(url.href), created: new Date().toISOString(), values };
}

function validMetric(key: Field, value: unknown) {
  if (value === null) return true;
  switch (key) {
    case "status":
      return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599;
    case "duration": case "firstByte": case "redirects": case "headings": case "jsonErrors": case "sitemap":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    case "title": case "description": case "h1": case "canonical": case "destination":
      return typeof value === "string" && (key !== "destination" && !value || digestPattern.test(value));
    default:
      return typeof value === "boolean";
  }
}

function validSnapshot(data: unknown): data is Snapshot {
  if (!data || typeof data !== "object" || Object.keys(data).length !== 4) return false;
  const { version, page, created, values } = data as Partial<Snapshot>;
  return version === 1 && typeof page === "string" && digestPattern.test(page) &&
    typeof created === "string" && Number.isFinite(Date.parse(created)) && new Date(created).toISOString() === created &&
    !!values && typeof values === "object" && Object.keys(values).length === names.length &&
    names.every((key) => validMetric(key, values[key])) && names.some((key) => values[key] !== null);
}

function problem(key: Field, value: Metric) {
  switch (key) {
    case "loop": case "noindex": return value === true;
    case "status": return Number(value) >= 400;
    case "jsonErrors": case "sitemap": return Number(value) > 0;
    case "title": case "h1": case "description": return value === "";
    default: return value === false;
  }
}

function describe(key: Field, before: Metric, after: Metric) {
  if (key === "duration" || key === "firstByte") {
    const delta = Number(after) - Number(before);
    return before + " → " + after + " мс (" + (delta > 0 ? "+" : "") + delta + " мс)";
  }
  if (typeof before === "string")
    return !before ? "Появилось значение" : !after ? "Значение исчезло" : "Значение изменилось";
  const label = (v: Metric) => typeof v === "boolean" ? v ? "Да" : "Нет" : String(v);
  return label(before) + " → " + label(after);
}

function compare(before: Snapshot, after: Snapshot) {
  const date = (s: Snapshot) => new Date(s.created).toLocaleString("ru-RU");
  const box = element("div", "comparison");
  box.append(element("h3", "", "Изменения с прошлого аудита"),
    element("small", "", date(before) + " → " + date(after)));
  const groups = [
    { name: "Новые замечания", tone: "bad", list: [] as string[] },
    { name: "Исправлено", tone: "good", list: [] as string[] },
    { name: "Другие изменения", tone: "warn", list: [] as string[] },
  ];
  const missing = [];
  for (const key of names) {
    const a = before.values[key], b = after.values[key];
    if (a === null || b === null) {
      missing.push(fields[key]);
      continue;
    }
    if (a === b) continue;
    const was = problem(key, a), now = problem(key, b);
    const group = groups[was === now ? 2 : now ? 0 : 1];
    group.list.push(fields[key] + " · " + describe(key, a, b));
  }
  if (missing.length === names.length)
    box.append(element("p", "", "Нет общих показателей. Повторите незавершённые проверки."));
  else if (groups.every((g) => !g.list.length))
    box.append(element("p", "", "Сопоставимые показатели не изменились."));
  for (const { name, list, tone } of groups) {
    if (!list.length) continue;
    const heading = element("h4", "", name);
    heading.dataset.tone = tone;
    const items = element("ul", "");
    for (const text of list) items.append(element("li", "", text));
    box.append(heading, items);
  }
  if (missing.length)
    box.append(element("p", "", "Недостаточно данных для сравнения · " + missing.join(", ")));
  box.append(element("small", "", "Время ответа зависит от нагрузки и сети. Сверьте несколько замеров."));
  return box;
}

const baselines = new WeakMap<HTMLElement, Snapshot>();

export function comparisonPanel(out: HTMLElement, url: URL, signal: AbortSignal) {
  const reports = new Map<string, CheckResponse>();
  const root = element("section", "snapshot");
  const controls = element("div", "controls");
  const save = element("button", "", "Сохранить снимок");
  const load = element("button", "", "Сравнить со снимком");
  const clear = element("button", "", "Убрать сравнение");
  const input = element("input", "ym-disable-keys");
  input.type = "file";
  input.accept = ".json,application/json";
  input.hidden = true;
  const result = element("div", "");
  result.setAttribute("aria-live", "polite");
  controls.append(save, load, clear, input);
  root.append(controls, element("small", "", "Снимок JSON остаётся у вас. Сравнение выполняется в браузере."), result);
  root.hidden = true;
  let revision = 0;
  let current: Snapshot;
  function show() {
    const baseline = baselines.get(out);
    clear.hidden = !baseline;
    result.replaceChildren();
    if (baseline) result.append(compare(baseline, current));
  }
  save.onclick = () => {
    const a = element("a", "");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(current)], { type: "application/json" }));
    a.download = "mayaknu-audit-" + current.created.replaceAll(":", "-") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    goal("audit_snapshot_save", "audit");
  };
  clear.onclick = () => {
    revision++;
    baselines.delete(out);
    show();
    load.focus();
  };
  load.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const request = ++revision;
    const error = (text: string) => {
      show();
      result.prepend(element("p", "snapshot-error", text));
    };
    if (file.size > 16384) return error("Снимок слишком большой. Выберите JSON до 16 КиБ.");
    try {
      const data: unknown = JSON.parse(await file.text());
      if (request !== revision || signal.aborted) return;
      if (!validSnapshot(data)) return error("Нужен JSON-снимок аудита Маякну версии 1.");
      if (data.page !== current.page)
        return error("Снимок другой страницы. Проверьте адрес, включая параметры.");
      baselines.set(out, data);
      show();
      goal("audit_snapshot_compare", "audit");
    } catch {
      if (request === revision && !signal.aborted) error("Не удалось прочитать файл. Выберите JSON-снимок аудита.");
    }
  };
  return {
    root, reports,
    pause() {
      revision++;
      root.hidden = true;
    },
    async update() {
      if (!crypto.subtle) return;
      const request = ++revision;
      const next = await snapshot(url, new Map(reports));
      if (request !== revision || signal.aborted) return;
      current = next;
      if (baselines.get(out)?.page !== current.page) baselines.delete(out);
      save.disabled = names.every((key) => current.values[key] === null);
      show();
      root.hidden = save.disabled && clear.hidden;
    },
  };
}
