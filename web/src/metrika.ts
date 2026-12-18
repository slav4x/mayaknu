import { tools } from "./tools";
const key = "mayaknu.analytics.v1";
const id = 115193251;
type Counter = ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number };
declare global {
  interface Window {
    ym?: Counter;
  }
}
function choice() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
let consent = choice();
let previous = "";
let tracked: HTMLElement | undefined;
function track() {
  if (consent !== "yes" || tracked === document.body) return;
  tracked = document.body;
  const url = location.origin + location.pathname;
  const referer =
    previous || (document.referrer ? new URL(document.referrer).origin : "");
  if (!window.ym) {
    const queue: Counter = (...args) => {
      (queue.a ??= []).push(args);
    };
    queue.l = Date.now();
    window.ym = queue;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://mc.yandex.ru/metrika/tag.js?id=" + id;
    document.head.append(script);
    queue(id, "init", {
      ssr: true,
      webvisor: true,
      clickmap: true,
      referrer: referer,
      url,
      accurateTrackBounce: true,
      trackLinks: true,
      defer: true,
    });
  }
  window.ym(id, "hit", url, { title: document.title, referer });
  previous = url;
}
function revoke() {
  window.ym?.(id, "destruct");
  for (const part of document.cookie.split(";")) {
    const name = part.trim().split("=")[0];
    if (!name.startsWith("_ym_")) continue;
    const expired = name + "=; Max-Age=0; Path=/";
    document.cookie = expired;
    document.cookie = expired + "; Domain=" + location.hostname;
  }
  try {
    for (const storage of [localStorage, sessionStorage]) {
      for (const name of Object.keys(storage))
        if (name.startsWith("_ym")) storage.removeItem(name);
    }
  } catch {}
  location.reload();
}
window.addEventListener("storage", (event) => {
  if (event.key !== key && event.key !== null) return;
  consent = choice();
  if (consent !== "yes" && window.ym) revoke();
  else setupConsent();
});
function setupConsent() {
  const bar = document.querySelector<HTMLElement>("#analytics");
  const settings = document.querySelector<HTMLButtonElement>("#cookies");
  if (!bar || !settings) return;
  settings.hidden = false;
  settings.onclick = () => {
    bar.hidden = false;
    bar.querySelector("button")?.focus();
  };
  bar.hidden = consent === "yes" || consent === "no";
  for (const button of bar.querySelectorAll("button")) {
    button.onclick = () => {
      consent = button.value;
      try {
        localStorage.setItem(key, consent);
      } catch {}
      bar.hidden = true;
      if (consent === "no" && window.ym) revoke();
      else track();
    };
  }
  track();
}
document.addEventListener("astro:page-load", setupConsent);

type Goal =
  | "article_tool_click"
  | "check_start"
  | "check_result"
  | "check_error"
  | "check_retry"
  | "tool_switch"
  | "result_copy"
  | "new_domain_check";
export function goal(
  name: Goal,
  kind: string | undefined,
  outcome?: "complete" | "partial" | "error",
) {
  if (consent !== "yes" || !kind || !tools.some((t) => t[2] === kind)) return;
  const page_id =
    tools.find((t) => t[0] === location.pathname)?.[3] ?? "article";
  try {
    const params = { page_id, kind, ...(outcome ? { outcome } : {}) };
    window.ym?.(id, "reachGoal", name, params);
    if (name === "check_start" || name === "check_result") {
      const prefix = kind.replaceAll("-", "_");
      const phase = name === "check_start" ? "start" : "result";
      window.ym?.(id, "reachGoal", `${prefix}_${phase}`, params);
    }
  } catch {
    // A blocked counter must not interrupt a check.
  }
}
let lastHost = "";
export function checkStarted(kind: string | undefined, url: URL) {
  if (consent !== "yes") return;
  goal("check_start", kind);
  const host = url.hostname.replace(/\.$/, "").replace(/^www\./, "");
  if (lastHost && lastHost !== host) goal("new_domain_check", kind);
  lastHost = host;
}

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.origin !== location.origin) return;
  const destination = tools.find((t) => t[0] === link.pathname);
  if (!destination) return;
  const source = tools.find((t) => t[0] === location.pathname);
  if (source && source !== destination) {
    goal("tool_switch", destination[2]);
  } else if (
    location.pathname.startsWith("/blog/") &&
    location.pathname !== "/blog/" &&
    link.closest("article")
  ) {
    goal("article_tool_click", destination[2]);
  }
});
