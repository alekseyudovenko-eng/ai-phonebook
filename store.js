// Локальная копия книги для чтения без сети и доступ к контактам первой версии приложения.
const open = (name, onupgrade) => new Promise((resolve, reject) => {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => onupgrade(request);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const run = async (name, storeName, mode, action, onupgrade) => {
  const db = await open(name, onupgrade);
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const result = action(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(result.result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("Хранилище недоступно"));
    });
  } finally { db.close(); }
};
const cache = (mode, action) => run("ai-phonebook-cache", "kv", mode, action, r => r.result.createObjectStore("kv"));
export const readCache = () => cache("readonly", s => s.get("book"));
export const writeCache = book => cache("readwrite", s => s.put(book, "book"));
export const clearCache = () => cache("readwrite", s => s.clear());

const MOVED = "ai-phonebook-legacy-moved";
export async function legacyContacts() {
  if (localStorage.getItem(MOVED)) return [];
  try {
    // Если старой базы нет, отменяем её создание.
    return await run("ai-phonebook-pwa", "contacts", "readonly", s => s.getAll(), r => r.transaction.abort());
  } catch { return []; }
}
export const markLegacyMoved = () => localStorage.setItem(MOVED, "1");
