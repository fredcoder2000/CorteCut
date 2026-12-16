/* Conversor: gera uma versão menor (MP4 H.264) de um vídeo grande, dentro do navegador, sem carregar o arquivo na memória.
   1) Lê o índice do MP4/MOV (caixa moov) e descobre onde está cada quadro do vídeo no arquivo.
   2) Lê os quadros do disco em blocos, decodifica (VideoDecoder), reduz num canvas e codifica de novo (VideoEncoder).
   3) O som AAC é copiado como está (sem perda); som em PCM (MOV de câmera) é codificado em AAC.
   4) O resultado é gravado direto no disco, no armazenamento privado do navegador (OPFS), então serve para vídeos de horas.
   Os tempos do vídeo convertido são os mesmos do original: a edição feita num vale para o outro. */

import { Muxer, ArrayBufferTarget, FileSystemWritableFileStreamTarget } from "../lib/mp4-muxer.mjs";
import { openMp4Audio, AacSource, topLevel, boxes, find, findDeep, readDV, FOURCC } from "./mp4audio.js";

const hex2 = n => n.toString(16).padStart(2, "0");
const even = n => Math.max(2, Math.round(n / 2) * 2);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* nome do codec HEVC a partir da caixa hvcC (ex.: hvc1.1.6.L93.B0) */
function hevcCodec(fmt, b){
  const space = b[1] >> 6, tier = (b[1] >> 5) & 1, idc = b[1] & 31;
  let compat = ((b[2] << 24) | (b[3] << 16) | (b[4] << 8) | b[5]) >>> 0, rev = 0;
  for (let i = 0; i < 32; i++){ rev = (rev << 1) | (compat & 1); compat >>>= 1; }
  const cons = [...b.slice(6, 12)]; while (cons.length && cons.at(-1) === 0) cons.pop();
  return `${fmt}.${["", "A", "B", "C"][space]}${idc}.${(rev >>> 0).toString(16)}.${tier ? "H" : "L"}${b[12]}${cons.length ? "." + cons.map(x => x.toString(16)).join(".") : ""}`;
}

