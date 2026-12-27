ShortTitle Индекс Sitemap и дочерние карты
Published 2026-12-21

# Как устроен индекс Sitemap и дочерние карты

Обычная XML-карта содержит адреса страниц в `<urlset>`. Индекс содержит адреса файлов карт в `<sitemapindex>`. Например, каталог можно разбить на карты товаров и категорий, чтобы проверять каждый файл отдельно.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://example.com/sitemap-products.xml.gz</loc>
  </sitemap>
  <sitemap>
    <loc>https://example.com/sitemap-categories.xml</loc>
  </sitemap>
</sitemapindex>
```

Для каждой дочерней карты укажите полный URL. Внутри индекса размещайте обычные карты. Если индексов несколько, отправьте их отдельно. Для обычной карты протокол допускает до 50 000 URL и до 50 МиБ после распаковки. При превышении разбейте её на несколько файлов. [Протокол Sitemap](https://www.sitemaps.org/protocol.html) · [Рекомендации Google по индексам карт](https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps)

## Как проверить дочерние файлы

Вставьте индекс в [чекер Sitemap](/tools/sitemap/). Если у индекса HTTP 200, проверьте строки дочерних карт по отдельности. Например, архив товаров может читаться, а карта категорий возвращать 404. [Что сделать, если карта недоступна](/blog/sitemap-ne-chitaetsya/)

Маякну проверяет до 12 карт за запуск и читает до 2 МиБ на файл. Для большого индекса можно вставить нужную дочернюю ссылку отдельно. Готовый индекс укажите в [robots.txt](/blog/sitemap-v-robots-txt/) или [отправьте через кабинет поисковика](/blog/kak-otpravit-sitemap/).
