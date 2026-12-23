import { escapeHTML as esc, initials, safeURL, sanitizePerson, parseImport, findNew, buildIndex, search, countryName } from "./core.js";
import * as api from "./api.js";
import * as store from "./store.js";

const $ = selector => document.querySelector(selector);
const LIMIT = 100;
let book = { people: [], companies: [] };
let tab = "people";
let shown = LIMIT;
let selected = null;
let editing = null;
let toastTimer, installPrompt;

function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 3200);
}
const errorText = error => error instanceof TypeError ? "Нет связи с сервером." : error.message || "Что-то пошло не так.";
function status(message) { $("#status").textContent = message; }

function showLogin(message = "") {
  $("#loginView").hidden = false;
  $("#bookView").hidden = true;
  $("#toolbar").hidden = true;
  $("#loginError").textContent = message;
}
function showBook() {
  $("#loginView").hidden = true;
  $("#bookView").hidden = false;
  $("#toolbar").hidden = false;
}
async function handle(error) {
  if (error instanceof api.AuthError) showLogin(errorText(error));
  else toast(errorText(error));
}

function subtitle(item) {
  if (item.kind === "company") return [countryName(item.country), item.people.length ? `людей: ${item.people.length}` : ""].filter(Boolean).join(" · ");
  const first = item.companies[0];
  return [first?.role, first?.name].filter(Boolean).join(" · ") || item.emails[0] || item.phones[0] || "";
}
function renderList() {
  const all = book[tab];
  const rows = search(all, $("#search").value);
  $("#count").textContent = `${rows.length} / ${all.length}`;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
  $("#list").innerHTML = rows.length
    ? rows.slice(0, shown).map(item => `<button class="contact-row" type="button" data-id="${esc(item.id)}">
        <span class="avatar" aria-hidden="true">${esc(initials(item.name))}</span>
        <span class="row-copy"><strong>${esc(item.name)}</strong><span>${esc(subtitle(item))}</span></span></button>`).join("")
      + (rows.length > shown ? `<button class="button secondary more" type="button" id="more">Показать ещё</button>` : "")
    : `<div class="empty">${all.length ? "Ничего не найдено. Измените запрос." : "Контактов нет. Если они должны быть, проверьте, что этому пользователю открыт доступ к книге."}</div>`;
}
const field = (label, values, render = esc) => values.length ? `<div class="detail-field"><h3>${label}</h3>${values.map(v => `<p>${render(v)}</p>`).join("")}</div>` : "";
const phoneLink = v => `<a href="tel:${esc(v.replace(/[^\d+]/g, ""))}">${esc(v)}</a>`;
const mailLink = v => `<a href="mailto:${esc(encodeURIComponent(v))}">${esc(v)}</a>`;
const webLink = v => { const url = safeURL(v); return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(v)}</a>` : esc(v); };
const openLink = (kind, x) => `<button class="link" type="button" data-open="${kind}" data-id="${esc(x.id)}">${esc(x.name)}</button>${x.role ? ` · ${esc(x.role)}` : ""}`;

function renderDetail() {
  const item = selected && book[selected.kind].find(x => x.id === selected.id);
  if (!item) { $("#detail").innerHTML = `<div class="empty">Выберите контакт или добавьте новый.</div>`; return; }
  const place = [item.city, countryName(item.country)].filter(Boolean).join(", ");
  const head = `<div class="detail-head"><span class="avatar large" aria-hidden="true">${esc(initials(item.name))}</span>
    <div class="detail-title"><h2>${esc(item.name)}</h2><p>${esc(subtitle(item))}</p></div></div>`;
  $("#detail").innerHTML = item.kind === "company"
    ? head + field("Телефоны", item.phones, phoneLink) + field("Электронная почта", item.emails, mailLink)
      + field("Сайт", [item.website].filter(Boolean), webLink) + field("Адрес", [item.address].filter(Boolean))
      + field("Закупки", [item.procurement].filter(Boolean)) + field("Люди", item.people, x => openLink("people", x))
      + field("Источники", item.sources)
    : head + `<div class="detail-actions"><button class="button secondary" id="editContact" type="button">Изменить</button><button class="button danger-outline" id="deleteContact" type="button">Удалить</button></div>`
      + field("Телефоны", item.phones, phoneLink) + field("Электронная почта", item.emails, mailLink)
      + field("Компании", item.companies, x => openLink("companies", x)) + field("Местоположение", [place].filter(Boolean))
      + field("Ссылки", item.links, webLink) + field("Теги", item.tags) + field("Заметки", [item.notes].filter(Boolean))
      + field("Источники", item.sources);
}
function openItem(kind, id, scroll) {
  selected = { kind, id };
  renderDetail();
  if (scroll && matchMedia("(max-width:720px)").matches) $("#detail").scrollIntoView({ block: "start" });
}

function useBook(raw) { book = buildIndex(raw.people, raw.companies); renderList(); renderDetail(); }
async function sync() {
  status("Обновляю…");
  try {
    const raw = { ...await api.loadBook(), at: Date.now() };
    if (!api.hasSession()) return;
    useBook(raw);
    await store.writeCache(raw).catch(() => {});
    status(`Обновлено ${new Date(raw.at).toLocaleString("ru", { dateStyle: "short", timeStyle: "short" })}`);
    await offerLegacy();
  } catch (error) {
    if (error instanceof api.AuthError) return handle(error);
    const saved = await store.readCache().catch(() => null);
    status(saved ? `${errorText(error)} Показана копия от ${new Date(saved.at).toLocaleString("ru", { dateStyle: "short", timeStyle: "short" })}.` : errorText(error));
  }
}
async function offerLegacy() {
  const old = await store.legacyContacts();
  $("#legacy").hidden = !old.length;
  $("#legacyText").textContent = `На этом устройстве остались контакты первой версии: ${old.length}.`;
}

function companyRow(company = {}) {
  const row = document.createElement("div");
  row.className = "company-row";
  row.dataset.id = company.id || "";
  row.innerHTML = `<label>Компания<input class="c-name" maxlength="200" value="${esc(company.name)}"></label><label>Должность<input class="c-role" maxlength="300" value="${esc(company.role)}"></label>`;
  $("#companies").append(row);
}
function openEditor(person) {
  editing = person || null;
  $("#formTitle").textContent = person ? "Изменить контакт" : "Новый контакт";
  const form = $("#contactForm").elements;
  for (const key of ["name", "city", "country", "notes"]) form[key].value = person?.[key] || "";
  for (const key of ["phones", "emails", "links"]) form[key].value = (person?.[key] || []).join("\n");
  form.tags.value = (person?.tags || []).join(", ");
  $("#companies").innerHTML = "";
  (person?.companies.length ? person.companies : [{}]).forEach(companyRow);
  $("#formError").textContent = "";
  $("#editor").showModal();
  form.name.focus();
}
$("#contactForm").addEventListener("submit", async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target).entries());
  data.phones = data.phones.split(/\r?\n/);
  data.companies = [...document.querySelectorAll(".company-row")].map(row => ({ id: row.dataset.id, name: row.querySelector(".c-name").value, role: row.querySelector(".c-role").value }));
  if (data.companies.some(c => c.role.trim() && !c.name.trim())) { $("#formError").textContent = "Укажите компанию для должности."; return; }
  $("#saveBtn").disabled = true;
  try {
    const id = await api.savePerson(sanitizePerson({ ...data, id: editing?.id }));
    $("#editor").close();
    tab = "people";
    selected = { kind: "people", id };
    toast("Контакт сохранён");
    await sync();
  } catch (error) {
    if (error instanceof api.AuthError) { $("#editor").close(); handle(error); }
    else $("#formError").textContent = errorText(error);
  } finally { $("#saveBtn").disabled = false; }
});
async function removeSelected() {
  const person = book.people.find(x => x.id === selected.id);
  const dialog = $("#confirmDelete");
  dialog.returnValue = "";
  dialog.showModal();
  await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
  if (dialog.returnValue !== "delete") return;
  try { await api.deletePerson(person.id); selected = null; toast("Контакт удалён"); await sync(); }
  catch (error) { handle(error); }
}

async function importPeople(incoming) {
  await sync();
  const fresh = findNew(incoming, book.people).map(p => ({ ...p, id: null }));
  if (fresh.length) await api.savePeople(fresh);
  toast(`Добавлено: ${fresh.length}; пропущено повторов: ${incoming.length - fresh.length}`);
  await sync();
}
function exportContacts() {
  const contacts = book.people.map(({ hay, kind, ...p }) => p);
  const companies = book.companies.map(({ hay, kind, people, ...c }) => c);
  const blob = new Blob([JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), contacts, companies }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `ai-phonebook-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  toast("Резервная копия скачана");
}

