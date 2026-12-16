/* Armazenamento no navegador (IndexedDB): projetos recentes (salvos sozinhos) e banco de mídias.
   Tudo fica só neste navegador e neste computador. Se o navegador bloquear o armazenamento
   (aba anônima, visualização restrita), as funções devolvem vazio ou lançam erro, e o app continua. */
const DB_NAME = "cortecut", DB_VER = 1;
export const RECENT_MAX = 5;
let dbp = null;
function open(){
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    let r; try { r = indexedDB.open(DB_NAME, DB_VER); } catch (e) { return rej(e); }
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("projects")) d.createObjectStore("projects", { keyPath: "id" });
      if (!d.objectStoreNames.contains("mediabank")) d.createObjectStore("mediabank", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error("armazenamento do navegador indisponível"));
    r.onblocked = () => rej(new Error("armazenamento do navegador bloqueado"));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
async function tx(store, mode, fn){
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store); let out;
    try { const q = fn(s); if (q) q.onsuccess = () => { out = q.result; }; } catch (e) { return rej(e); }
    t.oncomplete = () => res(out);
    t.onerror = t.onabort = () => rej(t.error || new Error("não coube no armazenamento do navegador"));
  });
}
const all = store => tx(store, "readonly", s => s.getAll());
const put = (store, v) => tx(store, "readwrite", s => s.put(v));
const del = (store, id) => tx(store, "readwrite", s => s.delete(id));
const get = (store, id) => tx(store, "readonly", s => s.get(id));

/* ---------- projetos recentes ---------- */
/* lista leve (sem os arquivos), do mais novo para o mais antigo */
export async function listRecent(){
  try { return (await all("projects")).sort((a, b) => b.updatedAt - a.updatedAt).map(({ files, ...r }) => r); }
  catch (e) { return []; }
}
export const getRecent = id => get("projects", id);
/* grava e mantém só os RECENT_MAX mais novos */
export async function saveRecent(rec){
  await put("projects", rec);
  const list = (await all("projects")).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const old of list.slice(RECENT_MAX)) await del("projects", old.id);
}
export const deleteRecent = id => del("projects", id);

/* ---------- banco de mídias ---------- */
export async function listBank(){
  try { return (await all("mediabank")).sort((a, b) => b.addedAt - a.addedAt); } catch (e) { return []; }
}
export const addBank = item => put("mediabank", item);
export const deleteBank = id => del("mediabank", id);
/* mídia do banco com o mesmo nome e tamanho (para religar mídias offline sozinho) */
export async function findInBank(name, size){
  try { return (await all("mediabank")).find(x => x.name === name && x.size === size) || null; } catch (e) { return null; }
}
