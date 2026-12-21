import type { APIRoute } from "astro";
import { llmsFull } from "../llms";

export const GET: APIRoute = ({ site }) =>
  new Response(llmsFull(new URL("/", site)), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
