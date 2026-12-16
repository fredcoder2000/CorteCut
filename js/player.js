/* Preview: toca a edição em tempo real sem gerar nenhum arquivo.
   O vídeo original nunca é cortado; dois <video> se revezam (um tocando o corte atual, o outro já parado
   no início do próximo corte) para as emendas ficarem sem engasgo. Letterings, mídias e trilha são
   desenhados/sincronizados por cima a cada quadro. */

import { W, H, drawFrame, drawSafeZones, clipAt, totalDuration, clipsDuration, clipAFade, isActive, useFormat, mediaIdOf, FORMAT_IDS } from "./compose.js";
import { musicGain, musicSegs } from "./audio.js";

export class Player {
  constructor(canvas, getProject, getMedia){
    this.canvas = canvas; this.ctx = canvas.getContext("2d", { alpha: false });
    this.getProject = getProject; this.getMedia = getMedia;
    this.T = 0; this.playing = false; this.safe = false; this.rate = 1; this.fmt = "reels";
    this.listeners = new Set();
    this.vids = [this.mkVideo(), this.mkVideo()]; this.cur = 0;
    this.ovVideos = new Map();      // id da sobreposição → <video>
    this.music = document.createElement("audio"); this.music.preload = "auto";
    this.auds = new Map();          // id do trecho de áudio (trilha ou efeito) → <audio>
    this.dirty = true;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }
  mkVideo(){
    const v = document.createElement("video");
    v.playsInline = true; v.preload = "auto"; v.crossOrigin = "anonymous";
    v.addEventListener("seeked", () => { this.dirty = true; });
    v.addEventListener("loadeddata", () => { this.dirty = true; });
    v.clipId = null;
    return v;
  }
  setSource(url){ for (const v of this.vids){ if (url) v.src = url; else { v.removeAttribute("src"); v.load(); } v.clipId = null; } this.dirty = true; }
  setMusic(){ /* cada trecho de áudio tem o seu <audio>, criado em syncExtras */ }
  pauseAuds(){ for (const a of this.auds.values()) if (!a.paused) a.pause(); }
  onTime(fn){ this.listeners.add(fn); }
  emit(){ for (const fn of this.listeners) fn(this.T, this.playing); }
  invalidate(){ this.dirty = true; }
  get duration(){ return totalDuration(this.getProject()); }

  seek(T){
    const d = this.duration;
    this.T = Math.max(0, Math.min(d > 0 ? d - 1e-3 : 0, T));
    if (this.playing){ this.wall0 = performance.now(); this.T0 = this.T; this.syncMain(true); }
    else this.parkAll();
    this.dirty = true; this.emit();
  }
  /* Velocidade (J/K/L como no Premiere): 1, 2, 4, 8 para frente; -1, -2… para trás. */
  setRate(r){
    this.rate = r;
    if (this.playing){ this.wall0 = performance.now(); this.T0 = this.T; if (r < 0){ for (const v of this.vids) v.pause(); this.pauseAuds(); for (const v of this.ovVideos.values()) v.pause(); } else this.syncMain(true); }
  }
  play(){
    const p = this.getProject(); if (!p.clips.length && !p.blank) return;
    if (this.rate > 0 && this.T >= this.duration - 0.05) this.T = 0;
    if (this.rate < 0 && this.T <= 0.01) this.T = this.duration - 0.01;
    this.playing = true; this.wall0 = performance.now(); this.T0 = this.T;
    this.syncMain(true); this.emit();
  }
  pause(){
    this.playing = false;
    for (const v of this.vids) v.pause();
    for (const v of this.ovVideos.values()) v.pause();
    this.pauseAuds();
    this.parkAll(); this.emit();
  }
  toggle(){ this.playing ? this.pause() : this.play(); }

