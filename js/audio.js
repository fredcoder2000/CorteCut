/* Áudio: decodifica arquivos, gera a forma de onda da timeline e faz a mixagem final
   (áudio dos cortes + trilha com volume e fades) para a exportação. */

import { clipStarts, totalDuration } from "./compose.js";

export const RATE = 48000;
const MAX_DECODE = 1.6e9;   // acima disso o navegador pode ficar sem memória ao decodificar

/* Decodifica o áudio de um arquivo (vídeo ou música). Devolve AudioBuffer ou null se não tiver áudio. */
export async function decodeFile(file){
  if (file.size > MAX_DECODE) throw new Error("arquivo grande demais para ler o áudio no navegador");
  const data = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(2, 1, RATE);
  try { return await ctx.decodeAudioData(data); }
  catch (e) { return null; }
}

/* Forma de onda: pico (0..1) a cada 1/100 s, somando os canais. */
export const PEAKS_PER_SEC = 100;
export function computePeaks(buf){
  const step = Math.max(1, Math.round(buf.sampleRate / PEAKS_PER_SEC));
  const n = Math.ceil(buf.length / step), out = new Float32Array(n);
  const chans = []; for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  let max = 0;
  for (let i = 0; i < n; i++){
    let m = 0; const a = i * step, b = Math.min(buf.length, a + step);
    for (const d of chans) for (let j = a; j < b; j += 4){ const v = Math.abs(d[j]); if (v > m) m = v; }
    out[i] = m; if (m > max) max = m;
  }
  if (max > 0) for (let i = 0; i < n; i++) out[i] = Math.min(1, out[i] / max);
  return out;
}

/* Desenha a forma de onda de [from, to] segundos num canvas. */
export function drawPeaks(canvas, peaks, from, to, color){
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)){ canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  if (!peaks) return;
  ctx.fillStyle = color;
  const a = from * PEAKS_PER_SEC, b = to * PEAKS_PER_SEC, per = (b - a) / w;
  for (let x = 0; x < w; x++){
    const i0 = Math.floor(a + x * per), i1 = Math.max(i0 + 1, Math.floor(a + (x + 1) * per));
    let m = 0; for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
    const bh = Math.max(1, m * (h - 2)); ctx.fillRect(x, (h - bh) / 2, 1, bh);
  }
}

/* trechos da trilha: o primeiro (p.music) e os que nasceram de cortes (p.musicMore) */
export const musicSegs = p => p.music ? [p.music, ...(p.musicMore || [])] : [];
/* Volume da trilha no instante t (segundos da timeline), com fade in e fade out. */
export function musicGain(m, T){
  const t = T - m.start; if (m.mute || t < 0 || t > m.dur) return 0;
  let g = 1;
  if (m.fadeIn > 0) g = Math.min(g, t / m.fadeIn);
  if (m.fadeOut > 0) g = Math.min(g, (m.dur - t) / m.fadeOut);
  return Math.max(0, Math.min(1, g)) * m.vol;
}

/* Mixagem final. mainAudio = áudio do vídeo original (lido por trechos: só os cortes são decodificados);
   musicBuf = trilha. Devolve AudioBuffer estéreo 48 kHz. */
/* musicBufs = Map(id da mídia → AudioBuffer) com a trilha e os efeitos sonoros */
export async function mixdown(p, mainAudio, musicBufs){
  const mainBuf = mainAudio;
  const dur = totalDuration(p);
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(dur * RATE)), RATE);
  const X = 0.008;     // micro-fade de 8 ms nas emendas, para não estalar
  if (mainBuf && !p.origMute && p.origVol > 0){
    const starts = clipStarts(p);
    for (let i = 0; i < p.clips.length; i++){
      const c = p.clips[i], d = c.out - c.in, t0 = starts[i], vol = c.mute ? 0 : p.origVol * (c.vol ?? 1);   // volume do corte × volume geral
      if (vol <= 0) continue;
      const r = await mainAudio.getRange(Math.max(0, c.in - 0.05), c.out + 0.05);
      const s = ctx.createBufferSource(); s.buffer = r.buffer;
      const g = ctx.createGain(); s.connect(g).connect(ctx.destination);
      const fi = Math.min(d - X, Math.max(X, c.aFadeIn || 0)), fo = Math.min(d - fi, Math.max(X, c.aFadeOut || 0));   // fades do corte (no mínimo o micro-fade)
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + fi);
      g.gain.setValueAtTime(vol, Math.max(t0 + fi, t0 + d - fo)); g.gain.linearRampToValueAtTime(0, t0 + d);
      s.start(t0, Math.max(0, c.in - r.start), d);
    }
  }
  for (const m of musicBufs ? musicSegs(p) : []){
    const musicBuf = musicBufs.get(m.mediaId); if (!musicBuf) continue;
    const end = Math.min(m.start + m.dur, dur);
    if (end > m.start){
      const s = ctx.createBufferSource(); s.buffer = musicBuf;
      const g = ctx.createGain(); s.connect(g).connect(ctx.destination);
      // automação do volume em passos de 20 ms (segue exatamente a mesma curva do preview)
      const t0 = Math.max(0, m.start);
      const steps = Math.ceil((end - t0) / 0.02);
      const curve = new Float32Array(Math.max(2, steps + 1));
      for (let i = 0; i < curve.length; i++) curve[i] = musicGain(m, t0 + (end - t0) * i / (curve.length - 1));
      g.gain.setValueCurveAtTime(curve, t0, Math.max(0.01, end - t0));
      s.start(t0, m.in + (t0 - m.start), end - t0);
    }
  }
  return ctx.startRendering();
}
