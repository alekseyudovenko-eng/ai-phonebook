import test from "node:test";
import assert from "node:assert/strict";
import { buildIndex } from "../core.js";
import { webQuery, findKnown, toDraft, mergeDraft, webCard } from "../web.js";

const book = buildIndex(
  [{ id: "p", name: "Иван Орлов", phones: ["8 (701) 111-22-33"], emails: ["ivan@secret.kz"], links: [], tags: [], city: "", country: "", notes: "личное", pb_person_companies: [{ company_id: "c", role: "Закупки +7 727 258 00 00" }] }],
  [{ id: "c", name: 'ТОО "Example Foods"', country: "KZ", phones: ["+7 727 000 00 00"], emails: ["info@secret.kz"], website: "https://example.com" }]);
const found = { kind: "person", name: "Иван Орлов", company: "Example Foods LLP", role: "Директор", city: "Алматы", country: "KZ", phones: ["+7 701 111 22 33", "+7 727 333 44 55"], emails: ["Office@example.com"], links: ["https://example.com/", "javascript:alert(1)"], summary: "Производитель <b>масел</b>", sources: ["https://www.example.com/contacts"] };
const date = new Date(2026, 11, 23);

test("в интернет не уходят телефоны, почта и заметки", () => {
  const text = [...book.people, ...book.companies].map(webQuery).join("\n");
  assert.match(text, /Человек: Иван Орлов, Закупки, компания ТОО "Example Foods", Казахстан/);
  assert.match(text, /Компания: ТОО "Example Foods", Казахстан, https:\/\/example\.com/);
  assert.doesNotMatch(text, /701|727|secret|личное/);
});
test("найденное узнаётся в книге, однофамилец из другой компании — нет", () => {
  assert.equal(findKnown(found, book).id, "p");
  assert.equal(findKnown({ ...found, company: "Другая" }, book), null);
  assert.equal(findKnown({ kind: "company", name: "Example Foods", country: "KZ" }, book).id, "c");
  assert.equal(findKnown({ kind: "company", name: "Example Foods", country: "TR" }, book), null);
  assert.equal(findKnown({ kind: "company", name: "—", country: "" }, book), null);
});
test("черновик хранит источник; компания становится контактом", () => {
  const draft = toDraft(found, date);
  assert.deepEqual(draft.links, ["https://example.com/"]);
  assert.match(draft.notes, /23\.12\.2026.*\nИсточники: https:\/\/www\.example\.com\/contacts/);
  const company = toDraft({ ...found, kind: "company", name: "Foo", company: "", role: "" }, date);
  assert.equal(company.name, "Foo");
  assert.deepEqual(company.companies.map(c => c.name), ["Foo"]);
});
test("дополнение карточки не меняет данные владельца", () => {
  const person = book.people[0];
  const merged = mergeDraft(person, toDraft(found, date));
  assert.equal(merged.id, "p");
  assert.deepEqual(merged.phones, ["8 (701) 111-22-33", "+7 727 333 44 55"]);
  assert.deepEqual(merged.emails, ["ivan@secret.kz", "office@example.com"]);
  assert.deepEqual(merged.companies, person.companies);
  assert.equal(merged.city, "Алматы");
  assert.match(merged.notes, /^личное\n\nИз интернета/);
});
test("карточка результата обезвреживает HTML и отмечает отсутствие источника", () => {
  const html = webCard(found, 0, null, true);
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /javascript:|не подтверждён/);
  assert.match(webCard({ ...found, sources: [] }, 0, null, false), /не подтверждён/);
});
