import { auditPath, batchPath, brokenLinksPath, emailPath, type siteTools } from "./tools";

type Entry = {
  path: (typeof siteTools)[number][0] | typeof auditPath | "/audit/#compare";
  title: string;
  text: string;
  keywords: string;
  icon: string;
};

const groups: Record<string, Entry[]> = {
  "Диагностика": [
    { path: "/tools/headers/", title: "HTTP-заголовки", text: "Узнайте, как сервер управляет кешированием ответа.", keywords: "cache control кэш max-age etag expires", icon: "M3 4h18v16H3zM3 9h18M7 13h10M7 16h6" },
    { path: auditPath, title: "Аудит сайта", text: "Десять проверок в одной сводке. Узнайте, что исправить в первую очередь.", keywords: "seo ошибки анализ сайта трафик noindex canonical метатеги h1 open graph json ld индексация", icon: "M5 4h14v16H5z M8 9l1 1 2-2 M13 9h3 M8 15l1 1 2-2 M13 15h3" },
    { path: "/", title: "Доступность сайта", text: "Открывается ли страница с сервера Маякну и где прервалось соединение.", keywords: "не работает открывается открыть сайт страница недоступен лежит упал сбой err connection reset timeout timed out closed refused", icon: "M2 12h5l3-8 4 16 3-8h5" },
    { path: "/tools/http-status/", title: "Код ответа сервера", text: "HTTP-коды исходной и конечной страницы, время до первого байта.", keywords: "статус 200 301 302 403 404 410 429 500 502 503 504 ttfb", icon: "M7 6l-5 6 5 6m10-12 5 6-5 6M14 4l-4 16" },
    { path: "/tools/speed/", title: "Скорость ответа", text: "Время ожидания, размер и длительность передачи ответа сервера.", keywords: "ttfb долго грузится медленно тормозит скорость загрузки", icon: "M3 18a10 10 0 1 1 18 0H3z M12 14l5-6 M6 13h1 M12 6v1" },
  ],
  "Ссылки и переезд": [
    { path: "/tools/redirects/", title: "Редиректы", text: "Пройдите цепочку переходов и сравните конечный адрес с ожидаемым.", keywords: "переадресация перенаправление 301 302 307 308 www цикл err too many redirects", icon: "M3 6h11a4 4 0 0 1 0 8H5m4-4-4 4 4 4" },
    { path: brokenLinksPath, title: "Битые ссылки", text: "Найдите ссылки в HTML страницы и проверьте, куда они ведут.", keywords: "404 410 битая ссылка неработающие внутренние внешние ссылки csv", icon: "M10 6l2-2a5 5 0 0 1 7 7l-2 2M14 18l-2 2a5 5 0 0 1-7-7l2-2M3 4l3 3m12 10 3 3" },
    { path: batchPath, title: "Массовая проверка", text: "Вставьте список из таблицы, проверьте до пяти адресов и скачайте CSV.", keywords: "пакетная несколько url excel статус код ответа редиректы 404", icon: "M3 4h18v16H3zM3 9h18M3 14h18M9 4v16" },
  ],
  "Домен и почта": [
    { path: emailPath, title: "Почта домена", text: "Проверьте MX, SPF, DMARC и запись DKIM по селектору.", keywords: "письма письмо в спам спаме не доходят приходят email отправка почтовый dns", icon: "M3 5h18v14H3zM3 6l9 7 9-7" },
    { path: "/tools/dns/", title: "DNS-записи", text: "На какой IP указывает домен и как долго хранятся записи в кеше.", keywords: "a aaaa ns cname mx txt ttl ip адрес dns probe finished nxdomain err name not resolved", icon: "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4" },
    { path: "/tools/whois/", title: "WHOIS", text: "Регистратор, срок регистрации домена и серверы имён.", keywords: "дата продление истекает ns whois владелец", icon: "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20" },
    { path: "/tools/ssl/", title: "SSL-сертификат", text: "Срок действия, совпадение имени сайта и доверие к сертификату.", keywords: "tls https err cert authority invalid date ssl protocol error version or cipher mismatch соединение не защищено", icon: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3" },
  ],
  "SEO и обновления": [
    { path: "/tools/schema/", title: "Микроразметка Schema.org", text: "Разберите типы объектов, ошибки JSON-LD и разметку Microdata.", keywords: "jsonld структурированные данные schema org", icon: "M9 3H7v7l-3 2 3 2v7h2M15 3h2v7l3 2-3 2v7h-2M12 9v1m0 4v1" },
    { path: "/tools/meta-tags/", title: "Метатеги и заголовки", text: "Проверьте Title, Description и порядок заголовков H1–H6.", keywords: "дубли мета h2 h3 описание", icon: "M4 5h16M12 5v9M4 18h16M4 21h10" },
    { path: "/tools/open-graph/", title: "Open Graph", text: "Посмотрите, как может выглядеть карточка ссылки в мессенджере.", keywords: "og image превью telegram вк фото", icon: "M3 4h18v16H3zM3 14l5-5 4 4 3-3 6 6M6 17h8" },
    { path: "/tools/bot-access/", title: "Доступ для роботов", text: "Сопоставьте правила обхода, HTTP-ответ и запреты индексации.", keywords: "x robots tag noindex yandexbot googlebot", icon: "M12 2l9 4v5c0 5-5 9-9 11-4-2-9-6-9-11V6zM8 12l3 3 5-6" },
    { path: "/tools/robots-editor/", title: "Редактор robots.txt", text: "Создайте файл или проверьте свои правила перед публикацией.", keywords: "генератор валидатор синтаксис allow disallow", icon: "M4 16L17 3l4 4-13 13H4zM14 6l4 4M13 20h8" },
    { path: "/tools/robots-txt/", title: "robots.txt", text: "Узнайте, какое правило разрешает или запрещает обход страницы.", keywords: "робот яндекс google yandexbot googlebot индексация disallow allow", icon: "M4 7h16v13H4zM12 3v4M9 12v1m6-1v1M9 16h6" },
    { path: "/tools/sitemap/", title: "Sitemap", text: "Проверьте XML-карту сайта, вложенные карты и число адресов.", keywords: "карта сайта страницы индекс xml sitemap", icon: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15" },
    { path: "/audit/#compare", title: "Сравнение аудитов", text: "Сохраните снимок перед релизом и посмотрите, что изменилось после.", keywords: "до после обновления сравнить версии снимки сайт релиз seo", icon: "M3 7h17l-4-4m4 14H3l4 4" },
  ],
};

export const catalog = Object.entries(groups).flatMap(([group, entries]) =>
  entries.map((entry) => ({ ...entry, group })),
);
