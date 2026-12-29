import type { CheckResponse } from "./generated/api/types.gen";
import { runCheck } from "./check";
import { element as el, line, metrics } from "./report-ui";
import "./page-reports.css";

type Speed = Extract<CheckResponse, { kind: "speed" }>;
type Robots = Extract<CheckResponse, { kind: "robots-txt" }>;
type Seo = NonNullable<Speed["seo"]>;
type Result = [string, "good" | "warn" | "bad"];
const heading = (name: string) => el("h3", "section-title", name);
const note = (text: string) => el("p", "page-note", text);
const missing = "Не найдено";

export function markup(card: HTMLElement, seo: Seo): Result {
  const blocks = seo.jsonLdBlocks ?? [];
  const count = seo.microdataCount ?? 0;
  const issues = blocks.filter((b) => b.issues.length).length;
  metrics(card, [
    ["Блоки JSON-LD", String(seo.jsonLdCount)],
    ["С ошибками JSON", String(seo.jsonLdErrors)],
    ["Объекты Microdata", String(count)],
  ]);
  if (blocks.length) {
    card.append(heading("Проверка блоков JSON-LD"));
    blocks.forEach(({ types, issues, errorOffset }, i) => {
      const row = el("section", "page-item");
      row.append(
        el(
          "strong",
          "",
          "Блок " + (i + 1) + " · " + (types.join(", ") || "Тип не указан"),
        ),
      );
      if (errorOffset)
        row.append(line("Позиция в байтах", String(errorOffset)));
      for (const issue of issues) row.append(note(issue));
      if (!issues.length)
        row.append(el("small", "stamp", "В базовых проверках ошибок нет"));
      card.append(row);
    });
    if (seo.jsonLdCount > blocks.length)
      card.append(note("Показаны первые " + blocks.length + " блоков."));
  }
  if (count) {
    card.append(
      heading("Microdata"),
      line("Типы itemtype", seo.microdataTypes?.join(", ") || missing),
    );
    if (seo.microdataUntyped)
      card.append(
        note(
          "Объектов itemscope без itemtype — " +
            seo.microdataUntyped +
            ". Уточните тип, если описываете сущность Schema.org.",
        ),
      );
  }
  if (!seo.jsonLdCount && !count) {
    card.append(
      note(
        "В исходном HTML нет JSON-LD и Microdata. Если разметку добавляет скрипт, проверьте итоговый DOM в браузере.",
      ),
    );
    return ["Микроразметка не найдена", "warn"];
  }
  card.append(
    note(
      "Проверяем синтаксис JSON и структуру разметки. Набор обязательных свойств зависит от типа объекта и поисковой системы.",
    ),
  );
  return issues || seo.jsonLdErrors || seo.microdataUntyped
    ? ["Проверьте разметку", "warn"]
    : ["Микроразметка найдена", "good"];
}

export function metadata(card: HTMLElement, seo: Seo): Result {
  const advice: string[] = [];
  for (const [label, value, count] of [
    ["Title", seo.title, seo.titleCount],
    ["Description", seo.description, seo.descriptionCount],
  ] as const) {
    card.append(
      heading(label),
      el("p", "", value || missing),
      el(
        "small",
        "stamp",
        `Тегов — ${count ?? "нет данных"} · Символов в отчёте — ${Array.from(value).length}`,
      ),
    );
    if (!value) advice.push("Добавьте содержательный " + label + ".");
    if (count && count > 1)
      advice.push("Найдено несколько " + label + ". Оставьте один вариант.");
  }
  const headings = seo.headings ?? [];
  card.append(
    heading("Заголовки H1–H6"),
    line("Всего", String(seo.headingCount ?? headings.length)),
    line("Из них H1", String(seo.h1Count)),
  );
  if (!seo.h1)
    advice.push("Проверьте наличие основного заголовка H1 с текстом.");
  if (seo.h1Count > 1)
    advice.push("Несколько H1. Убедитесь, что читателю понятна иерархия.");
  if (headings.some((h, i) => h.level > (headings[i - 1]?.level ?? 0) + 1))
    advice.push(
      "Есть пропуск уровня заголовков. Проверьте вложенность разделов.",
    );
  if (headings.some((h) => !h.text))
    advice.push("Заполните или уберите пустые заголовки.");
  for (const h of headings) {
    const row = el("div", "page-heading");
    row.style.paddingInlineStart = (h.level - 1) * 10 + "px";
    row.append(
      el("b", "", "H" + h.level),
      el("span", "", h.text || "Без текста"),
    );
    card.append(row);
  }
  if ((seo.headingCount ?? 0) > headings.length)
    card.append(note("Показаны первые " + headings.length + " заголовков."));
  if (advice.length) card.append(heading("Что проверить"), ...advice.map(note));
  return advice.length
    ? ["Проверьте теги страницы", "warn"]
    : ["Основные теги заполнены", "good"];
}

