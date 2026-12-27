import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const SESSION = "ai-phonebook-session";
const PAGE = 1000;
const stored = () => JSON.parse(localStorage.getItem(SESSION) || "null");
let session = stored();
let refreshing;

export class AuthError extends Error {}
export const hasSession = () => Boolean(session);

function store(data) {
  session = data && { access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000 };
  if (session) localStorage.setItem(SESSION, JSON.stringify(session));
  else localStorage.removeItem(SESSION);
}
async function token(grant, body) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
    method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  if (response.ok) return store(await response.json());
  if (response.status === 429) throw new Error("Слишком много попыток. Подождите немного.");
  if (response.status >= 500) throw new Error("Сервер временно недоступен.");
  if (grant === "refresh_token") store(null);
  throw new AuthError(grant === "password" ? "Неверная почта или пароль." : "Войдите снова.");
}
export const login = (email, password) => token("password", { email, password });
export async function logout() {
  const access = session?.access;
  store(null);
  if (access) await fetch(`${SUPABASE_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${access}` } }).catch(() => {});
}
// Токен обновления одноразовый, а приложение может быть открыто в нескольких вкладках:
// обновляем по очереди и сначала смотрим, не сделала ли это уже другая вкладка.
function refresh() {
  const renew = async () => {
    const latest = stored();
    if (!latest) { session = null; throw new AuthError("Войдите снова."); }
    const renewed = latest.access !== session?.access && latest.expires > Date.now() + 30000;
    session = latest;
    if (!renewed) await token("refresh_token", { refresh_token: latest.refresh });
  };
  refreshing ||= (navigator.locks ? navigator.locks.request(SESSION, renew) : renew()).finally(() => { refreshing = null; });
  return refreshing;
}
async function request(path, options = {}, retry = true) {
  if (!session) throw new AuthError("Войдите снова.");
  if (session.expires < Date.now() + 30000) await refresh();
  const response = await fetch(`${SUPABASE_URL}/${path}`, {
    ...options, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access}`, "Content-Type": "application/json", ...options.headers }
  });
  if (response.status === 401 && retry) { await refresh(); return request(path, options, false); }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.message || `Ошибка сервера (${response.status})`);
  }
  return response;
}
async function readAll(table, select) {
  const page = async offset => request(`rest/v1/${table}?select=${select}&order=id&limit=${PAGE}&offset=${offset}`, { headers: { Prefer: "count=exact" } });
  const first = await page(0);
  const rows = await first.json();
  const total = Number(first.headers.get("content-range")?.split("/")[1]) || rows.length;
  // Сервер может отдавать меньше строк, чем просили: шаг берём по факту.
  const step = rows.length;
  const offsets = [];
  for (let offset = step; step && offset < total; offset += step) offsets.push(offset);
  const rest = await Promise.all(offsets.map(async offset => (await page(offset)).json()));
  const all = rows.concat(...rest);
  if (all.length < total) throw new Error("Загружены не все контакты. Повторите обновление.");
  return all;
}
export async function loadBook() {
  const [people, companies] = await Promise.all([
    readAll("pb_people", "id,name,phones,emails,links,tags,city,country,notes,sources,pb_person_companies(company_id,role),pb_photos(thumb,source)"),
    readAll("pb_companies", "id,name,search_name,country,phones,emails,website,address,procurement,sources,checked_at,industry,industry_guess")
  ]);
  return { people, companies };
}
// Свежая карточка для правки: копия на экране могла устареть.
export async function loadPerson(id) {
  const select = "id,name,phones,emails,links,tags,city,country,notes,pb_person_companies(role,pb_companies(id,name))";
  const [row] = await (await request(`rest/v1/pb_people?select=${select}&id=eq.${encodeURIComponent(id)}`)).json();
  if (!row) throw new Error("Этот контакт уже удалён. Обновите список.");
  const { pb_person_companies: links, ...person } = row;
  return { ...person, companies: links.map(x => ({ ...x.pb_companies, role: x.role || "" })) };
}
const rpc = async (name, body) => (await request(`rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(body) })).json();
export const savePerson = person => rpc("pb_save_person", { p: person });
export async function savePeople(people) {
  for (let i = 0; i < people.length; i += 200) await rpc("pb_save_people", { items: people.slice(i, i + 200) });
}
export async function deletePerson(id) {
  const response = await request(`rest/v1/pb_people?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: { Prefer: "return=representation" } });
  if (!(await response.json()).length) throw new Error("Контакт не найден или нет доступа.");
}
export async function loadPhoto(id) {
  const rows = await (await request(`rest/v1/pb_photos?select=image&person_id=eq.${encodeURIComponent(id)}`)).json();
  return rows[0]?.image || "";
}
export const savePhoto = (id, photo) => request("rest/v1/pb_photos?on_conflict=person_id", {
  method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ person_id: id, ...photo, updated_at: new Date().toISOString() })
});
export const deletePhoto = id => request(`rest/v1/pb_photos?person_id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
export const findPhotos = async person => (await request("functions/v1/photos", { method: "POST", body: JSON.stringify(person) })).json();
export const web = async query => (await request("functions/v1/web", { method: "POST", body: JSON.stringify({ query }) })).json();
// Отрасль, выбранная владельцем, больше не считается предположением.
export async function setIndustry(id, industry) {
  const body = JSON.stringify({ industry: industry || null, industry_guess: false, updated_at: new Date().toISOString() });
  const response = await request(`rest/v1/pb_companies?id=eq.${encodeURIComponent(id)}&select=id`, { method: "PATCH", headers: { Prefer: "return=representation" }, body });
  if (!(await response.json()).length) throw new Error("Компания не найдена или нет доступа.");
}
export const ai = async (action, body) => (await request("functions/v1/ai", { method: "POST", body: JSON.stringify({ action, ...body }) })).json();
