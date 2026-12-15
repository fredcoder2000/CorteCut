/* Worker do banco de letterings (Cloudflare Workers, plano gratuito).

   Para que serve: deixar QUALQUER PESSOA adicionar um lettering ao banco sem ter conta no GitHub.
   O Worker guarda a chave do GitHub em segredo (nunca vai para o navegador) e faz o commit em
   dados/letterings.json do repositório. Ele só sabe ADICIONAR: renomear e excluir continuam sendo
   do administrador, pelo próprio Gerador de Cortes, com a chave dele.

   Rotas:
     GET  /letterings  → { letterings: [...] }  (lista atual, sem esperar o GitHub Pages atualizar)
     POST /letterings  → body { nome, L }        (adiciona; devolve { lettering })

   Variáveis (Settings → Variables and Secrets do Worker):
     GITHUB_TOKEN  (Secret)  fine-grained token com Contents: Read and write SÓ em rafaelrriva/GeradorCortes
     REPO          (Text, opcional)  padrão "rafaelrriva/GeradorCortes"
     ALLOWED_ORIGINS (Text, opcional) padrão "https://rafaelrriva.github.io"  (separe vários por vírgula) */

const PATH = "dados/letterings.json", BRANCH = "main";
const MAX_BODY = 24000, MAX_ITEMS = 2000;

// só aceita valores simples (texto, número, sim/não) e a lista de RQEs; objetos e textos enormes são descartados
function clean(L){
  const o = {};
  if (!L || typeof L !== "object") return o;
  for (const [k, v] of Object.entries(L).slice(0, 200)){
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(k)) continue;
    if (typeof v === "string") o[k] = v.slice(0, k === "desc" ? 600 : 200);
    else if (typeof v === "number" && Number.isFinite(v)) o[k] = v;
    else if (typeof v === "boolean") o[k] = v;
    else if (k === "rqes" && Array.isArray(v)) o.rqes = v.slice(0, 6).map(r => ({ esp: String(r?.esp || "").slice(0, 80), num: String(r?.num || "").replace(/\D/g, "").slice(0, 12) }));
  }
  return o;
}
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const firstLine = s => String(s || "").split("\n")[0].trim();
const b64 = s => { const b = new TextEncoder().encode(s); let t = ""; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(t); };
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));

export default {
  async fetch(req, env){
    const origins = (env.ALLOWED_ORIGINS || "https://rafaelrriva.github.io").split(",").map(s => s.trim());
    const origin = req.headers.get("Origin") || "";
    const cors = { "Access-Control-Allow-Origin": origins.includes(origin) ? origin : origins[0], "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (url.pathname.replace(/\/$/, "") !== "/letterings") return json({ error: "rota desconhecida" }, 404);
    if (!env.GITHUB_TOKEN) return json({ error: "o Worker está sem a chave do GitHub (GITHUB_TOKEN)" }, 500);

    const repo = env.REPO || "rafaelrriva/GeradorCortes";
    const gh = (path, opts = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, { ...opts, headers: { Authorization: "Bearer " + env.GITHUB_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "gerador-cortes-worker", "X-GitHub-Api-Version": "2022-11-28", ...(opts.body ? { "Content-Type": "application/json" } : {}) } });
    const read = async () => {
      const r = await gh(`/contents/${PATH}?ref=${BRANCH}`);
      if (r.status === 404) return { doc: { versao: 1, letterings: [] }, sha: null };
      if (!r.ok) throw new Error("GitHub " + r.status);
      const j = await r.json(); return { doc: JSON.parse(unb64(j.content)), sha: j.sha };
    };

    if (req.method === "GET"){
      try { const { doc } = await read(); return json({ letterings: doc.letterings || [] }); }
      catch (e){ return json({ error: e.message }, 502); }
    }
    if (req.method !== "POST") return json({ error: "método não aceito" }, 405);
    if (origin && !origins.includes(origin)) return json({ error: "origem não autorizada" }, 403);

    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: "lettering grande demais" }, 413);
    let body; try { body = JSON.parse(text); } catch (e) { return json({ error: "JSON inválido" }, 400); }
    const L = clean(body.L);
    if (!firstLine(L.title)) return json({ error: "o lettering precisa de um nome" }, 400);
    const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), nome: String(body.nome || firstLine(L.title)).slice(0, 120), L, criadoEm: new Date().toISOString() };

    for (let i = 0; i < 4; i++){
      let cur; try { cur = await read(); } catch (e) { return json({ error: e.message }, 502); }
      const list = cur.doc.letterings = cur.doc.letterings || [];
      const dup = list.find(x => norm(firstLine(x.L?.title)) === norm(firstLine(L.title)) && String(x.L?.crmNum || "") === String(L.crmNum || ""));
      if (dup) return json({ lettering: dup, duplicado: true });
      if (list.length >= MAX_ITEMS) return json({ error: "o banco está cheio" }, 507);
      list.push(entry);
      const put = await gh(`/contents/${PATH}`, { method: "PUT", body: JSON.stringify({ message: `Banco de letterings: adiciona ${entry.nome}`, branch: BRANCH, content: b64(JSON.stringify(cur.doc, null, 1) + "\n"), ...(cur.sha ? { sha: cur.sha } : {}) }) });
      if (put.ok) return json({ lettering: entry });
      if (put.status !== 409 && put.status !== 422) return json({ error: "GitHub " + put.status }, 502);
    }
    return json({ error: "conflito ao gravar; tente de novo" }, 409);
  },
};
