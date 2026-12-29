import { checkFinished, goal } from "./metrika";
import { copyButton, element, guideLink } from "./report-ui";

const kind = "robots-editor";
const limit = 500 * 1024;
type Note = { line: number; text: string; tone: "bad" | "warn" };

function mapUrl(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\s#\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function inspect(text: string) {
  const notes: Note[] = [];
  let errors = 0, warnings = 0;
  function add(line: number, message: string, tone: Note["tone"] = "bad") {
    if (tone === "bad") errors++;
    else warnings++;
    if (notes.length < 50) notes.push({ line, text: message, tone });
  }
  const bytes = new TextEncoder().encode(text).length;
  let groups = 0, rules = 0, maps = 0;
  if (bytes > limit) {
    add(0, "Текст больше 500 КиБ. Сократите файл перед проверкой.");
  } else {
    let agent = 0;
    const patterns = new Map<string, string>();
    let sawRule = false;
    const lines = text.split(/\r\n?|\n/);
    for (const [index, raw] of lines.entries()) {
      const n = index + 1;
      const line = raw.split("#", 1)[0].trim();
      if (!line) continue;
      const colon = line.indexOf(":");
      if (colon < 1) {
        add(n, "Нужно название директивы и двоеточие.");
        continue;
      }
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (name === "user-agent") {
        if (!agent || sawRule) {
          groups++;
          patterns.clear();
          sawRule = false;
        }
        agent = n;
        if (!/^(?:\*|[A-Za-z_-]+)$/.test(value))
          add(n, "Укажите одно имя робота, например Googlebot, или звёздочку *.");
      } else if (name === "allow" || name === "disallow") {
        if (!agent) add(n, "Перед правилом нужна строка User-agent.");
        sawRule = true;
        rules++;
        if (!value) {
          add(n, "Пустое правило не ограничивает обход.", "warn");
          continue;
        }
        if (!value.startsWith("/") || /\s/.test(value))
          add(n, "Начните путь с / и замените пробелы на %20.");
        if (name === "disallow" && ["/", "/*"].includes(value))
          add(n, "Запрет охватывает весь сайт для этой группы, кроме более точных исключений.", "warn");
        const prior = patterns.get(value);
        if (prior) add(n, prior === name ? "Повтор правила в группе." : "Для одного пути заданы Allow и Disallow.", "warn");
        patterns.set(value, name);
      } else if (name === "sitemap") {
        if (!mapUrl(value)) add(n, "Укажите полный URL карты с http:// или https://.");
        else maps++;
      } else {
        add(n, name === "noindex"
          ? "Для запрета индексации используйте метатег robots или X-Robots-Tag."
          : "Редактор не проверяет эту директиву. Сверьте её с документацией робота.", "warn");
      }
    }
    if (agent && !sawRule) add(agent, "В последней группе нет правил обхода.", "warn");
    if (!groups && !maps) add(0, "Нет групп User-agent и ссылок Sitemap. Проверьте, нужны ли правила.", "warn");
  }
  return { notes, errors, warnings, groups, rules, maps };
}

