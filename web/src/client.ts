import { startMap } from "./map";
import { tools } from "./tools";
type Step = {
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
const errors: Record<string, string> = {
  blocked: "Переход на закрытый адрес заблокирован",
  forbidden: "Разрешены только общедоступные сайты на стандартных портах",
  invalid_input: "Проверьте адрес. Пример — https://example.ru/catalog",
  rate_limited: "Слишком много проверок. Повторите через минуту.",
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
let transfer = "";
function setup() {
  const menu = document.querySelector<HTMLButtonElement>("#menu");
  if (!menu) return;
  menu.onclick = () =>
    menu.setAttribute(
      "aria-expanded",
      String(menu.getAttribute("aria-expanded") !== "true"),
    );
  const escape = (e: KeyboardEvent) => {
    if (e.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
      menu.setAttribute("aria-expanded", "false");
      menu.focus();
    }
  };
  document.addEventListener("keydown", escape);
  const stop = document.querySelector(".sky") ? startMap() : null;
  let request: AbortController | undefined;
  document.addEventListener(
    "astro:before-swap",
    () => {
      stop?.();
      request?.abort();
      document.removeEventListener("keydown", escape);
    },
    { once: true },
  );
  const form = document.querySelector("form");
  if (!form) {
    transfer = "";
    return;
  }
  const input = form.querySelector("input")!,
    button = form.querySelector("button")!,
    out = document.querySelector<HTMLElement>("#result")!;
  input.value = transfer;
  transfer = "";
  button.disabled = false;
  const add = (tag: string, text: string, cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    out.append(el);
    return el;
  };
  function show(r: Report) {
    const title = add("h2", "");
    add(
      "small",
      date(r.startedAt) + " · " + r.location + " · " + r.durationMs + " мс",
    );
    if (r.stop !== "complete") {
      title.textContent =
        r.stop === "loop"
          ? "Цикл с возвратом на шаг " + r.loopTo
          : (errors[r.stop] ?? "Проверка прервана");
      add(
        "p",
        "Этап — " +
          r.stage.toUpperCase() +
          (r.stoppedAt ? " · " + r.stoppedAt : ""),
      );
    }
    if (r.kind === "ssl") {
      const c = r.certificate;
      if (!c) {
        add("p", "Сертификат не получен для " + r.host);
        return;
      }
      title.textContent =
        r.verdict === "valid"
          ? "Сертификат действителен для " + r.host
          : "Ошибка сертификата · " + r.host;
      add(
        "p",
        c.period === "future"
          ? "Сертификат ещё не действует"
          : left(Date.parse(c.notAfter) - Date.parse(r.checkedAt)),
      );
      add(
        "p",
        "Действует с " +
          date(c.notBefore) +
          " до " +
          date(c.notAfter) +
          "\nИздатель — " +
          c.issuer,
      );
      add(
        "p",
        (c.nameMatch ? "Имя подходит" : "Имя не совпадает") +
          " · " +
          (c.chain === "trusted"
            ? "Цепочка подтверждена"
            : c.chain === "untrusted"
              ? "Цепочка не подтверждена"
              : "Доверие не установлено"),
      );
      add(
        "p",
        "Имена — " + (c.names.join(", ") || "—") + (c.truncated ? " …" : ""),
      );
      return;
    }
    const steps = r.steps,
      first = steps[0],
      last = steps.at(-1);
    if (!first || !last) return;
    const done = r.stop === "complete";
    if (done) {
      title.textContent =
        r.kind === "redirects"
          ? steps.length === 1
            ? "Перенаправлений нет"
            : "Переходов — " + r.transitions
          : r.kind === "http-status"
            ? steps.map((s) => s.status).join(" → ") +
              " · " +
              status(last.status)
            : status(last.status) + " · " + last.status;
      add("p", "Конечный адрес — " + last.url);
      if (last.status === 404 && steps.length > 1)
        add("p", "Перенаправление ведёт на отсутствующую страницу.");
      if (last.status === 403)
        add(
          "p",
          "Сервер отклонил запрос Маякну. В браузере страница может открываться.",
        );
      if (last.status >= 500)
        add("p", "Повторите проверку и передайте результат хостингу.");
    }
    if (r.kind === "redirects") {
      steps.forEach((s, i) => {
        const permanent = [301, 308].includes(s.status);
        const change = s.to && new URL(s.url).host !== new URL(s.to).host;
        const downgrade =
          s.to?.startsWith("http:") && s.url.startsWith("https:");
        add(
          "p",
          [
            i +
              1 +
              ". " +
              s.url +
              " · " +
              s.status +
              " · " +
              (s.ttfbMs ?? "—") +
              " мс",
            s.to && (permanent ? "Постоянный" : "Временный") + " → " + s.to,
            change && "Смена домена",
            downgrade && "Переход на HTTP",
            s.queryChanged && "Изменились скрытые параметры",
          ]
            .filter(Boolean)
            .join("\n"),
          "step",
        );
      });
    } else {
      add(
        "p",
        "Первый ответ — " +
          first.status +
          " · Переходов — " +
          r.transitions +
          (r.kind === "http-status"
            ? " · TTFB — " + (first.ttfbMs ?? "—") + " мс"
            : ""),
      );
    }
  }
  input.oninput = () => {
    request?.abort();
    button.disabled = false;
    out.hidden = true;
    input.setCustomValidity("");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const target = input.value.trim();
    let url: URL;
    try {
      url = new URL(target.includes("://") ? target : "https://" + target);
      if (
        !url.hostname.includes(".") ||
        url.username ||
        url.password ||
        !["http:", "https:"].includes(url.protocol)
      )
        throw Error();
    } catch {
      input.setCustomValidity(errors.invalid_input);
      input.reportValidity();
      return;
    }
    button.disabled = true;
    out.hidden = false;
    out.textContent = "Проверяем…";
    const controller = (request = new AbortController());
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(17000),
    ]);
    try {
      const res = await fetch("/api/v1/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: form.dataset.kind, target }),
        signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      out.replaceChildren();
      if (!res.ok) {
        out.textContent =
          errors[data.code] ?? "Сервис временно недоступен. Повторите позже.";
        return;
      }
      show(data);
      const summary = out.innerText;
      const reading =
        data.kind === "ssl" || data.stage === "tls"
          ? ["/blog/https/", "Почему сайт не открывается по HTTPS"]
          : data.kind === "availability"
            ? [
                "/blog/site-ne-otkryvaetsya/",
                "Что проверить, если сайт не открывается",
              ]
            : null;
      if (reading) {
        const link = document.createElement("a");
        link.className = "reading";
        link.href = reading[0];
        link.textContent = reading[1] + " →";
        out.append(link);
      }
      const actions = add("div", "", "actions");
      function action(label: string, run: () => void) {
        const el = document.createElement("button");
        el.textContent = label;
        el.onclick = run;
        actions.append(el);
        return el;
      }
      action("Проверить ещё раз", () => form.requestSubmit());
      const copy = action("Скопировать результат", async () => {
        try {
          await navigator.clipboard.writeText(summary);
          copy.textContent = "Результат скопирован";
        } catch {
          const area = document.createElement("textarea");
          area.value = summary;
          out.append(area);
          area.select();
        }
      });
      for (const [path, name, kind] of tools) {
        if (kind === data.kind) continue;
        const a = document.createElement("a");
        a.textContent = name;
        a.href = path;
        a.onclick = (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          transfer =
            kind === "ssl"
              ? data.stage === "tls" && data.stoppedAt
                ? new URL(data.stoppedAt).hostname
                : url.hostname
              : target;
        };
        actions.append(a);
        if (data.kind === "redirects" && kind === "ssl") {
          const hosts = new Set<string>();
          for (const step of data.steps as Step[]) {
            const hop = new URL(step.url);
            if (hop.protocol === "https:" && hop.hostname !== url.hostname)
              hosts.add(hop.hostname);
          }
          for (const host of hosts) {
            const sslLink = document.createElement("a");
            sslLink.href = path;
            sslLink.textContent = "SSL · " + host;
            sslLink.onclick = () => {
              transfer = host;
            };
            actions.append(sslLink);
          }
        }
      }
    } catch {
      if (!controller.signal.aborted)
        out.textContent =
          "Проверка прервана. Проверьте соединение и повторите попытку.";
    } finally {
      if (!controller.signal.aborted) {
        button.disabled = false;
        out.focus();
      }
    }
  };
}
document.addEventListener("astro:page-load", setup);