export function social(
  card: HTMLElement,
  seo: Seo,
  host: string,
  signal: AbortSignal,
): Result {
  const preview = el("div", "share-preview");
  const cover = el("div", "share-cover");
  if (seo.ogImage) {
    const load = el("button", "", "Загрузить изображение");
    load.type = "button";
    cover.append(
      load,
      el("small", "", "Отдельный запрос Маякну · JPEG или PNG до 2 МиБ и 4 Мп"),
    );
    load.onclick = async () => {
      load.disabled = true;
      load.textContent = "Загружаем…";
      try {
        const { data, error } = await runCheck("speed", seo.ogImage, signal, {
          preview: true,
        });
        if (signal.aborted) return;
        if (
          data?.kind !== "speed" ||
          !data.preview?.startsWith("data:image/jpeg;base64,")
        ) {
          cover.textContent =
            error ||
            "Нет миниатюры. Проверьте доступ без параметров, размер и формат файла.";
          return;
        }
        const img = el("img", "");
        img.src = data.preview;
        img.alt = seo.ogImageAlt || "Миниатюра Open Graph";
        cover.replaceChildren(img);
      } catch {
        if (!signal.aborted)
          cover.textContent = "Не удалось получить миниатюру.";
      }
    };
  } else cover.textContent = "Нет доступного og:image";
  preview.append(
    cover,
    el("small", "", seo.ogSiteName || host),
    el("strong", "", seo.ogTitle || seo.title || host),
    el("p", "", seo.ogDescription || seo.description),
  );
  card.append(
    heading("Предпросмотр ссылки"),
    preview,
    note(
      "Если нет og:title или og:description, используем Title и Description. Вид карточки зависит от приложения.",
    ),
  );
  for (const [name, value] of Object.entries({
    title: seo.ogTitle,
    description: seo.ogDescription,
    type: seo.ogType,
    url: seo.ogUrl,
    site_name: seo.ogSiteName,
    image: seo.ogImage,
    "image:alt": seo.ogImageAlt,
    "image:width": seo.ogImageWidth,
    "image:height": seo.ogImageHeight,
  }))
    card.append(line("og:" + name, value || missing));
  const absent = Object.entries({
    title: seo.ogTitle,
    type: seo.ogType,
    url: seo.ogUrl,
    image: seo.ogImage,
  })
    .filter(([, value]) => !value)
    .map(([key]) => "og:" + key);
  if (absent.length)
    card.append(note("Добавьте или исправьте " + absent.join(", ") + "."));
  return absent.length
    ? ["Не хватает данных для карточки", "warn"]
    : ["Основные поля Open Graph заполнены", "good"];
}

export function headers(card: HTMLElement, data: Speed): Result {
  const fields = data.headers ?? [];
  const get = (name: string) =>
    fields.find((h) => h.name === name)?.value ?? "";
  const policy = get("Cache-Control");
  const directives = policy
    .toLowerCase()
    .split(",")
    .map((d) => d.trim());
  const ttl = (name: string) => {
    const matches = directives.filter((d) => d.split("=")[0].trim() === name);
    const value = matches[0]
      ?.split("=")[1]
      ?.trim()
      .replace(/^"(\d+)"$/, "$1");
    return matches.length === 1 && value && /^\d+$/.test(value)
      ? Number(value)
      : undefined;
  };
  const max = ttl("max-age"),
    shared = ttl("s-maxage");
  card.append(heading("Кеширование"));
  if (directives.includes("no-store"))
    card.append(note("no-store запрещает кешам сохранять ответ."));
  else {
    if (directives.includes("private"))
      card.append(
        note("private разрешает хранение только в личном кеше пользователя."),
      );
    if (directives.includes("no-cache"))
      card.append(
        note(
          "no-cache требует сверяться с сервером перед повторным использованием.",
        ),
      );
    if (max !== undefined) card.append(line("max-age", max + " с"));
    if (shared !== undefined)
      card.append(line("s-maxage", shared + " с · для общих кешей"));
    if (max === 0)
      card.append(
        note(
          "Ответ сразу устаревает. Проверьте, поддерживает ли сервер повторную валидацию.",
        ),
      );
    if (!policy && !get("Expires"))
      card.append(
        note(
          "Срок свежести не задан. Браузер может определить его самостоятельно.",
        ),
      );
    if (get("ETag") || get("Last-Modified"))
      card.append(
        note(
          "Есть валидатор для условного запроса. Поддержку ответа 304 отдельно не проверяли.",
        ),
      );
  }
  card.append(heading("Заголовки конечного ответа"));
  for (const field of fields) card.append(line(field.name, field.value));
  if (!fields.length) card.append(note("Нет данных по выбранным заголовкам."));
  card.append(
    note(
      "Показываем только выбранные поля. Значения ETag и Content-Security-Policy скрыты.",
    ),
  );
  return !fields.length || (data.steps.at(-1)?.status ?? 0) >= 400
    ? ["Проверьте ответ сервера", "warn"]
    : ["Заголовки получены", "good"];
}

