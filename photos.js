// Окно «Фото контакта»: файл, буфер обмена или поиск в интернете → кадрирование → сохранение.
import { escapeHTML as esc, safeURL, countryName, cropBox } from "./core.js";
import * as api from "./api.js";

const $ = selector => document.querySelector(selector);
const dialog = $("#photoDialog");
const canvas = $("#photoCrop");
const LARGE = 480, SMALL = 96;
let person, onSaved, onAuthError, results = [];
let picked = null; // { bitmap, source, zoom, x, y } — выбранное, но ещё не сохранённое фото
let run = 0; // номер открытия и поиска: опоздавший ответ не попадёт в чужую карточку

const say = (message, isError = false) => { $("#photoStatus").textContent = isError ? "" : message; $("#photoError").textContent = isError ? message : ""; };
function fail(error) {
  if (error instanceof api.AuthError) { dialog.close(); onAuthError(error); }
  else say(error instanceof TypeError ? "Нет связи с сервером." : error.message || "Что-то пошло не так.", true);
}
function setPicked(next) {
  picked?.bitmap.close();
  picked = next;
  $("#photoEdit").hidden = !picked;
  $("#photoSave").disabled = !picked;
  if (picked) { $("#photoZoom").value = 1; draw(canvas); $("#photoEdit").scrollIntoView({ block: "nearest" }); }
}
function draw(target) {
  const box = cropBox(picked.bitmap.width, picked.bitmap.height, picked.zoom, picked.x, picked.y);
  picked.x = box.x; picked.y = box.y; // центр не уходит за край снимка
  const context = target.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.fillStyle = "#fff";
  context.fillRect(0, 0, target.width, target.height);
  context.drawImage(picked.bitmap, box.left, box.top, box.size, box.size, 0, 0, target.width, target.height);
}
function render(size) {
  const target = document.createElement("canvas");
  target.width = target.height = size;
  draw(target);
  return target.toDataURL("image/jpeg", .85);
}
async function pick(blob, source = null) {
  const current = run;
  try {
    const bitmap = await createImageBitmap(blob).catch(() => { throw new Error("Не удалось открыть фото. Попробуйте JPEG или PNG."); });
    if (current !== run || !dialog.open) return bitmap.close();
    say("");
    // У портретов лицо обычно выше середины.
    setPicked({ bitmap, source, zoom: 1, x: .5, y: bitmap.height > bitmap.width ? .35 : .5 });
  } catch (error) { fail(error); }
}
const toBlob = data => {
  const [head, body] = data.split(",");
  return new Blob([Uint8Array.from(atob(body), char => char.charCodeAt(0))], { type: head.slice(5).split(";")[0] });
};
const host = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
const pageLink = (page, label) => { const url = safeURL(page); return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label || host(url))}</a>` : ""; };

export function openPhoto(target, options) {
  run++;
  ({ onSaved, onAuthError } = options);
  person = target;
  results = [];
  setPicked(null);
  say("");
  $("#photoName").textContent = person.name;
  $("#photoResults").innerHTML = "";
  $("#photoFind").disabled = false;
  $("#photoDelete").hidden = !person.photo;
  const query = [person.name, person.companies[0]?.name].filter(Boolean).join(" ");
  $("#photoGoogle").href = `https://www.google.com/search?udm=2&q=${encodeURIComponent(query)}`;
  dialog.showModal();
}

$("#photoFind").addEventListener("click", async () => {
  const current = ++run;
  $("#photoFind").disabled = true;
  $("#photoResults").innerHTML = "";
  say("Ищу страницы об этом человеке. Обычно это занимает до двух минут…");
  try {
    const company = person.companies[0];
    const found = await api.findPhotos({ name: person.name, company: company?.name || "", role: company?.role || "", city: person.city || "", country: countryName(person.country || company?.country) });
    if (current !== run || !dialog.open) return;
    results = found.photos;
    const doubt = x => x.confirmed ? "" : " · возможно, другой человек";
    $("#photoResults").innerHTML = results.map((x, i) => `<figure><button type="button" data-photo="${i}" aria-label="Выбрать фото ${i + 1}"><img src="${esc(x.data)}" alt="${esc(x.title)}"></button><figcaption>${pageLink(x.page)}${doubt(x)}</figcaption></figure>`).join("")
      + (!results.length && found.pages.length ? `<ul>${found.pages.map(x => `<li>${pageLink(x.url, x.title)}${doubt(x)}</li>`).join("")}</ul>` : "");
    say(results.length ? "Нажмите на подходящее фото. Проверьте по ссылке, что это тот самый человек."
      : found.pages.length ? "Готовых фото нет, но есть страницы о человеке. Фото с них можно скопировать и вставить сюда."
      : "Ничего не нашлось. Попробуйте Google Картинки: фото можно скопировать и вставить сюда.");
  } catch (error) { if (current === run) fail(error); }
  finally { if (current === run) $("#photoFind").disabled = false; }
});
$("#photoResults").addEventListener("click", event => {
  const button = event.target.closest("[data-photo]");
  if (!button) return;
  const found = results[button.dataset.photo];
  pick(toBlob(found.data), safeURL(found.page) || null);
});
$("#photoFile").addEventListener("change", event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) pick(file);
});
dialog.addEventListener("paste", event => {
  const file = [...event.clipboardData.files].find(x => x.type.startsWith("image/"));
  if (file) { event.preventDefault(); pick(file); }
  else say("В буфере нет картинки. Скопируйте само фото, а не ссылку на него.", true);
});
$("#photoZoom").addEventListener("input", event => { picked.zoom = Number(event.target.value); draw(canvas); });
const move = (dx, dy) => {
  const { size } = cropBox(picked.bitmap.width, picked.bitmap.height, picked.zoom, picked.x, picked.y);
  picked.x -= dx * size / picked.bitmap.width;
  picked.y -= dy * size / picked.bitmap.height;
  draw(canvas);
};
canvas.addEventListener("pointerdown", event => canvas.setPointerCapture(event.pointerId));
canvas.addEventListener("pointermove", event => {
  if (picked && canvas.hasPointerCapture(event.pointerId)) move(event.movementX / canvas.clientWidth, event.movementY / canvas.clientHeight);
});
canvas.addEventListener("keydown", event => {
  const step = { ArrowLeft: [.05, 0], ArrowRight: [-.05, 0], ArrowUp: [0, .05], ArrowDown: [0, -.05] }[event.key];
  if (step && picked) { event.preventDefault(); move(...step); }
});
async function change(action, message) {
  const buttons = [$("#photoSave"), $("#photoDelete")];
  buttons.forEach(b => { b.disabled = true; });
  try { await action(); dialog.close(); onSaved(message); }
  catch (error) { fail(error); }
  finally { $("#photoDelete").disabled = false; $("#photoSave").disabled = !picked; }
}
$("#photoSave").addEventListener("click", () => change(() => api.savePhoto(person.id, { image: render(LARGE), thumb: render(SMALL), source: picked.source }), "Фото сохранено"));
$("#photoDelete").addEventListener("click", () => change(() => api.deletePhoto(person.id), "Фото убрано"));
dialog.addEventListener("close", () => { run++; setPicked(null); results = []; $("#photoResults").innerHTML = ""; });
