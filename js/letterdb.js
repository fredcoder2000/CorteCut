/* Banco de letterings. O mesmo arquivo serve ao Gerador de Lettering e ao editor de cortes.

   São duas camadas:
   - NAVEGADOR: sem configurar nada, o que for salvo fica no armazenamento deste navegador.
   - GITHUB: com uma chave (fine-grained token, Contents: Read and write só neste repositório), cada
     mudança vira um commit em dados/letterings.json e vale para todos. Quem não tem a chave só lê.
     A chave fica só no navegador de quem conectou; nunca a coloque nos arquivos do site.

   O repositório é descoberto pelo endereço do GitHub Pages. Para usar um banco central, o mesmo em várias
   ferramentas, preencha "repo" (usuario/repositorio, público) em dados/config.json. */

const DB_PATH = "dados/letterings.json", CFG_PATH = "dados/config.json";
/* no github.io, todos os sites da mesma conta dividem o armazenamento: o nome do repositório separa os bancos */
const SITE = location.hostname.endsWith(".github.io") ? ":" + (location.pathname.split("/")[1] || "") : "";
const ADMIN_KEY = "wl-letterings-admin" + SITE, LOCAL_KEY = "wl-letterings" + SITE;

/* mensagens no idioma da página */
const M = document.documentElement.lang.startsWith("pt") ? {
  untitled: "Sem nome", badKey: "chave do GitHub inválida ou expirada", noWrite: "a chave não pode gravar (Contents: Read and write) em ",
  conflict: "outra pessoa mudou o banco ao mesmo tempo; tente de novo", badRepo: "informe o repositório como usuario/repositorio",
  onlyAdmin: "conecte ao GitHub para mudar o que é de todos", notFound: "lettering não encontrado", full: "o armazenamento deste navegador está cheio ou bloqueado",
} : {
  untitled: "Untitled", badKey: "invalid or expired GitHub key", noWrite: "the key has no write permission (Contents: Read and write) on ",
  conflict: "someone else changed the library at the same time; try again", badRepo: "enter the repository as user/repository",
  onlyAdmin: "connect to GitHub to change what is shared", notFound: "lettering not found", full: "this browser's storage is full or blocked",
};

/* No GitHub Pages, descobre "usuario/repositorio" pelo endereço do site */
export function guessRepo(){
  const h = location.hostname; if (!h.endsWith(".github.io")) return "";
  return h.split(".")[0] + "/" + (location.pathname.split("/").filter(Boolean)[0] || h);
}
/* configuração do site (dados/config.json), lida uma vez */
export const target = { repo: "", branch: "main", loaded: false };
export async function loadTarget(){
  if (target.loaded) return target;
  try { Object.assign(target, await fetchJSON(CFG_PATH)); target.loaded = true; } catch (e) {}
  return target;
}
/* endereços de leitura para quem não tem chave, na ordem de tentativa */
function publicURLs(path){
  const t = "?t=" + Date.now(), repo = target.repo || guessRepo();
  const raw = repo ? [`https://raw.githubusercontent.com/${repo}/${target.branch || "main"}/${path}${t}`] : [];
  return target.repo ? [...raw, path + t] : [path + t, ...raw];
}

/* campos do lettering que vão para o banco (o resto é do formato/exportação) */
const SKIP = new Set(["res", "fps", "fname", "fitAuto", "pos", "offX", "offY", "dur"]);
export function cleanL(L){ const o = {}; for (const k in L) if (!SKIP.has(k)) o[k] = L[k]; return o; }
const firstLine = s => String(s || "").split("\n")[0].trim();
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
export const entryName = e => e.nome || firstLine(e.L?.title) || M.untitled;
export const sameLettering = (a, b) => norm(firstLine(a.title)) === norm(firstLine(b.title)) && String(a.crmNum || "") === String(b.crmNum || "");

export const db = { items: [], sha: null, mode: "", error: "", admin: loadAdmin(), loaded: false };

