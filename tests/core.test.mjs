import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sanitizePerson, parseImport, parseCSV, findNew, buildIndex, search, safeURL, escapeHTML, pickCandidates, resolveRanked, INDUSTRIES, NO_INDUSTRY, byIndustry, dialNumber } from "../core.js";

test("JSON-копия сохраняет несколько телефонов, адресов и ссылок по отдельности", () => {
  const [p] = parseImport(JSON.stringify({ contacts: [{ name: "Тест", phones: ["+1", "+2"], emails: ["A@x.com", "b@x.com"], links: ["https://a.com", "https://b.com"], tags: ["а", "б"] }] }), true);
  assert.deepEqual(p.phones, ["+1", "+2"]);
  assert.deepEqual(p.emails, ["a@x.com", "b@x.com"]);
  assert.deepEqual(p.links, ["https://a.com/", "https://b.com/"]);
  assert.deepEqual(p.tags, ["а", "б"]);
});
test("изменение сохраняет id контакта и связи с компаниями", () => {
  const p = sanitizePerson({ id: "7", name: "Анна", companies: [{ id: "c1", name: "Ойл", role: "CEO" }, { name: " " }] });
  assert.equal(p.id, "7");
  assert.deepEqual(p.companies, [{ id: "c1", name: "Ойл", role: "CEO" }]);
});
test("контакт первой версии: компания, должность, пустое имя", () => {
  assert.deepEqual(sanitizePerson({ company: "Ойл", position: "CEO" }).companies, [{ id: null, name: "Ойл", role: "CEO" }]);
  assert.equal(sanitizePerson({ company: "Ойл" }).name, "Ойл");
  assert.equal(sanitizePerson({ name: "Анна", position: "CEO" }).notes, "Должность: CEO");
  assert.throws(() => sanitizePerson({ phones: "+1" }), /имя или компанию/);
});
test("CSV: разделители, кавычки, BOM", () => {
  assert.deepEqual(parseCSV('a,b\n"x, ""y""",z'), [["a", "b"], ['x, "y"', "z"]]);
  const [p] = parseImport("\ufeffИмя;Компания;Телефоны;Теги\r\nАнна;Ойл;+7 900;x, y\r\n", false);
  assert.equal(p.name, "Анна");
  assert.deepEqual(p.phones, ["+7 900"]);
  assert.deepEqual(p.tags, ["x", "y"]);
  assert.throws(() => parseImport("foo;bar\n1;2", false), /нет столбца/);
});
test("повторы находятся по имени и общему контакту, тёзки остаются", () => {
  const person = extra => sanitizePerson({ name: "Иван Петров", ...extra });
  const existing = [person({ phones: ["+7 (900) 111-22-33"] })];
  assert.equal(findNew([person({ phones: ["8 900 111 22 33"] })], existing).length, 0);
  assert.equal(findNew([person({ phones: ["+7 900 999 99 99"] })], existing).length, 1);
  assert.equal(findNew([person({ emails: ["a@b.c"] }), person({ emails: ["a@b.c"] })], []).length, 1);
});
test("индекс связывает людей с компаниями, поиск понимает слова и номера", () => {
  const { people, companies } = buildIndex(
    [{ id: "p", name: "Пётр Орлов", phones: ["+998 (90) 123-45-67"], emails: [], tags: [], pb_person_companies: [{ company_id: "c", role: "Закупки" }] }],
    [{ id: "c", name: "Example Foods", country: "UZ", phones: [], emails: [] }]);
  assert.equal(companies[0].people[0].name, "Пётр Орлов");
  assert.equal(search(people, "foods петр").length, 1);
  assert.equal(search(people, "узбекистан").length, 1);
  assert.equal(search(people, "90 1234567").length, 1);
  assert.equal(search(people, "нет").length, 0);
});
test("опасные ссылки и HTML обезвреживаются", () => {
  assert.equal(safeURL("javascript:alert(1)"), "");
  assert.equal(escapeHTML(`<img onerror="x">'`), "&lt;img onerror=&quot;x&quot;&gt;&#39;");
});

const link = (company_id, role) => ({ company_id, role });
const person = (id, name, links, extra) => ({ id, name, phones: ["+7 700 111 22 33"], emails: ["secret@x.kz"], tags: [], notes: "личное", pb_person_companies: links, ...extra });
const company = (id, name, country, extra) => ({ id, name, country, phones: [], emails: [], ...extra });
const aiBook = buildIndex(
  [person("p1", "Айгуль", [link("c1", "Отдел закупок +7 727 258 00 00")]), person("p2", "Олег", [link("c2", "CEO")]), person("p3", "Дана", [], { country: "Казахстан" })],
  [company("c1", "Rakhat", "KZ"), company("c2", "Wilmar Oils", "SG"), company("c3", "Масло-Дел", null), company("c4", "Без страны", null)]);