  /* Parado: deixa cada elemento exatamente no quadro do instante T. */
  parkAll(){
    const p = this.getProject(), at = clipAt(p, this.T);
    if (at){ const v = this.vids[this.cur]; v.clipId = at.clip.id; if (Math.abs(v.currentTime - at.src) > 0.001) v.currentTime = at.src; }
    for (const o of p.overlays){
      if (o.kind !== "video" || !isActive(o, this.T)) continue;
      for (const v of this.ovVideosOf(o)) v.currentTime = Math.min((o.in || 0) + this.T - o.start, (v.duration || 1e9) - 0.01);
    }
  }
  /* um <video> por sobreposição e por arquivo (cada formato pode ter a sua versão) */
  ovVideo(o, mid = mediaIdOf(o)){
    const key = o.id + "|" + mid;
    let v = this.ovVideos.get(key);
    const m = this.getMedia(mid); if (!m || m.kind !== "video" || !m.url) return null;
    if (!v){ v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = m.url;
      v.addEventListener("seeked", () => { this.dirty = true; }); this.ovVideos.set(key, v); }
    return v;
  }
  ovVideosOf(o){ return [...new Set(FORMAT_IDS.map(f => mediaIdOf(o, f)))].map(mid => this.ovVideo(o, mid)).filter(Boolean); }

  /* Tocando: garante que o <video> atual está no corte certo e prepara o próximo. */
  syncMain(force){
    const p = this.getProject(), at = clipAt(p, this.T); if (!at) return;
    if (this.T >= clipsDuration(p) - 1e-4){ for (const x of this.vids) if (!x.paused) x.pause(); return; }   // depois do último corte só as camadas de cima tocam
    let v = this.vids[this.cur];
    if (v.clipId !== at.clip.id){
      const other = this.vids[1 - this.cur];
      if (other.clipId === at.clip.id && Math.abs(other.currentTime - at.src) < 0.15){ v.pause(); this.cur = 1 - this.cur; v = other; }
      else { v.clipId = at.clip.id; v.currentTime = at.src; }
      force = true;
    } else if (force || Math.abs(v.currentTime - at.src) > 0.3){ if (!v.seeking) v.currentTime = at.src; }
    v.volume = p.origMute || at.clip.mute ? 0 : Math.min(1, p.origVol * (at.clip.vol ?? 1) * clipAFade(at.clip, this.T - at.start)); v.muted = !!(p.origMute || at.clip.mute);
    if (this.rate < 0) return;
    if (v.playbackRate !== this.rate) v.playbackRate = this.rate;
    if (v.paused) v.play().catch(() => {});
    // pré-carrega o próximo corte no outro <video>
    const next = p.clips[at.idx + 1], o = this.vids[1 - this.cur];
    if (next && o.clipId !== next.id){ o.clipId = next.id; o.currentTime = next.in; o.pause(); }
  }

  syncExtras(){
    const p = this.getProject();
    if (this.rate < 0) return;
    for (const o of p.overlays){
      if (o.kind !== "video") continue;
      for (const v of this.ovVideosOf(o)){
        const target = (o.in || 0) + this.T - o.start;
        if (this.playing && isActive(o, this.T) && target < (v.duration || 1e9)){
          if (Math.abs(v.currentTime - target) > 0.25 * this.rate) v.currentTime = target;
          v.playbackRate = this.rate;
          if (v.paused) v.play().catch(() => {});
        } else if (!v.paused) v.pause();
      }
    }
    for (const [key, v] of this.ovVideos){
      const [id, mid] = key.split("|"), o = p.overlays.find(x => x.id === id);
      if (!o || !FORMAT_IDS.some(f => mediaIdOf(o, f) === mid)){ v.pause(); v.removeAttribute("src"); this.ovVideos.delete(key); }
    }
    // trilha e efeitos sonoros: todos os trechos sob o cursor tocam juntos
    const segs = musicSegs(p);
    for (const [id, a] of this.auds) if (!segs.some(x => x.id === id)){ a.pause(); a.removeAttribute("src"); this.auds.delete(id); }
    for (const m of segs){
      const url = this.getMedia(m.mediaId)?.url; if (!url || !m.id) continue;
      let a = this.auds.get(m.id);
      if (!a){ a = document.createElement("audio"); a.preload = "auto"; this.auds.set(m.id, a); }
      if (a.dataset.url !== url){ a.src = url; a.dataset.url = url; }
      const inside = this.T >= m.start && this.T < m.start + m.dur;
      if (this.playing && inside){
        const target = m.in + this.T - m.start;
        if (Math.abs(a.currentTime - target) > 0.2 * this.rate) a.currentTime = target;
        a.playbackRate = this.rate;
        a.volume = Math.min(1, musicGain(m, this.T));
        if (a.paused) a.play().catch(() => {});
      } else if (!a.paused) a.pause();
    }
  }

