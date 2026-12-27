import type { CheckResponse } from "./generated/api/types.gen";
import { element, line } from "./report-ui";

export function publicAddress(url: URL) {
  return url.origin + url.pathname;
}

export function compareDestination(data: CheckResponse, target: URL) {
  const expected = publicAddress(target);
  const steps = "steps" in data ? data.steps : [];
  const last = steps.at(-1);
  if (!last || data.stop !== "complete")
    return { match: null, actual: "", expected, message: "Конечный адрес не подтверждён" };

  const actual = publicAddress(new URL(last.url));
  const match = actual === expected;
  const message = match
    ? "Адрес совпал"
    : steps.length === 1
      ? "Перехода нет, адрес отличается"
      : "Переход ведёт на другой адрес";
  return { match, actual, expected, message };
}

export function showDestination(out: HTMLElement, data: CheckResponse, target: URL) {
  if (data.kind !== "redirects") return;
  const result = compareDestination(data, target);
  const status = result.actual && data.steps.at(-1)?.status;
  const failed = status && status >= 400;
  const temporary = data.steps.some((step) => [302, 303, 307].includes(step.status));
  const block = element("section", "destination");
  block.dataset.tone = result.match === false || failed ? "bad"
    : result.match === null || temporary ? "warn" : "good";
  block.append(
    element("h3", "", result.message + (status ? " · HTTP " + status : "")),
    line("Ожидали", result.expected),
    line("Получили", result.actual || "Проверка прервалась"),
  );
  if (failed) block.append(element("div", "", "Конечная страница вернула ошибку."));
  if (temporary) block.append(element("div", "", "Есть временный переход. Для постоянного переезда проверьте, подходит ли 301 или 308."));
  block.append(element("small", "", "Сравниваем протокол, домен и путь без параметров и фрагмента."));
  if (result.match === false || failed) {
    out.dataset.tone = "bad";
    const symbol = out.querySelector(".symbol");
    if (symbol) symbol.textContent = "×";
  }
  out.querySelector(".report-head")?.after(block);
}
