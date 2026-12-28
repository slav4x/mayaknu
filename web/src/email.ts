import { interrupted, parseAddress, runCheck } from "./check";
import type { CheckResponse } from "./generated/api/types.gen";
import { checkFinished, checkStarted, goal } from "./metrika";
import { copyButton, element, panel } from "./report-ui";

type Report = Extract<CheckResponse, { kind: "email" }>;
type Answer = Report["answers"][number];
type Finding = [tone: "good" | "warn" | "bad", title: string, advice: string];

function mx(values: string[]): Finding {
  if (!values.length)
    return [
      "warn",
      "MX не найден",
      "Отправитель может попробовать адрес самого домена. Если здесь должна работать входящая почта, уточните MX у провайдера.",
    ];
  if (values.some((v) => v.endsWith(" ."))) {
    if (values.length === 1 && values[0] === "0 .")
      return [
        "warn",
        "Приём почты отключён",
        "Запись Null MX явно отключает входящую почту. Для домена без ящиков это нормально.",
      ];
    return [
      "bad",
      "Конфликт MX",
      "Null MX допускается только как единственная запись с приоритетом 0. Сверьте настройки приёма почты.",
    ];
  }
  return [
    "good",
    "Почтовые серверы указаны",
    "Меньшее число означает более высокий приоритет. Доступность серверов и ящиков не проверялась.",
  ];
}

function spf(values: string[]): Finding {
  if (!values.length)
    return [
      "warn",
      "SPF не найден",
      "Проверьте домен возврата письма. Если он верный, запросите правило SPF у отправителя рассылки.",
    ];
  if (values.length > 1)
    return [
      "bad",
      "Несколько записей SPF",
      "Объедините правила всех сервисов отправки в одной TXT-записи v=spf1.",
    ];
  const terms = values[0].toLowerCase().split(/\s+/).slice(1);
  const last = terms.findIndex((t) => /^[+?~-]?all$/.test(t));
  if (last < 0 && !terms.some((t) => /^redirect=.+/.test(t)))
    return [
      "warn",
      "Нет all или redirect",
      "Если ни одно правило не подошло, результат будет нейтральным. Сверьте окончание записи с инструкцией провайдера.",
    ];
  if (terms[last] === "+all" || terms[last] === "all")
    return [
      "bad",
      "Правило all разрешает отправку с любого IP",
      "Уточните список разрешённых отправителей и исправьте завершающий механизм.",
    ];
  if (last >= 0 && terms.slice(last + 1).some((t) => t && !t.includes("=")))
    return ["warn", "Механизмы после all не действуют", "Если эти отправители нужны, укажите их до all."];
  return [
    "good",
    "Найдена одна запись SPF",
    "Сверьте список отправителей. Вложенные правила и IP конкретного письма не проверялись.",
  ];
}

function tags(value: string) {
  const fields = new Map<string, string>();
  for (const pair of value.split(";")) {
    if (!pair.trim()) continue;
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq).trim();
    if (eq < 1 || !name || fields.has(name)) return;
    fields.set(name, pair.slice(eq + 1).trim());
  }
  return fields;
}

function dmarc(values: string[]): Finding {
  if (!values.length)
    return [
      "warn",
      "DMARC не найден по этому имени",
      "Для поддомена может действовать политика родительского домена. Проверьте его отдельно.",
    ];
  if (values.length > 1)
    return ["bad", "Конфликт записей DMARC", "Оставьте одну политику v=DMARC1 для этого имени."];
  const fields = tags(values[0]);
  const policy = fields?.get("p")?.toLowerCase();
  if (fields?.get("v") !== "DMARC1" || !policy || !["none", "quarantine", "reject"].includes(policy))
    return [
      "warn",
      "Проверьте параметры DMARC",
      "Проверьте версию, разделители и повторы тегов. Для p укажите none, quarantine или reject.",
    ];
  if (policy === "none")
    return [
      "warn",
      "p=none · наблюдение",
      "Домен не просит помещать письма в спам или отклонять их. Перед ужесточением политики проверьте все легитимные источники отправки.",
    ];
  return [
    "good",
    "Политика p=" + policy,
    policy === "reject"
      ? "Домен просит отклонять письма, не прошедшие DMARC."
      : "Домен просит помещать письма, не прошедшие DMARC, в карантин.",
  ];
}

function dkim(values: string[]): Finding {
  if (!values.length)
    return [
      "warn",
      "Запись не найдена",
      "Сверьте домен d= и селектор s= в заголовке DKIM-Signature отправленного письма.",
    ];
  if (values.length > 1)
    return [
      "warn",
      "Несколько записей селектора",
      "Сверьте TXT-записи с настройками почтового провайдера. Разным ключам обычно нужны разные селекторы.",
    ];
  const fields = tags(values[0]);
  const key = fields?.get("p")?.replace(/\s/g, "");
  if (key === "")
    return [
      "warn",
      "Ключ отозван",
      "Поле p пустое. Если подпись используется, проверьте смену ключей у отправителя.",
    ];
  if (
    !key ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(key) ||
    (fields?.has("v") && !/^v\s*=\s*DKIM1\s*(;|$)/.test(values[0]))
  )
    return [
      "warn",
      "Проверьте запись ключа",
      "Проверьте параметр p и разделители. Если указана версия v=DKIM1, она должна идти первой.",
    ];
  return [
    "good",
    "Запись с ключом найдена",
    "Поле p заполнено. Сам ключ и подпись конкретного письма не проверялись.",
  ];
}

