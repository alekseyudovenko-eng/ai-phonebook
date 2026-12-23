import test from "node:test";
import assert from "node:assert/strict";
import { imageType, pickImages, publicURL } from "../supabase/functions/photos/pick.js";
import { buildIndex, cropBox } from "../core.js";

const PAGE = "https://example.com/team/";
const NAMES = ["Анна Примерова", "Anna Primerova"];

test("закрытые и внутренние адреса не открываются", () => {
  for (const bad of ["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://localhost/", "http://metadata.internal/", "https://a.com:8443/", "https://u:p@a.com/", "file:///etc/passwd", "нет"]) assert.equal(publicURL(bad), "", bad);
  assert.equal(publicURL("/a.jpg", PAGE), "https://example.com/a.jpg");
});
test("берётся фото с именем в подписи, имени файла или рядом, а не соседнее", () => {
  const html = `<title>Команда</title><img src="/logo.png" alt="Anna Primerova">
    <div><img src="/1.jpg"><p>Иван Другой</p></div>
    <div><img src="/2.jpg"><h3>Анна</h3><b>Примерова</b></div>
    <div><img src="/3.jpg"><p>Пётр Третий</p></div>
    <img src="/x.gif" data-src="/u/anna-primerova.jpg"><img alt="Primerova Anna &amp; Co" srcset="/s.jpg 200w, /b.jpg 900w" src="/s.jpg">`;
  assert.deepEqual(pickImages(html, PAGE, NAMES, 9), ["https://example.com/u/anna-primerova.jpg", "https://example.com/b.jpg", "https://example.com/2.jpg"]);
});
test("главная картинка страницы берётся, только если страница о человеке", () => {
  const og = `<meta content="https://cdn.example.com/p.jpg" property="og:image">`;
  assert.deepEqual(pickImages(`<title>Интервью: Анна Примерова</title>${og}`, PAGE, NAMES), ["https://cdn.example.com/p.jpg"]);
  assert.deepEqual(pickImages(`<title>Новости</title>${og}<p>Анна Примерова</p>`, PAGE, NAMES), []);
});
test("одного имени или фамилии недостаточно", () => {
  assert.deepEqual(pickImages(`<img src="/1.jpg" alt="Анна"><img src="/2.jpg" alt="Борис Примерова">`, PAGE, [...NAMES, "Анна"]), []);
});
test("формат картинки определяется по содержимому", () => {
  assert.equal(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(imageType(new TextEncoder().encode("<svg onload=alert(1)>")), "");
});
test("кадр остаётся внутри снимка", () => {
  assert.deepEqual(cropBox(400, 200, 1, 0, 0), { size: 200, left: 0, top: 0, x: .25, y: .5 });
  assert.deepEqual(cropBox(400, 200, 2, 1, 1), { size: 100, left: 300, top: 100, x: .875, y: .75 });
});
test("фото из базы попадает в карточку", () => {
  const base = { phones: [], emails: [], tags: [] };
  const { people } = buildIndex([{ id: "1", name: "А", ...base, pb_photos: { thumb: "data:x", source: null } }, { id: "2", name: "Б", ...base, pb_photos: null }], []);
  assert.deepEqual(people.map(p => [p.photo, p.photoSource, "pb_photos" in p]), [["data:x", "", false], ["", "", false]]);
});
