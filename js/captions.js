/* Legendas automáticas: recorta o áudio de cada corte, transcreve no Worker (Whisper) e agrupa as palavras
   em legendas curtas. As transcrições ficam GUARDADAS no navegador (por arquivo + trecho + modelo):
   remontar a timeline, aparar um corte ou gerar de novo reaproveita o que já foi transcrito. */

const CACHE_KEY = "gerador-cortes-transcricoes";
let worker = null, seq = 0;
const pending = new Map();
let progressFn = null;

function getWorker(){
  if (worker) return worker;
  worker = new Worker(new URL("./transcribe-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data: d }) => {
    if (d.type === "progress" || d.type === "ready"){ progressFn?.(d); return; }
    const p = pending.get(d.id); if (!p) return;
    pending.delete(d.id);
    d.type === "result" ? p.res(d) : p.rej(new Error(d.message));
  };
  worker.onerror = e => {
    const err = new Error(e.message || "falha ao iniciar a transcrição");
    for (const p of pending.values()) p.rej(err);
    pending.clear(); worker = null;
  };
  return worker;
}
function run(model, audio){
  const id = ++seq;
  return new Promise((res, rej) => { pending.set(id, { res, rej }); getWorker().postMessage({ type: "run", id, model, audio }, [audio.buffer]); });
}

/* trecho do áudio em mono 16 kHz (o formato que o Whisper espera) */
async function slice16k(audio, from, to){
  const len = Math.max(1, Math.ceil((to - from) * 16000));
  const ctx = new OfflineAudioContext(1, len, 16000);
  const r = await audio.getRange(from, to);           // só este trecho é lido do arquivo
  const s = ctx.createBufferSource(); s.buffer = r.buffer; s.connect(ctx.destination); s.start(0, Math.max(0, from - r.start), to - from);
  const out = await ctx.startRendering();
  return new Float32Array(out.getChannelData(0));
}

/* ---------- Groq (Whisper Large v3 na nuvem, API compatível com a da OpenAI) ---------- */
export const GROQ_KEY = "gerador-cortes-groq-key";
export const isGroq = m => typeof m === "string" && m.startsWith("groq:");
const GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const getGroqKey = () => { try { return localStorage.getItem(GROQ_KEY) || ""; } catch (e) { return ""; } };
export const setGroqKey = k => { try { k ? localStorage.setItem(GROQ_KEY, k) : localStorage.removeItem(GROQ_KEY); } catch (e) {} };

/* WAV mono 16 bits a 16 kHz: ~32 KB por segundo (10 min ≈ 19 MB, abaixo do limite de 25 MB do plano grátis) */
function wav16(f32){
  const n = f32.length, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++){ const x = Math.max(-1, Math.min(1, f32[i])); v.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true); }
  return new Blob([b], { type: "audio/wav" });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function groqCall(model, f32, key, onWait){
  for (let attempt = 0; ; attempt++){
    const fd = new FormData();
    fd.append("file", wav16(f32), "audio.wav");
    fd.append("model", model);
    fd.append("language", "pt");
    fd.append("response_format", "verbose_json");
    fd.append("timestamp_granularities[]", "word");
    fd.append("temperature", "0");
    let r;
    try { r = await fetch(GROQ_URL, { method: "POST", headers: { Authorization: "Bearer " + key }, body: fd }); }
    catch (e){ throw new Error("could not reach Groq (check your connection)"); }
    if (r.ok) return r.json();
    let msg = ""; try { msg = (await r.json())?.error?.message || ""; } catch (e) {}
    if (r.status === 401) throw new Error("invalid Groq API key");
    if ((r.status === 429 || r.status >= 500) && attempt < 4){
      const ra = parseFloat(r.headers.get("retry-after")) || (5 * (attempt + 1));
      const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(msg);
      const wait = m ? (+(m[1] || 0) * 60 + +m[2]) : ra;
      if (wait > 120) throw new Error("Groq free limit reached: " + msg);
      onWait?.(Math.ceil(wait)); await sleep(wait * 1000 + 300); continue;
    }
    throw new Error(`Groq error ${r.status}${msg ? ": " + msg : ""}`);
  }
}
/* transcreve um trecho 16 kHz com a Groq; trechos longos vão em pedaços de 10 min */
async function groqTranscribe(model, f32, key, onWait){
  const CH = 600 * 16000, words = [];
  for (let o = 0; o < f32.length; o += CH){
    const part = f32.subarray(o, Math.min(f32.length, o + CH));
    if (part.length < 1600) break;
    const j = await groqCall(model, part, key, onWait);
    const off = o / 16000;
    for (const w of (j.words || [])){ const t = String(w.word || "").trim(); if (t) words.push({ w: t, s: w.start + off, e: w.end + off }); }
  }
  return words;
}
/* confere a chave (lista de modelos: não gasta cota de áudio) */
export async function testGroqKey(key){
  const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: "Bearer " + key } });
  if (r.status === 401) throw new Error("chave inválida");
  if (!r.ok) throw new Error("a Groq respondeu " + r.status);
  return true;
}

