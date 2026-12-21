import type { APIRoute } from "astro";
import { llmsIndex } from "../llms";

export const GET: APIRoute = ({ site }) =>
  new Response(llmsIndex(new URL("/", site)), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