export function initRobotsEditor() {
  const form = document.querySelector<HTMLFormElement>("form[data-kind=robots-editor]")!;
  const source = form.querySelector<HTMLTextAreaElement>("#target")!;
  const modes = form.querySelectorAll<HTMLButtonElement>(".robots-mode button");
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const deny = form.querySelector<HTMLTextAreaElement>("#robots-deny")!;
  const allow = form.querySelector<HTMLTextAreaElement>("#robots-allow")!;
  const site = form.querySelector<HTMLInputElement>("#robots-map")!;
  const agent = form.querySelector<HTMLSelectElement>("#robots-agent")!;
  const out = document.querySelector<HTMLElement>("#result")!;
  let generate = false;
  function invalidate() {
    out.hidden = true;
    out.replaceChildren();
    for (const field of [deny, allow, site]) field.setCustomValidity("");
  }
  form.oninput = invalidate;
  modes.forEach((mode, index) => {
    mode.disabled = false;
    mode.onclick = () => {
      generate = index === 1;
      invalidate();
      source.disabled = generate;
      form.querySelector<HTMLElement>("#robots-source")!.hidden = generate;
      form.querySelector<HTMLElement>("#robots-builder")!.hidden = !generate;
      modes.forEach(button => button.setAttribute("aria-pressed", String(button === mode)));
      submit.textContent = generate ? "Сформировать" : "Проверить текст";
      form.querySelector<HTMLElement>("#robots-note")!.textContent = generate
        ? "По одному пути в строке. Без ограничений разрешим обход всего сайта."
        : "Можно вставить несколько групп правил.";
    };
  });

  function build() {
    const lines = ["User-agent: " + agent.value];
    for (const [field, rule] of [[deny, "Disallow"], [allow, "Allow"]] as const) {
      for (const [index, line] of field.value.split("\n").entries()) {
        const path = line.trim();
        if (!path) continue;
        if (!path.startsWith("/") || /[\s#]/.test(path)) {
          field.setCustomValidity("Строка " + (index + 1) + ". Укажите путь с / без пробелов и #.");
          field.reportValidity();
          return;
        }
        lines.push(rule + ": " + path);
      }
    }
    if (lines.length === 1) lines.push("Allow: /");
    if (site.value.trim()) {
      if (!mapUrl(site.value.trim())) {
        site.setCustomValidity("Нужна полная ссылка на карту без логина, пароля и фрагмента.");
        site.reportValidity();
        return;
      }
      lines.push("", "Sitemap: " + site.value.trim());
    }
    return lines.join("\n") + "\n";
  }

  submit.disabled = false;
  form.onsubmit = event => {
    event.preventDefault();
    const text = generate ? build() : source.value;
    if (!text) return;
    goal("check_start", kind);
    const { notes, errors, warnings, groups, rules, maps } = inspect(text);
    out.replaceChildren();
    out.hidden = false;
    out.dataset.tone = errors ? "bad" : warnings ? "warn" : "good";
    const title = errors ? "Исправьте ошибки в robots.txt" : warnings ? "Проверьте предупреждения" :
      generate ? "Файл robots.txt готов" : "Ошибок в проверенных правилах нет";
    out.append(element("h2", "", title));
    if (groups || rules || maps)
      out.append(element("small", "", `Групп — ${groups} · Правил — ${rules} · Карт — ${maps}`));
    if (notes.length) {
      const list = element("ul", "");
      for (const note of notes) {
        const item = element("li", "");
        item.dataset.tone = note.tone;
        const label = note.tone === "warn" ? "Предупреждение" : "Ошибка";
        item.append(element("strong", "", label + (note.line ? ", строка " + note.line : "") + ". "), note.text);
        list.append(item);
      }
      out.append(list);
      if (notes.length < errors + warnings)
        out.append(element("small", "", "Показаны первые 50 замечаний из " + (errors + warnings) + "."));
    }
    if (!errors) {
      if (generate) out.append(element("pre", "", text));
      const controls = element("div", "controls");
      const download = element("button", "", "Скачать robots.txt");
      download.onclick = () => {
        const link = element("a", "");
        link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
        link.download = "robots.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      };
      controls.append(copyButton(out, text, kind), download);
      out.append(controls);
    }
    const link = element("a", "", "Проверить правила на опубликованном сайте →");
    link.href = "/tools/robots-txt/";
    const guide = /^\s*noindex\s*:/im.test(text)
      ? guideLink("noindex-x-robots-tag", "Где задать noindex")
      : warnings && !errors
        ? guideLink("robots-txt-user-agent-allow-disallow", "Как проверить Allow и Disallow")
        : guideLink("kak-sozdat-robots-txt", "Как составить и проверить robots.txt");
    out.append(guide, element("br", ""), link);
    checkFinished(kind, "complete");
    out.focus();
  };
}
