/* Áudio do vídeo original, entregue por trechos.
   openMainAudio(file) → objeto com:
     duration, getRange(t0, t1) → { buffer: AudioBuffer, start }   (start = tempo, no original, do 1º valor do buffer)
   MP4/MOV usam a leitura por trechos (mp4audio.js): serve para vídeos de horas.
   Outros formatos (WebM etc.) caem no caminho antigo, que decodifica o arquivo inteiro (só para arquivos menores). */

import { openMp4Audio, AacSource } from "./mp4audio.js";
import { decodeFile } from "./audio.js";

const CACHE_SECONDS = 20 * 60;        // guarda até ~20 min de áudio decodificado (os cortes do reels cabem com folga)

class RangeAudio {
  constructor(src){ this.src = src; this.duration = src.duration; this.kind = src.constructor.name; this.cache = []; }
  async getRange(t0, t1){
    t0 = Math.max(0, t0); t1 = Math.min(this.duration, Math.max(t0 + 0.05, t1));
    const hit = this.cache.find(c => c.t0 <= t0 + 1e-3 && c.t1 >= t1 - 1e-3);
    if (hit){ this.cache.splice(this.cache.indexOf(hit), 1); this.cache.push(hit); return { buffer: hit.buffer, start: hit.t0 }; }
    const r = await this.src.decode(t0, t1);
    const len = r.data[0].length;
    const buffer = new AudioBuffer({ length: Math.max(1, len), numberOfChannels: r.channels, sampleRate: r.rate });
    r.data.forEach((d, c) => buffer.copyToChannel(d, c));
    this.cache.push({ t0, t1, buffer });
    let total = this.cache.reduce((a, c) => a + (c.t1 - c.t0), 0);
    while (total > CACHE_SECONDS && this.cache.length > 1){ const c = this.cache.shift(); total -= c.t1 - c.t0; }
    return { buffer, start: t0 };
  }
}
class BufferAudio {
  constructor(buf){ this.buf = buf; this.duration = buf.duration; this.kind = "full"; }
  async getRange(t0, t1){
    const b = this.buf, sr = b.sampleRate;
    const a = Math.max(0, Math.floor(t0 * sr)), z = Math.min(b.length, Math.ceil(t1 * sr));
    const out = new AudioBuffer({ length: Math.max(1, z - a), numberOfChannels: b.numberOfChannels, sampleRate: sr });
    for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(a, z), c);
    return { buffer: out, start: a / sr };
  }
}

export async function openMainAudio(file){
  let src = null;
  try { src = await openMp4Audio(file); } catch (e) { console.warn("leitura por trechos indisponível:", e); }
  if (src && (!(src instanceof AacSource) || await AacSource.supported(src))) return new RangeAudio(src);
  // caminho antigo: decodifica tudo (limite de tamanho para não travar a aba)
  if (file.size > 1.6e9) throw new Error("arquivo grande demais para ler o áudio neste formato (use MP4 ou MOV)");
  const buf = await decodeFile(file);
  return buf ? new BufferAudio(buf) : null;
}

/* Picos para a forma de onda (100 por segundo) de um trecho, escritos num vetor do vídeo inteiro. */
export async function fillPeaks(audio, peaks, t0, t1){
  const { buffer, start } = await audio.getRange(t0, t1);
  const sr = buffer.sampleRate, step = Math.max(1, Math.round(sr / 100));
  const chans = []; for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  const i0 = Math.round(start * 100), n = Math.floor(buffer.length / step);
  for (let i = 0; i < n && i0 + i < peaks.length; i++){
    let m = 0; const a = i * step, b = a + step;
    for (const d of chans) for (let j = a; j < b; j += 3){ const v = Math.abs(d[j]); if (v > m) m = v; }
    peaks[i0 + i] = Math.min(1, Math.sqrt(m) * 1.1);     // raiz: fala baixa também aparece
  }
}
