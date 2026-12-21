import { dnsSummary } from "./dns-report";
import type {
  CheckData,
  CheckError,
  CheckResponse,
} from "./generated/api/types.gen";
import { checkStarted, goal } from "./metrika";

import { tools } from "./tools";
import { renderReport, errors } from "./report";
import "./report.css";
let transfer = "";
function setup() {
  const menu = document.querySelector<HTMLButtonElement>("#menu");
  if (!menu) return;
  const nav = document.getElementById("links");
  const toolsMenu = document.querySelector<HTMLDetailsElement>("#tools-menu");
  const toolsToggle = toolsMenu?.querySelector("summary");
  let openedOnHover = false;
  const closeTools = () => {
    openedOnHover = false;
    if (toolsMenu) toolsMenu.open = false;
  };
  if (toolsMenu && toolsToggle) {
    toolsMenu.onpointerenter = (event) => {
      if (event.pointerType === "mouse" && menu.offsetWidth === 0 && !toolsMenu.open) {
        toolsMenu.open = true;
        openedOnHover = true;
      }
    };
    toolsMenu.onpointerleave = (event) => {
      if (event.pointerType !== "mouse" || !openedOnHover) return;
      if (toolsMenu.contains(document.activeElement)) {
        openedOnHover = false;
      } else {
        closeTools();
      }
    };
    toolsToggle.onclick = (event) => {
      if (openedOnHover && event.detail > 0) event.preventDefault();
      openedOnHover = false;
    };
  }
  const setMenu = (open: boolean) => {
    menu.setAttribute("aria-expanded", String(open));
    if (!open) closeTools();
  };
  menu.onclick = () => setMenu(menu.getAttribute("aria-expanded") !== "true");
  const escape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (toolsMenu?.open) {
      closeTools();
      toolsToggle?.focus();
    } else if (menu.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      menu.focus();
    }
  };
  const closeOutside = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || menu.contains(e.target)) return;
    if (!nav?.contains(e.target) || e.target.closest("a")) {
      setMenu(false);
    } else if (!toolsMenu?.contains(e.target)) {
      closeTools();
    }
  };
  document.addEventListener("keydown", escape);
  document.addEventListener("click", closeOutside);
  const sky = document.querySelector(".sky");
  let stop: (() => void) | undefined;
  if (sky)
    import("./map").then(({ startMap }) => {
      if (sky.isConnected) stop = startMap();
    });
  let request: AbortController | undefined;
  document.addEventListener(
    "astro:before-swap",
    () => {
      stop?.();
      request?.abort();
      document.removeEventListener("keydown", escape);
      document.removeEventListener("click", closeOutside);
    },
    { once: true },
  );
  if (navigator.clipboard) {
    const samples = document.querySelectorAll<HTMLElement>(
      "article pre code.language-text, article pre code[data-copy-label]",
    );
    for (const sample of samples) {
      const copy = document.createElement("button");
      copy.className = "copy-table";
      copy.textContent = sample.dataset.copyLabel ?? "Скопировать таблицу";
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(sample.textContent ?? "");
          copy.textContent =
            sample.dataset.copiedLabel ?? "Таблица скопирована";
        } catch {
          window.getSelection()?.selectAllChildren(sample);
          copy.textContent = "Текст выделен. Скопируйте вручную";
        }
      };
      sample.parentElement?.after(copy);
    }
  }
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
  input.oninput = () => {
    request?.abort();
    button.disabled = false;
    out.hidden = true;
    input.setCustomValidity("");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const raw = input.value.trim().split("#", 1)[0];
    let url: URL;
    try {
      url = new URL(raw.includes("://") ? raw : "https://" + raw);
      if (
        !url.hostname.includes(".") ||
        url.username ||
        url.password ||
        url.port ||
        /[\\\s]/.test(raw) ||
        !["http:", "https:"].includes(url.protocol)
      )
        throw Error();
    } catch {
      input.setCustomValidity(errors.invalid_input);
      input.reportValidity();
      return;
    }
    const target =
      form.dataset.kind === "ssl" || form.dataset.kind === "dns" || form.dataset.kind === "whois"
        ? url.hostname
        : raw;
    const body: CheckData["body"] = {
      kind: form.dataset.kind as CheckData["body"]["kind"],
      target,
    };
    checkStarted(form.dataset.kind, url);
    button.disabled = true;
    out.hidden = false;
    out.removeAttribute("data-tone");
    out.textContent = "Проверяем…";
    const controller = (request = new AbortController());
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(17000),
    ]);
    try {
      const path: CheckData["url"] = "/api/v1/check";
      const res = await fetch(path, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      const payload: unknown = await res.json();
      if (controller.signal.aborted) return;
      out.replaceChildren();
      if (!res.ok) {
        const error = payload as CheckError;
        goal("check_error", form.dataset.kind, "error");
        out.dataset.tone = "bad";
        out.textContent =
          res.status === 429 &&
          /^\d+$/.test(res.headers.get("Retry-After") ?? "")
            ? "Лимит проверок Маякну. Повторите через " +
              res.headers.get("Retry-After") +
              " с."
            : (errors[error.code] ??
              "Сервис временно недоступен. Повторите позже.");
        return;
      }
      const data = payload as CheckResponse;
      const steps = "steps" in data ? data.steps : undefined;
      const last = steps?.at(-1);
      const finalStatus = data.stop === "complete" ? last?.status : undefined;
      const errorGuide =
        (data.kind === "availability" || data.kind === "http-status") &&
        (finalStatus === 500 || finalStatus === 502 || finalStatus === 503 || finalStatus === 504);
      renderReport(out, data, url.hostname);
      for (const link of out.querySelectorAll<HTMLAnchorElement>("a[data-check-target]")) {
        link.onclick = (event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
            transfer = link.dataset.checkTarget ?? "";
        };
      }
      if (data.stop === "complete")
        goal("check_result", form.dataset.kind, "complete");
      else
        goal(
          "check_error",
          form.dataset.kind,
          data.stop === "partial" || steps?.length ? "partial" : "error",
        );
      const closed = out.querySelectorAll("details:not([open])");
      closed.forEach((el) => el.setAttribute("open", ""));
      const summary =
        data.kind === "dns" ? dnsSummary(out, data) : out.innerText;
      closed.forEach((el) => el.removeAttribute("open"));
      const robotsHelp = data.kind === "robots-txt"
        ? data.decisions.some((decision) => decision.access !== "allowed")
          ? ["/blog/poiskovik-ne-obhodit-stranitsu/", "Почему робот не обходит страницу"]
          : ["/blog/robots-txt-user-agent-allow-disallow/", "Как работают Allow и Disallow"]
        : null;
      const sitemapHelp = data.kind === "sitemap"
        ? data.maps.some((map) => map.issue && map.issue !== "not_checked")
          ? ["/blog/sitemap-ne-chitaetsya/", "Что делать, если Sitemap не читается"]
          : data.maps.some((map) => map.format === "sitemapindex")
            ? ["/blog/indeks-sitemap/", "Как устроен индекс Sitemap"]
            : ["/blog/kak-otpravit-sitemap/", "Как отправить Sitemap поисковикам"]
        : null;
      const whoisHelp = data.kind === "whois"
        ? data.registration.status !== "registered"
          ? ["/blog/whois-domen-ne-nayden/", "Что делать, если WHOIS не показал данные"]
          : data.registration.expiresAt
            ? ["/blog/srok-deystviya-domena/", "Как проверить срок действия и продление"]
            : ["/blog/kak-proverit-whois/", "Как прочитать отчёт WHOIS"]
        : null;
      const speedHelp = data.kind === "speed"
        ? ["/blog/kak-proverit-skorost-sayta/", "Как прочитать отчёт скорости"]
        : null;
      const redirectsHelp = data.kind === "redirects" && (data.stop === "loop" || data.stop === "limit")
        ? ["/blog/err-too-many-redirects/", "Что делать, если переадресаций слишком много"]
        : null;
      const reading = redirectsHelp ?? speedHelp ?? whoisHelp ?? sitemapHelp ?? robotsHelp ?? (errorGuide
        ? [
            `/blog/oshibka-${finalStatus}/`,
            `Что делать при ошибке ${finalStatus}`,
          ]
        : data.kind === "dns"
          ? data.answers.some(
              (a) => a.name === data.host && a.status === "nxdomain",
            )
            ? ["/blog/dns-probe-finished-nxdomain/", "Как исправить NXDOMAIN"]
            : ["/blog/dns-server/", "Как работает DNS"]
          : data.kind === "ssl" || data.stage === "tls"
            ? ["/blog/https/", "Почему сайт не открывается по HTTPS"]
            : data.kind === "availability"
              ? [
                  "/blog/site-ne-otkryvaetsya/",
                  "Что проверить, если сайт не открывается",
                ]
              : null);
      if (reading) {
        const link = document.createElement("a");
        link.className = "reading";
        link.href = reading[0];
        link.textContent = reading[1] + " →";
        out.append(link);
      }
      add("h3", "Проверить дополнительно", "section-title");
      const actions = add("div", "", "actions");
      const controls = document.createElement("div");
      controls.className = "controls";
      out.querySelector(".report-head")!.append(controls);
      function action(label: string, run: () => void) {
        const el = document.createElement("button");
        el.textContent = label;
        el.onclick = run;
        controls.append(el);
        return el;
      }
      action("Повторить", () => {
        goal("check_retry", form.dataset.kind);
        form.requestSubmit();
      });
      if (
        last &&
        [404, 410].includes(last.status) &&
        data.stop === "complete"
      ) {
        const root = new URL(last.url).origin + "/";
        if (root !== url.href)
          action("Проверить главную · " + new URL(root).hostname, () => {
            input.value = root;
            form.requestSubmit();
          });
      }
      let manualCopy: HTMLTextAreaElement | undefined;
      const copy = action("Скопировать", async () => {
        try {
          await navigator.clipboard.writeText(summary);
          if (!copy.isConnected) return;
          manualCopy?.remove();
          manualCopy = undefined;
          goal("result_copy", form.dataset.kind);
          copy.textContent = "Скопировано";
        } catch {
          if (!copy.isConnected) return;
          if (!manualCopy) {
            manualCopy = document.createElement("textarea");
            manualCopy.className = "ym-disable-keys";
            manualCopy.readOnly = true;
            manualCopy.setAttribute(
              "aria-label",
              "Текст отчёта для ручного копирования",
            );
            manualCopy.value = summary;
            out.append(manualCopy);
          }
          copy.textContent = "Скопировать";
          manualCopy.focus();
          manualCopy.select();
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
            kind === "ssl" || kind === "dns" || kind === "whois"
              ? data.stage === "tls" && "stoppedAt" in data && data.stoppedAt
                ? new URL(data.stoppedAt).hostname
                : url.hostname
              : target;
        };
        const arrow = document.createElement("span");
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "→";
        a.append(arrow);
        actions.append(a);
        if (data.kind === "redirects" && kind === "ssl") {
          const hosts = new Set<string>();
          for (const step of data.steps) {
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
        goal("check_error", form.dataset.kind, "error");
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
