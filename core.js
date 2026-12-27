// Чистые функции без DOM и сети: их проверяют tests/core.test.mjs.
export const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
export const normalize = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
export const initials = name => (name || "?").trim().split(/\s+/).slice(0, 2).map(x => x[0] || "").join("").toLocaleUpperCase("ru");
const digits = value => String(value ?? "").replace(/\D/g, "");
// «+49 (0)30 …»: ноль в скобках набирают только внутри страны.
export const dialNumber = value => (/^\s*(\+|00)/.test(value) ? value.replace(/\(0\)/g, "") : value).replace(/^\s*00/, "+").replace(/[^\d+]/g, "");
const unique = list => [...new Set(list)];

export function safeURL(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch { return ""; }
}

// Принимает и массив (JSON-копия), и текст (форма, CSV).
export function toList(value, separator = /\r?\n|;/) {
  const items = Array.isArray(value) ? value : String(value ?? "").split(separator);
  return unique(items.map(x => String(x ?? "").trim()).filter(Boolean));
}

export function sanitizePerson(input) {
  const text = key => String(input[key] ?? "").trim();
  const listed = Array.isArray(input.companies)
    ? input.companies
    : [{ name: input.company, role: input.position }];
  const companies = listed
    .map(c => ({ id: c.id || null, name: String(c.name ?? "").trim(), role: String(c.role ?? "").trim() }))
    .filter(c => c.name);
  const name = text("name") || companies[0]?.name || "";
  if (!name) throw new Error("Укажите имя или компанию.");
  const role = String(input.position ?? "").trim();
  const notes = text("notes");
  return {
    id: input.id || null, name, companies,
    phones: toList(input.phones),
    emails: toList(input.emails, /[\s;,]+/).map(x => x.toLowerCase()),
    links: toList(input.links, /[\s;,]+/).map(safeURL).filter(Boolean),
    tags: toList(input.tags, /[,;\n]/),
    sources: toList(input.sources),
    city: text("city"), country: text("country"),
    // Должность без компании некуда привязать, поэтому сохраняем её в заметках.
    notes: role && !companies.length ? [`Должность: ${role}`, notes].filter(Boolean).join("\n") : notes
  };
}

export function parseCSV(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const delimiter = [";", ",", "\t"].reduce((best, d) => first.split(d).length > first.split(best).length ? d : best, ";");
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === delimiter) { row.push(cell); cell = ""; }
    else if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(value => value.trim()));
}

const HEADERS = { "имя": "name", "имя и фамилия": "name", "name": "name", "full name": "name", "компания": "company", "company": "company", "должность": "position", "position": "position", "телефон": "phones", "телефоны": "phones", "phone": "phones", "phones": "phones", "почта": "emails", "email": "emails", "emails": "emails", "страна": "country", "country": "country", "город": "city", "city": "city", "ссылки": "links", "links": "links", "теги": "tags", "tags": "tags", "заметки": "notes", "notes": "notes" };
export function parseImport(text, isJSON) {
  if (isJSON) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed?.contacts;
    if (!Array.isArray(list)) throw new Error("В JSON нет списка контактов.");
    return list.map(sanitizePerson);
  }
  const rows = parseCSV(text.replace(/^\ufeff/, ""));
  if (rows.length < 2) throw new Error("В CSV не найдены строки контактов.");
  const keys = rows[0].map(value => HEADERS[normalize(value)]);
  if (!keys.includes("name") && !keys.includes("company")) throw new Error("В CSV нет столбца «Имя» или «Компания».");
  return rows.slice(1).map(row => {
    const record = {};
    keys.forEach((key, i) => { if (key) record[key] = row[i] ?? ""; });
    return record;
  }).filter(r => String(r.name ?? "").trim() || String(r.company ?? "").trim()).map(sanitizePerson);
}