function noAdmin(){ return { token: "", login: "", repo: "", branch: "main" }; }
function loadAdmin(){ try { return { ...noAdmin(), ...JSON.parse(localStorage.getItem(ADMIN_KEY) || "null") }; } catch (e) { return noAdmin(); } }
function saveAdmin(remember = true){ try { remember && db.admin.token ? localStorage.setItem(ADMIN_KEY, JSON.stringify(db.admin)) : localStorage.removeItem(ADMIN_KEY); } catch (e) {} }
function localItems(){ try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]"); } catch (e) { return []; } }
function setLocalItems(a){ try { localStorage.setItem(LOCAL_KEY, JSON.stringify(a)); return true; } catch (e) { return false; } }
export const isAdmin = () => !!db.admin.token;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- GitHub (administrador) ---------- */
async function gh(path, opts = {}){
  const r = await fetch("https://api.github.com/repos/" + db.admin.repo + path, { ...opts, cache: "no-store",
    headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + db.admin.token, "X-GitHub-Api-Version": "2022-11-28", ...(opts.body ? { "Content-Type": "application/json" } : {}) } });
  if (!r.ok){
    let msg = ""; try { msg = (await r.json()).message || ""; } catch (e) {}
    const err = new Error(r.status === 401 ? M.badKey : r.status === 403 || r.status === 404 ? M.noWrite + db.admin.repo : `GitHub ${r.status}: ${msg}`);
    err.status = r.status; throw err;
  }
  return r.json();
}
const b64 = s => { const b = new TextEncoder().encode(s); let t = ""; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(t); };
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
async function ghRead(path){
  try { const j = await gh("/contents/" + path + "?ref=" + encodeURIComponent(db.admin.branch)); return { data: JSON.parse(unb64(j.content)), sha: j.sha }; }
  catch (e){ if (e.status === 404) return { data: null, sha: null }; throw e; }   // arquivo ainda não existe
}
async function ghWrite(path, data, sha, message){
  const body = { message, branch: db.admin.branch, content: b64(JSON.stringify(data, null, 1) + "\n") };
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
  throw new Error(M.conflict);
}
export async function connectAdmin(token, remember = true, repo = "", branch = ""){
  repo = String(repo).trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) throw new Error(M.badRepo);
  db.admin = { token: token.trim(), login: "", repo, branch: String(branch).trim() || "main" };
  try { const r = await gh(""); if (!r.permissions?.push) throw Object.assign(new Error(M.noWrite + repo), { status: 403 }); }
  catch (e){ db.admin = noAdmin(); throw e; }
  try { const u = await fetch("https://api.github.com/user", { headers: { Authorization: "Bearer " + db.admin.token } }); if (u.ok) db.admin.login = (await u.json()).login || ""; } catch (e) {}
  saveAdmin(remember);
  await loadDB();
}
export function disconnectAdmin(){ db.admin = noAdmin(); saveAdmin(false); }

/* ---------- leitura ---------- */
async function fetchJSON(url){ const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }
export async function loadDB(){
  db.error = "";
  await loadTarget();
  let items = null;
  try {
    if (isAdmin()){ const { data, sha } = await ghRead(DB_PATH); items = data?.letterings || []; db.sha = sha; db.mode = "admin"; }
  } catch (e){ db.error = e.message || String(e); }
  if (!items){
    // leitura pública: o arquivo publicado no site ou a cópia do GitHub (com um banco central em config.json, ela vem primeiro)
    for (const u of publicURLs(DB_PATH)){
      try { items = (await fetchJSON(u)).letterings || []; break; } catch (e) {}
    }
    db.mode = "browser";
  }
  const remote = items || [];
  // os que só estão neste navegador (salvos sem chave): somem da lista local quando chegam ao banco
  const locals = localItems().filter(l => !remote.some(r => r.id === l.id || sameLettering(r.L || {}, l.L || {})));
  setLocalItems(locals);
  db.items = [...remote, ...locals.map(l => ({ ...l, local: true }))];
  db.loaded = true;
  return db.items;
}

