import type { CheckResponse } from "./generated/api/types.gen";
import { errors, left, status } from "./report";

export type Finding = {
  tone: "good" | "warn" | "bad";
  text: string;
  action?: string;
  priority?: number;
};

const good = (text: string): Finding => ({ tone: "good", text });
const warn = (text: string, priority?: number, action?: string): Finding =>
  ({ tone: "warn", text, priority, action });
const bad = (text: string, priority: number, action: string): Finding =>
  ({ tone: "bad", text, priority, action });

type HttpReport = Extract<CheckResponse, { kind: "availability" | "http-status" | "redirects" }>;

function redirects({ stop, steps, transitions, stage, loopTo }: HttpReport): Finding {
  if (stop === "loop")
    return bad("Цикл с возвратом на шаг " + loopTo, 15, "Уберите редирект, который возвращает на уже пройденный адрес.");
  if (stop === "limit")
    return warn(errors.limit, 20, "Сократите цепочку редиректов до прямого перехода на конечную страницу.");
  if (stop === "blocked") return warn(errors.blocked);
  if (stage === "redirect" && (stop === "missing_location" || stop === "invalid_location"))
    return bad(errors[stop], 15, "Укажите корректный адрес в заголовке Location.");
  if (stop !== "complete")
    return warn(steps.length ? "Переход не завершён" : "Нет данных о переходах");
  if (steps.some((step) => step.url.startsWith("https:") && step.to?.startsWith("http:")))
    return warn("Переход с HTTPS на HTTP", 35, "Замените переход на HTTP редиректом на защищённый адрес.");
  if (!transitions) return good("Перенаправлений нет");
  if (transitions === 1)
    return good([301, 308].includes(steps[0].status) ? "1 переход · постоянный" : "1 переход · временный");
  return good("Переходов — " + transitions);
}

function http(data: HttpReport): Finding {
  const { kind, stop, steps } = data;
  if (kind === "redirects") return redirects(data);
  if (kind === "http-status") {
    if (!steps.length) return warn("Нет ответа HTTP");
    const chain = steps.map((step) => step.status).join(" → ");
    if (stop !== "complete") return warn(chain + " → нет итогового кода");
    const text = steps.length === 1 ? "HTTP " + chain : chain;
    return steps.at(-1)!.status < 300 ? good(text) : warn(text);
  }
  if (stop !== "complete") {
    if (data.stage === "redirect") return warn("Конечная страница не проверена");
    if (steps.length && (stop === "dns_error" || stop === "tls_error"))
      return warn(errors[stop], 20, "Проверьте " + (stop === "dns_error" ? "DNS" : "SSL-сертификат") + " домена, на котором прервался переход.");
    if (stop === "timeout" || stop === "connect_error" || stop === "http_error")
      return warn(errors[stop], 30, "Повторите проверку доступности. Если сбой повторится, передайте отчёт хостингу.");
    return warn(errors[stop] ?? "Проверка прервана");
  }
  const code = steps.at(-1)!.status;
  const text = status(code);
  if (code === 404 || code === 410)
    return bad(text, 20, steps.length > 1
      ? "Проверьте адрес назначения редиректа. Он ведёт на отсутствующую страницу."
      : "Сверьте ссылку и проверьте, открывается ли главная страница сайта.");
  if (code >= 500)
    return bad(text, 15, "Проверьте журнал ошибок сервера за время запроса или передайте отчёт хостингу.");
  if (code === 401 || code === 403)
    return warn(text, 50, "Проверьте, должна ли страница открываться без авторизации и доступна ли она роботам.");
  if (code === 429) return warn(text, 60, "Сайт ограничил запросы. Повторите проверку позже.");
  if (code >= 400) return bad(text, 30, "Проверьте адрес страницы и правила обработки запросов на сервере.");
  return code < 300 ? good(text) : warn(text);
}

