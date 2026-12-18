export type Step = {
  url: string;
  status: number;
  to: string | null;
  ttfbMs: number | null;
  queryChanged: boolean;
};
type Cert = {
  notBefore: string;
  notAfter: string;
  issuer: string;
  names: string[];
  nameMatch: boolean;
  period: string;
  chain: string;
  truncated: boolean;
};
type Report = {
  startedAt: string;
  location: string;
  durationMs: number;
  stop: string;
  stage: string;
  stoppedAt: string | null;
  loopTo: number | null;
} & (
  | {
      kind: "ssl";
      host: string;
      verdict: string;
      checkedAt: string;
      certificate: Cert | null;
    }
  | {
      kind: "availability" | "http-status" | "redirects";
      steps: Step[];
      transitions: number;
    }
);
export const errors: Record<string, string> = {
  blocked: "Переход на закрытый адрес заблокирован",
  forbidden: "Разрешены только общедоступные сайты на стандартных портах",
  invalid_input: "Проверьте адрес. Пример — https://example.com/catalog",
  rate_limited: "Слишком много проверок. Повторите через минуту.",
  unavailable: "Маякну временно не может завершить проверку. Повторите позже.",
  dns_error: "Не удалось определить IP-адрес домена",
  connect_error: "Не удалось подключиться к серверу",
  tls_error: "Не удалось установить защищённое соединение",
  timeout: "Сервер не ответил вовремя",
  http_error: "Не удалось прочитать ответ сервера",
  missing_location: "Сервер не указал адрес перехода",
  invalid_location: "Некорректный адрес перенаправления",
  limit: "Достигнут лимит в 10 переходов",
  too_large: "Слишком длинный адрес",
};
const date = (v: string) =>
  new Date(v).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "long",
  });