$("#list").addEventListener("click", event => {
  if (event.target.closest("#more")) { shown += LIMIT; renderList(); return; }
  const row = event.target.closest("[data-id]");
  if (row) openItem(tab, row.dataset.id, true);
});
$("#detail").addEventListener("click", event => {
  const link = event.target.closest("[data-open]");
  if (link) openItem(link.dataset.open, link.dataset.id, true);
  else if (event.target.closest("#editContact")) openEditor(book.people.find(x => x.id === selected.id));
  else if (event.target.closest("#deleteContact")) removeSelected();
});
document.querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => { tab = b.dataset.tab; shown = LIMIT; renderList(); }));
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));
$("#search").addEventListener("input", () => { shown = LIMIT; renderList(); });
$("#addCompany").addEventListener("click", () => companyRow());
$("#addBtn").addEventListener("click", () => openEditor());
$("#syncBtn").addEventListener("click", sync);
$("#exportBtn").addEventListener("click", exportContacts);
$("#importBtn").addEventListener("click", () => $("#fileInput").click());
$("#fileInput").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try { await importPeople(parseImport(await file.text(), /\.json$/i.test(file.name))); } catch (error) { handle(error); }
});
$("#legacyBtn").addEventListener("click", async () => {
  try {
    await importPeople((await store.legacyContacts()).map(sanitizePerson));
    store.markLegacyMoved();
    $("#legacy").hidden = true;
  } catch (error) { handle(error); }
});
$("#loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.target.elements;
  $("#loginBtn").disabled = true;
  $("#loginError").textContent = "";
  try {
    await api.login(form.email.value.trim(), form.password.value);
    form.password.value = "";
    showBook();
    await sync();
  } catch (error) { $("#loginError").textContent = errorText(error); }
  finally { $("#loginBtn").disabled = false; }
});
$("#logoutBtn").addEventListener("click", async () => {
  await api.logout();
  await store.clearCache().catch(() => {});
  selected = null;
  useBook({ people: [], companies: [] });
  status("");
  showLogin();
});
window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; $("#installBtn").hidden = false; });
$("#installBtn").addEventListener("click", async () => {
  installPrompt?.prompt();
  await installPrompt?.userChoice;
  installPrompt = null;
  $("#installBtn").hidden = true;
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
if (api.hasSession()) {
  showBook();
  const saved = await store.readCache().catch(() => null);
  if (saved) useBook(saved);
  sync();
} else showLogin();
