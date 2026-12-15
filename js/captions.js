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
      const res = await run(model, audio);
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
    cur.words.push({ w: x.w, t: +(x.s - cur.s).toFixed(3) });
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