function left(ms: number) {
  if (ms <= 0) return "Срок истёк";
  const minutes = ms / 60000;
  const time =
    minutes >= 1440
      ? Math.floor(minutes / 1440) + " дн."
      : minutes >= 60
        ? Math.floor(minutes / 60) + " ч."
        : minutes >= 1
          ? Math.floor(minutes) + " мин."
          : "меньше минуты";
  return (minutes <= 14 * 1440 ? "Скоро истекает · " : "Осталось ") + time;
}
function status(code: number) {
  const codes: Record<number, string> = {
    204: "Успешный ответ без содержимого",
    401: "Требуется вход",
    403: "Доступ ограничен",
    404: "Страница не найдена",
    410: "Страница удалена",
    429: "Сайт ограничил частоту запросов",
  };
  return (
    codes[code] ??
    (code >= 500
      ? "Ошибка сервера"
      : code >= 400
        ? "Запрос отклонён"
        : code >= 300
          ? "Ответ сервера"
          : code >= 200
            ? "Страница доступна"
            : "Информационный ответ")
  );
}
type Tone = "good" | "warn" | "bad";
type HttpReport = Extract<Report, { steps: Step[] }>;
type SSLReport = Extract<Report, { kind: "ssl" }>;
const ms = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("ru-RU") + " мс";
function element(tag: string, cls: string, text = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
function line(label: string, value: string) {
  const row = element("div", "fact");
  row.append(element("span", "", label), element("div", "", value));
  return row;
}
function metrics(out: HTMLElement, items: [string, string][]) {
  const grid = element("div", "metrics");
  for (const [label, value] of items) {
    const cell = element("div", "metric");
    cell.append(element("span", "", label), element("strong", "", value));
    grid.append(cell);
  }
  out.append(grid);
}
function tone(code: number): Tone {
  return code >= 200 && code < 300
    ? "good"
    : code >= 400 && ![401, 403, 429].includes(code)
      ? "bad"
      : "warn";
}
function route(out: HTMLElement, r: HttpReport) {
  const list = element("ol", "route");
  r.steps.forEach((s, i) => {
    const next = r.steps[i + 1];
    const item = element("li", "hop");
    if (r.loopTo === i + 1) item.classList.add("loop");
    const badge = element("strong", "code", String(s.status));
    badge.dataset.tone = tone(s.status);
    const desc = element("div", "hop-main");
    desc.append(element("div", "address", s.url));
    const notes: string[] = [];
    if (s.to) {
      notes.push(
        [301, 308].includes(s.status)
          ? "Постоянный переход"
          : "Временный переход",
      );
      if (new URL(s.to).hostname !== new URL(s.url).hostname)
        notes.push("смена домена");
      if (s.to.startsWith("http:") && s.url.startsWith("https:"))
        notes.push("переход на HTTP");
      if (s.queryChanged) notes.push("изменились скрытые параметры");
    } else if (!next && r.stop === "complete") notes.push("Конечный адрес");
    if (r.loopTo === i + 1) notes.push("начало цикла");
    desc.append(element("small", "", notes.join(" · ")));
    if (s.to && !next) desc.append(element("small", "address", "→ " + s.to));
    item.append(
      element("span", "number", String(i + 1)),
      badge,
      desc,
      element("span", "timing", "TTFB " + ms(s.ttfbMs)),
    );
    list.append(item);
  });
  out.append(list);
}
function http(out: HTMLElement, r: HttpReport) {
  const first = r.steps[0],
    last = r.steps.at(-1),
    done = r.stop === "complete";
  if (!first || !last) return;
  const final = done ? String(last.status) : "—";
  if (r.kind === "redirects") {
    route(out, r);
  } else if (r.kind === "http-status") {
    const values: [string, string][] = [["Первый ответ", String(first.status)]];
    if (r.steps.length > 1 || !done) values.push(["Итоговый код", final]);
    values.push(
      ["Первый байт (TTFB)", ms(first.ttfbMs)],
      ["Переходы", String(r.transitions)],
    );
    metrics(out, values);
    if (r.steps.length > 1) route(out, r);
  } else {
    metrics(out, [
      [done ? "HTTP-код" : "Первый ответ", done ? final : String(first.status)],
      ["Время проверки", ms(r.durationMs)],
      ["Переходы", String(r.transitions)],
    ]);
  }
  if (
    done &&
    r.kind !== "redirects" &&
    (r.kind === "availability" || r.steps.length === 1)
  )
    out.append(line("Конечный адрес", last.url));
  if (!done) return;
  const hint =
    last.status === 404
      ? r.steps.length > 1
        ? "Перенаправление ведёт на отсутствующую страницу. Проверьте адрес назначения."
        : "Проверьте ссылку и попробуйте открыть главную страницу сайта."
      : last.status === 403
        ? "Сайт отклонил запрос Маякну. В вашем браузере он может открываться."
        : last.status >= 500
          ? "Повторите проверку позже. Если ошибка сохранится, передайте отчёт хостингу."
          : last.status === 429
            ? "Проверяемый сайт ограничил запросы. Повторите попытку позже."
            : "";
  if (hint) out.append(element("p", "advice", hint));
}
function certificate(out: HTMLElement, r: SSLReport) {
  const c = r.certificate;
  if (!c) return;
  const start = Date.parse(c.notBefore),
    end = Date.parse(c.notAfter),
    now = Date.parse(r.checkedAt);
  const pct = Math.min(
    100,
    Math.max(0, ((now - start) / Math.max(1, end - start)) * 100),
  );
  const duration = element("div", "duration");
  duration.append(
    element(
      "strong",
      "",
      c.period === "current" ? left(end - now) : "Период действия",
    ),
  );
  const bar = element("div", "lifetime");
  const fill = element("div", "");
  fill.style.width = pct + "%";
  bar.append(fill);
  const dates = element("div", "dates");
  dates.append(
    element("span", "", "Выдан\n" + date(c.notBefore)),
    element("span", "", "Действует до\n" + date(c.notAfter)),
  );
  duration.append(bar, dates);
  out.append(
    duration,
    line("Имя домена", c.nameMatch ? "Совпадает" : "Не совпадает"),
    line(
      "Цепочка доверия",
      c.chain === "trusted"
        ? "Подтверждена"
        : c.chain === "untrusted"
          ? "Не подтверждена"
          : "Не удалось проверить",
    ),
    line("Издатель", c.issuer),
  );
  const names = line(
    "Имена в сертификате",
    (c.names.join(", ") || "—") + (c.truncated ? " …" : ""),
  );
  if (c.names.length > 4) {
    const details = element("details", "");
    details.append(
      element(
        "summary",
        "",
        "Имена в сертификате (" +
          c.names.length +
          (c.truncated ? "+" : "") +
          ")",
      ),
      names,
    );
    out.append(details);
  } else out.append(names);
}
function headline(r: Report): [Tone, string] {
  if (r.stop !== "complete")
    return [
      "bad",
      r.stop === "loop"
        ? "Цикл с возвратом на шаг " + r.loopTo
        : (errors[r.stop] ?? "Проверка прервана"),
    ];
  if (r.kind === "ssl") {
    if (r.verdict !== "valid")
      return [
        "bad",
        r.certificate?.period === "expired"
          ? "Срок сертификата истёк"
          : r.certificate?.period === "future"
            ? "Сертификат ещё не действует"
            : r.certificate?.nameMatch === false
              ? "Имя домена не совпадает"
              : "Ошибка сертификата",
      ];
    return [
      Date.parse(r.certificate!.notAfter) - Date.parse(r.checkedAt) <=
      14 * 86400000
        ? "warn"
        : "good",
      "Сертификат действителен",
    ];
  }
  const code = r.steps.at(-1)!.status;
  if (r.kind === "redirects" && code >= 200 && code < 300) {
    const downgrade = r.steps.some(
      (s) => s.url.startsWith("https:") && s.to?.startsWith("http:"),
    );
    return downgrade
      ? ["warn", "Переход на незащищённый HTTP"]
      : [
          "good",
          r.transitions
            ? "Переходов — " + r.transitions
            : "Перенаправлений нет",
        ];
  }
  return [tone(code), status(code)];
}
export function renderReport(out: HTMLElement, r: Report, host: string) {
  const [state, title] = headline(r);
  out.dataset.tone = state;
  const header = element("div", "report-head");
  const identity = element("div", "identity");
  identity.append(element("small", "", host), element("h2", "", title));
  const symbol = element(
    "span",
    "symbol",
    state === "good" ? "✓" : state === "bad" ? "×" : "!",
  );
  symbol.setAttribute("aria-hidden", "true");
  header.append(symbol, identity);
  out.append(header);
  if (r.kind === "ssl") certificate(out, r);
  else http(out, r);
  if (r.stop !== "complete") {
    const stages: Record<string, string> = {
      tcp: "Подключение к серверу",
      dns: "Поиск IP-адреса",
      tls: "Защищённое соединение",
      http: "Ожидание ответа HTTP",
      redirect: "Перенаправление",
    };
    if (r.stop === "timeout") out.append(line("До таймаута", ms(r.durationMs)));
    out.append(line("Этап остановки", stages[r.stage] ?? r.stage));
    if (r.stoppedAt) out.append(line("Адрес", r.stoppedAt));
  }
  out.append(
    element(
      "small",
      "stamp",
      [
        r.location,
        date(r.startedAt),
        r.kind === "availability" && r.steps.length ? null : ms(r.durationMs),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
}
