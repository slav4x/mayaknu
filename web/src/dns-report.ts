import { element as el, metrics, panel } from "./report-ui";
type RecordDNS = { name: string; type: string; value: string; ttl: number };
type Answer = {
  name: string;
  type: string;
  status: string;
  records: RecordDNS[];
};
export type DNSReport = {
  kind: "dns";
  host: string;
  domain: string;
  durationMs: number;
  startedAt: string;
  location: string;
  stop: string;
  answers: Answer[];
};
const problems: Record<string, string> = {
  timeout: "время ожидания истекло",
  refused: "REFUSED — запрос отклонён",
  servfail: "SERVFAIL — ошибка резолвера",
  limited: "достигнут лимит записей",
  error: "не удалось прочитать ответ",
};
function ttl(n: number) {
  if (n && n % 3600 === 0) return n / 3600 + " ч";
  if (n && n % 60 === 0) return n / 60 + " мин";
  return n + " с";
}
function recordsTable(root: HTMLElement, rows: RecordDNS[], domain: string) {
  const heading = el("div", "dns-heading");
  const title = el("h3", "section-title");
  const tabs = el("div", "dns-tabs");
  const table = el("div", "dns-list");
  heading.append(title, tabs);
  root.append(heading, table);
  const groups: Record<string, (row: RecordDNS) => boolean> = {
    Адреса: (r) => ["A", "AAAA", "CNAME"].includes(r.type),
    Почта: (r) =>
      r.type === "MX" ||
      (r.type === "TXT" &&
        (r.name === "_dmarc." + domain || /^v=spf1(\s|$)/i.test(r.value))),
    Серверы: (r) => ["NS", "SOA"].includes(r.type),
  };
  const filters = Object.values(groups);
  groups["Прочие"] = (r) => !filters.some((filter) => filter(r));
  for (const [label, filter] of Object.entries({
    Все: () => true,
    ...groups,
  })) {
    const items = rows.filter(filter);
    if (!items.length) continue;
    const tab = el("button", "", label);
    tabs.append(tab);
    tab.onclick = () => {
      tabs
        .querySelectorAll("button")
        .forEach((b) => b.setAttribute("aria-pressed", String(b === tab)));
      title.textContent = "DNS-записи (" + items.length + ")";
      const head = el("div", "dns-row dns-labels");
      for (const label of ["Тип", "Имя", "Значение", "TTL"])
        head.append(el("span", "", label));
      table.replaceChildren(head);
      for (const row of items) {
        const line = el("div", "dns-row");
        const value = el("code", "", row.value);
        value.dir = "auto";
        const copy = el("button", "dns-copy", "⧉");
        copy.setAttribute(
          "aria-label",
          "Скопировать " + row.type + " для " + row.name,
        );
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(row.value);
            copy.textContent = "✓";
            setTimeout(() => (copy.textContent = "⧉"), 1600);
          } catch {
            window.getSelection()?.selectAllChildren(value);
          }
        };
        const time = el("span", "dns-ttl", ttl(row.ttl));
        time.title = row.ttl + " с";
        line.append(
          el("span", "dns-type", row.type),
          el("span", "", row.name),
          value,
          time,
          copy,
        );
        table.append(line);
      }
    };
  }
  tabs.querySelector("button")?.click();
  const info = el("details", "dns-info");
  info.append(
    el("summary", "", "Что означает TTL и откуда данные?"),
    el(
      "p",
      "",
      "Ответ получен через DNS-резолвер сервера Маякну. TTL показывает, как долго запись ещё можно хранить в кеше. В других сетях ответ может отличаться.",
    ),
  );
  root.append(info);
}
export function renderDNS(root: HTMLElement, r: DNSReport) {
  const { answers, domain, host } = r;
  const find = (type: string, name = domain) =>
    answers.find((a) => a.name === name && a.type === type);
  const values = (type: string, name = domain) =>
    find(type, name)?.records.map((x) => x.value) ?? [];
  const ips = (name: string) => [...values("A", name), ...values("AAAA", name)];
  const records = answers.flatMap((a) => a.records);
  const failed = answers.filter((a) => problems[a.status]);
  const noName = (name: string) =>
    ["A", "AAAA"].every((t) => find(t, name)?.status === "nxdomain");
  const missing = noName(host);
  const error = r.stop === "dns_error";
  const title = error
    ? "Не удалось получить ответ DNS"
    : missing
      ? "Доменное имя не найдено"
      : failed.length
        ? "Получена часть DNS-записей"
        : ips(host).length
          ? "Домен разрешается в IP-адрес"
          : "IP-адрес не найден";
  const card = panel(
    root,
    error || missing
      ? "bad"
      : failed.length || !ips(host).length
        ? "warn"
        : "good",
    title,
    host,
    r.location,
    r.startedAt,
  );
  function count(types: string[], name = domain) {
    return types.some((t) => problems[find(t, name)?.status ?? ""])
      ? "—"
      : String(types.reduce((n, t) => n + values(t, name).length, 0));
  }
  const mx = values("MX");
  metrics(card, [
    missing
      ? ["Ответ DNS", "NXDOMAIN"]
      : ["IP-адреса", count(["A", "AAAA"], host)],
    ["DNS-серверы", count(["NS"])],
    ["Серверы почты", mx.includes("0 .") ? "0" : count(["MX"])],
    ["Время проверки", r.durationMs + " мс"],
  ]);
  function note(label: string, text: string, open = false, style = "warn") {
    const details = el("details", "dns-note");
    details.dataset.tone = style;
    details.open = open;
    details.append(el("summary", "", label), el("p", "", text));
    card.append(details);
  }
  if (missing)
    note(
      "Что означает NXDOMAIN",
      "Резолвер не нашёл это имя или цель его псевдонима. Проверьте написание адреса и делегирование домена.",
      true,
      "bad",
    );
  else if (!ips(host).length && !failed.length)
    note(
      "Нет записей A и AAAA",
      "Проверьте адрес хостинга и настройки DNS. Для домена, используемого только для почты, адрес сайта может не требоваться.",
      true,
    );
  if (failed.length)
    note(
      "Неполные данные · " + failed.length + " из " + answers.length,
      failed
        .map((a) => a.name + " " + a.type + " — " + problems[a.status])
        .join("\n") + "\nПовторите проверку позже.",
      true,
    );
  if (!error && !noName(domain)) {
    if (host !== domain)
      card.append(el("p", "stamp", "Почта, NS и SOA проверены для " + domain));
    const txt = values("TXT").filter((v) => /^v=spf1(\s|$)/i.test(v));
    const dmarc = find("TXT", "_dmarc." + domain);
    const policy = dmarc?.records.find((x) => /^v=DMARC1\s*;/i.test(x.value));
    if (mx.includes("0 ."))
      note("Null MX", "Домен явно указал, что не принимает почту.");
    else if (find("MX")?.status === "nodata")
      note(
        "Нет явных MX-записей",
        "При отсутствии MX почтовый сервер может использовать адрес самого домена.",
      );
    if (txt.length > 1)
      note(
        "Несколько SPF-записей",
        "Согласуйте правила отправки с почтовым провайдером и объедините их в одну SPF-запись.",
      );
    if (dmarc && !problems[dmarc.status] && !policy)
      note(
        "DMARC-запись не найдена",
        "Если вы отправляете письма с домена, проверьте настройки почтового провайдера и TXT-запись _dmarc." +
          domain +
          ".",
      );
    if (txt.length || policy)
      card.append(
        el(
          "small",
          "stamp",
          "Обнаружено · " +
            [txt.length ? "SPF" : "", policy ? "DMARC" : ""]
              .filter(Boolean)
              .join(" и ") +
            ". Синтаксис политик не проверялся.",
        ),
      );
  }
  if (records.length) recordsTable(root, records, domain);
  const empty = answers.filter(
    (a) => a.status === "nodata" || a.status === "nxdomain",
  );
  if (empty.length && !missing) {
    const details = el("details", "dns-info");
    details.append(
      el("summary", "", "Запросы без записей (" + empty.length + ")"),
    );
    for (const a of empty)
      details.append(
        el(
          "div",
          "",
          a.name +
            " · " +
            a.type +
            " — " +
            (a.status === "nodata"
              ? "нет записи этого типа"
              : "имя не найдено (NXDOMAIN)"),
        ),
      );
    root.append(details);
  }
  const www = "www." + domain;
  if (find("A", www) && find("A", domain) && !error) {
    root.append(el("h3", "section-title", "Сравнение с www"));
    const box = el("div", "dns-list");
    for (const name of [domain, www]) {
      const row = el("div", "dns-pair");
      const address = ips(name);
      const status = noName(name)
        ? "NXDOMAIN"
        : count(["A", "AAAA"], name) === "—"
          ? "Неполный ответ"
          : address.length
            ? "Адрес найден"
            : "Нет IP";
      row.append(
        el("span", "", name),
        el("code", "", address.join(", ") || "—"),
        el("small", "", status),
      );
      box.append(row);
    }
    root.append(box);
    if (
      [domain, www].every(
        (name) => ips(name).length && count(["A", "AAAA"], name) !== "—",
      )
    ) {
      const same = ips(domain).sort().join() === ips(www).sort().join();
      root.append(
        el(
          "p",
          "stamp",
          same
            ? "Наборы IP-адресов совпадают."
            : "Наборы IP-адресов различаются. Это возможно при использовании CDN.",
        ),
      );
    }
  }
}

export function dnsSummary(root: HTMLElement, report: DNSReport) {
  return [
    root.querySelector<HTMLElement>(".summary-card")!.innerText,
    ...report.answers.map((answer) =>
      [
        answer.name,
        answer.type,
        answer.status,
        ...answer.records.map(
          (row) => row.name + " " + row.value + " TTL " + row.ttl + " с",
        ),
      ].join(" · "),
    ),
  ].join("\n");
}
