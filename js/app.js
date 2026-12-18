/* Gerador de Cortes — interface.
   Edição NÃO destrutiva: o vídeo original nunca é alterado. O projeto (P) é só uma lista de instruções
   (cortes, sobreposições, trilha); o preview toca essas instruções e a exportação as renderiza. */

import { probeVideo, convertVideo, outSize, openMp4Video } from "./convert.js";
import { parseCuts, fmtTime, toSeconds } from "./parser.js";
import { retimeWords, frameAt, kfAt, bezierAt, KF_PROPS, KF_EASES, defaultFrame, captionAvoid, FORMATS, FORMAT_IDS, useFormat, frameOf, relOf, capY, CAP_Y, drawFrame, FIT_DEFAULTS, W, H, MIN_CLIP, clipStarts, totalDuration, clipsDuration, clipAt, isActive, sourceRect, mediaRect, letteringBox, setFontsCallback, letteringFor, CAP_DEFAULTS, captionBox, captionFont, capOf, capMigrate, capStyleFor, capPos, CAP_FONTS, ensureCapFont, captionThumb, ZOOM_DEFAULTS, zoomAt, zoomOf, zoomScale, zoomTarget, mediaIdOf, fitOf } from "./compose.js";
import { BRANDS, PRESETS, UFS, DEFAULTS as L_DEFAULTS } from "./lettering-engine.js";
import { decodeFile, computePeaks, drawPeaks, musicSegs } from "./audio.js";
import { openMainAudio, fillPeaks } from "./mainaudio.js";
import { Player } from "./player.js";
import { exportMp4, exportSupported } from "./export.js";
import { findFaces, frameForFace } from "./reframe.js";
import { log } from "./debug.js";
import { transcribeRanges, groupWords, getTranscripts, putTranscripts, isGroq, getGroqKey, setGroqKey, testGroqKey } from "./captions.js";
import { FORMAT, VERSION, buildZip, readZip, safeName } from "./project.js";
import { exportPremiere } from "./premiere.js";
import { listRecent, getRecent, saveRecent, deleteRecent, listBank, addBank, deleteBank, findInBank } from "./store.js";
import { capDB, loadCapPresets, saveCapPreset, removeCapPreset, db, loadDB, addToDB, searchDB, entryName, isAdmin, connectAdmin, disconnectAdmin, renameInDB, editInDB, removeFromDB, publishLocals, setWorkerUrl, cleanL } from "./letterdb.js";

/* ================= estado ================= */
const P = { source: null, clips: [], overlays: [], music: null, origVol: 1, origMute: false, capLayers: [capMigrate({})], capRows: 1 };
/* Camadas de legenda: cada uma com o seu estilo e posição (P.capLayers[n]); a camada de uma legenda é o "track" dela.
   P.capStyle é sempre o estilo da camada em edição: a da legenda selecionada, ou a primeira. O painel inteiro trabalha nele. */
function capLayer(n){
  for (let i = 1; i <= n; i++) if (!P.capLayers[i]){
    const base = P.capLayers[0], st = JSON.parse(JSON.stringify(base));
    st.yBy = {}; for (const f of FORMAT_IDS) st.yBy[f] = r3(clamp(capY(base, f) - 0.14 * i, 0.08, 0.95));   // nasce igual à primeira, um pouco acima
    P.capLayers[i] = st;
  }
  return P.capLayers[n];
}
/* grava a posição da legenda no formato atual: na própria legenda (posição independente) ou na camada (todas juntas) */
function setCapPos(o, x, y){
  if (o.pos){ o.pos = { ...o.pos, [fmt]: { x, y } }; return; }
  const cs = capLayer(o.track || 0);
  cs.yBy = { ...CAP_Y, ...(cs.y != null && !cs.yBy ? { reels: cs.y } : {}), ...(cs.yBy || {}), [fmt]: y };
  cs.xBy = { ...(cs.xBy || {}), [fmt]: x };
}
/* posição da legenda: própria (independente) ou a da camada (todas juntas). Ao virar independente, começa onde já está. */
function setCapOwn(c, own){
  if (c?.kind !== "caption" || own === !!c.pos) return;
  if (own) c.pos = Object.fromEntries(FORMAT_IDS.map(f => { const q = capPos(c, capStyleFor(P, c), f); return [f, { x: q.x, y: q.y }]; }));
  else delete c.pos;
  commit(); renderInspector(); player.invalidate();
}
const capActive = () => { const o = sel?.type === "ov" ? P.overlays.find(x => x.id === sel.id) : null; return o?.kind === "caption" ? (o.track || 0) : 0; };
Object.defineProperty(P, "capStyle", { get(){ return capLayer(capActive()); }, set(v){ P.capLayers[capActive()] = v; }, enumerable: false });
const capRowCount = () => Math.max(1, P.capRows || 1, 1 + P.overlays.reduce((a, o) => o.kind === "caption" ? Math.max(a, o.track || 0) : a, 0));
const media = new Map();          // id → { id, kind:"image"|"video"|"audio", name, file, url, el, w, h, duration, thumb, buf, peaks, bufPromise }
let pendingProject = null;      // projeto aberto que ainda espera o vídeo original
let mainBufPromise = null, mainPeaks = null;   // áudio do original (lido por trechos) e picos da forma de onda (100/s, preenchidos só onde há cortes)
let sel = null;                   // item principal (o último clicado)
let multi = [];                   // seleção múltipla: [{ type, id }] (Shift/Ctrl/Cmd+clique ou arrastar uma caixa no fundo da timeline)                   // { type:"clip"|"ov"|"music", id }
let pps = 60;                     // pixels por segundo na timeline
let built = false;
let fmt = "reels";                // formato em edição no preview (os três são editados juntos)
let scope = "all";                // posição das sobreposições: "all" = os três formatos · "this" = só o formato atual
/* F(corte) = enquadramento do corte no formato atual. Ler x, y, zoom e rot devolve o valor no cursor (com os keyframes);
   escrever numa propriedade animada grava um keyframe no cursor, e numa propriedade sem animação muda o valor fixo. */
const KF_OF = { x: "pos", y: "pos", zoom: "zoom", rot: "rot" };
function srcTimeOf(c){ const i = P.clips.indexOf(c), st = i < 0 ? 0 : clipStarts(P)[i]; return clamp(c.in + ((player?.T ?? 0) - st), c.in, c.out); }
const kfNear = (list, t) => (list || []).findIndex(k => Math.abs(k.t - t) < 0.021);
function kfPut(c, prop, patch){                                 // grava (ou atualiza) o keyframe da propriedade no cursor
  const f = frameOf(c, fmt), t = r3(srcTimeOf(c)), list = ((f.kf ||= {})[prop] ||= []);
  let i = kfNear(list, t);
  if (i < 0){ const cur = kfAt(list, t, KF_PROPS[prop]) || (prop === "pos" ? { x: f.x, y: f.y } : { v: prop === "zoom" ? (f.zoom || 1) : (f.rot || 0) }); const k = { t }; for (const key of KF_PROPS[prop]) k[key] = cur[key]; const prev = [...list].reverse().find(q => q.t < t); if (prev?.e) k.e = Array.isArray(prev.e) ? [...prev.e] : prev.e; list.push(k); list.sort((a, b) => a.t - b.t); i = list.indexOf(k); }
  Object.assign(list[i], patch); kfDirty(); return i;
}
let kfRaf = 0;
function kfDirty(){ if (kfRaf) return; kfRaf = requestAnimationFrame(() => { kfRaf = 0; if (built && !kfDrag) renderTimeline(); }); }   // keyframe criado ou alterado: a faixa Keyframes atualiza sozinha
const F = c => {
  const f = frameOf(c, fmt);
  return new Proxy(f, {
    get(o, k){ const p = KF_OF[k]; if (p && o.kf?.[p]?.length){ const v = kfAt(o.kf[p], srcTimeOf(c), KF_PROPS[p]); return p === "pos" ? v[k] : v.v; } return k === "rot" ? (o.rot || 0) : o[k]; },
    set(o, k, v){ const p = KF_OF[k]; if (p && o.kf?.[p]?.length) kfPut(c, p, p === "pos" ? { [k]: v } : { v }); else o[k] = v; return true; },
  });
};
/* objeto de posição a alterar numa sobreposição, conforme o escopo */
function relEdit(o){
  relOf(o);
  // mídias, rodapé e lettering: cada formato tem o seu tamanho e posição (nunca sincroniza entre formatos)
  o.custom = o.custom || {}; if (!o.custom[fmt]) o.custom[fmt] = { ...o.rel };
  return o.custom[fmt];
}
const IN_ARTIFACT = !!(window.claude && typeof window.claude.use === "function") || /(^|\.)(claudeusercontent\.com|claude\.ai)$/.test(location.hostname);
const PAGES_URL = "https://rafaelrriva.github.io/CorteCut/";
let tool = "select";              // "select" | "razor" (V / C, como no Premiere)
let snapOn = true; try { snapOn = localStorage.getItem("gerador-cortes-snap") !== "0"; } catch (e) {}

const $ = id => document.getElementById(id);
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = v => Math.round(v * 1000) / 1000;
function setStatus(el, msg, cls = ""){ el.textContent = msg; el.className = "status " + cls; }

/* ================= áreas (abas do topo) e popups ================= */
let view = 2;
function setView(n){
  view = n;
  [2, 4, 5].forEach(i => $("step" + i).hidden = i !== n);
  document.querySelectorAll("#tabs .tab").forEach(b => { if (+b.dataset.view === n) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  if (n !== 2) player.pause();
  if (n === 2) requestAnimationFrame(() => { renderTimeline(); player.invalidate(); });
  syncWelcome();
}
/* compatibilidade: 1 = popup de importação, 3 = popup de exportação */
function goStep(n){ if (n === 1) return openImport(); if (n === 3) return openExport(); setView(n === 4 || n === 5 ? n : 2); }
$("tabs").addEventListener("click", e => {
  const b = e.target.closest(".tab"); if (!b) return;
  if (b.id === "projNew"){ newProject(); return; }
  const n = +b.dataset.view;
  if (n === 4) openFooter(); else if (n === 5) openLetteringGen(); else setView(2);
});
const anyModal = () => !!document.querySelector(".modal:not([hidden])");
function openModal(id){ $(id).hidden = false; player.pause(); }
function closeModal(id){ $(id).hidden = true; }
document.addEventListener("click", e => {
  const x = e.target.closest("[data-close]"); if (x){ closeModal(x.closest(".modal").id); return; }
  if (e.target.classList?.contains("modal") && e.target.id !== "saveDlg" && !(e.target.id === "importDlg" && importBusy)) closeModal(e.target.id);
});
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  const m = [...document.querySelectorAll(".modal:not([hidden])")].pop(); if (!m) return;
  if (m.id === "importDlg" && importBusy) return;
  e.preventDefault(); closeModal(m.id);
});
let importBusy = false;
function openImport(){
  openModal("importDlg"); refreshCuts();
  if (!db.loaded) loadDB().catch(() => {});
  setTimeout(() => (P.source ? $("cutText") : $("drop")).focus(), 30);
}
$("railImport").addEventListener("click", openImport);
$("bigAdd").addEventListener("click", () => $("fileSource").click());
/* tela inicial: aparece na aba Edit enquanto não há projeto aberto */
function syncWelcome(){
  const w = $("emptyState"), show = !built && view === 2;
  w.hidden = !show; document.body.classList.toggle("at-welcome", show);   // na tela inicial a barra de cima some
  if (show) renderRecent();
}
{ const top = document.querySelector("header.top"), put = () => document.documentElement.style.setProperty("--top-h", Math.round(top.getBoundingClientRect().height + 2) + "px"); put(); new ResizeObserver(put).observe(top); }
function setBuilt(v){
  built = v; syncOffline();
  syncWelcome(); $("openExport").disabled = !v; $("projSave").disabled = !v; $("insp").hidden = !v;
}

/* ================= projeto sem vídeo principal: fundo preto, só camadas e áudio ================= */
function startBlank(){
  if (built) return;
  P.blank = true; P.blankDur = 10; projId = uid();
  if (!$("projName").value.trim()) $("projName").value = "Project without video";
  normalize(); setBuilt(true); sel = null; hist = []; fut = []; commit();
  closeModal("importDlg"); setView(2);
  requestAnimationFrame(() => { fitZoom(); player.seek(0); renderInspector(); });
  log("info", "projeto sem vídeo principal");
}
/* qualquer "adicionar" sem projeto aberto começa um projeto sem vídeo principal */
function ensureProject(){ if (!built){ startBlank(); toast("Project without a main video: black background. The green icon adds the video later.", "ok"); } return true; }
$("blankStart").addEventListener("click", e => { e.stopPropagation(); startBlank(); });

/* ================= conversor: vídeo principal muito grande ================= */
let convMin = 700e6;               // acima disto o app oferece otimizar o vídeo antes de editar
let convFile = null, convProbe = null, convAbort = null;
const fmtBig = b => b >= 1e9 ? (b / 1e9).toFixed(b >= 1e10 ? 0 : 1) + " GB" : Math.max(1, Math.round(b / 1e6)) + " MB";
const fmtDur = s => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : s >= 90 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`;
function convEstimate(){
  if (!convProbe?.ok){ $("convEst").textContent = ""; return null; }
  const sz = outSize(convProbe.w, convProbe.h, +$("convRes").value), fps = Math.min(30, Math.max(1, Math.round(convProbe.fps)));
  const bitrate = Math.round(sz.w * sz.h * fps * +$("convQ").value), bytes = convProbe.duration * (bitrate + 160000) / 8;
  $("convEst").textContent = `Output: ${sz.w}×${sz.h} at ${fps} fps, about ${fmtBig(bytes)} (the original is ${fmtBig(convFile.size)}).` + (sz.w >= convProbe.w && bytes > convFile.size * 0.8 ? " The gain is small with this option: pick a lower resolution or quality." : "");
  return { short: +$("convRes").value, bitrate };
}
async function openConverter(file){
  convFile = file; convProbe = null; convAbort = null;
  $("convInfo").textContent = `${file.name} is ${fmtBig(file.size)}. Files this size make editing heavy. The converter creates a smaller copy just for editing; the original is kept and, when exporting, you choose which one to use.`;
  $("convEst").textContent = "Reading the video…"; $("convProg").style.width = "0"; setStatus($("convStatus"), "");
  $("convGo").hidden = false; $("convGo").disabled = true; $("convSkip").hidden = false; $("convSkip").disabled = false; $("convCancel").hidden = true; $("convRes").disabled = $("convQ").disabled = false;
  openModal("convDlg");
  const pr = await probeVideo(file); if (convFile !== file) return;
  convProbe = pr;
  if (!pr.ok){ $("convEst").textContent = ""; setStatus($("convStatus"), pr.reason + " You can use the original anyway.", "warn"); return; }
  $("convInfo").textContent += ` Video: ${pr.w}×${pr.h}, ${fmtDur(pr.duration)}.`;
  for (const op of $("convRes").options) op.disabled = +op.value > Math.min(pr.w, pr.h) && +op.value !== 540;
  if ($("convRes").selectedOptions[0].disabled) $("convRes").value = "540";
  $("convGo").disabled = false; convEstimate();
}
$("convRes").addEventListener("change", convEstimate); $("convQ").addEventListener("change", convEstimate);
function convUseOriginal(){ const f = convFile; convAbort?.abort(); convFile = null; closeModal("convDlg"); if (f) loadSource(f, { skipConv: true }); }
$("convSkip").addEventListener("click", convUseOriginal);
$("convX").addEventListener("click", () => { convAbort?.abort(); convFile = null; closeModal("convDlg"); });
$("convCancel").addEventListener("click", () => convAbort?.abort());
$("convGo").addEventListener("click", async () => {
  const file = convFile, o = convEstimate(); if (!file || !o) return;
  convAbort = new AbortController();
  $("convGo").hidden = true; $("convSkip").disabled = true; $("convCancel").hidden = false; $("convRes").disabled = $("convQ").disabled = true;
  setStatus($("convStatus"), "Starting…"); log("info", `conversor: ${file.name} · ${fmtBig(file.size)} → ${o.short}p · ${(o.bitrate / 1e6).toFixed(1)} Mbps`);
  try {
    const r = await convertVideo(file, { ...o, probe: convProbe, signal: convAbort.signal, onProgress: (f, txt, i) => {
      $("convProg").style.width = (f * 100).toFixed(1) + "%";
      setStatus($("convStatus"), `${Math.round(f * 100)}% · ${i.left != null ? "about " + fmtDur(i.left) + " left" : "estimating the time…"} · ${i.speed.toFixed(1)}× the video speed`);
    } });
    log("ok", `conversor: pronto em ${r.seconds.toFixed(1)}s · ${fmtBig(r.file.size)} · ${r.w}×${r.h} · som ${r.audio} · ${r.onDisk ? "no disco" : "na memória"}`);
    if (convFile !== file) return;
    convFile = null; closeModal("convDlg");
    loadSource(r.file, { skipConv: true, orig: file }); if ($("importDlg").hidden) openImport();
    if (r.lostAudio) toast("Heads up: this browser couldn't convert the audio of this video; the optimized file has no sound. Use Chrome or Edge, or edit with the original.", "warn");
    else toast(`Video optimized: ${fmtBig(file.size)} → ${fmtBig(r.file.size)}. On export you choose between it and the original.`, "ok");
  } catch (err){
    if (err?.name === "AbortError"){ setStatus($("convStatus"), "Conversion cancelled."); }
    else { log("erro", "conversor:", err); setStatus($("convStatus"), "The conversion failed: " + (err?.message || err) + " You can try again or use the original.", "err"); }
    $("convGo").hidden = false; $("convSkip").disabled = false; $("convCancel").hidden = true; $("convRes").disabled = $("convQ").disabled = false; $("convProg").style.width = "0";
  }
});
$("convDl").addEventListener("click", async () => { if (!P.source?.orig || !P.source.file) return; try { await deliverFile(P.source.file, P.source.name); } catch (err){ if (err?.code !== "declined") toast("Couldn't download: " + (err?.message || err?.code || err), "warn"); } });

/* ================= etapa 1: vídeo + cortes ================= */
const srcVideo = $("srcVideo");
const CUT_KEY = "gerador-cortes-lista";
try { $("cutText").value = localStorage.getItem(CUT_KEY) || ""; } catch (e) {}

function loadSource(file, o = {}){
  if (file && /\.(zip|json)$/i.test(file.name)) return openProject(file);
  if (!file || !(file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name))){ setStatus($("s1Status"), "This file doesn't look like a video.", "warn"); return; }
  const relink = !!(built && P.source?.offline && !pendingProject), old = P.source;
  // vídeo muito grande: oferece o conversor antes de abrir (religar um projeto salvo não passa por aqui)
  if (!o.skipConv && !relink && !pendingProject && file.size > convMin){ openConverter(file); return; }
  if (P.source?.orig?.url) URL.revokeObjectURL(P.source.orig.url);
  if (P.source?.url) URL.revokeObjectURL(P.source.url);
  const url = URL.createObjectURL(file);
  srcVideo.src = url;
  setStatus($("s1Status"), "Opening the video…");
  srcVideo.onloadedmetadata = () => {
    P.source = { file, url, name: file.name, duration: srcVideo.duration, w: srcVideo.videoWidth, h: srcVideo.videoHeight };
    if (o.orig) P.source.orig = { file: o.orig, name: o.orig.name, size: o.orig.size };   // edição no convertido; o original fica guardado para o export
    $("convDl").hidden = !o.orig;
    $("drop").hidden = true; $("srcBox").hidden = false;
    const mb = (file.size / 1e6).toFixed(file.size > 1e8 ? 0 : 1);
    $("srcInfo").textContent = `${file.name} · ${fmtTime(P.source.duration)} · ${P.source.w}×${P.source.h} · ${mb} MB` + (o.orig ? ` · optimized from ${o.orig.name} (${fmtBig(o.orig.size)})` : "");
    player.setSource(url);
    if (relink){
      if (old.name !== file.name || (old.size && old.size !== file.size)) toast(`Heads up: the chosen video (${file.name}) is not the project's video (${old.name}). The timings may not match.`, "warn");
      else toast("Original video back online.", "ok");
      putTranscripts(file, getTranscripts({ name: old.name, size: old.size || 0, lastModified: old.lastModified || 0 }));
      normalize(); syncOffline(); renderTimeline(true); renderInspector(); player.seek(player.T); scheduleAutosave();
    }
    else if (!pendingProject) $("projName").value = (o.orig || file).name.replace(/\.[^.]+$/, "") + " cut";   // nome do projeto: "arquivo corte"
    log("ok", `vídeo aberto: ${file.name} · ${P.source.w}×${P.source.h} · ${P.source.duration.toFixed(2)}s · ${file.type || "tipo?"}`);
    setStatus($("s1Status"), "");
    refreshCuts();
    // áudio em segundo plano: forma de onda na timeline e mixagem na exportação
    mainPeaks = null;
    if (pendingProject){ const pj = pendingProject; pendingProject = null; setTimeout(() => applyProject(pj, file), 0); }
    mainBufPromise = openMainAudio(file).then(a => {
      if (!a){ log("aviso", "o vídeo não tem áudio legível"); return null; }
      log("ok", `áudio: ${a.kind === "full" ? "arquivo inteiro" : "leitura por trechos (" + a.kind + ")"} · ${a.duration.toFixed(1)}s`);
      mainPeaks = new Float32Array(Math.ceil(a.duration * 100) + 1); peaksDone = [];
      schedulePeaks();
      return a;
    }).catch(err => { console.warn(err); setStatus($("s1Status"), "Couldn't read this video's audio in the browser: the export will only have the music. (" + (err.message || err) + ")", "warn"); return null; });
  };
  srcVideo.onerror = () => log("erro", "o <video> não abriu o arquivo", srcVideo.error?.message || srcVideo.error?.code) || setStatus($("s1Status"), "The browser couldn't open this video. Try MP4 (H.264).", "err");
}
/* vídeo escolhido (botão central, popup ou arrastado): abre o popup de importação */
function takeSource(file){
  if (!file) return;
  if (/\.(zip|json)$/i.test(file.name)) return openProject(file);
  const relink = built && P.source?.offline;
  loadSource(file); if ($("importDlg").hidden && !relink) openImport();
}
$("fileSource").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; takeSource(f); });
for (const el of [$("drop"), $("srcBox")]){
  el.addEventListener("dragover", e => { e.preventDefault(); $("drop").classList.add("over"); });
  el.addEventListener("dragleave", () => $("drop").classList.remove("over"));
  el.addEventListener("drop", e => { e.preventDefault(); $("drop").classList.remove("over"); takeSource(e.dataTransfer.files[0]); });
}
$("drop").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); $("fileSource").click(); } });

let parsed = { cuts: [], problems: [] };
function refreshCuts(){
  const text = $("cutText").value;
  try { localStorage.setItem(CUT_KEY, text); } catch (e) {}
  parsed = parseCuts(text, { duration: P.source?.duration ?? Infinity });
  const box = $("cutTable");
  if (!parsed.cuts.length && !parsed.problems.length){
    box.innerHTML = text.trim() ? `<div class="empty">No timecodes found in the text. Use something like 00:12–00:32.</div>` : "";
  } else {
    box.innerHTML = parsed.cuts.map((c, i) => `
      <div class="cut ${c.ok ? "" : "bad"} ${i === logSel ? "on" : ""}" data-cut="${i}">
        <span class="n" draggable="true" data-draghandle="${i}" title="Drag to change the order of the cuts on the timeline"><i class="grip" aria-hidden="true"></i>${i + 1}</span>
        <span class="t">${fmtTime(c.start, 1)} → ${fmtTime(c.end, 1)}</span>
        <span class="d">${c.end > c.start ? (c.end - c.start).toFixed(1) + "s" : "—"}</span>
        <span class="l pick" title="${esc(c.label)}"><input type="text" data-cl="${i}" value="${esc(cutLet[i] ? entryName(cutLet[i]) : "")}" placeholder="Speaker lettering (search the library)" autocomplete="off" spellcheck="false" aria-label="Speaker lettering for cut ${i + 1}" ${c.ok ? "" : "disabled"}></span>
        <button class="seg" data-prev="${i}" ${c.ok && P.source ? "" : "disabled"} aria-label="Watch cut ${i + 1}">▶</button>
        <button class="seg" data-delcut="${i}" aria-label="Delete cut ${i + 1}" title="Delete this cut">×</button>
        ${c.issues.length ? `<span class="iss">Linha ${c.line}: ${esc(c.issues.join(", "))}</span>` : ""}
      </div>`).join("") + parsed.problems.map(p => `<div class="empty">Linha ${p.line}: ${esc(p.msg)}</div>`).join("");
  }
  if (logSel != null && !parsed.cuts[logSel]) logSel = null;
  logRender(); gapCutsChanged();
  const okCount = parsed.cuts.filter(c => c.ok).length;
  $("build").disabled = !P.source;                           // sempre ligado com um vídeo: sem cortes válidos, usa o vídeo todo
  const nTxt = okCount ? `${okCount} cut${okCount === 1 ? "" : "s"}` : "whole video";
  $("build").textContent = built && P.clips.length ? `Atualizar a timeline (${nTxt}) →` : `Import to timeline (${nTxt}) →`;
  if (P.source && okCount){
    const total = parsed.cuts.filter(c => c.ok).reduce((a, c) => a + Math.min(c.end, P.source.duration) - c.start, 0);
    setStatus($("s1Status"), `Reel length: ${fmtTime(total, 1)}${total > 90 ? " (Reels accepts up to 3 min, but short videos perform better)" : ""}`);
  }
}
$("cutText").addEventListener("input", refreshCuts);
/* ---------- lettering do speaker por corte: cada corte tem um campo de busca no banco; vazio = sem lettering ---------- */
const cutLet = {};                 // número do corte na lista → entrada do banco escolhida
const spkPop = document.createElement("div"); spkPop.className = "picklist"; spkPop.hidden = true;
let spkFor = null;                 // campo que está com a lista aberta
function renderSpkList(){
  if (!spkFor) return;
  const res = searchDB(spkFor.value).slice(0, 30);
  spkPop.innerHTML = res.length ? res.map(e => `<button type="button" data-addspk="${esc(e.id)}"><b>${esc(entryName(e))}${e.local ? '<span class="tag">this browser only</span>' : ""}</b><span>${esc(String(e.L?.desc || "").split("\n")[0])}${e.L?.crmNum ? " · CRM " + esc(e.L.crmUF || "") + " " + esc(e.L.crmNum) : ""}</span></button>`).join("")
    : `<div class="none">${db.loaded ? (db.items.length ? "No lettering with that name." : "The library is still empty. Create letterings in the Lettering tab and click Save to library.") : "Loading the library…"}</div>`;
  // a lista de cortes rola: a busca abre por cima de tudo, presa ao campo
  document.body.appendChild(spkPop); spkPop.hidden = false;
  const r = spkFor.getBoundingClientRect(), w = Math.min(420, innerWidth - 16), below = innerHeight - r.bottom > 240 || r.top < 240;
  Object.assign(spkPop.style, { position: "fixed", zIndex: 400, width: w + "px", left: clamp(r.right - w, 8, innerWidth - w - 8) + "px", right: "auto", maxHeight: "230px", overflowY: "auto",
    top: below ? (r.bottom + 4) + "px" : "auto", bottom: below ? "auto" : (innerHeight - r.top + 4) + "px" });
}
$("cutTable").addEventListener("focusin", e => { const inp = e.target.closest("[data-cl]"); if (!inp) return; spkFor = inp; inp.select(); renderSpkList(); if (!db.loaded) loadDB().then(renderSpkList).catch(() => {}); });
$("cutTable").addEventListener("input", e => { const inp = e.target.closest("[data-cl]"); if (!inp) return; spkFor = inp; if (!inp.value.trim()) delete cutLet[+inp.dataset.cl]; renderSpkList(); });
$("cutTable").addEventListener("focusout", e => { const inp = e.target.closest("[data-cl]"); if (!inp) return;
  setTimeout(() => { if (spkFor === inp){ spkPop.hidden = true; spkFor = null; } const en = cutLet[+inp.dataset.cl]; inp.value = en ? entryName(en) : ""; }, 180); });   // texto solto, sem escolher da lista, não adiciona nada
spkPop.addEventListener("mousedown", e => e.preventDefault());
$("cutTable").addEventListener("scroll", () => { if (!spkPop.hidden && spkFor) spkFor.blur(); }, { passive: true });
spkPop.addEventListener("click", e => {
  const b = e.target.closest("[data-addspk]"); if (!b || !spkFor) return;
  const en = db.items.find(x => x.id === b.dataset.addspk); if (!en) return;
  cutLet[+spkFor.dataset.cl] = en; spkFor.value = entryName(en); spkPop.hidden = true; spkFor.blur();
});
/* coloca na timeline o lettering escolhido em cada corte, logo no começo dele */
function placeSpeakers(cuts){
  P.overlays = P.overlays.filter(o => !o.speaker);
  const starts = clipStarts(P), total = clipsDuration(P); let n = 0;
  P.clips.forEach((c, i) => {
    const sp = cuts[i]; if (!sp) return;
    const T = r3(starts[i] + Math.min(0.4, (c.out - c.in) / 4)), dur = r3(Math.max(MIN_CLIP, Math.min(5, total - T)));
    P.overlays.push({ id: uid(), kind: "lettering", speaker: sp.id, start: T, dur, track: 0, rel: { rx: 0, ry: 0, rs: 1 }, L: { ...L_DEFAULTS, ...sp.L, exitOn: sp.L?.exitOn ?? true } });
    n++;
  });
  return n;
}
/* ================= decupagem: marcar entrada e saída dos cortes no vídeo =================
   A lista de cortes (texto) é a fonte: cada marcação reescreve a linha do corte no texto, e editar o texto muda as marcas.
   Sem corte selecionado: I guarda a entrada e O fecha o corte (entra uma linha nova na lista).
   Com um corte selecionado (clique na linha ou no bloco): I e O ajustam a entrada e a saída dele. */
let logSel = null, logIn = null, logDrag = null;
const logTC = t => { t = Math.max(0, Math.round(t * 10) / 10); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = (t % 60).toFixed(1).padStart(4, "0"), p2 = n => String(n).padStart(2, "0"); return (h ? h + ":" + p2(m) : p2(m)) + ":" + sec; };
const logDur = () => P.source?.duration || srcVideo.duration || 0;
function logWrite(lines){ $("cutText").value = lines.join("\n"); refreshCuts(); }
/* a lista está em ordem de tempo? (se a pessoa arrastou um corte para fora de ordem, a ordem dela é respeitada) */
const logSorted = () => parsed.cuts.every((c, i, a) => !i || a[i - 1].start <= c.start + 1e-6);
/* Reordena os cortes: order = índices antigos na ordem nova. As linhas de corte trocam de lugar entre si (o resto do texto fica),
   os números "N." ficam sempre em sequência e os letterings escolhidos e a seleção acompanham os cortes. */
function logReorder(order){
  const lines = $("cutText").value.split("\n"), slots = parsed.cuts.map(c => c.line - 1), src = order.map(i => lines[parsed.cuts[i].line - 1]);
  slots.forEach((ln, k) => { lines[ln] = /^\s*\d+[.)]/.test(src[k]) ? src[k].replace(/^(\s*)\d+([.)])/, (m, sp, pt) => sp + (k + 1) + pt) : src[k]; });
  const lets = order.map(i => cutLet[i]); for (const k in cutLet) delete cutLet[k]; lets.forEach((v, k) => { if (v) cutLet[k] = v; });
  if (logSel != null) logSel = order.indexOf(logSel);
  logWrite(lines);
}
/* volta para a ordem de tempo (usado depois de marcar ou ajustar, quando a lista já estava em ordem) */
function logSortByTime(){
  const order = parsed.cuts.map((c, i) => i).sort((a, b) => parsed.cuts[a].start - parsed.cuts[b].start || a - b);
  if (order.some((v, i) => v !== i)) logReorder(order); else logReorder(order);   // mesmo em ordem, renumera
}
function logLine(n, start, end, label){ return `${n}. ${logTC(start)}–${logTC(end)}${label ? " — " + label : ""}`; }
function logSetCut(i, start, end, sort = true){
  const c = parsed.cuts[i]; if (!c) return;
  const was = logSorted();
  const lines = $("cutText").value.split("\n"); lines[c.line - 1] = logLine(i + 1, start, end, c.label); logWrite(lines);
  if (sort && was && !logSorted()) logSortByTime();
}
function logAddCut(start, end){
  const lines = $("cutText").value.replace(/\s+$/, "").split("\n").filter((l, i, a) => l.trim() || a.length > 1);
  if (lines.length === 1 && !lines[0].trim()) lines.length = 0;
  const was = logSorted();
  lines.push(logLine(parsed.cuts.length + 1, start, end, "")); logWrite(lines);
  if (was) logSortByTime();                                     // lista em ordem de tempo: o corte novo entra no lugar dele e tudo é renumerado
}
function logDelCut(i){
  const c = parsed.cuts[i]; if (!c) return;
  const lines = $("cutText").value.split("\n"); lines.splice(c.line - 1, 1);
  for (let k = i; k < parsed.cuts.length; k++) cutLet[k] = cutLet[k + 1];        // os letterings escolhidos acompanham os cortes seguintes
  if (logSel === i) logSel = null; else if (logSel > i) logSel--;
  logWrite(lines);
  logReorder(parsed.cuts.map((c, k) => k));                     // renumera as linhas "N." em sequência
}
function logMark(which, adjust = false){
  if (!P.source) return;
  const t = Math.min(logDur(), Math.max(0, srcVideo.currentTime)), c = logSel != null ? parsed.cuts[logSel] : null;
  // Entrada (I) sempre começa um corte novo, mesmo com outro selecionado. Shift+I ajusta a entrada do corte selecionado.
  if (which === "in" && c && adjust){ if (t >= c.end - MIN_CLIP){ logSay("The In must be before the Out of this cut.", true); return; } logSetCut(logSel, t, c.end); return; }
  if (which === "in"){ logIn = t; if (logSel != null) logSelect(null, false); else logRender(); return; }
  // Saída (O): fecha o corte novo se há uma entrada marcada; senão, ajusta a saída do corte selecionado
  if (logIn == null && c){ if (t <= c.start + MIN_CLIP){ logSay("The Out must be after the In of this cut.", true); return; } logSetCut(logSel, c.start, t); return; }
  if (logIn == null){ logSay("Mark the In (I) first, then the Out (O).", true); return; }
  if (t <= logIn + MIN_CLIP){ logSay("The Out must be after the In.", true); return; }
  const a = logIn; logIn = null; logAddCut(a, t);
  $("cutTable").lastElementChild?.scrollIntoView({ block: "nearest" });
}
let logWarnT = 0;
function logSay(msg, warn){ const el = $("logMsg"); el.textContent = msg; el.classList.toggle("warn", !!warn); clearTimeout(logWarnT); if (warn) logWarnT = setTimeout(logRender, 2600); }
function logSelect(i, seek = true){
  logSel = i; if (i != null) logIn = null;
  const c = i != null ? parsed.cuts[i] : null; if (c && seek && P.source){ stopAt = null; srcVideo.currentTime = c.start; }
  document.querySelectorAll("#cutTable .cut").forEach(el => el.classList.toggle("on", +el.dataset.cut === logSel));
  logRender();
}
/* blocos dos cortes na faixa do vídeo, marca de entrada e mensagem de estado */
function logRender(){
  const d = logDur(), box = $("logCuts"); if (!box) return;
  $("logBar").hidden = !P.source;
  box.innerHTML = d ? parsed.cuts.map((c, i) => c.ok ? `<div class="blk ${i === logSel ? "on" : ""}" data-blk="${i}" style="left:${(c.start / d * 100).toFixed(3)}%;width:${(Math.max(0, Math.min(c.end, d) - c.start) / d * 100).toFixed(3)}%" title="Cut ${i + 1}: ${logTC(c.start)} – ${logTC(c.end)}"><i class="e l"></i><b>${i + 1}</b><i class="e r"></i></div>` : "").join("") : "";
  const im = $("logInMark"); im.hidden = logIn == null || !d; if (!im.hidden) im.style.left = (logIn / d * 100) + "%";
  const c = logSel != null ? parsed.cuts[logSel] : null;
  $("logIn").setAttribute("aria-pressed", String(!c && logIn != null));
  const el = $("logMsg"); el.classList.remove("warn");
  el.textContent = c ? `Cut ${logSel + 1} selected: O adjusts the Out, Shift+I adjusts the In, and the block edges can be dragged. I starts a new cut.`
    : logIn != null ? `In at ${logTC(logIn)}. Go to the end of the part and mark the Out (O).`
    : "Play the video and mark the In (I) and Out (O) of each cut.";
}
function logTick(){
  if (!$("importDlg").hidden && P.source){
    const d = logDur(), t = srcVideo.currentTime || 0;
    $("logHead").style.left = (d ? t / d * 100 : 0) + "%"; $("logTc").textContent = logTC(t) + " / " + logTC(d);
    $("logPlay").textContent = srcVideo.paused ? "▶" : "❚❚";
    gapTick(t);
    $("logStrip").setAttribute("aria-valuemax", d.toFixed(1)); $("logStrip").setAttribute("aria-valuenow", t.toFixed(1));
  }
  requestAnimationFrame(logTick);
}
requestAnimationFrame(logTick);
const logSeek = t => { stopAt = null; srcVideo.currentTime = Math.min(logDur(), Math.max(0, t)); };
const logToggle = () => { if (!P.source) return; stopAt = null; srcVideo.paused ? srcVideo.play().catch(() => {}) : srcVideo.pause(); };
const logStep = dt => { srcVideo.pause(); logSeek(srcVideo.currentTime + dt); };
srcVideo.addEventListener("click", logToggle);
$("logPlay").addEventListener("click", logToggle);
$("logBack").addEventListener("click", () => logStep(-1)); $("logFwd").addEventListener("click", () => logStep(1));
$("logPrevF").addEventListener("click", () => logStep(-1 / 30)); $("logNextF").addEventListener("click", () => logStep(1 / 30));
$("logRate").addEventListener("change", e => { srcVideo.playbackRate = +e.target.value; });
$("logIn").addEventListener("click", e => logMark("in", e.shiftKey)); $("logOut").addEventListener("click", () => logMark("out"));
/* faixa: clicar ou arrastar percorre o vídeo; arrastar a borda de um bloco ajusta a entrada ou a saída do corte */
const logStrip = $("logStrip");
const logAt = e => { const r = logStrip.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * logDur(); };
logStrip.addEventListener("pointerdown", e => {
  if (!P.source) return;
  const blk = e.target.closest("[data-blk]"), edge = e.target.closest(".e");
  if (blk && edge){ const i = +blk.dataset.blk; logSelect(i, false); logDrag = { i, side: edge.classList.contains("l") ? "l" : "r", sorted: logSorted() }; }
  else { if (blk) logSelect(+blk.dataset.blk, false); logDrag = { scrub: true }; srcVideo.pause(); logSeek(logAt(e)); }
  logStrip.setPointerCapture(e.pointerId); e.preventDefault();
});
logStrip.addEventListener("pointermove", e => {
  if (!logDrag) return;
  const t = logAt(e);
  if (logDrag.scrub){ logSeek(t); return; }
  const c = parsed.cuts[logDrag.i]; if (!c) return;
  if (logDrag.side === "l"){ const s0 = Math.min(t, c.end - MIN_CLIP); logSetCut(logDrag.i, s0, c.end, false); srcVideo.currentTime = s0; }
  else { const e1 = Math.max(t, c.start + MIN_CLIP); logSetCut(logDrag.i, c.start, e1, false); srcVideo.currentTime = e1; }
});
for (const ev of ["pointerup", "pointercancel"]) logStrip.addEventListener(ev, () => { const d = logDrag; logDrag = null; if (d && !d.scrub && d.sorted && !logSorted()) logSortByTime(); });
/* lista: arrastar pelo número muda a ordem dos cortes (a timeline segue a ordem da lista) */
let rowDrag = null;
const cutTable = $("cutTable");
cutTable.addEventListener("dragstart", e => { const h = e.target.closest("[data-draghandle]"); if (!h){ e.preventDefault(); return; } rowDrag = +h.dataset.draghandle; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-cut", String(rowDrag)); const row = h.closest(".cut"); row.classList.add("dragging"); try { e.dataTransfer.setDragImage(row, 20, 20); } catch (x) {} });
const rowMark = (row, pos) => { cutTable.querySelectorAll(".dropa, .dropb").forEach(x => x.classList.remove("dropa", "dropb")); if (row) row.classList.add(pos); };
cutTable.addEventListener("dragover", e => {
  if (rowDrag == null) return; const row = e.target.closest("[data-cut]"); if (!row) return;
  e.preventDefault(); e.dataTransfer.dropEffect = "move";
  const r = row.getBoundingClientRect(); rowMark(row, e.clientY < r.top + r.height / 2 ? "dropa" : "dropb");
});
cutTable.addEventListener("drop", e => {
  if (rowDrag == null) return; e.preventDefault();
  const row = e.target.closest("[data-cut]"), from = rowDrag; rowDrag = null; rowMark(null); if (!row) return;
  const r = row.getBoundingClientRect(); let to = +row.dataset.cut + (e.clientY < r.top + r.height / 2 ? 0 : 1);
  const order = parsed.cuts.map((c, i) => i); order.splice(from, 1); order.splice(to > from ? to - 1 : to, 0, from);
  if (order.some((v, i) => v !== i)) logReorder(order);
});
cutTable.addEventListener("dragend", () => { rowDrag = null; rowMark(null); cutTable.querySelectorAll(".dragging").forEach(x => x.classList.remove("dragging")); });
/* lista: clicar na linha seleciona o corte (e leva o vídeo ao começo dele); × apaga */
$("cutTable").addEventListener("click", e => {
  const del = e.target.closest("[data-delcut]"); if (del){ logDelCut(+del.dataset.delcut); return; }
  if (e.target.closest("input, button, .picklist")) return;
  const row = e.target.closest("[data-cut]"); if (!row) return;
  const i = +row.dataset.cut; logSelect(logSel === i ? null : i);
});
/* atalhos da janela de importar (fora dos campos de texto) */
document.addEventListener("keydown", e => {
  if ($("importDlg").hidden || !P.source || importBusy || !$("convDlg").hidden) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  // + e −: zoom no gráfico de volume (valem também com o foco numa caixa de seleção ou num botão)
  if (!$("gapBox").hidden && ["+", "=", "add", "-", "_", "subtract"].includes(k) && !e.target.closest("input:not([type=checkbox]), textarea, select, [contenteditable]")){ gapZoom(k === "+" || k === "=" || k === "add" ? 1.6 : 1 / 1.6); e.preventDefault(); return; }
  if (e.target.closest("input, textarea, select, [contenteditable]")) return;
  if (k === "i") logMark("in", e.shiftKey);
  else if (k === "o") logMark("out");
  else if (k === " " || k === "k"){ if (e.target.closest("button") && k === " ") return; logToggle(); }
  else if (k === "arrowleft") logStep(e.shiftKey ? -1 : -1 / 30);
  else if (k === "arrowright") logStep(e.shiftKey ? 1 : 1 / 30);
  else if (k === "j") logStep(-5);
  else if (k === "l") logStep(5);
  else if ((k === "delete" || k === "backspace") && logSel != null) logDelCut(logSel);
  else if (k === "escape" && (logSel != null || logIn != null)){ logSel = null; logIn = null; refreshCuts(); e.stopImmediatePropagation(); }
  else return;
  e.preventDefault();
}, true);
let stopAt = null;
$("cutTable").addEventListener("click", e => {
  const b = e.target.closest("[data-prev]"); if (!b) return;
  const c = parsed.cuts[+b.dataset.prev]; srcVideo.currentTime = c.start; stopAt = c.end; srcVideo.play();
});
srcVideo.addEventListener("timeupdate", () => { if (stopAt != null && srcVideo.currentTime >= stopAt){ srcVideo.pause(); stopAt = null; } });
srcVideo.addEventListener("seeking", () => { if (srcVideo.paused) stopAt = null; });

const newFrame = () => ({ mode: "fill", x: 0.5, y: 0.5, zoom: 1 });
async function build(){
  const S = P.source; if (!S) return;
  if (needSource()) return;
  if (!built) projId = uid();
  let cuts = parsed.cuts.map((c, i) => ({ c, i })).filter(x => x.c.ok && Math.min(x.c.end, S.duration) - x.c.start >= MIN_CLIP);
  if (!cuts.length) cuts = [{ c: { start: 0, end: S.duration, label: "Whole video", ok: true }, i: -1 }];   // lista vazia: o vídeo todo
  P.blank = false;                                            // o projeto passa a ter vídeo principal
  // corte de respiros: cada corte da lista vira os trechos com som (grp = de qual corte da lista cada trecho veio)
  const gapOn = $("gapOn").checked; let gapCut = 0;
  if (gapOn){
    $("build").disabled = true; setStatus($("s1Status"), "Analyzing the audio to cut the breaths…");
    const ok = await gapAnalyze(true); $("build").disabled = false;
    if (!ok){ setStatus($("s1Status"), "Couldn't read this video's audio: the breaths were not cut.", "warn"); }
  }
  const parts = [];
  cuts.forEach(({ c }, g) => {
    const a = r3(c.start), b = r3(Math.min(c.end, S.duration));
    const segs = gapOn && gap.env ? gapSegs(a, b) : [[a, b]];
    for (const [s, e] of segs) parts.push({ g, s, e, label: c.label || "" });
    gapCut += (b - a) - segs.reduce((x, r) => x + r[1] - r[0], 0);
  });
  const grp = parts.map(p => p.g);
  P.clips = parts.map(p => ({ id: uid(), in: p.s, out: p.e, label: p.label, frames: { reels: defaultFrame("reels"), square: defaultFrame("square"), wide: defaultFrame("wide") } }));
  const clipSpk = parts.map((p, k) => k && grp[k - 1] === p.g ? null : cutLet[cuts[p.g].i] || null);   // o lettering do speaker entra no 1º trecho do corte
  if ($("autoZoom").checked){                                  // um zoom por corte da lista, contínuo por cima dos trechos sem respiro
    P.zooms = []; let T = 0;
    cuts.forEach((_, g) => { const d = parts.filter(p => p.g === g).reduce((x, p) => x + p.e - p.s, 0); if (d >= MIN_CLIP) P.zooms.push({ ...newZoom(), id: uid(), start: r3(T), dur: r3(d) }); T += d; });
  }
  importBusy = true;
  log("info", `montando timeline com ${P.clips.length} corte(s)`);
  srcVideo.pause();
  if ($("autoFace").checked){                            // qualquer proporção: algum formato sempre corta o original
    $("build").disabled = true;
    setStatus($("s1Status"), "Looking for the face in each cut… (the first time it downloads the detector, ~15 MB)");
    try {
      const xg = await findFaces(S.url, cuts.map(({ c }) => ({ in: r3(c.start), out: r3(Math.min(c.end, S.duration)) })), (d, t) => setStatus($("s1Status"), `Looking for the face in each cut… ${Math.round(d / t * 100)}%`));
      const xs = grp.map(g => xg[g]);                           // um rosto por corte da lista, repetido nos seus trechos
      log("info", "rostos (centro x por corte):", xg);
      let found = 0;
      xs.forEach((fc, i) => { if (fc){ setFace(P.clips[i], fc); applyFace(P.clips[i]); found++; } });
      setStatus($("s1Status"), `Face found in ${found} of ${P.clips.length} cuts. The others were centered.`, "ok");
    } catch (err){
      console.warn(err);
      setStatus($("s1Status"), "Couldn't use the face detector right now; the cuts were centered. Adjust by dragging the video in the preview.", "warn");
    }
    $("build").disabled = false;
  }
  // sobreposições e trilha que passarem do novo fim são encurtadas
  const total = clipsDuration(P);
  P.overlays = P.overlays.filter(o => o.start < total - MIN_CLIP || ((o.kind === "image" || o.kind === "video") && o.start <= total));
  normalize();
  const nSpk = placeSpeakers(clipSpk);
  for (const m of P.overlays) if (m.kind === "image" || m.kind === "video") liftLetterings(m);
  if (!built) P.capStyle.anim = "pop";            // legendas novas entram com a animação Pop
  setBuilt(true); sel = null; importBusy = false;
  hist = []; fut = []; commit();
  refreshCuts();
  closeModal("importDlg"); setView(2);
  requestAnimationFrame(() => { fitZoom(); player.seek(0); renderInspector(); });
  if (nSpk) toast(`${nSpk} speaker lettering${nSpk > 1 ? "s" : ""} on the timeline.`, "ok");
  if (gapOn && gapCut > 0.05){ toast(`Breaths cut: ${gapCut.toFixed(1)} s shorter, in ${P.clips.length} parts.`, "ok"); log("ok", `respiros: ${gapCut.toFixed(2)}s removidos, ${P.clips.length} trechos (threshold ${gap.thr} dB, pausa ${gap.minPause}s, margem ${gap.pad}s)`); }
  if ($("autoCap").checked) runAutoCaptions();
}
$("build").addEventListener("click", () => build());

/* ---------- corte automático de respiros ----------
   O som dos trechos a importar vira um envelope (volume médio, 100 valores por segundo). Tudo que fica acima do
   threshold é fala e é mantido; silêncio mais longo que a "pausa mínima" é cortado, deixando a "margem" de cada lado. */
const gap = { z: 1, off: 0, thr: -35, minPause: 0.4, pad: 0.1, raw: null, env: null, done: [], file: null, job: 0, busy: false, touched: false, keeps: [], prev: false, pi: 0 };
const GAP_DB = 70;                                            // o gráfico vai de 0 dB (topo) a −70 dB (base)
function gapRanges(){
  const d = P.source?.duration || 0; if (!d) return [];
  const cs = parsed.cuts.filter(c => c.ok && Math.min(c.end, d) - c.start >= MIN_CLIP).map(c => ({ a: r3(c.start), b: r3(Math.min(c.end, d)) }));
  return cs.length ? cs : [{ a: 0, b: d }];
}
/* trechos mantidos de [a, b] (tempo do vídeo original) */
function gapSegs(a, b){
  const env = gap.env; if (!env) return [[a, b]];
  const thr = 10 ** (gap.thr / 20), i0 = Math.round(a * 100), i1 = Math.min(env.length, Math.round(b * 100));
  const runs = []; let s = -1;
  for (let i = i0; i <= i1; i++){ const loud = i < i1 && env[i] >= thr; if (loud && s < 0) s = i; else if (!loud && s >= 0){ if (i - s >= 6) runs.push([s / 100, i / 100]); s = -1; } }   // estalos de menos de 60 ms não contam como fala
  const M = []; for (const r of runs){ const l = M.at(-1); if (l && r[0] - l[1] < gap.minPause) l[1] = r[1]; else M.push([...r]); }
  const out = []; for (const r of M){ const x = Math.max(a, r[0] - gap.pad), y = Math.min(b, r[1] + gap.pad), l = out.at(-1); if (l && x <= l[1] + 0.02) l[1] = Math.max(l[1], y); else out.push([x, y]); }
  if (!out.length) return [[a, b]];                           // nada acima da linha: mantém o corte inteiro em vez de sumir com ele
  if (out[0][0] - a < gap.minPause) out[0][0] = a;
  if (b - out.at(-1)[1] < gap.minPause) out.at(-1)[1] = b;
  const res = out.filter(r => r[1] - r[0] >= MIN_CLIP).map(r => [r3(r[0]), r3(r[1])]);
  return res.length ? res : [[a, b]];
}
async function gapAnalyze(wait){
  if (!P.source) return false;
  if (gap.busy){ if (!wait) return false; while (gap.busy) await new Promise(r => setTimeout(r, 80)); }
  const a = mainBufPromise ? await mainBufPromise : null;
  if (!a){ $("gapMsg").textContent = "Couldn't read this video's audio in the browser."; return false; }
  const n = Math.ceil(a.duration * 100) + 1;
  if (gap.file !== P.source.file || !gap.raw || gap.raw.length !== n){ gap.file = P.source.file; gap.raw = new Float32Array(n); gap.env = new Float32Array(n); gap.done = []; gap.touched = false; }
  const job = ++gap.job, R = gapRanges(), total = R.reduce((x, r) => x + r.b - r.a, 0); let seen = 0, fresh = false;
  gap.busy = true;
  try {
    for (const r of R){
      for (let t = r.a; t < r.b - 1e-3; t += 60){
        const t1 = Math.min(r.b, t + 60);
        if (!gap.done.some(d => d[0] <= t + 1e-3 && d[1] >= t1 - 1e-3)){
          const { buffer, start } = await a.getRange(t, t1);
          if (job !== gap.job || gap.file !== P.source?.file) return false;
          const sr = buffer.sampleRate, step = Math.max(1, Math.round(sr / 100)), ch = []; for (let c = 0; c < buffer.numberOfChannels; c++) ch.push(buffer.getChannelData(c));
          const j0 = Math.round(start * 100), m = Math.floor(buffer.length / step);
          for (let i = 0; i < m && j0 + i < n; i++){
            let sum = 0, cnt = 0; const p = i * step, q = p + step;
            for (const d of ch) for (let j = p; j < q; j += 2){ sum += d[j] * d[j]; cnt++; }
            gap.raw[j0 + i] = Math.sqrt(sum / Math.max(1, cnt));
          }
          for (let i = Math.max(0, j0 - 4), e = Math.min(n, j0 + m + 4); i < e; i++){   // média de ~70 ms: o envelope
            let sum = 0, cnt = 0; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++){ sum += gap.raw[k]; cnt++; }
            gap.env[i] = sum / cnt;
          }
          gap.done.push([t, t1]); fresh = true;
          $("gapMsg").textContent = `Analyzing the audio… ${Math.round((seen + t1 - r.a) / total * 100)}%`;
          gapUpdate();
        }
      }
      seen += r.b - r.a;
    }
  } catch (e){ console.warn("respiros:", e); $("gapMsg").textContent = "Couldn't analyze the audio: " + (e.message || e); return false; }
  finally { if (job === gap.job) gap.busy = false; }
  if (fresh && !gap.touched) gapSuggest();
  $("gapMsg").textContent = ""; gapUpdate();
  return true;
}
/* threshold sugerido: entre o ruído de fundo e o volume da fala */
function gapSuggest(){
  if (!gap.env) return;
  const v = []; for (const r of gapRanges()) for (let i = Math.round(r.a * 100), e = Math.min(gap.env.length, Math.round(r.b * 100)); i < e; i += 2) v.push(20 * Math.log10(Math.max(1e-5, gap.env[i])));
  if (v.length < 20) return; v.sort((x, y) => x - y);
  const floor = Math.max(-60, v[Math.floor(v.length * 0.1)]), speech = v[Math.floor(v.length * 0.9)];
  gap.thr = Math.round(clamp(speech - floor < 8 ? speech - 14 : floor + (speech - floor) * 0.4, -62, -10));
  $("gapThr").value = gap.thr;
}
const gapAxis = () => { const R = gapRanges(); return { R, total: R.reduce((x, r) => x + r.b - r.a, 0) }; };
function gapPosOf(t){ const { R, total } = gapAxis(); let p = 0; for (const r of R){ if (t >= r.a && t <= r.b) return (p + t - r.a) / total; p += r.b - r.a; } return -1; }
/* zoom do gráfico: z = quantas vezes aproximado, off = fração do eixo que fica na borda esquerda */
function gapZoom(f, at){
  const { total } = gapAxis(), zMax = Math.max(1, total / 1.5), z0 = gap.z;       // no máximo, ~1,5 s na largura do gráfico
  const head = gapPosOf(srcVideo.currentTime || 0);
  const c = at ?? (head >= gap.off && head <= gap.off + 1 / z0 ? head : gap.off + 0.5 / z0);   // aproxima em volta do cursor de reprodução, se ele estiver à vista
  const k = (c - gap.off) * z0;                                 // posição do ponto fixo na tela (0..1)
  gap.z = clamp(z0 * f, 1, zMax); gap.off = clamp(c - k / gap.z, 0, 1 - 1 / gap.z);
  $("gapZoomOut").disabled = gap.z <= 1.001; $("gapZoomIn").disabled = gap.z >= zMax - 1e-3;
  gapUpdate();
}
function gapTimeAt(x){ const { R, total } = gapAxis(), f = clamp(gap.off + x / gap.z, 0, 1); let p = f * total; for (const r of R){ if (p <= r.b - r.a) return r.a + p; p -= r.b - r.a; } return R.length ? R.at(-1).b : 0; }
function gapUpdate(){
  if ($("gapBox").hidden) return;
  const { R, total } = gapAxis(); gap.keeps = R.map(r => gapSegs(r.a, r.b));
  gap.z = clamp(gap.z, 1, Math.max(1, total / 1.5)); gap.off = clamp(gap.off, 0, 1 - 1 / gap.z);
  const kept = gap.keeps.flat().reduce((x, r) => x + r[1] - r[0], 0), nSeg = gap.keeps.flat().length;
  $("gapSum").textContent = gap.env && gap.done.length ? `cuts ${Math.max(0, total - kept).toFixed(1)} s · keeps ${fmtTime(kept, 1)} in ${nSeg} part${nSeg === 1 ? "" : "s"}` : "";
  const ln = $("gapLine"); ln.style.top = (-gap.thr / GAP_DB * 100) + "%"; ln.setAttribute("aria-valuenow", gap.thr);
  $("gapThrLbl").textContent = (gap.thr < 0 ? "−" : "") + Math.abs(gap.thr) + " dB";
  if (document.activeElement !== $("gapThr")) $("gapThr").value = gap.thr;
  // gráfico: uma coluna por pixel, altura = volume (dB); verde = fica, apagado = cortado; os cortes da lista ficam lado a lado
  const cv = $("gapCv"), box = $("gapGraph"), w = Math.max(50, box.clientWidth), h = box.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)){ cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  if (!gap.env || !total) return;
  const css = getComputedStyle(document.documentElement), on = css.getPropertyValue("--accent").trim() || "#0ae448", off = "rgba(255,255,255,.2)";
  let p0 = 0;
  R.forEach((r, ri) => {
    const x0 = (p0 / total - gap.off) * gap.z * w, x1 = ((p0 + r.b - r.a) / total - gap.off) * gap.z * w, ks = gap.keeps[ri]; let ki = 0;
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, x1); x++){
      const ta = r.a + Math.max(0, (x - x0)) / (x1 - x0) * (r.b - r.a), tb = r.a + Math.min(x1 - x0, x + 1 - x0) / (x1 - x0) * (r.b - r.a);
      let m = 0; for (let i = Math.floor(ta * 100), e = Math.max(i + 1, Math.ceil(tb * 100)); i < e && i < gap.env.length; i++) if (gap.env[i] > m) m = gap.env[i];
      const db = 20 * Math.log10(Math.max(1e-5, m)), y = clamp(-db / GAP_DB, 0, 1) * h, tm = (ta + tb) / 2;
      while (ki < ks.length - 1 && tm > ks[ki][1]) ki++;
      const keep = ks[ki] && tm >= ks[ki][0] && tm <= ks[ki][1];
      if (!keep){ g.fillStyle = "rgba(255,70,70,.13)"; g.fillRect(x, 0, 1, h); }   // faixa avermelhada: trecho que sai
      g.fillStyle = keep ? on : off;
      g.fillRect(x, y, 1, h - y);
    }
    if (ri && x0 >= 0 && x0 < w){ g.fillStyle = "rgba(255,255,255,.55)"; g.fillRect(Math.round(x0), 0, 1, h); }
    p0 += r.b - r.a;
  });
}
let gapTimer = 0;
function gapCutsChanged(){ if (!$("gapOn")?.checked) return; clearTimeout(gapTimer); gapTimer = setTimeout(() => { gapUpdate(); gapAnalyze(); }, 350); }
function gapTick(t){
  if ($("gapBox").hidden) return;
  const f = gapPosOf(t), hd = $("gapHead"), playing = !srcVideo.paused;
  if (f >= 0 && gap.z > 1 && playing && (f < gap.off || f > gap.off + 0.92 / gap.z)){ gap.off = clamp(f - 0.1 / gap.z, 0, 1 - 1 / gap.z); gapUpdate(); }   // o gráfico aproximado acompanha a reprodução
  const x = (f - gap.off) * gap.z; hd.hidden = f < 0 || x < 0 || x > 1; if (!hd.hidden) hd.style.left = (x * 100) + "%";
  if (!playing){ if (gap.prev) gapStopPrev(); return; }
  if (!gap.env || srcVideo.seeking) return;
  // com "Cortar os respiros" ligado, tocar o vídeo aqui (play, Espaço, ▶ de um corte) já pula o que será cortado
  const R = gapRanges(), ri = R.findIndex(r => t >= r.a - 0.02 && t < r.b);
  if (ri < 0 || !gap.done.some(d => d[0] <= t + 0.02 && d[1] > t)) return;       // fora dos cortes, ou trecho ainda não analisado: toca normal
  const ks = gap.keeps[ri] || [], k = ks.find(k => t < k[1] - 0.03);
  if (k && t >= k[0] - 0.03) return;                           // dentro de um trecho mantido
  if (k){ srcVideo.currentTime = k[0]; return; }               // num respiro: pula para a próxima fala
  if (gap.prev){                                               // fim do corte: a prévia segue para o corte seguinte da lista
    const nx = gap.keeps[ri + 1]?.[0]; if (nx) srcVideo.currentTime = nx[0]; else { srcVideo.pause(); gapStopPrev(); }
  } else if (R[ri].b < (P.source?.duration || 0) - 0.1 && (stopAt == null || stopAt > R[ri].b)) srcVideo.currentTime = R[ri].b;
}
function gapStopPrev(){ gap.prev = false; $("gapPlay").textContent = "▶ Listen without the breaths"; }
function gapSetThr(v, final){ gap.thr = Math.round(clamp(v, -GAP_DB, 0)); gap.touched = true; gapUpdate(); }
$("gapOn").addEventListener("change", e => { $("gapBox").hidden = !e.target.checked; if (e.target.checked){ gapUpdate(); gapAnalyze(); } else { gapStopPrev(); $("gapSum").textContent = ""; } });
$("gapThr").addEventListener("input", e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) gapSetThr(v); });
$("gapMin").addEventListener("input", e => { const v = parseFloat(e.target.value); if (v > 0){ gap.minPause = clamp(v, 0.1, 5); gapUpdate(); } });
$("gapPad").addEventListener("input", e => { const v = parseFloat(e.target.value); if (v >= 0){ gap.pad = clamp(v, 0, 1); gapUpdate(); } });
$("gapAuto").addEventListener("click", () => { gapSuggest(); gap.touched = false; gapUpdate(); });
$("gapPlay").addEventListener("click", () => {
  if (gap.prev){ srcVideo.pause(); gapStopPrev(); return; }
  const R = gapRanges(), t = srcVideo.currentTime; if (!R.length) return;
  const last = gap.keeps.at(-1)?.at(-1);
  if (!R.some(r => t >= r.a - 0.02 && t < r.b - 0.1) || (last && t >= last[1] - 0.1)) srcVideo.currentTime = gap.keeps[0]?.[0]?.[0] ?? R[0].a;   // fora dos cortes ou no fim: começa do início
  stopAt = null; gap.prev = true; $("gapPlay").textContent = "❚❚ Stop"; srcVideo.play().catch(() => gapStopPrev());
});
$("gapZoomIn").addEventListener("click", () => gapZoom(1.6));
$("gapZoomOut").addEventListener("click", () => gapZoom(1 / 1.6));
{ const box = $("gapGraph"); let mode = null;
  const yDb = e => { const r = box.getBoundingClientRect(); return -clamp((e.clientY - r.top) / r.height, 0, 1) * GAP_DB; };
  box.addEventListener("pointerdown", e => {
    const r = box.getBoundingClientRect(), near = Math.abs(yDb(e) - gap.thr) / GAP_DB * r.height <= 9;
    mode = near || e.target.closest(".gthr") ? "thr" : "seek"; box.setPointerCapture(e.pointerId); e.preventDefault();
    if (mode === "seek"){ gapStopPrev(); stopAt = null; srcVideo.currentTime = gapTimeAt(clamp((e.clientX - r.left) / r.width, 0, 1)); }
  });
  box.addEventListener("wheel", e => {                           // rolagem: zoom em volta do mouse · Shift ou rolagem lateral: anda pelo gráfico
    e.preventDefault(); const r = box.getBoundingClientRect();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)){ gap.off = clamp(gap.off + (e.deltaX || e.deltaY) / r.width / gap.z, 0, 1 - 1 / gap.z); gapUpdate(); }
    else gapZoom(e.deltaY < 0 ? 1.25 : 0.8, gap.off + clamp((e.clientX - r.left) / r.width, 0, 1) / gap.z);
  }, { passive: false });
  box.addEventListener("pointermove", e => {
    if (!mode) return; const r = box.getBoundingClientRect();
    if (mode === "thr") gapSetThr(yDb(e)); else srcVideo.currentTime = gapTimeAt(clamp((e.clientX - r.left) / r.width, 0, 1));
  });
  const end = () => { mode = null; }; box.addEventListener("pointerup", end); box.addEventListener("pointercancel", end);
  $("gapLine").addEventListener("keydown", e => { if (e.key === "ArrowUp" || e.key === "ArrowDown"){ e.preventDefault(); e.stopPropagation(); gapSetThr(gap.thr + (e.key === "ArrowUp" ? 1 : -1)); } });
  new ResizeObserver(() => gapUpdate()).observe(box);
}
/* zoom padrão de um corte: leve (8%), entrando no rosto */
function newZoom(c){ return { ...ZOOM_DEFAULTS, amount: +($("zoomAmt")?.value || ZOOM_DEFAULTS.amount) }; }
function setFace(c, fc){ c.face = { x: r3(fc.x), y: r3(fc.y), h: r3(fc.h) }; c.faceX = c.face.x; }
/* enquadra o corte no rosto em todos os formatos (onde o original é cortado) */
function applyFace(c){
  const face = c.face || (c.faceX != null ? { x: c.faceX, y: 0.4, h: 0 } : null);
  if (!face || !P.source) return;
  for (const fid of FORMAT_IDS){
    useFormat(fid); const f = frameOf(c, fid); if (f.mode !== "fill") continue;
    // Square: centraliza e aproxima no rosto · Reels e Wide: só centralizam (sem aproximar)
    const r = frameForFace(face, P.source.w, P.source.h, W, H, fid === "square" ? 1 : f.zoom, fid === "square");
    f.x = r3(r.x); f.y = r3(r.y); if (fid === "square") f.zoom = r.zoom;
  }
  useFormat(fmt);
}
if (IN_ARTIFACT){
  const n = document.createElement("p"); n.className = "hint"; n.style.margin = "0";
  n.innerHTML = `Auto captions don't work in this artifact (the speech model download is blocked). To use them, open the published version: <a href="${PAGES_URL}" target="_blank" rel="noopener">${PAGES_URL}</a>`;
  $("autoCap").closest(".row").after(n); $("autoCap").checked = false; $("autoCap").disabled = true; $("capModel").disabled = true;
}
// opções da etapa 1 lembradas neste navegador
try {
  const o = JSON.parse(localStorage.getItem("gerador-cortes-opcoes") || "{}");
  if (o.autoCap != null) $("autoCap").checked = o.autoCap;
  if (o.autoFace != null) $("autoFace").checked = o.autoFace;
  if (o.capModel) $("capModel").value = o.capModel;
  if (o.autoZoom != null) $("autoZoom").checked = o.autoZoom;
  if (o.zoomAmt) $("zoomAmt").value = o.zoomAmt;
} catch (e) {}
for (const id of ["autoCap", "autoFace", "capModel", "autoZoom", "zoomAmt"]) $(id).addEventListener("change", () => {
  try { localStorage.setItem("gerador-cortes-opcoes", JSON.stringify({ autoCap: $("autoCap").checked, autoFace: $("autoFace").checked, capModel: $("capModel").value, autoZoom: $("autoZoom").checked, zoomAmt: $("zoomAmt").value })); } catch (e) {}
  syncGroq();
});
/* Groq: campo da chave aparece só quando um modelo da Groq está escolhido */
function syncGroq(){
  const on = isGroq($("capModel").value) && $("autoCap").checked && !IN_ARTIFACT;
  $("groqRow").hidden = !on;
  if (on && !$("groqKey").value) $("groqKey").value = getGroqKey();
}
$("groqKey").addEventListener("change", () => { setGroqKey($("groqKey").value.trim()); $("groqMsg").textContent = ""; });
$("groqTest").addEventListener("click", async () => {
  const k = $("groqKey").value.trim(), m = $("groqMsg");
  if (!k){ m.textContent = "Paste the key first."; return; }
  setGroqKey(k); m.textContent = "Testando…";
  try { await testGroqKey(k); m.textContent = "✓ Valid key. Captions will be transcribed by Groq."; }
  catch (e){ m.textContent = "✗ " + (e.message || e); }
});
syncGroq();

/* forma de onda: decodifica só o áudio em volta de cada corte (vídeos de horas não pesam) */
let peaksDone = [], peaksTimer = 0, peaksBusy = false;
function schedulePeaks(){ clearTimeout(peaksTimer); peaksTimer = setTimeout(runPeaks, 400); }
async function runPeaks(){
  if (peaksBusy){ schedulePeaks(); return; }
  const a = mainBufPromise ? await mainBufPromise : null; if (!a || !mainPeaks || !P.clips.length) return;
  peaksBusy = true;
  try {
    for (const c of P.clips){
      const t0 = Math.max(0, c.in - 8), t1 = Math.min(a.duration, c.out + 8);
      if (peaksDone.some(r => r[0] <= t0 && r[1] >= t1)) continue;
      await fillPeaks(a, mainPeaks, t0, t1); peaksDone.push([t0, t1]);
      renderTimeline(true);
    }
  } catch (e){ console.warn("forma de onda:", e); }
  peaksBusy = false;
}

/* mini timeline (telas pequenas): a bolinha é o cursor; arrastar move o cursor da timeline principal */
const miniTl = $("miniTl"); let miniDrag = false;
function miniSync(T){
  const d = built ? totalDuration(P) : 0;
  if (+miniTl.max !== d) miniTl.max = d || 1;
  if (!miniDrag) miniTl.value = T;
  miniTl.style.setProperty("--f", (d ? clamp(T / d, 0, 1) * 100 : 0).toFixed(2) + "%");
  miniTl.disabled = !built;
}
miniTl.addEventListener("pointerdown", () => { miniDrag = true; player.pause(); });
miniTl.addEventListener("input", () => { if (!built) return; player.pause(); player.seek(+miniTl.value); updatePlayhead(true); });
for (const ev of ["pointerup", "pointercancel", "change", "blur"]) miniTl.addEventListener(ev, () => { miniDrag = false; });
/* ================= preview ================= */
const canvas = $("view");
const player = new Player(canvas, () => P, id => media.get(id));
setFontsCallback(() => player.invalidate());
player.onTime((T, playing) => {
  $("tcNow").textContent = fmtTime(T, 1);
  { const tc = $("tlTc"); if (tc && document.activeElement !== tc) tc.value = fmtTime(T, 2); }
  miniSync(T);
  $("play").textContent = playing ? "❚❚" : "▶";
  $("play").setAttribute("aria-label", playing ? "Pausar" : "Reproduzir");
  updatePlayhead(playing);
});
$("play").addEventListener("click", () => { if (player.playing) player.pause(); else { player.setRate(1); player.play(); } });
$("toStart").addEventListener("click", () => player.seek(0));
$("safeZone").addEventListener("change", e => { player.safe = e.target.checked; player.invalidate(); });

/* ---------- formatos: troca o preview e desenha as miniaturas dos três ---------- */
/* ---------- zoom do preview (só a visualização; não muda o vídeo) ---------- */
const pv = { z: 1, x: 0, y: 0 };
function applyPv(){
  pv.z = clamp(pv.z, 1, 6);
  const w = canvas.offsetWidth, h = canvas.offsetHeight, mx = (pv.z - 1) * w / 2 + 40 * (pv.z > 1), my = (pv.z - 1) * h / 2 + 40 * (pv.z > 1);
  pv.x = clamp(pv.x, -mx, mx); pv.y = clamp(pv.y, -my, my); if (pv.z === 1){ pv.x = 0; pv.y = 0; }
  canvas.style.transform = pv.z === 1 ? "" : `translate(${pv.x.toFixed(1)}px,${pv.y.toFixed(1)}px) scale(${pv.z.toFixed(3)})`;
  $("pvVal").textContent = Math.round(pv.z * 100) + "%";
  const f = FORMATS[fmt], q = Math.min(2, Math.max(1, pv.z)), cw = Math.round(f.W / 2 * q);
  if (canvas.width !== cw){ canvas.width = cw; canvas.height = Math.round(f.H / 2 * q); }
  player.invalidate();
}
/* zoom em torno de um ponto da tela (o ponto fica parado) */
function zoomPv(z, cx, cy){
  const r = canvas.getBoundingClientRect(), rcx = r.left + r.width / 2, rcy = r.top + r.height / 2, z0 = pv.z;
  z = clamp(z, 1, 6); cx = cx ?? rcx; cy = cy ?? rcy;
  pv.x += (cx - rcx) * (1 - z / z0); pv.y += (cy - rcy) * (1 - z / z0); pv.z = z; applyPv();
}
$("pvIn").addEventListener("click", () => zoomPv(pv.z * 1.25));
$("pvOut").addEventListener("click", () => zoomPv(pv.z / 1.25));
$("pvReset").addEventListener("click", () => { pv.z = 1; applyPv(); });
$("stage").addEventListener("wheel", e => {
  if (e.ctrlKey || e.metaKey){ e.preventDefault(); zoomPv(pv.z * Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY); }
  else if (pv.z > 1){ e.preventDefault(); pv.x -= e.shiftKey ? e.deltaY : e.deltaX; pv.y -= e.shiftKey ? 0 : e.deltaY; applyPv(); }   // com zoom: a rolagem move a imagem
}, { passive: false });
function setFormat(id){
  fmt = id; player.fmt = id; const f = useFormat(id);
  const q = Math.min(2, Math.max(1, pv.z));                    // zoom do preview: desenha com mais resolução até 2×
  canvas.width = Math.round(f.W / 2 * q); canvas.height = Math.round(f.H / 2 * q);
  $("stage").dataset.fmt = id;
  document.querySelectorAll("#fmtBar .fmt").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.fmt === id)));
  $("safeZone").disabled = id !== "reels";
  if (built){ kfSel = null; renderTimeline(); renderInspector(); }   // a faixa Keyframes mostra só os keyframes deste formato
  player.invalidate(); requestAnimationFrame(applyPv);
}
$("fmtBar").addEventListener("click", e => { const b = e.target.closest(".fmt"); if (b) setFormat(b.dataset.fmt); });
let miniTick = 0;
function drawMinis(){
  if (!P.clips.length) return;
  if (player.playing && (++miniTick % 3)) return;              // tocando: atualiza as miniaturas a cada 3 quadros
  const src = player.src;
  for (const b of document.querySelectorAll("#fmtBar .fmt")){
    const c = b.querySelector("canvas"), fid = b.dataset.fmt;
    drawFrame(c.getContext("2d", { alpha: false }), P, player.T, src, c.width / FORMATS[fid].W, fid);
  }
  useFormat(fmt);
}

/* ---------- gizmo de transformação (contorno + alças) e "fantasma" do vídeo fora do quadro ---------- */
const ghost = $("ghost"), gctx = ghost.getContext("2d"), giz = $("gizmo"), zbar = $("zoomBar"), zV = $("zoomV");
function stageMap(){
  useFormat(fmt);
  const sr = stage.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
  return { k: cr.width / W, ox: cr.left - sr.left, oy: cr.top - sr.top, sw: sr.width, sh: sr.height };
}
function selBounds(){
  const o = selObj(); if (!o) return null;
  if (sel.type === "clip"){
    const at = clipAt(P, player.T); if (!at || at.clip !== o || !P.source) return null;
    return { b: sourceRect(F(o), P.source.w, P.source.h), handles: true, clip: true };
  }
  if (sel.type === "ov" && isActive(o, player.T)){
    if (o.kind === "caption") return { b: captionBox(o, capStyleFor(P, o), captionAvoid(P, player.T)), handles: false };
    const b = overlayBounds(o); if (!b) return null;
    return { b, handles: !(o.kind !== "lettering" && fitOf(o, fmt) === "cover") };
  }
  return null;
}
function updateGizmo(){
  const m = stageMap(), s = selBounds();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const gw = Math.round(m.sw * dpr), gh = Math.round(m.sh * dpr);
  if (ghost.width !== gw || ghost.height !== gh){ ghost.width = gw; ghost.height = gh; }
  gctx.setTransform(dpr, 0, 0, dpr, 0, 0); gctx.clearRect(0, 0, m.sw, m.sh);
  const capBar = $("capBar");
  if (sel?.type !== "zoom") zoomDot.hidden = true;
  if (sel?.type === "zoom"){ giz.hidden = true; zbar.hidden = true; capBar.hidden = true; $("capGuide").hidden = true; drawZoomTarget(m); return; }
  if (!s){ giz.hidden = true; zbar.hidden = true; capBar.hidden = true; $("capGuide").hidden = true; return; }
  const b = s.b;
  // legenda selecionada: dois botões no preview (posição de todas da camada ou só desta) e a guia do centro ao arrastar
  const capSel = sel.type === "ov" && selObj()?.kind === "caption" ? selObj() : null;
  capBar.hidden = !capSel;
  if (capSel){
    capBar.querySelectorAll("[data-capbar]").forEach(x => x.setAttribute("aria-pressed", String((x.dataset.capbar === "own") === !!capSel.pos)));
  }
  // ao arrastar: guias leves no centro horizontal e no centro vertical da tela, acesas enquanto a legenda está presa nelas
  const dragging = !!(capSel && pdrag?.mode === "cap"), gv = $("capGuide"), gH = $("capGuideH");
  gv.hidden = !(dragging && pdrag.snapX); gH.hidden = !(dragging && pdrag.snapY);
  if (!gv.hidden) Object.assign(gv.style, { left: (m.ox + W / 2 * m.k - 0.5) + "px", top: m.oy + "px", height: (H * m.k) + "px", width: "" });
  if (!gH.hidden) Object.assign(gH.style, { top: (m.oy + H / 2 * m.k - 0.5) + "px", left: m.ox + "px", width: (W * m.k) + "px", height: "" });
  // quando o vídeo é maior que a área do preview, o contorno é recortado na borda para as alças ficarem sempre à mão
  const x0 = m.ox + b.x * m.k, y0 = m.oy + b.y * m.k, x1 = x0 + b.w * m.k, y1 = y0 + b.h * m.k;
  const cx0 = Math.max(8, x0), cy0 = Math.max(8, y0), cx1 = Math.min(m.sw - 8, x1), cy1 = Math.min(m.sh - 8, y1);
  Object.assign(giz.style, { left: cx0 + "px", top: cy0 + "px", width: Math.max(0, cx1 - cx0) + "px", height: Math.max(0, cy1 - cy0) + "px" });
  giz.classList.toggle("clipped", cx0 !== x0 || cy0 !== y0 || cx1 !== x1 || cy1 !== y1);
  giz.hidden = false; giz.classList.toggle("nohandles", !s.handles);
  zbar.hidden = !s.clip;
  if (s.clip){
    const f = F(selObj());
    if (document.activeElement !== zV) zV.value = f.zoom;
    $("zoomOut").textContent = Math.round(f.zoom * 100) + "%";
    const v = player.vids[player.cur];
    if (v.readyState >= 2){ gctx.globalAlpha = 0.3; gctx.drawImage(v, m.ox + b.x * m.k, m.oy + b.y * m.k, b.w * m.k, b.h * m.k); gctx.globalAlpha = 1; }
  }
}
/* ponto focal do zoom (o ponto que fica parado na tela enquanto a imagem aproxima): bolinha laranja no preview, arrastável */
function zoomInfo(){
  if (sel?.type !== "zoom" || !P.source) return null;
  const z = selObj(), at = clipAt(P, player.T); if (!z || !at || player.T >= clipsDuration(P)) return null;
  useFormat(fmt);
  const inside = player.T >= z.start && player.T < z.start + z.dur;
  return { c: at.clip, zo: z, z: inside ? zoomAt(P, player.T, at.clip, P.source.w, P.source.h, z) : null, r: sourceRect(F(at.clip), P.source.w, P.source.h) };
}
const zoomDot = $("zoomDot");
function drawZoomTarget(m){
  const zi = zoomInfo(); if (!zi){ zoomDot.hidden = true; return; }
  // dentro do zoom o ponto focal não sai do lugar; fora dele, mostra onde ele cairia neste quadro
  const tg = zoomTarget(zi.c, zi.zo), fx = zi.z ? zi.z.fx : clamp(zi.r.x + tg.x * zi.r.w, 0, W), fy = zi.z ? zi.z.fy : clamp(zi.r.y + tg.y * zi.r.h, 0, H);
  zoomDot.hidden = false; zoomDot.style.left = (m.ox + fx * m.k) + "px"; zoomDot.style.top = (m.oy + fy * m.k) + "px";
}
player.afterRender = () => { updateGizmo(); drawMinis(); kfPanelSync(); };
new ResizeObserver(() => player.invalidate()).observe($("stage"));
// alças: escala a partir do centro (vídeo = zoom, lettering = tamanho, mídia livre = largura)
let gdrag = null;
giz.addEventListener("pointerdown", e => {
  const h = e.target.closest("[data-h]"); if (!h) return;
  e.preventDefault(); e.stopPropagation();
  const s = selBounds(); if (!s) return;
  const o = selObj(), pt = canvasPoint(e), cx = s.b.x + s.b.w / 2, cy = s.b.y + s.b.h / 2;
  gdrag = { o, cx, cy, d0: Math.max(10, Math.hypot(pt.x - cx, pt.y - cy)), z0: sel.type === "clip" ? F(o).zoom : 0, rs0: sel.type === "ov" ? relOf(o, fmt).rs : 0 };
  h.setPointerCapture(e.pointerId);
});
giz.addEventListener("pointermove", e => {
  if (!gdrag) return;
  const pt = canvasPoint(e), k = Math.hypot(pt.x - gdrag.cx, pt.y - gdrag.cy) / gdrag.d0, o = gdrag.o;
  if (sel.type === "clip") F(o).zoom = r3(clamp(gdrag.z0 * k, 0.5, 4));
  else if (o.kind === "lettering") relEdit(o).rs = r3(clamp(gdrag.rs0 * k, 0.3, 2.5));
  else relEdit(o).rs = r3(clamp(gdrag.rs0 * k, 0.04, 4));
  gdrag.moved = true; player.invalidate(); fillInspector();
});
const endG = () => { if (gdrag?.moved) commit(); gdrag = null; };
giz.addEventListener("pointerup", endG); giz.addEventListener("pointercancel", endG);
zV.addEventListener("input", () => { const o = selObj(); if (sel?.type !== "clip") return; F(o).zoom = r3(+zV.value); player.invalidate(); fillInspector(); });
zV.addEventListener("change", () => commit());
function overlayBounds(o){
  if (o.kind === "lettering") return letteringBox(o);
  const m = media.get(mediaIdOf(o, fmt)); if (!m || !m.w) return null;
  useFormat(fmt); return mediaRect(o, m.w, m.h);
}
function canvasPoint(e){ useFormat(fmt); const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; }
let pdrag = null;
canvas.addEventListener("pointerdown", e => {
  if (!built) return;                                          // vale também para projeto sem vídeo principal
  const pt = canvasPoint(e), T = player.T;
  if (sel?.type === "zoom" && zoomInfo()){ pdrag = { mode: "zpt" }; canvas.setPointerCapture(e.pointerId); moveZoomTarget(pt); return; }
  // legendas ficam por cima de tudo: arrastar move (todas as da camada, ou só esta se tiver posição própria)
  for (const o of [...P.overlays].sort((a, b) => (b.track || 0) - (a.track || 0))){
    if (o.kind !== "caption" || !isActive(o, T)) continue;
    const b = captionBox(o, capStyleFor(P, o), captionAvoid(P, T));
    if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h){
      select({ type: "ov", id: o.id });
      pdrag = { mode: "cap", o, p0: pt, orig: capPos(o, capStyleFor(P, o), fmt) }; canvas.setPointerCapture(e.pointerId); return;
    }
  }
  // de cima para baixo: a sobreposição mais alta ganha o clique
  const act = P.overlays.filter(o => o.kind !== "caption" && isActive(o, T)).sort((a, b) => b.track - a.track);
  for (const o of act){
    const b = overlayBounds(o); if (!b) continue;
    const isCover = o.kind !== "lettering" && fitOf(o, fmt) === "cover";
    if (isCover && !(sel?.id === o.id)) continue;      // tela cheia: só arrasta se já estiver selecionada
    if (pt.x >= b.x - 20 && pt.x <= b.x + b.w + 20 && pt.y >= b.y - 20 && pt.y <= b.y + b.h + 20){
      select({ type: "ov", id: o.id });
      if (isCover) return;
      pdrag = { o, mode: "move", p0: pt, orig: { ...relOf(o, fmt) } };
      canvas.setPointerCapture(e.pointerId); return;
    }
  }
  const at = clipAt(P, T); if (!at) return;
  select({ type: "clip", id: at.clip.id });
  const r = sourceRect(F(at.clip), P.source.w, P.source.h);
  pdrag = { clip: at.clip, mode: "pan", p0: pt, orig: { ...F(at.clip) }, r };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", e => {
  if (!pdrag){ const o = selObj(); canvas.style.cursor = o && sel.type === "ov" && isActive(o, player.T) ? "move" : "grab"; return; }
  const pt = canvasPoint(e);
  if (pdrag.mode === "zpt"){ moveZoomTarget(pt); player.invalidate(); return; }
  const dx = pt.x - pdrag.p0.x, dy = pt.y - pdrag.p0.y;
  pdrag.moved = true;
  if (pdrag.mode === "cap"){
    let x = clamp(pdrag.orig.x + dx / W, 0.05, 0.95), y = clamp(pdrag.orig.y + dy / H, 0.05, 0.95);
    // snap no centro (horizontal e vertical): ao passar pelo meio a legenda prende ali por um instante e a guia dá uma brilhada.
    // Alt solta; segue o botão de snap da timeline.
    const now = performance.now(), on = snapOn && !e.altKey;
    for (const [ax, v] of [["X", x], ["Y", y]]){
      const last = pdrag["raw" + ax], crossed = last != null && (last - 0.5) * (v - 0.5) < 0, near = Math.abs(v - 0.5) < 0.022, was = pdrag["snap" + ax];
      if (on && (near || crossed) && !was){ pdrag["hold" + ax] = now + 260; flashGuide(ax); }        // entrou no centro: trava e brilha
      pdrag["snap" + ax] = on && (near || now < (pdrag["hold" + ax] || 0));
      pdrag["raw" + ax] = v;
    }
    if (pdrag.snapX) x = 0.5; if (pdrag.snapY) y = 0.5;
    if (e.shiftKey){ if (Math.abs(dx) > Math.abs(dy)) y = pdrag.orig.y; else x = pdrag.orig.x; }   // Shift: só num eixo
    setCapPos(pdrag.o, r3(x), r3(y));
  }
  else if (pdrag.mode === "pan"){
    const f = F(pdrag.clip), r = pdrag.r;
    if (Math.abs(W - r.w) > 1) f.x = r3(clamp(pdrag.orig.x + dx / (W - r.w), 0, 1));
    if (Math.abs(H - r.h) > 1) f.y = r3(clamp(pdrag.orig.y + dy / (H - r.h), 0, 1));
  } else if (pdrag.mode === "move"){
    const o = pdrag.o, t = relEdit(o);
    t.rx = +(pdrag.orig.rx + dx / W).toFixed(4); t.ry = +(pdrag.orig.ry + dy / H).toFixed(4); t.rs = pdrag.orig.rs;
  }
  player.invalidate(); fillInspector();
});
canvas.addEventListener("pointerup", () => { const zp = pdrag?.mode === "zpt"; if (pdrag?.moved || zp){ commit(); if (zp){ renderTimeline(); renderInspector(); } } pdrag = null; player.invalidate(); });
$("capBar").addEventListener("pointerdown", e => e.stopPropagation());
$("capBar").addEventListener("click", e => { const b = e.target.closest("[data-capbar]"); if (b) setCapOwn(selObj(), b.dataset.capbar === "own"); });
/* brilho da guia no instante em que a legenda prende no centro */
function flashGuide(ax){ const g = $(ax === "X" ? "capGuide" : "capGuideH"); g.classList.remove("flash"); void g.offsetWidth; g.classList.add("flash"); }
/* ponto clicado no preview → ponto do vídeo original (desfazendo o zoom que está na tela) */
function moveZoomTarget(pt){
  const zi = zoomInfo(); if (!zi) return;
  const { zo, z, r } = zi, px = z ? z.fx + (pt.x - z.fx) / z.s : pt.x, py = z ? z.fy + (pt.y - z.fy) / z.s : pt.y;
  const was = zo.follow;
  zo.follow = "custom"; zo.x = r3(clamp((px - r.x) / r.w, 0, 1)); zo.y = r3(clamp((py - r.y) / r.h, 0, 1));
  if (was !== "custom") renderInspector(); else fillInspector();
  zoomThumbs();
}
canvas.addEventListener("pointercancel", () => { pdrag = null; });
{ let zd = false; const toPt = e => { const r = canvas.getBoundingClientRect(); useFormat(fmt); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; };
  zoomDot.addEventListener("pointerdown", e => { e.preventDefault(); e.stopPropagation(); zd = true; zoomDot.setPointerCapture(e.pointerId); player.pause(); });
  zoomDot.addEventListener("pointermove", e => { if (!zd) return; moveZoomTarget(toPt(e)); player.invalidate(); });
  for (const ev of ["pointerup", "pointercancel"]) zoomDot.addEventListener(ev, () => { if (!zd) return; zd = false; commit(); renderTimeline(); }); }

/* ================= mídias ================= */
function guessKind(file, forceAudio){
  if (forceAudio) return "audio";
  if (file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name)) return "image";
  if (file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name)) return "audio";
  if (file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(file.name)) return "video";
  return null;
}
function once(el, ev){ return new Promise((res, rej) => { el.addEventListener(ev, res, { once: true }); el.addEventListener("error", () => rej(new Error("arquivo"), { once: true })); }); }
/* opts.id = usar este id (religar uma mídia offline) · opts.probe = só ler o arquivo, sem pôr no projeto */
async function addMediaFile(file, forceAudio = false, opts = {}){
  const kind = guessKind(file, forceAudio);
  if (!kind){ toast(`"${file.name}" is not an image, video or audio file.`); return null; }
  // um arquivo com o mesmo nome e tamanho de uma mídia offline religa essa mídia
  const off = opts.probe || opts.id ? null : [...media.values()].find(x => x.offline && x.kind === kind && x.name === file.name && (!x.size || x.size === file.size));
  // o mesmo arquivo já está no projeto: reaproveita a mídia (uma entrada só em Project media, por mais vezes que seja usada)
  if (!opts.probe && !opts.id && !opts.aux){
    const same = [...media.values()].find(x => !x.offline && !x.aux && x.kind === kind && x.file && x.name === file.name && x.file.size === file.size && x.file.lastModified === file.lastModified);
    if (same) return same;
  }
  const m = { id: opts.id || off?.id || uid(), kind, name: file.name, file, url: URL.createObjectURL(file) };
  try {
    if (kind === "image"){
      const img = new Image(); img.src = m.url; await img.decode();
      Object.assign(m, { el: img, w: img.naturalWidth, h: img.naturalHeight, thumb: m.url });
    } else if (kind === "video"){
      const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.playsInline = true; v.src = m.url;
      await once(v, "loadeddata");
      Object.assign(m, { el: v, w: v.videoWidth, h: v.videoHeight, duration: v.duration });
      v.currentTime = Math.min(0.5, v.duration / 3); await once(v, "seeked");
      const c = document.createElement("canvas"); c.width = 80; c.height = Math.round(80 * v.videoHeight / v.videoWidth);
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height); m.thumb = c.toDataURL("image/jpeg", 0.7);
    } else {
      const a = document.createElement("audio"); a.preload = "metadata"; a.src = m.url;
      await once(a, "loadedmetadata"); m.duration = a.duration;
      if (!opts.probe) m.bufPromise = decodeFile(file).then(buf => { m.buf = buf; if (buf){ m.peaks = computePeaks(buf); m.duration = buf.duration; renderTimeline(true); } return buf; })
        .catch(() => { toast("Could not read this file's audio for export.", "warn"); return null; });
    }
  } catch (err){ log("erro", `não abriu ${file.name}:`, err); toast(`Could not open "${file.name}".`, "warn"); return null; }
  if (opts.probe) return m;
  if (opts.aux) m.aux = true;                                   // áudio gêmeo de um vídeo: não aparece na lista de mídias
  const was = media.get(m.id)?.offline, old = media.get(m.id);
  if (old){ for (const k of ["by", "aux", "twinOf", "src"]) if (old[k] != null && m[k] == null) m[k] = old[k]; }
  media.set(m.id, m); renderDock();
  if (was) relinked(m);
  log("ok", `mídia ${was ? "religada" : "adicionada"}: ${m.kind} · ${m.name}${m.w ? ` · ${m.w}×${m.h}` : ""}${m.duration ? ` · ${m.duration.toFixed(1)}s` : ""}`);
  return m;
}
/* ---------- mídia offline: o projeto lembra da mídia, mas o arquivo precisa ser localizado ---------- */
function offlineMedia(meta){
  media.set(meta.id, { id: meta.id, kind: meta.kind, name: meta.name, offline: true, by: meta.by, aux: meta.aux, twinOf: meta.twinOf, src: meta.src, type: meta.type, size: meta.size, lastModified: meta.lastModified, w: meta.w, h: meta.h, duration: meta.duration });
}
function relinked(m){
  // o áudio gêmeo (som linkado do vídeo) volta junto
  if (m.kind === "video" && m.file) for (const a of [...media.values()]) if (a.aux && a.offline && a.twinOf === m.id) addMediaFile(m.file, true, { id: a.id, aux: true });
  if (built){ normalize(); renderTimeline(true); renderInspector(); player.seek(player.T); scheduleAutosave(); }
  toast(`"${m.name}" is back online.`, "ok");
}
let relinkId = null;
function relinkPick(id){ relinkId = id; const m = media.get(id); $("fileRelink").accept = m?.kind === "audio" ? "audio/*,video/*" : m?.kind === "video" ? "video/*" : "image/*"; toast(`Locate the file "${m?.name || ""}".`); $("fileRelink").click(); }
$("fileRelink").addEventListener("change", async e => {
  const f = e.target.files[0]; e.target.value = ""; const old = media.get(relinkId); if (!f || !old) return;
  const kind = guessKind(f, old.kind === "audio");
  if (kind !== old.kind){ toast(`This file is not ${old.kind === "video" ? "a video" : old.kind === "audio" ? "an audio file" : "an image"}.`, "warn"); return; }
  await addMediaFile(f, old.kind === "audio", { id: old.id });
});
const metaOf = m => ({ id: m.id, kind: m.kind, name: m.name, type: m.file?.type ?? m.type ?? "", size: m.file?.size ?? m.size ?? 0, lastModified: m.file?.lastModified ?? m.lastModified ?? 0, w: m.w, h: m.h, duration: m.duration, src: m.src, by: m.by, aux: m.aux, twinOf: m.twinOf, path: `media/${m.id}-${safeName(m.name)}` });
/* miniatura pequena que pode ser guardada (as de imagem normalmente apontam para o arquivo aberto) */
function smallThumb(m){
  if (m.kind === "video") return m.thumb || "";
  if (m.kind !== "image" || !m.el) return "";
  try { const k = Math.min(1, 160 / Math.max(m.w, m.h)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(m.w * k)); c.height = Math.max(1, Math.round(m.h * k));
    c.getContext("2d").drawImage(m.el, 0, 0, c.width, c.height); return c.toDataURL("image/png"); } catch (e) { return ""; }
}
/* vídeo original offline: aviso no preview com botão para localizar */
function syncOffline(){
  const off = !!(built && P.source?.offline);
  $("offlineBar").hidden = !off;
  if (off) $("offlineText").textContent = `Video offline: ${P.source.name}${P.source.size ? ` (${(P.source.size / 1e6).toFixed(0)} MB)` : ""}`;
}
function needSource(){
  if (!P.source?.offline) return false;
  toast("The original video is offline: locate the file first.", "warn"); return true;
}
$("offlineFind").addEventListener("click", () => $("fileSrcRelink").click());
$("fileSrcRelink").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) loadSource(f); });
const srcKeyFile = () => P.source?.file || { name: P.source?.name || "", size: P.source?.size || 0, lastModified: P.source?.lastModified || 0 };

/* ---------- Mídias do projeto: carrossel vertical (abre pelo ícone da barra) ---------- */
/* fora da lista: áudios gêmeos (som linkado) e arquivos que são a versão de outro formato de uma mídia */
function libMedia(){
  const sub = new Set(); for (const m of media.values()) if (m.by) for (const id of Object.values(m.by)) sub.add(id);
  for (const o of P.overlays) if (o.mediaBy) for (const id of Object.values(o.mediaBy)) if (id !== o.mediaId) sub.add(id);   // versão de formato usada na timeline
  return [...media.values()].filter(m => !m.aux && !sub.has(m.id));
}
function renderMediaPanel(){
  const list = libMedia(), box = $("mediaList");
  box.innerHTML = list.length ? list.map(m => {
    const fm = m.by ? [...new Set([...Object.keys(m.by), ...FORMAT_IDS.filter(f => !m.by[f]).slice(0, 1)])].length : 0;
    return `<div class="mc${m.offline ? " off" : ""}" draggable="true" data-media="${m.id}" tabindex="0" role="button">
      <div class="th" style="${!m.offline && m.thumb ? `background-image:url(${m.thumb})` : ""}">${m.offline ? "!" : m.thumb ? "" : "♪"}</div>
      ${m.by ? `<span class="fm" title="Has a version for each format"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="14" rx="1.5"/><rect x="13" y="9" width="8" height="8" rx="1.5"/></svg>${Object.keys(m.by).length + 1}</span>` : ""}
      <span class="nm"></span></div>`; }).join("") : `<span class="mnone">No media yet. Use + to import images, videos or audio.</span>`;
  box.querySelectorAll(".mc").forEach(el => { const m = media.get(el.dataset.media), n = (m.offline ? "offline · " : "") + m.name; el.querySelector(".nm").textContent = n; el.title = n + (m.offline ? " (click to locate the file)" : " (click to add at the playhead, or drag to the timeline)"); });
}
const mpanel = $("mediaPanel");
mpanel.addEventListener("dragstart", e => { const c = e.target.closest(".mc"); if (!c) return; e.dataTransfer.setData("text/x-media", c.dataset.media); e.dataTransfer.effectAllowed = "copy"; });
mpanel.addEventListener("click", e => {
  const c = e.target.closest(".mc"); if (!c) return; const m = media.get(c.dataset.media);
  if (m?.offline) return relinkPick(m.id);
  ensureProject();
  placeMedia(m, player.T);
});
mpanel.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".mc")){ e.preventDefault(); e.target.click(); } else if (e.key === "Escape"){ mpanel.hidden = true; } });
document.addEventListener("pointerdown", e => { if (!mpanel.hidden && !e.target.closest("#mediaPanel, [data-act=lib]")){ mpanel.hidden = true; $("railLib").setAttribute("aria-expanded", "false"); } });

/* ---------- Mídias e itens da timeline (barra da esquerda): clique ou arraste para a timeline ---------- */
const dock = $("dock");
function renderDock(){
  const items = [`<button class="dk add" data-act="media" aria-label="Import media"><span class="ic">+</span><span class="tip">Import media (images, videos, audio)</span></button>`,
    `<div class="dk" draggable="true" data-lettering="1" tabindex="0" role="button" aria-label="Lettering"><svg class="ic let" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7V5h14v2M12 5v14M9 19h6"/></svg><span class="tip">Lettering (new or from the database)</span></div>`,
    `<div class="dk" draggable="true" data-caption="1" tabindex="0" role="button" aria-label="Caption"><svg class="ic cap" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.6 10.4a2.3 2.3 0 1 0 0 3.2M17 10.4a2.3 2.3 0 1 0 0 3.2"/></svg><span class="tip">Caption</span></div>`,
    `<div class="dk" draggable="true" data-zoom="1" tabindex="0" role="button" aria-label="Zoom"><svg class="ic zm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6M10.5 7.8v5.4M7.8 10.5h5.4"/></svg><span class="tip">Zoom (push-in block)</span></div>`,
    `<button class="dk" data-act="footer" aria-label="Footer"><svg class="ic foot" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="5.5" y="13.5" width="13" height="4.5" rx="1.2" fill="currentColor"/><path d="M7.5 15.75h5" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/></svg><span class="tip">Footer (opens the Footer tab)</span></button>`];
  // Project media fica na barra, logo abaixo de Assets
  const n = libMedia().length, lc = $("libCnt"); lc.hidden = !n; lc.textContent = n;
  dock.innerHTML = items.join("");
  renderMediaPanel();
  // nomes vêm do usuário: textContent
  dock.querySelectorAll("[data-media] .tip").forEach(t => { const m = media.get(t.parentElement.dataset.media), n = (m?.offline ? "offline · " : "") + (m?.name || ""); t.textContent = n; t.parentElement.title = n; });
}
dock.addEventListener("dragstart", e => {
  const c = e.target.closest(".dk"); if (!c) return;
  const type = c.dataset.media ? "text/x-media" : c.dataset.caption ? "text/x-caption" : c.dataset.zoom ? "text/x-zoom" : "text/x-lettering";
  e.dataTransfer.setData(type, c.dataset.media || "1"); e.dataTransfer.effectAllowed = "copy";
});
$("railLib").addEventListener("click", e => { mpanel.hidden = !mpanel.hidden; e.currentTarget.setAttribute("aria-expanded", String(!mpanel.hidden)); });
dock.addEventListener("click", e => {
  const c = e.target.closest(".dk"); if (!c) return;
  const act = c.dataset.act;
  if (act === "media") return $("fileMedia").click();
  ensureProject();
  if (act === "footer") openFooter();
  else if (c.dataset.lettering) openLetPick(player.T);
  else if (c.dataset.caption) addCaption(player.T);
  else if (c.dataset.zoom) addZoom(player.T);
});
dock.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("[role=button]")){ e.preventDefault(); e.target.click(); } });
dock.addEventListener("dblclick", e => {
  const c = e.target.closest(".dk"); if (!c || c.dataset.act) return;
  if (!built) return;
  if (c.dataset.lettering || c.dataset.caption || c.dataset.zoom) return;          // o clique simples já adiciona
  placeMedia(media.get(c.dataset.media), player.T);
});

function freeTrack(start, dur, ignoreId){
  for (let t = 0; t < 50; t++){
    if (!P.overlays.some(o => o.id !== ignoreId && o.kind !== "caption" && o.track === t && o.start < start + dur && start < o.start + o.dur)) return t;
  }
  return 0;
}
function placeMedia(m, T, track){
  if (!m) return;
  const total = totalDuration(P);
  T = clamp(T, 0, Math.max(0, total - MIN_CLIP));
  if (m.kind === "audio"){ const at = dropATrack; dropATrack = null; addAudio(m, T, at); return; }
  const dur = m.kind === "video" ? Math.max(MIN_CLIP, m.duration || 1) : Math.min(4, Math.max(1, total - T));   // vídeo entra inteiro, mesmo passando do fim
  const o = { id: uid(), kind: m.kind, mediaId: m.id, start: r3(T), dur: r3(dur), in: 0,
    track: track ?? freeTrack(T, dur), fit: m.kind === "video" ? "cover" : "free", rel: { rx: 0.5, ry: 0.5, rs: 0.8 },
    opacity: 1, fadeIn: 0.25, fadeOut: 0.25 };
  if (m.by){ o.mediaBy = { ...m.by }; o.fitBy = Object.fromEntries(Object.keys(m.by).map(f => [f, "cover"])); }   // versões por formato já conhecidas
  if (m.kind === "video") linkAudio(o, m);
  if (track != null && P.overlays.some(x => x.track === track && x.start < o.start + o.dur && o.start < x.start + x.dur)) o.track = freeTrack(o.start, o.dur);
  P.overlays.push(o); liftLetterings(o); normalize(); commit();
  select({ type: "ov", id: o.id }); renderTimeline(); player.seek(o.start + 0.01);
}
/* ---------- som linkado: o áudio de um vídeo sobreposto entra numa camada de áudio e anda junto com ele ---------- */
/* mídia de áudio "gêmea" do vídeo (mesmo arquivo); null se o vídeo não tem som */
async function audioTwin(m){
  if (m.noAudio || !m.file || m.file.size > 400e6) return null;
  let a = [...media.values()].find(x => x.aux && x.twinOf === m.id && !x.offline);
  if (!a){ a = await addMediaFile(m.file, true, { aux: true }); if (!a) { m.noAudio = true; return null; } a.twinOf = m.id; if (m.src) a.src = m.src; }
  const buf = await a.bufPromise;
  let loud = false;
  if (buf){ const d = buf.getChannelData(0); for (let i = 0; i < d.length; i += 97) if (Math.abs(d[i]) > 0.003){ loud = true; break; } }
  if (!loud){ media.delete(a.id); m.noAudio = true; return null; }
  return a;
}
async function linkAudio(o, m){
  try {
    const a = await audioTwin(m); if (!a || !P.overlays.includes(o) || o.audio) return;
    const segs = musicSegs(P); let tr = 0; while (segs.some(x => (x.track || 0) === tr)) tr++;   // camada de áudio nova, só dele
    const seg = { id: uid(), track: tr, mediaId: a.id, start: o.start, in: o.in || 0, dur: o.dur, vol: 1, fadeIn: 0, fadeOut: 0.03, link: o.id };
    o.audio = seg.id; setSegs([...segs, seg]);
    normalize(); commit(); renderTimeline(); renderInspector();
  } catch (e){ log("aviso", "som do vídeo:", e); }
}
/* o vídeo manda: o som linkado copia início, ponto de entrada e duração; some junto com o vídeo */
function syncLinked(){
  const segs = musicSegs(P); if (!segs.length && !P.overlays.some(o => o.audio)) return;
  const byId = new Map(segs.map(s => [s.id, s])), used = new Set(), list = segs.slice(); let changed = false;
  for (const o of P.overlays){
    if (!o.audio) continue;
    let s = byId.get(o.audio);
    if (!s){ delete o.audio; continue; }
    if (used.has(s.id)){ s = { ...s, id: uid() }; list.push(s); o.audio = s.id; changed = true; }      // vídeo cortado em dois: cada parte com o seu som
    used.add(s.id); s.link = o.id;
    const len = media.get(s.mediaId)?.duration || 3600;
    s.start = o.start; s.in = o.in || 0; s.dur = r3(Math.max(MIN_CLIP, Math.min(o.dur, len - s.in)));
  }
  const keep = list.filter(s => !s.link || used.has(s.id));
  if (changed || keep.length !== segs.length) setSegs(keep);
}
function unlinkAudio(o, seg){
  if (o){ seg = seg || musicSegs(P).find(s => s.id === o.audio); delete o.audio; }
  if (seg){ const ov = P.overlays.find(x => x.audio === seg.id); if (ov) delete ov.audio; delete seg.link; }
  commit(); renderTimeline(); renderInspector(); toast("Audio unlinked: it now moves separately from the video.", "ok");
}
/* Lettering fica por cima: se uma mídia nova cobrir um lettering, o lettering sobe de camada. */
function liftLetterings(o){
  for (const l of P.overlays){
    if (l.kind !== "lettering" || l.track > o.track || !(l.start < o.start + o.dur && o.start < l.start + l.dur)) continue;
    let t = o.track + 1;
    while (P.overlays.some(x => x !== l && x.kind !== "caption" && x.track === t && x.start < l.start + l.dur && l.start < x.start + x.dur)) t++;
    l.track = t;
  }
}
const setSegs = list => { P.music = list[0] || null; P.musicMore = list.slice(1); };
/* troca tudo o que está na camada Audio 1 por este áudio */
function setMusic(m, start = 0){
  const total = totalDuration(P);
  const seg = { id: uid(), track: 0, mediaId: m.id, start: r3(start), in: 0, dur: r3(Math.max(MIN_CLIP, Math.min(m.duration || total, total - start))), vol: 0.8, fadeIn: 0, fadeOut: 0.05 };
  setSegs([seg, ...musicSegs(P).filter(x => (x.track || 0) !== 0)]);
  normalize(); commit(); select({ type: "music", id: seg.id }); renderTimeline();
}
/* áudio na timeline: todas as camadas são iguais (Audio 1, Audio 2…). Sem camada definida, entra no cursor,
   na primeira camada livre naquele instante. */
function addAudio(m, T, track = null, sfx = false){
  const total = totalDuration(P), segs = musicSegs(P), dur0 = m.duration || 3;
  T = clamp(T, 0, Math.max(0, total - MIN_CLIP));
  const dur = r3(Math.max(MIN_CLIP, P.blank ? dur0 : Math.min(dur0, total - T)));   // sem vídeo principal o áudio entra inteiro e estica o projeto
  const busy = t => segs.some(x => (x.track || 0) === t && x.start < T + dur && T < x.start + x.dur);
  if (track == null || busy(track)){ track = 0; while (busy(track)) track++; }
  const seg = { id: uid(), track, mediaId: m.id, start: r3(T), in: 0, dur, vol: 0.8, fadeIn: 0, fadeOut: 0.05 };
  setSegs([...segs, seg]);
  normalize(); commit(); select({ type: "music", id: seg.id }); renderTimeline();
}

/* ---------- lettering ---------- */
const LSTYLE_SKIP = new Set(["title", "desc", "crmShow", "crmUF", "crmNum", "rqes", "rqeNum", "res", "fps", "fname", "fitAuto", "pos", "offX", "offY", "dur"]);
// estilo salvo no Gerador de Lettering (mesmo site no GitHub Pages = mesmo localStorage): tipografia, cores, tempos
function savedLetteringStyle(){
  try { const s = JSON.parse(localStorage.getItem("gerador-lettering-v4") || "null"); if (!s) return {};
    const o = {}; for (const k in s) if (!LSTYLE_SKIP.has(k)) o[k] = s[k]; return o; } catch (e) { return {}; }
}
function recentLetterings(){ try { return JSON.parse(localStorage.getItem("gerador-lettering-historico") || "[]"); } catch (e) { return []; } }
function newLetteringState(){
  return { ...L_DEFAULTS, ...savedLetteringStyle(), title: "Dr. First Last", desc: "Specialty · Institution", crmShow: false, crmUF: "SP", crmNum: "", rqes: [{ esp: "", num: "" }], exitOn: true };
}
function addLettering(T, track, Lstate){
  const total = totalDuration(P);
  T = clamp(T, 0, Math.max(0, total - MIN_CLIP));
  const dur = Math.max(MIN_CLIP, Math.min(5, total - T));
  const under = P.overlays.filter(x => x.kind !== "caption" && x.start < T + dur && T < x.start + x.dur);
  const o = { id: uid(), kind: "lettering", start: r3(T), dur: r3(dur), track: track ?? (under.length ? Math.max(...under.map(x => x.track)) + 1 : 0), rel: { rx: 0, ry: 0, rs: 1 }, L: Lstate || newLetteringState() };
  if (track != null && P.overlays.some(x => x.track === track && x.start < o.start + o.dur && o.start < x.start + x.dur)) o.track = freeTrack(o.start, o.dur);
  P.overlays.push(o); commit();
  select({ type: "ov", id: o.id }); renderTimeline(); player.seek(Math.min(total - 0.01, o.start + 1.5));
}

/* ---------- "+ Lettering": criar um novo (Gerador de Lettering) ou escolher do banco ---------- */
let letInsert = null;             // onde o próximo lettering entra: { T, track }
function openLetPick(T, track){
  letInsert = { T, track };
  $("lpSearch").value = ""; openModal("letPick"); renderLetPick();
  if (!db.loaded) loadDB().then(renderLetPick).catch(() => renderLetPick());
  setTimeout(() => $("lpSearch").focus(), 30);
}
function renderLetPick(){
  const res = searchDB($("lpSearch").value).slice(0, 80);
  $("lpList").innerHTML = res.length ? res.map(e => `<button data-lp="${esc(e.id)}"><b>${esc(entryName(e))}${e.local ? '<span class="tag">this browser only</span>' : ""}</b><span>${esc(String(e.L?.desc || "").replace(/\n/g, " "))}</span></button>`).join("")
    : `<div class="none">${!db.loaded ? "Loading the library…" : db.items.length ? "Nothing found." : "The library is still empty: create a new one and use Save to library."}</div>`;
  $("lpNote").textContent = db.error ? "Couldn't read the library right now (" + db.error + "). " : "";
}
$("lpSearch").addEventListener("input", renderLetPick);
$("lpNew").addEventListener("click", () => { closeModal("letPick"); openLetteringGen(); });
$("lpList").addEventListener("click", e => {
  const b = e.target.closest("[data-lp]"); if (!b) return;
  const en = db.items.find(x => x.id === b.dataset.lp); if (!en) return;
  closeModal("letPick");
  addLettering(letInsert?.T ?? player.T, letInsert?.track, { ...L_DEFAULTS, ...en.L, exitOn: en.L?.exitOn ?? true });
  letInsert = null;
});

/* ---------- legendas (camada própria, em px do reels) ---------- */
function addCaption(T, text = "Type your caption", layer = capActive()){
  const total = totalDuration(P);
  T = clamp(T, 0, Math.max(0, total - MIN_CLIP));
  capLayer(layer);
  const o = { id: uid(), kind: "caption", start: r3(T), dur: r3(Math.max(MIN_CLIP, Math.min(3, total - T))), text, track: layer };
  // não entra em cima de outra legenda da mesma camada: começa depois dela ou encurta até a próxima
  const same = P.overlays.filter(x => x.kind === "caption" && (x.track || 0) === layer), on = same.find(x => x.start <= o.start && o.start < x.start + x.dur);
  if (on) o.start = r3(on.start + on.dur);
  const nx = same.filter(x => x.start >= o.start).sort((a, b) => a.start - b.start)[0]; if (nx && nx.start - o.start >= MIN_CLIP) o.dur = r3(Math.min(o.dur, nx.start - o.start));
  P.overlays.push(o); commit(); select({ type: "ov", id: o.id }); renderTimeline(); player.seek(o.start + 0.01);
  setTimeout(() => { const ta = insp.querySelector('textarea[data-k="text"]'); if (ta){ ta.focus(); ta.select(); } }, 30);
}
// quebra uma fala em blocos curtos de legenda (até ~38 caracteres, preferindo pontuação)
function chunkText(text){
  const words = text.split(/\s+/).filter(Boolean), out = []; let cur = "";
  for (const w of words){
    const t = cur ? cur + " " + w : w;
    if (cur && t.length > 38){ out.push(cur); cur = w; }
    else { cur = t; if (/[.!?…,;:]$/.test(w) && cur.length >= 18){ out.push(cur); cur = ""; } }
  }
  if (cur) out.push(cur);
  return out;
}
/* Legendas a partir das descrições: usa o texto entre aspas de cada corte (a fala) e distribui os blocos
   ao longo do corte, proporcional ao tamanho de cada bloco. Refazer substitui só as legendas automáticas. */
function captionsFromLabels(){
  const starts = clipStarts(P); let n = 0;
  P.overlays = P.overlays.filter(o => !(o.kind === "caption" && o.auto));
  P.clips.forEach((c, i) => {
    const m = (c.label || "").match(/["“”]([^"“”]{3,})["“”]?/); if (!m) return;
    const chunks = chunkText(m[1].trim()); if (!chunks.length) return;
    const total = chunks.reduce((a, x) => a + x.length, 0), d = c.out - c.in; let t = starts[i];
    for (const ch of chunks){ const dd = d * ch.length / total; P.overlays.push({ id: uid(), kind: "caption", start: r3(t), dur: r3(Math.max(MIN_CLIP, dd)), text: ch, track: 0, auto: true }); t += dd; n++; }
  });
  commit(); renderTimeline(); renderInspector(); player.invalidate();
  toast(n ? `${n} captions created from the quoted lines. Check their timing.` : "No clip description has a quoted line.", n ? "ok" : "warn");
}

/* ---------- Rodapé: o Gerador de Rodapé abre numa aba própria; "Add to video" traz o PNG para a timeline ---------- */
let footerTarget = null;          // id da sobreposição de rodapé sendo editada (null = novo)
async function footerUrl(){
  // no GitHub Pages usa o gerador publicado (mesmo site, logos sempre atualizados); senão, a cópia em rodape/
  if (!IN_ARTIFACT && /github\.io$/.test(location.hostname)){
    try { const r = await fetch("../GeradorRodapeTribe/logos/logos.json", { cache: "no-cache" }); if (r.ok) return "../GeradorRodapeTribe/"; } catch (e) {}
  }
  return "rodape/index.html";
}
async function openFooter(targetId = null){
  footerTarget = targetId;
  const f = $("footFrame");
  if (IN_ARTIFACT){ f.hidden = true; $("footNote").hidden = false; $("footAdd").hidden = true; }
  else if (!f.getAttribute("src")){ const u = await footerUrl(); f.src = u; log("info", `gerador de rodapé: ${u}`); }
  setView(4);
}

/* ---------- Lettering: o Gerador de Lettering abre numa aba da edição ----------
   O gerador salva tudo no navegador (localStorage "gerador-lettering-v4"); como fica no mesmo site,
   "Add to video" lê esse estado e cria (ou atualiza) o lettering na timeline. */
const LET_KEY = "gerador-lettering-v4";
const LET_SKIP = ["res", "fps", "fname", "fitAuto", "pos", "offX", "offY", "dur"];
let letTarget = null;
async function letteringUrl(){
  if (!IN_ARTIFACT && /github\.io$/.test(location.hostname)){
    try { const r = await fetch("../GeradorLettering/index.html", { method: "HEAD", cache: "no-cache" }); if (r.ok) return "../GeradorLettering/"; } catch (e) {}
  }
  return "lettering/index.html";
}
async function openLetteringGen(targetId = null){
  letTarget = targetId;
  const o = targetId && P.overlays.find(x => x.id === targetId);
  const label = o ? "Update lettering" : "Add to video";
  $("letAdd").textContent = label; $("letAddLabel").textContent = label;
  const f = $("letFrame");
  if (IN_ARTIFACT){ f.hidden = true; $("letNote").hidden = false; $("letAdd").hidden = true; }
  else {
    if (o){ try { const cur = JSON.parse(localStorage.getItem(LET_KEY) || "{}"); localStorage.setItem(LET_KEY, JSON.stringify({ ...cur, ...o.L })); } catch (e) {} }
    const u = await letteringUrl();
    if (!f.getAttribute("src") || o) f.src = u + (o ? (u.includes("?") ? "&" : "?") + "t=" + Date.now() : "");
    log("info", `gerador de lettering: ${u}`);
  }
  setView(5);
}
$("letBasic").addEventListener("click", () => { ensureProject(); setView(2); addLettering(player.T); });
/* estado atual do Gerador de Lettering (ele salva no navegador a cada mudança) */
function generatorLettering(){
  const read = () => { try { return JSON.parse(localStorage.getItem(LET_KEY) || "null"); } catch (e) { return null; } };
  let st = read();
  if (!st){                                                    // gerador aberto mas ainda sem nenhuma mudança: pede para ele gravar o estado que está na tela
    try { const d = $("letFrame").contentWindow?.document, el = d?.querySelector("textarea, input[type=text], input:not([type])"); if (el){ el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); st = read(); } } catch (e) {}
  }
  if (!st) return null;
  const L = { ...L_DEFAULTS }; for (const k in st) if (!LET_SKIP.includes(k)) L[k] = st[k];
  L.exitOn = st.exitOn ?? true;
  return L;
}
$("letAdd").addEventListener("click", () => {
  ensureProject();
  const L = generatorLettering();
  if (!L){ toast("Build the lettering in the generator first.", "warn"); return; }
  const o = letTarget && P.overlays.find(x => x.id === letTarget);
  setView(2);
  if (o){ o.L = L; commit(); renderTimeline(); select({ type: "ov", id: o.id }); renderInspector(); player.invalidate(); toast("Lettering updated.", "ok"); }
  else { addLettering(letInsert?.T ?? player.T, letInsert?.track, L); letInsert = null; toast("Lettering added at the cursor.", "ok"); }
  log("ok", `lettering do gerador: ${(L.title || "").split("\n")[0]}`);
});
$("letSave").addEventListener("click", async () => {
  const L = generatorLettering();
  if (!L || !String(L.title || "").trim()){ toast("Build the lettering in the generator first.", "warn"); return; }
  await saveLetteringToDB(L, $("letSave"));
});
async function saveLetteringToDB(L, btn){
  if (btn) btn.disabled = true;
  try {
    if (!db.loaded) await loadDB();
    const r = await addToDB(L);
    const nm = entryName(r.entry);
    if (r.dup) toast(`"${nm}" is already in the library.`, "ok");
    else if (r.where === "local") toast(`"${nm}" saved in this browser only: the shared library isn't connected yet (see Assets, on the left).`, "warn");
    else toast(`"${nm}" saved to the lettering library.`, "ok");
    log("ok", `banco de letterings: ${nm} (${r.dup ? "já existia" : r.where})`);
  } catch (err){ log("erro", "banco de letterings:", err); toast("Couldn't save to the library: " + (err.message || err), "warn"); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------- Versões da mídia por formato: um arquivo para Reels, outro para Square e outro para Wide ---------- */
let varTarget = null, varFid = null;
const aspectMatch = (m, fid) => m?.w && Math.abs(m.w / m.h - FORMATS[fid].W / FORMATS[fid].H) / (FORMATS[fid].W / FORMATS[fid].H) < 0.03;
function openVariants(o){
  if (!o || (o.kind !== "image" && o.kind !== "video")) return;
  varTarget = o.id; renderVariants(); openModal("varDlg");
}
function renderVariants(){
  const o = P.overlays.find(x => x.id === varTarget); if (!o){ closeModal("varDlg"); return; }
  $("varGrid").innerHTML = FORMAT_IDS.map(fid => {
    const F_ = FORMATS[fid], own = !!o.mediaBy?.[fid], m = media.get(mediaIdOf(o, fid)), cover = fitOf(o, fid) === "cover";
    const match = aspectMatch(m, fid), short = m?.kind === "video" && m.duration < (o.in || 0) + o.dur - 0.05;
    return `<div class="varcard" data-vf="${fid}">
      <div class="row between"><b>${F_.label}</b><span class="tag ${own ? "own" : ""}">${own ? "own file" : "original"}</span></div>
      <div class="varframe${cover ? " cover" : ""}" data-vload="${fid}" style="aspect-ratio:${F_.W}/${F_.H};max-width:${Math.round(300 * F_.W / F_.H)}px" role="button" tabindex="0" aria-label="Load ${F_.label} file">
        ${m?.thumb ? `<img src="${m.thumb}" alt="">` : `<span class="ph">No preview</span>`}
      </div>
      <span class="meta" title="${esc(m?.name || "")}">${esc(m?.name || "")}${m?.w ? ` · ${m.w}×${m.h}` : ""}${m?.duration ? ` · ${fmtTime(m.duration)}` : ""}</span>
      <div class="row">${m?.w ? `<span class="tag ${match ? "ok" : "warn"}">${match ? "✓ " + F_.short : "file is not " + F_.short}</span>` : ""}${short ? `<span class="tag warn">shorter than the item</span>` : ""}</div>
      <div class="row"><button class="seg" data-vload="${fid}">${own ? "Replace" : "Load " + F_.short + " file"}</button>${own ? `<button class="seg" data-vreset="${fid}">Use original</button>` : ""}</div>
    </div>`;
  }).join("");
}
async function setVariant(fid, file){
  const o = P.overlays.find(x => x.id === varTarget); if (!o || !file) return;
  const m = await addMediaFile(file); if (!m) return;
  if (m.kind !== o.kind){ toast(`This item is ${o.kind === "video" ? "a video" : "an image"}: load ${o.kind === "video" ? "a video" : "an image"} for the ${FORMATS[fid].label} version too.`, "warn"); return; }
  o.mediaBy = { ...o.mediaBy, [fid]: m.id };
  const bm = media.get(o.mediaId); if (bm) bm.by = { ...bm.by, [fid]: m.id };   // a mídia lembra das suas versões
  if (aspectMatch(m, fid)) o.fitBy = { ...o.fitBy, [fid]: "cover" };     // arquivo feito para o formato: tela cheia
  if (m.kind === "video" && m.duration < (o.in || 0) + o.dur - 0.05) toast(`The ${FORMATS[fid].short} file is shorter than the item: it holds its last frame at the end.`, "warn");
  commit(); renderDock(); renderTimeline(); renderInspector(); renderVariants(); player.invalidate(); player.seek(player.T);
  log("ok", `versão ${fid} da mídia: ${m.name}`);
}
$("varGrid").addEventListener("click", e => {
  const r = e.target.closest("[data-vreset]");
  if (r){ const o = P.overlays.find(x => x.id === varTarget); if (o?.mediaBy){ delete o.mediaBy[r.dataset.vreset]; const bm = media.get(o.mediaId); if (bm?.by){ delete bm.by[r.dataset.vreset]; if (!Object.keys(bm.by).length) delete bm.by; } if (o.fitBy) delete o.fitBy[r.dataset.vreset]; commit(); renderTimeline(); renderInspector(); renderVariants(); player.invalidate(); } return; }
  const l = e.target.closest("[data-vload]"); if (!l) return;
  varFid = l.dataset.vload; $("fileVariant").click();
});
$("varGrid").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".varframe")){ e.preventDefault(); e.target.click(); } });
$("fileVariant").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f && varFid) setVariant(varFid, f); });
$("varGrid").addEventListener("dragover", e => { const c = e.target.closest(".varcard"); if (!c) return; e.preventDefault(); $("varGrid").querySelectorAll(".over").forEach(x => x.classList.remove("over")); c.classList.add("over"); });
$("varGrid").addEventListener("dragleave", e => { e.target.closest(".varcard")?.classList.remove("over"); });
$("varGrid").addEventListener("drop", e => { const c = e.target.closest(".varcard"); if (!c) return; e.preventDefault(); c.classList.remove("over"); setVariant(c.dataset.vf, e.dataTransfer.files[0]); });

/* ---------- Banco de letterings: lista, busca e área do administrador ---------- */
function dbModeText(){
  const n = db.items.filter(x => !x.local).length, loc = db.items.filter(x => x.local).length;
  const base = `${n} lettering${n === 1 ? "" : "s"} in the library${loc ? ` · ${loc} saved in this browser only` : ""}. `;
  if (IN_ARTIFACT) return base + "In this artifact the GitHub library is blocked: what you save here stays only in this preview.";
  if (isAdmin()) return base + "You are the administrator: you can edit (Edit) and delete (Delete) each lettering.";
  if (db.workerUrl) return base + "Anyone can add (Save to library button, in the Lettering tab). Only the administrator edits and deletes.";
  return base + "The shared library doesn't accept letterings from people without the key yet: the administrator needs to connect the Worker (admin area, below). Until then, what is saved stays in this browser only.";
}
function renderDB(){
  $("dbMode").textContent = (db.error ? `Couldn't read the library right now (${db.error}). ` : "") + dbModeText();
  const res = searchDB($("dbSearch").value), adm = isAdmin();
  $("dbList").innerHTML = res.length ? res.map(e => `<div class="dbrow" data-id="${esc(e.id)}">
      <div><b>${esc(entryName(e))}${e.local ? '<span class="tag">this browser only</span>' : ""}</b><span>${esc(String(e.L?.desc || "").replace(/\n/g, " "))}${e.L?.crmNum ? " · CRM " + esc(e.L.crmUF || "") + " " + esc(e.L.crmNum) : ""}</span></div>
      <div class="row">${built ? `<button class="seg" data-dbact="use">Use</button>` : ""}${adm && !e.local ? `<button class="seg" data-dbact="edit">Edit</button>` : ""}${adm || e.local ? `<button class="seg" data-dbact="del">Delete</button>` : ""}</div>
    </div>`).join("") : `<div class="none hint">${!db.loaded ? "Carregando…" : db.items.length ? "Nothing found." : "No letterings yet. Create one in the Lettering tab and click Save to library."}</div>`;
  $("admOff").hidden = adm; $("admOn").hidden = !adm; $("admWorker").hidden = !adm;
  if (adm){ $("admWho").textContent = "Conectado" + (db.admin.login ? " como " + db.admin.login : "") + "."; $("admWorkerUrl").value = db.workerUrl || ""; $("admPublish").hidden = !db.items.some(x => x.local); }
}
async function openDB(){
  openModal("dbDlg"); renderDB(); if (!$("assetMed").hidden){ renderBank(); renderSiteMedia(); }
  try { await loadDB(); } catch (e){ db.error = e.message; }
  renderDB();
}
$("railDB").addEventListener("click", openDB);
$("dbSearch").addEventListener("input", renderDB);
$("dbReload").addEventListener("click", async () => { $("dbReload").disabled = true; try { await loadDB(); } catch (e){ db.error = e.message; } renderDB(); $("dbReload").disabled = false; });
$("dbList").addEventListener("click", async e => {
  const b = e.target.closest("[data-dbact]"); if (!b) return;
  const id = b.closest("[data-id]").dataset.id, en = db.items.find(x => x.id === id); if (!en) return;
  const act = b.dataset.dbact, msg = $("admMsg");
  if (act === "use"){ closeModal("dbDlg"); addLettering(player.T, undefined, { ...L_DEFAULTS, ...en.L, exitOn: en.L?.exitOn ?? true }); return; }
  if (act === "edit"){                      // formulário de alteração (só administrador)
    const row = b.closest(".dbrow"), L = en.L || {};
    const rq = (Array.isArray(L.rqes) ? L.rqes : []).filter(r => r.num).map(r => (r.esp ? r.esp + " – " : "") + r.num).join("\n");
    row.classList.add("editing");
    row.innerHTML = `<div class="fields" style="grid-column:1/-1">
        <div class="f full"><label>Name</label><input data-e="title" type="text" value="${esc(String(L.title || entryName(en)).replace(/\n/g, " "))}"></div>
        <div class="f full"><label>Descrição</label><textarea data-e="desc" rows="4">${esc(L.desc || "")}</textarea></div>
        <div class="f"><label>CRM (number)</label><input data-e="crmNum" type="text" value="${esc(L.crmNum || "")}"></div>
        <div class="f"><label>UF do CRM</label><select data-e="crmUF"><option value="">—</option>${UFS.map(u => `<option${u === L.crmUF ? " selected" : ""}>${u}</option>`).join("")}</select></div>
        <div class="f full"><label>RQEs (um por linha: "Specialty – number" ou só o número)</label><textarea data-e="rqes" rows="2">${esc(rq)}</textarea></div>
        <div class="f"><label>Marca</label><select data-e="brand">${BRANDS.map(x => `<option value="${x.id}"${x.id === (L.brand || "tribemd") ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
        <div class="f"><label>Posição do CRM</label><select data-e="crmPos"><option value="above"${L.crmPos !== "below" && L.crmPos !== "side" ? " selected" : ""}>Acima da descrição</option><option value="below"${L.crmPos === "below" ? " selected" : ""}>Abaixo da descrição</option><option value="side"${L.crmPos === "side" ? " selected" : ""}>Ao lado do nome</option></select></div>
      </div>
      <div class="row end" style="grid-column:1/-1"><button class="seg" data-dbact="cancel">Cancel</button><button class="primary" data-dbact="save">Save changes</button></div>`;
    row.querySelector('[data-e="title"]').focus(); return;
  }
  if (act === "cancel"){ renderDB(); return; }
  if (act === "save"){
    const row = b.closest(".dbrow"), v = k => row.querySelector(`[data-e="${k}"]`).value, msg2 = $("admMsg");
    const title = v("title").trim(); if (!title){ setStatus(msg2, "The name can't be empty.", "warn"); return; }
    const rqes = v("rqes").split("\n").map(l => l.trim()).filter(Boolean).map(l => { const m = /^(.*?)[\s–—:-]*([\d.]+)\s*$/.exec(l); return m ? { esp: m[1].replace(/\s*(rqe|nº|n\.)\s*$/i, "").trim(), num: m[2].replace(/\D/g, "") } : null; }).filter(r => r && r.num);
    const brand = BRANDS.find(x => x.id === v("brand")) || BRANDS[0], crmNum = v("crmNum").trim();
    const L = { ...en.L, title, desc: v("desc").replace(/[ \t]+$/gm, "").trim(), crmNum, crmUF: v("crmUF"), rqes: rqes.length ? rqes : [{ esp: "", num: "" }], crmShow: !!(crmNum || rqes.length), crmPos: v("crmPos"), brand: brand.id, ...brand.v };
    b.disabled = true; setStatus(msg2, "Salvando…");
    try { await editInDB(id, title, L); await loadDB(); setStatus(msg2, `"${title}" alterado.`, "ok"); }
    catch (err){ setStatus(msg2, "Error: " + (err.message || err), "err"); b.disabled = false; return; }
    renderDB(); return;
  }
  if (act === "ren"){
    const row = b.closest(".dbrow"), box = row.firstElementChild;
    box.innerHTML = `<input type="text" value="${esc(entryName(en))}" aria-label="New name">`;
    b.textContent = "Save"; b.dataset.dbact = "ren2"; box.querySelector("input").focus(); return;
  }
  b.disabled = true;
  try {
    if (act === "ren2"){ const nm = b.closest(".dbrow").querySelector("input").value.trim(); if (!nm) throw new Error("the name can't be empty"); await renameInDB(id, nm); setStatus(msg, `Renamed to "${nm}".`, "ok"); }
    if (act === "del"){ if (!confirm(`Delete "${entryName(en)}" from the library?`)){ b.disabled = false; return; } await removeFromDB(id); setStatus(msg, `"${entryName(en)}" deleted.`, "ok"); }
    await loadDB();
  } catch (err){ setStatus(msg, "Error: " + (err.message || err), "err"); }
  renderDB();
});
$("admConnect").addEventListener("click", async () => {
  const t = $("admToken").value.trim(), msg = $("admMsg");
  if (!t){ setStatus(msg, "Paste the GitHub key.", "warn"); return; }
  $("admConnect").disabled = true; setStatus(msg, "Conectando…");
  try { await connectAdmin(t, $("admRemember").checked); $("admToken").value = ""; setStatus(msg, "Connected. Changes become commits in the repository.", "ok"); }
  catch (err){ setStatus(msg, "Couldn't connect: " + (err.message || err), "err"); }
  $("admConnect").disabled = false; renderDB();
});
$("admOut").addEventListener("click", async () => { disconnectAdmin(); setStatus($("admMsg"), "Disconnected. The key was removed from this browser."); try { await loadDB(); } catch (e) {} renderDB(); });
$("admPublish").addEventListener("click", async () => { try { const n = await publishLocals(); setStatus($("admMsg"), `${n} lettering(s) uploaded to the library.`, "ok"); } catch (err){ setStatus($("admMsg"), "Error: " + (err.message || err), "err"); } renderDB(); });
$("admWorkerSave").addEventListener("click", async () => {
  try { await setWorkerUrl($("admWorkerUrl").value); setStatus($("admMsg"), $("admWorkerUrl").value.trim() ? "Worker address saved: in 1 to 2 minutes everyone can add letterings." : "Worker desligado.", "ok"); }
  catch (err){ setStatus($("admMsg"), "Error: " + (err.message || err), "err"); }
  renderDB();
});

$("footImport").addEventListener("click", () => $("fileFooter").click());
$("fileFooter").addEventListener("change", async e => { const f = e.target.files[0]; e.target.value = ""; if (f){ const m = await addMediaFile(f); if (m) placeFooter(m); } });
/* coloca (ou troca) o PNG do rodapé na timeline */
function placeFooter(m){
  const old = footerTarget && P.overlays.find(o => o.id === footerTarget);
  // rodapé: tamanho real do PNG (o lado menor dos três formatos é 1080 px) e apoiado embaixo em cada formato
  const rs = r3(Math.min(0.9, m.w / 1080)), footRel = fid => { const f = FORMATS[fid], h = rs * 1080 * m.h / m.w; return { rx: 0.5, ry: +((f.H - (fid === "reels" ? 150 : 50) - h / 2) / f.H).toFixed(4), rs }; };
  if (old){ old.mediaId = m.id; old.rel = footRel("reels"); old.custom = { square: footRel("square"), wide: footRel("wide") }; }
  else {
    const total = totalDuration(P);
    const o = { id: uid(), kind: "image", footer: true, mediaId: m.id, start: 0, dur: r3(total), in: 0, track: freeTrack(0, total), fit: "free",
      rel: footRel("reels"), custom: { square: footRel("square"), wide: footRel("wide") }, opacity: 1, fadeIn: 0, fadeOut: 0 };
    P.overlays.push(o); footerTarget = o.id;
  }
  normalize(); commit(); goStep(2);
  select({ type: "ov", id: footerTarget }); renderTimeline(); player.seek(Math.min(player.T, totalDuration(P) - 0.01));
  log("ok", `rodapé adicionado: ${m.w}×${m.h}`); toast("Footer added to the video.", "ok");
}
$("footAdd").addEventListener("click", async () => {
  ensureProject();
  const w = $("footFrame").contentWindow;
  if (!w || typeof w.exportCanvas !== "function"){ toast("The footer generator is still loading.", "warn"); return; }
  let c;
  try { if (typeof w.readyToExport === "function") await w.readyToExport(); c = w.exportCanvas(); } catch (e){ c = null; }
  if (!c || !c.width || !c.height){ toast("Add at least one logo to the footer.", "warn"); return; }
  const blob = await new Promise(r => c.toBlob(r, "image/png"));
  let nm = "rodapé"; try { nm = w.downloadName() || nm; } catch (e) {}
  const m = await addMediaFile(new File([blob], nm + ".png", { type: "image/png" }));
  if (m) placeFooter(m);
});

/* Legendas automáticas: transcreve a fala de cada corte (no navegador) e substitui as legendas automáticas.
   Legendas escritas à mão são mantidas. */
let capBusy = false;
function capStatus(msg, busy){ const el = $("capStatus"); el.hidden = !msg; el.textContent = msg || ""; el.classList.toggle("busy", !!busy); }
async function runAutoCaptions(){
  if (needSource()) return;
  if (IN_ARTIFACT){
    // o artefato do Claude bloqueia o download do modelo de fala (Hugging Face); na versão do GitHub Pages funciona
    capStatus("Auto captions don't run inside the Claude artifact (it blocks the speech model download). Use the GitHub Pages version.");
    log("aviso", "legendas automáticas indisponíveis no artefato: o download do modelo é bloqueado");
    return;
  }
  if (capBusy) return; capBusy = true;
  const model = $("capModel").value;
  try {
    capStatus("Preparing audio…", true);
    const buf = mainBufPromise ? await mainBufPromise : null;
    if (!buf){ capStatus("No readable audio in this video: auto captions skipped."); return; }
    const clips = P.clips.map(c => ({ id: c.id, in: c.in, out: c.out }));
    if (isGroq(model) && !getGroqKey()){ capStatus("Add your Groq API key in step 1 to use Groq captions."); return; }
    log("info", `legendas automáticas: ${clips.length} corte(s), modelo ${model.split("/").pop()}`);
    const t0 = performance.now();
    // trechos vizinhos no original (um corte picado sem os respiros) viram um bloco só: menos pedidos e palavras inteiras
    const blocks = [], bi = clips.map(c => { const g = blocks.at(-1); if (g && c.in >= g.out - 0.01 && c.in - g.out <= 6){ g.out = Math.max(g.out, c.out); return blocks.length - 1; } blocks.push({ in: c.in, out: c.out }); return blocks.length - 1; });
    const perBlock = await transcribeRanges(P.source.file, buf, blocks, model, msg => capStatus(msg, true));
    const perClip = clips.map((c, j) => perBlock[bi[j]]);
    // os cortes podem ter mudado durante a transcrição: usa a timeline atual e só as palavras dentro de cada corte
    P.overlays = P.overlays.filter(o => !(o.kind === "caption" && o.auto));
    const starts = clipStarts(P); let n = 0;
    P.clips.forEach((c, i) => {
      const j = clips.findIndex(x => x.id === c.id); if (j < 0) return;
      const words = perClip[j].filter(w => w.s >= c.in - 0.05 && w.s < c.out);
      for (const g of groupWords(words)){
        const s0 = Math.max(g.s, c.in), e0 = Math.min(g.e, c.out); if (e0 - s0 < 0.15) continue;
        const shift = g.s - s0;
        P.overlays.push({ id: uid(), kind: "caption", auto: true, track: 0, start: r3(starts[i] + s0 - c.in), dur: r3(e0 - s0), text: g.text, words: g.words.map(w => ({ w: w.w, t: Math.max(0, +(w.t + shift).toFixed(3)) })) });
        n++;
      }
    });
    normalize(); commit(); renderTimeline(); player.invalidate(); if (!sel) renderInspector();
    const secs = ((performance.now() - t0) / 1000).toFixed(0);
    capStatus(n ? `${n} captions generated (${secs}s). Review the text before exporting.` : "No speech detected.");
    log(n ? "ok" : "aviso", `legendas automáticas: ${n} legendas em ${secs}s`);
    setTimeout(() => { if (!capBusy) capStatus(""); }, 8000);
  } catch (err){
    log("erro", "legendas automáticas falharam:", err);
    capStatus("Auto captions failed: " + (err.message || err) + ". Open Debug for details.");
  } finally { capBusy = false; }
}
$("fileMedia").addEventListener("change", async e => {
  let T = player.T;
  // sem projeto: um vídeo escolhido aqui vira o vídeo principal; imagens e áudio começam um projeto sem vídeo principal
  if (!built){ const v = [...e.target.files].find(f => guessKind(f) === "video"); if (v){ e.target.value = ""; takeSource(v); return; } ensureProject(); T = 0; }
  for (const f of e.target.files){ const m = await addMediaFile(f); if (m){ placeMedia(m, T); } }
  e.target.value = "";
});
$("fileSfx").addEventListener("change", async e => { const fs = [...e.target.files]; e.target.value = ""; let T = player.T; for (const f of fs){ const m = await addMediaFile(f, true); if (m){ addAudio(m, T, null, true); T += 0; } } });
$("fileMusic").addEventListener("change", async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; const m = await addMediaFile(f, true); if (!m) return;
  const seg = sel?.type === "music" ? selObj() : null; if (!seg || seg.link){ addAudio(m, player.T); return; }
  seg.mediaId = m.id; seg.in = 0; if (m.duration) seg.dur = r3(Math.max(MIN_CLIP, Math.min(seg.dur, m.duration)));   // mesmo lugar, volume e fades; só muda o arquivo
  normalize(); commit(); renderTimeline(); renderInspector(); });

/* ================= timeline ================= */
const tl = $("tl"), heads = $("tlHeads"), scroll = $("tlScroll"), content = $("tlContent");
const RULER = 26, ROW_H = { kf: 22, cap: 36, ov: 42, newrow: 30, zoom: 30, video: 46, music: 52 };
const ruler = document.createElement("div"); ruler.className = "ruler";
const rowsLayer = document.createElement("div");
const itemsLayer = document.createElement("div"); itemsLayer.style.cssText = "position:absolute;left:0;right:0;top:0;bottom:0;pointer-events:none";
const playhead = document.createElement("div"); playhead.className = "playhead";
const insMark = document.createElement("div"); insMark.className = "ins"; insMark.hidden = true;
const snapLine = document.createElement("div"); snapLine.className = "snapline"; snapLine.hidden = true;
content.append(ruler, rowsLayer, itemsLayer, playhead, insMark, snapLine);
const itemEls = new Map();
let rowsKey = "", rulerKey = "", rowGeom = [];

function rowsDesc(){
  const maxT = P.overlays.reduce((a, o) => o.kind === "caption" ? a : Math.max(a, o.track), -1);
  const n = Math.max(1, maxT + 1);
  const nC = capRowCount(), rows = [];
  for (let t = nC - 1; t >= 0; t--) rows.push({ key: "cap:" + t, cls: "cap", capTrack: t, label: nC > 1 ? `Captions ${t + 1}` : "Captions" });
  rows.push({ key: "ov:" + n, cls: "ov newrow", track: n, label: "" });
  for (let t = n - 1; t >= 0; t--) rows.push({ key: "ov:" + t, cls: "ov", track: t, label: `Layer ${t + 1}` });
  rows.push({ key: "zoom", cls: "zoom", label: "Zoom" }, { key: "video", cls: "video", label: "Video" });
  if (P.clips.some(c => kfHas(c))) rows.push({ key: "kf", cls: "kf", label: "Keyframes" });   // faixa fina logo abaixo do vídeo: só existe quando há animação neste formato
  rows.push( { key: "vaud", cls: "music vaud", label: "Video audio" });
  // camadas de áudio, todas iguais: as usadas e mais uma vazia para soltar
  const nA = Math.max(-1, ...musicSegs(P).map(m => m.track || 0));
  for (let t = 0; t <= nA + 1; t++) rows.push({ key: "au:" + t, cls: "music", atrack: t, label: `Audio ${t + 1}` });
  let y = RULER;
  for (const r of rows){ r.h = ROW_H[r.cls.includes("newrow") ? "newrow" : r.cls.split(" ")[0]]; r.y = y; y += r.h; }
  return rows;
}
function rowFor(key){ return rowGeom.find(r => r.key === key); }
function rowAtY(y){ return rowGeom.find(r => y >= r.y && y < r.y + r.h) || null; }

function tickStep(){ for (const s of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200]) if (s * pps >= 64) return s; return 14400; }
/* zoom da timeline em px por segundo: vai de muito longe (um vídeo de horas cabe na tela) até bem perto.
   O controle deslizante anda em escala logarítmica, para ter a mesma "pegada" perto e longe. */
const PPS_MIN = 0.02, PPS_MAX = 300;
function setPps(v){ pps = clamp(v, PPS_MIN, PPS_MAX); const z = $("zoom"); if (z) z.value = Math.round(Math.log(pps / PPS_MIN) / Math.log(PPS_MAX / PPS_MIN) * 1000); }
const sliderPps = v => PPS_MIN * (PPS_MAX / PPS_MIN) ** (v / 1000);
function renderTimeline(forceWaves){
  const total = totalDuration(P);
  const cw = Math.max(scroll.clientWidth, Math.ceil((total + 6) * pps));
  content.style.width = cw + "px";
  // linhas (refeitas só quando a estrutura muda; os itens ficam numa camada própria e não são recriados)
  rowGeom = rowsDesc();
  const rk = rowGeom.map(r => r.key).join(",");
  if (rk !== rowsKey){
    rowsKey = rk;
    rowsLayer.innerHTML = rowGeom.map(r => `<div class="trow ${r.cls}" data-row="${r.key}" style="height:${r.h}px"></div>`).join("");
    heads.innerHTML = `<div class="rhead" style="height:${RULER}px">Time</div>` + rowGeom.map(r => `<div class="head" style="height:${r.h}px">${r.label}</div>`).join("");
  }
  content.style.height = (rowGeom.at(-1).y + rowGeom.at(-1).h) + "px";
  // régua
  const step = tickStep(), rkey = step + "|" + cw + "|" + pps;
  if (rkey !== rulerKey){
    rulerKey = rkey;
    const html = []; const minor = step / 5;
    for (let t = 0; t * pps < cw; t += minor){
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      html.push(`<span class="tick${major ? "" : " minor"}" style="left:${(t * pps).toFixed(1)}px">${major ? fmtTime(t, step < 1 ? 1 : 0) : ""}</span>`);
    }
    ruler.innerHTML = html.join("");
  }
  // itens
  const seen = new Set();
  const starts = clipStarts(P);
  P.clips.forEach((c, i) => {
    seen.add(c.id);
    const el = itemEl(c.id, "clip", "clip");
    place(el, starts[i], c.out - c.in, "video");
    el.querySelector(".lbl").textContent = `${i + 1}. ${c.label || "Clip"}`;
    el.querySelector(".sub").textContent = `${fmtTime(c.in, 1)}–${fmtTime(c.out, 1)}`;
    // som do corte: item próprio na faixa Video audio (fades, volume e mudo iguais aos das faixas de áudio); anda sempre junto com o corte
    const aid = "a:" + c.id; seen.add(aid);
    const ae = itemEl(aid, "caud", "music caud"); ae.dataset.cid = c.id;
    place(ae, starts[i], c.out - c.in, "vaud");
    ae.querySelector(".lbl").textContent = `♪ ${i + 1}. ${c.label || "Clip"}`;
    ae.querySelector(".sub").textContent = c.mute ? "muted" : `vol ${Math.round((c.vol ?? 1) * 100)}%`;
    ae.classList.toggle("muted", !!c.mute); muteBtn(ae, c, "clip");
    wave(ae, mainPeaks, c.in, c.out, "#0e100f", forceWaves);
    envelope(ae, c.out - c.in, c.aFadeIn || 0, c.aFadeOut || 0, c.vol ?? 1);
    el.style.setProperty("--fi", ((c.fadeIn || 0) * pps).toFixed(1) + "px"); el.style.setProperty("--fo", ((c.fadeOut || 0) * pps).toFixed(1) + "px");
  });
  for (const z of P.zooms || []){
    seen.add(z.id);
    const ze = itemEl(z.id, "zoom", "zoom"); place(ze, z.start, z.dur, "zoom");
    ze.querySelector(".lbl").textContent = `⤢ ${z.from > 1.001 ? "+" + Math.round((z.from - 1) * 100) + "% → " : ""}+${Math.round((z.amount - 1) * 100)}% · ${z.follow === "face" ? "face" : z.follow === "custom" ? "point" : "center"}`;
  }
  for (const o of P.overlays){
    seen.add(o.id);
    const el = itemEl(o.id, "ov", o.kind);
    place(el, o.start, o.dur, o.kind === "caption" ? "cap:" + (o.track || 0) : "ov:" + o.track);
    const name = o.kind === "caption" ? (o.text || "Caption").replace(/\s+/g, " ") : o.kind === "lettering" ? "Aa · " + (o.L.title || "Lettering").split("\n")[0] : (media.get(mediaIdOf(o, fmt))?.name || "Media");
    const offl = (o.kind === "image" || o.kind === "video") && !!media.get(mediaIdOf(o, fmt))?.offline;
    el.classList.toggle("offline", offl);
    el.querySelector(".lbl").textContent = (offl ? "⚠ offline · " : o.audio ? "🔗 " : "") + name;
    el.querySelector(".sub").textContent = o.dur.toFixed(1) + "s";
    if (o.kind === "video") muteBtn(el, o.audio ? musicSegs(P).find(x => x.id === o.audio) : null);
  }
  for (const mu of musicSegs(P)){
    const m = media.get(mu.mediaId), id = mu.id;
    seen.add(id);
    const el = itemEl(id, "music", "music");
    place(el, mu.start, mu.dur, "au:" + (mu.track || 0));
    el.classList.toggle("offline", !!m?.offline);
    el.querySelector(".lbl").textContent = (m?.offline ? "⚠ offline · " : mu.link ? "🔗 " : "♪ ") + (m?.name || "Audio");
    el.querySelector(".sub").textContent = mu.mute ? "muted" : `vol ${Math.round(mu.vol * 100)}%`;
    el.classList.toggle("muted", !!mu.mute); muteBtn(el, mu);
    wave(el, m?.peaks, mu.in, mu.in + mu.dur, "#0e100f", forceWaves);
    envelope(el, mu.dur, mu.fadeIn, mu.fadeOut, mu.vol);
  }
  for (const [id, el] of itemEls) if (!seen.has(id)){ el.remove(); itemEls.delete(id); }
  renderKfRow(starts);
  syncSelClasses();
  updatePlayhead(false);
  $("tcTotal").textContent = fmtTime(total, 1);
}
/* envelope de um item de áudio: sobe no fade in até a linha de volume e desce no fade out; posiciona as alças */
function envelope(el, dur, fadeIn, fadeOut, vol){
  {
    const w = dur * pps, fi = Math.min(w, fadeIn * pps), fo = Math.min(w, fadeOut * pps), hgt = ROW_H.music - 8;
    const vy = 2 + (1 - vol) * (hgt - 14);
    el.querySelector("svg.fades").innerHTML = `<path d="M0 ${hgt} L${fi} ${vy} L${w - fo} ${vy} L${w} ${hgt}" fill="rgba(14,16,15,.16)" stroke="#fff" stroke-width="1.5"/>`;
    // alças de fade: sempre um pouco para dentro da borda, para não disputar com o trim
    const fiX = clamp(fi, 9, Math.max(9, w / 2 - 9)), foX = clamp(w - fo, Math.min(w - 9, w / 2 + 9), w - 9);
    const fiE = el.querySelector(".fi"), foE = el.querySelector(".fo"), vE = el.querySelector(".vol");
    fiE.style.left = (fiX - 9) + "px"; fiE.style.top = (vy - 9) + "px"; fiE.hidden = w < 44;
    foE.style.left = (foX - 9) + "px"; foE.style.top = (vy - 9) + "px"; foE.hidden = w < 44;
    vE.style.left = (fiX + 12) + "px"; vE.style.width = Math.max(0, foX - fiX - 24) + "px"; vE.style.top = (vy - 7) + "px";
  }
}
/* alto-falante no canto do item: liga e desliga o som (no vídeo extra, age no som linkado a ele) */
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3l5-4v13l-5-4H4z"/>', SPK_ON = SPK + '<path d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/></svg>', SPK_OFF = SPK + '<path d="m16 9.5 5 5M21 9.5l-5 5"/></svg>';
function muteBtn(el, seg, kind = "seg"){
  const b = el.querySelector(".mute"); if (!b) return;
  b.hidden = !seg; if (!seg) return;
  const st = seg.mute ? "off" : "on"; if (b.dataset.st !== st){ b.dataset.st = st; b.innerHTML = seg.mute ? SPK_OFF : SPK_ON; }
  b.dataset[kind] = seg.id; b.classList.toggle("on", !!seg.mute); b.title = seg.mute ? "Unmute" : "Mute"; b.setAttribute("aria-label", b.title); b.setAttribute("aria-pressed", String(!!seg.mute));
}
function toggleMute(segId, clipId){
  const seg = clipId ? P.clips.find(c => c.id === clipId) : musicSegs(P).find(x => x.id === segId); if (!seg) return;
  if (seg.mute) delete seg.mute; else seg.mute = true;
  commit(); renderTimeline(); renderInspector();
}
function itemEl(id, type, kind){
  let el = itemEls.get(id);
  if (!el || el.dataset.kind !== kind){
    el?.remove();
    el = document.createElement("div");
    el.className = "item " + kind; el.dataset.id = id; el.dataset.type = type; el.dataset.kind = kind;
    el.style.pointerEvents = "auto";
    el.innerHTML = `${type === "music" || type === "caud" ? '<canvas class="wave"></canvas>' : ""}${type === "music" || type === "caud" ? '<svg class="fades"></svg><span class="fade fi" title="Fade in"></span><span class="fade fo" title="Fade out"></span><span class="vol" title="Volume: drag up or down"></span>' : ""}<span class="lbl"></span><span class="sub"></span>${type === "music" || kind === "video" || type === "caud" ? '<button class="mute" type="button" hidden></button>' : ""}<span class="h h-l" title="Trim in"></span><span class="h h-r" title="Trim out"></span>`;
    itemsLayer.appendChild(el); itemEls.set(id, el);
  }
  return el;
}
function place(el, start, dur, rowKey){
  const r = rowFor(rowKey) || rowGeom[0];
  el.style.left = (start * pps) + "px"; el.style.width = Math.max(4, dur * pps) + "px";
  el.style.top = (r.y + 4) + "px"; el.style.height = (r.h - 8) + "px"; el.style.bottom = "auto";
}
function wave(el, peaks, from, to, color, force){
  const c = el.querySelector("canvas.wave"); if (!c) return;
  const key = [Math.round(el.offsetWidth), from.toFixed(3), to.toFixed(3), peaks ? peaks.length : 0].join("|");
  if (!force && c.dataset.key === key) return;
  c.dataset.key = key; drawPeaks(c, peaks, from, to, color);
}
function updatePlayhead(follow){
  const x = player.T * pps; playhead.style.left = x + "px";
  if (follow){ const v = scroll.scrollLeft, w = scroll.clientWidth; if (x < v || x > v + w - 40) scroll.scrollLeft = Math.max(0, x - w * 0.2); }
}
function fitZoom(){
  const total = totalDuration(P); if (!total) return;
  setPps((scroll.clientWidth - 4) / (total + 6));              // a timeline inteira cabe na largura visível, por mais longa que seja
  renderTimeline(true); scroll.scrollLeft = 0;
}
$("zoom").addEventListener("input", e => { const x = player.T * pps - scroll.scrollLeft; pps = clamp(sliderPps(+e.target.value), PPS_MIN, PPS_MAX); renderTimeline(true); scroll.scrollLeft = player.T * pps - x; });
$("fit").addEventListener("click", fitZoom);
scroll.addEventListener("wheel", e => {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  const r = scroll.getBoundingClientRect(), px = e.clientX - r.left, t = (px + scroll.scrollLeft) / pps;
  setPps(pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
  renderTimeline(true); scroll.scrollLeft = t * pps - px;
}, { passive: false });
new ResizeObserver(() => built && renderTimeline(true)).observe(scroll);

function timeAtX(clientX){ return Math.max(0, (clientX - content.getBoundingClientRect().left) / pps); }
function yInContent(clientY){ return clientY - content.getBoundingClientRect().top; }

/* ---- encaixe magnético (início/fim dos itens, cursor e cortes) ---- */
function snapPoints(exclude){
  const pts = [0, totalDuration(P), player.T];             // cursor no instante em que o arraste começou
  let t = 0; for (const c of P.clips){ t += c.out - c.in; if (c.id !== exclude) pts.push(t); }
  for (const o of P.overlays) if (o.id !== exclude) pts.push(o.start, o.start + o.dur);
  for (const m of musicSegs(P)) if (m.id !== exclude) pts.push(m.start, m.start + m.dur);
  for (const z of P.zooms || []) if (z.id !== exclude) pts.push(z.start, z.start + z.dur);
  return pts;
}
function snapT(t, pts){ if (!snapOn) return null; const th = 8 / pps; let best = null; for (const p of pts) if (Math.abs(p - t) < th && (best == null || Math.abs(p - t) < Math.abs(best - t))) best = p; return best; }
function showSnap(t){ if (t == null){ snapLine.hidden = true; return; } snapLine.hidden = false; snapLine.style.left = (t * pps) + "px"; }

/* Legendas não ficam uma em cima da outra: a legenda arrastada para nas vizinhas.
   Se a borda arrastada está encostada na vizinha, as duas durações deslizam juntas (a emenda anda). */
function capNeighbors(o, group = []){
  const skip = new Set(group.map(g => g.o)), end = o.start + o.dur, TOUCH = 0.045;
  const caps = P.overlays.filter(x => x.kind === "caption" && x !== o && !skip.has(x) && (x.track || 0) === (o.track || 0));
  const prev = caps.filter(x => x.start + x.dur <= o.start + TOUCH).sort((a, b) => (b.start + b.dur) - (a.start + a.dur))[0] || null;
  const next = caps.filter(x => x.start >= end - TOUCH).sort((a, b) => a.start - b.start)[0] || null;
  const snap = x => x && { o: x, start: x.start, dur: x.dur, words: x.words ? JSON.parse(JSON.stringify(x.words)) : null, ref: x.ref ? JSON.parse(JSON.stringify(x.ref)) : null };
  return { prev: snap(prev), next: snap(next), rollPrev: !!prev && Math.abs(prev.start + prev.dur - o.start) <= TOUCH, rollNext: !!next && Math.abs(next.start - end) <= TOUCH, words: o.words ? JSON.parse(JSON.stringify(o.words)) : null, ref: o.ref ? JSON.parse(JSON.stringify(o.ref)) : null };
}
/* o começo da legenda mudou: os tempos por palavra (contados do começo) acompanham, para a fala continuar no mesmo lugar */
function shiftWords(o, words0, delta, ref0){
  if (words0) o.words = words0.map(w => ({ ...w, t: r3(Math.max(0, w.t - delta)) }));
  if (ref0) o.ref = ref0.map(w => ({ ...w, t: r3(Math.max(0, w.t - delta)) }));
}
/* ---- arrastar itens ---- */
let drag = null;
itemsLayer.addEventListener("pointerdown", e => {
  let it = e.target.closest(".item"); if (!it || e.button !== 0) return;
  const mb = e.target.closest(".mute"); if (mb){ e.preventDefault(); e.stopPropagation(); toggleMute(mb.dataset.seg, mb.dataset.clip); player.seek(player.T); return; }
  // som do vídeo principal: fades e volume são dele; o resto (mover, aparar, navalha, selecionar) age no corte
  if (it.dataset.type === "caud"){
    const c = P.clips.find(x => x.id === it.dataset.cid), cl = e.target.classList;
    if (c && e.target.closest(".fade, .vol") && tool !== "razor"){
      e.preventDefault(); e.stopPropagation(); select({ type: "clip", id: c.id });
      drag = { type: "caud", id: c.id, part: cl.contains("fi") ? "fi" : cl.contains("fo") ? "fo" : "vol", obj: c, group: [], x0: e.clientX, y0: e.clientY, orig: JSON.parse(JSON.stringify(c)), moved: false, el: it, pts: [] };
      it.setPointerCapture(e.pointerId); return;
    }
    it = itemEls.get(it.dataset.cid) || it; if (it.dataset.type === "caud") return;
  }
  // som linkado a um vídeo: mover, aparar ou cortar age no vídeo (o som acompanha); fades e volume continuam no som
  if (it.dataset.type === "music" && !e.target.closest(".fade, .vol")){
    const lk = musicSegs(P).find(m => m.id === it.dataset.id)?.link, ovEl = lk && itemEls.get(lk);
    if (ovEl) it = ovEl;
  }
  e.preventDefault(); e.stopPropagation();
  const type = it.dataset.type, id = it.dataset.id;
  if (tool === "razor"){
    const T = timeAtX(e.clientX);
    if (type === "zoom") return;                                 // a navalha não corta o zoom
    if (type === "clip") splitClipAt(T); else if (type === "ov") splitOverlayAt(P.overlays.find(o => o.id === id), T); else splitMusicAt(musicSegs(P).find(m => m.id === id), T);
    return;
  }
  const sObj = { type, id };
  if (e.shiftKey || e.ctrlKey || e.metaKey){ select(sObj, "toggle"); return; }
  if (multi.length > 1 && isSelKey(keyOf(sObj))) select(sObj, "keep"); else select(sObj);
  if (type === "clip" && multi.length < 2){ const i = P.clips.findIndex(c => c.id === id), st = clipStarts(P)[i], d = P.clips[i].out - P.clips[i].in; if (player.T < st || player.T >= st + d) player.seek(st + 0.001); }
  const cl = e.target.classList;
  const part = cl.contains("h-l") ? "l" : cl.contains("h-r") ? "r" : cl.contains("fi") ? "fi" : cl.contains("fo") ? "fo" : cl.contains("vol") ? "vol" : "move";
  const obj = type === "clip" ? P.clips.find(c => c.id === id) : type === "ov" ? P.overlays.find(o => o.id === id) : type === "zoom" ? P.zooms.find(z => z.id === id) : musicSegs(P).find(m => m.id === id);
  if (type === "zoom" && obj && (player.T < obj.start || player.T >= obj.start + obj.dur)) player.seek(obj.start + 0.001);   // mostra o ponto focal
  // mover em grupo: as outras sobreposições/trilha selecionadas andam junto
  const group = part === "move" && type !== "clip" && type !== "zoom" ? selItems().filter(x => x.type !== "clip" && x.o !== obj).map(x => ({ o: x.o, start: x.o.start })) : [];
  drag = { type, id, part, obj, group, mod: e.shiftKey || e.ctrlKey || e.metaKey, x0: e.clientX, y0: e.clientY, orig: JSON.parse(JSON.stringify(obj)), moved: false, el: it, pts: snapPoints(id) };
  if (type === "ov" && obj.kind === "caption") drag.cap = capNeighbors(obj, group);
  it.setPointerCapture(e.pointerId);
});
itemsLayer.addEventListener("pointermove", e => {
  if (!drag) return;
  const dxPx = e.clientX - drag.x0;
  if (!drag.moved && Math.abs(dxPx) < 3 && Math.abs(e.clientY - drag.y0) < 3) return;
  drag.moved = true;
  const dt = dxPx / pps, { obj: o, orig: g } = drag;
  let snapped = null, previewT = null;
  if (drag.type === "zoom"){
    // zoom: move e apara livre na camada dele; gruda nos cortes e para nos zooms vizinhos
    const zs = P.zooms.filter(z => z !== o), end = clipsDuration(P);
    const lo = Math.max(0, ...zs.filter(z => z.start + z.dur <= g.start + 1e-6).map(z => z.start + z.dur)), hi = Math.min(end, ...zs.filter(z => z.start >= g.start + g.dur - 1e-6).map(z => z.start));
    let snapped = null;
    if (drag.part === "move"){
      let st = g.start + dt; const s1 = snapT(st, drag.pts), s2 = snapT(st + g.dur, drag.pts);
      if (s1 != null){ st = s1; snapped = s1; } else if (s2 != null){ st = s2 - g.dur; snapped = s2; }
      o.start = r3(clamp(st, lo, Math.max(lo, hi - g.dur)));
    } else if (drag.part === "l"){
      let st = g.start + dt; const sn = snapT(st, drag.pts); if (sn != null){ st = sn; snapped = sn; }
      st = clamp(st, lo, g.start + g.dur - MIN_CLIP); o.start = r3(st); o.dur = r3(g.start + g.dur - st);
    } else {
      let en = g.start + g.dur + dt; const sn = snapT(en, drag.pts); if (sn != null){ en = sn; snapped = sn; }
      o.dur = r3(clamp(en, g.start + MIN_CLIP, hi) - g.start);
    }
    showSnap(snapped); renderTimeline(); fillInspector(); player.invalidate(); zoomThumbs(); return;   // as miniaturas seguem o começo e o fim do bloco
  }
  if (drag.type === "caud"){
    const d = o.out - o.in;
    if (drag.part === "fi") o.aFadeIn = r3(clamp((g.aFadeIn || 0) + dt, 0, d - (o.aFadeOut || 0)));
    else if (drag.part === "fo") o.aFadeOut = r3(clamp((g.aFadeOut || 0) - dt, 0, d - (o.aFadeIn || 0)));
    else o.vol = +clamp((g.vol ?? 1) - (e.clientY - drag.y0) / (ROW_H.music - 22), 0, 1).toFixed(2);
    showSnap(null); renderTimeline(); fillInspector(); player.seek(player.T); return;
  }
  if (drag.type === "clip"){
    const src = P.source.duration, starts = clipStarts(P), idx = P.clips.indexOf(o);
    if (drag.part === "l"){ o.in = r3(clamp(g.in + dt, 0, o.out - MIN_CLIP)); previewT = starts[idx] + 0.001; }
    else if (drag.part === "r"){
      let out = clamp(g.out + dt, o.in + MIN_CLIP, src);
      const s = snapT(starts[idx] + out - o.in, drag.pts); if (s != null && s - starts[idx] >= MIN_CLIP && o.in + s - starts[idx] <= src){ out = o.in + s - starts[idx]; snapped = s; }
      o.out = r3(out); previewT = starts[idx] + (o.out - o.in) - 0.02;
    } else {
      // reordenar: mostra onde o corte vai entrar
      drag.el.classList.add("dragging"); drag.el.style.transform = `translateX(${dxPx}px)`;
      const t = timeAtX(e.clientX); let ins = 0, acc = 0;
      P.clips.forEach((c, i) => { const d = c.out - c.in; if (c !== o && t > acc + d / 2) ins = i + 1; acc += d; });
      drag.insert = ins;
      const others = P.clips.filter(c => c !== o); let x = 0; const at = ins > idx ? ins - 1 : ins;
      for (let i = 0; i < at && i < others.length; i++) x += others[i].out - others[i].in;
      // posição do marcador na timeline atual
      let mx = 0; for (let i = 0; i < ins && i < P.clips.length; i++) mx += P.clips[i].out - P.clips[i].in;
      insMark.hidden = false; insMark.style.left = (mx * pps) + "px"; insMark.style.top = rowFor("video").y + "px"; insMark.style.height = ROW_H.video + "px";
      return;
    }
  } else if (drag.type === "ov"){
    const m = media.get(o.mediaId), maxLen = o.kind === "video" && m ? m.duration : 3600;
    if (drag.part === "move"){
      let s = Math.max(0, g.start + dt);
      const a = snapT(s, drag.pts), b = snapT(s + o.dur, drag.pts);
      if (a != null && (b == null || Math.abs(a - s) <= Math.abs(b - s - o.dur))){ s = a; snapped = a; } else if (b != null){ s = b - o.dur; snapped = b; }
      if (drag.cap){                                             // legenda: fica no espaço entre as vizinhas
        const lo = drag.cap.prev ? drag.cap.prev.start + drag.cap.prev.dur : 0, hi = drag.cap.next ? drag.cap.next.start - o.dur : Infinity;
        if (s < lo || s > hi) snapped = null;
        s = Math.min(Math.max(s, lo), Math.max(lo, hi));
      }
      o.start = r3(Math.max(0, s));
      const row = rowAtY(yInContent(e.clientY));
      if (row && row.track != null && o.kind !== "caption") o.track = row.track;
      else if (o.kind === "caption" && row?.capTrack != null && row.capTrack !== (o.track || 0)){     // outra camada de legenda: só se couber ali
        const free = !P.overlays.some(x => x !== o && x.kind === "caption" && (x.track || 0) === row.capTrack && x.start < o.start + o.dur - 1e-4 && o.start < x.start + x.dur - 1e-4);
        if (free){ o.track = row.capTrack; capLayer(o.track); drag.cap = capNeighbors(o, drag.group); }
      }
      previewT = null;
    } else if (drag.part === "l"){
      const minStart = o.kind === "video" ? g.start - (g.in || 0) : 0;
      let s = clamp(g.start + dt, Math.max(0, minStart), g.start + g.dur - MIN_CLIP);
      const sn = snapT(s, drag.pts); if (sn != null && sn >= Math.max(0, minStart) && sn <= g.start + g.dur - MIN_CLIP){ s = sn; snapped = sn; }
      if (drag.cap?.prev){
        const pv = drag.cap.prev;
        if (drag.cap.rollPrev && snapOn && !e.altKey){ s = Math.max(s, pv.start + MIN_CLIP); pv.o.dur = r3(s - pv.start); }      // emenda: a anterior estica ou encolhe junto
        else { pv.o.dur = pv.dur; s = Math.max(s, pv.start + pv.dur); }   // snap desligado (ou Alt): a vizinha não acompanha, dá para abrir um espaço
        if (s !== sn) snapped = null;
      }
      o.start = r3(s); o.dur = r3(g.start + g.dur - s); if (o.kind === "video") o.in = r3((g.in || 0) + (s - g.start));
      if (drag.cap) shiftWords(o, drag.cap.words, o.start - g.start, drag.cap.ref);
      previewT = o.start + 0.01;
    } else if (drag.part === "r"){
      let end = clamp(g.start + g.dur + dt, g.start + MIN_CLIP, g.start + maxLen - (o.in || 0));
      const sn = snapT(end, drag.pts); if (sn != null && sn > g.start + MIN_CLIP){ end = sn; snapped = sn; }
      if (drag.cap?.next){
        const nx = drag.cap.next, nEnd = nx.start + nx.dur;
        if (drag.cap.rollNext && snapOn && !e.altKey){ end = Math.min(end, nEnd - MIN_CLIP); nx.o.start = r3(end); nx.o.dur = r3(nEnd - end); shiftWords(nx.o, nx.words, end - nx.start, nx.ref); }   // emenda: a seguinte começa onde esta termina
        else { if (nx.o.start !== nx.start){ nx.o.start = nx.start; nx.o.dur = nx.dur; if (nx.words) nx.o.words = JSON.parse(JSON.stringify(nx.words)); } end = Math.min(end, nx.start); }
        if (end !== sn) snapped = null;
      }
      o.dur = r3(end - o.start); previewT = end - 0.02;
    }
  } else if (drag.type === "music"){
    const m = media.get(o.mediaId), len = m?.duration || 3600;
    if (drag.part === "move"){
      let s = Math.max(0, g.start + dt);
      const a = snapT(s, drag.pts); if (a != null){ s = a; snapped = a; }
      o.start = r3(s);
      const row = rowAtY(yInContent(e.clientY));                 // arrastar para cima/baixo troca de camada de áudio
      if (row?.atrack != null && row.atrack !== (o.track || 0)){ o.track = row.atrack; renderTimeline(); }
    } else if (drag.part === "l"){
      let s = clamp(g.start + dt, Math.max(0, g.start - g.in), g.start + g.dur - MIN_CLIP);
      o.start = r3(s); o.dur = r3(g.start + g.dur - s); o.in = r3(g.in + (s - g.start));
    } else if (drag.part === "r"){
      let end = clamp(g.start + g.dur + dt, g.start + MIN_CLIP, g.start + len - g.in);
      const sn = snapT(end, drag.pts); if (sn != null){ end = sn; snapped = sn; }
      o.dur = r3(end - o.start);
    } else if (drag.part === "fi"){ o.fadeIn = r3(clamp(g.fadeIn + dt, 0, o.dur - o.fadeOut)); fillInspector(); }
    else if (drag.part === "fo"){ o.fadeOut = r3(clamp(g.fadeOut - dt, 0, o.dur - o.fadeIn)); fillInspector(); }
    else if (drag.part === "vol"){ o.vol = +clamp(g.vol - (e.clientY - drag.y0) / (ROW_H.music - 22), 0, 1).toFixed(2); showSnap(null); fillInspector(); }   // o painel acompanha
  }
  if (drag.group?.length){ const d = drag.obj.start - drag.orig.start; for (const g of drag.group) g.o.start = r3(Math.max(0, g.start + d)); }
  showSnap(snapped);
  normalize(); renderTimeline(); fillInspector();
  if (previewT != null) player.seek(previewT); else player.seek(player.T);
});
function endDrag(){
  if (!drag) return;
  const d = drag; drag = null;
  insMark.hidden = true; showSnap(null);
  d.el.classList.remove("dragging"); d.el.style.transform = "";
  if (d.type === "clip" && d.part === "move" && d.moved && d.insert != null){
    const from = P.clips.indexOf(d.obj); let to = d.insert; if (to > from) to--;
    if (to !== from){ P.clips.splice(from, 1); P.clips.splice(to, 0, d.obj); }
  }
  if (d.moved){ normalize(); commit(); renderTimeline(); player.seek(player.T); renderInspector(); }
  // clique simples numa mídia (sem arrastar): abre as versões por formato
  else if (d.type === "ov" && d.part === "move" && (d.obj.kind === "image" || d.obj.kind === "video") && !d.mod && multi.length <= 1 && tool === "select" && media.get(mediaIdOf(d.obj, fmt))?.offline) relinkPick(mediaIdOf(d.obj, fmt));
  else if (d.type === "music" && d.part === "move" && !d.mod && media.get(d.obj.mediaId)?.offline) relinkPick(d.obj.mediaId);
  else if (d.type === "ov" && d.part === "move" && (d.obj.kind === "image" || d.obj.kind === "video") && !d.obj.footer && !d.mod && multi.length <= 1 && tool === "select") openVariants(d.obj);
}
itemsLayer.addEventListener("pointerup", endDrag);
itemsLayer.addEventListener("pointercancel", endDrag);

/* ---- clicar na régua / fundo: mover o cursor ---- */
let scrubbing = false, marq = null, scrubX = 0;
/* arrastando o cursor: perto da borda visível da timeline ela rola junto (mais rápido quanto mais perto ou além da borda) */
function scrubScroll(){
  if (!scrubbing) return;
  const r = scroll.getBoundingClientRect(), M = 48, over = scrubX > r.right - M ? scrubX - (r.right - M) : scrubX < r.left + M ? scrubX - (r.left + M) : 0;
  if (over){ const before = scroll.scrollLeft; scroll.scrollLeft = before + clamp(over * 0.35, -40, 40); if (scroll.scrollLeft !== before) player.seek(timeAtX(scrubX)); }
  requestAnimationFrame(scrubScroll);
}
const marqEl = document.createElement("div"); marqEl.className = "marquee"; marqEl.hidden = true; content.appendChild(marqEl);
content.addEventListener("pointerdown", e => {
  if (e.target.closest(".item") || e.button !== 0) return;
  content.setPointerCapture(e.pointerId);
  if (e.target.closest(".ruler")){ scrubbing = true; scrubX = e.clientX; player.pause(); player.seek(timeAtX(e.clientX)); requestAnimationFrame(scrubScroll); return; }
  // fundo da timeline: clique = mover o cursor; arrastar = caixa de seleção (como no Premiere)
  const r = content.getBoundingClientRect();
  marq = { x0: e.clientX - r.left, y0: e.clientY - r.top, add: e.shiftKey || e.ctrlKey || e.metaKey, base: e.shiftKey || e.ctrlKey || e.metaKey ? [...multi] : [], moved: false, cx: e.clientX };
});
content.addEventListener("pointermove", e => {
  if (scrubbing){ scrubX = e.clientX; player.seek(timeAtX(e.clientX)); return; }
  if (!marq) return;
  const r = content.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (!marq.moved && Math.hypot(x - marq.x0, y - marq.y0) < 4) return;
  marq.moved = true;
  const L = Math.min(x, marq.x0), T = Math.min(y, marq.y0), Wd = Math.abs(x - marq.x0), Hd = Math.abs(y - marq.y0);
  Object.assign(marqEl.style, { left: L + "px", top: T + "px", width: Wd + "px", height: Hd + "px" }); marqEl.hidden = false;
  const hits = [];
  for (const [id, el] of itemEls){
    const a = el.offsetLeft, b = el.offsetTop, c = a + el.offsetWidth, d = b + el.offsetHeight;
    if (c > L && a < L + Wd && d > T && b < T + Hd){
      const type = el.dataset.type; if (type === "caud") continue; hits.push({ type, id });
    }
  }
  multi = [...marq.base.filter(m => !hits.some(h => keyOf(h) === keyOf(m))), ...hits];
  sel = multi.at(-1) || null; syncSelClasses();
});
content.addEventListener("pointerup", () => {
  scrubbing = false;
  if (!marq) return;
  const m = marq; marq = null; marqEl.hidden = true;
  if (!m.moved){ if (!m.add) select(null); player.pause(); player.seek(timeAtX(m.cx)); return; }
  renderInspector(); player.invalidate();
});

/* ---- soltar mídia (da biblioteca ou do computador) na timeline ou no preview ---- */
let dropCapTrack = null;         // camada de legenda sob o mouse ao soltar
let dropATrack = null;          // camada de áudio sob o mouse ao soltar um arquivo
function dropTarget(e){
  const row = rowAtY(yInContent(e.clientY));
  dropATrack = row?.atrack ?? null; dropCapTrack = row?.capTrack ?? null;
  return { T: timeAtX(e.clientX), track: row?.track ?? (row?.key === "video" ? 0 : null), row };
}
async function handleDrop(e, T, track){
  const dt = e.dataTransfer;
  if (dt.getData("text/x-lettering")) return openLetPick(T, track);
  if (dt.getData("text/x-caption")) return addCaption(T, undefined, dropCapTrack ?? capActive());
  if (dt.getData("text/x-zoom")) return addZoom(T);
  const mid = dt.getData("text/x-media");
  if (mid) return placeMedia(media.get(mid), T, track);
  for (const f of dt.files){
    const m = await addMediaFile(f, false);
    if (m){ placeMedia(m, T, track); if (m.kind !== "audio") T += 0; }
  }
}
tl.addEventListener("dragover", e => { e.preventDefault(); tl.classList.add("over"); });
tl.addEventListener("dragleave", e => { if (!tl.contains(e.relatedTarget)) tl.classList.remove("over"); });
tl.addEventListener("drop", e => { e.preventDefault(); tl.classList.remove("over"); ensureProject(); const d = dropTarget(e); handleDrop(e, d.T, d.track); });
const stage = $("stage");
stage.addEventListener("dragover", e => { if (!built && !e.dataTransfer.types.includes("Files")) return; e.preventDefault(); stage.classList.add("over"); });
stage.addEventListener("dragleave", () => stage.classList.remove("over"));
stage.addEventListener("drop", e => { e.preventDefault(); stage.classList.remove("over"); if (!built){ const f = e.dataTransfer.files[0]; if (!f || guessKind(f) === "video" || /\.(zip|json)$/i.test(f.name)){ takeSource(f); return; } ensureProject(); }
  const f0 = e.dataTransfer.files[0]; if (P.source?.offline && f0 && guessKind(f0) === "video" && f0.name === P.source.name){ loadSource(f0); return; }
  handleDrop(e, player.T, null); });

/* ================= seleção, edição, desfazer ================= */
function selObj(){
  if (!sel) return null;
  if (sel.type === "clip") return P.clips.find(c => c.id === sel.id) || null;
  if (sel.type === "ov") return P.overlays.find(o => o.id === sel.id) || null;
  if (sel.type === "music") return musicSegs(P).find(m => m.id === sel.id) || null;
  if (sel.type === "zoom") return (P.zooms || []).find(z => z.id === sel.id) || null;
  return null;
}
const keyOf = s => s.id;
const isSelKey = k => multi.some(m => keyOf(m) === k);
function syncSelClasses(){ for (const [id, el] of itemEls) el.classList.toggle("sel", isSelKey(el.dataset.type === "caud" ? el.dataset.cid : id)); }
/* mode: undefined = só este · "toggle" = soma/tira da seleção · "keep" = mantém a seleção múltipla e muda o principal */
function select(s, mode){
  // um campo do painel ainda em edição (texto de uma legenda, por exemplo) é gravado no item atual antes de a seleção mudar;
  // sem isso, o texto digitado ia parar no item que acabou de ser clicado
  { const a = document.activeElement; if (a && a !== document.body && insp.contains(a) && (!s || !sel || keyOf(s) !== keyOf(sel))) a.blur(); }
  const before = multi.map(keyOf).join(",") + "|" + (sel ? keyOf(sel) : "");
  if (mode === "toggle" && s){
    const i = multi.findIndex(m => keyOf(m) === keyOf(s));
    if (i >= 0) multi.splice(i, 1); else multi.push(s);
    sel = multi.at(-1) || null;
  } else if (mode === "keep" && s){ sel = s; }
  else { multi = s ? [s] : []; sel = s; }
  if (multi.map(keyOf).join(",") + "|" + (sel ? keyOf(sel) : "") !== before) renderInspector();
  syncSelClasses();
  player.invalidate();
}
/* objetos da seleção múltipla */
function selItems(){
  return multi.map(m => ({ type: m.type, o: m.type === "clip" ? P.clips.find(c => c.id === m.id) : m.type === "ov" ? P.overlays.find(o => o.id === m.id) : m.type === "zoom" ? (P.zooms || []).find(z => z.id === m.id) : musicSegs(P).find(x => x.id === m.id) })).filter(x => x.o);
}

/* Mantém tudo dentro dos limites depois de qualquer edição. */
function normalize(){
  const sd = P.source?.duration ?? 0;
  // zoom: camada independente dos cortes. Zoom antigo, preso ao corte (clip.zoom), vira um item no lugar do corte.
  P.zooms = P.zooms || [];
  { const st = clipStarts(P); P.clips.forEach((c, i) => { if (c.zoom){ P.zooms.push({ ...ZOOM_DEFAULTS, ...c.zoom, id: uid(), start: r3(st[i]), dur: r3(c.out - c.in) }); } delete c.zoom; }); }
  // projetos antigos: um enquadramento só (reels) e posições em px → enquadramento por formato e posições relativas
  for (const c of P.clips){ for (const fid of FORMAT_IDS) frameOf(c, fid); delete c.frame; }
  for (const o of P.overlays) if (o.kind !== "caption") relOf(o);
  for (const c of P.clips){ c.in = clamp(c.in, 0, Math.max(0, sd - MIN_CLIP)); c.out = clamp(c.out, c.in + MIN_CLIP, sd); c.vol = clamp(c.vol ?? 1, 0, 1);
    const d = c.out - c.in; c.fadeIn = clamp(c.fadeIn ?? 0, 0, d / 2); c.fadeOut = clamp(c.fadeOut ?? 0, 0, d / 2);
    c.aFadeIn = clamp(c.aFadeIn ?? 0, 0, d); c.aFadeOut = clamp(c.aFadeOut ?? 0, 0, d - c.aFadeIn); }
  const total = totalDuration(P), cend = P.clips.length ? clipsDuration(P) : 1e9;   // sem vídeo principal não há fim de corte para respeitar
  // zooms: dentro do vídeo principal, em ordem e sem um em cima do outro
  { const end = clipsDuration(P); P.zooms = P.zooms.filter(z => end > 0 && z.start < end - MIN_CLIP).sort((a, b) => a.start - b.start);
    P.zooms.forEach((z, i) => { for (const k in ZOOM_DEFAULTS) if (z[k] == null) z[k] = ZOOM_DEFAULTS[k]; z.amount = clamp(+z.amount || 1, 1, 51); z.from = clamp(+z.from || 1, 1, 51); z.start = r3(clamp(z.start, i ? P.zooms[i - 1].start + P.zooms[i - 1].dur : 0, end - MIN_CLIP)); z.dur = r3(clamp(z.dur, MIN_CLIP, end - z.start)); });
    P.zooms.forEach((z, i) => { const nx = P.zooms[i + 1]; if (nx && z.start + z.dur > nx.start) z.dur = r3(Math.max(MIN_CLIP, nx.start - z.start)); }); }
  for (const o of P.overlays){
    // imagem ou vídeo pode começar até no fim do último corte e passar dele (o projeto estica); o resto fica dentro do projeto
    o.start = o.kind === "image" || o.kind === "video" ? clamp(o.start, 0, cend) : clamp(o.start, 0, Math.max(0, total - MIN_CLIP));
    o.dur = Math.max(MIN_CLIP, o.dur);
    if (o.kind === "video"){ const m = media.get(o.mediaId); if (m){ o.in = clamp(o.in || 0, 0, Math.max(0, m.duration - MIN_CLIP)); o.dur = Math.min(o.dur, m.duration - o.in); } }
    if (o.kind === "caption"){ o.fadeIn = o.fadeOut = 0; continue; }
    o.fadeIn = clamp(o.fadeIn ?? 0, 0, o.dur / 2); o.fadeOut = clamp(o.fadeOut ?? 0, 0, o.dur / 2);
  }
  syncLinked();
  if (!P.music && P.musicMore?.length) P.music = P.musicMore.shift();
  if (!P.music) P.musicMore = [];
  for (const m of musicSegs(P)){
    if (!m.id) m.id = uid();
    m.track = Math.max(0, Math.round(m.track || 0));
    const len = media.get(m.mediaId)?.duration || 3600;
    m.in = clamp(m.in, 0, Math.max(0, len - MIN_CLIP)); m.start = Math.max(0, m.start);
    m.dur = clamp(m.dur, MIN_CLIP, len - m.in);
    m.fadeIn = clamp(m.fadeIn, 0, m.dur); m.fadeOut = clamp(m.fadeOut, 0, m.dur - m.fadeIn);
    m.vol = clamp(m.vol, 0, 1);
  }
}

let hist = [], fut = [];
const snapshot = () => JSON.stringify({ clips: P.clips, overlays: P.overlays, music: P.music, musicMore: P.musicMore || [], origVol: P.origVol, origMute: P.origMute, capLayers: P.capLayers, capRows: P.capRows, zooms: P.zooms || [] });
function commit(){ schedulePeaks(); scheduleAutosave(); const s = snapshot(); if (hist.at(-1) === s) return; hist.push(s); if (hist.length > 150) hist.shift(); fut = []; syncUndo(); }
function restore(s){
  Object.assign(P, JSON.parse(s));
  if (sel && !selObj()) sel = null;
  multi = multi.filter(m => m.type === "clip" ? P.clips.some(c => c.id === m.id) : m.type === "ov" ? P.overlays.some(o => o.id === m.id) : m.type === "music" ? musicSegs(P).some(x => x.id === m.id) : true);
  player.setMusic(P.music ? media.get(P.music.mediaId)?.url : null);
  renderTimeline(); renderInspector(); player.seek(player.T); syncUndo();
}
function undo(){ if (hist.length < 2) return; fut.push(hist.pop()); restore(hist.at(-1)); }
function redo(){ if (!fut.length) return; const s = fut.pop(); hist.push(s); restore(s); }
function syncUndo(){ $("undo").disabled = hist.length < 2; $("redo").disabled = !fut.length; }
$("undo").addEventListener("click", undo); $("redo").addEventListener("click", redo);

/* corta o bloco de zoom em T: a 1ª metade termina no valor que o zoom tinha ali e a 2ª começa nele, então o movimento não muda */
function splitZoomAt(T, solo){
  const z = (P.zooms || []).find(z => T > z.start + MIN_CLIP && T < z.start + z.dur - MIN_CLIP); if (!z) return false;
  const sc = +zoomScale(z, T).toFixed(4), k0 = z.k0 ?? 0, k1 = z.k1 ?? 1, kc = k0 + (k1 - k0) * (T - z.start) / z.dur;
  const b = { ...z, id: uid(), start: r3(T), dur: r3(z.start + z.dur - T), from: sc, k0: kc, k1 };
  z.dur = r3(T - z.start); z.amount = sc; z.k1 = kc;
  P.zooms.splice(P.zooms.indexOf(z) + 1, 0, b);
  if (solo){ commit(); renderTimeline(); renderInspector(); player.invalidate(); }
  return true;
}
function splitClipAt(T, withZoom){
  const at = clipAt(P, T); if (!at) return false;
  const c = at.clip; if (at.src - c.in < MIN_CLIP || c.out - at.src < MIN_CLIP){ toast("Too close to the clip edge to split."); return false; }
  const b = { ...JSON.parse(JSON.stringify(c)), id: uid(), in: r3(at.src) };
  c.out = r3(at.src); P.clips.splice(at.idx + 1, 0, b);
  if (withZoom) splitZoomAt(T);                                  // só o Ctrl/Cmd+K corta o zoom junto; a navalha corta apenas o vídeo
  commit(); renderTimeline(); renderInspector(); player.seek(player.T); return true;
}
function splitOverlayAt(o, T){
  if (!o || T <= o.start + MIN_CLIP || T >= o.start + o.dur - MIN_CLIP) return false;
  const b = JSON.parse(JSON.stringify(o)); b.id = uid();
  const cut = T - o.start; b.start = r3(T); b.dur = r3(o.dur - cut); if (b.kind === "video") b.in = r3((o.in || 0) + cut);
  if (o.kind === "caption" && Array.isArray(o.words)){
    const A = o.words.filter(w => w.t < cut), B = o.words.filter(w => w.t >= cut).map(w => ({ ...w, t: r3(w.t - cut) }));
    if (A.length && B.length){ o.words = A; b.words = B; o.text = A.map(w => w.w).join(" "); b.text = B.map(w => w.w).join(" "); }
    delete o.ref; delete b.ref;                                  // as metades passam a ter as suas próprias palavras de referência
  }
  o.dur = r3(cut); P.overlays.push(b);
  normalize(); commit(); renderTimeline(); renderInspector(); player.invalidate(); return true;
}
/* Ctrl/Cmd+K: divide o item selecionado (ou o corte de vídeo) no cursor. Com Shift: todas as faixas. */
/* corta a trilha em duas no instante T (sem fade no ponto do corte: continua tocando igual) */
function splitMusicAt(m, T){
  if (!m || T <= m.start + MIN_CLIP || T >= m.start + m.dur - MIN_CLIP){ if (m) toast("Too close to the edge to split."); return false; }
  const cut = r3(T - m.start), b = { ...m, id: uid(), start: r3(T), in: r3(m.in + cut), dur: r3(m.dur - cut), fadeIn: 0 };
  m.dur = cut; m.fadeOut = 0; m.fadeIn = Math.min(m.fadeIn, cut); b.fadeOut = Math.min(b.fadeOut, b.dur);
  (P.musicMore = P.musicMore || []).push(b);
  commit(); renderTimeline(); renderInspector(); return true;
}
function removeMusic(m){
  if (!m) return;
  if (P.music === m) P.music = (P.musicMore || []).shift() || null; else P.musicMore = (P.musicMore || []).filter(x => x !== m);
  if (!P.music) player.setMusic(null);
}
function splitAtPlayhead(all){
  const T = player.T, o = selObj();
  if (sel?.type === "music" && !all){ splitMusicAt(o, T); return; }
  if (sel?.type === "zoom" && !all){ splitZoomAt(T, true); return; }
  if (all){ for (const m of musicSegs(P).filter(m => T > m.start && T < m.start + m.dur)) splitMusicAt(m, T); for (const x of P.overlays.filter(x => isActive(x, T))) splitOverlayAt(x, T); splitClipAt(T, true); return; }
  if (sel?.type === "ov" && o && splitOverlayAt(o, T)) return;
  splitClipAt(T, true);
}
function deleteSelected(ripple){
  if (!sel) return;
  if (multi.length > 1){
    const items = selItems();
    const clipIds = new Set(items.filter(x => x.type === "clip").map(x => x.o.id));
    if (clipIds.size && clipIds.size >= P.clips.length){ toast("The reel needs at least one clip."); clipIds.delete(P.clips[0].id); }
    P.clips = P.clips.filter(c => !clipIds.has(c.id));
    const ovIds = new Set(items.filter(x => x.type === "ov").map(x => x.o.id));
    P.overlays = P.overlays.filter(o => !ovIds.has(o.id));
    for (const x of items) if (x.type === "music") removeMusic(x.o);
    { const zi = new Set(multi.filter(m => m.type === "zoom").map(m => m.id)); P.zooms = P.zooms.filter(z => !zi.has(z.id)); }
    multi = []; sel = null; normalize(); commit(); renderTimeline(); renderInspector(); player.seek(player.T); return;
  }
  if (ripple && sel.type === "ov"){
    const o = selObj(), rk = x => (x.kind === "caption" ? "cap:" : "") + (x.track || 0), row = rk(o);
    for (const x of P.overlays) if (x !== o && rk(x) === row && x.start >= o.start + o.dur - 1e-6) x.start = r3(x.start - o.dur);
  }
  if (sel.type === "clip"){ if (P.clips.length < 2){ toast("The reel needs at least one clip."); return; } P.clips = P.clips.filter(c => c.id !== sel.id); }
  else if (sel.type === "ov") P.overlays = P.overlays.filter(o => o.id !== sel.id);
  else if (sel.type === "music") removeMusic(selObj());
  else if (sel.type === "zoom") P.zooms = P.zooms.filter(z => z.id !== sel.id);
  sel = null; multi = []; normalize(); commit(); renderTimeline(); renderInspector(); player.seek(player.T);
}
$("split").addEventListener("click", () => splitAtPlayhead(false));
$("del").addEventListener("click", () => deleteSelected(false));

/* ---------- ferramentas, snap e atalhos (padrão do Premiere Pro) ---------- */
function setTool(t){
  tool = t; content.classList.toggle("razor", t === "razor");
  document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === t)));
}
document.querySelectorAll("[data-tool]").forEach(b => b.addEventListener("click", () => setTool(b.dataset.tool)));
function setSnap(v){
  snapOn = v; $("snapBtn").setAttribute("aria-pressed", String(v)); $("snapBtn").title = v ? "Snapping on (S)" : "Snapping off (S)";
  try { localStorage.setItem("gerador-cortes-snap", v ? "1" : "0"); } catch (e) {}
}
$("snapBtn").addEventListener("click", () => setSnap(!snapOn));
setSnap(snapOn);

function editPoints(){
  const pts = new Set([0, totalDuration(P)]); let t = 0;
  for (const c of P.clips){ t += c.out - c.in; pts.add(r3(t)); }
  for (const o of P.overlays){ pts.add(r3(o.start)); pts.add(r3(o.start + o.dur)); }
  for (const m of musicSegs(P)){ pts.add(r3(m.start)); pts.add(r3(m.start + m.dur)); }
  return [...pts].sort((a, b) => a - b);
}
// Q: apara o início do corte sob o cursor até o cursor · W: apara o fim
function rippleTrim(which){
  const T = player.T, at = clipAt(P, T); if (!at) return;
  const c = at.clip;
  if (which === "q"){ if (at.src - c.in < 1 / 30) return; if (c.out - at.src < MIN_CLIP) return toast("The clip would be too short."); c.in = r3(at.src); commit(); renderTimeline(); player.seek(at.start + 0.001); }
  else { if (c.out - at.src < 1 / 30) return; if (at.src - c.in < MIN_CLIP) return toast("The clip would be too short."); c.out = r3(at.src); commit(); renderTimeline(); player.seek(at.start + (c.out - c.in) - 0.001); }
  normalize(); renderInspector();
}
let clipboard = null;
function copySel(){
  const o = selObj(); if (!o) return false;
  clipboard = { type: sel.type, data: JSON.parse(JSON.stringify(o)), anchor: o.id };
  toast("Copied.", "ok"); return true;
}
/* primeiro instante, a partir de "from", em que um bloco de duração "dur" cabe sem ficar em cima de outro da mesma faixa */
function freeSlot(items, from, dur){
  let t = from;
  for (let guard = 0; guard < 500; guard++){
    const hit = items.find(x => x.start < t + dur - 1e-4 && t < x.start + x.dur - 1e-4);
    if (!hit) return r3(t);
    t = hit.start + hit.dur;
  }
  return r3(t);
}
/* Colar: o bloco entra logo depois do bloco copiado, na mesma faixa, nunca em cima dele.
   Se já há outro bloco ali, entra depois dele. Colar de novo continua a fila para a frente. */
function paste(){
  if (!clipboard) return;
  const d = JSON.parse(JSON.stringify(clipboard.data)); d.id = uid();
  if (clipboard.type === "ov"){
    const live = P.overlays.find(o => o.id === clipboard.anchor), src = live || clipboard.data;
    const cap = d.kind === "caption"; if (!cap) d.track = src.track ?? d.track;
    const row = P.overlays.filter(o => cap ? o.kind === "caption" && (o.track || 0) === (d.track || 0) : o.kind !== "caption" && o.track === d.track);
    d.start = freeSlot(row, live ? src.start + src.dur : player.T, d.dur);   // recortado (o original não existe mais): entra no cursor
    delete d.audio; delete d.speaker;                           // o som linkado é criado de novo para a cópia
    P.overlays.push(d);
    if (d.kind === "video"){ const m = media.get(d.mediaId); if (m) linkAudio(d, m); }
    normalize(); commit(); select({ type: "ov", id: d.id });
  } else if (clipboard.type === "zoom"){
    // zoom: entra depois do zoom copiado (ou no cursor, se foi recortado), no primeiro espaço livre; encurta se o espaço for menor
    const live = P.zooms.find(z => z.id === clipboard.anchor), end = clipsDuration(P);
    const st = freeSlot(P.zooms, live ? live.start + live.dur : player.T, MIN_CLIP);
    const nx = Math.min(end, ...P.zooms.filter(z => z.start >= st - 1e-6).map(z => z.start));
    if (!(st < end - MIN_CLIP) || nx - st < MIN_CLIP){ toast("There is no free space on the Zoom track after this block.", "warn"); return; }
    d.start = r3(st); d.dur = r3(Math.min(d.dur, nx - st));
    P.zooms.push(d); normalize(); commit(); select({ type: "zoom", id: d.id });
  } else if (clipboard.type === "music"){
    const segs = musicSegs(P), liveA = segs.find(m => m.id === clipboard.anchor), src = liveA || clipboard.data;
    if (d.link){ delete d.link; }                               // cópia de um som linkado vira um áudio solto
    d.track = src.track || 0;
    d.start = freeSlot(segs.filter(m => (m.track || 0) === d.track), liveA ? src.start + src.dur : player.T, d.dur);
    setSegs([...segs, d]); normalize(); commit(); select({ type: "music", id: d.id });
  } else {
    // corte: entra logo depois do corte copiado (empurra os seguintes, não sobrescreve nada)
    let i = P.clips.findIndex(c => c.id === clipboard.anchor);
    if (i < 0){ const at = clipAt(P, player.T); i = at ? at.idx : P.clips.length - 1; }
    P.clips.splice(i + 1, 0, d);
    normalize(); commit(); select({ type: "clip", id: d.id });
  }
  clipboard.anchor = d.id;                                      // o próximo colar entra depois deste
  renderTimeline();
  const o = selObj(), st = sel.type === "clip" ? clipStarts(P)[P.clips.indexOf(o)] : o?.start;
  if (st != null) player.seek(st + 0.01);
}
function zoomTimeline(f){ const x = player.T * pps - scroll.scrollLeft; setPps(pps * f); renderTimeline(true); scroll.scrollLeft = player.T * pps - x; }

document.addEventListener("keydown", e => {
  if ($("step2").hidden || anyModal()) return;
  if (e.target.closest("input,textarea,select,[contenteditable]")) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey, fr = 1 / 30;
  if (mod){
    if (k === "z"){ e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (k === "y"){ e.preventDefault(); redo(); }
    else if (k === "k"){ e.preventDefault(); splitAtPlayhead(e.shiftKey); }
    else if (k === "a"){ e.preventDefault(); if (e.shiftKey) select(null); else { multi = [...P.clips.map(c => ({ type: "clip", id: c.id })), ...P.overlays.map(o => ({ type: "ov", id: o.id })), ...musicSegs(P).map(m => ({ type: "music", id: m.id }))]; sel = multi.at(-1) || null; syncSelClasses(); renderInspector(); } }
    else if (k === "c"){ if (copySel()) e.preventDefault(); }
    else if (k === "x"){ if (copySel()){ e.preventDefault(); deleteSelected(false); } }
    else if (k === "v"){ if (clipboard){ e.preventDefault(); paste(); } }
    return;
  }
  if (e.altKey) return;
  switch (k){
    case " ": e.preventDefault(); if (player.playing) player.pause(); else { player.setRate(1); player.play(); } break;
    case "l": e.preventDefault(); if (!player.playing || player.rate < 0){ player.setRate(1); player.play(); } else player.setRate(Math.min(8, player.rate * 2)); break;
    case "j": e.preventDefault(); if (!player.playing || player.rate > 0){ player.setRate(-1); player.play(); } else player.setRate(Math.max(-8, player.rate * 2)); break;
    case "k": e.preventDefault(); player.pause(); player.setRate(1); break;
    case "v": setTool("select"); break;
    case "c": setTool("razor"); break;
    case "s": e.preventDefault(); setSnap(!snapOn); toast(snapOn ? "Snap on" : "Snap off"); break;
    case "q": case "w": e.preventDefault(); rippleTrim(k); break;
    case "arrowup": case "arrowdown": {
      e.preventDefault(); player.pause(); const pts = editPoints(), T = player.T;
      const t = k === "arrowup" ? [...pts].reverse().find(p => p < T - 1e-3) : pts.find(p => p > T + 1e-3);
      if (t != null) player.seek(t); break; }
    case "arrowleft": case "arrowright": e.preventDefault(); player.pause(); player.seek(player.T + (k === "arrowleft" ? -1 : 1) * fr * (e.shiftKey ? 5 : 1)); break;
    case "home": e.preventDefault(); player.seek(0); break;
    case "end": e.preventDefault(); player.seek(totalDuration(P)); break;
    case "=": case "+": case "add": e.preventDefault(); zoomTimeline(1.25); break;
    case "-": case "_": case "subtract": e.preventDefault(); zoomTimeline(0.8); break;
    case "\\": e.preventDefault(); fitZoom(); break;
    case "delete": case "backspace": e.preventDefault(); if (kfSel && kfGet(kfSel)) kfDelete(kfSel); else deleteSelected(e.shiftKey); break;
    case "escape": select(null); setTool("select"); break;
  }
});

/* ================= painel de propriedades ================= */
const insp = $("insp");
const timeIn = (k, label, obj = "item") => `<div class="f"><label>${label}</label><input type="text" data-obj="${obj}" data-k="${k}" data-t="time" inputmode="decimal"></div>`;
const range = (k, label, min, max, step, obj = "item", fmt = "") => `<div class="f"><label>${label} <output data-out="${obj}.${k}" data-fmt="${fmt}"></output></label><input type="range" data-obj="${obj}" data-k="${k}" data-t="num" min="${min}" max="${max}" step="${step}"></div>`;
const numIn = (k, label, min, max, step, obj = "item") => `<div class="f"><label>${label}</label><input type="number" data-obj="${obj}" data-k="${k}" data-t="num" min="${min}" max="${max}" step="${step}"></div>`;
const check = (k, label, obj = "item") => `<label class="check"><input type="checkbox" data-obj="${obj}" data-k="${k}" data-t="check"> ${label}</label>`;

/* Toca a legenda selecionada para mostrar a animação e para sozinha.
   Entrada: toca a legenda inteira e para logo antes do fim (no palavra por palavra, todas as palavras já apareceram).
   tail = só os últimos segundos (para ver a saída); nesse caso para logo depois do fim. */
let capPlayRaf = 0;
function capPlay(tail = 0, pastEnd = false){
  cancelAnimationFrame(capPlayRaf);
  const c = selObj(); if (c?.kind !== "caption"){ player.invalidate(); return; }
  const end = c.start + c.dur, stop = pastEnd ? Math.min(totalDuration(P) - 0.01, end + 0.12) : end - 0.06;
  player.pause(); player.seek(tail ? Math.max(c.start, end - tail) : c.start + 0.001);
  setTimeout(() => {
    player.setRate(1); player.play();
    const watch = () => {
      if (!player.playing) return;                               // a pessoa pausou ou mexeu no cursor: não insiste
      if (player.T >= stop){ player.pause(); if (!pastEnd) player.seek(stop); return; }
      capPlayRaf = requestAnimationFrame(watch);
    };
    capPlayRaf = requestAnimationFrame(watch);
  }, 40);
}
/* ---- zoom: tocar o trecho e miniaturas do primeiro e do último quadro ---- */
insp.addEventListener("input", () => { if (sel?.type === "zoom") zoomThumbs(); });
insp.addEventListener("change", () => { if (sel?.type === "zoom") zoomThumbs(); });
/* duplo clique na faixa Zoom: cria um zoom novo ali (até o fim do corte, ou até o próximo zoom) */
tl.addEventListener("dblclick", e => {
  if (!built || !P.clips.length || e.target.closest(".item")) return;
  const row = rowAtY(yInContent(e.clientY)); if (row?.key !== "zoom") return;
  { const T0 = timeAtX(e.clientX); if (zoomOf(P, T0)) return; }
  addZoom(timeAtX(e.clientX));
});
/* Bloco de zoom novo no instante T: vai até o fim do corte que está ali (ou até o próximo zoom).
   Se já existe um zoom nesse ponto, seleciona ele; se T cai no meio de um corte sem zoom, o bloco cobre o corte inteiro. */
function addZoom(T){
  if (!P.clips.length){ toast("Zoom acts on the main video: add the video first.", "warn"); return null; }
  const end = clipsDuration(P); T = clamp(T, 0, end - MIN_CLIP);
  const on = zoomOf(P, T); if (on){ select({ type: "zoom", id: on.id }); return on; }
  const at = clipAt(P, T), cs = at ? at.start : T, ce = at ? at.start + (at.clip.out - at.clip.in) : end;
  const lo = Math.max(cs, ...P.zooms.filter(z => z.start + z.dur <= T + 1e-6).map(z => z.start + z.dur)), hi = Math.min(ce, ...P.zooms.filter(z => z.start > T).map(z => z.start));
  if (hi - lo < MIN_CLIP){ toast("There is no room for a zoom here.", "warn"); return null; }
  const z = { ...ZOOM_DEFAULTS, amount: +($("zoomAmt")?.value || ZOOM_DEFAULTS.amount), id: uid(), start: r3(lo), dur: r3(hi - lo) };
  P.zooms.push(z); normalize(); commit(); renderTimeline(); select({ type: "zoom", id: z.id }); player.seek(z.start + 0.001);
  return z;
}
let zoomPlayRaf = 0;
function zoomPlay(z){
  cancelAnimationFrame(zoomPlayRaf); if (!z) return;
  const stop = z.start + z.dur - 0.03; player.pause(); player.seek(z.start + 0.001);
  setTimeout(() => { player.setRate(1); player.play(); const w = () => { if (!player.playing) return; if (player.T >= stop){ player.pause(); return; } zoomPlayRaf = requestAnimationFrame(w); }; zoomPlayRaf = requestAnimationFrame(w); }, 40);
}
/* Miniaturas "Start" e "End": o quadro real do vídeo no começo e no fim do zoom, já com o enquadramento e a aproximação,
   e a bolinha do ponto focal. Usa um <video> só para isso (não mexe no preview). */
let zProbe = null, zThumbT = 0, zThumbJob = 0;
function zoomThumbs(){ clearTimeout(zThumbT); zThumbT = setTimeout(zoomThumbsNow, 140); }
async function zoomThumbsNow(){
  const z = sel?.type === "zoom" ? selObj() : null, A = $("zThA"), B = $("zThB"); if (!z || !A || !B || !P.source?.url) return;
  const job = ++zThumbJob, F0 = FORMATS[fmt], w = 150, h = Math.round(w * F0.H / F0.W);
  if (!zProbe || zProbe.dataset.src !== P.source.url){ zProbe = document.createElement("video"); zProbe.muted = true; zProbe.playsInline = true; zProbe.preload = "auto"; zProbe.src = P.source.url; zProbe.dataset.src = P.source.url; }
  // espera o quadro certo chegar de verdade (vídeos grandes demoram para procurar); sem ele, a miniatura fica em "carregando" em vez de mostrar outro quadro
  const seekTo = async t => {
    if (Math.abs(zProbe.currentTime - t) > 0.02 || zProbe.readyState < 2){
      await new Promise(res => { let done = false; const ok = () => { if (!done){ done = true; res(); } }; zProbe.addEventListener("seeked", ok, { once: true }); setTimeout(ok, 12000); zProbe.currentTime = t; });
    }
    for (let i = 0; i < 100 && (zProbe.readyState < 2 || zProbe.seeking); i++) await new Promise(r => setTimeout(r, 50));
    return zProbe.readyState >= 2 && !zProbe.seeking && Math.abs(zProbe.currentTime - t) < 0.25;
  };
  const end = clipsDuration(P);
  for (const [cv, T] of [[A, z.start + 0.001], [B, Math.min(end - 0.002, z.start + z.dur - 0.002)]]){
    const at = clipAt(P, T); if (!at) continue;
    if (zProbe.readyState < 1) await new Promise(res => { zProbe.addEventListener("loadedmetadata", res, { once: true }); setTimeout(res, 2000); });
    cv.parentElement.classList.add("loading");
    const ok = await seekTo(at.src); if (job !== zThumbJob || !cv.isConnected) return;
    if (!ok) continue;                                           // o quadro não chegou: não desenha um quadro errado
    cv.parentElement.classList.remove("loading");
    cv.width = w * 2; cv.height = h * 2; const ctx = cv.getContext("2d", { alpha: false });
    const src = { main: () => (zProbe.readyState >= 2 ? zProbe : null), media: () => null };
    drawFrame(ctx, { ...P, overlays: [], zooms: [z], capLayers: P.capLayers }, T, src, cv.width / F0.W, fmt);
    // ponto focal
    useFormat(fmt); const zi = zoomAt(P, T, at.clip, P.source.w, P.source.h, z);
    if (zi){ const k = cv.width / F0.W, x = zi.fx * k, y = zi.fy * k; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke(); ctx.fillStyle = "#ff8709"; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); }
  }
}
/* estilos prontos de legenda: trocam o visual de todas de uma vez */
const CAP_PRESETS = {
  "Classic": { anim: "pop", font: "Montserrat", weight: 700, color: "#ffffff", box: true, boxColor: "#000000", boxAlpha: 0.62, boxMode: "line", outline: false, shadow: false },
  "Karaoke": { anim: "words", reveal: false, hiMode: "box", hi: "#ffe066", hiText: "#0e100f", font: "Poppins", weight: 800, color: "#ffffff", box: false, outline: true, outColor: "#000000", outW: 0.18, shadow: true, shAlpha: 0.5, shBlur: 0.2, shY: 0.05 },
  "Bold outline": { anim: "pop", font: "Anton", weight: 500, upper: true, color: "#ffffff", box: false, outline: true, outColor: "#000000", outW: 0.2, shadow: false, spacing: 0.02 },
  "Soft shadow": { anim: "slide", font: "Inter Tight", weight: 700, color: "#ffffff", box: false, outline: false, shadow: true, shColor: "#000000", shAlpha: 0.8, shBlur: 0.35, shY: 0.05, outAnim: "fade" },
  "Block": { anim: "slide", font: "Montserrat", weight: 800, color: "#0e100f", box: true, boxColor: "#ffffff", boxAlpha: 1, boxMode: "block", boxRadius: 0.3, boxPad: 0.42, outline: false, shadow: false },
  "Propor": { anim: "words", reveal: false, hiMode: "color", hi: "#0e100f", font: "Montserrat", weight: 600, italic: true, color: "#ffffff", box: true, boxColor: "#f0502d", boxAlpha: 1, boxMode: "block", boxRadius: 0.34, boxPad: 0.5, outline: false, shadow: false, outAnim: "fade" },
  "Typewriter": { anim: "type", font: "DM Sans", weight: 700, color: "#ffffff", box: true, boxColor: "#000000", boxAlpha: 0.75, boxMode: "line", boxRadius: 0.06, outline: false, shadow: false },
};
/* baixa a fonte da legenda (se não for das que já vêm com a página) e redesenha quando chegar */
function loadCapFont(warn){
  const cs = capOf(P.capStyle, fmt);
  ensureCapFont(cs.font).then(() => document.fonts.load(captionFont(cs), "Legenda ÁÇÕ")).then(() => {
    renderTimeline(true); player.invalidate(); drawCapThumbs();
    if (warn === true && !document.fonts.check(`700 20px "${cs.font}"`) && !document.fonts.check(`400 20px "${cs.font}"`)) toast(`Couldn't find "${cs.font}" on Google Fonts: check the name. Meanwhile the caption uses Montserrat.`, "warn");
  }).catch(() => {});
}
/* lista de todas as famílias do Google Fonts (para a busca do campo Font); carrega uma vez */
let gfLoaded = false;
async function loadGoogleFontList(){
  if (gfLoaded) return; gfLoaded = true;
  let dl = $("gfList"); if (!dl){ dl = document.createElement("datalist"); dl.id = "gfList"; document.body.appendChild(dl); }
  dl.innerHTML = Object.keys(CAP_FONTS).map(f => `<option value="${f}">`).join("");
  try { const all = await (await fetch("dados/google-fonts.json")).json(); dl.innerHTML += all.filter(f => !(f in CAP_FONTS)).map(f => `<option value="${esc(f)}">`).join(""); } catch (e) { gfLoaded = false; }
}
/* cores das marcas do grupo, para um clique ao lado de cada cor da legenda */
const BRAND_COLORS = [["Branco", "#ffffff"], ["Preto", "#0e100f"], ["TribeMD roxo", "#563f99"], ["TribeMD lilac", "#b58fff"], ["TribeMD Academy laranja", "#f39200"], ["Oncologia Brasil azul", "#144c6f"], ["Hemomeeting vermelho", "#dc2828"], ["Bipp amarelo", "#fbb500"], ["Propor Health laranja", "#f0502d"], ["Amarelo destaque", "#ffe066"]];
const colorF = (k, label) => `<div class="f full colorf"><label>${label}</label><div class="row"><input type="color" data-obj="cap" data-k="${k}" data-t="text"><span class="swrow" role="group" aria-label="${label}: cores das marcas">${BRAND_COLORS.map(([n, h]) => `<button type="button" class="sw" data-capcolor="${k}:${h}" title="${n}" aria-label="${n}" style="background:${h}"></button>`).join("")}</span></div></div>`;
/* presets: os do app, os do site (Assets, gravados pelo administrador) e os deste navegador */
const CAP_KEEP = ["by", "yBy", "xBy", "y", "size", "maxW"];                 // tamanho e posição são de cada formato: não entram no preset
function capStyleOnly(cs){ const o = { ...capMigrate(cs) }; for (const k of CAP_KEEP) delete o[k]; delete o.style; delete o.out; return o; }
function capPresetList(){
  return [...Object.entries(CAP_PRESETS).map(([n, style]) => ({ key: "b:" + n, name: n, style })),
    ...capDB.shared.map(x => ({ key: "s:" + x.id, id: x.id, name: x.nome, style: x.style, tag: "site", del: isAdmin() })),
    ...capDB.local.map(x => ({ key: "l:" + x.id, id: x.id, name: x.nome, style: x.style, tag: "this browser", del: true }))];
}
function capPresetCards(){
  return capPresetList().map(p => `<div class="capthumb" data-cappreset="${esc(p.key)}" role="button" tabindex="0" title="${esc(p.name)}${p.tag ? " · " + p.tag : ""}"><canvas width="240" height="84"></canvas><span>${esc(p.name)}${p.tag === "site" ? " ★" : ""}</span>${p.del ? `<button type="button" class="pdel" data-cappdel="${esc(p.key)}" aria-label="Delete preset ${esc(p.name)}">×</button>` : ""}</div>`).join("");
}
function applyCapPreset(style){
  const keep = {}; for (const k of CAP_KEEP) keep[k] = P.capStyle[k];
  P.capStyle = { ...capMigrate({}), ...style, ...keep };
  commit(); loadCapFont(); player.invalidate();
}
function drawCapThumbs(root = document){
  const list = capPresetList();
  root.querySelectorAll(".capthumb[data-cappreset]").forEach(el => {
    const pr = list.find(x => x.key === el.dataset.cappreset), cv = el.querySelector("canvas"); if (!pr || !cv || cv === capAnim.cv) return;
    captionThumb(cv, { ...capMigrate({}), ...pr.style });
    const f = pr.style.font; if (f && !el.dataset.fontok){ el.dataset.fontok = "1"; ensureCapFont(f).then(() => document.fonts.load(`700 40px "${f}"`, "Your caption here")).then(() => { if (cv !== capAnim.cv) captionThumb(cv, { ...capMigrate({}), ...pr.style }); }).catch(() => {}); }
  });
}
/* animação em laço num canvas de miniatura (um por vez) */
const capAnim = { cv: null, raf: 0 };
function capAnimate(cv, getStyle, opts = {}){
  cancelAnimationFrame(capAnim.raf); capAnim.cv = cv; if (!cv) return;
  const dur = opts.dur || 2.2, t0 = performance.now();
  const step = now => {
    if (capAnim.cv !== cv || !cv.isConnected) return;
    const t = ((now - t0) / 1000) % (dur + 0.5);                 // meia pausa vazia entre as voltas
    captionThumb(cv, { ...capMigrate({}), ...getStyle() }, opts.text, t, dur);
    capAnim.raf = requestAnimationFrame(step);
  };
  capAnim.raf = requestAnimationFrame(step);
}
/* prévia flutuante das animações: aparece ao lado do botão sob o mouse, com o estilo atual */
let capHoverEl = null;
function capHoverShow(btn){
  if (!capHoverEl){ capHoverEl = document.createElement("div"); capHoverEl.className = "caphover"; capHoverEl.innerHTML = `<canvas width="360" height="120"></canvas>`; document.body.appendChild(capHoverEl); }
  const set = btn.dataset.capanim ? { anim: btn.dataset.capanim } : (([k, v]) => k === "hiMode" ? { anim: "words", hiMode: v } : { [k]: v })(btn.dataset.capset.split(":"));
  const exit = "outAnim" in set;
  const r = btn.getBoundingClientRect(), w = 240, h = 80;
  capHoverEl.style.left = clamp(r.left + r.width / 2 - w / 2, 8, innerWidth - w - 8) + "px";
  capHoverEl.style.top = (r.top - h - 10 < 8 ? r.bottom + 10 : r.top - h - 10) + "px";
  capHoverEl.hidden = false;
  capAnimate(capHoverEl.firstChild, () => ({ ...capStyleOnly(P.capStyle), ...set }), { dur: exit ? 1.5 : 2.2 });
}
function capHoverHide(){ if (capHoverEl) capHoverEl.hidden = true; capAnimate(null); drawCapThumbs(); }
/* tamanho e largura da legenda no formato atual (cada formato guarda os seus) */
function capFmt(fid = fmt){
  const cs = P.capStyle; cs.by = cs.by || {};
  if (!cs.by[fid]){ const r = capOf(cs, fid); cs.by[fid] = { size: r.size, maxW: r.maxW }; }
  return cs.by[fid];
}
function objFor(name){
  const o = selObj();
  if (name === "capy"){ P.capStyle.yBy = { ...CAP_Y, ...(P.capStyle.y != null && !P.capStyle.yBy ? { reels: P.capStyle.y } : {}), ...(P.capStyle.yBy || {}) }; return P.capStyle.yBy; }
  if (name === "rel") return o && sel?.type === "ov" ? relOf(o, fmt) : null;
  if (name === "capf") return capFmt();
  if (name === "cappos"){                                      // posição em edição: objeto ligado à legenda (própria) ou à camada
    const c = selObj(); if (c?.kind !== "caption") return null;
    const p = capPos(c, capStyleFor(P, c), fmt);
    return { get x(){ return p.x; }, get y(){ return p.y; }, set x(v){ p.x = v; setCapPos(c, v, p.y); }, set y(v){ p.y = v; setCapPos(c, p.x, v); } };
  }
  if (name === "lka") return musicSegs(P).find(m => m.id === selObj()?.audio) || null;
  if (name === "zoom") return sel?.type === "zoom" ? selObj() : null;
  return { item: o, frame: o && sel?.type === "clip" ? F(o) : null, L: o?.L, proj: P, cap: P.capStyle }[name];
}
function fmtOut(v, fmt){ if (fmt === "deg") return (Math.round(v * 10) / 10) + "°"; if (fmt === "zoom%") return "+" + Math.round((v - 1) * 100) + "%"; return fmt === "%" ? Math.round(v * 100) + "%" : fmt === "x" ? v.toFixed(2) + "×" : fmt === "s" ? v.toFixed(1) + "s" : String(v); }
function fillInspector(){
  insp.querySelectorAll("[data-k]").forEach(el => {
    const o = objFor(el.dataset.obj); if (!o) return;
    const v = o[el.dataset.k];
    if (document.activeElement === el && el.type !== "range") return;
    if (el.dataset.t === "check") el.checked = !!v;
    else if (el.dataset.t === "time") el.value = fmtTime(v ?? 0, 2);
    else el.value = v ?? "";
  });
  insp.querySelectorAll("output[data-out]").forEach(out => {
    const [obj, k] = out.dataset.out.split("."); const o = objFor(obj); if (o) out.textContent = fmtOut(+o[k], out.dataset.fmt);
  });
  insp.querySelectorAll("[data-mode]").forEach(b => b.setAttribute("aria-pressed", String(objFor("frame")?.mode === b.dataset.mode)));
  insp.querySelectorAll("[data-capstyle]").forEach(b => b.setAttribute("aria-pressed", String(P.capStyle.style === b.dataset.capstyle)));
  insp.querySelectorAll("[data-fitbg]").forEach(b => b.setAttribute("aria-pressed", String((objFor("frame")?.bg ?? FIT_DEFAULTS.bg) === b.dataset.fitbg)));
  insp.querySelectorAll("[data-capanim]").forEach(b => b.setAttribute("aria-pressed", String((P.capStyle.anim || "pop") === b.dataset.capanim)));
  insp.querySelectorAll("[data-capset]").forEach(b => { const [k, v] = b.dataset.capset.split(":"); b.setAttribute("aria-pressed", String(String(P.capStyle[k] ?? CAP_DEFAULTS[k]) === v)); });
  insp.querySelectorAll("[data-captog]").forEach(b => b.setAttribute("aria-pressed", String(!!P.capStyle[b.dataset.captog])));
  if ((P.capStyle.anim || "pop") === "fade") insp.querySelector('[data-capanim="slide"]')?.setAttribute("aria-pressed", "true");   // projetos antigos com Fade up
  insp.querySelectorAll("[data-fit]").forEach(b => b.setAttribute("aria-pressed", String(selObj() && fitOf(selObj(), fmt) === b.dataset.fit)));
  { const zn = $("zAmtNum"), zo = objFor("zoom"); if (zn && zo && document.activeElement !== zn) zn.value = Math.round((zo.amount - 1) * 100);
    const zf = $("zFromNum"); if (zf && zo && document.activeElement !== zf) zf.value = Math.round(((zo.from ?? 1) - 1) * 100); }
  insp.querySelectorAll("[data-zfollow]").forEach(b => b.setAttribute("aria-pressed", String(objFor("zoom")?.follow === b.dataset.zfollow)));
  insp.querySelectorAll("[data-zease]").forEach(b => b.setAttribute("aria-pressed", String((objFor("zoom")?.ease || "smooth") === b.dataset.zease)));
  insp.querySelectorAll("[data-brand]").forEach(b => b.setAttribute("aria-pressed", String(selObj()?.L?.brand === b.dataset.brand)));
  const d = insp.querySelector("[data-dur]"); if (d && sel?.type === "clip"){ const c = selObj(); d.textContent = (c.out - c.in).toFixed(2) + " s"; }
}
function bindInspector(){
  insp.querySelectorAll("[data-k]").forEach(el => {
    const apply = final => {
      const o = el.dataset.obj === "rel" ? (selObj() && relEdit(selObj())) : objFor(el.dataset.obj); if (!o) return;
      const k = el.dataset.k, t = el.dataset.t;
      let v;
      if (t === "check") v = el.checked;
      else if (t === "time"){ v = toSeconds(el.value); if (!Number.isFinite(v)) return; }
      else if (t === "num"){ v = parseFloat(el.value); if (!Number.isFinite(v)) return; }
      else v = el.value;
      o[k] = v;
      if (k === "text" && o.kind === "caption" && (o.words || o.ref)){   // texto editado: os tempos por palavra são recalculados (texto novo + tamanho do bloco)
        if (!o.ref) o.ref = JSON.parse(JSON.stringify(o.words));         // ref = palavras da transcrição, guardadas na 1ª edição
        const w = retimeWords(o.ref, v, o.dur); if (w) o.words = w; else delete o.words;
      }
      normalize(); renderTimeline(); fillInspectorOutputs();
      if (sel?.type === "music" && (k === "vol")) {}
      player.seek(player.T);
      if (final){ commit(); fillInspector(); }
    };
    el.addEventListener("input", () => apply(false));
    el.addEventListener("change", () => apply(true));
  });
}
function fillInspectorOutputs(){
  insp.querySelectorAll("output[data-out]").forEach(out => { const [obj, k] = out.dataset.out.split("."); const o = objFor(obj); if (o) out.textContent = fmtOut(+o[k], out.dataset.fmt); });
  const d = insp.querySelector("[data-dur]"); if (d && sel?.type === "clip"){ const c = selObj(); d.textContent = (c.out - c.in).toFixed(2) + " s"; }
}

const scopeRow = o => `<div class="row"><span class="small muted">Position applies to</span><button class="seg" data-scope="all" aria-pressed="${scope === "all"}">All formats</button><button class="seg" data-scope="this" aria-pressed="${scope === "this"}">${FORMATS[fmt].short} only</button>${o.custom?.[fmt] ? `<button class="seg" id="resetFmt" title="Use the shared position again in this format">Match others</button>` : ""}</div>`;
/* ---------- várias seleções: propriedades em comum, aplicadas a todos ---------- */
function multiGroups(){
  const items = selItems();
  return {
    items,
    clip: items.filter(x => x.type === "clip").map(x => x.o),
    lett: items.filter(x => x.o.kind === "lettering").map(x => x.o),
    media: items.filter(x => x.o.kind === "image" || x.o.kind === "video").map(x => x.o),
    cap: items.filter(x => x.o.kind === "caption").map(x => x.o),
    mus: items.filter(x => x.type === "music").map(x => x.o),
    zoom: items.filter(x => x.type === "zoom").map(x => x.o),
    ov: items.filter(x => x.type !== "clip" && x.type !== "zoom").map(x => x.o),
  };
}
function fitDefaults(f){ for (const k in FIT_DEFAULTS) if (f[k] == null) f[k] = FIT_DEFAULTS[k]; return f; }
function getMulti(key){
  const [g, k] = key.split("."), G = multiGroups(), o = G[g]?.[0]; if (!o && g !== "cap") return null;
  if (g === "clip") return k === "bg" ? (F(o).bg ?? FIT_DEFAULTS.bg) : (F(o)[k] ?? FIT_DEFAULTS[k]);
  if (g === "lett") return k === "rs" ? relOf(o, fmt).rs : o.L[k];
  if (g === "media") return k === "rs" ? relOf(o, fmt).rs : k === "fit" ? fitOf(o, fmt) : o[k];
  if (g === "cap") return k === "size" || k === "maxW" ? capFmt()[k] : P.capStyle[k] ?? CAP_DEFAULTS[k];
  return o[k];
}
function setMulti(key, v){
  const [g, k] = key.split("."), G = multiGroups();
  if (g === "clip") for (const c of G.clip){ const f = F(c);
    if (k === "mode"){ f.mode = v; f.zoom = 1; f.y = 0.5; if (v === "fit"){ f.x = 0.5; fitDefaults(f); } }
    else { if (["bg", "blur", "dim"].includes(k)) fitDefaults(f); f[k] = v; } }
  if (g === "lett") for (const o of G.lett){
    if (k === "brand"){ const br = BRANDS.find(b => b.id === v); Object.assign(o.L, br.v); o.L.brand = v; }
    else if (k === "preset"){ if (v !== "") Object.assign(o.L, PRESETS[+v].v); }
    else if (k === "rs") relEdit(o).rs = v; else o.L[k] = v; }
  if (g === "media") for (const o of G.media){ if (k === "rs") relEdit(o).rs = v; else if (k === "fit") o.fitBy = { ...o.fitBy, [fmt]: v }; else o[k] = v; }
  if (g === "cap"){ if (k === "size" || k === "maxW") capFmt()[k] = v; else P.capStyle[k] = v; }
  if (g === "mus") for (const o of G.mus) o[k] = v;
  if (g === "zoom") for (const o of G.zoom) o[k] = v;
  if (g === "ov") for (const o of G.ov) o[k] = v;
}
function renderMulti(){
  const G = multiGroups(), n = G.items.length;
  const cnt = [[G.zoom, "zoom"], [G.clip, "clip"], [G.lett, "lettering"], [G.media, "media"], [G.cap, "caption"], [G.mus, "audio"]].filter(([a]) => a.length).map(([a, l]) => `${a.length} ${l}${a.length > 1 && l !== "media" && l !== "audio" ? "s" : ""}`).join(" · ");
  const mr = (key, label, min, max, step, fmtv = "") => `<div class="f"><label>${label} <output data-mo="${key}" data-fmt="${fmtv}"></output></label><input type="range" data-m="${key}" data-t="num" min="${min}" max="${max}" step="${step}"></div>`;
  const mb = (key, v, label) => `<button class="seg" data-mset="${key}" data-v="${v}">${label}</button>`;
  let h = `<h3>${n} items selected</h3><p class="hint" style="margin:0">${cnt}. Changes below apply to all of them.</p>`;
  if (G.ov.length) h += `<div class="sec"><b>Timing</b><div class="fields"><div class="f"><label>Duration (all)</label><input type="text" data-m="ov.dur" data-t="time"></div></div>
    <div class="row"><button class="seg" id="mAlign">Start all at playhead</button></div></div>`;
  if (G.clip.length){ const fitOn = G.clip.some(c => F(c).mode === "fit");
    h += `<div class="sec"><b>Clips (${G.clip.length}) · Transform ${FORMATS[fmt].label}</b>
      <div class="row">${mb("clip.mode", "fill", "Fill")}${mb("clip.mode", "fit", "Fit + background")}</div>
      ${mr("clip.zoom", "Scale", 0.5, 4, 0.01, "x")}
      ${fitOn ? `<div class="fitbg"><div class="row"><span class="small muted">Background</span>${mb("clip.bg", "blur", "Blur")}${mb("clip.bg", "solid", "Solid")}</div>${mr("clip.blur", "Blur", 0, 100, 1)}${mr("clip.dim", "Darken", 0, 1, 0.01, "%")}</div>` : ""}
    </div>`; }
  if (G.lett.length) h += `<div class="sec"><b>Letterings (${G.lett.length})</b>
      <div class="brands">${BRANDS.map(b => `<button class="seg" data-mset="lett.brand" data-v="${b.id}"><span class="chip"><i style="background:${b.v.dotsC1}"></i><i style="background:${b.v.dotsC2}"></i></span>${b.name}</button>`).join("")}</div>
      <div class="f"><label>Box</label><select data-m="lett.preset" data-t="text"><option value="">—</option>${PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join("")}</select></div>
      <label class="check"><input type="checkbox" data-m="lett.dotsOn" data-t="check"> Brand circles</label>
      <label class="check"><input type="checkbox" data-m="lett.exitOn" data-t="check"> Exit animation</label>
      <p class="hint" style="margin:0">Scale and position apply to ${FORMATS[fmt].label} only: each format keeps its own.</p>${mr("lett.rs", "Scale", 0.3, 2.5, 0.01, "%")}</div>`;
  if (G.media.length) h += `<div class="sec"><b>Media (${G.media.length})</b>
      <div class="row">${mb("media.fit", "cover", "Full screen")}${mb("media.fit", "free", "Free")}</div>
      ${mr("media.rs", `Size (${FORMATS[fmt].short})`, 0.04, 3, 0.01, "%")}${mr("media.opacity", "Opacity", 0, 1, 0.01, "%")}
      <div class="fields"><div class="f"><label>Fade in (s)</label><input type="number" data-m="media.fadeIn" data-t="num" min="0" max="10" step="0.05"></div><div class="f"><label>Fade out (s)</label><input type="number" data-m="media.fadeOut" data-t="num" min="0" max="10" step="0.05"></div></div></div>`;
  if (G.cap.length) h += `<div class="sec"><b>Captions (${G.cap.length})</b><p class="hint" style="margin:0">Caption style and animation are shared by all captions.</p>
      <div class="row">${mb("cap.anim", "pop", "Pop")}${mb("cap.anim", "slide", "Slide up")}${mb("cap.anim", "zoom", "Zoom in")}${mb("cap.anim", "type", "Typewriter")}${mb("cap.anim", "typefade", "Soft type")}${mb("cap.anim", "words", "Word by word")}${mb("cap.anim", "none", "None")}</div>
      <div class="row">${mb("cap.style", "box", "Box")}${mb("cap.style", "outline", "Outline")}${mb("cap.style", "shadow", "Shadow")}</div>${mr("cap.size", `Size (${FORMATS[fmt].short}, px)`, 24, 130, 1)}</div>`;
  if (G.zoom.length) h += `<div class="sec"><b>Zoom (${G.zoom.length})</b>${mr("zoom.amount", "Zoom amount", 1, 1.5, 0.005, "zoom%")}
      <div class="row">${mb("zoom.follow", "face", "Face")}${mb("zoom.follow", "center", "Center")}</div><div class="row">${mb("zoom.ease", "smooth", "Smooth")}${mb("zoom.ease", "linear", "Linear")}</div></div>`;
  if (G.mus.length) h += `<div class="sec"><b>Audio</b>${mr("mus.vol", "Volume", 0, 1, 0.01, "%")}</div>`;
  h += `<div class="row"><button class="seg" id="mDel">Delete selected</button><button class="seg" id="mNone">Deselect</button></div>`;
  insp.innerHTML = h;
  const fill = () => {
    insp.querySelectorAll("[data-m]").forEach(el => { if (document.activeElement === el && el.type !== "range") return;
      const v = getMulti(el.dataset.m); if (el.dataset.t === "check") el.checked = !!v; else if (el.dataset.t === "time") el.value = fmtTime(v ?? 0, 2); else if (el.tagName !== "SELECT") el.value = v ?? ""; });
    insp.querySelectorAll("[data-mo]").forEach(o => { const v = getMulti(o.dataset.mo); o.textContent = v == null ? "" : fmtOut(+v, o.dataset.fmt); });
    insp.querySelectorAll("[data-mset]").forEach(b => b.setAttribute("aria-pressed", String(String(getMulti(b.dataset.mset)) === b.dataset.v)));
  };
  insp.querySelectorAll("[data-m]").forEach(el => {
    const apply = final => {
      let v; const t = el.dataset.t;
      if (t === "check") v = el.checked; else if (t === "time"){ v = toSeconds(el.value); if (!Number.isFinite(v)) return; } else if (t === "num"){ v = parseFloat(el.value); if (!Number.isFinite(v)) return; } else v = el.value;
      setMulti(el.dataset.m, v); normalize(); renderTimeline(); player.invalidate(); fill();
      if (final) commit();
    };
    el.addEventListener("input", () => apply(false)); el.addEventListener("change", () => apply(true));
  });
  insp.querySelectorAll("[data-mset]").forEach(b => b.addEventListener("click", () => { setMulti(b.dataset.mset, b.dataset.v); normalize(); commit(); renderTimeline(); player.invalidate(); renderMulti(); }));
  insp.querySelectorAll("[data-scope]").forEach(b => b.addEventListener("click", () => { scope = b.dataset.scope; renderMulti(); }));
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
  on("mDel", () => deleteSelected(false));
  on("mNone", () => select(null));
  on("mAlign", () => { const T = player.T; for (const o of G.ov) o.start = r3(T); normalize(); commit(); renderTimeline(); player.invalidate(); });
  fill();
}

function renderInspector(){
  if (multi.length > 1) return renderMulti();
  const o = selObj();
  let html = "";
  const audioSec = (title = "Original audio") => `<div class="sec"><b>${title}</b>
        ${range("origVol", "Volume", 0, 1, 0.01, "proj", "%")}
        ${check("origMute", "Mute original audio", "proj")}
      </div>`;
  const capGen = `<div class="row"><button class="seg" id="capAuto">Auto captions (transcribe)</button><button class="seg" id="capFromLabels">From cut list quotes</button></div>`;
  if (!o){
    const total = totalDuration(P), nc = P.overlays.filter(x => x.kind === "caption").length;
    html = `<h3>Project</h3>
      <p class="hint" style="margin:0">${P.clips.length} clip${P.clips.length === 1 ? "" : "s"} · ${fmtTime(total, 1)} · ${P.overlays.length - nc} overlay${P.overlays.length - nc === 1 ? "" : "s"} · ${nc} caption${nc === 1 ? "" : "s"}${P.music ? " · audio" : ""}</p>
      ${P.blank ? `<div class="sec"><b>No main video</b>${numIn("blankDur", "Minimum length (s)", 1, 3600, 1, "proj")}<p class="hint" style="margin:0">Black background. The project grows on its own to fit whatever is on the timeline. Use the green icon on the left bar to add a main video later.</p></div>` : ""}
      ${audioSec()}
      <div class="sec"><b>Captions</b>${capGen}
        <p class="hint" style="margin:0">Auto captions transcribe the speech of every clip in the browser. Results are saved, so rebuilding or trimming reuses them.</p>
      </div>
      <div class="sec"><b>How to edit</b>
        <p class="hint" style="margin:0">Click an item on the timeline to edit it. Drag clip edges to trim (you can extend past the cut list: the original is never cut). Drag the middle of a clip to reorder.<br><br>Use the left bar (<b>+</b>, <b>Aa</b>, <b>CC</b>, footer) or drop images/videos from your computer onto the timeline. In the preview, drag to move and use the corner handles to scale.</p>
      </div>`;
  } else if (sel.type === "clip"){
    const i = P.clips.indexOf(o) + 1;
    if (F(o).mode === "fit") for (const k in FIT_DEFAULTS) if (F(o)[k] == null) F(o)[k] = FIT_DEFAULTS[k];
    html = `<h3><i style="background:var(--clip-2)"></i>Clip ${i}</h3>
      ${o.label ? `<p class="quote">${esc(o.label)}</p>` : ""}
      <div class="fields">
        ${timeIn("in", "In (source)")}
        ${timeIn("out", "Out (source)")}
        <div class="f"><span>Duration</span><b data-dur></b></div>
      </div>
      <div class="sec"><b>Fade</b><div class="fields">${numIn("fadeIn", "Fade in (s)", 0, 30, 0.1)}${numIn("fadeOut", "Fade out (s)", 0, 30, 0.1)}</div>
        <p class="hint" style="margin:0">Picture only: fades from/to black. The sound has its own fades below.</p></div>
      <div class="sec"><b>Audio</b>${range("vol", "Volume", 0, 1, 0.01, "item", "%")}
        <div class="fields">${numIn("aFadeIn", "Audio fade in (s)", 0, 30, 0.1)}${numIn("aFadeOut", "Audio fade out (s)", 0, 30, 0.1)}</div>
        <div class="row"><button class="seg" id="clipMute" aria-pressed="${!!o.mute}">${o.mute ? "Unmute" : "Mute"}</button></div></div>
      <div class="sec"><b>Transform · ${FORMATS[fmt].label}</b>
        <div class="row"><button class="seg" data-mode="fill">Fill</button><button class="seg" data-mode="fit">Fit + background</button></div>
        ${F(o).mode === "fit" ? `<div class="fitbg">
          <div class="row"><span class="small muted">Background</span><button class="seg" data-fitbg="blur">Blur</button><button class="seg" data-fitbg="solid">Solid</button></div>
          ${(F(o).bg ?? FIT_DEFAULTS.bg) === "blur" ? range("blur", "Blur", 0, 100, 1, "frame") : `<div class="f"><label>Color</label><input type="color" data-obj="frame" data-k="bgColor" data-t="text"></div>`}
          ${range("dim", "Darken", 0, 1, 0.01, "frame", "%")}
        </div>` : ""}
        ${kfHead("zoom", "Scale")}${range("zoom", "", 0.5, 4, 0.01, "frame", "x")}
        ${kfHead("pos", "Position")}${range("x", "X", 0, 1, 0.001, "frame", "%")}
        ${range("y", "Y", 0, 1, 0.001, "frame", "%")}
        ${kfHead("rot", "Rotation")}${range("rot", "", -180, 180, 0.5, "frame", "deg")}
        <div id="kfCurve"></div>
        <div class="row"><button class="seg" id="faceOne">Reframe on face</button><button class="seg" id="centerOne">Reset</button><button class="seg" id="frameAll">Apply to all clips</button></div>
        <div class="row"><button class="seg" id="clipZoom">${"Zoom on this cut"}</button></div>
        <p class="hint" style="margin:0">Drag the video in the preview to reposition; use the corner handles or the vertical bar to scale.</p>
      </div>
      ${audioSec("Original audio (all clips)")}`;
  } else if (sel.type === "zoom"){
    for (const k in ZOOM_DEFAULTS) if (o[k] == null) o[k] = ZOOM_DEFAULTS[k];
    const zc = clipAt(P, Math.min(o.start + 0.001, clipsDuration(P) - 0.001))?.clip;
    html = `<h3><i style="background:var(--orange)"></i>Zoom</h3>
      <div class="zamt"><b>+</b><input id="zFromNum" type="number" min="0" step="1" inputmode="numeric" aria-label="Zoom at the start of the block, in percent"><b>%</b><b class="zto" aria-hidden="true">→</b><b>+</b><input id="zAmtNum" type="number" min="0" step="1" inputmode="numeric" aria-label="Zoom amount in percent (type any value)"><b>%</b><span>start → end of the block · type any value</span></div>
      ${range("amount", "Zoom amount (slider up to +300%)", 1, 4, 0.01, "zoom", "zoom%")}
      <div class="zthumbs"><figure><canvas id="zThA"></canvas><figcaption>Start</figcaption></figure><span class="zarrow" aria-hidden="true">→</span><figure><canvas id="zThB"></canvas><figcaption>End</figcaption></figure></div>
      <div class="sec"><b>Focal point</b>
        <div class="row"><button class="seg" data-zfollow="face">Face</button><button class="seg" data-zfollow="center">Center</button><button class="seg" data-zfollow="custom">Custom</button></div>
        <p class="hint" style="margin:0">The orange dot in the preview is the point the zoom goes to: drag it to move.${o.follow === "face" ? " With Face, each cut uses its own face." : ""}</p>
        ${o.follow === "face" && zc && !zc.face ? `<p class="hint" style="margin:0">No face found for this cut yet: using the center. <button class="seg" id="zFindFace">Find face</button></p>` : ""}
      </div>
      <div class="sec"><b>Timing</b>
        <div class="fields">${timeIn("start", "Start")}${numIn("dur", "Duration (s)", 0.2, 36000, 0.1)}</div>
        <div class="row"><button class="seg" data-zease="smooth">Smooth</button><button class="seg" data-zease="linear">Linear</button></div>
        <p class="hint" style="margin:0">The zoom is its own layer: drag or stretch it on the timeline over as many cuts as you want and the push-in keeps going across them.</p>
      </div>
      <div class="row"><button class="seg" id="zPreview">▶ Preview</button><button class="seg" id="zAllCuts">Stretch over the whole video</button><button class="seg" id="zDel">Remove</button></div>`;
  } else if (sel.type === "ov" && o.kind === "caption"){
    const cs = P.capStyle = capMigrate(P.capStyle);           // estilo antigo → chaves novas (fundo, contorno e sombra independentes)
    html = `<h3><i style="background:#e8d36a"></i>Caption</h3>
      <div class="f"><label>Text (Enter = new line)</label><textarea data-obj="item" data-k="text" data-t="text" rows="3"></textarea></div>
      <div class="fields">${timeIn("start", "Start")}${timeIn("dur", "Duration")}</div>
      <div class="row"><button class="seg" id="capNext">+ Next caption</button></div>
      <div class="f"><label>Caption layer (each layer has its own style and position)</label><div class="row">${Array.from({ length: capRowCount() }, (_, i) => `<button class="seg" data-caplayer="${i}" aria-pressed="${(o.track || 0) === i}">${i + 1}</button>`).join("")}<button class="seg" data-caplayer="new" title="Move this caption to a new layer">+ New layer</button></div></div>
      <p class="hint" style="margin:0">Everything below applies to <b>all captions${capRowCount() > 1 ? " on layer " + ((o.track || 0) + 1) : ""}</b>. Size, width and position are set per format (now: <b>${FORMATS[fmt].label}</b>).</p>
      <div class="sec"><b>Presets</b>
        <div class="capgrid" id="capGrid">${capPresetCards()}</div>
        <div class="row"><input id="capPName" type="text" placeholder="Name for the current style" maxlength="40" style="flex:1;min-width:120px" aria-label="Preset name"><button class="seg" id="capPSave">Save as preset</button></div>
        <p class="hint" id="capPMsg" style="margin:0">${isAdmin() ? "You are connected as administrator: saved presets go to Assets, for everyone." : "Saved presets stay in this browser. Connected as administrator (Assets), they are saved for everyone."}</p>
      </div>
      <details class="sec capsec" open><summary>Animation</summary>
        <p class="hint" style="margin:0">Hover a button to preview it.</p>
        <div class="row"><button class="seg" data-capanim="pop">Pop</button><button class="seg" data-capanim="slide">Slide up</button><button class="seg" data-capanim="zoom">Zoom in</button><button class="seg" data-capanim="type">Typewriter</button><button class="seg" data-capanim="typefade">Soft type</button><button class="seg" data-capanim="words">Word by word</button><button class="seg" data-capanim="none">None</button></div>
        ${range("speed", "Speed", 0.4, 2.5, 0.05, "cap", "x")}
        <div class="f"><label>Exit animation (end of each caption)</label><div class="row"><button class="seg" data-capset="outAnim:none">None</button><button class="seg" data-capset="outAnim:fade">Fade out</button><button class="seg" data-capset="outAnim:pop">Pop out</button><button class="seg" data-capset="outAnim:down">Slide down</button><button class="seg" data-capset="outAnim:up">Slide up</button></div></div>
        <div class="f"><label>Word by word: highlight</label><div class="row"><button class="seg" data-capset="hiMode:color">Color</button><button class="seg" data-capset="hiMode:box">Box</button><button class="seg" data-capset="hiMode:scale">Grow</button></div></div>
        ${colorF("hi", "Highlight color")}
        ${colorF("hiText", "Text on highlight box")}
        ${check("reveal", "Animation word by word", "cap")}
      </details>
      <details class="sec capsec" open><summary>Font</summary>
        <div class="fields">
          <div class="f full"><label>Font (type to search all Google Fonts)</label><input type="text" list="gfList" id="capFont" value="${esc(cs.font)}" placeholder="Montserrat, Poppins, Bebas Neue…" autocomplete="off" spellcheck="false">
            <div class="row fontquick">${Object.keys(CAP_FONTS).map(f => `<button class="seg" data-capfont="${f}" style="font-family:'${f}',sans-serif">${f}</button>`).join("")}</div></div>
          <div class="f full"><label>Weight and style</label><div class="row fontstyle">
            ${[[500, "Medium"], [600, "SemiBold"], [700, "Bold"], [800, "ExtraBold"], [900, "Black"]].map(([w, n]) => `<button class="seg ico" data-capset="weight:${w}" title="${n}" aria-label="${n}"><span style="font-weight:${w}">A</span></button>`).join("")}
            <i class="vsep" aria-hidden="true"></i>
            <button class="seg ico" data-captog="italic" title="Italic" aria-label="Italic"><span style="font-style:italic;font-family:Georgia,serif;font-weight:700">I</span></button>
            <button class="seg ico" data-captog="upper" title="All caps" aria-label="All caps"><span style="font-weight:800;letter-spacing:.02em">AA</span></button>
          </div></div>
        </div>
        ${colorF("color", "Text color")}
        ${range("size", `Size (${FORMATS[fmt].short}, px)`, 24, 130, 1, "capf")}
        ${range("spacing", "Letter spacing", -0.05, 0.3, 0.005, "cap")}
        ${range("lineH", "Line height", 0.95, 1.8, 0.01, "cap")}
        <p class="hint" style="margin:0">Some fonts have a single weight (Bebas Neue, Anton, Archivo Black): Weight and Italic change little on them.</p>
      </details>
      <details class="sec capsec" open><summary>Background</summary>
        ${check("box", "Show background box", "cap")}
        ${colorF("boxColor", "Color")}
        <div class="f"><label>Shape</label><div class="row"><button class="seg" data-capset="boxMode:line">Per line</button><button class="seg" data-capset="boxMode:block">One block</button></div></div>
        ${range("boxAlpha", "Opacity", 0, 1, 0.01, "cap", "%")}
        ${range("boxRadius", "Corner radius", 0, 0.7, 0.01, "cap")}
        ${range("boxPad", "Padding", 0.08, 0.9, 0.01, "cap")}
      </details>
      <details class="sec capsec"><summary>Outline</summary>
        ${check("outline", "Show outline", "cap")}
        ${colorF("outColor", "Color")}
        ${range("outW", "Thickness", 0.02, 0.45, 0.01, "cap")}
      </details>
      <details class="sec capsec"><summary>Shadow</summary>
        ${check("shadow", "Show shadow", "cap")}
        ${colorF("shColor", "Color")}
        ${range("shAlpha", "Opacity", 0, 1, 0.01, "cap", "%")}
        ${range("shBlur", "Blur", 0, 0.8, 0.01, "cap")}
        ${range("shY", "Offset down", 0, 0.3, 0.005, "cap")}
      </details>
      <details class="sec capsec" open><summary>Position · ${FORMATS[fmt].short}</summary>
        <div class="f"><label>Position of this caption</label><div class="row"><button class="seg" data-cappos="layer" aria-pressed="${!o.pos}">Same as the layer</button><button class="seg" data-cappos="own" aria-pressed="${!!o.pos}">Independent</button></div></div>
        ${range("x", `Horizontal position (${FORMATS[fmt].short})`, 0.05, 0.95, 0.001, "cappos", "%")}
        ${range("y", `Vertical position (${FORMATS[fmt].short})`, 0.05, 0.95, 0.001, "cappos", "%")}
        <div class="row"><button class="seg" id="capCenter">Center horizontally</button></div>
        ${range("maxW", `Max width (${FORMATS[fmt].short})`, 0.4, 1.6, 0.01, "capf", "%")}
        <p class="hint" style="margin:0">Drag a caption in the preview to move it in any direction (Shift = one axis). With <b>Same as the layer</b>, all captions of the layer move together; with <b>Independent</b>, only this one moves.</p>
      </details>
      <div class="sec"><b>Generate</b>${capGen}</div>`;
  } else if (sel.type === "ov" && o.kind === "lettering"){
    const recent = recentLetterings();
    html = `<h3><i style="background:var(--let)"></i>Lettering</h3>
      <div class="fields">${timeIn("start", "Start")}${timeIn("dur", "Duration")}</div>
      ${recent.length ? `<div class="f"><label>Recent letterings</label><select id="recentL"><option value="">— choose —</option>${recent.map((h, i) => `<option value="${i}">${esc(h.name)}</option>`).join("")}</select></div>` : ""}
      <div class="f"><label>Name</label><textarea data-obj="L" data-k="title" data-t="text" rows="1"></textarea></div>
      <div class="f"><label>Description (Enter = new line)</label><textarea data-obj="L" data-k="desc" data-t="text" rows="3"></textarea></div>
      <div class="f"><label>CRM</label><div class="row" style="flex-wrap:nowrap"><select data-obj="L" data-k="crmUF" data-t="text" style="width:78px">${UFS.map(u => `<option>${u}</option>`).join("")}</select><input type="text" id="crmNum" data-obj="L" data-k="crmNum" data-t="text" placeholder="Number (paste the CRM)"></div>
        ${check("crmShow", "Show CRM", "L")}</div>
      <div class="f"><label>RQE (optional)</label><input type="text" id="rqeNum" inputmode="numeric" placeholder="RQE number"></div>
      <div class="sec"><b>Style</b>
        <div class="brands">${BRANDS.map(b => `<button class="seg" data-brand="${b.id}"><span class="chip"><i style="background:${b.v.dotsC1}"></i><i style="background:${b.v.dotsC2}"></i></span>${b.name}</button>`).join("")}</div>
        <div class="f"><label>Box</label><select id="boxPreset"><option value="">—</option>${PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join("")}</select></div>
        ${check("dotsOn", "Brand circles", "L")}
        ${check("exitOn", "Exit animation", "L")}
        <p class="hint" style="margin:0">Scale and position below apply to <b>${FORMATS[fmt].label}</b> only: each format keeps its own size.</p>
        ${range("rs", `Scale (${FORMATS[fmt].short})`, 0.3, 2.5, 0.01, "rel", "%")}
        <div class="row"><button class="seg" id="resetPos">Reset ${FORMATS[fmt].short}</button><button class="seg" id="openLetGen">Edit in Lettering generator</button><button class="seg" id="saveLetDB">Save to database</button></div>
        <p class="hint" style="margin:0">Typography, colors and timing come from what is saved in Gerador de Lettering on this browser. <button class="seg" id="reloadStyle">Reload saved style</button></p>
      </div>`;
  } else if (sel.type === "ov"){
    const m = media.get(mediaIdOf(o, fmt)), nv = FORMAT_IDS.filter(f => o.mediaBy?.[f]).length;
    html = `<h3><i style="background:var(--med)"></i>${o.footer ? "Footer" : o.kind === "video" ? "Video overlay" : "Image overlay"}</h3>
      <p class="hint" style="margin:0">${esc(m?.name || "")}${m?.w ? ` · ${m.w}×${m.h}` : ""} <span class="tag">${FORMATS[fmt].short}</span></p>
      ${m?.offline ? `<div class="row"><span class="tag warn">offline</span><button class="seg" id="ovRelink">Locate file…</button></div>` : ""}
      ${o.audio ? `<div class="sec"><b>🔗 Linked audio</b>${range("vol", "Audio volume", 0, 1, 0.01, "lka", "%")}<div class="row"><button class="seg" id="ovUnlink">Unlink audio</button></div></div>` : ""}
      ${o.footer ? "" : `<div class="row"><button class="seg" id="ovVariants">Versions per format${nv ? ` (${nv + 1} files)` : ""}…</button></div>`}
      <div class="fields">${timeIn("start", "Start")}${timeIn("dur", "Duration")}${o.kind === "video" ? timeIn("in", "Source in") : ""}</div>
      <div class="sec"><b>Transform</b>
        ${o.footer ? `<div class="row"><button class="seg" id="editFooter">Edit footer in generator</button></div>` : ""}
        <p class="hint" style="margin:0">Mode, size and position apply to <b>${FORMATS[fmt].label}</b> only: each format keeps its own.</p>
        <div class="row"><button class="seg" data-fit="cover">Full screen</button><button class="seg" data-fit="free">Free</button><button class="seg" id="centerOv">Center</button></div>
        ${fitOf(o, fmt) === "free" ? range("rs", `Size (${FORMATS[fmt].short})`, 0.04, 3, 0.01, "rel", "%") : ""}
        ${range("opacity", "Opacity", 0, 1, 0.01, "item", "%")}
        <div class="fields">${numIn("fadeIn", "Fade in (s)", 0, 10, 0.05)}${numIn("fadeOut", "Fade out (s)", 0, 10, 0.05)}</div>
        <p class="hint" style="margin:0">In Free mode, drag in the preview to move and use the corner handles to scale.${o.kind === "video" ? " Its sound (if any) is the linked audio item on an Audio layer." : ""}</p>
      </div>`;
  } else if (sel.type === "music"){
    const m = media.get(o.mediaId);
    html = `<h3><i style="background:var(--mus)"></i>${o.link ? "🔗 Linked audio" : `Audio · Audio ${(o.track || 0) + 1}`}</h3>
      ${o.link ? `<p class="hint" style="margin:0">Linked to its video: it moves, trims and splits together with it. Volume and fades are set here.</p>` : ""}
      <p class="hint" style="margin:0">${esc(m?.name || "")}${m?.duration ? " · " + fmtTime(m.duration) : ""}</p>
      ${range("vol", "Volume", 0, 1, 0.01, "item", "%")}
      <div class="fields">${numIn("fadeIn", "Fade in (s)", 0, 30, 0.1)}${numIn("fadeOut", "Fade out (s)", 0, 30, 0.1)}
        ${timeIn("start", "Start")}${timeIn("in", "Source in")}${timeIn("dur", "Duration")}</div>
      <div class="row">${o.link ? `<button class="seg" id="musicUnlink">Unlink from video</button>` : ""}<button class="seg" id="musicMute" aria-pressed="${!!o.mute}">${o.mute ? "Unmute" : "Mute"}</button><button class="seg" id="musicSplit">Split at playhead</button><button class="seg" id="musicFit">Extend to end</button>${o.link ? "" : `<button class="seg" id="musicSwap">Replace file</button>`}</div>
      <p class="hint" style="margin:0">On the timeline: drag the lower edges to trim, the middle to move, the white dots to set the fades and the white line up or down for volume. The razor (C) or Split cuts the audio.</p>
      ${audioSec()}`;
  }
  insp.innerHTML = html;
  bindInspector(); fillInspector(); bindExtras(o);
}

function parseCRM(raw){
  const up = String(raw).toLocaleUpperCase("pt-BR").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const rest = up.replace(/\bCRM\b|^CRM|CRM(?=[A-Z]{2}\b)/g, " ");
  let uf = null; for (const m of rest.matchAll(/(?:^|[^A-Z])([A-Z]{2})(?![A-Z])/g)) if (UFS.includes(m[1])){ uf = m[1]; break; }
  const nm = (rest.match(/\d[\d.\-\/]*\d|\d/g) || []).sort((x, y) => y.length - x.length)[0] || "";
  return { uf, num: nm };
}
function lChanged(){ commit(); renderTimeline(); player.invalidate(); fillInspector(); }

/* ---------- keyframes do vídeo (posição, escala, rotação), um conjunto por formato ---------- */
let kfSel = null;                                              // keyframe selecionado: { cid, prop, t }
const kfHas = (c, prop) => { const kf = c.frames?.[fmt]?.kf; return !!kf && (prop ? !!kf[prop]?.length : Object.values(kf).some(l => l?.length)); };
const kfList = (c, prop) => c?.frames?.[fmt]?.kf?.[prop] || [];
function kfGet(ks){ const c = P.clips.find(c => c.id === ks?.cid); return c ? kfList(c, ks.prop).find(k => Math.abs(k.t - ks.t) < 1e-4) || null : null; }
const KF_NAME = { pos: "Position", zoom: "Scale", rot: "Rotation" };
const kfHead = (prop, label) => `<div class="kfhead" data-kfhead="${prop}"><button type="button" class="kfbtn" data-kfp="${prop}" title="Animate ${label.toLowerCase()}: add or remove a keyframe at the playhead" aria-label="${label} keyframe at the playhead" aria-pressed="false"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1 11 6 6 11 1 6z"/></svg></button><b>${label}</b><span class="kfnav" hidden><button type="button" class="seg ico" data-kfgo="${prop}:-1" title="Previous ${label.toLowerCase()} keyframe" aria-label="Previous ${label.toLowerCase()} keyframe">‹</button><button type="button" class="seg ico" data-kfgo="${prop}:1" title="Next ${label.toLowerCase()} keyframe" aria-label="Next ${label.toLowerCase()} keyframe">›</button><button type="button" class="seg" data-kfoff="${prop}" title="Remove the ${label.toLowerCase()} animation (keeps the current value)">Clear</button></span></div>`;
function kfAfter(){ commit(); renderTimeline(); player.invalidate(); fillInspector(); }
/* diamante do painel: liga a animação (1º keyframe no cursor) ou põe/tira um keyframe no cursor */
function kfToggle(prop){
  const c = selObj(); if (sel?.type !== "clip" || !c) return;
  const f = frameOf(c, fmt), t = r3(srcTimeOf(c)), list = kfList(c, prop), i = kfNear(list, t);
  if (i >= 0){
    const cur = kfAt(list, t, KF_PROPS[prop]);
    list.splice(i, 1);
    if (!list.length){ if (prop === "pos"){ f.x = r3(cur.x); f.y = r3(cur.y); } else f[prop] = r3(cur.v); delete f.kf[prop]; if (!Object.keys(f.kf).length) delete f.kf; }
    kfSel = null;
  } else { kfPut(c, prop, {}); kfSel = { cid: c.id, prop, t }; }
  kfAfter();
}
/* botões da barra da timeline: keyframe de posição, escala ou rotação no cursor (no corte selecionado ou no que está sob o cursor) */
function kfAddAt(prop){
  let c = sel?.type === "clip" ? selObj() : null;
  if (!c){ const at = P.clips.length ? clipAt(P, player.T) : null; if (!at || player.T > clipsDuration(P)){ toast("Move the playhead over a video clip to add a keyframe.", "warn"); return; } c = at.clip; select({ type: "clip", id: c.id }); }
  kfPut(c, prop, {}); kfSel = { cid: c.id, prop, t: r3(srcTimeOf(c)) }; const k = kfList(c, prop)[kfNear(kfList(c, prop), kfSel.t)]; if (k) kfSel.t = k.t;
  kfAfter();
}
$("kfAddPos").addEventListener("click", () => kfAddAt("pos")); $("kfAddZoom").addEventListener("click", () => kfAddAt("zoom")); $("kfAddRot").addEventListener("click", () => kfAddAt("rot"));
function kfClear(prop){
  const c = selObj(); if (sel?.type !== "clip" || !c) return; const f = frameOf(c, fmt), list = kfList(c, prop); if (!list.length) return;
  const cur = kfAt(list, srcTimeOf(c), KF_PROPS[prop]);
  if (prop === "pos"){ f.x = r3(cur.x); f.y = r3(cur.y); } else f[prop] = r3(cur.v);
  delete f.kf[prop]; if (!Object.keys(f.kf).length) delete f.kf; kfSel = null; kfAfter();
}
function kfDelete(ks){
  const c = P.clips.find(c => c.id === ks.cid), k = kfGet(ks); if (!c || !k) return;
  const f = frameOf(c, fmt), list = kfList(c, ks.prop);
  if (list.length === 1){ if (ks.prop === "pos"){ f.x = k.x; f.y = k.y; } else f[ks.prop] = k.v; delete f.kf[ks.prop]; if (!Object.keys(f.kf).length) delete f.kf; }
  else list.splice(list.indexOf(k), 1);
  kfSel = null; kfAfter();
}
function kfSeek(c, t){ const i = P.clips.indexOf(c); if (i >= 0) player.seek(clipStarts(P)[i] + clamp(t, c.in, c.out - 0.001) - c.in); }
function kfGo(prop, dir){
  const c = selObj(); if (sel?.type !== "clip" || !c) return; const t = srcTimeOf(c), list = kfList(c, prop).filter(k => k.t >= c.in - 1e-3 && k.t <= c.out + 1e-3);
  const k = dir < 0 ? [...list].reverse().find(k => k.t < t - 0.021) : list.find(k => k.t > t + 0.021); if (!k) return;
  kfSel = { cid: c.id, prop, t: k.t }; kfSeek(c, k.t); renderTimeline(); fillInspector();
}
/* faixa Keyframes da timeline: um losango por keyframe do formato atual (escala em cima, posição no meio, rotação embaixo) */
function renderKfRow(starts){
  const row = rowsLayer.querySelector('[data-row="kf"]'); if (!row) return;
  const html = [];
  P.clips.forEach((c, i) => { for (const prop of ["zoom", "pos", "rot"]){
    // linha fina entre dois keyframes quando o valor muda de um para o outro; sem linha quando o valor fica parado (igual ou Hold)
    const L = kfList(c, prop);
    for (let q = 0; q < L.length - 1; q++){
      const a = L[q], b = L[q + 1]; if (a.e === "hold" || KF_PROPS[prop].every(key => Math.abs(a[key] - b[key]) < 1e-4)) continue;
      const t0 = Math.max(a.t, c.in), t1 = Math.min(b.t, c.out); if (t1 <= t0) continue;
      html.push(`<span class="kfl ${prop}" style="left:${((starts[i] + t0 - c.in) * pps).toFixed(1)}px;width:${((t1 - t0) * pps).toFixed(1)}px"></span>`);
    }
    for (const k of L){
    if (k.t < c.in - 1e-3 || k.t > c.out + 1e-3) continue;
    const on = kfSel && kfSel.cid === c.id && kfSel.prop === prop && Math.abs(kfSel.t - k.t) < 1e-4;
    html.push(`<i class="kfd ${prop}${on ? " sel" : ""}" data-kfc="${c.id}" data-kfprop="${prop}" data-kft="${k.t}" style="left:${((starts[i] + k.t - c.in) * pps).toFixed(1)}px" title="${KF_NAME[prop]} keyframe · ${fmtTime(starts[i] + k.t - c.in, 2)}"></i>`);
  } } });
  row.innerHTML = html.join("");
}
/* arrastar um losango muda o instante do keyframe (sem passar dos vizinhos nem sair do corte) */
let kfDrag = null;
rowsLayer.addEventListener("pointerdown", e => {
  const d = e.target.closest(".kfd"); if (!d || e.button !== 0) return;
  e.stopPropagation(); e.preventDefault();
  const c = P.clips.find(c => c.id === d.dataset.kfc), prop = d.dataset.kfprop, ks = { cid: c.id, prop, t: +d.dataset.kft }, k = kfGet(ks); if (!k) return;
  if (!(sel?.type === "clip" && sel.id === c.id)) select({ type: "clip", id: c.id });
  kfSel = ks; player.pause(); kfSeek(c, k.t);
  const list = kfList(c, prop), i = list.indexOf(k);
  kfDrag = { c, prop, k, x0: e.clientX, t0: k.t, lo: Math.max(c.in, i > 0 ? list[i - 1].t + 0.034 : -1e9), hi: Math.min(c.out, i < list.length - 1 ? list[i + 1].t - 0.034 : 1e9), moved: false };
  rowsLayer.setPointerCapture(e.pointerId); renderTimeline(); fillInspector();
});
rowsLayer.addEventListener("pointermove", e => {
  if (!kfDrag) return; const dx = e.clientX - kfDrag.x0; if (!kfDrag.moved && Math.abs(dx) < 3) return;
  kfDrag.moved = true;
  let t = clamp(kfDrag.t0 + dx / pps, kfDrag.lo, kfDrag.hi);
  if (snapOn && !e.altKey){ const st = clipStarts(P)[P.clips.indexOf(kfDrag.c)], ph = kfDrag.c.in + player.T - st; if (Math.abs(ph - t) * pps < 7) t = clamp(ph, kfDrag.lo, kfDrag.hi); }
  kfDrag.k.t = r3(t); kfSel = { cid: kfDrag.c.id, prop: kfDrag.prop, t: kfDrag.k.t };
  renderTimeline(); player.invalidate(); kfPanelSync(true);
});
const kfDragEnd = () => { if (!kfDrag) return; const m = kfDrag.moved; kfDrag = null; if (m){ commit(); fillInspector(); } };
rowsLayer.addEventListener("pointerup", kfDragEnd); rowsLayer.addEventListener("pointercancel", kfDragEnd);
/* painel: estado dos losangos, valores no cursor e o editor de curva do keyframe selecionado */
let kfSyncKey = "";
function kfPanelSync(force){
  if (sel?.type !== "clip") return; const c = selObj(); if (!c || !insp.querySelector("[data-kfp]")) return;
  const t = srcTimeOf(c), key = c.id + "|" + fmt + "|" + t.toFixed(3) + "|" + JSON.stringify(c.frames?.[fmt]?.kf || 0) + "|" + JSON.stringify(kfSel);
  if (!force && key === kfSyncKey) return; kfSyncKey = key;
  for (const b of insp.querySelectorAll("[data-kfp]")){
    const prop = b.dataset.kfp, list = kfList(c, prop), at = kfNear(list, t) >= 0;
    b.classList.toggle("on", list.length > 0); b.classList.toggle("at", at); b.setAttribute("aria-pressed", String(at));
    b.parentElement.querySelector(".kfnav").hidden = !list.length;
  }
  if (kfHas(c)) fillInspector();
  kfCurveRender(c);
}
function kfCurveRender(c){
  const box = $("kfCurve"); if (!box) return;
  const k = kfSel && kfSel.cid === c.id ? kfGet(kfSel) : null;
  if (!k){ box.innerHTML = kfHas(c) ? `<p class="hint" style="margin:6px 0 0">Select a keyframe on the Keyframes track to adjust its curve.</p>` : ""; box.dataset.key = ""; return; }
  const list = kfList(c, kfSel.prop), nx = list[list.indexOf(k) + 1], key = kfSel.prop + "|" + k.t + "|" + (nx ? nx.t : "") ;
  if (box.dataset.key !== key){
    box.dataset.key = key;
    box.innerHTML = `<div class="kfcurve"><b>Curve · ${KF_NAME[kfSel.prop]} keyframe${nx ? ` → next (${(nx.t - k.t).toFixed(2)} s)` : ""}</b>`
      + (nx ? `<div class="row" style="flex-wrap:wrap">${[["linear", "Linear"], ["in", "Ease in"], ["out", "Ease out"], ["inout", "Ease in-out"], ["hold", "Hold"]].map(([id, lb]) => `<button type="button" class="seg" data-kfease="${id}">${lb}</button>`).join("")}</div>
        <canvas id="kfCv" width="440" height="300" aria-label="Curve between this keyframe and the next: drag the two handles"></canvas>
        <p class="hint" style="margin:0">Drag the two handles to shape how the value moves from this keyframe to the next.</p>`
        : `<p class="hint" style="margin:0">This is the last keyframe: the value holds from here on. Select an earlier keyframe to shape the curve.</p>`)
      + `<div class="row"><button type="button" class="seg" id="kfDel">Delete keyframe</button></div></div>`;
    box.querySelectorAll("[data-kfease]").forEach(b => b.addEventListener("click", () => { const q = kfGet(kfSel); if (!q) return; const id = b.dataset.kfease; if (id === "hold") q.e = "hold"; else if (id === "linear") delete q.e; else q.e = [...KF_EASES[id]]; commit(); player.invalidate(); kfCurveDraw(); }));
    $("kfDel").addEventListener("click", () => kfSel && kfDelete(kfSel));
    const cv = $("kfCv"); if (cv){
      let h = -1; const pad = 26, pos = e => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width * cv.width, pad, cv.width - pad), (e.clientY - r.top) / r.height * cv.height]; };
      const toUV = ([x, y]) => [clamp((x - pad) / (cv.width - 2 * pad), 0, 1), clamp(1 - (y - pad) / (cv.height - 2 * pad), -0.4, 1.4)];
      cv.addEventListener("pointerdown", e => { const q = kfGet(kfSel); if (!q) return; const cur = Array.isArray(q.e) ? q.e : [...KF_EASES.linear], [u, v] = toUV(pos(e));
        h = Math.hypot(u - cur[0], v - cur[1]) <= Math.hypot(u - cur[2], v - cur[3]) ? 0 : 1; q.e = [...cur]; q.e[h * 2] = +u.toFixed(3); q.e[h * 2 + 1] = +v.toFixed(3); cv.setPointerCapture(e.pointerId); player.invalidate(); kfCurveDraw(); });
      cv.addEventListener("pointermove", e => { if (h < 0) return; const q = kfGet(kfSel); if (!q) return; const [u, v] = toUV(pos(e)); q.e[h * 2] = +u.toFixed(3); q.e[h * 2 + 1] = +v.toFixed(3); player.invalidate(); kfCurveDraw(); });
      const end = () => { if (h >= 0){ h = -1; commit(); } }; cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
    }
  }
  kfCurveDraw();
}
function kfCurveDraw(){
  const cv = $("kfCv"), k = kfGet(kfSel); if (!k) return;
  const cur = k.e === "hold" ? "hold" : Array.isArray(k.e) ? k.e : KF_EASES.linear;
  insp.querySelectorAll("[data-kfease]").forEach(b => { const id = b.dataset.kfease; b.setAttribute("aria-pressed", String(id === "hold" ? cur === "hold" : cur !== "hold" && KF_EASES[id].every((v, i) => Math.abs(v - cur[i]) < 0.005))); });
  if (!cv) return;
  const g = cv.getContext("2d"), W2 = cv.width, H2 = cv.height, pad = 26, X = u => pad + u * (W2 - 2 * pad), Y = v => pad + (1 - v) * (H2 - 2 * pad), css = getComputedStyle(document.documentElement);
  g.clearRect(0, 0, W2, H2);
  g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = 1; g.strokeRect(X(0), Y(1), X(1) - X(0), Y(0) - Y(1));
  g.setLineDash([4, 5]); g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(1), Y(1)); g.stroke(); g.setLineDash([]);
  g.strokeStyle = css.getPropertyValue("--accent").trim() || "#0ae448"; g.lineWidth = 4; g.beginPath();
  if (cur === "hold"){ g.moveTo(X(0), Y(0)); g.lineTo(X(1), Y(0)); g.lineTo(X(1), Y(1)); }
  else for (let i = 0; i <= 60; i++){ const u = i / 60, v = bezierAt(cur, u); i ? g.lineTo(X(u), Y(v)) : g.moveTo(X(u), Y(v)); }
  g.stroke();
  if (cur !== "hold"){
    g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 2;
    g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(cur[0]), Y(cur[1])); g.moveTo(X(1), Y(1)); g.lineTo(X(cur[2]), Y(cur[3])); g.stroke();
    g.fillStyle = "#fff"; for (const [u, v] of [[cur[0], cur[1]], [cur[2], cur[3]]]){ g.beginPath(); g.arc(X(u), Y(v), 9, 0, 7); g.fill(); }
  }
}
function bindExtras(o){
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
  insp.querySelectorAll("[data-kfp]").forEach(b => b.addEventListener("click", () => kfToggle(b.dataset.kfp)));
  insp.querySelectorAll("[data-kfgo]").forEach(b => b.addEventListener("click", () => { const [p, d] = b.dataset.kfgo.split(":"); kfGo(p, +d); }));
  insp.querySelectorAll("[data-kfoff]").forEach(b => b.addEventListener("click", () => kfClear(b.dataset.kfoff)));
  kfSyncKey = ""; kfPanelSync(true);
  insp.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", () => {
    const f = F(selObj()); f.mode = b.dataset.mode; f.zoom = 1; f.x = f.mode === "fit" ? 0.5 : f.x; f.y = 0.5;
    if (f.mode === "fit") for (const k in FIT_DEFAULTS) if (f[k] == null) f[k] = FIT_DEFAULTS[k];
    commit(); renderInspector(); player.invalidate();
  }));
  insp.querySelectorAll("[data-fitbg]").forEach(b => b.addEventListener("click", () => { const f = F(selObj()); for (const k in FIT_DEFAULTS) if (f[k] == null) f[k] = FIT_DEFAULTS[k]; f.bg = b.dataset.fitbg; commit(); renderInspector(); player.invalidate(); }));
  on("centerOne", () => { Object.assign(F(selObj()), { x: 0.5, y: 0.5, zoom: 1 }); commit(); fillInspector(); player.invalidate(); });
  on("frameAll", () => { const f = frameOf(selObj(), fmt); for (const c of P.clips) if (c !== selObj()){ const { kf, ...base } = JSON.parse(JSON.stringify(f)); c.frames[fmt] = base; } commit(); player.invalidate(); toast(`Transform applied to all clips (${FORMATS[fmt].label}).`, "ok"); });
  on("faceOne", async () => {
    const c = selObj(), b = $("faceOne"); b.disabled = true; b.textContent = "Searching…";
    if (needSource()) return;
    try { const [fc] = await findFaces(P.source.url, [c]);
      if (fc){ setFace(c, fc); for (const fid of FORMAT_IDS) if (fid !== "wide") frameOf(c, fid).mode = "fill"; applyFace(c); commit(); fillInspector(); player.invalidate(); }
      else toast("No face found in this clip.", "warn");
    } catch (e){ toast("Could not load the face detector.", "warn"); }
    b.disabled = false; b.textContent = "Reframe on face";
  });
  insp.querySelectorAll("[data-fit]").forEach(b => b.addEventListener("click", () => { const x = selObj(); x.fitBy = { ...x.fitBy, [fmt]: b.dataset.fit }; commit(); renderInspector(); player.invalidate(); }));
  on("ovVariants", () => openVariants(selObj()));
  on("ovUnlink", () => unlinkAudio(selObj()));
  on("musicUnlink", () => unlinkAudio(null, selObj()));
  on("musicMute", () => toggleMute(selObj().id));
  on("clipMute", () => { toggleMute(null, selObj().id); player.seek(player.T); });
  on("ovRelink", () => relinkPick(mediaIdOf(selObj(), fmt)));
  on("centerOv", () => { const t = relEdit(selObj()); t.rx = 0.5; t.ry = 0.5; commit(); player.invalidate(); });
  insp.querySelectorAll("[data-scope]").forEach(b => b.addEventListener("click", () => { scope = b.dataset.scope; renderInspector(); }));
  on("resetFmt", () => { const x = selObj(); if (x.custom) delete x.custom[fmt]; commit(); renderInspector(); player.invalidate(); });
  on("musicSplit", () => splitMusicAt(selObj(), player.T));
  on("musicFit", () => { const m = selObj(), len = media.get(m.mediaId)?.duration || 3600; m.dur = r3(Math.min(totalDuration(P) - m.start, len - m.in)); normalize(); commit(); renderTimeline(); fillInspector(); });
  on("musicSwap", () => $("fileMusic").click());
  on("clipZoom", () => {                                       // zoom novo no lugar deste corte (ou seleciona o que já existe ali)
    const c = selObj(), i = P.clips.indexOf(c), st = clipStarts(P)[i], d = c.out - c.in;
    let z = P.zooms.find(x => x.start < st + d - 1e-3 && st < x.start + x.dur - 1e-3);
    if (!z){ z = { ...newZoom(c), id: uid(), start: r3(st), dur: r3(d) }; P.zooms.push(z); normalize(); commit(); renderTimeline(); }
    select({ type: "zoom", id: z.id }); player.seek(z.start + 0.001);
  });
  insp.querySelectorAll("[data-zfollow]").forEach(b => b.addEventListener("click", () => { const z = selObj(); z.follow = b.dataset.zfollow; commit(); renderTimeline(); renderInspector(); player.invalidate(); }));
  insp.querySelectorAll("[data-zease]").forEach(b => b.addEventListener("click", () => { selObj().ease = b.dataset.zease; commit(); fillInspector(); player.invalidate(); }));
  on("zAllCuts", () => { const z = selObj(); P.zooms = [z]; z.start = 0; z.dur = r3(clipsDuration(P)); normalize(); commit(); renderTimeline(); renderInspector(); player.invalidate(); toast("One continuous zoom over the whole video.", "ok"); });
  on("zDel", () => deleteSelected(false));
  on("zPreview", () => { const z = selObj(); zoomPlay(z); });
  for (const [zid, zkey] of [["zAmtNum", "amount"], ["zFromNum", "from"]]){ const zn = $(zid); if (zn){
      const put = final => { const z = selObj(); if (sel?.type !== "zoom" || !z) return; const v = parseFloat(zn.value); if (!Number.isFinite(v)) return; z[zkey] = +(1 + clamp(v, 0, 5000) / 100).toFixed(4); if (final){ commit(); renderTimeline(); } fillInspector(); player.invalidate(); zoomThumbs(); };
      zn.addEventListener("input", () => put(false)); zn.addEventListener("change", () => put(true)); } }
  if (sel?.type === "zoom") zoomThumbs();
  on("zFindFace", async () => {
    const c = clipAt(P, Math.min(selObj().start + 0.001, clipsDuration(P) - 0.001))?.clip, b = $("zFindFace"); if (!c) return; b.disabled = true; b.textContent = "Searching…";
    if (needSource()){ b.disabled = false; b.textContent = "Find face"; return; }
    try { const [fc] = await findFaces(P.source.url, [c]); if (fc){ setFace(c, fc); commit(); renderTimeline(); renderInspector(); player.invalidate(); } else toast("No face found in this clip.", "warn"); }
    catch (e){ toast("Could not load the face detector.", "warn"); }
    if (b.isConnected){ b.disabled = false; b.textContent = "Find face"; }
  });
  on("editFooter", () => openFooter(selObj()?.id));
  on("capFromLabels", captionsFromLabels);
  on("capAuto", runAutoCaptions);
  insp.querySelectorAll("[data-capanim]").forEach(b => b.addEventListener("click", () => { P.capStyle.anim = b.dataset.capanim; commit(); fillInspector(); capPlay(); }));
  insp.querySelectorAll("[data-cappos]").forEach(b => b.addEventListener("click", () => setCapOwn(selObj(), b.dataset.cappos === "own")));
  on("capCenter", () => { const c = selObj(), p = capPos(c, capStyleFor(P, c), fmt); setCapPos(c, 0.5, p.y); commit(); fillInspector(); player.invalidate(); });
  on("capNext", () => { const c = selObj(); addCaption(c.start + c.dur, undefined, c.track || 0); });
  insp.querySelectorAll("[data-caplayer]").forEach(b => b.addEventListener("click", () => {
    const c = selObj(); if (c?.kind !== "caption") return;
    const to = b.dataset.caplayer === "new" ? capRowCount() : +b.dataset.caplayer; if (to === (c.track || 0)) return;
    if (P.overlays.some(x => x !== c && x.kind === "caption" && (x.track || 0) === to && x.start < c.start + c.dur - 1e-4 && c.start < x.start + x.dur - 1e-4)){ toast(`Layer ${to + 1} already has a caption at this time.`, "warn"); return; }
    capLayer(to); c.track = to; P.capRows = Math.max(P.capRows || 1, to + 1);
    commit(); loadCapFont(); renderTimeline(); renderInspector(); player.invalidate();
  }));
  insp.querySelectorAll("[data-capstyle]").forEach(b => b.addEventListener("click", () => { P.capStyle.style = b.dataset.capstyle; commit(); renderInspector(); player.invalidate(); }));
  const capReplay = () => capPlay();
  insp.querySelectorAll("[data-capset]").forEach(b => b.addEventListener("click", () => { const [k, v] = b.dataset.capset.split(":"); P.capStyle[k] = k === "weight" ? +v : v; commit(); fillInspector();
    if (k === "weight"){ loadCapFont(); drawCapThumbs(); }
    if (k === "hiMode") capReplay();
    else if (k === "outAnim"){ const c = selObj(); if (c?.kind === "caption" && v !== "none") capPlay(0.8, true); else player.invalidate(); }   // mostra a saída
    else player.invalidate(); }));
  insp.querySelectorAll("[data-cappreset]").forEach(b => {
    b.addEventListener("click", e => {
      if (e.target.closest("[data-cappdel]")) return;
      const pr = capPresetList().find(x => x.key === b.dataset.cappreset); if (!pr) return;
      applyCapPreset(pr.style); renderInspector(); capReplay();
    });
    // passar o mouse: a miniatura toca a animação do preset
    b.addEventListener("pointerenter", () => { const pr = capPresetList().find(x => x.key === b.dataset.cappreset); if (pr) capAnimate(b.querySelector("canvas"), () => pr.style); });
    b.addEventListener("pointerleave", () => { capAnimate(null); drawCapThumbs(); });
  });
  insp.querySelectorAll("[data-cappdel]").forEach(x => x.addEventListener("click", async e => {
    e.stopPropagation(); const pr = capPresetList().find(p => p.key === x.dataset.cappdel); if (!pr || !confirm(`Delete the preset "${pr.name}"?`)) return;
    try { await removeCapPreset(pr.id); renderInspector(); toast("Preset apagado.", "ok"); } catch (err){ toast("Couldn't delete: " + (err.message || err), "warn"); }
  }));
  $("capPSave")?.addEventListener("click", async () => {
    const nm = $("capPName").value.trim(); if (!nm){ $("capPName").focus(); toast("Give the preset a name.", "warn"); return; }
    $("capPSave").disabled = true;
    try { const where = await saveCapPreset(nm, capStyleOnly(P.capStyle)); renderInspector(); toast(where === "shared" ? `Preset "${nm}" saved to Assets, for everyone.` : `Preset "${nm}" salvo neste navegador.`, "ok"); }
    catch (err){ $("capPSave").disabled = false; toast("Couldn't save the preset: " + (err.message || err), "warn"); }
  });
  // prévia ao passar o mouse nas animações (entrada, saída e destaque da palavra)
  insp.querySelectorAll("[data-capanim], [data-capset^='outAnim:'], [data-capset^='hiMode:']").forEach(b => {
    b.addEventListener("pointerenter", () => capHoverShow(b));
    b.addEventListener("pointerleave", capHoverHide);
  });
  insp.querySelectorAll("[data-captog]").forEach(b => b.addEventListener("click", () => { const k = b.dataset.captog; P.capStyle[k] = !P.capStyle[k]; commit(); fillInspector(); loadCapFont(); drawCapThumbs(); player.invalidate(); }));
  insp.querySelectorAll("[data-capcolor]").forEach(b => b.addEventListener("click", () => { const [k, v] = b.dataset.capcolor.split(":"); P.capStyle[k] = v; commit(); fillInspector(); drawCapThumbs(); player.invalidate(); }));
  const setFont = name => { name = String(name || "").trim(); if (!name) return; P.capStyle.font = name; commit(); if ($("capFont")) $("capFont").value = name; loadCapFont(true); };
  $("capFont")?.addEventListener("change", e => setFont(e.target.value));
  insp.querySelectorAll("[data-capfont]").forEach(b => b.addEventListener("click", () => setFont(b.dataset.capfont)));
  if (o?.kind === "caption"){ loadCapFont(); loadGoogleFontList(); drawCapThumbs(); if (!capDB.loaded) loadCapPresets().then(() => { if (selObj()?.kind === "caption") renderInspector(); }); }
  if (o?.kind === "lettering"){
    const L = o.L;
    insp.querySelectorAll("[data-brand]").forEach(b => b.addEventListener("click", () => { const br = BRANDS.find(x => x.id === b.dataset.brand); Object.assign(L, br.v); L.brand = br.id; lChanged(); }));
    const bp = $("boxPreset"); bp.addEventListener("change", () => { if (bp.value !== ""){ Object.assign(L, PRESETS[+bp.value].v); lChanged(); } });
    const crm = $("crmNum");
    const applyCRM = raw => {
      const m = String(raw).match(/R\.?\s*Q\.?\s*E\.?[^\d]*([\d.\s]+)/i);
      if (m){ raw = String(raw).slice(0, m.index); L.rqes = [{ esp: "", num: m[1].replace(/\D/g, "") }]; }
      const r = parseCRM(raw); if (r.uf) L.crmUF = r.uf; L.crmNum = r.num; if (r.num) L.crmShow = true; lChanged();
      $("rqeNum").value = L.rqes?.[0]?.num || "";
    };
    crm.addEventListener("paste", e => { const t = e.clipboardData?.getData("text"); if (!t) return; e.preventDefault(); applyCRM(t); });
    crm.addEventListener("change", () => applyCRM(crm.value));
    const rq = $("rqeNum"); rq.value = L.rqes?.[0]?.num || "";
    rq.addEventListener("input", () => { L.rqes = [{ esp: L.rqes?.[0]?.esp || "", num: rq.value.replace(/\D/g, "") }]; player.invalidate(); });
    rq.addEventListener("change", () => { rq.value = L.rqes[0].num; lChanged(); });
    on("openLetGen", () => openLetteringGen(o.id));
    on("saveLetDB", () => saveLetteringToDB(L, $("saveLetDB")));
    on("resetPos", () => { const t = relEdit(o); t.rx = 0; t.ry = 0; t.rs = 1; lChanged(); });
    on("reloadStyle", () => { Object.assign(L, savedLetteringStyle()); lChanged(); toast("Lettering Generator style applied.", "ok"); });
    const rs = $("recentL");
    if (rs) rs.addEventListener("change", () => {
      const h = recentLetterings()[+rs.value]; if (!h) return;
      const keep = { exitOn: L.exitOn };
      for (const k of Object.keys(L)) delete L[k];
      Object.assign(L, L_DEFAULTS);
      for (const k in h.s) if (!["res", "fps", "fname", "fitAuto", "pos", "offX", "offY", "dur"].includes(k)) L[k] = h.s[k];
      Object.assign(L, keep); lChanged();
    });
  }
}

/* ================= etapa 3: exportar ================= */
let abortCtl = null;
function baseName(){ return (P.source?.name || "reels").replace(/\.[^.]+$/, "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "reels"; }
function renderSummary(){
  if (!$("expName").value) $("expName").value = baseName();
  const s = clipStarts(P);
  $("summary").innerHTML = P.clips.map((c, i) => `<div class="li"><b>${fmtTime(s[i], 1)} · ${(c.out - c.in).toFixed(1)}s</b><span>${esc(c.label || `Cut ${i + 1}`)}</span></div>`).join("")
    + `<div class="li"><b>Total</b><span>${fmtTime(totalDuration(P), 1)}</span></div>`
    + `<div class="li"><b>Overlays</b><span>${P.overlays.filter(o => o.kind === "lettering").length} lettering(s), ${P.overlays.filter(o => o.kind === "image" || o.kind === "video").length} media, ${P.overlays.filter(o => o.kind === "caption").length} caption(s)</span></div>`
    + `<div class="li"><b>Audio</b><span>${(n => n ? `${n} item(s)` : "none")(musicSegs(P).length)}</span></div>`;
  if (P.source){ const sz = srcKeyFile().size; $("prSrcSize").textContent = `(${(sz / 1e6).toFixed(sz > 1e8 ? 0 : 1)} MB)`; if (!$("prSrc").dataset.touched) $("prSrc").checked = sz < 300e6; }
  if (!exportSupported()) setStatus($("expStatus"), "This browser can't export video. Use an up-to-date Chrome or Edge on a computer.", "err");
  renderExpSize();
}
$("prSrc").addEventListener("change", () => { $("prSrc").dataset.touched = "1"; });
/* estimativa do tamanho do MP4: duração × (dados de vídeo da qualidade escolhida + áudio). O codificador mira essa taxa,
   então o arquivo real costuma ficar um pouco abaixo, principalmente em imagem parada ou em 720p. */
function renderExpSize(){
  const el = $("expSize"); if (!el || !built) return;
  const fmts = [...document.querySelectorAll("#exportDlg input[type=checkbox][value]")].filter(c => c.checked && FORMATS[c.value]).map(c => c.value);
  const dur = totalDuration(P); if (!fmts.length || !dur){ el.textContent = fmts.length ? "" : "Choose at least one format to see the estimated size."; return; }
  const mb = b => b >= 1e9 ? (b / 1e9).toFixed(2) + " GB" : b >= 1e7 ? Math.round(b / 1e6) + " MB" : (b / 1e6).toFixed(1) + " MB";
  const per = fmts.map(f => [f, dur * (+$("expQ").value * (f === "square" ? 0.75 : 1) + 192000) / 8]), tot = per.reduce((a, x) => a + x[1], 0);
  el.innerHTML = `<b>Estimated size: about ${mb(tot)}</b>` + (per.length > 1 ? ` <span>(${per.map(([f, b]) => `${FORMATS[f].label.split(" ")[0]} ${mb(b)}`).join(" · ")})</span>` : "")
    + `<br><span>${fmtTime(dur, 1)} at ${(+$("expQ").value / 1e6)} Mbps. Quality and length set the size; resolution and FPS change how sharp and smooth it looks, not how big the file is.</span>`;
}
for (const id of ["expQ", "expRes", "expFps"]) $(id).addEventListener("change", renderExpSize);
$("exportDlg").addEventListener("change", e => { if (e.target.matches("input[type=checkbox][value]")) renderExpSize(); });
/* tempo digitado na barra da timeline: 12.5 · 1:23 · 01:23.4 · 1:02:03 · 90s · também com vírgula */
function parseTc(txt){
  const t = String(txt).trim().toLowerCase().replace(/,/g, ".").replace(/s$/, ""); if (!t || !/^[\d:.\s]+$/.test(t)) return null;
  const p = t.split(":").map(x => x.trim()); if (p.length > 3 || p.some(x => x === "" || isNaN(+x))) return null;
  return p.reduce((a, x) => a * 60 + +x, 0);
}
{ const tc = $("tlTc");
  const go = () => { const v = parseTc(tc.value); if (v == null){ tc.classList.add("bad"); setTimeout(() => tc.classList.remove("bad"), 600); tc.value = fmtTime(player.T, 2); return; }
    player.pause(); player.seek(clamp(v, 0, totalDuration(P))); tc.value = fmtTime(player.T, 2); revealPlayhead(); };
  tc.addEventListener("focus", () => tc.select());
  tc.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Enter"){ e.preventDefault(); go(); tc.blur(); } else if (e.key === "Escape"){ tc.value = fmtTime(player.T, 2); tc.blur(); } });
  tc.addEventListener("change", go);
}
function revealPlayhead(){ const x = player.T * pps; if (x < scroll.scrollLeft + 20 || x > scroll.scrollLeft + scroll.clientWidth - 40) scroll.scrollLeft = Math.max(0, x - scroll.clientWidth / 2); }
/* fps do vídeo base (lido do arquivo MP4/MOV; do original, se o projeto usa uma cópia otimizada) */
async function sourceFps(){
  const src = P.source; if (!src) return null;
  if (src.fps) return src.fps;
  const file = src.orig?.file || src.file; if (!file) return null;
  try { const v = await openMp4Video(file); const f = v?.fps; if (f > 1 && f < 241){ const std = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120].find(x => Math.abs(x - f) < 0.02); src.fps = std || Math.round(f * 1000) / 1000; return src.fps; } } catch (e) { log("aviso", "fps do vídeo base: " + (e.message || e)); }
  return null;
}
function expFpsValue(){ const v = $("expFps").value; return v === "src" ? (P.source?.fps || 30) : +v; }
function openExport(){ if (!built) return; if (needSource()){ $("fileSrcRelink").click(); return; }
  { const o = $("expFpsSrc"), sel0 = $("expFps"); o.disabled = true; o.textContent = P.source ? "Same as source (reading…)" : "Same as source (no main video)"; if (sel0.value === "src" && !P.source) sel0.value = "30";
    sourceFps().then(f => { if (f){ o.disabled = false; o.textContent = `Same as source (${+f.toFixed(3)} fps)`; } else { o.textContent = "Same as source (not available for this file)"; if (sel0.value === "src") sel0.value = "30"; } renderSummary?.(); }); }
  $("expSrcRow").hidden = !P.source?.orig?.file;
  const offs = [...media.values()].filter(m => m.offline && (musicSegs(P).some(x => x.mediaId === m.id) || P.overlays.some(o => FORMAT_IDS.some(f => mediaIdOf(o, f) === m.id))));
  if (offs.length) toast(`Heads up: ${offs.length} offline media will be left out of the export (${offs.map(m => m.name).join(", ")}).`, "warn"); $("expName").value = $("expName").value || safeName($("projName").value.trim() || baseName()); renderSummary(); openModal("exportDlg"); }
/* Exportar: segurar 0,3 s. O botão enche e um som sobe de tom; ao completar abre o popup.
   Soltar antes cancela (o enchimento volta) e mostra "Hold to export". Teclado: segurar Enter ou Espaço. */
const HOLD_MS = 300, exBtn = $("openExport");
let hold = null, actx = null, hintT = 0;
function holdTone(){
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === "suspended") actx.resume();
    const t = actx.currentTime, o = actx.createOscillator(), o2 = actx.createOscillator(), g = actx.createGain();
    o.type = "sine"; o2.type = "triangle";
    o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(660, t + HOLD_MS / 1000);
    o2.frequency.setValueAtTime(440, t); o2.frequency.exponentialRampToValueAtTime(1320, t + HOLD_MS / 1000);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.06); g.gain.linearRampToValueAtTime(0.08, t + HOLD_MS / 1000);
    const g2 = actx.createGain(); g2.gain.value = 0.25; o2.connect(g2); g2.connect(g); o.connect(g); g.connect(actx.destination);
    o.start(t); o2.start(t);
    return { stop(ok){ const n = actx.currentTime; g.gain.cancelScheduledValues(n); g.gain.setValueAtTime(g.gain.value, n); g.gain.exponentialRampToValueAtTime(0.0001, n + (ok ? 0.05 : 0.12)); o.stop(n + 0.2); o2.stop(n + 0.2);
      if (ok){ // "pop" de confirmação
        const p = actx.createOscillator(), pg = actx.createGain(); p.type = "triangle"; p.frequency.setValueAtTime(880, n); p.frequency.exponentialRampToValueAtTime(1760, n + 0.08);
        pg.gain.setValueAtTime(0.12, n); pg.gain.exponentialRampToValueAtTime(0.0001, n + 0.22); p.connect(pg); pg.connect(actx.destination); p.start(n); p.stop(n + 0.25);
      } } };
  } catch (e){ return { stop(){} }; }
}
function holdStart(e){
  if (exBtn.disabled || hold) return;
  e.preventDefault?.();
  exBtn.classList.remove("back", "done"); exBtn.classList.add("holding");
  $("holdHint").classList.remove("show");
  hold = { t0: performance.now(), tone: holdTone(), raf: 0 };
  const step = now => {
    if (!hold) return;
    const p = Math.min(1, (now - hold.t0) / HOLD_MS);
    exBtn.style.setProperty("--p", p.toFixed(3));
    if (p >= 1){ const h = hold; hold = null; h.tone.stop(true); exBtn.classList.remove("holding"); exBtn.classList.add("done"); setTimeout(() => { exBtn.style.setProperty("--p", 0); }, 160); openExport(); return; }
    hold.raf = requestAnimationFrame(step);
  };
  hold.raf = requestAnimationFrame(step);
}
function holdEnd(){
  if (!hold) return;
  const h = hold; hold = null; cancelAnimationFrame(h.raf); h.tone.stop(false);
  exBtn.classList.remove("holding"); exBtn.classList.add("back"); exBtn.style.setProperty("--p", 0);
  $("holdHint").textContent = "Hold to export"; $("holdHint").classList.add("show"); clearTimeout(hintT); hintT = setTimeout(() => $("holdHint").classList.remove("show"), 1600);
}
/* botão desligado (sem vídeo na timeline): explica por quê em vez de ficar mudo */
exBtn.parentElement.addEventListener("pointerdown", () => {
  if (!exBtn.disabled) return;
  const h = $("holdHint"); h.textContent = "Import a video first"; h.classList.add("show");
  clearTimeout(hintT); hintT = setTimeout(() => { h.classList.remove("show"); h.textContent = "Hold to export"; }, 1800);
});
exBtn.addEventListener("pointerdown", e => { if (e.button === 0){ exBtn.setPointerCapture?.(e.pointerId); holdStart(e); } });
exBtn.addEventListener("pointerup", holdEnd);
exBtn.addEventListener("pointercancel", holdEnd);
exBtn.addEventListener("lostpointercapture", holdEnd);
exBtn.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) holdStart(e); else if (e.key === "Enter" || e.key === " ") e.preventDefault(); });
exBtn.addEventListener("keyup", e => { if (e.key === "Enter" || e.key === " ") holdEnd(); });
exBtn.addEventListener("blur", holdEnd);
exBtn.addEventListener("contextmenu", e => e.preventDefault());
const chosenFormats = () => [...document.querySelectorAll("#expFmts input:checked")].map(i => i.value);
$("doExport").addEventListener("click", async () => {
  if (!exportSupported()){ setStatus($("expStatus"), "This browser can't export video. Use an up-to-date Chrome or Edge.", "err"); return; }
  const fmts = chosenFormats(); if (!fmts.length){ setStatus($("expStatus"), "Choose at least one format.", "warn"); return; }
  player.pause();
  $("doExport").disabled = true; $("cancelExport").hidden = false;
  const box = $("expResult"); box.innerHTML = ""; box.hidden = true;
  abortCtl = new AbortController();
  const prog = (f, txt) => { $("expProg").style.width = (f * 100).toFixed(1) + "%"; if (txt) setStatus($("expStatus"), txt); };
  try {
    prog(0, "Reading the audio…");
    const mainBuf = mainBufPromise ? await mainBufPromise : null;
    const musicBuf = new Map();
    for (const id of new Set(musicSegs(P).map(m => m.mediaId))){ const b = await (media.get(id)?.bufPromise ?? null); if (b) musicBuf.set(id, b); }
    const base = ($("expName").value.trim() || baseName()).replace(/[^\w.\- ]+/g, "_").replace(/\.mp4$/i, "").replace(/_(reels|square|wide)$/i, "");
    const warns = new Set();
    // edição feita no vídeo convertido: o export pode ler as imagens do original (mesmos tempos, mais qualidade)
    const so = P.source?.orig, origUrl = so?.file && $("expSrc").value === "orig" ? (so.url || (so.url = URL.createObjectURL(so.file))) : null;
    if (so?.file) log("info", `export a partir do vídeo ${origUrl ? "original" : "convertido"}`);
    for (let i = 0; i < fmts.length; i++){
      const fid = fmts[i], f = FORMATS[fid];
      log("info", `exportação ${f.label}: ${$("expRes").selectedOptions[0].text} · ${expFpsValue()} fps · ${$("expQ").selectedOptions[0].text}`);
      const tExp = performance.now();
      const { blob, warnings, info } = await exportMp4(P, media, {
        sourceUrl: origUrl,
        fid, fps: expFpsValue(), scale: +$("expRes").value, bitrate: +$("expQ").value * (fid === "reels" ? 1 : fid === "square" ? 0.75 : 1),
        mainBuf, musicBuf, signal: abortCtl.signal,
        onProgress: (x, txt) => prog((i + x) / fmts.length, `${f.label} (${i + 1}/${fmts.length}): ${txt || ""}`),
      });
      warnings.forEach(w => warns.add(w));
      log("ok", `${f.label} exportado em ${((performance.now() - tExp) / 1000).toFixed(1)}s · ${(blob.size / 1e6).toFixed(1)} MB`, info);
      const name = `${base}_${fid}.mp4`, url = URL.createObjectURL(blob);
      const card = document.createElement("div"); card.className = "res";
      card.innerHTML = `<b></b><video controls playsinline></video><button class="primary">Download MP4</button><span class="muted small"></span>`;
      card.querySelector("b").textContent = f.label;
      card.querySelector("video").src = url;
      card.querySelector("span").textContent = `${name} · ${(blob.size / 1e6).toFixed(1)} MB`;
      card.querySelector("button").addEventListener("click", async () => {
        try { await deliverFile(blob, name); } catch (err){ if (err?.code !== "declined") toast("Couldn't download: " + (err?.message || err?.code || err), "warn"); }
      });
      box.appendChild(card); box.hidden = false;
    }
    setStatus($("expStatus"), `Done: ${fmts.length} format${fmts.length > 1 ? "s" : ""}. Use the buttons below to download.${warns.size ? " " + [...warns].join(" ") : ""}`, warns.size ? "warn" : "ok");
    prog(1);
  } catch (err){
    if (err.name === "AbortError") setStatus($("expStatus"), "Export cancelled.", "warn");
    else { log("erro", "exportação falhou:", err); setStatus($("expStatus"), "Export error: " + (err.message || err), "err"); }
    prog(0);
  } finally { $("doExport").disabled = false; $("cancelExport").hidden = true; abortCtl = null; useFormat(fmt); player.invalidate(); }
});
$("cancelExport").addEventListener("click", () => abortCtl?.abort());

/* Exportar para o Premiere: pacote .zip com XML + letterings em .mov + legendas .srt + mídias */
$("doPremiere").addEventListener("click", async () => {
  player.pause();
  if (!P.source){ setStatus($("prStatus"), "The Premiere package needs a main video.", "warn"); return; }
  const btn = $("doPremiere"); btn.disabled = true;
  const prog = (f, txt) => { $("prProg").style.width = (f * 100).toFixed(1) + "%"; if (txt) setStatus($("prStatus"), txt); };
  try {
    const name = $("projName").value.trim() || baseName();
    const t0 = performance.now();
    const formats = chosenFormats(); if (!formats.length) throw new Error("choose at least one format");
    const { zip, files } = await exportPremiere(P, media, { fps: Math.round(expFpsValue()), includeSource: $("prSrc").checked, name, formats, onProgress: prog });
    useFormat(fmt);
    const fname = `${safeName(name)} - Premiere.zip`;
    log("ok", `pacote do Premiere: ${(zip.size / 1e6).toFixed(1)} MB em ${((performance.now() - t0) / 1000).toFixed(1)}s`, files);
    setStatus($("prStatus"), `Done: ${fname} (${(zip.size / 1e6).toFixed(1)} MB). Unzip it and, in Premiere, use File › Import on the .xml (instructions in the README).`, "ok");
    await deliverFile(zip, fname);
  } catch (err){
    log("erro", "exportar para o Premiere:", err);
    setStatus($("prStatus"), err?.code === "declined" ? "Download cancelado." : "Error: " + (err.message || err), err?.code === "declined" ? "warn" : "err");
  } finally { btn.disabled = false; }
});


/* ================= projetos: salvar e abrir ================= */
const isArtifact = () => IN_ARTIFACT;
async function deliverFile(blob, filename){
  if (isArtifact()){
    const dl = await window.claude.use("downloads");
    if (!dl) throw new Error("download unavailable in this preview");
    await dl.save({ filename, data: blob }); return;
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
/* o projeto em JSON (sem os arquivos). withSrc = o vídeo original vai junto no pacote */
function projectJSON(withSrc){
  const k = srcKeyFile();
  return {
    format: FORMAT, version: VERSION, name: $("projName").value.trim() || "Projeto", savedAt: new Date().toISOString(),
    cutText: $("cutText").value,
    blank: !!P.blank, blankDur: P.blankDur || 10,
    source: !P.source ? null : { name: P.source.name, size: k.size, lastModified: k.lastModified, type: P.source.file?.type ?? P.source.type ?? "", duration: P.source.duration, w: P.source.w, h: P.source.h, path: withSrc ? "source/" + safeName(P.source.name) : null },
    clips: P.clips, overlays: P.overlays, music: P.music, musicMore: P.musicMore || [], origVol: P.origVol, origMute: P.origMute, capStyle: P.capLayers[0], capLayers: P.capLayers, capRows: P.capRows, zooms: P.zooms || [],
    media: [...media.values()].map(metaOf),
    transcripts: getTranscripts(k),
    settings: { capModel: $("capModel").value },
  };
}
function openSaveDialog(){
  if (!built) return;
  const big = srcKeyFile().size, off = !P.source || !!P.source.offline;
  $("saveSrc").checked = !off && big < 300e6; $("saveSrc").disabled = off;
  $("saveSrcSize").textContent = off ? "(offline)" : `(${(big / 1e6).toFixed(big > 1e8 ? 0 : 1)} MB)`;
  $("saveStatus").textContent = ""; $("saveProg").style.width = "0";
  $("saveDlg").hidden = false; $("saveGo").focus();
}
$("projSave").addEventListener("click", openSaveDialog);
$("saveCancel").addEventListener("click", () => { $("saveDlg").hidden = true; });
$("saveDlg").addEventListener("keydown", e => { if (e.key === "Escape") $("saveDlg").hidden = true; });
$("saveGo").addEventListener("click", async () => {
  const btn = $("saveGo"); btn.disabled = true;
  try {
    const withSrc = !!P.source && $("saveSrc").checked && !P.source.offline;
    const json = projectJSON(withSrc), name = json.name;
    const files = [{ name: "project.json", blob: new Blob([JSON.stringify(json, null, 1)], { type: "application/json" }) }];
    for (const m of media.values()) if (!m.offline) files.push({ name: `media/${m.id}-${safeName(m.name)}`, blob: m.file });
    if (withSrc) files.push({ name: json.source.path, blob: P.source.file });
    setStatus($("saveStatus"), "Montando o pacote…");
    const zip = await buildZip(files, f => { $("saveProg").style.width = (f * 100).toFixed(1) + "%"; });
    const fname = safeName(name) + ".gcortes.zip";
    setStatus($("saveStatus"), `Salvando ${fname} (${(zip.size / 1e6).toFixed(1)} MB)…`);
    await deliverFile(zip, fname);
    log("ok", `projeto salvo: ${fname} · ${(zip.size / 1e6).toFixed(1)} MB · vídeo original ${withSrc ? "incluso" : "fora"}`);
    $("saveDlg").hidden = true; toast("Project saved.", "ok");
  } catch (err){
    log("aviso", "salvar projeto:", err?.code || err);
    setStatus($("saveStatus"), err?.code === "declined" ? "Download cancelado." : "Couldn't save: " + (err?.message || err), "warn");
  } finally { btn.disabled = false; }
});

/* ---------- salvamento automático: os 5 últimos projetos ficam no navegador, sem os vídeos ---------- */
let projId = null, autoT = 0, autoWarned = false;
const AUTO_FILE = 30e6, AUTO_TOTAL = 80e6;       // imagens e áudios pequenos vão junto; vídeos nunca
function scheduleAutosave(){ if (!built) return; clearTimeout(autoT); autoT = setTimeout(autosave, 1200); }
function projThumb(){
  try { const k = 200 / Math.max(canvas.width, canvas.height), c = document.createElement("canvas"); c.width = Math.round(canvas.width * k); c.height = Math.round(canvas.height * k);
    c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.7); } catch (e) { return ""; }
}
async function autosave(){
  clearTimeout(autoT);
  if (!built || !projId || (!P.source && !P.blank)) return;
  try {
    const json = projectJSON(false), files = {}; let total = 0;
    for (const m of media.values()){
      if (m.offline || m.aux || m.kind === "video" || !m.file || m.file.size > AUTO_FILE || total + m.file.size > AUTO_TOTAL) continue;
      files[m.id] = m.file; total += m.file.size;
    }
    await saveRecent({ id: projId, name: json.name, updatedAt: Date.now(), json, files, thumb: projThumb(), clips: P.clips.length, dur: totalDuration(P), sourceName: P.source?.name || "no main video" });
  } catch (err){ if (!autoWarned){ autoWarned = true; log("aviso", "salvamento automático indisponível:", err); } }
}
$("projName").addEventListener("change", scheduleAutosave);
window.addEventListener("pagehide", () => { if (built) autosave(); });

/* ---------- abrir projeto: popup com os recentes e área para soltar um .zip ---------- */
const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} day${m >= 2880 ? "s" : ""} ago`; };
async function renderRecent(){
  const list = (await listRecent()).slice(0, 5);
  const html = list.length ? list.map(r => `<div class="rec" data-rec="${esc(r.id)}" role="button" tabindex="0">
      <div class="th" style="${r.thumb ? `background-image:url(${esc(r.thumb)})` : ""}"></div>
      <b>${esc(r.name || "Project")}${r.id === projId && built ? ' <span class="tag ok">open</span>' : ""}</b>
      <span>${r.clips || 0} cut${r.clips === 1 ? "" : "s"} · ${fmtTime(r.dur || 0)} · ${ago(r.updatedAt)}</span>
      <span title="${esc(r.sourceName || "")}">${esc(r.sourceName || "")}</span>
      <button class="rdel" data-recdel="${esc(r.id)}" aria-label="Remove ${esc(r.name || "project")} from recents">×</button>
    </div>`).join("") : `<div class="recnone">No recent projects yet. Projects show up here automatically as you edit.</div>`;
  $("recentGrid").innerHTML = html; $("welcomeRecent").innerHTML = html;
}
async function openOpenDialog(){ if (built){ try { await autosave(); } catch (e) {} } openModal("openDlg"); renderRecent(); }
$("projOpen").addEventListener("click", openOpenDialog);
for (const g of [$("recentGrid"), $("welcomeRecent")]){
  g.addEventListener("click", async e => {
    const d = e.target.closest("[data-recdel]");
    if (d){ e.stopPropagation(); if (confirm("Remove this project from recents?")){ try { await deleteRecent(d.dataset.recdel); } catch (err) {} if (d.dataset.recdel === projId) projId = uid(); renderRecent(); } return; }
    const c = e.target.closest("[data-rec]"); if (c) openRecent(c.dataset.rec);
  });
  g.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".rec")){ e.preventDefault(); openRecent(e.target.dataset.rec); } });
}
/* tela inicial: abrir .zip, soltar um vídeo ou um projeto em qualquer ponto dela */
$("wZip").addEventListener("click", () => $("fileProject").click());
{ const w = $("emptyState");
  w.addEventListener("dragover", e => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); w.classList.add("over"); });
  w.addEventListener("dragleave", e => { if (!w.contains(e.relatedTarget)) w.classList.remove("over"); });
  w.addEventListener("drop", e => { e.preventDefault(); w.classList.remove("over"); const f = e.dataTransfer.files[0]; if (!f) return; if (/\.(zip|json)$/i.test(f.name)) openProject(f); else takeSource(f); });
}
/* projeto novo do zero: guarda o atual nos recentes, limpa tudo e volta para a tela inicial */
async function newProject(){
  if (!built){ setView(2); return; }
  if (!confirm("Start a new project?\n\nThe current project stays saved in recent projects.")) return;
  player.pause();
  try { await autosave(); } catch (e) {}
  if (P.source?.url) URL.revokeObjectURL(P.source.url);
  P.source = null; P.blank = false; P.blankDur = 10; projId = null;
  P.clips = []; P.overlays = []; P.music = null; P.musicMore = []; P.zooms = []; P.origVol = 1; P.origMute = false;
  player.setSource(""); player.setMusic(null); mainBufPromise = null; mainPeaks = null; media.clear();
  $("projName").value = ""; $("cutText").value = ""; $("drop").hidden = false; $("srcBox").hidden = true; setStatus($("s1Status"), "");
  if ($("gapOn").checked){ $("gapOn").checked = false; $("gapBox").hidden = true; $("gapSum").textContent = ""; }
  sel = null; hist = []; fut = []; clearTimeout(autoT);
  normalize(); refreshCuts(); setBuilt(false); setView(2);
  renderDock(); renderTimeline(true); renderInspector(); player.seek(0); player.invalidate();
  log("info", "projeto novo: tela inicial");
}
const openDrop = $("openDrop");
openDrop.addEventListener("click", () => $("fileProject").click());
openDrop.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); $("fileProject").click(); } });
openDrop.addEventListener("dragover", e => { e.preventDefault(); openDrop.classList.add("over"); });
openDrop.addEventListener("dragleave", () => openDrop.classList.remove("over"));
openDrop.addEventListener("drop", e => { e.preventDefault(); openDrop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) openProject(f); });
$("fileProject").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) openProject(f); });

/* recria as mídias do projeto: do pacote/registro, do banco de mídias (mesmo nome e tamanho) ou como offline */
async function restoreMedia(json, getBlob){
  media.clear(); let off = 0;
  for (const m of json.media || []){
    let blob = await getBlob(m);
    if (!blob && m.src && /^assets\//.test(m.src)){ try { const nm = await siteMedia(m.src, m.id, m.kind === "audio"); if (nm){ for (const k of ["by", "aux", "twinOf"]) if (m[k] != null) nm[k] = m[k]; continue; } } catch (e) {} }   // mídia do próprio site: baixa de novo
    if (!blob) blob = (await findInBank(m.name, m.size))?.blob;
    if (blob){
      const nm = await addMediaFile(new File([blob], m.name, { type: m.type || blob.type || "", lastModified: m.lastModified || Date.now() }), m.kind === "audio", { id: m.id });
      if (nm){ for (const k of ["src", "by", "aux", "twinOf"]) if (m[k] != null) nm[k] = m[k]; continue; }
    }
    offlineMedia(m); off++;
  }
  renderDock(); return off;
}
function startProject(json){
  if (json.settings?.capModel){ $("capModel").value = json.settings.capModel; syncGroq(); }
  $("projName").value = json.name || "";
  $("cutText").value = json.cutText || ""; refreshCuts();
}
const sameSource = json => P.source && !P.source.offline && P.source.name === json.source?.name && P.source.file.size === json.source?.size;
async function openRecent(id){
  try {
    const rec = await getRecent(id); if (!rec) throw new Error("this project is no longer in recents");
    closeModal("openDlg"); player.pause();
    const json = rec.json;
    log("info", `abrindo recente "${json.name}" · ${json.clips?.length || 0} cortes`);
    const off = await restoreMedia(json, m => rec.files?.[m.id] || null);
    startProject(json);
    applyProject(json, sameSource(json) ? P.source.file : null, id, off);
  } catch (err){ log("erro", "abrir recente:", err); toast("Couldn't open: " + (err.message || err), "warn"); }
}
async function openProject(file){
  try {
    let json, entries = null;
    if (/\.json$/i.test(file.name)) json = JSON.parse(await file.text());
    else { entries = await readZip(file); const pj = entries.get("project.json"); if (!pj) throw new Error("the package has no project.json"); json = JSON.parse(await pj.text()); }
    if (json.format !== FORMAT) throw new Error("this file is not a CorteCut project");
    log("info", `abrindo projeto "${json.name}" · ${json.clips?.length || 0} cortes · ${json.media?.length || 0} mídias`);
    closeModal("openDlg"); closeModal("importDlg"); player.pause();
    if (built){ try { await autosave(); } catch (e) {} }
    const off = await restoreMedia(json, m => entries?.get(m.path) || null);
    startProject(json);
    const srcBlob = json.source?.path && entries?.get(json.source.path);
    if (srcBlob){
      pendingProject = json; pendingOff = off;
      loadSource(new File([srcBlob], json.source.name, { type: json.source.type || "video/mp4", lastModified: json.source.lastModified || 0 }));
    } else applyProject(json, sameSource(json) ? P.source.file : null, null, off);
  } catch (err){
    log("erro", "abrir projeto:", err);
    toast("Couldn't open: " + (err.message || err), "warn");
  }
}
let pendingOff = 0;
/* srcFile = null → o vídeo original fica offline (o usuário localiza depois) */
function applyProject(json, srcFile, id, off = pendingOff){
  pendingOff = 0; projId = id || uid();
  P.blank = !!json.blank && !json.source; P.blankDur = json.blankDur || 10;
  if (P.blank){                                                // projeto sem vídeo principal
    if (P.source?.url) URL.revokeObjectURL(P.source.url);
    P.source = null; player.setSource(""); mainBufPromise = null; mainPeaks = null; $("drop").hidden = false; $("srcBox").hidden = true; setStatus($("s1Status"), "");
  } else if (srcFile){
    if (json.source && (srcFile.name !== json.source.name || srcFile.size !== json.source.size))
      toast(`Heads up: the chosen video (${srcFile.name}) is not the project's video (${json.source.name}). The timings may not match.`, "warn");
    putTranscripts(srcFile, json.transcripts);
  } else {
    if (P.source?.url) URL.revokeObjectURL(P.source.url);
    const js = json.source || {};
    P.source = { file: null, url: "", offline: true, name: js.name || "vídeo", size: js.size || 0, lastModified: js.lastModified || 0, type: js.type || "", duration: js.duration || 0, w: js.w || 1920, h: js.h || 1080 };
    player.setSource(""); mainBufPromise = null; mainPeaks = null;
    putTranscripts(srcKeyFile(), json.transcripts);
    $("drop").hidden = false; $("srcBox").hidden = true; setStatus($("s1Status"), "");
  }
  P.clips = json.clips || []; P.overlays = json.overlays || []; P.music = json.music || null; P.musicMore = json.musicMore || [];
  P.origVol = json.origVol ?? 1; P.origMute = !!json.origMute; P.zooms = Array.isArray(json.zooms) ? json.zooms : []; P.capLayers = Array.isArray(json.capLayers) && json.capLayers.length ? json.capLayers.map(x => capMigrate(x || {})) : [capMigrate(json.capStyle || {})]; P.capRows = json.capRows || 1; loadCapFont();
  normalize();
  setBuilt(true); sel = null;
  player.setMusic(P.music ? media.get(P.music.mediaId)?.url : null);
  hist = []; fut = []; commit(); refreshCuts();
  closeModal("importDlg"); setView(2);
  requestAnimationFrame(() => { fitZoom(); player.seek(0); renderInspector(); });
  const n = off + (srcFile || P.blank ? 0 : 1);
  toast(n ? `Project "${json.name}" opened with ${n} offline media: locate the files (red items).` : `Project "${json.name}" opened.`, n ? "warn" : "ok");
}

/* ---------- Assets › Mídias: banco de mídias salvo neste navegador ---------- */
const fmtSize = n => n >= 1e6 ? (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB";
let bankItems = [];
async function renderBank(){
  bankItems = await listBank();
  const total = bankItems.reduce((a, x) => a + (x.size || 0), 0);
  $("bankInfo").textContent = bankItems.length ? `${bankItems.length} media · ${fmtSize(total)} stored in this browser.` : "No media in the library yet.";
  $("bankGrid").innerHTML = bankItems.map(x => `<div class="bk" data-bk="${esc(x.id)}">
      <div class="th" style="${x.thumb ? `background-image:url(${esc(x.thumb)})` : ""}">${x.thumb ? "" : "♪"}</div>
      <b title="${esc(x.name)}">${esc(x.name)}</b><span>${x.w ? `${x.w}×${x.h} · ` : ""}${x.duration ? fmtTime(x.duration) + " · " : ""}${fmtSize(x.size || 0)}</span>
      <div class="row"><button class="seg" data-bkact="use">Use</button><button class="seg" data-bkact="del">Delete</button></div>
    </div>`).join("");
}
async function bankAdd(files){
  let n = 0;
  for (const f of files){
    if (!guessKind(f)){ toast(`"${f.name}" is not an image, video or audio file.`, "warn"); continue; }
    if (bankItems.some(x => x.name === f.name && x.size === f.size)){ toast(`"${f.name}" is already in the library.`); continue; }
    $("bankInfo").textContent = `Guardando ${f.name}…`;
    const m = await addMediaFile(f, false, { probe: true }); if (!m) continue;
    const item = { id: uid(), name: f.name, type: f.type, size: f.size, lastModified: f.lastModified, kind: m.kind, w: m.w, h: m.h, duration: m.duration, thumb: smallThumb(m), blob: f, addedAt: Date.now() };
    URL.revokeObjectURL(m.url);
    try { await addBank(item); bankItems.push(item); n++; }
    catch (err){ log("aviso", "banco de mídias:", err); toast(`"${f.name}" didn't fit in the browser storage.`, "warn"); }
  }
  await renderBank();
  if (n) toast(`${n} media added to the library.`, "ok");
}
$("fileBank").addEventListener("change", e => { const fs = [...e.target.files]; e.target.value = ""; bankAdd(fs); });
const bankDrop = $("bankDrop");
bankDrop.addEventListener("dragover", e => { e.preventDefault(); bankDrop.classList.add("over"); });
bankDrop.addEventListener("dragleave", () => bankDrop.classList.remove("over"));
bankDrop.addEventListener("drop", e => { e.preventDefault(); bankDrop.classList.remove("over"); bankAdd([...e.dataTransfer.files]); });
$("bankGrid").addEventListener("click", async e => {
  const b = e.target.closest("[data-bkact]"); if (!b) return;
  const x = bankItems.find(i => i.id === b.closest("[data-bk]").dataset.bk); if (!x) return;
  if (b.dataset.bkact === "del"){ if (!confirm(`Delete "${x.name}" from the media library?`)) return; try { await deleteBank(x.id); } catch (err) {} renderBank(); return; }
  b.disabled = true;
  const m = await addMediaFile(new File([x.blob], x.name, { type: x.type || "", lastModified: x.lastModified || Date.now() }), x.kind === "audio");
  b.disabled = false; if (!m) return;
  if (built){ closeModal("dbDlg"); setView(2); placeMedia(m, player.T); }
  else toast(`"${x.name}" is in the project media (left bar).`, "ok");
});
/* ---------- Assets › Transições: arquivos do próprio site (dados/assets.json), iguais para todos ---------- */
let assetLib = null;
async function loadAssetLib(){
  if (assetLib) return assetLib;
  try { assetLib = await (await fetch("dados/assets.json", { cache: "no-store" })).json(); } catch (e) { assetLib = { transicoes: [] }; }
  return assetLib;
}
/* mídia que vem de um arquivo do site: baixa uma vez e reaproveita; lembra o endereço para religar sozinha */
async function siteMedia(path, id, audio = false){
  const have = [...media.values()].find(m => m.src === path && !m.offline && (m.kind === "audio") === audio); if (have) return have;
  const r = await fetch(path); if (!r.ok) throw new Error("couldn't download " + path);
  const blob = await r.blob(), f = new File([blob], path.split("/").pop(), { type: blob.type || "video/webm" });
  const m = await addMediaFile(f, audio, id ? { id } : {}); if (m) m.src = path;
  return m;
}
/* Mídias do site (vinhetas etc.): um arquivo por formato e o som numa camada SFX */
async function renderSiteMedia(){
  const list = (await loadAssetLib()).midias || [];
  $("siteGrid").innerHTML = list.map(t => `<div class="bk" data-sm="${esc(t.id)}">
      <div class="th" style="${t.capa ? `background-image:url(${esc(t.capa)});background-size:cover` : ""}"></div><b>${esc(t.nome)}</b><span>${esc(t.tipo || "")} · ${Object.keys(t.arquivos).map(f => FORMATS[f]?.short || f).join(" · ")}</span>
      <div class="row"><button class="seg" data-smact="use">Use</button></div></div>`).join("");
}
async function useSiteMedia(t, btn){
  ensureProject();
  if (btn) btn.disabled = true;
  try {
    const by = {}; for (const f in t.arquivos) by[f] = await siteMedia(t.arquivos[f]);
    // o arquivo mais longo é a base (define a duração); os outros formatos seguram o último quadro se forem mais curtos
    const fb = Object.keys(by).filter(f => by[f]).sort((a, b) => (by[b].duration || 0) - (by[a].duration || 0))[0], base = by[fb]; if (!base) throw new Error("file unavailable");
    const sq = by.square || by[t.quadrado] || base;
    const dur = r3(base.duration || 3), start = r3(clamp(player.T, 0, clipsDuration(P)));   // inteira no cursor, mesmo passando do fim do vídeo
    const top = Math.max(-1, ...P.overlays.filter(x => x.kind !== "caption" && x.start < start + dur && start < x.start + x.dur).map(x => x.track));
    const o = { id: uid(), kind: "video", mediaId: base.id, mediaBy: Object.fromEntries([...Object.keys(by).map(f => [f, by[f].id]), ["square", sq.id]].filter(([f, id]) => id !== base.id)),
      start, dur, in: 0, track: top + 1, fit: "cover", fitBy: { reels: "cover", square: "cover", wide: "cover" }, rel: { rx: 0.5, ry: 0.5, rs: 1 }, opacity: 1, fadeIn: 0, fadeOut: 0 };
    if (Object.keys(o.mediaBy).length) base.by = { ...o.mediaBy };
    P.overlays.push(o);
    if (t.audio && t.arquivos[t.audio]){                       // o som da vinheta entra numa camada SFX, no mesmo instante
      const am = await siteMedia(t.arquivos[t.audio], null, true);
      if (am){ const segs = musicSegs(P); let tr = 0; while (segs.some(x => (x.track || 0) === tr && x.start < start + dur && start < x.start + x.dur)) tr++;
        am.aux = true; am.twinOf = base.id;
        const sid = uid(); o.audio = sid;
        setSegs([...segs, { id: sid, link: o.id, track: tr, mediaId: am.id, start, in: 0, dur: r3(Math.min(am.duration || dur, dur)), vol: 1, fadeIn: 0, fadeOut: 0.05 }]); }
    }
    normalize(); commit(); closeModal("dbDlg"); setView(2); select({ type: "ov", id: o.id }); renderTimeline(); player.seek(start + 0.01);
    toast(`${t.nome} at the cursor${t.audio ? ", with its sound on an audio layer" : ""}.`, "ok");
  } catch (err){ log("erro", "mídia do site:", err); toast("Couldn't use it: " + (err.message || err), "warn"); }
  if (btn) btn.disabled = false;
}
$("siteGrid").addEventListener("click", async e => {
  const b = e.target.closest("[data-smact]"); if (!b) return;
  const t = ((await loadAssetLib()).midias || []).find(x => x.id === b.closest("[data-sm]").dataset.sm); if (t) useSiteMedia(t, b);
});
async function renderTransitions(){
  const lib = await loadAssetLib(), list = lib.transicoes || [];
  $("traGrid").innerHTML = list.length ? list.map(t => `<div class="bk" data-tr="${esc(t.id)}">
      <div class="th tr" style="${t.cor ? `background:linear-gradient(135deg,${esc(t.cor)} 50%,#58595b 50%)` : ""}"></div><b>${esc(t.nome)}</b><span>${Object.keys(t.arquivos).map(f => FORMATS[f]?.short || f).join(" · ")}</span>
      <div class="row"><button class="seg" data-tract="use">Use</button></div></div>`).join("") : `<div class="recnone">Nenhuma transição no site ainda.</div>`;
}
async function useTransition(t, btn){
  ensureProject();
  if (btn) btn.disabled = true;
  try {
    const by = {}; for (const f in t.arquivos) by[f] = await siteMedia(t.arquivos[f]);
    const base = by.reels || Object.values(by)[0]; if (!base) throw new Error("transition file unavailable");
    const sq = by.square || by[t.quadrado] || base;
    // ponto em que a transição cobre a tela (capa) fica em cima do corte mais próximo do cursor
    const starts = clipStarts(P).slice(1), total = totalDuration(P), capa = t.capa ?? base.duration / 2;
    const cut = starts.length ? starts.reduce((a, b) => Math.abs(b - player.T) < Math.abs(a - player.T) ? b : a) : player.T + capa;
    const dur = r3(Math.min(base.duration, total)), start = r3(clamp(cut - capa, 0, Math.max(0, total - dur)));
    const o = { id: uid(), kind: "video", transition: t.id, mediaId: base.id, mediaBy: { ...(by.wide ? { wide: by.wide.id } : {}), ...(sq !== base ? { square: sq.id } : {}) },
      start, dur, in: 0, track: freeTrack(start, dur), fit: "cover", fitBy: { reels: "cover", square: "cover", wide: "cover" }, rel: { rx: 0.5, ry: 0.5, rs: 1 }, opacity: 1, fadeIn: 0, fadeOut: 0 };
    const top = Math.max(-1, ...P.overlays.filter(x => x.kind !== "caption" && x.start < start + dur && start < x.start + x.dur).map(x => x.track));
    o.track = Math.max(o.track, top + 1);                       // por cima de tudo naquele trecho
    if (Object.keys(o.mediaBy).length) base.by = { ...o.mediaBy };
    P.overlays.push(o); normalize(); commit();
    closeModal("dbDlg"); setView(2); select({ type: "ov", id: o.id }); renderTimeline(); player.seek(Math.max(0, cut - 0.01));
    toast(starts.length ? `Transition on the cut at ${fmtTime(cut, 1)}.` : "Transition at the cursor (the project has a single cut).", "ok");
  } catch (err){ log("erro", "transição:", err); toast("Couldn't use the transition: " + (err.message || err), "warn"); }
  if (btn) btn.disabled = false;
}
$("traGrid").addEventListener("click", async e => {
  const b = e.target.closest("[data-tract]"); if (!b) return;
  const t = (await loadAssetLib()).transicoes.find(x => x.id === b.closest("[data-tr]").dataset.tr); if (t) useTransition(t, b);
});
function setAssetTab(t){
  $("assetLet").hidden = t !== "let"; $("assetMed").hidden = t !== "med"; $("assetTra").hidden = t !== "tra"; $("assetCap").hidden = t !== "cap";
  if (t === "cap") renderAssetCaps();
  if (t === "tra") renderTransitions();
  document.querySelectorAll("#assetTabs .tab").forEach(b => { if (b.dataset.atab === t) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  if (t === "med"){ renderBank(); renderSiteMedia(); }
}
/* Assets > Captions: presets de legenda do site (para todos) e deste navegador */
async function renderAssetCaps(){
  const g = $("capAssetGrid"); if (!capDB.loaded){ g.innerHTML = `<div class="recnone">Carregando…</div>`; await loadCapPresets(); }
  const list = capPresetList().filter(p => p.tag);
  $("capAssetInfo").textContent = isAdmin() ? "You are the administrator: presets you save in the caption panel go here, for everyone." : "Site presets (★) are for everyone and are saved by the administrator. The others stay in this browser only.";
  g.innerHTML = list.length ? list.map(p => `<div class="bk" data-capasset="${esc(p.key)}"><div class="capthumb" data-cappreset="${esc(p.key)}"><canvas width="240" height="84"></canvas></div><b>${esc(p.name)}</b><span>${p.tag === "site" ? "site (everyone)" : "este navegador"}</span>
      <div class="row">${built ? `<button class="seg" data-caact="use">Use</button>` : ""}${p.del ? `<button class="seg" data-caact="del">Delete</button>` : ""}</div></div>`).join("")
    : `<div class="recnone">No presets saved yet. Select a caption, adjust the style and use "Save as preset" in the panel.</div>`;
  drawCapThumbs(g);
}
$("capAssetGrid").addEventListener("click", async e => {
  const b = e.target.closest("[data-caact]"); if (!b) return;
  const pr = capPresetList().find(p => p.key === b.closest("[data-capasset]").dataset.capasset); if (!pr) return;
  if (b.dataset.caact === "use"){ applyCapPreset(pr.style); closeModal("dbDlg"); renderInspector(); toast(`Preset "${pr.name}" applied to the captions.`, "ok"); return; }
  if (!confirm(`Delete the preset "${pr.name}"?`)) return;
  b.disabled = true; try { await removeCapPreset(pr.id); } catch (err){ toast("Couldn't delete: " + (err.message || err), "warn"); }
  renderAssetCaps(); if (selObj()?.kind === "caption") renderInspector();
});
$("assetTabs").addEventListener("click", e => { const b = e.target.closest("[data-atab]"); if (b) setAssetTab(b.dataset.atab); });

/* ================= avisos rápidos ================= */
let toastT = null;
function toast(msg, cls = ""){
  let t = document.querySelector(".toast");
  if (!t){ t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.dataset.kind = cls; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ================= início ================= */
renderDock(); refreshCuts(); syncUndo(); setBuilt(false); setView(2);
window.__gc = { setConvMin: v => { convMin = v; }, openRecent, autosave, listRecent, listBank, bankAdd, openVariants, db, loadDB, openLetPick, openImport, openExport, setView, audio: () => mainBufPromise, runAutoCaptions, captionsFromLabels, addCaption, setSnap, setTool, P, media, player, build, addMediaFile, placeMedia, setMusic, addLettering, select, renderTimeline, goStep, exportMp4, loadSource };