// Повтор: то же имя и общий телефон, почта или компания (либо у обоих нет никаких данных).
export function findNew(incoming, existing) {
  const seen = new Set();
  const keys = p => {
    const name = normalize(p.name);
    const list = [
      ...p.phones.map(x => `${name}|p|${digits(x).slice(-8)}`),
      ...p.emails.map(x => `${name}|e|${normalize(x)}`),
      ...p.companies.map(c => `${name}|c|${normalize(c.name)}`)
    ];
    return list.length ? list : [`${name}|`];
  };
  existing.forEach(p => keys(p).forEach(k => seen.add(k)));
  return incoming.filter(p => {
    const own = keys(p);
    const duplicate = own.some(k => seen.has(k));
    own.forEach(k => seen.add(k));
    return !duplicate;
  });
}

// Тот же список — в supabase/functions/ai/index.ts: функция ИИ выбирает отрасли из него.
export const INDUSTRIES = [
  "Масла и жиры", "Пищевые ингредиенты", "Кондитерские изделия", "Хлеб, выпечка и снеки",
  "Молочные продукты и мороженое", "Мясо и рыба", "Напитки, чай и кофе", "Другие продукты питания",
  "Сельское хозяйство и зерно", "Корма и ветеринария", "Химия и олеохимия", "Косметика и бытовая химия",
  "Энергетика и биотопливо", "Медицина и фармацевтика", "Упаковка и бумага", "Оборудование и инжиниринг",
  "Другая промышленность", "Торговля и дистрибуция", "Розничная торговля", "Логистика и порты",
  "Гостиницы, общепит и туризм", "Строительство и недвижимость", "ИТ и связь", "Финансы и инвестиции",
  "Консалтинг, право и кадры", "Лаборатории и сертификация", "Реклама и выставки", "СМИ и рыночная аналитика",
  "Другие услуги", "Ассоциации и НКО", "Госорганы и дипмиссии", "Наука и образование",
];
export const NO_INDUSTRY = "-";
export const industryText = c => c.industry ? `${c.industry}${c.industry_guess ? " (вероятно)" : ""}` : "";
// Человек относится к отраслям всех своих компаний. NO_INDUSTRY — компании, у которых отрасль не определена.
export function byIndustry(items, industry) {
  if (!industry) return items;
  const fits = c => industry === NO_INDUSTRY ? !c.industry : c.industry === industry;
  return items.filter(item => item.kind === "company" ? fits(item) : item.companies.some(fits));
}

// Строки базы → карточки приложения со строкой для поиска.
export function buildIndex(rawPeople, rawCompanies) {
  const byId = new Map(rawCompanies.map(c => [c.id, { ...c, kind: "company", people: [] }]));
  const people = rawPeople.map(p => {
    const companies = (p.pb_person_companies || []).flatMap(link => {
      const company = byId.get(link.company_id);
      return company ? [{ id: company.id, name: company.name, role: link.role || "", country: company.country || "", industry: company.industry || "" }] : [];
    });
    const person = { ...p, kind: "person", companies, photo: p.pb_photos?.thumb || "", photoSource: p.pb_photos?.source || "" };
    delete person.pb_person_companies;
    delete person.pb_photos;
    companies.forEach(c => byId.get(c.id).people.push({ id: p.id, name: p.name, role: c.role }));
    return person;
  });
  const hay = (parts, phones) => normalize(parts.flat().filter(Boolean).join(" ")) + " " + phones.map(digits).join(" ");
  people.forEach(p => {
    p.hay = hay([p.name, p.emails, p.phones, p.tags, p.city, countryName(p.country), p.notes, p.companies.map(c => [c.name, c.role, countryName(c.country), c.industry].join(" "))], p.phones);
  });
  const companies = [...byId.values()];
  companies.forEach(c => {
    c.hay = hay([c.name, c.search_name, c.emails, c.phones, c.website, c.address, countryName(c.country), c.industry, c.people.map(x => x.name)], c.phones);
  });
  const collator = new Intl.Collator("ru");
  const byName = (a, b) => collator.compare(a.name, b.name);
  return { people: people.sort(byName), companies: companies.sort(byName) };
}

