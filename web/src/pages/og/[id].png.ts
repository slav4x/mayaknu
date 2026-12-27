import { Resvg } from "@resvg/resvg-js";
import type { APIRoute } from "astro";
import { pages, tools, previewId } from "../../content";
import { auditPath } from "../../tools";
import land from "../../land.txt?raw";

const font = {
  loadSystemFonts: false,
  fontFiles: ["art/inter.ttf"],
  defaultFontFamily: "Inter",
};
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const svg = (body: string) =>
  new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" font-family="Inter">${body}</svg>`,
    { font },
  );
function lines(title: string, size: number) {
  const result: string[] = [];
  let line = "";
  for (const word of title.split(" ")) {
    const candidate = (line + " " + word).trim();
    const bounds = svg(
      `<text x="0" y="100" font-size="${size}">${escape(candidate)}</text>`,
    ).getBBox();
    if (!bounds?.width) throw Error("Не удалось отрисовать заголовок");
    if (bounds.width > 750 && line) {
      result.push(line);
      line = word;
    } else line = candidate;
  }
  return [...result, line];
}
function atlas() {
  const bits = Buffer.from(land, "base64");
  let dots = "";
  for (let y = 0; y < 630; y += 10)
    for (let x = 650; x < 1200; x += 10) {
      const k = Math.round(y / 3.5) * 480 + Math.round((x - 650) / 3.5) + 216;
      if (bits[k >> 3] & (1 << (k % 8))) dots += `M${x} ${y}h5v5h-5z`;
    }
  return dots;
}
const dots = atlas();
export function getStaticPaths() {
  return Object.keys(pages).map((path) => ({
    params: { id: previewId(path) },
    props: { path },
  }));
}
export const GET: APIRoute = ({ props, site }) => {
  const path = String(props.path);
  const label = path === auditPath || tools.some((t) => t[0] === path)
    ? "Онлайн-проверка"
    : path.startsWith("/blog/")
      ? "Блог"
      : "О сервисе";
  const title = pages[path].h1
    .replace("DNS_PROBE_FINISHED_NXDOMAIN", "Ошибка NXDOMAIN")
    .replace(/^(?:ERR_\w+(?: и ERR_\w+)?)\. /, "");
  let size = 66,
    rows = lines(title, size);
  while (rows.length > 4 && size > 36) {
    size -= 4;
    rows = lines(title, size);
  }
  const image = svg(`
  <rect width="1200" height="630" fill="white"/>
  <defs><linearGradient id="fade"><stop stop-color="#fff"/><stop offset="1" stop-color="#bdc4ca"/></linearGradient></defs>
  <path fill="url(#fade)" d="${dots}"/>
  <path d="M845 438Q980 90 1125 220" stroke="#9299a1" stroke-width="2.5" fill="none"/>
  <g fill="#191c20">
   <circle cx="845" cy="438" r="10"/><circle cx="1125" cy="220" r="10"/>
   <text x="68" y="95" font-size="46" letter-spacing="-2">Маякну</text>
   ${rows.map((row, i) => `<text x="68" y="${338 + (i - (rows.length - 1) / 2) * size * 1.14}" font-size="${size}" letter-spacing="-1.7">${escape(row)}</text>`).join("")}
   <text x="68" y="559" font-size="26" fill="#59616b">${label}  /  ${escape(site!.host)}</text>
  </g>`);
  return new Response(new Uint8Array(image.render().asPng()), {
    headers: { "Content-Type": "image/png" },
  });
};