/* índice da trilha de vídeo de um MP4/MOV: onde está cada quadro, quando aparece e se é quadro-chave */
export async function openMp4Video(file){
  const top = await topLevel(file);
  const moovBox = top.find(b => b.type === "moov"); if (!moovBox) return null;
  const dv = await readDV(file, moovBox.off, moovBox.off + moovBox.size);
  const M = { body: moovBox.hdr, end: moovBox.size };
  const mvhd = find(dv, M.body, M.end, ["mvhd"]);
  const movieTS = mvhd ? (dv.getUint8(mvhd.body) === 1 ? dv.getUint32(mvhd.body + 20) : dv.getUint32(mvhd.body + 12)) : 1000;
  for (const trak of boxes(dv, M.body, M.end)){
    if (trak.type !== "trak") continue;
    const hdlr = find(dv, trak.body, trak.end, ["mdia", "hdlr"]);
    if (!hdlr || FOURCC(dv, hdlr.body + 8) !== "vide") continue;
    // rotação (vídeo de celular gravado em pé)
    let rot = 0; const tkhd = find(dv, trak.body, trak.end, ["tkhd"]);
    if (tkhd){ const m = tkhd.body + (dv.getUint8(tkhd.body) === 1 ? 52 : 40); const a = dv.getInt32(m) / 65536, b = dv.getInt32(m + 4) / 65536; rot = ((Math.round(Math.atan2(b, a) * 180 / Math.PI / 90) * 90) % 360 + 360) % 360; }
    const mdhd = find(dv, trak.body, trak.end, ["mdia", "mdhd"]);
    const ts = dv.getUint8(mdhd.body) === 1 ? dv.getUint32(mdhd.body + 20) : dv.getUint32(mdhd.body + 12);
    let delay = 0, mediaStart = 0;
    const elst = find(dv, trak.body, trak.end, ["edts", "elst"]);
    if (elst){
      const ev = dv.getUint8(elst.body), n = dv.getUint32(elst.body + 4); let q = elst.body + 8;
      for (let i = 0; i < n; i++){
        const dur = ev === 1 ? Number(dv.getBigUint64(q)) : dv.getUint32(q);
        const mt = ev === 1 ? Number(dv.getBigInt64(q + 8)) : dv.getInt32(q + 4);
        q += ev === 1 ? 20 : 12;
        if (mt === -1) delay += dur / movieTS; else { mediaStart = mt / ts; break; }
      }
    }
    const stbl = find(dv, trak.body, trak.end, ["mdia", "minf", "stbl"]);
    const stsd = find(dv, stbl.body, stbl.end, ["stsd"]);
    const entry = [...boxes(dv, stsd.body + 8, stsd.end)][0];
    const fmt = entry.type, e = entry.start, w = dv.getUint16(e + 32), h = dv.getUint16(e + 34);
    const bytes = b => new Uint8Array(dv.buffer.slice(dv.byteOffset + b.body, dv.byteOffset + b.end));
    let codec = null, description = null;
    if (fmt === "avc1" || fmt === "avc3"){ const c = findDeep(dv, e + 86, entry.end, "avcC"); if (c){ description = bytes(c); codec = "avc1." + hex2(description[1]) + hex2(description[2]) + hex2(description[3]); } }
    else if (fmt === "hvc1" || fmt === "hev1"){ const c = findDeep(dv, e + 86, entry.end, "hvcC"); if (c){ description = bytes(c); codec = hevcCodec(fmt, description); } }
    if (!codec) return { unsupported: fmt };
    // tabelas de amostras
    const stts = find(dv, stbl.body, stbl.end, ["stts"]), stsc = find(dv, stbl.body, stbl.end, ["stsc"]), stsz = find(dv, stbl.body, stbl.end, ["stsz"]);
    const stco = find(dv, stbl.body, stbl.end, ["stco"]) || find(dv, stbl.body, stbl.end, ["co64"]);
    const ctts = find(dv, stbl.body, stbl.end, ["ctts"]), stss = find(dv, stbl.body, stbl.end, ["stss"]);
    const is64 = stco.type === "co64", nChunks = dv.getUint32(stco.body + 4);
    const chunkOff = new Float64Array(nChunks);
    for (let i = 0; i < nChunks; i++) chunkOff[i] = is64 ? Number(dv.getBigUint64(stco.body + 8 + i * 8)) : dv.getUint32(stco.body + 8 + i * 4);
    const scN = dv.getUint32(stsc.body + 4), sc = [];
    for (let i = 0; i < scN; i++){ const q = stsc.body + 8 + i * 12; sc.push([dv.getUint32(q), dv.getUint32(q + 4)]); }
    const fixed = dv.getUint32(stsz.body + 4), n = dv.getUint32(stsz.body + 8);
    const sizes = new Uint32Array(n), offs = new Float64Array(n), dts = new Float64Array(n + 1), cto = new Int32Array(n), key = new Uint8Array(n);
    for (let i = 0; i < n; i++) sizes[i] = fixed || dv.getUint32(stsz.body + 12 + i * 4);
    for (let c = 0, i = 0, j = 0; c < nChunks && i < n; c++){ while (j + 1 < sc.length && c + 1 >= sc[j + 1][0]) j++; let o = chunkOff[c]; for (let k = 0; k < sc[j][1] && i < n; k++, i++){ offs[i] = o; o += sizes[i]; } }
    { const tn = dv.getUint32(stts.body + 4); let t = 0, i = 0;
      for (let k = 0; k < tn; k++){ const cnt = dv.getUint32(stts.body + 8 + k * 8), d = dv.getUint32(stts.body + 12 + k * 8); for (let j = 0; j < cnt && i < n; j++){ dts[i++] = t; t += d; } }
      dts[n] = t; }
    if (ctts){ const cn = dv.getUint32(ctts.body + 4); let i = 0; for (let k = 0; k < cn && i < n; k++){ const cnt = dv.getUint32(ctts.body + 8 + k * 8), d = dv.getInt32(ctts.body + 12 + k * 8); for (let j = 0; j < cnt && i < n; j++) cto[i++] = d; } }
    if (stss){ const kn = dv.getUint32(stss.body + 4); for (let k = 0; k < kn; k++){ const s = dv.getUint32(stss.body + 8 + k * 4) - 1; if (s < n) key[s] = 1; } } else key.fill(1);
    const duration = dts[n] / ts;
    return { file, fmt, codec, description, w, h, rot, ts, delay, mediaStart, sizes, offs, dts, cto, key, n, duration, fps: n / Math.max(0.001, duration) };
  }
  return null;
}

