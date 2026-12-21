import type { CheckResponse } from "./generated/api/types.gen";
import { element, line, panel } from "./report-ui";

type WhoisReport = Extract<CheckResponse, { kind: "whois" }>;

const headlines = {
  registered: "Домен зарегистрирован",
  not_found: "Домен не найден в реестре",
  reserved: "Домен ограничен для регистрации",
  unknown: "Не удалось проверить домен",
};

const failures = {
  complete: "",
  source_unsupported: "Для этой доменной зоны нет доступного источника данных.",
  source_unavailable: "Не удалось получить подтверждённый ответ источника.",
  source_timeout: "Источник не ответил вовремя. Повторите проверку позже.",
  source_rate_limited: "Источник временно ограничил число запросов. Повторите проверку позже.",
};

function utc(value: string) {
  return value
    ? new Date(value).toLocaleDateString("ru-RU", { dateStyle: "long", timeZone: "UTC" })
    : "Источник не указал";
}

export function renderWhois(root: HTMLElement, report: WhoisReport) {
  const data = report.registration;
  const tone = data.status === "registered" ? "good" : "warn";
  const card = panel(root, tone, headlines[data.status], report.displayDomain, report.location, report.startedAt);
  if (report.displayDomain !== report.domain) card.append(line("Домен в ASCII", report.domain));
  if (report.source) card.append(line("Источник", report.protocol.toUpperCase() + " · " + report.source));
  if (report.stop !== "complete") {
    card.append(element("p", "advice", failures[report.stop]));
    return;
  }
  if (data.status === "not_found") {
    card.append(element("p", "advice", "Источник не нашёл запись о домене. Возможность регистрации можно уточнить у регистратора."));
    return;
  }
  if (data.status !== "registered") return;
  card.append(
    line("Регистратор", data.registrar || "Источник не указал"),
    line("Дата регистрации", utc(data.registeredAt)),
    line("Срок действия до", utc(data.expiresAt)),
  );
  if (data.states.length > 0) card.append(line("Статус в реестре", data.states.join(", ")));
  if (data.nameservers.length > 0) card.append(line("NS-серверы", data.nameservers.join(", ")));
}
