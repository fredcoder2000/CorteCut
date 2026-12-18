/* Exportação para MP4 (H.264 + AAC), toda no navegador.
   1) a mixagem de áudio é renderizada de uma vez (OfflineAudioContext);
   2) cada quadro é montado no canvas com drawFrame() — o mesmo código do preview — e codificado com WebCodecs;
   3) o mp4-muxer junta vídeo e áudio num .mp4. */

import { Muxer, ArrayBufferTarget } from "../lib/mp4-muxer.mjs";
import { W, H, drawFrame, clipAt, totalDuration, isActive, loadAllFonts, useFormat, mediaIdOf } from "./compose.js";
import { mixdown, RATE } from "./audio.js";

export function exportSupported(){ return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined"; }

async function pickVideoConfig(w, h, fps, bitrate){
  // High → Main → Baseline; todos com nível 4.2 (suficiente para 1080×1920 a 60 fps)
  for (const codec of ["avc1.64002a", "avc1.4d002a", "avc1.42002a", "avc1.640028", "avc1.4d0028"]){
    const cfg = { codec, width: w, height: h, bitrate, framerate: fps, avc: { format: "avc" } };
    for (const hw of ["prefer-hardware", "no-preference"]){
      try { const r = await VideoEncoder.isConfigSupported({ ...cfg, hardwareAcceleration: hw }); if (r.supported) return r.config; } catch (e) {}
    }
  }
  return null;
}
async function pickAudioConfig(){
  if (typeof AudioEncoder === "undefined") return null;
  for (const [codec, mux] of [["mp4a.40.2", "aac"], ["opus", "opus"]]){
    const cfg = { codec, sampleRate: RATE, numberOfChannels: 2, bitrate: 192000 };
    try { const r = await AudioEncoder.isConfigSupported(cfg); if (r.supported) return { cfg: r.config, mux }; } catch (e) {}
  }
  return null;
}

function seek(v, t){
  return new Promise(res => {
    if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2 && !v.seeking) return res();
    const done = () => { v.removeEventListener("seeked", done); clearTimeout(to); res(); };
    const to = setTimeout(done, 5000);
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}
function makeVideo(url){
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  return new Promise((res, rej) => { v.onloadeddata = () => res(v); v.onerror = () => rej(new Error("couldn't open one of the videos")); });
}

/* opts: { fps, scale (1 = 1080×1920), bitrate, mainBuf, musicBuf, onProgress(fração, texto), signal }
   Devolve { blob, warnings } */
export async function exportMp4(p, media, opts){
  const { fps, bitrate, onProgress = () => {}, signal } = opts;
  const fid = opts.fid || "reels";
  useFormat(fid);
  const scale = opts.scale || 1;
  const w = Math.round(W * scale / 2) * 2, h = Math.round(H * scale / 2) * 2;
  const warnings = [];
  const dur = totalDuration(p);
  const N = Math.max(1, Math.round(dur * fps));

  const vcfg = await pickVideoConfig(w, h, fps, bitrate);
  if (!vcfg) throw new Error("This browser can't encode H.264 video. Use an up-to-date Chrome or Edge.");
  const wantsAudio = !!(opts.mainBuf && !p.origMute && p.origVol > 0) || !!(p.music && opts.musicBuf?.size);
  const acfg = wantsAudio ? await pickAudioConfig() : null;
  if (acfg?.mux === "opus") warnings.push("This browser can't encode AAC audio, so the sound was exported as Opus (plays in Chrome and VLC). For maximum compatibility, export from Chrome or Edge on Windows or Mac.");
  if (wantsAudio && !acfg) warnings.push("This browser can't encode audio: the video was exported without sound. Use Chrome or Edge.");

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: "avc", width: w, height: h, frameRate: fps },
    ...(acfg ? { audio: { codec: acfg.mux, numberOfChannels: 2, sampleRate: RATE } } : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  // ---- áudio ----
  if (acfg){
    onProgress(0, "Mixing the audio…");
    const mix = await mixdown(p, opts.mainBuf, opts.musicBuf);
    let aerr = null;
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { aerr = e; } });
    aenc.configure(acfg.cfg);
    const L = mix.getChannelData(0), R = mix.getChannelData(1), CH = 4800;
    for (let i = 0; i < mix.length; i += CH){
      const n = Math.min(CH, mix.length - i), data = new Float32Array(n * 2);
      data.set(L.subarray(i, i + n), 0); data.set(R.subarray(i, i + n), n);
      const ad = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / RATE * 1e6), data });
      aenc.encode(ad); ad.close();
    }
    await aenc.flush(); aenc.close();
    if (aerr) throw aerr;
  }

  // ---- vídeo ----
  onProgress(0, "Preparing the videos…");
  useFormat(fid); await loadAllFonts(p);
  const mainUrl = opts.sourceUrl || p.source?.url, main = mainUrl && p.clips.length ? await makeVideo(mainUrl) : null;   // sem vídeo principal: fundo preto e as camadas   // sourceUrl: exportar a partir do original quando a edição usa o vídeo convertido
  const ovVideos = new Map();
  for (const o of p.overlays){
    if (o.kind !== "video") continue;
    const m = media.get(mediaIdOf(o, fid)); if (m?.kind === "video" && m.url) ovVideos.set(o.id, await makeVideo(m.url));   // versão deste formato
  }
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { alpha: false });
  let verr = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { verr = e; } });
  venc.configure(vcfg);
  const src = {
    main: () => main,
    media: o => o.kind === "video" ? ovVideos.get(o.id) : media.get(mediaIdOf(o, fid))?.el,
  };
  const t0 = performance.now();
  for (let i = 0; i < N; i++){
    if (signal?.aborted) throw new DOMException("cancelado", "AbortError");
    if (verr) throw verr;
    const T = (i + 0.5) / fps;                       // meio do quadro: evita pegar o quadro anterior nas emendas
    const at = clipAt(p, T);
    const waits = at && main ? [seek(main, at.src)] : [];
    for (const o of p.overlays){
      if (o.kind !== "video" || !isActive(o, T)) continue;
      const v = ovVideos.get(o.id); if (v) waits.push(seek(v, Math.min(v.duration - 0.01, (o.in || 0) + T - o.start)));
    }
    await Promise.all(waits);
    drawFrame(ctx, p, T, src, scale, fid);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
    venc.encode(frame, { keyFrame: i % Math.round(fps * 2) === 0 });
    frame.close();
    while (venc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 4));
    if (i % 5 === 0){
      const el = (performance.now() - t0) / 1000, left = el / (i + 1) * (N - i - 1);
      onProgress((i + 1) / N, `Frame ${i + 1} of ${N} · ~${Math.ceil(left)} s left`);
    }
  }
  await venc.flush(); venc.close();
  if (verr) throw verr;
  muxer.finalize();
  for (const v of [main, ...ovVideos.values()].filter(Boolean)){ v.removeAttribute("src"); v.load(); }
  onProgress(1, "Pronto.");
  return { blob: new Blob([muxer.target.buffer], { type: "video/mp4" }), warnings, info: { video: vcfg.codec, hw: vcfg.hardwareAcceleration || "", audio: acfg?.cfg.codec || "nenhum", frames: N, size: `${w}x${h}` } };
}
