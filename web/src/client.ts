import { dnsSummary } from "./dns-report";
import { checkFinished, checkStarted, goal, reportOutcome } from "./metrika";
import { copyButton } from "./report-ui";
import { checkTarget, interrupted, parseAddress, runCheck } from "./check";
import { renderAudit } from "./audit";
import { initBatch } from "./batch";
import { publicAddress, showDestination } from "./destination";
import { initCatalog } from "./catalog-search";
import { initEmail } from "./email";
import { initBrokenLinks } from "./broken-links";
import { isPageKind, renderPageCheck } from "./page-check";
import { initRobotsEditor } from "./robots-editor";
import { pageTools, editorPath, auditPath, catalogPath, batchPath, emailPath, brokenLinksPath, tools } from "./tools";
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
  if (location.pathname === editorPath) {
    transfer = "";
    return initRobotsEditor();
  }
  if (location.pathname === catalogPath) {
    transfer = "";
    return initCatalog();
  }
  if (location.pathname === emailPath || location.pathname === brokenLinksPath) {
    document.getElementById("result")!.onclick = (event) => {
      if (!(event.target instanceof Element) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest<HTMLAnchorElement>("a[data-check-target]");
      if (link) transfer = link.dataset.checkTarget ?? "";
    };
    stop = location.pathname === emailPath ? initEmail(transfer) : initBrokenLinks(transfer);
    transfer = "";
    return;
  }
  if (location.pathname === batchPath) {
    stop = initBatch(transfer, (event) => {
      if (event === "result" || event === "error" || event === "partial")
        checkFinished("batch", event === "result" ? "complete" : event);
      else if (event === "export" || event === "cancel") goal(event === "export" ? "batch_export" : "batch_cancel", "batch");
      else goal(event === "start" ? "check_start" : "check_retry", "batch");
    });
    transfer = "";
    return;
  }
  const form = document.querySelector("form");
  if (!form) {
    transfer = "";
    return;
  }
  const input = form.querySelector("input")!,
    button = form.querySelector("button")!,
    out = document.querySelector<HTMLElement>("#result")!;
  if (transfer && !input.value) input.value = transfer;
  transfer = "";
  button.disabled = false;
  const auditLink = nav?.querySelector<HTMLAnchorElement>(`a[href="${auditPath}"]`);
  if (auditLink && form.dataset.kind !== "audit") {
    auditLink.onclick = (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
        transfer = parseAddress(input.value)?.raw ?? "";
    };
  }
  const add = (tag: string, text: string, cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    out.append(el);
    return el;
  };
  const expected = form.querySelector<HTMLInputElement>("#expected");
  const comparison = expected?.closest("details");
  const reset = () => {
    request?.abort();
    button.disabled = false;
    out.hidden = true;
    input.setCustomValidity("");
    expected?.setCustomValidity("");
  };
  input.oninput = reset;
  if (expected && comparison) {
    expected.oninput = reset;
    comparison.ontoggle = () => {
      if (!comparison.open && expected.value) {
        expected.value = "";
        reset();
      }
    };
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const address = parseAddress(input.value);
    if (!address) {
      input.setCustomValidity(errors.invalid_input);
      input.reportValidity();
      return;
    }
    const desired = comparison?.open ? expected?.value.trim() : "";
    const destination = desired ? parseAddress(desired)?.url : null;
    if (desired && !destination && expected) {
      expected.setCustomValidity(errors.invalid_input);
      expected.reportValidity();
      return;
    }
    const { raw, url } = address;
    const kind = form.dataset.kind as (typeof tools)[number][2] | (typeof pageTools)[number][2] | "audit";
    request?.abort();
    checkStarted(kind, url);
    button.disabled = true;
    out.hidden = false;
    out.removeAttribute("data-tone");
    out.textContent = "Проверяем…";
    const controller = (request = new AbortController());
    try {
      if (kind === "audit") {
        await renderAudit(out, raw, url, button, controller.signal, (target) => {
          transfer = target;
        });
        return;
      }
      if (isPageKind(kind)) {
        const card = await renderPageCheck(out, kind, raw, url, controller.signal);
        if (!card) return;
        const controls = document.createElement("div");
        controls.className = "controls";
        const retry = document.createElement("button");
        retry.textContent = "Повторить";
        retry.onclick = () => {
          goal("check_retry", kind);
          form.requestSubmit();
        };
        controls.append(retry, copyButton(out, card.innerText, kind));
        card.querySelector(".report-head")!.append(controls);
        const actions = document.createElement("div");
        actions.className = "actions";
        for (const [path, name, key] of [[auditPath, "Аудит сайта", "audit"], ...pageTools] as const) {
          if (key === kind) continue;
          const link = document.createElement("a");
          link.href = path;
          link.textContent = name + " →";
          link.onclick = (event) => {
            if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) transfer = raw;
          };
          actions.append(link);
        }
        out.append(actions);
        return;
      }
      const target = checkTarget(kind, raw, url);
      const result = await runCheck(kind, target, controller.signal);
      if (controller.signal.aborted) return;
      out.replaceChildren();
      if (!result.data) {
        checkFinished(kind, "error");
        out.dataset.tone = "bad";
        out.textContent = result.error;
        return;
      }
      const data = result.data;
      if (data.kind !== kind) throw Error("Unexpected report kind");
      const steps = "steps" in data ? data.steps : undefined;
      const last = steps?.at(-1);
      const finalStatus = data.stop === "complete" ? last?.status : undefined;
      const errorGuide =
        (data.kind === "availability" || data.kind === "http-status") &&
        finalStatus !== undefined && [403, 404, 500, 502, 503, 504].includes(finalStatus);
      renderReport(out, data, url.hostname);
      if (destination) {
        showDestination(out, data, destination);
        goal("destination_compare", kind, reportOutcome(data));
      }
      for (const link of out.querySelectorAll<HTMLAnchorElement>("a[data-check-target]")) {
        link.onclick = (event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
            transfer = link.dataset.checkTarget ?? "";
        };
      }
      checkFinished(kind, reportOutcome(data));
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
      const migrationHelp = data.kind === "redirects" && destination && !errorGuide
        ? ["/blog/proverka-redirektov-posle-pereezda/", "Как сверить адреса после переезда"]
        : null;
      const reading = redirectsHelp ?? migrationHelp ?? speedHelp ?? whoisHelp ?? sitemapHelp ?? robotsHelp ?? (errorGuide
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
      if (kind === "redirects" || kind === "http-status" || kind === "availability") {
        const batch = document.createElement("a");
        batch.href = batchPath;
        batch.textContent = "Проверить список →";
        batch.onclick = (event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
            transfer = raw + (destination ? "\t" + publicAddress(destination) : "");
        };
        actions.append(batch);
      }
      if (kind === "dns" || kind === "whois" || kind === "http-status" || kind === "availability") {
        const link = document.createElement("a");
        const mail = kind === "dns" || kind === "whois";
        link.href = mail ? emailPath : brokenLinksPath;
        link.textContent = mail ? "Почта домена →" : "Битые ссылки →";
        link.onclick = (event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
            transfer = mail ? url.hostname : raw;
        };
        actions.append(link);
      }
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
            if (expected) expected.value = "";
            input.value = root;
            form.requestSubmit();
          });
      }
      controls.append(copyButton(out, summary, kind));
      for (const [path, name, kind] of [[auditPath, "Аудит сайта", "audit"], ...tools, ...pageTools] as const) {
        if (isPageKind(kind) && !(kind === "headers" && ["speed", "http-status"].includes(data.kind) || kind === "bot-access" && data.kind === "robots-txt")) continue;
        if (kind === data.kind) continue;
        const a = document.createElement("a");
        a.textContent = name;
        a.href = path;
        a.onclick = (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          transfer = kind === "audit" ? raw
            : kind === "ssl" || kind === "dns" || kind === "whois"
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
      if (!controller.signal.aborted) {
        checkFinished(kind, "error");
        out.textContent = interrupted;
      }
    } finally {
      if (!controller.signal.aborted) {
        button.disabled = false;
        if (kind !== "audit") out.focus();
      }
    }
  };
}
document.addEventListener("astro:page-load", setup);
