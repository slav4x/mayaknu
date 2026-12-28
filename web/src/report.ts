import type { CheckResponse } from "./generated/api/types.gen";
import { element, line, metrics, panel } from "./report-ui";
import { renderDNS } from "./dns-report";
import { renderSitemap } from "./sitemap-report";
import { renderWhois } from "./whois-report";

type SpeedReport = Extract<CheckResponse, { kind: "speed" }>;
type Report = Exclude<CheckResponse, { kind: "email" | "dns" | "robots-txt" | "sitemap" | "whois" | "speed" }>;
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
export function left(ms: number) {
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
export function status(code: number) {
  const codes: Record<number, string> = {
    204: "Успешный ответ без содержимого",
    206: "Частичный ответ",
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
type HttpReport = Exclude<Report, SSLReport>;
type SSLReport = Extract<Report, { kind: "ssl" }>;
const ms = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("ru-RU") + " мс";
const stages: Record<string, string> = {
  tcp: "Подключение к серверу",
  dns: "Поиск IP-адреса",
  tls: "Защищённое соединение",
  http: "Ожидание ответа HTTP",
  redirect: "Перенаправление",
  body: "Загрузка ответа",
};
function tone(code: number): Tone {
  return code >= 200 && code < 300
    ? "good"
    : code >= 400 && ![401, 403, 429].includes(code)
      ? "bad"
      : "warn";
}
function route(out: HTMLElement, r: HttpReport | SpeedReport) {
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
    } else if (!next && (r.stop === "complete" || r.stage === "body" || r.stop === "http_status")) {
      notes.push("Конечный адрес");
    }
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
    metrics(out, [
      ["Первый ответ", String(first.status)],
      ["Итоговый код", final],
      ["Переходы", String(r.transitions)],
    ]);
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
  const advice =
    c.period === "expired"
      ? "Установите продлённый сертификат на сервере и повторите проверку."
      : !c.nameMatch
        ? "Сверьте имя из проверяемой ссылки со списком имён в сертификате. Если используете www, проверьте обе версии адреса."
        : c.chain === "untrusted"
          ? "Проверьте, передаёт ли сервер промежуточные сертификаты и доверяет ли проверяющая система центру сертификации."
          : "";
  if (advice) out.append(element("p", "advice", advice));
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
function robots(root: HTMLElement, r: Extract<CheckResponse, { kind: "robots-txt" }>, host: string) {
  const tone: Tone = r.stop !== "complete"
    ? "warn"
    : r.decisions.some((d) => d.access === "disallowed") ? "warn" : "good";
  const out = panel(root, tone, "Обход страницы по robots.txt", host, r.location, r.startedAt);
  out.append(line("Страница", r.page), line("Файл robots.txt", r.robotsUrl));
  if (r.httpStatus !== null) out.append(line("Ответ файла", "HTTP " + r.httpStatus));
  const failure: Record<string, string> = {
    robots_too_large: "Файл больше 500 КиБ. Правила не удалось оценить в пределах проверки.",
    robots_http_error: "По этому HTTP-ответу нельзя надёжно определить правила обхода.",
    limit: "Файл перенаправляет запрос больше пяти раз.",
    loop: "Файл перенаправляет запрос по кругу.",
  };
  if (r.stop !== "complete" && r.stop !== "partial") {
    out.append(element("p", "advice", failure[r.stop] ?? errors[r.stop]));
  }
  const labels = {
    allowed: "Обход разрешён",
    disallowed: "Обход запрещён",
    unknown: "Решение не определено",
  };
  const reasons = {
    no_group: "Подходящей группы User-agent нет.",
    no_match: "В выбранной группе нет правила для этого URL.",
    no_file: "При таком HTTP-ответе робот считает, что файла с правилами нет.",
    unavailable: "Ответ файла не позволяет определить действующее правило.",
  };
  for (const decision of r.decisions) {
    const section = element("section", "robots-decision");
    const name = decision.agent === "YandexBot" ? "Яндекс (YandexBot)" : "Google (Googlebot)";
    section.append(element("h3", "section-title", name), element("strong", "", labels[decision.access]));
    if (decision.group) section.append(line("User-agent", decision.group));
    if (decision.rule) {
      section.append(line("Правило", decision.rule.directive + ": " + decision.rule.pattern));
      section.append(line("Строка", String(decision.rule.line)));
    } else if (decision.reason !== "rule") {
      section.append(element("p", "", reasons[decision.reason]));
    }
    out.append(section);
  }
  out.append(element("small", "stamp", "Время проверки · " + ms(r.durationMs)));
}

function speed(root: HTMLElement, r: SpeedReport, host: string) {
  const complete = r.stop === "complete";
  const last = r.steps.at(-1);
  const final = r.stage === "done" || r.stage === "body" ? last : undefined;
  const title = complete
    ? "Результат проверки скорости"
    : r.stop === "body_limit"
      ? "Достигнут лимит загрузки"
      : r.stop === "http_status" && final
        ? `HTTP ${final.status} · ${status(final.status)}`
        : r.stop === "timeout" && r.stage === "body"
          ? "Сервер не успел передать ответ целиком"
          : errors[r.stop] ?? "Не удалось завершить замер";
  const out = panel(root, complete ? "good" : "warn", title, host, r.location, r.startedAt);
  const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
  const bytes = r.transfer?.bytes;
  let size = "—";
  if (bytes !== undefined) {
    size = bytes >= 1024 ? number.format(bytes / 1024) + " КиБ" : number.format(bytes) + " Б";
  }
  metrics(out, [
    ["Общее время замера", ms(r.durationMs)],
    ["Первый байт (TTFB)", ms(final?.ttfbMs ?? null)],
    ["Передача ответа", ms(r.transfer?.durationMs ?? null)],
    [complete ? "Размер ответа" : "Получено данных", size],
  ]);
  if (final) out.append(line("Конечный адрес", final.url), line("HTTP-код", String(final.status)));
  if (!complete && stages[r.stage]) out.append(line("Этап остановки", stages[r.stage]));
  if (!final && r.stoppedAt) out.append(line("Адрес остановки", r.stoppedAt));
  if (r.stop === "body_limit") {
    out.append(element("p", "advice", "Получены первые 2 МиБ ответа. Время передачи указано для этой части."));
  }
  if (r.steps.length > 1 || r.stage === "redirect" || (!final && last)) {
    out.append(element("h3", "section-title", "Цепочка запросов"));
    route(out, r);
  }
  out.append(element("p", "advice", "Замер со стороны сервера Маякну охватывает только ответ на введённый адрес."));
}

export function renderReport(
  root: HTMLElement,
  r: Exclude<CheckResponse, {kind: "email"}>,
  host: string,
) {
  if (r.kind === "dns") return renderDNS(root, r);
  if (r.kind === "robots-txt") return robots(root, r, host);
  if (r.kind === "sitemap") return renderSitemap(root, r, host, errors);
  if (r.kind === "whois") return renderWhois(root, r);
  if (r.kind === "speed") return speed(root, r, host);
  const [state, title] = headline(r);
  const out = panel(root, state, title, host, r.location, r.startedAt);
  if (r.kind === "ssl") certificate(out, r);
  else http(out, r);
  if (r.stop !== "complete") {
    if (r.stop === "timeout") out.append(line("До таймаута", ms(r.durationMs)));
    out.append(line("Этап остановки", stages[r.stage] ?? r.stage));
    if ("stoppedAt" in r && r.stoppedAt) out.append(line("Адрес", r.stoppedAt));
    if (
      r.stop === "timeout" &&
      (r.kind === "availability" || r.kind === "http-status")
    )
      out.append(
        element(
          "p",
          "advice",
          "Итоговый HTTP-код не получен. Посмотрите, на каком этапе истекло время проверки.",
        ),
      );
  }
  if (r.kind !== "availability" || !r.steps.length)
    out.append(
      element("small", "stamp", "Время проверки · " + ms(r.durationMs)),
    );
}
