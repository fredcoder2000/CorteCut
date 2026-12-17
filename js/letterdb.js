/* Banco de letterings compartilhado.

   Onde fica: o arquivo dados/letterings.json deste repositório (rafaelrriva/CorteCut), igual aos
   outros geradores (rodapé, notícia). Todo mundo lê; cada lettering é { id, nome, L, criadoEm }.

   Quem grava:
   - QUALQUER PESSOA (sem conta no GitHub): pelo "Worker" (um pequeno servidor gratuito da Cloudflare,
     código em worker/letterings-worker.js) que guarda a chave do GitHub em segredo e faz o commit.
     O endereço do Worker fica em dados/config.json ("workerUrl"). Sem Worker configurado, o lettering
     fica salvo só neste navegador até o administrador ligar o Worker.
   - ADMINISTRADOR: com uma chave do GitHub (fine-grained token, Contents: Read and write só neste
     repositório), direto pela API do GitHub. Só ele renomeia e exclui. A chave fica só no navegador. */

export const REPO = "rafaelrriva/CorteCut", BRANCH = "main";
const DB_PATH = "dados/letterings.json", CFG_PATH = "dados/config.json";
const RAW = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/`;
const ADMIN_KEY = "gerador-cortes-admin", LOCAL_KEY = "gerador-cortes-letterings-locais";

/* campos do lettering que vão para o banco (o resto é do formato/exportação) */
const SKIP = new Set(["res", "fps", "fname", "fitAuto", "pos", "offX", "offY", "dur"]);
export function cleanL(L){ const o = {}; for (const k in L) if (!SKIP.has(k)) o[k] = L[k]; return o; }
const firstLine = s => String(s || "").split("\n")[0].trim();
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
export const entryName = e => e.nome || firstLine(e.L?.title) || "Untitled";
export const sameLettering = (a, b) => norm(firstLine(a.title)) === norm(firstLine(b.title)) && String(a.crmNum || "") === String(b.crmNum || "");

export const db = { items: [], sha: null, workerUrl: "", mode: "", error: "", admin: loadAdmin(), loaded: false };

function loadAdmin(){ try { return JSON.parse(localStorage.getItem(ADMIN_KEY) || "null") || { token: "", login: "" }; } catch (e) { return { token: "", login: "" }; } }
function saveAdmin(remember = true){ try { remember && db.admin.token ? localStorage.setItem(ADMIN_KEY, JSON.stringify(db.admin)) : localStorage.removeItem(ADMIN_KEY); } catch (e) {} }
function localItems(){ try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]"); } catch (e) { return []; } }
function setLocalItems(a){ try { localStorage.setItem(LOCAL_KEY, JSON.stringify(a)); } catch (e) {} }
export const isAdmin = () => !!db.admin.token;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- GitHub (administrador) ---------- */
async function gh(path, opts = {}){
  const r = await fetch("https://api.github.com/repos/" + REPO + path, { ...opts, cache: "no-store",
    headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + db.admin.token, "X-GitHub-Api-Version": "2022-11-28", ...(opts.body ? { "Content-Type": "application/json" } : {}) } });
  if (!r.ok){
    let msg = ""; try { msg = (await r.json()).message || ""; } catch (e) {}
    const err = new Error(r.status === 401 ? "invalid or expired GitHub key" : r.status === 403 || r.status === 404 ? "the key has no write permission (Contents: Read and write) on " + REPO : `GitHub ${r.status}: ${msg}`);
    err.status = r.status; throw err;
  }
  return r.json();
}
const b64 = s => { const b = new TextEncoder().encode(s); let t = ""; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(t); };
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
async function ghRead(path){
  try { const j = await gh("/contents/" + path + "?ref=" + BRANCH); return { data: JSON.parse(unb64(j.content)), sha: j.sha }; }
  catch (e){ if (e.status === 404) return { data: null, sha: null }; throw e; }   // arquivo ainda não existe
}
async function ghWrite(path, data, sha, message){
  const body = { message, branch: BRANCH, content: b64(JSON.stringify(data, null, 1) + "\n") };
  if (sha) body.sha = sha;
  const j = await gh("/contents/" + path, { method: "PUT", body: JSON.stringify(body) });
  return j.content.sha;
}
/* lê o banco atual, aplica a mudança e grava; se outra pessoa gravou no meio, tenta de novo */
async function ghUpdate(change, message){
  for (let i = 0; i < 4; i++){
    const { data, sha } = await ghRead(DB_PATH);
    const doc = data && Array.isArray(data.letterings) ? data : { versao: 1, letterings: [] };
    const res = change(doc.letterings);
    try { db.sha = await ghWrite(DB_PATH, doc, sha, message); db.items = doc.letterings; return res; }
    catch (e){ if (e.status === 409 || e.status === 422) continue; throw e; }
  }
  throw new Error("the library was changed by someone else at the same time; try again");
}
export async function connectAdmin(token, remember = true){
  db.admin = { token: token.trim(), login: "" };
  try { const r = await gh(""); if (!r.permissions?.push) throw Object.assign(new Error("the key has no write permission on " + REPO), { status: 403 }); }
  catch (e){ db.admin = { token: "", login: "" }; throw e; }
  try { const u = await fetch("https://api.github.com/user", { headers: { Authorization: "Bearer " + db.admin.token } }); if (u.ok) db.admin.login = (await u.json()).login || ""; } catch (e) {}
  saveAdmin(remember);
  await loadDB();
}
export function disconnectAdmin(){ db.admin = { token: "", login: "" }; saveAdmin(false); }

/* ---------- leitura ---------- */
async function fetchJSON(url){ const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }
export async function loadDB(){
  db.error = "";
  // endereço do Worker: config do site (cópia local do repositório) ou do GitHub
  try { db.workerUrl = ((await fetchJSON(CFG_PATH)).workerUrl || "").trim(); }
  catch (e){ try { db.workerUrl = ((await fetchJSON(RAW + CFG_PATH + "?t=" + Date.now())).workerUrl || "").trim(); } catch (e2) {} }
  let items = null;
  try {
    if (isAdmin()){ const { data, sha } = await ghRead(DB_PATH); items = data?.letterings || []; db.sha = sha; db.mode = "admin"; }
    else if (db.workerUrl){ items = (await fetchJSON(db.workerUrl.replace(/\/$/, "") + "/letterings")).letterings || []; db.mode = "worker"; }
  } catch (e){ db.error = e.message || String(e); }
  if (!items){
    // leitura pública: o arquivo publicado (GitHub Pages) ou a cópia do GitHub
    for (const u of [DB_PATH + "?t=" + Date.now(), RAW + DB_PATH + "?t=" + Date.now()]){
      try { items = (await fetchJSON(u)).letterings || []; break; } catch (e) {}
    }
    db.mode = db.workerUrl ? "worker" : "readonly";
  }
  const remote = items || [];
  // os que só estão neste navegador (salvos sem Worker): somem da lista local quando chegam ao banco
  const locals = localItems().filter(l => !remote.some(r => r.id === l.id || sameLettering(r.L || {}, l.L || {})));
  setLocalItems(locals);
  db.items = [...remote, ...locals.map(l => ({ ...l, local: true }))];
  db.loaded = true;
  return db.items;
}

/* ---------- gravação ---------- */
/* adiciona um lettering; devolve { entry, where: "admin"|"worker"|"local", dup } */
export async function addToDB(L, nome){
  const clean = cleanL(L);
  const dup = db.items.find(x => sameLettering(x.L || {}, clean));
  if (dup) return { entry: dup, where: dup.local ? "local" : "remote", dup: true };
  const entry = { id: uid(), nome: (nome || firstLine(clean.title) || "Untitled").slice(0, 120), L: clean, criadoEm: new Date().toISOString() };
  if (isAdmin()){
    await ghUpdate(list => { list.push(entry); }, `Banco de letterings: adiciona ${entry.nome}`);
    return { entry, where: "admin" };
  }
  if (db.workerUrl){
    const r = await fetch(db.workerUrl.replace(/\/$/, "") + "/letterings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nome: entry.nome, L: clean }) });
    if (!r.ok){ let m = ""; try { m = (await r.json()).error || ""; } catch (e) {} throw new Error("the library refused: " + (m || r.status)); }
    const saved = (await r.json()).lettering || entry;
    db.items.push(saved);
    return { entry: saved, where: "worker" };
  }
  setLocalItems([...localItems(), entry]);
  db.items.push({ ...entry, local: true });
  return { entry, where: "local" };
}
export async function renameInDB(id, nome){
  if (!isAdmin()) throw new Error("only the administrator can rename");
  await ghUpdate(list => { const e = list.find(x => x.id === id); if (!e) throw new Error("lettering not found"); e.nome = nome.slice(0, 120); }, `Banco de letterings: renomeia para ${nome}`);
}
export async function updateInDB(id, L){
  if (!isAdmin()) throw new Error("only the administrator can edit");
  await ghUpdate(list => { const e = list.find(x => x.id === id); if (!e) throw new Error("lettering not found"); e.L = cleanL(L); }, `Banco de letterings: atualiza ${id}`);
}
/* altera nome e conteúdo de uma entrada (só o administrador) */
export async function editInDB(id, nome, L){
  if (!isAdmin()) throw new Error("only the administrator can edit");
  await ghUpdate(list => { const e = list.find(x => x.id === id); if (!e) throw new Error("lettering not found"); e.nome = String(nome).slice(0, 120); e.L = cleanL(L); e.alteradoEm = new Date().toISOString(); }, `Banco de letterings: altera ${nome}`);
}
export async function removeFromDB(id){
  const loc = localItems(); if (loc.some(x => x.id === id)){ setLocalItems(loc.filter(x => x.id !== id)); db.items = db.items.filter(x => x.id !== id); return; }
  if (!isAdmin()) throw new Error("only the administrator can delete");
  await ghUpdate(list => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); }, "Banco de letterings: exclui um lettering");
}
/* o administrador envia os que estavam só neste navegador */
export async function publishLocals(){
  const loc = localItems(); if (!loc.length || !isAdmin()) return 0;
  await ghUpdate(list => { for (const l of loc) if (!list.some(x => x.id === l.id || sameLettering(x.L || {}, l.L || {}))) list.push(l); }, `Banco de letterings: adiciona ${loc.length} lettering(s)`);
  setLocalItems([]); await loadDB(); return loc.length;
}
/* endereço do Worker (só o administrador muda; vale para todos) */
export async function setWorkerUrl(url){
  if (!isAdmin()) throw new Error("only the administrator can set up the Worker");
  const clean = url.trim().replace(/\/$/, "");
  if (clean && !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(clean)) throw new Error("the address must start with https://");
  const { sha } = await ghRead(CFG_PATH);
  await ghWrite(CFG_PATH, { workerUrl: clean }, sha, "Banco de letterings: endereço do Worker");
  db.workerUrl = clean;
}
/* busca por nome, título, descrição ou CRM */
export function searchDB(q){
  const t = norm(q); if (!t) return db.items.slice();
  return db.items.filter(e => norm([entryName(e), e.L?.title, e.L?.desc, e.L?.crmNum].join(" ")).includes(t));
}

/* ---------- presets de legenda: os do site (dados/caption-presets.json, gravados pelo administrador) e os deste navegador ---------- */
const CAP_PATH = "dados/caption-presets.json", CAP_LOCAL = "cortecut-caption-presets";
export const capDB = { shared: [], local: [], loaded: false };
function capLocal(){ try { return JSON.parse(localStorage.getItem(CAP_LOCAL) || "[]"); } catch (e) { return []; } }
function setCapLocal(a){ capDB.local = a; try { localStorage.setItem(CAP_LOCAL, JSON.stringify(a)); } catch (e) {} }
export async function loadCapPresets(){
  capDB.local = capLocal();
  try {
    if (isAdmin()) capDB.shared = (await ghRead(CAP_PATH)).data?.presets || [];
    else { try { capDB.shared = (await fetchJSON(CAP_PATH)).presets || []; } catch (e) { capDB.shared = (await fetchJSON(RAW + CAP_PATH + "?t=" + Date.now())).presets || []; } }
  } catch (e) { console.warn("presets de legenda:", e); }
  capDB.loaded = true; return capDB;
}
async function capUpdate(change, message){
  for (let i = 0; i < 4; i++){
    const { data, sha } = await ghRead(CAP_PATH);
    const doc = data && Array.isArray(data.presets) ? data : { versao: 1, presets: [] };
    change(doc.presets);
    try { await ghWrite(CAP_PATH, doc, sha, message); capDB.shared = doc.presets; return; }
    catch (e){ if (e.status === 409 || e.status === 422) continue; throw e; }
  }
  throw new Error("the presets were changed by someone else at the same time; try again");
}
/* administrador conectado: grava no site (para todos, aparece em Assets); senão, só neste navegador. → "shared" | "local" */
export async function saveCapPreset(nome, style){
  const e = { id: uid(), nome, style };
  if (isAdmin()){ await capUpdate(list => { const i = list.findIndex(x => norm(x.nome) === norm(nome)); if (i >= 0) list[i] = { ...list[i], style }; else list.push(e); }, `Preset de legenda: ${nome}`); return "shared"; }
  const loc = capLocal(), i = loc.findIndex(x => norm(x.nome) === norm(nome)); if (i >= 0) loc[i] = { ...loc[i], style }; else loc.push(e);
  setCapLocal(loc); return "local";
}
export async function removeCapPreset(id){
  if (capLocal().some(x => x.id === id)){ setCapLocal(capLocal().filter(x => x.id !== id)); return; }
  if (!isAdmin()) throw new Error("only the administrator can delete site presets");
  await capUpdate(list => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); }, "Preset de legenda removido");
}
