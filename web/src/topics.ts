import { pages } from "./content";

const topics: [string, [string, string][]][] = [
  ["Аудит сайта", [
    ["tehnicheskiy-audit-sayta", "Как провести аудит"],
    ["proverka-sayta-posle-obnovleniya", "Проверка после обновления"],
    ["zagolovki-h1-h6", "Вложенность H1–H6"],
    ["title-description-h1", "Title, Description и H1"],
    ["proverka-canonical", "Как проверить canonical"],
    ["/audit/", "Запустить аудит"],
  ]],
  ["Разметка и карточки ссылок", [
    ["proverka-mikrorazmetki", "Проверка Schema.org"],
    ["oshibki-json-ld", "Ошибки JSON-LD"],
    ["nastroyka-open-graph", "Настройка Open Graph"],
    ["net-prevyu-ssylki", "Нет картинки в Telegram и ВК"],
  ]],
  ["HTTP-заголовки и кеш", [
    ["proverka-http-zagolovkov", "Как читать ответ сервера"],
    ["cache-control", "Настройка Cache-Control"],
    ["sayt-pokazyvaet-staruyu-versiyu", "Открывается старая версия"],
  ]],
  ["Ссылки и переезд", [
    ["kak-nayti-bitye-ssylki", "Поиск битых ссылок"],
    ["massovaya-proverka-http-kodov", "HTTP-коды по списку"],
    ["proverka-redirektov-posle-pereezda", "Редиректы после переезда"],
    ["smena-hostinga", "Смена хостинга"],
    ["www-bez-www", "Сайт с www и без www"],
    ["err-too-many-redirects", "Слишком много переадресаций"],
  ]],
  ["Почта и заявки", [
    ["proverka-dkim", "Как найти селектор DKIM"],
    ["pisma-popadayut-v-spam", "Письма попадают в спам"],
    ["spf-dmarc", "Проверка SPF и DMARC"],
    ["mx-zapisi", "Входящая почта и MX"],
    ["txt-zapis", "Проверка TXT-записи"],
    ["net-zayavok", "Найти потерянную заявку"],
  ]],
  ["Скорость сайта", [
    ["kak-proverit-skorost-sayta", "Проверка скорости"],
    ["kak-umenshit-ttfb", "Высокий TTFB"],
    ["sayt-dolgo-zagruzhaetsya", "Медленная загрузка в браузере"],
  ]],
  ["Соединение", [
    ["site-ne-otkryvaetsya", "Сайт не открывается"],
    ["err-connection-timed-out", "Время ожидания истекло"],
    ["err-connection-reset", "Соединение сброшено"],
    ["err-connection-refused", "Отказ в подключении"],
    ["err-connection-closed", "Соединение закрыто"],
  ]],
  ["HTTP-ошибки", [
    ["oshibka-403", "Ошибка 403"],
    ["oshibka-404", "Ошибка 404"],
    ["oshibka-500", "Ошибка 500"],
    ["oshibka-502", "Ошибка 502"],
    ["oshibka-503", "Ошибка 503"],
    ["oshibka-504", "Ошибка 504"],
  ]],
  ["DNS", [
    ["dns-server", "Как работает DNS"],
    ["ip-domena", "IP по имени сайта"],
    ["a-i-cname", "Записи A и CNAME"],
    ["obnovlenie-dns", "Когда обновятся записи"],
    ["dns-probe-finished-nxdomain", "Ошибка NXDOMAIN"],
    ["err-name-not-resolved", "Браузер не находит имя сайта"],
    ["ochistit-kesh-dns", "Очистка кеша в Windows"],
    ["/tools/dns/", "Проверить DNS"],
  ]],
  ["WHOIS", [
    ["kak-proverit-whois", "Как проверить домен"],
    ["srok-deystviya-domena", "Срок действия домена"],
    ["kak-uznat-registratora-domena", "Узнать регистратора"],
    ["whois-domen-ne-nayden", "Домен не найден"],
  ]],
  ["Обход и индексация", [
    ["kak-sozdat-robots-txt", "Создание robots.txt"],
    ["noindex-x-robots-tag", "Где искать noindex"],
    ["kak-proverit-robots-txt", "Как проверить robots.txt"],
    ["robots-txt-user-agent-allow-disallow", "User-agent, Allow и Disallow"],
    ["poiskovik-ne-obhodit-stranitsu", "Почему робот не обходит страницу"],
    ["sitemap-v-robots-txt", "Sitemap в robots.txt"],
  ]],
  ["Sitemap", [
    ["kak-proverit-sitemap-xml", "Как проверить карту"],
    ["sitemap-ne-chitaetsya", "Почему карта не читается"],
    ["indeks-sitemap", "Индекс и дочерние карты"],
    ["kak-otpravit-sitemap", "Отправить карту поисковикам"],
  ]],
  ["Сайт на телефоне", [
    ["mobile", "Телефон и компьютер"],
    ["android", "Сайты на Android"],
    ["iphone", "Страницы на iPhone"],
    ["mobile-internet", "Wi-Fi и мобильная сеть"],
    ["safari", "Ошибки Safari"],
    ["browser", "Сбой в одном браузере"],
  ]],
  ["HTTPS", [
    ["https", "Ошибки HTTPS"],
    ["err-ssl-version-or-cipher-mismatch", "Неподдерживаемый протокол"],
    ["err-cert-authority-invalid", "Доверие к сертификату"],
    ["err-ssl-protocol-error", "Ошибка протокола SSL"],
    ["/tools/ssl/", "Проверить SSL"],
  ]],
];

export const blogTopics = topics.map(([name, entries]) => ({
  name,
  links: entries.map(([slug, label]) => ({
    href: slug.startsWith("/") ? slug : `/blog/${slug}/`,
    label,
  })),
}));

export function relatedArticles(path: string, markdown: string) {
  const links = blogTopics.find(topic => topic.links.some(link => link.href === path))?.links;
  if (!links) throw Error("Нет темы для статьи " + path);
  const articles = links.filter(link => link.href.startsWith("/blog/"));
  const start = articles.findIndex(link => link.href === path);
  const others = [...articles.slice(start + 1), ...articles.slice(0, start)];
  const mentioned = (href: string) => Number(markdown.includes(`](${href})`));
  return others.sort((a, b) => mentioned(a.href) - mentioned(b.href))
    .slice(0, 2).map(({href}) => ({href, title: pages[href].h1}));
}
