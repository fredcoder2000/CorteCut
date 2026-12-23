/* Painel "Banco de letterings": lista, busca, salvar e a conexão com o GitHub.
   Os dados ficam em letterdb.js; aqui é só a interface. */
import { db, target, loadDB, addToDB, editInDB, removeFromDB, searchDB, entryName, isAdmin, connectAdmin, disconnectAdmin, publishLocals, guessRepo } from "./letterdb.js";

const $ = id => document.getElementById(id), gen = window.__lettering;
let openId = null;                 // entrada aberta do banco: "Salvar" atualiza ela em vez de criar outra

function say(text, cls = ""){ $("bankMsg").textContent = text; $("bankMsg").style.color = cls === "warn" ? "var(--warn)" : ""; }
const canChange = e => e.local || isAdmin();

function render(){
  const adm = isAdmin(), local = db.items.filter(x => x.local).length, shared = db.items.length - local;
  $("bankMode").textContent = (db.error ? `Não foi possível ler o GitHub agora (${db.error}). ` : "") +
    (adm ? `Conectado a ${db.admin.repo}: o que você salvar vale para todos.` : "O que você salvar fica neste navegador.") +
    ` ${shared} no GitHub, ${local} só aqui.`;
  $("bankOff").hidden = adm; $("bankOn").hidden = !adm;
  if (adm) $("bankWho").textContent = "Conectado" + (db.admin.login ? " como " + db.admin.login : "") + ".";
  $("bankPublish").hidden = !local;
  const cur = db.items.find(x => x.id === openId);
  $("bankSave").textContent = cur && canChange(cur) ? "Salvar alterações" : "Salvar no banco";

  const box = $("bankList"), list = searchDB($("bankSearch").value); box.textContent = "";
  if (!list.length){ const p = document.createElement("p"); p.className = "hint"; p.textContent = !db.loaded ? "Carregando…" : db.items.length ? "Nada encontrado." : "O banco está vazio."; box.append(p); return; }
  for (const e of list){
    const row = document.createElement("div"); row.className = "hist-item"; row.dataset.id = e.id;
    const info = document.createElement("div"); info.className = "hist-info";
    const nm = document.createElement("strong"); nm.textContent = entryName(e);
    const sub = document.createElement("span"); sub.textContent = (e.local ? "Só neste navegador" : "GitHub") + (e.L?.desc ? " · " + e.L.desc.replace(/\n/g, " ") : "");
    info.append(nm, sub); row.append(info);
    const button = (act, text, label) => { const b = document.createElement("button"); b.type = "button"; b.className = "seg"; b.dataset.act = act; b.textContent = text; b.setAttribute("aria-label", `${label} ${entryName(e)}`); row.append(b); };
    button("open", "Abrir", "Abrir"); if (canChange(e)) button("del", "×", "Excluir");
    box.append(row);
  }
}
async function reload(){ try { await loadDB(); } catch (e){ db.error = e.message; } render(); }
/* executa uma ação com o botão travado e mostra o erro, se houver */
async function run(btn, fn){ btn.disabled = true; try { await fn(); } catch (e){ say("Erro: " + (e.message || e), "warn"); } btn.disabled = false; }

$("bankSave").addEventListener("click", () => run($("bankSave"), async () => {
  const S = gen.S, name = String(S.title || "").split("\n")[0].trim();
  if (!name) throw new Error("escreva o nome antes de salvar");
  const cur = db.items.find(x => x.id === openId);
  if (cur && canChange(cur)){ await editInDB(cur.id, name, S); say(`"${name}" atualizado.`); }
  else { const r = await addToDB(S, name); openId = r.entry.id; say(r.dup ? `"${name}" já está no banco. Salve de novo para atualizar.` : r.where === "admin" ? `"${name}" salvo no GitHub.` : `"${name}" salvo neste navegador.`); }
  await reload();
}));
$("bankSearch").addEventListener("input", render);
$("bankList").addEventListener("click", ev => {
  const b = ev.target.closest("[data-act]"); if (!b) return;
  const e = db.items.find(x => x.id === b.closest("[data-id]").dataset.id); if (!e) return;
  if (b.dataset.act === "open"){ gen.openEntry(JSON.parse(JSON.stringify(e.L || {}))); openId = e.id; render(); say(`"${entryName(e)}" aberto.`); return; }
  if (!b.dataset.sure){ b.dataset.sure = "1"; b.textContent = "Excluir?"; setTimeout(() => { delete b.dataset.sure; b.textContent = "×"; }, 2600); return; }
  run(b, async () => { await removeFromDB(e.id); if (openId === e.id) openId = null; say(`"${entryName(e)}" excluído.`); await reload(); });
});
$("bankConnect").addEventListener("click", () => run($("bankConnect"), async () => {
  const t = $("bankToken").value.trim(); if (!t) throw new Error("cole a chave do GitHub");
  say("Conectando…"); await connectAdmin(t, $("bankRemember").checked, $("bankRepo").value, $("bankBranch").value);
  $("bankToken").value = ""; say("Conectado."); render();
}));
$("bankOut").addEventListener("click", async () => { disconnectAdmin(); say("Desconectado. A chave foi apagada deste navegador."); await reload(); });
$("bankPublish").addEventListener("click", () => run($("bankPublish"), async () => { const n = await publishLocals(); say(`${n} enviado(s) ao GitHub.`); render(); }));
$("reset").addEventListener("click", () => { openId = null; render(); });

if (window.self === window.top){
  $("bank").hidden = false; render();
  reload().then(() => { $("bankRepo").value = target.repo || guessRepo(); $("bankBranch").value = target.branch || "main"; });
}
