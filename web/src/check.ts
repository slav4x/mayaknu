import type { CheckData, CheckError, CheckResponse } from "./generated/api/types.gen";
import { errors } from "./report";

type ApiKind = CheckData["body"]["kind"];
export type CheckKind = Exclude<ApiKind, "email">;

export function parseAddress(value: string) {
  const raw = value.trim().split("#", 1)[0];
  try {
    const url = new URL(raw.includes("://") ? raw : "https://" + raw);
    if (
      url.hostname.includes(".") &&
      !url.username &&
      !url.password &&
      !url.port &&
      !/[\\\s]/.test(raw) &&
      ["http:", "https:"].includes(url.protocol)
    ) return { raw, url };
  } catch {
    return null;
  }
  return null;
}

export function checkTarget(kind: CheckKind, raw: string, url: URL) {
  return kind === "ssl" || kind === "dns" || kind === "whois" ? url.hostname : raw;
}

export async function runCheck(
  kind: ApiKind,
  target: string,
  signal: AbortSignal,
  options: { seo?: boolean; preview?: boolean; links?: boolean; selector?: string } = {},
) {
  const path: CheckData["url"] = "/api/v1/check";
  const body: CheckData["body"] = { kind, target, ...options };
  const response = await fetch(path, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(17000)]),
  });
  const payload: unknown = await response.json();
  if (response.ok) return { data: payload as CheckResponse };

  const retry = response.headers.get("Retry-After") ?? "";
  const retryAfter = response.status === 429 && /^\d+$/.test(retry) ? Number(retry) : 0;
  const { code } = payload as CheckError;
  return {
    retryAfter,
    error: retryAfter
      ? "Лимит проверок Маякну. Повторите через " + retry + " с."
      : errors[code] ?? "Сервис временно недоступен. Повторите позже.",
  };
}

export const interrupted = "Проверка прервана. Проверьте соединение и повторите попытку.";
