ShortTitle Sitemap в robots.txt
Published 2026-12-21

# Как указать Sitemap в robots.txt

Добавьте в `robots.txt` отдельную строку `Sitemap:` с полным адресом карты сайта, включая `https://` и домен. Если у вас есть индекс карт, достаточно указать его адрес.

```text
User-agent: *
Disallow: /cart/

Sitemap: https://example.com/sitemap.xml
```

Директива действует для всего файла. Если карт несколько и общего индекса нет, добавьте отдельную строку `Sitemap:` для каждой. [Справка Яндекса](https://yandex.ru/support/webmaster/ru/robot-workings/sitemap) · [Справка Google](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)

## Что проверить после изменения

1. Откройте `/robots.txt` на основной версии сайта и убедитесь, что строка появилась именно в опубликованном файле.
2. Вставьте адрес в [чекер Sitemap](/tools/sitemap/). Проверьте HTTP-код, формат XML и доступность дочерних карт. Если есть переадресация, укажите конечный адрес карты.
3. Возьмите несколько URL из карты и проверьте их в [чекере robots.txt](/tools/robots-txt/). Строка `Sitemap:` помогает найти страницы. Их доступность для робота определяется [правилами Allow и Disallow](/blog/robots-txt-user-agent-allow-disallow/).

После [переезда сайта](/blog/smena-hostinga/) проверьте, что адрес карты и URL внутри неё используют новый домен и нужный протокол. Чтобы увидеть ошибки обработки карты, [отправьте её в Яндекс Вебмастер и Google Search Console](/blog/kak-otpravit-sitemap/).