// Квадрат на снимке: zoom 1 — самый большой, x и y — центр в долях снимка; за край квадрат не выходит.
export function cropBox(width, height, zoom, x, y) {
  const size = Math.min(width, height) / zoom;
  const clamp = (value, length) => Math.min(Math.max(value * length, size / 2), length - size / 2);
  const cx = clamp(x, width), cy = clamp(y, height);
  return { size, left: cx - size / 2, top: cy - size / 2, x: cx / width, y: cy / height };
}

export function search(items, query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const phone = /^[\d\s()+.-]+$/.test(query) ? digits(query) : "";
  return items.filter(item => (phone.length > 3 && item.hay.includes(phone)) || words.every(w => item.hay.includes(w)));
}

const regions = new Intl.DisplayNames(["ru"], { type: "region" });
export function countryName(code) {
  if (!/^[A-Za-z]{2}$/.test(code || "")) return code || "";
  try { return regions.of(code.toUpperCase()); } catch { return code; }
}

// ИИ-поиск. Отбор идёт на устройстве по признакам от ИИ; в ИИ уходят только эти строки, без телефонов, почты и заметок.
const MAX_LINES = 400, MAX_PEOPLE = 8;
export function pickCandidates(book, plan) {
  const stems = list => unique((list || []).map(normalize).filter(x => x.length > 2));
  const words = stems(plan.words), roles = stems(plan.roles);
  const industries = new Set(plan.industries || []);
  const countries = new Set((plan.countries || []).map(x => normalize(countryName(String(x).trim()))));
  const inCountry = codes => codes.some(x => x && countries.has(normalize(countryName(x))));
  const hits = (text, list) => list.filter(x => text.includes(x)).length;
  const roleHits = role => hits(normalize(role), roles);
  const rows = [];
  const add = (item, codes, score) => {
    const known = codes.some(Boolean);
    // Запись без страны берём, только если совпало слово: иначе она ничем не подтверждена.
    if (countries.size ? inCountry(codes) || (!known && score) : score) rows.push({ item, score });
  };
  for (const c of book.companies) add(c, [c.country], 2 * hits(c.hay, words) + (industries.has(c.industry) ? (c.industry_guess ? 1 : 2) : 0) + Math.max(0, ...c.people.map(p => roleHits(p.role))));
  for (const p of book.people) if (!p.companies.length) add(p, [p.country], 2 * hits(p.hay, words));
  rows.sort((a, b) => b.score - a.score);

  const refs = [];
  const ref = (kind, id) => `#${refs.push({ kind, id })}`;
  const clean = value => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const lines = rows.slice(0, MAX_LINES).map(({ item }) => {
    const head = [clean(item.name), item.city, countryName(item.country)];
    if (item.kind === "person") return [`${ref("people", item.id)} человек: ${head[0]}`, ...head.slice(1), item.tags.join(", ")].filter(Boolean).map(clean).join(" | ");
    const line = [`${ref("companies", item.id)} компания: ${head[0]}`, head[2], item.industry && `отрасль: ${industryText(item)}`, item.website, item.procurement && `закупки: ${withoutContacts(item.procurement)}`];
    const rank = p => 2 * hits(normalize(p.name), words) + roleHits(p.role);
    const people = [...item.people].sort((a, b) => rank(b) - rank(a)).slice(0, MAX_PEOPLE)
      .map(p => `${ref("people", p.id)} ${clean(p.name)}${p.role ? ` (${clean(withoutContacts(p.role))})` : ""}`);
    return [...line.filter(Boolean).map(clean), people.length ? `люди: ${people.join("; ")}` : ""].filter(Boolean).join(" | ");
  });
  return { lines, refs, total: rows.length };
}
// В должностях и поле закупок из старых списков попадаются телефоны и почта.
export const withoutContacts = value => String(value).replace(/\S+@\S+/g, "").replace(/\+?\d[\d\s().-]{5,}\d/g, "");

// Номера из ответа ИИ → записи книги; несуществующие и повторные номера отбрасываются.
export function resolveRanked(items, refs) {
  const seen = new Set();
  return (items || []).flatMap(({ n, reason }) => {
    const found = refs[n - 1];
    if (!found || seen.has(found.id)) return [];
    seen.add(found.id);
    return [{ ...found, reason: String(reason ?? "") }];
  });
}
