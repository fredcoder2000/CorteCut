/* Leitura da lista de cortes.
   Aceita texto livre: cada linha que tiver dois tempos vira um corte (início e fim) e o resto da linha
   vira a descrição. Exemplos aceitos:
     1. 00:12–00:32 — Remo apresenta…
     01:14 - 01:42 "Fui aluno da primeira turma…"
     de 3:48 até 4:06
     00:00:12,500 --> 00:00:32,000      (formato SRT)
     1m14s a 1m42s   ·   74s - 102s
   Linhas sem tempo logo abaixo de um corte são somadas à descrição dele.
   Uma linha com um tempo só é emparelhada com a próxima linha que também tiver um tempo só. */

// tempos com dois-pontos: mm:ss, hh:mm:ss ou hh:mm:ss:quadros, com fração opcional (.5 ou ,500)
const TC = String.raw`\d{1,3}(?::\d{1,2}){1,3}(?:[.,]\d{1,3})?`;
// tempos escritos com unidade: 1h2m3s, 1m30s, 1min30s, 74s, 74,5s
const UNIT = String.raw`(?:\d+\s?h\s?)?(?:\d+\s?m(?:in)?\s?)?\d+(?:[.,]\d+)?\s?s(?:eg)?\b|\d+\s?m(?:in)?\b(?!\s?\d)`;
const RE = new RegExp(String.raw`(?<![\d:.,])(${TC}|${UNIT})(?![\d:])`, "gi");

/* Converte um tempo escrito em segundos. fps só é usado no formato com quadros (hh:mm:ss:ff). */
export function toSeconds(s, fps = 30){
  s = String(s).trim().toLowerCase().replace(",", ".");
  if (s.includes(":")){
    const parts = s.split(":");
    let frames = 0;
    if (parts.length === 4) frames = parseFloat(parts.pop()) / fps;
    const nums = parts.map(Number);
    if (nums.some(n => !Number.isFinite(n))) return NaN;
    let sec = 0; for (const n of nums) sec = sec * 60 + n;
    return sec + frames;
  }
  let sec = 0, m;
  if ((m = s.match(/(\d+)\s?h/))) sec += +m[1] * 3600;
  if ((m = s.match(/(\d+)\s?m(?:in)?(?!s)/))) sec += +m[1] * 60;
  if ((m = s.match(/(\d+(?:\.\d+)?)\s?s/))) sec += +m[1];
  return sec;
}

/* Formata segundos como 00:12 ou 1:02:03 (com décimos se pedido). */
export function fmtTime(sec, decimals = 0){
  if (!Number.isFinite(sec)) return "--:--";
  sec = Math.max(0, sec);
  const p = 10 ** decimals;
  sec = Math.round(sec * p) / p;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const ss = decimals ? s.toFixed(decimals).padStart(3 + decimals, "0") : String(Math.floor(s)).padStart(2, "0");
  return (h ? h + ":" + String(m).padStart(2, "0") : String(m).padStart(2, "0")) + ":" + ss;
}

// limpa numeração ("1.", "2)", "-", "•") e separadores que sobram nas pontas da descrição
// (palavras como "de"/"até" só são removidas do texto ANTES do 1º tempo: depois dele, "a gente…" é descrição)
function cleanLabel(s, words = false){
  s = String(s).replace(/^\s*(?:\d+\s*[.)\-:]\s+|\d+\s*[.)]|[-•*–—]\s*)/, "");
  if (words) s = s.replace(/^\s*(?:de|do|das?|dos?|corte|trecho|clip)\s*$/i, "");
  return s
    .replace(/^\s*(?:-->|->|→|[-–—:|/])\s*/, "")
    .replace(/^[\s\-–—:|·,;]+|[\s\-–—:|·,;]+$/g, "")
    .trim();
}

/* Lê o texto e devolve { cuts:[{start,end,label,line}], ignored:[linhas com problema] }.
   duration (opcional) é a duração do vídeo, usada para avisar de tempos que passam do fim. */
export function parseCuts(text, { duration = Infinity, fps = 30 } = {}){
  const cuts = [], problems = [];
  let pending = null;          // linha que tinha um tempo só, esperando o fim
  let last = null;             // último corte, para juntar linhas de descrição
  const lines = String(text || "").split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line){ last = null; return; }
    if (/^\d+$/.test(line)) return;                       // número solto (índice do SRT)
    const hits = [...line.matchAll(RE)].filter(m => /\d/.test(m[1]));
    if (hits.length >= 2){
      const [a, b] = hits;
      const start = toSeconds(a[1], fps), end = toSeconds(b[1], fps);
      const after = cleanLabel(line.slice(b.index + b[0].length));
      const before = cleanLabel(line.slice(0, a.index), true);
      const cut = { start, end, label: after || before, line: idx + 1 };
      cuts.push(cut); last = cut; pending = null;
      return;
    }
    if (hits.length === 1){
      const t = toSeconds(hits[0][1], fps);
      const rest = cleanLabel(line.replace(hits[0][0], " ").replace(/\b(in[ií]cio|fim|entrada|sa[ií]da|start|end|in|out)\b\s*:?/gi, ""));
      if (pending){
        const cut = { start: pending.t, end: t, label: pending.label || rest, line: pending.line };
        cuts.push(cut); last = cut; pending = null;
      } else { pending = { t, label: rest, line: idx + 1 }; last = null; }
      return;
    }
    // sem tempo: continuação da descrição do corte anterior
    if (last){ const extra = cleanLabel(line); if (extra) last.label = last.label ? last.label + " " + extra : extra; }
  });
  if (pending) problems.push({ line: pending.line, msg: "Tempo sem par: falta o fim deste corte." });

  for (const c of cuts){
    c.issues = [];
    if (!Number.isFinite(c.start) || !Number.isFinite(c.end)) c.issues.push("tempo inválido");
    else {
      if (c.end <= c.start) c.issues.push("o fim vem antes do início");
      if (c.start >= duration) c.issues.push("começa depois do fim do vídeo");
      else if (c.end > duration + 0.05) c.issues.push("passa do fim do vídeo (será ajustado)");
    }
    c.ok = !c.issues.some(i => !i.includes("ajustado"));
  }
  return { cuts, problems };
}
