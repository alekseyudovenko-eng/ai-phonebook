// Поиск в интернете: запрос из карточки, сравнение найденного с книгой и подготовка черновика. Без DOM и сети.
import { escapeHTML as esc, normalize, safeURL, sanitizePerson, countryName, withoutContacts } from "./core.js";

// В интернет уходят имя, должность, компания, город и страна. Телефоны, почта и заметки — нет.
export function webQuery(item) {
  const company = item.kind === "company" ? null : item.companies[0];
  const parts = item.kind === "company"
    ? [`Компания: ${item.name}`, countryName(item.country), item.website]
    : [`Человек: ${item.name}`, company?.role, company && `компания ${company.name}`, item.city, countryName(item.country || company?.country)];
  return parts.map(x => withoutContacts(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join(", ").slice(0, 800);
}

// «ООО "Ромашка"» и «Ромашка LLC» — одна компания.
const FORMS = new Set(["ооо", "оао", "зао", "ао", "пао", "тоо", "ип", "чп", "сп", "llc", "llp", "ltd", "limited", "inc", "corp", "gmbh", "ag", "sa", "bv", "plc", "jsc", "co", "company"]);
const nameKey = name => {
  const words = normalize(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.filter(x => !FORMS.has(x)).join(" ") || words.join(" "));
};
export function findKnown(found, book) {
  const key = nameKey(found.name);
  if (!key) return null;
  if (found.kind === "company") {
    const same = book.companies.filter(c => nameKey(c.name) === key);
    const item = same.find(c => c.country && countryName(c.country) === countryName(found.country)) || same.find(c => !c.country || !found.country);
    return item ? { kind: "companies", id: item.id, name: item.name } : null;
  }
  // Одного имени мало: у однофамильца будет другая компания.
  const item = book.people.find(p => nameKey(p.name) === key && p.companies.some(c => nameKey(c.name) === nameKey(found.company)));
  return item ? { kind: "people", id: item.id, name: item.name } : null;
}

export function toDraft(found, date = new Date()) {
  const company = found.kind === "company" ? found.name : found.company;
  const sources = found.sources.map(safeURL).filter(Boolean);
  return sanitizePerson({
    ...found, id: null,
    companies: [{ name: company, role: found.kind === "company" ? "" : found.role }],
    position: found.kind === "company" ? "" : found.role,
    notes: [`Из интернета, ${date.toLocaleDateString("ru")}: ${found.summary}`, sources.length && `Источники: ${sources.join(" ")}`].filter(Boolean).join("\n")
  });
}
// Данные владельца не заменяем: найденное только добавляется, а пустые поля заполняются.
export function mergeDraft(person, draft) {
  const add = (own, extra, key) => {
    const seen = new Set(own.map(key));
    return own.concat(extra.filter(x => !seen.has(key(x)) && seen.add(key(x))));
  };
  return {
    ...person,
    phones: add(person.phones, draft.phones, x => x.replace(/\D/g, "").slice(-9)),
    emails: add(person.emails, draft.emails, normalize),
    links: add(person.links, draft.links, x => x.replace(/^https?:\/\/(www\.)?|\/+$/g, "")),
    companies: add(person.companies, draft.companies, c => nameKey(c.name)),
    city: person.city || draft.city,
    country: person.country || draft.country,
    notes: [person.notes, draft.notes].filter(Boolean).join("\n\n")
  };
}

const host = url => new URL(url).hostname.replace(/^www\./, "");
const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
export function webCard(found, index, known, canMerge) {
  const place = [found.city, countryName(found.country)].filter(Boolean).join(", ");
  const job = found.kind === "company" ? "Компания" : [found.role, found.company].filter(Boolean).join(" · ");
  const sources = found.sources.map(safeURL).filter(Boolean);
  const links = found.links.map(safeURL).filter(Boolean);
  const line = (label, values) => values.length ? `<p><span class="hint">${label}:</span> ${values.join(", ")}</p>` : "";
  return `<article class="web-card"><strong>${esc(found.name)}</strong><p class="hint">${esc([job, place].filter(Boolean).join(" · "))}</p>
    <p>${esc(found.summary)}</p>
    ${line("Телефоны", found.phones.map(esc))}${line("Почта", found.emails.map(esc))}${line("Ссылки", links.map(x => link(x, host(x))))}
    ${sources.length ? line("Источники", sources.map(x => link(x, host(x)))) : `<p class="form-error">Источник не подтверждён, проверьте сами.</p>`}
    ${known ? `<p>Уже в книге: <button class="link" type="button" data-known="${known.kind}" data-id="${esc(known.id)}">${esc(known.name)}</button></p>` : ""}
    <div class="web-actions">${canMerge ? `<button class="button secondary" type="button" data-merge="${index}">Дополнить карточку</button>` : ""}<button class="button secondary" type="button" data-add="${index}">Добавить в книгу</button></div></article>`;
}
