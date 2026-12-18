import type { APIRoute } from "astro";
import { pages } from "../content";
export const GET: APIRoute = ({ site }) =>
  new Response(
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      Object.keys(pages)
        .map((url) => "<url><loc>" + new URL(url, site) + "</loc></url>")
        .join("") +
      "</urlset>",
    { headers: { "Content-Type": "application/xml" } },
  );
