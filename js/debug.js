/* Painel de debug: junta erros, avisos e eventos da aplicação numa caixa na própria página.
   Aparece sozinho quando a página roda como artefato do Claude, ou com #debug no endereço.
   Botão "Copiar log" para colar o relatório numa conversa. */

const on = !!(window.claude && typeof window.claude.use === "function") || location.hash === "#debug";
const lines = [];
const t0 = performance.now();
let box = null, list = null;

function stamp(){ return ((performance.now() - t0) / 1000).toFixed(1).padStart(6, " ") + "s"; }
function fmt(a){
  if (a instanceof Error) return `${a.name}: ${a.message}${a.stack ? "\n" + a.stack.split("\n").slice(1, 4).join("\n") : ""}`;
  if (typeof a === "object"){ try { return JSON.stringify(a).slice(0, 400); } catch (e) { return String(a); } }
  return String(a);
}
export function log(level, ...args){
  const text = args.map(fmt).join(" ");
  lines.push(`${stamp()} [${level}] ${text}`);
  if (lines.length > 400) lines.shift();
  if (list){
    const row = document.createElement("div");
    row.className = "dbg-" + level; row.textContent = lines.at(-1);
    list.appendChild(row); list.scrollTop = list.scrollHeight;
    if (level === "erro") badge();
  }
}
let errors = 0;
function badge(){ errors++; const b = document.getElementById("dbgToggle"); if (b) b.textContent = `Debug (${errors} erro${errors > 1 ? "s" : ""})`; }

if (on){
  const ce = console.error.bind(console), cw = console.warn.bind(console);
  console.error = (...a) => { log("erro", ...a); ce(...a); };
  console.warn = (...a) => { log("aviso", ...a); cw(...a); };
  window.addEventListener("error", e => log("erro", e.error || e.message, e.filename ? `(${e.filename.split("/").pop()}:${e.lineno})` : ""));
  window.addEventListener("unhandledrejection", e => log("erro", "Promise rejeitada:", e.reason));
  document.addEventListener("securitypolicyviolation", e => log("aviso", `Bloqueado pela política de segurança: ${e.blockedURI} (${e.violatedDirective})`));

  const css = document.createElement("style");
  css.textContent = `
    #dbgToggle{position:fixed;right:14px;bottom:14px;z-index:60;font:600 12px var(--font,system-ui);padding:8px 12px;border-radius:8px;border:1px solid #353140;background:#2a2632;color:#f3f3f3;cursor:pointer}
    #dbgBox{position:fixed;right:14px;bottom:56px;z-index:60;width:min(560px,calc(100vw - 28px));height:min(46vh,420px);display:flex;flex-direction:column;background:#121016;border:1px solid #353140;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,.5)}
    #dbgBox header{display:flex;gap:6px;align-items:center;padding:8px;border-bottom:1px solid #353140;font:700 12px var(--font,system-ui);color:#a39fae}
    #dbgBox header span{flex:1}
    #dbgBox header button{font:600 11px var(--font,system-ui);padding:5px 8px;border-radius:6px;border:1px solid #353140;background:#2a2632;color:#f3f3f3;cursor:pointer}
    #dbgList{flex:1;overflow:auto;padding:8px;font:11px/1.45 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;color:#cfcbd8}
    .dbg-erro{color:#ff7a8a}.dbg-aviso{color:#f2b056}.dbg-ok{color:#6fcf97}.dbg-info{color:#cfcbd8}`;
  document.head.appendChild(css);
  const ready = () => {
    const tg = document.createElement("button"); tg.id = "dbgToggle"; tg.textContent = "Debug";
    box = document.createElement("div"); box.id = "dbgBox"; box.hidden = true;
    box.innerHTML = `<header><span>Log de debug</span><button data-a="state">Estado</button><button data-a="env">Navegador</button><button data-a="copy">Copiar log</button><button data-a="clear">Limpar</button></header><div id="dbgList"></div>`;
    document.body.append(tg, box);
    list = box.querySelector("#dbgList");
    for (const l of lines){ const r = document.createElement("div"); r.textContent = l; list.appendChild(r); }
    tg.addEventListener("click", () => { box.hidden = !box.hidden; });
    box.addEventListener("click", async e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === "clear"){ lines.length = 0; list.innerHTML = ""; errors = 0; tg.textContent = "Debug"; }
      if (a === "env") envReport();
      if (a === "state"){
        const g = window.__gc; if (!g){ log("info", "app ainda não carregou"); return; }
        const P = g.P;
        log("info", "estado:", { fonte: P.source && { nome: P.source.name, dur: +P.source.duration.toFixed(2), w: P.source.w, h: P.source.h }, cortes: P.clips.map(c => [c.in, c.out, c.frame.mode, c.frame.x]), sobreposicoes: P.overlays.map(o => [o.kind, o.start, o.dur, o.track]), trilha: P.music && [P.music.start, P.music.in, P.music.dur, P.music.vol], T: +g.player.T.toFixed(2) });
      }
      if (a === "copy"){
        try { await navigator.clipboard.writeText(lines.join("\n")); log("ok", "log copiado"); }
        catch (err){ log("aviso", "o navegador não deixou copiar; selecione o texto acima"); }
      }
    });
    envReport();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready); else ready();
}

async function envReport(){
  const ua = navigator.userAgent.match(/(Chrome|Edg|Firefox|Version)\/[\d.]+/g)?.join(" ") || navigator.userAgent;
  log("info", `navegador: ${ua} · ${navigator.platform || ""}`);
  log("info", `WebCodecs: VideoEncoder ${typeof VideoEncoder !== "undefined" ? "sim" : "NÃO"} · AudioEncoder ${typeof AudioEncoder !== "undefined" ? "sim" : "NÃO"}`);
  try {
    if (typeof VideoEncoder !== "undefined"){
      const r = await VideoEncoder.isConfigSupported({ codec: "avc1.64002a", width: 1080, height: 1920, bitrate: 8e6, framerate: 30 });
      log(r.supported ? "ok" : "aviso", `H.264 1080×1920: ${r.supported ? "suportado" : "não suportado"}`);
    }
    if (typeof AudioEncoder !== "undefined"){
      const a = await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 });
      log(a.supported ? "ok" : "aviso", `Áudio AAC: ${a.supported ? "suportado" : "não suportado (vai usar Opus)"}`);
    }
  } catch (e){ log("aviso", "teste de codec falhou:", e); }
  log("info", `artefato do Claude: ${window.claude && typeof window.claude.use === "function" ? "sim" : "não"}`);
}

export const debugOn = on;