async function pickEncoder(w, h, fps, bitrate){
  for (const codec of ["avc1.64002a", "avc1.4d002a", "avc1.42002a", "avc1.640028", "avc1.4d0028", "avc1.42001f"]){
    const cfg = { codec, width: w, height: h, bitrate, framerate: fps, avc: { format: "avc" }, latencyMode: "quality" };
    for (const hw of ["prefer-hardware", "no-preference"]){
      try { const r = await VideoEncoder.isConfigSupported({ ...cfg, hardwareAcceleration: hw }); if (r.supported) return r.config; } catch (e) {}
    }
  }
  return null;
}

export const convertSupported = () => typeof VideoDecoder !== "undefined" && typeof VideoEncoder !== "undefined";

/* Lê o arquivo e diz se dá para converter e com que tamanho de saída.
   → { ok, reason?, w, h (já com a rotação), duration, fps, codec, hasAudio } */
export async function probeVideo(file){
  if (!convertSupported()) return { ok: false, reason: "Este navegador não tem o conversor de vídeo (WebCodecs). Use o Chrome ou o Edge atualizados." };
  let v = null; try { v = await openMp4Video(file); } catch (e) { console.warn(e); }
  if (!v) return { ok: false, reason: "O conversor lê arquivos MP4 e MOV. Este arquivo tem outro formato." };
  if (v.unsupported) return { ok: false, reason: `O vídeo está em ${v.unsupported.trim()}, que o conversor não lê (ele lê H.264 e HEVC).` };
  let sup = false; try { sup = (await VideoDecoder.isConfigSupported({ codec: v.codec, description: v.description, codedWidth: v.w, codedHeight: v.h })).supported; } catch (e) {}
  if (!sup) return { ok: false, reason: `Este navegador não decodifica o vídeo (${v.codec}). ${v.fmt.startsWith("h") ? "Vídeos HEVC precisam do Chrome ou Edge recentes num computador com suporte a HEVC." : ""}` };
  const sw = v.rot % 180 ? v.h : v.w, sh = v.rot % 180 ? v.w : v.h;
  return { ok: true, v, w: sw, h: sh, duration: v.duration, fps: v.fps, codec: v.codec };
}
/* tamanho de saída para um "lado menor" pedido (720 = 720p), sem nunca aumentar o vídeo */
export function outSize(w, h, short){ const k = Math.min(1, short / Math.min(w, h)); return { w: even(w * k), h: even(h * k) }; }

/* opts: { short (lado menor, px), bitrate (vídeo, bits/s), maxFps, onProgress(fração, texto, info), signal }
   → { file (File gravado no disco do navegador, ou na memória), w, h, seconds } */