function inspect(answer: Answer | undefined, check: (values: string[]) => Finding, filter?: RegExp) {
  const values = (answer?.records ?? []).map((r) => r.value).filter((v) => !filter || filter.test(v));
  let finding: Finding;
  if (!answer)
    finding = ["warn", "Не проверено", "Укажите селектор DKIM из настроек отправителя или подписи письма."];
  else if (!["ok", "nodata", "nxdomain"].includes(answer.status))
    finding = [
      "warn",
      "Неполный ответ DNS · " + answer.status,
      "Нельзя подтвердить наличие или отсутствие записи. Повторите проверку позже.",
    ];
  else if (answer.status === "nxdomain" && (check === mx || check === spf))
    finding = ["bad", "Домен не найден", "Проверьте написание домена и его делегирование."];
  else finding = check(values);
  return { finding, values, name: answer?.name };
}

function render(out: HTMLElement, data: Report) {
  const [incoming, sender, policy, key] = data.answers;
  const checks = [
    ["MX", inspect(incoming, mx)],
    ["SPF", inspect(sender, spf, /^v=spf1(?: |$)/i)],
    ["DMARC", inspect(policy, dmarc, /^v\s*=\s*DMARC1\s*(?:;|$)/i)],
    ["DKIM", inspect(key, dkim)],
  ] as const;
  const bad = checks.some(([, row]) => row.finding[0] === "bad");
  const warnings = checks.some(([, row]) => row.finding[0] === "warn");
  const title =
    data.stop === "dns_error"
      ? "Запросы DNS не удались"
      : data.stop === "partial"
        ? "Часть данных DNS недоступна"
        : bad
          ? "Проверьте настройки почты"
          : "Почтовые записи домена";
  const card = panel(
    out,
    bad || data.stop === "dns_error" ? "bad" : warnings ? "warn" : "good",
    title,
    data.host,
    data.location,
    data.startedAt,
  );
  const summary = ["Маякну · " + data.host, title, data.startedAt];
  for (const [
    label,
    {
      finding: [tone, verdict, advice],
      name,
      values,
    },
  ] of checks) {
    const section = element("section", "email-item");
    section.dataset.tone = tone;
    section.append(element("h3", "", label + " · " + verdict));
    if (name) section.append(element("small", "stamp", name));
    section.append(element("div", "advice", advice));
    if (values.length) {
      const details = element("details", "");
      details.append(element("summary", "", "Записи DNS · " + values.length));
      for (const value of values) details.append(element("code", "", value || "Пустая запись"));
      section.append(details);
    }
    card.append(section);
    summary.push("", label + (name ? " · " + name : ""), verdict, advice);
  }
  const controls = element("div", "controls");
  const retry = element("button", "", "Повторить");
  retry.onclick = () => {
    goal("check_retry", "email");
    document.querySelector<HTMLFormElement>("form[data-kind=email]")?.requestSubmit();
  };
  controls.append(retry, copyButton(out, summary.join("\n"), "email", "Скопировать сводку"));
  card.querySelector(".report-head")!.append(controls);
  const links = element("div", "actions");
  const dns = element("a", "", "Все DNS-записи домена →");
  dns.href = "/tools/dns/";
  dns.dataset.checkTarget = data.host;
  const guide = element("a", "", "");
  const [href, label] = checks[0][1].finding[0] === "bad"
    ? ["/blog/mx-zapisi/", "Как проверить приём почты"]
    : !key || checks[3][1].finding[0] !== "good"
      ? ["/blog/proverka-dkim/", "Как сверить селектор и ключ DKIM"]
      : ["/blog/pisma-popadayut-v-spam/", "Почему письма попадают в спам"];
  guide.href = href;
  guide.textContent = label;
  links.append(dns, guide);
  out.append(links);
}

export function initEmail(initial: string) {
  const form = document.querySelector<HTMLFormElement>("form[data-kind=email]")!;
  const target = form.querySelector<HTMLInputElement>("#target")!;
  const selector = form.querySelector<HTMLInputElement>("#selector")!;
  const button = form.querySelector("button")!;
  const out = document.querySelector<HTMLElement>("#result")!;
  let active: AbortController | undefined;
  target.value = parseAddress(initial)?.url.hostname ?? "";
  button.disabled = false;
  form.oninput = () => {
    active?.abort();
    target.setCustomValidity("");
    selector.setCustomValidity("");
    button.disabled = false;
    out.hidden = true;
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const url = parseAddress(target.value)?.url;
    if (!url || ("_dmarc." + url.hostname).length > 253 || /^\d+(?:\.\d+){3}$/.test(url.hostname)) {
      target.setCustomValidity("Укажите домен, например example.org, без имени почтового ящика.");
      target.reportValidity();
      return;
    }
    const value = selector.value.trim().toLowerCase();
    if (
      value &&
      ((value + "._domainkey." + url.hostname).length > 253 ||
        !value.split(".").every((part) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
    ) {
      selector.setCustomValidity("Укажите только селектор, например mail2026, без ._domainkey и домена.");
      selector.reportValidity();
      return;
    }
    const controller = (active = new AbortController());
    button.disabled = true;
    out.hidden = false;
    out.removeAttribute("data-tone");
    out.textContent = "Проверяем DNS…";
    checkStarted("email", url);
    try {
      const { data, error } = await runCheck("email", url.hostname, controller.signal, {
        selector: value || undefined,
      });
      if (controller.signal.aborted) return;
      out.replaceChildren();
      if (data?.kind !== "email") {
        out.dataset.tone = "bad";
        out.textContent = error ?? interrupted;
        checkFinished("email", "error");
        return;
      }
      render(out, data);
      checkFinished("email", data.stop === "dns_error" ? "error" : data.stop);
    } catch {
      if (controller.signal.aborted) return;
      out.dataset.tone = "bad";
      out.textContent = interrupted;
      checkFinished("email", "error");
    } finally {
      if (!controller.signal.aborted) {
        button.disabled = false;
        out.focus();
      }
    }
  };
  return () => active?.abort();
}