function loadCache(){ try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); } catch (e) { return {}; } }
function saveCache(c){
  const keys = Object.keys(c);
  while (keys.length > 20){ delete c[keys.shift()]; }            // guarda as transcrições dos 20 vídeos mais recentes
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {}
}
/* para salvar/abrir projetos: as transcrições do vídeo vão junto no pacote */
export function getTranscripts(file){ return loadCache()[fileKey(file)] || []; }
export function putTranscripts(file, segs){
  if (!Array.isArray(segs) || !segs.length) return;
  const c = loadCache(), k = fileKey(file), cur = c[k] || [];
  for (const sg of segs) if (!cur.some(x => x.model === sg.model && x.in === sg.in && x.out === sg.out)) cur.push(sg);
  c[k] = cur; saveCache(c);
}
export const fileKey = f => `${f.name}|${f.size}|${f.lastModified || 0}`;

// frases que o Whisper costuma "inventar" em silêncio
const HALLUCINATION = /amara\.org|legendas? (pela|por) comunidade|obrigad[oa] por assistir|inscreva-se no canal|legendado por/i;

/* Transcreve cada intervalo [in, out] (tempos do vídeo original). Devolve, para cada um, as palavras
   { w, s, e } em tempo do original. onStatus(texto) informa o progresso. */
export async function transcribeRanges(file, buf, ranges, model, onStatus = () => {}){   // buf = áudio principal (getRange)
  const cache = loadCache(), fk = fileKey(file);
  const segs = cache[fk] || (cache[fk] = []);
  const out = [];
  const groq = isGroq(model), key = groq ? getGroqKey() : "";
  if (groq && !key) throw new Error("add your Groq API key in step 1 (Vídeo e cortes)");
  const dl = {};
  progressFn = d => {
    if (d.stage === "download" && d.total){ dl[d.file] = [d.loaded, d.total];
      const [a, b] = Object.values(dl).reduce((s, [x, y]) => [s[0] + x, s[1] + y], [0, 0]);
      onStatus(`Downloading speech model… ${Math.round(a / b * 100)}% (${(b / 1e6).toFixed(0)} MB, first time only)`); }
    else if (d.stage === "load") onStatus("Loading speech model…");
  };
  for (let i = 0; i < ranges.length; i++){
    const r = ranges[i];
    const hit = segs.find(s => s.model === model && s.in <= r.in + 0.05 && s.out >= r.out - 0.05);
    let words;
    if (hit) words = hit.words;
    else {
      onStatus(`Transcribing clip ${i + 1} of ${ranges.length}…`);
      const from = Math.max(0, r.in - 0.3), to = Math.min(buf.duration, r.out + 0.3);
      const audio = await slice16k(buf, from, to);
      const res = groq
        ? { words: await groqTranscribe(model.slice(5), audio, key, s => onStatus(`Groq rate limit: waiting ${s}s… (clip ${i + 1} of ${ranges.length})`)) }
        : await run(model, audio);
      words = res.words.filter(x => !HALLUCINATION.test(x.w)).map(x => ({ w: x.w, s: +(x.s + from).toFixed(3), e: +(x.e + from).toFixed(3) }));
      segs.push({ model, in: from, out: to, words, when: Date.now() });
      saveCache(cache);
    }
    out.push(words.filter(x => x.s >= r.in - 0.05 && x.s < r.out));
  }
  return out;
}

/* Agrupa palavras em legendas curtas: até ~32 caracteres, quebra em pausas e no fim de frase.
   Devolve [{ s, e, text, words:[{w, t}] }] com s/e no tempo de entrada (o mesmo das palavras). */
export function groupWords(words, maxChars = 32){
  const groups = []; let cur = null;
  const flush = () => { if (cur && cur.words.length) groups.push(cur); cur = null; };
  for (let i = 0; i < words.length; i++){
    const x = words[i], prev = words[i - 1];
    const len = cur ? cur.text.length + 1 + x.w.length : x.w.length;
    if (cur && (len > maxChars || x.s - prev.e > 0.7 || x.e - cur.s > 3.2 || (/[.!?…]$/.test(prev.w) && cur.text.length >= 10))) flush();
    // pedaços como "-graduação" ou "," colam na palavra anterior, sem espaço
    if (cur && /^[-,.;:!?…%)]/.test(x.w)){ cur.text += x.w; cur.words[cur.words.length - 1].w += x.w; cur.e = x.e; continue; }
    if (!cur) cur = { s: x.s, e: x.e, text: "", words: [] };
    cur.text = cur.text ? cur.text + " " + x.w : x.w;
    cur.words.push({ w: x.w, t: +(x.s - cur.s).toFixed(3), d: +Math.max(0.05, x.e - x.s).toFixed(3) });   // d = quanto dura a palavra falada
    cur.e = x.e;
  }
  flush();
  for (let i = 0; i < groups.length; i++){
    const g = groups[i], next = groups[i + 1];
    g.e = Math.max(g.e, g.s + 0.6);
    if (next) g.e = Math.min(g.e + 0.15, next.s);
  }
  return groups;
}