/* ---------- gravação ---------- */
/* adiciona um lettering; devolve { entry, where: "admin"|"local", dup } */
export async function addToDB(L, nome){
  const clean = cleanL(L);
  const dup = db.items.find(x => sameLettering(x.L || {}, clean));
  if (dup) return { entry: dup, where: dup.local ? "local" : "remote", dup: true };
  const entry = { id: uid(), nome: (nome || firstLine(clean.title) || M.untitled).slice(0, 120), L: clean, criadoEm: new Date().toISOString() };
  if (isAdmin()){
    await ghUpdate(list => { list.push(entry); }, `Banco de letterings: adiciona ${entry.nome}`);
    return { entry, where: "admin" };
  }
  if (!setLocalItems([...localItems(), entry])) throw new Error(M.full);
  db.items.push({ ...entry, local: true });
  return { entry, where: "local" };
}
export async function renameInDB(id, nome){
  if (!isAdmin()) throw new Error(M.onlyAdmin);
  await ghUpdate(list => { const e = list.find(x => x.id === id); if (!e) throw new Error(M.notFound); e.nome = nome.slice(0, 120); }, `Banco de letterings: renomeia para ${nome}`);
}
/* altera nome e conteúdo de uma entrada (as do GitHub, só o administrador) */
export async function editInDB(id, nome, L){
  const loc = localItems(), mine = loc.find(x => x.id === id);
  if (mine){ Object.assign(mine, { nome: String(nome).slice(0, 120), L: cleanL(L), alteradoEm: new Date().toISOString() }); if (!setLocalItems(loc)) throw new Error(M.full); return; }
  if (!isAdmin()) throw new Error(M.onlyAdmin);
  await ghUpdate(list => { const e = list.find(x => x.id === id); if (!e) throw new Error(M.notFound); e.nome = String(nome).slice(0, 120); e.L = cleanL(L); e.alteradoEm = new Date().toISOString(); }, `Banco de letterings: altera ${nome}`);
}
export async function removeFromDB(id){
  const loc = localItems(); if (loc.some(x => x.id === id)){ setLocalItems(loc.filter(x => x.id !== id)); db.items = db.items.filter(x => x.id !== id); return; }
  if (!isAdmin()) throw new Error(M.onlyAdmin);
  await ghUpdate(list => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); }, "Banco de letterings: exclui um lettering");
}
/* o administrador envia os que estavam só neste navegador */
export async function publishLocals(){
  const loc = localItems(); if (!loc.length || !isAdmin()) return 0;
  await ghUpdate(list => { for (const l of loc) if (!list.some(x => x.id === l.id || sameLettering(x.L || {}, l.L || {}))) list.push(l); }, `Banco de letterings: adiciona ${loc.length} lettering(s)`);
  setLocalItems([]); await loadDB(); return loc.length;
}
/* busca por nome, título, descrição ou CRM */
export function searchDB(q){
  const t = norm(q); if (!t) return db.items.slice();
  return db.items.filter(e => norm([entryName(e), e.L?.title, e.L?.desc, e.L?.crmNum].join(" ")).includes(t));
}

/* ---------- presets de legenda: os do site (dados/caption-presets.json, gravados pelo administrador) e os deste navegador ---------- */
const CAP_PATH = "dados/caption-presets.json", CAP_LOCAL = "wl-caption-presets" + SITE;
export const capDB = { shared: [], local: [], loaded: false };
function capLocal(){ try { return JSON.parse(localStorage.getItem(CAP_LOCAL) || "[]"); } catch (e) { return []; } }
function setCapLocal(a){ capDB.local = a; try { localStorage.setItem(CAP_LOCAL, JSON.stringify(a)); } catch (e) {} }
export async function loadCapPresets(){
  capDB.local = capLocal();
  try {
    if (isAdmin()) capDB.shared = (await ghRead(CAP_PATH)).data?.presets || [];
    else { await loadTarget(); for (const u of publicURLs(CAP_PATH)){ try { capDB.shared = (await fetchJSON(u)).presets || []; break; } catch (e) {} } }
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
  throw new Error(M.conflict);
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
  if (!isAdmin()) throw new Error(M.onlyAdmin);
  await capUpdate(list => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); }, "Preset de legenda removido");
}
