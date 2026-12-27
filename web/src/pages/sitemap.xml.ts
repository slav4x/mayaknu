import type { APIRoute } from "astro";
import { articleInfo, pages } from "../content";

export const GET: APIRoute = ({ site }) =>
  new Response(
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      Object.keys(pages)
        .map((path) => {
          const article = articleInfo(path);
          const date = article?.modified ?? article?.published;
          const lastmod = date ? `<lastmod>${date}</lastmod>` : "";
          return `<url><loc>${new URL(path, site)}</loc>${lastmod}</url>`;
        })
        .join("") +
      "</urlset>",
    { headers: { "Content-Type": "application/xml" } },
  );