  loop(now){
    requestAnimationFrame(this.loop);
    const p = this.getProject();
    if (this.playing && this.rate < 0){
      // ré: não existe vídeo tocando de trás para frente, então o quadro é buscado a cada passo
      this.T = this.T0 + (now - this.wall0) / 1000 * this.rate;
      if (this.T <= 0){ this.T = 0; this.pause(); }
      else if (!this.vids[this.cur].seeking) this.parkAll();
      this.dirty = true; this.emit();
    } else if (this.playing){
      const d = this.duration;
      const past = this.T >= clipsDuration(p) - 1e-4, at = past ? null : clipAt(p, this.T), v = this.vids[this.cur];
      // relógio: segue o vídeo quando ele está tocando normalmente (áudio e imagem juntos); senão, o relógio do sistema
      if (at && v.clipId === at.clip.id && !v.paused && !v.seeking && v.readyState >= 3){
        const tv = at.start + (v.currentTime - at.clip.in);
        if (Math.abs(tv - this.T) < 0.5 * this.rate){ this.T = tv; this.T0 = tv; this.wall0 = now; }
        else this.T = this.T0 + (now - this.wall0) / 1000 * this.rate;
        // chegou ao fim do corte: passa para o próximo
        if (v.currentTime >= at.clip.out - 0.02 && at.idx < p.clips.length - 1){ this.T = at.start + (at.clip.out - at.clip.in) + 0.001; this.T0 = this.T; this.wall0 = now; }
      } else this.T = this.T0 + (now - this.wall0) / 1000 * this.rate;
      if (this.T >= d){ this.T = Math.max(0, d - 1e-3); this.pause(); }
      else { this.syncMain(false); this.syncExtras(); }
      this.dirty = true; this.emit();
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.render();
  }
  /* origem das imagens do quadro atual (também usada nas miniaturas dos outros formatos) */
  get src(){
    return {
      main: () => { const v = this.vids[this.cur]; return v.readyState >= 2 ? v : null; },
      media: o => o.kind === "video" ? this.ovVideo(o) : this.getMedia(mediaIdOf(o))?.el,
    };
  }
  /* Quadro do vídeo principal. Enquanto o <video> procura o ponto novo (arrastando o cursor pela timeline) ele fica
     sem imagem por um instante: em vez de preto, mostra o último quadro bom até o novo chegar. */
  mainFrame(){
    const v = this.vids[this.cur];
    if (v.readyState >= 2 && v.videoWidth){
      if (!this.playing){                                      // tocando não falta quadro; guardar só quando parado
        const h = this.hold || (this.hold = document.createElement("canvas")), k = Math.min(1, 960 / v.videoWidth);
        const w = Math.round(v.videoWidth * k), hh = Math.round(v.videoHeight * k);
        if (h.width !== w || h.height !== hh){ h.width = w; h.height = hh; }
        try { h.getContext("2d").drawImage(v, 0, 0, w, hh); h.videoWidth = v.videoWidth; h.videoHeight = v.videoHeight; h.srcKey = v.currentSrc; } catch (e) { this.hold = null; }
      }
      return v;
    }
    return this.hold && this.hold.srcKey === v.currentSrc ? this.hold : null;
  }
  render(){
    useFormat(this.fmt);
    const p = this.getProject(), sc = this.canvas.width / W;
    const src = {
      main: () => this.mainFrame(),
      media: o => o.kind === "video" ? this.ovVideo(o) : this.getMedia(mediaIdOf(o))?.el,
    };
    if (!p.clips.length && !p.blank){ this.ctx.setTransform(1,0,0,1,0,0); this.ctx.fillStyle = "#000"; this.ctx.fillRect(0,0,this.canvas.width,this.canvas.height); return; }
    drawFrame(this.ctx, p, this.T, src, sc, this.fmt);
    if (this.safe && this.fmt === "reels") drawSafeZones(this.ctx, sc);
    if (this.afterRender) this.afterRender(this.ctx, sc);
  }
}