test("отбор для ИИ: страна кодом и словом, записи без страны — только при совпадении слова", () => {
  const { refs, total } = pickCandidates(aiBook, { countries: ["KZ"], words: ["масл", "oil"], roles: ["закуп"] });
  assert.deepEqual(refs.map(r => r.id).sort(), ["c1", "c3", "p1", "p3"]);
  assert.equal(total, 3);
});
test("отбор для ИИ без страны идёт по словам и должностям; пустой план ничего не отбирает", () => {
  assert.deepEqual(pickCandidates(aiBook, { countries: [], words: ["oil"], roles: [] }).refs.map(r => r.id), ["c2", "p2"]);
  assert.deepEqual(pickCandidates(aiBook, { countries: [], words: [], roles: ["закуп"] }).refs.map(r => r.id), ["c1", "p1"]);
  assert.equal(pickCandidates(aiBook, {}).lines.length, 0);
});
test("в ИИ не уходят телефоны, почта и заметки", () => {
  const text = pickCandidates(aiBook, { countries: ["KZ", "SG"], words: [], roles: [] }).lines.join("\n");
  assert.match(text, /Rakhat.*Айгуль \(Отдел закупок/);
  assert.doesNotMatch(text, /700|727|secret|личное/);
});
test("ответ ИИ: чужие и повторные номера отбрасываются", () => {
  const refs = [{ kind: "people", id: "a" }, { kind: "companies", id: "b" }];
  assert.deepEqual(resolveRanked([{ n: 2, reason: "x" }, { n: 2, reason: "y" }, { n: 9, reason: "z" }, { n: 0 }], refs), [{ kind: "companies", id: "b", reason: "x" }]);
});

const oilBook = buildIndex(
  [person("p1", "Айгуль", [link("c1", "Закупки")]), person("p2", "Олег", [link("c3", "CEO")])],
  [company("c1", "Альфа", "KZ", { industry: "Масла и жиры", industry_guess: false }), company("c2", "Бета", "KZ", { industry: "Масла и жиры", industry_guess: true }), company("c3", "Гамма", "KZ", { industry: null })]);
test("отрасль: обычный поиск и фильтр находят компании и их людей", () => {
  assert.deepEqual(search(oilBook.people, "масла").map(x => x.id), ["p1"]);
  assert.deepEqual(byIndustry(oilBook.companies, "Масла и жиры").map(x => x.id), ["c1", "c2"]);
  assert.deepEqual(byIndustry(oilBook.people, "Масла и жиры").map(x => x.id), ["p1"]);
  assert.deepEqual(byIndustry(oilBook.companies, NO_INDUSTRY).map(x => x.id), ["c3"]);
  assert.equal(byIndustry(oilBook.companies, "").length, 3);
});
test("отбор для ИИ по отрасли: точные выше предположений, предположения помечены", () => {
  const { lines, refs } = pickCandidates(oilBook, { industries: ["Масла и жиры"] });
  assert.deepEqual(refs.filter(r => r.kind === "companies").map(r => r.id), ["c1", "c2"]);
  assert.match(lines[0], /отрасль: Масла и жиры(?! \(вероятно)/);
  assert.match(lines[1], /отрасль: Масла и жиры \(вероятно\)/);
});
test("список отраслей в приложении и в функции ИИ одинаков", async () => {
  const source = await readFile(new URL("../supabase/functions/ai/index.ts", import.meta.url), "utf8");
  const list = JSON.parse(source.match(/const INDUSTRIES = (\[[^\]]*\]) as const/)[1].replace(/,\s*\]$/, "]"));
  assert.deepEqual(list, INDUSTRIES);
});
test("номер для звонка: ноль в скобках и 00 после кода страны", () => {
  assert.equal(dialNumber("+49 (0)30 123-45"), "+493012345");
  assert.equal(dialNumber("0049 (0) 30 12345"), "+493012345");
  assert.equal(dialNumber("8 (903) 123-45-67"), "89031234567");
  assert.equal(dialNumber("(0) 30 12345"), "03012345");
});
test("источники сохраняются при восстановлении из копии", () => {
  const [p] = parseImport(JSON.stringify({ contacts: [{ name: "Тест", sources: ["Выставка; 2024"] }] }), true);
  assert.deepEqual(p.sources, ["Выставка; 2024"]);
});
