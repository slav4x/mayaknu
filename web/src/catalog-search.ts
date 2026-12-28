export function initCatalog() {
  const root = document.querySelector<HTMLElement>(".directory");
  if (!root) return;
  const input = root.querySelector("input")!;
  const buttons = root.querySelectorAll<HTMLButtonElement>(".filters button");
  const reset = root.querySelector<HTMLButtonElement>(".reset")!;
  const status = root.querySelector("small")!;
  const normalize = (s: string) => s.toLowerCase().replaceAll("ё", "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
  const entries = Array.from(root.querySelectorAll<HTMLAnchorElement>(".cards a"), link => ({
    link, text: normalize([link.textContent, link.dataset.keywords, link.dataset.group].join(" ")),
  }));
  function filter(group: string) {
    const terms = normalize(input.value).split(" ");
    let count = 0;
    for (const {link, text} of entries) {
      link.hidden = (!!group && link.dataset.group !== group) || !terms.every(term => text.includes(term));
      if (!link.hidden) count++;
    }
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.group === group));
    status.textContent = count ? "Найдено " + count + " из " + entries.length : "По этому запросу ничего не найдено.";
    reset.hidden = count > 0;
  }
  let group = "";
  for (const button of buttons) button.onclick = () => filter(group = button.dataset.group!);
  input.oninput = () => filter(group);
  reset.onclick = () => {
    input.value = "";
    filter(group = "");
    input.focus();
  };
  root.querySelector<HTMLElement>(".picker")!.hidden = false;
  filter(group);
}