export function noindex(values: string[], agent: string) {
  return values.some((value) => {
    let applies = true;
    return value.split(",").some((part) => {
      const pair = part.trim().match(/^([\w*-]+)\s*:\s*(.*)$/);
      if (pair && !/^(?:max-|unavailable_after)/i.test(pair[1])) {
        const who = pair[1].toLowerCase();
        applies =
          who === "*" ||
          who === agent.toLowerCase() ||
          (who === "yandex" && agent === "YandexBot");
      }
      const directive = pair && !/^max-/i.test(pair[1]) ? pair[2] : part;
      return applies && /(?:^|\s)(noindex|none)(?:\s|$)/i.test(
        directive.replace(/max-image-preview:\s*none/gi, ""),
      );
    });
  });
}

export function bots(card: HTMLElement, data?: Speed, robots?: Robots): Result {
  const seo = data?.seo;
  const last = data?.steps.at(-1);
  const x =
    seo?.xRobotsTag ??
    data?.headers
      ?.filter((h) => h.name === "X-Robots-Tag")
      .map((h) => h.value) ??
    [];
  const meta = seo?.robots ?? [];
  const complete = seo?.status === "ok" && data?.stop === "complete";
  let blocked = false,
    uncertain = !complete || !robots || !!data?.transitions;
  if (data?.transitions)
    card.append(
      note(
        "Были перенаправления. Правила robots.txt относятся к исходному URL, теги и заголовки — к конечному. Проверьте конечный URL отдельно.",
      ),
    );
  for (const agent of ["YandexBot", "Googlebot"]) {
    const d = robots?.decisions.find((item) => item.agent === agent);
    const deny = d?.access === "disallowed";
    const restrict = noindex(x, agent) || noindex(meta, agent);
    if (!d || d.access === "unknown") uncertain = true;
    blocked ||= deny || restrict;
    card.append(
      heading(agent),
      line(
        "Обход исходного URL",
        deny ? "Запрещён" : d?.access === "allowed" ? "Разрешён" : "Нет данных",
      ),
    );
    if (d?.rule)
      card.append(
        line(
          "Строка " + d.rule.line,
          d.rule.directive + " · " + d.rule.pattern,
        ),
      );
    card.append(
      line(
        "Запрет индексации",
        restrict
          ? "Есть noindex или none"
          : complete
            ? "Не обнаружен"
            : "Недостаточно данных",
      ),
    );
    if (deny && restrict)
      card.append(note("При закрытом обходе робот может не увидеть noindex."));
  }
  card.append(
    heading("Что получил Маякну"),
    line("robots.txt", String(robots?.httpStatus ?? "Нет ответа")),
    line("X-Robots-Tag", x.join(" · ") || missing),
    line(
      "Meta robots",
      meta.join(" · ") || (complete ? missing : "HTML не проверен"),
    ),
  );
  if (seo?.canonical) card.append(line("Canonical", seo.canonical));
  card.append(
    note(
      "Запрос от Маякну. Фактический визит робота и присутствие в поиске не проверяем.",
    ),
  );
  if (last && last.status >= 400)
    return ["Страница вернула HTTP " + last.status, "bad"];
  if (blocked) return ["Обнаружены ограничения", "warn"];
  return uncertain
    ? ["Нужна дополнительная проверка", "warn"]
    : ["Явных запретов не обнаружено", "good"];
}
