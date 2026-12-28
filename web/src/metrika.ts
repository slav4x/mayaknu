import type { CheckResponse } from "./generated/api/types.gen";
import { auditPath, catalogPath, siteTools as tools } from "./tools";
const noticeKey = "mayaknu.cookieNotice.v1";
const id = 115193251;
type Counter = ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number };
declare global {
  interface Window {
    ym?: Counter;
  }
}
function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const enabled =
  import.meta.env.PROD &&
  location.origin === "https://mayaknu.ru" &&
  stored("mayaknu.analytics.v1") !== "no";
let dismissed = enabled && stored(noticeKey) === "seen";
let previous = "";
let tracked: HTMLElement | undefined;
function track() {
  if (!enabled || tracked === document.body) return;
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
function setupNotice() {
  const bar = document.querySelector<HTMLElement>("#analytics");
  const button = bar?.querySelector("button");
  if (!bar || !button) return;
  bar.hidden = dismissed || !enabled;
  button.onclick = () => {
    dismissed = true;
    bar.hidden = true;
    try {
      localStorage.setItem(noticeKey, "seen");
    } catch {
      // Keep the notice closed during SPA navigation without storage.
    }
  };
}
document.addEventListener("astro:page-load", () => {
  setupNotice();
  track();
});

type Goal =
  | "links_export"
  | "links_check"
  | "audit_snapshot_save"
  | "audit_snapshot_compare"
  | "batch_export"
  | "batch_cancel"
  | "destination_compare"
  | "article_tool_click"
  | "check_start"
  | "check_result"
  | "check_error"
  | "check_retry"
  | "tool_switch"
  | "result_copy"
  | "new_domain_check";
type Outcome = "complete" | "partial" | "error";
export function goal(
  name: Goal,
  kind: string | undefined,
  outcome?: Outcome,
) {
  if (!enabled || !kind || (kind !== "audit" && !tools.some((t) => t[2] === kind))) return;
  const page_id = location.pathname === catalogPath ? "catalog" : location.pathname === auditPath
    ? "audit"
    : tools.find((t) => t[0] === location.pathname)?.[3] ?? "article";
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
  if (!enabled) return;
  goal("check_start", kind);
  const host = url.hostname.replace(/\.$/, "").replace(/^www\./, "");
  if (lastHost && lastHost !== host) goal("new_domain_check", kind);
  lastHost = host;
}

export function reportOutcome(data: CheckResponse): Outcome {
  if (data.stop === "complete") return "complete";
  if ("steps" in data && data.steps.length) return "partial";
  if (data.kind === "dns" && data.stop === "partial") return "partial";
  if (data.kind === "robots-txt" && data.httpStatus !== null) return "partial";
  if (data.kind === "sitemap" &&
      (data.robotsStatus !== null || data.maps.some((map) => map.httpStatus !== null)))
    return "partial";
  return "error";
}

export function checkFinished(kind: string, outcome: Outcome) {
  goal(outcome === "error" ? "check_error" : "check_result", kind, outcome);
}

function toolKind(path: string) {
  return path === auditPath ? "audit" : tools.find((t) => t[0] === path)?.[2];
}

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.origin !== location.origin) return;
  const destination = toolKind(link.pathname);
  if (!destination) return;
  const source = toolKind(location.pathname);
  if (location.pathname === catalogPath || (source && source !== destination)) {
    goal("tool_switch", destination);
  } else if (
    location.pathname.startsWith("/blog/") &&
    location.pathname !== "/blog/" &&
    link.closest("article")
  ) {
    goal("article_tool_click", destination);
  }
});
