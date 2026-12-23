// Чистые функции без сети: какие адреса можно открывать и какие картинки на странице относятся к человеку.
// Человек определяется только по тексту рядом с картинкой. Лица не сравниваются.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = text => text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, code) => {
  if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? all;
  const number = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : " ";
});
const normalize = value => String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const plain = html => normalize(decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ")));

// Только обычные публичные адреса: без IP, портов, паролей и внутренних имён.
export function publicURL(value, base) {
  let url;
  try { url = new URL(value, base); } catch { return ""; }
  const host = url.hostname.replace(/\.$/, "");
  if (!["https:", "http:"].includes(url.protocol) || url.port || url.username || url.password) return "";
  if (!host.includes(".") || host.includes(":") || /^[\d.]+$/.test(host) || /\.(local|localhost|internal|lan|home|corp|arpa)$/.test(host)) return "";
  return url.href;
}

function attributes(tag) {
  const found = {};
  for (const [, key, a, b, c] of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) found[key.toLowerCase()] ??= decode(a ?? b ?? c ?? "").trim();
  return found;
}
// Самый крупный вариант из srcset; запятые внутри адреса не разделяют варианты.
function largest(srcset) {
  const list = [...String(srcset ?? "").matchAll(/(\S+?)(?:\s+([\d.]+)[wx])?\s*(?:,\s+|,?$)/g)].map(m => [m[1], Number(m[2]) || 1]);
  return list.sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

// Имя подтверждено, если рядом стоят все слова одного из написаний (отчество и инициалы не требуются).
export function nameMatcher(names) {
  const variants = names.map(name => normalize(name).split(" ").filter(word => word.length > 1)).filter(words => words.length > 1);
  return text => {
    const words = new Set(normalize(text).split(" "));
    return variants.some(variant => variant.every(word => words.has(word)));
  };
}

const JUNK = /(logo|icon|sprite|banner|placeholder|avatar-default|blank|pixel|spacer|flag)/i;
const NEAR = 700; // символов разметки до и после картинки

export function pickImages(html, pageURL, names, limit = 3) {
  const matches = nameMatcher(names);
  const clean = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const found = new Map();
  const add = (src, score) => {
    const url = src && !src.startsWith("data:") ? publicURL(src, pageURL) : "";
    if (!url || /\.svg$/i.test(new URL(url).pathname) || JUNK.test(new URL(url).pathname)) return;
    found.set(url, Math.max(score, found.get(url) ?? 0));
  };

  const images = [...clean.matchAll(/<img\b[^>]*>/gi)];
  images.forEach((image, i) => {
    const a = attributes(image[0]);
    const src = largest(a.srcset || a["data-srcset"]) || a["data-src"] || a["data-lazy-src"] || a.src;
    let file = "";
    try { file = decodeURIComponent(new URL(src, pageURL).pathname.split("/").pop()); } catch { /* имя файла не читается */ }
    if (matches(`${a.alt ?? ""} ${a.title ?? ""}`)) return add(src, 3);
    if (matches(file)) return add(src, 3);
    // Подпись ищем до соседней картинки, чтобы не взять имя другого человека из списка сотрудников.
    const start = image.index, end = start + image[0].length;
    const after = clean.slice(end, Math.min(end + NEAR, images[i + 1]?.index ?? Infinity));
    if (matches(plain(after))) add(src, 2);
  });

  // Главная картинка страницы подходит, если сама страница посвящена этому человеку.
  const title = clean.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const heading = [...clean.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => m[1]).join(" ");
  if (matches(plain(`${title} `)) || matches(plain(heading))) {
    for (const [tag] of clean.matchAll(/<meta\b[^>]*>/gi)) {
      const a = attributes(tag);
      if (/^(og:image(:url|:secure_url)?|twitter:image)$/i.test(a.property || a.name || "")) add(a.content, 1);
    }
  }
  return [...found].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([url]) => url);
}

// Формат определяем по содержимому: заголовку сервера не доверяем.
export function imageType(bytes) {
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (text(1, 4) === "PNG") return "image/png";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (text(4, 12) === "ftypavif") return "image/avif";
  return "";
}