export async function convertVideo(file, opts = {}){
  const { short = 720, bitrate = 2.5e6, maxFps = 30, onProgress = () => {}, signal } = opts;
  const pr = opts.probe || await probeVideo(file); if (!pr.ok) throw new Error(pr.reason);
  const v = pr.v, out = outSize(pr.w, pr.h, short), fpsOut = Math.min(maxFps, Math.max(1, Math.round(v.fps)));
  const ecfg = await pickEncoder(out.w, out.h, fpsOut, bitrate);
  if (!ecfg) throw new Error("Este navegador não consegue gerar vídeo H.264. Use o Chrome ou o Edge atualizados.");

  // ---- som: AAC copiado como está; PCM codificado em AAC ----
  let aud = null; try { aud = await openMp4Audio(file); } catch (e) { console.warn("som:", e); }
  let aacCopy = aud instanceof AacSource, aenc = null, acfg = null, amux = "aac";
  if (aud && !aacCopy && typeof AudioEncoder !== "undefined"){
    // AAC onde o navegador tem o codificador; senão Opus (toca no Chrome e no VLC)
    for (const [codec, mux] of [["mp4a.40.2", "aac"], ["opus", "opus"]]){ const c = { codec, sampleRate: aud.rate, numberOfChannels: Math.min(2, aud.channels), bitrate: 160000 }; try { const r = await AudioEncoder.isConfigSupported(c); if (r.supported){ acfg = r.config; amux = mux; break; } } catch (e) {} }
  }
  const hasAudio = !!(aud && (aacCopy || acfg));

  // ---- destino: disco do navegador (OPFS); sem ele, memória (só para saídas pequenas) ----
  const estBytes = v.duration * (bitrate + (hasAudio ? 160000 : 0)) / 8;
  let target, handle = null, writable = null, root = null;
  const tmpName = "cortecut-conv-" + Date.now() + ".mp4";
  try {
    root = await navigator.storage.getDirectory();
    for await (const [name] of root.entries()) if (name.startsWith("cortecut-conv-")) { try { await root.removeEntry(name); } catch (e) {} }   // conversões antigas
    handle = await root.getFileHandle(tmpName, { create: true }); writable = await handle.createWritable();
    target = new FileSystemWritableFileStreamTarget(writable);
  } catch (e){
    handle = writable = null;
    if (estBytes > 1.2e9) throw new Error("Este navegador não deixou gravar o vídeo convertido no disco, e ele é grande demais para ficar na memória. Abra o CorteCut no Chrome ou no Edge, fora de janela anônima.");
    target = new ArrayBufferTarget();
  }
  const muxer = new Muxer({ target, video: { codec: "avc", width: out.w, height: out.h, frameRate: fpsOut },
    ...(hasAudio ? { audio: { codec: amux, numberOfChannels: aacCopy ? aud.channels : acfg.numberOfChannels, sampleRate: aacCopy ? aud.rate : acfg.sampleRate } } : {}),
    fastStart: false, firstTimestampBehavior: "cross-track-offset" });

  const canvas = new OffscreenCanvas(out.w, out.h), ctx = canvas.getContext("2d", { alpha: false });
  let err = null, lastT = -1e12, lastKey = -1e12, framesOut = 0;
  const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { err = err || e; } });
  enc.configure(ecfg);
  const gap = 1e6 / (fpsOut + 0.5);
  const dec = new VideoDecoder({ error: e => { err = err || e; }, output: frame => {
    try {
      const t = Math.max(0, frame.timestamp);
      if (t - lastT < gap * 0.98 && v.fps > fpsOut + 1){ frame.close(); return; }       // vídeo com mais quadros por segundo que a saída: pula os extras
      ctx.save();
      if (v.rot){ ctx.translate(out.w / 2, out.h / 2); ctx.rotate(v.rot * Math.PI / 180); const rw = v.rot % 180 ? out.h : out.w, rh = v.rot % 180 ? out.w : out.h; ctx.drawImage(frame, -rw / 2, -rh / 2, rw, rh); }
      else ctx.drawImage(frame, 0, 0, out.w, out.h);
      ctx.restore();
      const dur = frame.duration || Math.round(1e6 / fpsOut); frame.close();
      const vf = new VideoFrame(canvas, { timestamp: t, duration: dur });
      enc.encode(vf, { keyFrame: t - lastKey >= 2e6 }); vf.close();
      if (t - lastKey >= 2e6) lastKey = t;
      lastT = t; framesOut++;
    } catch (e){ err = err || e; try { frame.close(); } catch (x) {} }
  } });
  dec.configure({ codec: v.codec, description: v.description, codedWidth: v.w, codedHeight: v.h });

  // ---- som em paralelo, sempre um pouco à frente do vídeo (o arquivo fica intercalado) ----
  let ai = 0, aT = 0;
  if (acfg){ aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { err = err || e; } }); aenc.configure(acfg); }
  async function audioUntil(tSec){
    if (!hasAudio) return;
    if (aacCopy){
      const lim = (tSec - aud.delay + aud.mediaStart) * aud.ts;
      while (ai < aud.n && aud.dts[ai] <= lim){
        let j = ai + 1; while (j < aud.n && aud.dts[j] <= lim && aud.offs[j] === aud.offs[j - 1] + aud.sizes[j - 1] && aud.offs[j] - aud.offs[ai] < 2e6) j++;
        const a = aud.offs[ai], buf = new Uint8Array(await file.slice(a, aud.offs[j - 1] + aud.sizes[j - 1]).arrayBuffer());
        for (let k = ai; k < j; k++){
          const pt = Math.max(0, aud.dts[k] / aud.ts - aud.mediaStart + aud.delay);
          muxer.addAudioChunkRaw(buf.slice(aud.offs[k] - a, aud.offs[k] - a + aud.sizes[k]), "key", Math.round(pt * 1e6), Math.round((aud.dts[k + 1] - aud.dts[k]) / aud.ts * 1e6),
            k === 0 ? { decoderConfig: { codec: aud.codec, sampleRate: aud.rate, numberOfChannels: aud.channels, description: aud.asc } } : undefined);
        }
        ai = j;
      }
    } else {
      while (aT < Math.min(tSec, aud.duration)){
        const t1 = Math.min(aud.duration, aT + 10), r = await aud.decode(aT, t1), n = r.data[0].length, ch = acfg.numberOfChannels;
        if (n){ const data = new Float32Array(n * ch); for (let c = 0; c < ch; c++) data.set(r.data[Math.min(c, r.data.length - 1)], c * n);
          const ad = new AudioData({ format: "f32-planar", sampleRate: r.rate, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round(aT * 1e6), data }); aenc.encode(ad); ad.close(); }
        aT = t1;
      }
    }
  }

  const t0 = performance.now();
  const fail = async e => { try { dec.close(); } catch (x) {} try { enc.close(); } catch (x) {} try { aenc?.close(); } catch (x) {} try { await writable?.abort(); } catch (x) {} try { await root?.removeEntry(tmpName); } catch (x) {} throw e; };
  try {
    let i = 0, started = false;
    while (i < v.n){
      if (signal?.aborted) throw new DOMException("cancelado", "AbortError");
      if (err) throw err;
      let j = i + 1; while (j < v.n && v.offs[j] >= v.offs[j - 1] && v.offs[j] + v.sizes[j] - v.offs[i] < 8e6) j++;
      const a = v.offs[i], buf = new Uint8Array(await file.slice(a, v.offs[j - 1] + v.sizes[j - 1]).arrayBuffer());
      await audioUntil(v.dts[Math.min(v.n, j)] / v.ts + 1);
      for (let k = i; k < j; k++){
        if (!started && !v.key[k]) continue; started = true;                        // começa num quadro-chave
        const pts = ((v.dts[k] + v.cto[k]) / v.ts - v.mediaStart + v.delay) * 1e6;
        dec.decode(new EncodedVideoChunk({ type: v.key[k] ? "key" : "delta", timestamp: Math.round(pts), duration: Math.round((v.dts[k + 1] - v.dts[k]) / v.ts * 1e6), data: buf.subarray(v.offs[k] - a, v.offs[k] - a + v.sizes[k]) }));
        while (dec.decodeQueueSize > 16 || enc.encodeQueueSize > 12){ await sleep(2); if (err) throw err; if (signal?.aborted) throw new DOMException("cancelado", "AbortError"); }
      }
      i = j;
      const el = (performance.now() - t0) / 1000, f = i / v.n, left = f > 0.01 ? el / f * (1 - f) : null;
      onProgress(f, null, { elapsed: el, left, speed: (v.dts[i] / v.ts) / Math.max(0.001, el) });
      await sleep(0);
    }
    await dec.flush(); dec.close();
    await enc.flush(); enc.close();
    await audioUntil(1e12);
    if (aenc){ await aenc.flush(); aenc.close(); }
    if (err) throw err;
    muxer.finalize();
  } catch (e){ await fail(e); }
  let outFile;
  const nice = file.name.replace(/\.[^.]+$/, "") + `_otimizado_${Math.min(out.w, out.h)}p.mp4`;
  if (writable){ await writable.close(); const f = await handle.getFile(); outFile = new File([f], nice, { type: "video/mp4", lastModified: Date.now() }); }
  else outFile = new File([target.buffer], nice, { type: "video/mp4", lastModified: Date.now() });
  return { file: outFile, w: out.w, h: out.h, frames: framesOut, seconds: (performance.now() - t0) / 1000, onDisk: !!writable, audio: hasAudio ? (aacCopy ? "copiado" : amux === "aac" ? "AAC" : "Opus") : "sem som", lostAudio: !!aud && !hasAudio };
}
