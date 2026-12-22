// Чистые функции без DOM и сети: их проверяют tests/core.test.mjs.
export const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
export const normalize = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
export const initials = name => (name || "?").trim().split(/\s+/).slice(0, 2).map(x => x[0] || "").join("").toLocaleUpperCase("ru");
const digits = value => String(value ?? "").replace(/\D/g, "");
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

// Строки базы → карточки приложения со строкой для поиска.
export function buildIndex(rawPeople, rawCompanies) {
  const byId = new Map(rawCompanies.map(c => [c.id, { ...c, kind: "company", people: [] }]));
  const people = rawPeople.map(p => {
    const companies = (p.pb_person_companies || []).flatMap(link => {
      const company = byId.get(link.company_id);
      return company ? [{ id: company.id, name: company.name, role: link.role || "", country: company.country || "" }] : [];
    });
    const person = { ...p, kind: "person", companies };
    delete person.pb_person_companies;
    companies.forEach(c => byId.get(c.id).people.push({ id: p.id, name: p.name, role: c.role }));
    return person;
  });
  const hay = (parts, phones) => normalize(parts.flat().filter(Boolean).join(" ")) + " " + phones.map(digits).join(" ");
  people.forEach(p => {
    p.hay = hay([p.name, p.emails, p.phones, p.tags, p.city, countryName(p.country), p.notes, p.companies.map(c => [c.name, c.role, countryName(c.country)].join(" "))], p.phones);
  });
  const companies = [...byId.values()];
  companies.forEach(c => {
    c.hay = hay([c.name, c.search_name, c.emails, c.phones, c.website, c.address, countryName(c.country), c.people.map(x => x.name)], c.phones);
  });
  const collator = new Intl.Collator("ru");
  const byName = (a, b) => collator.compare(a.name, b.name);
  return { people: people.sort(byName), companies: companies.sort(byName) };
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