export function finding(data: Exclude<CheckResponse, {kind: "email"}>): Finding {
  switch (data.kind) {
    case "ssl": {
      const cert = data.certificate;
      if (!cert || data.verdict === "unknown") return warn("Не удалось проверить сертификат");
      if (cert.period === "expired")
        return bad("Срок сертификата истёк", 5, "Продлите SSL-сертификат и установите его на сервере.");
      if (cert.period === "future")
        return bad("Сертификат ещё не действует", 5, "Установите сертификат, действующий на дату проверки.");
      if (!cert.nameMatch)
        return bad("Имя домена не совпадает", 5, "Установите SSL-сертификат для проверяемого имени домена.");
      if (data.verdict !== "valid")
        return bad("Доверие к сертификату не подтверждено", 5, "Проверьте цепочку доверия и установку промежуточных сертификатов.");
      const remaining = Date.parse(cert.notAfter) - Date.parse(data.checkedAt);
      if (remaining <= 14 * 86400000)
        return warn(left(remaining), 25, "Проверьте, настроено ли автоматическое продление SSL-сертификата.");
      return good("Сертификат действителен");
    }
    case "dns": {
      const ips = data.answers.filter((a) => a.name === data.host && (a.type === "A" || a.type === "AAAA"));
      if (ips.length === 2 && ips.every((a) => a.status === "nxdomain"))
        return bad("Имя не найдено · NXDOMAIN", 1, "Проверьте написание имени, делегирование домена и настройки DNS.");
      if (data.stop === "dns_error") return warn("Не удалось получить ответ DNS");
      if (data.stop === "partial") return warn("Получена часть DNS-записей");
      if (!ips.some((a) => a.records.length))
        return bad("IP-адрес не найден", 2, "Сверьте записи A и AAAA с адресами хостинга.");
      return good("Домен разрешается в IP-адрес");
    }
    case "robots-txt": {
      const blocked = data.decisions.filter((d) => d.access === "disallowed").map((d) => d.agent).join(" и ");
      if (blocked)
        return warn("Обход запрещён для " + blocked, 50, "Если страница должна быть в поиске, проверьте правило запрета в robots.txt.");
      if (data.stop === "complete") return good("Обход страницы разрешён");
      if (data.stop === "robots_too_large") return warn("Размер robots.txt превышает 500 КиБ");
      return warn("Правила обхода определены не полностью");
    }
    case "sitemap": {
      const checked = data.maps.filter((map) => map.issue !== "not_checked");
      const read = checked.filter((map) => !map.issue).length;
      if (!checked.length || data.stop === "sitemap_unavailable") return warn("Не удалось получить карту сайта");
      if (checked.every((map) => map.httpStatus === 404 || map.httpStatus === 410))
        return warn("Карта сайта не найдена", 60, "Если на сайте есть карта, укажите её актуальный адрес в robots.txt.");
      const text = "Карт прочитано — " + read + " из " + checked.length;
      if (read < checked.length)
        return warn(text, 60, "Проверьте доступность и формат файлов с ошибками в отчёте Sitemap.");
      if (data.truncated) return warn("Проверена часть карт · прочитано " + read);
      return good(text);
    }
    case "whois": {
      const { status, expiresAt } = data.registration;
      if (data.stop === "source_unsupported") return warn("Для этой зоны нет источника данных");
      if (status === "unknown") return warn("Не удалось получить ответ реестра");
      if (status === "reserved") return warn("Домен ограничен для регистрации");
      if (status === "not_found") return warn("Домен не найден в реестре", 40, "Уточните статус регистрации домена у регистратора.");
      const remaining = Date.parse(expiresAt) - Date.parse(data.startedAt);
      if (remaining <= 14 * 86400000)
        return warn(remaining <= 0 ? "Дата окончания регистрации прошла" : "Регистрация истекает " +
          new Date(expiresAt).toLocaleDateString("ru-RU", { timeZone: "UTC" }), 25, "Уточните у регистратора, продлён ли домен.");
      return good("Домен зарегистрирован");
    }
    case "speed": {
      if (data.stop === "complete") return good("HTTP-ответ за " + data.durationMs.toLocaleString("ru-RU") + " мс");
      if (data.stop === "body_limit") return warn("Измерены первые 2 МиБ ответа");
      if (data.stop !== "http_status") return warn("Замер не завершён");
      const first = data.steps.at(-1)?.ttfbMs;
      return warn("Тело ответа не измерено" + (first == null ? "" : " · TTFB " + first + " мс"));
    }
    default:
      return http(data);
  }
}
