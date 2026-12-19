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
