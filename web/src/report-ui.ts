import { goal } from "./metrika";

export function copyButton(out: HTMLElement, summary: string, kind: string, label = "Скопировать") {
  const copy = element("button", "", label);
  let manual: HTMLTextAreaElement | undefined;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      if (!copy.isConnected) return;
      manual?.remove();
      manual = undefined;
      goal("result_copy", kind);
      copy.textContent = "Скопировано";
    } catch {
      if (!copy.isConnected) return;
      if (!manual) {
        manual = element("textarea", "ym-disable-keys");
        manual.readOnly = true;
        manual.setAttribute("aria-label", "Текст отчёта для ручного копирования");
        manual.value = summary;
        out.append(manual);
      }
      copy.textContent = label;
      manual.focus();
      manual.select();
    }
  };
  return copy;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls: string,
  text = "",
) {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
export function guideLink(slug: string, label: string) {
  const link = element("a", "reading", label + " →");
  link.href = "/blog/" + slug + "/";
  return link;
}

export function line(label: string, value: string) {
  const row = element("div", "fact");
  row.append(element("span", "", label), element("div", "", value));
  return row;
}
export function metrics(out: HTMLElement, items: [string, string][]) {
  const grid = element("div", "metrics");
  for (const [label, value] of items) {
    const cell = element("div", "metric");
    cell.append(element("span", "", label), element("strong", "", value));
    grid.append(cell);
  }
  out.append(grid);
}

export function panel(
  out: HTMLElement,
  state: string,
  title: string,
  host: string,
  location: string,
  startedAt: string,
) {
  out.dataset.tone = state;
  const card = element("section", "summary-card");
  const header = element("div", "report-head");
  const identity = element("div", "identity");
  const when = new Date(startedAt).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  identity.append(
    element("h2", "", title),
    element("small", "stamp", [host, when, location].join(" · ")),
  );
  const symbol = element(
    "span",
    "symbol",
    state === "good" ? "✓" : state === "bad" ? "×" : "!",
  );
  symbol.setAttribute("aria-hidden", "true");
  header.append(symbol, identity);
  card.append(header);
  out.append(card);
  return card;
}
