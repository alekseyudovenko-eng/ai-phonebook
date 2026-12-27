import { escapeHTML as esc, initials, safeURL, sanitizePerson, parseImport, findNew, buildIndex, search, countryName, pickCandidates, resolveRanked, dialNumber, INDUSTRIES, NO_INDUSTRY, byIndustry } from "./core.js";
import { webQuery, findKnown, toDraft, mergeDraft, webCard } from "./web.js";
import * as api from "./api.js";
import * as store from "./store.js";
import { openPhoto } from "./photos.js";

const $ = selector => document.querySelector(selector);
const LIMIT = 100;
let book = { people: [], companies: [] };
let tab = "people";
let shown = LIMIT;
let selected = null;
let editing = null;
let ai = null; // { text, items } или { text, web, person } — результат ИИ-поиска вместо обычного списка
let aiRun = 0; // номер запроса: ответ на отменённый запрос не показываем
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
  if (item.kind === "company") return [countryName(item.country), item.industry, item.people.length ? `людей: ${item.people.length}` : ""].filter(Boolean).join(" · ");
  const first = item.companies[0];
  return [first?.role, first?.name].filter(Boolean).join(" · ") || item.emails[0] || item.phones[0] || "";
}
const avatar = (item, large = "") => item.photo
  ? `<img class="avatar${large}" src="${esc(item.photo)}" alt="">`
  : `<span class="avatar${large}" aria-hidden="true">${esc(initials(item.name))}</span>`;
function row(item, tabName, note) {
  return `<button class="contact-row" type="button" data-kind="${tabName}" data-id="${esc(item.id)}">
        ${avatar(item)}
        <span class="row-copy"><strong>${esc(item.name)}</strong><span>${esc(subtitle(item))}</span>${note ? `<span class="reason">${esc(note)}</span>` : ""}</span></button>`;
}
function renderAI() {
  const found = ai.web
    ? ai.web.map((x, i) => webCard(x, i, findKnown(x, book), book.people.some(p => p.id === ai.person)))
    : ai.items.flatMap(x => { const item = book[x.kind].find(y => y.id === x.id); return item ? [row(item, x.kind, x.reason)] : []; });
  $("#aiAnswer").hidden = false;
  $("#aiText").textContent = ai.text;
  $("#count").textContent = ai.busy ? "" : `${found.length}`;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-pressed", "false"));
  $("#list").innerHTML = found.join("") || `<div class="empty">${ai.busy ? "Подождите…" : ai.web ? "В интернете ничего надёжного не найдено." : "Подходящих контактов нет."}</div>`;
}
function renderList() {
  if (ai) return renderAI();
  $("#aiAnswer").hidden = true;
  const all = book[tab];
  const rows = search(byIndustry(all, $("#industry").value), $("#search").value);
  $("#count").textContent = `${rows.length} / ${all.length}`;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
  $("#list").innerHTML = rows.length
    ? rows.slice(0, shown).map(item => row(item, tab)).join("")
      + (rows.length > shown ? `<button class="button secondary more" type="button" id="more">Показать ещё</button>` : "")
    : `<div class="empty">${all.length ? "Ничего не найдено. Измените запрос." : "Контактов нет. Если они должны быть, проверьте, что этому пользователю открыт доступ к книге."}</div>`;
}
const options = (empty, current) => `<option value="">${empty}</option>` + INDUSTRIES.map(x => `<option${x === current ? " selected" : ""}>${esc(x)}</option>`).join("");
const field = (label, values, render = esc) => values.length ? `<div class="detail-field"><h3>${label}</h3>${values.map(v => `<p>${render(v)}</p>`).join("")}</div>` : "";
const phoneLink = v => `<a href="tel:${esc(dialNumber(v))}">${esc(v)}</a>`;
const mailLink = v => `<a href="mailto:${esc(encodeURIComponent(v))}">${esc(v)}</a>`;
const webLink = v => { const url = safeURL(v); return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(v)}</a>` : esc(v); };
const openLink = (kind, x) => `<button class="link" type="button" data-open="${kind}" data-id="${esc(x.id)}">${esc(x.name)}</button>${x.role ? ` · ${esc(x.role)}` : ""}`;

const industryField = c => `<div class="detail-field"><h3><label for="companyIndustry">Отрасль</label></h3>
    <select id="companyIndustry">${options("Не определена", c.industry)}</select>
    ${c.industry_guess ? `<p class="hint">Вероятно: определено по названию. <button class="link" type="button" id="confirmIndustry">Подтвердить</button></p>` : ""}</div>`;
async function saveIndustry(industry) {
  const { id } = selected;
  document.querySelectorAll("#companyIndustry, #confirmIndustry").forEach(x => { x.disabled = true; });
  try { await api.setIndustry(id, industry); toast("Отрасль сохранена"); await sync(); }
  catch (error) { renderDetail(); handle(error); }
}

function renderDetail() {
  const item = selected && book[selected.kind].find(x => x.id === selected.id);
  if (!item) { $("#detail").innerHTML = `<div class="empty">Выберите контакт или добавьте новый.</div>`; return; }
  const place = [item.city, countryName(item.country)].filter(Boolean).join(", ");
  const head = `<div class="detail-head">${avatar(item, " large")}
    <div class="detail-title"><h2>${esc(item.name)}</h2><p>${esc(subtitle(item))}</p></div></div>`;
  const webButton = `<button class="button secondary" id="webContact" type="button">Найти в интернете</button>`;
  $("#detail").innerHTML = item.kind === "company"
    ? head + `<div class="detail-actions">${webButton}</div>` + field("Телефоны", item.phones, phoneLink) + field("Электронная почта", item.emails, mailLink)
      + industryField(item) + field("Сайт", [item.website].filter(Boolean), webLink) + field("Адрес", [item.address].filter(Boolean))
      + field("Закупки", [item.procurement].filter(Boolean)) + field("Люди", item.people, x => openLink("people", x))
      + field("Источники", item.sources)
    : head + `<div class="detail-actions"><button class="button secondary" id="editContact" type="button">Изменить</button>${webButton}<button class="button secondary" id="photoBtn" type="button">${item.photo ? "Изменить фото" : "Добавить фото"}</button><button class="button danger-outline" id="deleteContact" type="button">Удалить</button></div>`
      + field("Телефоны", item.phones, phoneLink) + field("Электронная почта", item.emails, mailLink)
      + field("Компании", item.companies, x => openLink("companies", x)) + field("Местоположение", [place].filter(Boolean))
      + field("Ссылки", item.links, webLink) + field("Теги", item.tags) + field("Заметки", [item.notes].filter(Boolean))
      + field("Источник фото", [item.photoSource].filter(Boolean), webLink) + field("Источники", item.sources);
  if (item.photo) showLargePhoto(item);
}
// В списке хранятся только маленькие фото; крупное загружается при открытии карточки, без сети остаётся маленькое.
async function showLargePhoto(item) {
  const image = await api.loadPhoto(item.id).catch(() => "");
  if (image && selected?.id === item.id && item.photo) $("#detail .avatar.large").src = image;
}
function openItem(kind, id, scroll) {
  selected = { kind, id };
  renderDetail();
  if (scroll && matchMedia("(max-width:720px)").matches) $("#detail").scrollIntoView({ block: "start" });
}

function useBook(raw) { book = buildIndex(raw.people, raw.companies); renderList(); renderDetail(); }
let syncRun = 0; // ответ на прошлую загрузку не должен заменить более свежие данные
async function sync() {
  const current = ++syncRun;
  status("Обновляю…");
  try {
    const raw = { ...await api.loadBook(), at: Date.now() };
    if (current !== syncRun || !api.hasSession()) return;
    useBook(raw);
    await store.writeCache(raw).catch(() => {});
    status(`Обновлено ${new Date(raw.at).toLocaleString("ru", { dateStyle: "short", timeStyle: "short" })}`);
    await offerLegacy();
  } catch (error) {
    if (current !== syncRun) return;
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
// draft — разобранный ИИ контакт: поля заполнены, но карточки в базе ещё нет.
function openEditor(person, draft = false, note = "") {
  editing = draft ? null : person || null;
  $("#formTitle").textContent = editing ? "Изменить контакт" : "Новый контакт";
  $("#draftNote").hidden = !note;
  $("#draftNote").textContent = note;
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
// Правим всегда свежую карточку: иначе сохранение стёрло бы изменения с другого устройства.
async function editPerson(id, draft = null, note = "") {
  const buttons = [...document.querySelectorAll("#editContact, [data-merge]")];
  buttons.forEach(b => { b.disabled = true; });
  try {
    const person = await api.loadPerson(id);
    openEditor(draft ? mergeDraft(person, draft) : person, false, note);
  } catch (error) { handle(error); }
  finally { buttons.forEach(b => { b.disabled = false; }); }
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
    clearAI();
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

const aiButtons = busy => { $("#askBtn").disabled = busy; $("#webBtn").disabled = busy; };
function clearAI() { ai = null; aiRun++; aiButtons(false); }
// job получает функцию-проверку: true, если пользователь уже ушёл от этого запроса.
async function runAI(text, job) {
  clearAI();
  const current = aiRun;
  const stale = () => current !== aiRun;
  aiButtons(true);
  ai = { busy: true, text, items: [] };
  renderList();
  try {
    const result = await job(stale);
    if (stale()) return;
    ai = result;
  } catch (error) {
    if (stale()) return;
    ai = null;
    handle(error);
  }
  aiButtons(false);
  renderList();
}
function typedQuery(button) {
  const query = $("#search").value.trim();
  if (query.length > 1) return query;
  toast(`Напишите, кого найти, и нажмите «${button}».`);
  $("#search").focus();
}
function askAI() {
  const query = typedQuery("Спросить ИИ");
  if (query) return runAI("ИИ ищет…", async stale => {
    const plan = await api.ai("plan", { query });
    if (stale()) return;
    const { lines, refs, total } = pickCandidates(book, plan);
    const result = lines.length ? await api.ai("rank", { query, lines }) : { answer: "По этому запросу в книге ничего не нашлось.", items: [] };
    const partial = total > lines.length ? ` Просмотрены ${lines.length} самых близких записей из ${total}: уточните запрос, если нужного нет.` : "";
    return { text: result.answer + partial, items: resolveRanked(result.items, refs) };
  });
}
// person — карточка человека, которую можно дополнить найденным.
function askWeb(query, person = null) {
  return runAI("ИИ ищет в интернете. Это может занять до двух минут…", async () => {
    const result = await api.web(query);
    return { text: result.answer, web: result.items.filter(x => x.name.trim()), person: person?.id };
  });
}
function openFound(found, person) {
  const draft = toDraft(found);
  if (person) return editPerson(person.id, draft, "Данные из интернета добавлены к вашим. Проверьте их по источникам перед сохранением.");
  const known = !findNew([draft], book.people).length;
  openEditor(draft, true, known ? "Похоже, такой контакт уже есть в книге. Проверьте, чтобы не создать копию." : "Данные найдены в интернете. Проверьте их по источникам перед сохранением.");
}
// Уменьшаем фото на устройстве: так быстрее и дешевле, а текст визитки остаётся читаемым.
async function photoData(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Не удалось открыть фото. Попробуйте JPEG или PNG."); });
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", .85).split(",")[1];
}
$("#scanForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.target;
  const file = form.elements.photo.files[0];
  const text = form.elements.text.value.trim();
  $("#scanError").textContent = file || text ? "" : "Добавьте фото или текст.";
  if (!file && !text) return;
  $("#scanSubmit").disabled = true;
  $("#scanSubmit").textContent = "Разбираю…";
  try {
    const found = await api.ai("contact", { text, ...(file && { image: await photoData(file) }) });
    if (!$("#scanner").open) return; // окно закрыли, не дождавшись ответа
    let draft;
    try { draft = sanitizePerson(found); } catch { throw new Error("Имя и компания не найдены. Попробуйте более чёткое фото или текст."); }
    const known = !findNew([draft], book.people).length;
    $("#scanner").close();
    form.reset();
    openEditor(draft, true, known ? "Похоже, такой контакт уже есть в книге. Проверьте, чтобы не создать копию." : "Поля заполнил ИИ. Проверьте их перед сохранением.");
  } catch (error) {
    if (error instanceof api.AuthError) { $("#scanner").close(); handle(error); }
    else $("#scanError").textContent = errorText(error);
  } finally {
    $("#scanSubmit").disabled = false;
    $("#scanSubmit").textContent = "Разобрать";
  }
});

async function importPeople(incoming) {
  await sync();
  const fresh = findNew(incoming, book.people).map(p => ({ ...p, id: null }));
  if (fresh.length) await api.savePeople(fresh);
  toast(`Добавлено: ${fresh.length}; пропущено повторов: ${incoming.length - fresh.length}`);
  await sync();
}
function exportContacts() {
  const contacts = book.people.map(({ hay, kind, photo, photoSource, ...p }) => p);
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
  const { add, merge, known, id } = event.target.closest("button")?.dataset ?? {};
  if (add) return openFound(ai.web[add]);
  if (merge) return openFound(ai.web[merge], book.people.find(p => p.id === ai.person));
  if (known) return openItem(known, id, true);
  const row = event.target.closest("[data-id]");
  if (row) openItem(row.dataset.kind, row.dataset.id, true);
});
$("#detail").addEventListener("click", event => {
  const link = event.target.closest("[data-open]");
  if (link) openItem(link.dataset.open, link.dataset.id, true);
  else if (event.target.closest("#editContact")) editPerson(selected.id);
  else if (event.target.closest("#photoBtn")) openPhoto(book.people.find(x => x.id === selected.id), { onSaved: message => { toast(message); sync(); }, onAuthError: handle });
  else if (event.target.closest("#webContact")) {
    const item = book[selected.kind].find(x => x.id === selected.id);
    askWeb(webQuery(item), item.kind === "person" ? item : null);
    $("#aiAnswer").scrollIntoView({ block: "start" });
  }
  else if (event.target.closest("#deleteContact")) removeSelected();
  else if (event.target.closest("#confirmIndustry")) saveIndustry($("#companyIndustry").value);
});
$("#detail").addEventListener("change", event => { if (event.target.id === "companyIndustry") saveIndustry(event.target.value); });
$("#industry").innerHTML = `${options("Все отрасли")}<option value="${NO_INDUSTRY}">Не определена</option>`;
$("#industry").addEventListener("change", () => { clearAI(); shown = LIMIT; renderList(); });
document.querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => { clearAI(); tab = b.dataset.tab; shown = LIMIT; renderList(); }));
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));
$("#search").addEventListener("input", () => { clearAI(); shown = LIMIT; renderList(); });
$("#askBtn").addEventListener("click", askAI);
$("#webBtn").addEventListener("click", () => { const query = typedQuery("Найти в интернете"); if (query) askWeb(query); });
$("#aiReset").addEventListener("click", () => { clearAI(); $("#search").value = ""; shown = LIMIT; renderList(); });
$("#scanBtn").addEventListener("click", () => { $("#scanError").textContent = ""; $("#scanner").showModal(); });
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
  clearAI();
  $("#search").value = "";
  $("#industry").value = "";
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
