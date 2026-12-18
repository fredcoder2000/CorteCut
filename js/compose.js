/* Montagem de um quadro do reels. Usada tanto no preview quanto na exportação,
   então o que aparece na tela é exatamente o que vai para o arquivo.
   Coordenadas sempre em px do reels (1080 × 1920); o preview só aplica uma escala. */

import { createLettering } from "./lettering-engine.js";

/* ---------- formatos: o mesmo corte em três telas ----------
   W/H são "vivos": useFormat() troca o formato antes de desenhar ou calcular posições.
   Cada função desenha de forma síncrona, então trocar o formato no começo de cada chamada é seguro. */
export const FORMATS = {
  reels:  { id: "reels",  W: 1080, H: 1920, label: "Reels 9:16",  short: "9:16" },
  square: { id: "square", W: 1080, H: 1080, label: "Square 1:1",  short: "1:1" },
  wide:   { id: "wide",   W: 1920, H: 1080, label: "Wide 16:9",   short: "16:9" },
};
export const FORMAT_IDS = Object.keys(FORMATS);
export let W = 1080, H = 1920, FMT = "reels";
export function useFormat(id){ const f = FORMATS[id] || FORMATS.reels; W = f.W; H = f.H; FMT = f.id; return f; }
const SHORT = () => Math.min(W, H);

/* padrão: Reels e Square preenchem a tela; Wide mostra o vídeo inteiro com o fundo desfocado no máximo */
export function defaultFrame(fid){
  return fid === "wide" ? { mode: "fit", x: 0.5, y: 0.5, zoom: 1, bg: "blur", blur: 100, dim: 0.28, bgColor: "#000000" } : { mode: "fill", x: 0.5, y: 0.5, zoom: 1 };
}
/* enquadramento de um corte no formato atual (cada formato tem o seu) */
export function frameOf(clip, fid = FMT){
  if (!clip.frames) clip.frames = {};
  if (!clip.frames[fid]) clip.frames[fid] = clip.frame && fid === "reels" ? clip.frame : defaultFrame(fid);
  return clip.frames[fid];
}
/* ---------- keyframes do vídeo principal ----------
   Ficam dentro do enquadramento de cada formato (clip.frames[formato].kf), então a animação do Reels não mexe no Square.
   kf = { pos: [{ t, x, y, e }], zoom: [{ t, v, e }], rot: [{ t, v, e }] }, com t = tempo no vídeo original (segue o corte
   ao aparar ou dividir). e = curva até o próximo keyframe: [x1, y1, x2, y2] (cubic-bezier), "hold" ou nada (linear). */
export const KF_PROPS = { pos: ["x", "y"], zoom: ["v"], rot: ["v"] };
export const KF_EASES = { linear: [0, 0, 1, 1], in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], inout: [0.42, 0, 0.58, 1] };
export function bezierAt(e, u){
  if (!Array.isArray(e)) return u;
  const [x1, y1, x2, y2] = e; if (x1 === y1 && x2 === y2) return u;
  const f = (a, b, t) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
  let lo = 0, hi = 1, t = u;
  for (let i = 0; i < 22; i++){ const x = f(x1, x2, t); if (Math.abs(x - u) < 1e-5) break; if (x < u) lo = t; else hi = t; t = (lo + hi) / 2; }
  return f(y1, y2, t);
}
export function kfAt(list, t, keys){
  const n = list.length; if (!n) return null;
  if (t <= list[0].t) return list[0];
  if (t >= list[n - 1].t) return list[n - 1];
  let i = 0; while (i < n - 2 && list[i + 1].t <= t) i++;
  const a = list[i], b = list[i + 1];
  if (a.e === "hold") return a;
  const k = bezierAt(a.e, (t - a.t) / Math.max(1e-6, b.t - a.t)), out = {};
  for (const key of keys) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}
/* enquadramento de um corte no instante t do vídeo original, já com os keyframes aplicados */
export function frameAt(clip, t, fid = FMT){
  const f = frameOf(clip, fid), kf = f.kf; if (!kf) return f;
  const o = { ...f };
  if (kf.pos?.length){ const p = kfAt(kf.pos, t, KF_PROPS.pos); o.x = p.x; o.y = p.y; }
  if (kf.zoom?.length) o.zoom = kfAt(kf.zoom, t, KF_PROPS.zoom).v;
  if (kf.rot?.length) o.rot = kfAt(kf.rot, t, KF_PROPS.rot).v;
  return o;
}
/* posição de uma sobreposição, relativa ao quadro: rx/ry = centro (fração da largura/altura),
   rs = tamanho (fração do lado menor; no lettering é a escala). Vale para os três formatos,
   a não ser que o formato tenha um ajuste próprio em o.custom[formato]. */
export function relOf(o, fid = FMT){
  if (!o.rel){
    if (o.kind === "lettering") o.rel = { rx: (o.dx || 0) / 1080, ry: (o.dy || 0) / 1920, rs: o.s || 1 };
    else o.rel = { rx: (o.cx ?? 540) / 1080, ry: (o.cy ?? 960) / 1920, rs: (o.w ?? 864) / 1080 };
    delete o.dx; delete o.dy; delete o.s; delete o.cx; delete o.cy; delete o.w;
  }
  return o.custom?.[fid] || o.rel;
}
export const MIN_CLIP = 0.2;          // menor duração de um corte (s)

/* ---------- linha do tempo ---------- */
// início de cada corte na timeline (os cortes ficam colados, um depois do outro)
export function clipStarts(p){ const s = []; let t = 0; for (const c of p.clips){ s.push(t); t += c.out - c.in; } return s; }
/* fim dos cortes do vídeo principal */
export function clipsDuration(p){ return p.clips.reduce((a, c) => a + (c.out - c.in), 0); }
/* fim do projeto: os cortes ou, se passar deles, o fim da última mídia sobreposta (uma vinheta depois do vídeo, por exemplo).
   Depois do último corte o fundo é preto e só as camadas de cima aparecem. */
export function totalDuration(p){
  let end = clipsDuration(p);
  if (!end){
    // projeto sem vídeo principal: fundo preto com a duração base, esticada pelo que estiver na timeline
    if (!p.blank) return 0;
    end = p.blankDur || 10;
    for (const o of p.overlays || []) end = Math.max(end, o.start + o.dur);
    for (const m of [p.music, ...(p.musicMore || [])]) if (m) end = Math.max(end, m.start + m.dur);
    return end;
  }
  for (const o of p.overlays || []) if (o.kind === "image" || o.kind === "video") end = Math.max(end, o.start + o.dur);
  return end;
}
export function clipAt(p, T){
  let t = 0;
  for (let i = 0; i < p.clips.length; i++){
    const c = p.clips[i], d = c.out - c.in;
    if (T < t + d || i === p.clips.length - 1) return { clip: c, idx: i, start: t, src: Math.min(c.out, c.in + Math.max(0, T - t)) };
    t += d;
  }
  return null;
}
/* fade do som do corte do vídeo principal (faixa Video audio): 0 a 1 no instante t */
export function clipAFade(c, t){
  const d = c.out - c.in; let g = 1;
  if (c.aFadeIn > 0) g = Math.min(g, t / c.aFadeIn);
  if (c.aFadeOut > 0) g = Math.min(g, (d - t) / c.aFadeOut);
  return Math.max(0, Math.min(1, g));
}
/* fade da imagem do corte do vídeo principal: 0 a 1 no instante t (segundos desde o começo do corte) */
export function clipFade(c, t){
  const d = c.out - c.in; let g = 1;
  if (c.fadeIn > 0) g = Math.min(g, t / c.fadeIn);
  if (c.fadeOut > 0) g = Math.min(g, (d - t) / c.fadeOut);
  return Math.max(0, Math.min(1, g));
}
export const isActive = (o, T) => T >= o.start && T < o.start + o.dur;

/* ---------- lettering (um motor por item, refeito só quando os campos mudam) ---------- */
const LCACHE = new Map();
let onFontsReady = () => {};
export function setFontsCallback(fn){ onFontsReady = fn; }
export function letteringFor(ov){
  const key = JSON.stringify(ov.L), ck = ov.id + "|" + FMT;
  let e = LCACHE.get(ck);
  if (!e || e.key !== key){
    // no wide o lettering fica no terço inferior à esquerda; nos outros, o encaixe automático do Gerador de Lettering
    const eng = createLettering({ ...ov.L, res: `${W}x${H}`, ...(FMT === "wide" ? { fitAuto: false, pos: "lowerLeft", offX: 0, offY: 0 } : { fitAuto: true }) });
    e = { key, eng, L: null };
    LCACHE.set(ck, e);
    eng.requestFonts().then(() => { if (LCACHE.get(ck) === e){ e.L = null; onFontsReady(); } });
  }
  if (!e.L) e.L = e.eng.layout(W, H);
  return e;
}
export async function loadAllFonts(p){
  for (const st of p.capLayers?.length ? p.capLayers : [p.capStyle]){                 // uma fonte por camada de legenda
    const cs = capMigrate(st);
    try { await ensureCapFont(cs.font); await document.fonts.load(captionFont(cs), "Legenda ÁÇÕ"); } catch (e) {}
  }
  await Promise.all(p.overlays.filter(o => o.kind === "lettering").map(o => letteringFor(o).eng.requestFonts()));
  for (const o of p.overlays) if (o.kind === "lettering"){ const e = letteringFor(o); e.L = e.eng.layout(W, H); }
  // a fonte pode ter carregado depois do layout dos outros formatos: força refazer
  for (const [k, e] of LCACHE) e.L = null;
}

/* ---------- desenho do vídeo principal ---------- */
// fundo do modo "fit": desfoque de verdade (filtro do canvas) feito em 1/4 da resolução e ampliado — suave e rápido.
// Navegadores sem filtro no canvas usam reduções e ampliações sucessivas pela metade (também sem pixelar).
const bgA = document.createElement("canvas"), bgAx = bgA.getContext("2d");
const bgB = document.createElement("canvas"), bgBx = bgB.getContext("2d");
const FILTER_OK = (() => { try { const c = document.createElement("canvas").getContext("2d"); c.filter = "blur(2px)"; return c.filter === "blur(2px)"; } catch (e) { return false; } })();
const steps = [];   // canvases para o caminho sem filtro
function stepCanvas(i, w, h){ let c = steps[i]; if (!c){ c = steps[i] = document.createElement("canvas"); } if (c.width !== w || c.height !== h){ c.width = w; c.height = h; } return c; }
function cover(sw, sh){ return Math.max(W / sw, H / sh); }

/* Enquadramento de um corte: modo "fill" (preenche e corta as laterais) ou "fit" (vídeo inteiro com fundo desfocado).
   x/y = posição (0..1) dentro da sobra; zoom multiplica a escala. */
export function sourceRect(fr, sw, sh){
  const sc = (fr.mode === "fit" ? Math.min(W / sw, H / sh) : cover(sw, sh)) * (fr.zoom || 1);
  const dw = sw * sc, dh = sh * sc;
  return { x: (W - dw) * fr.x, y: (H - dh) * fr.y, w: dw, h: dh };
}
/* Fundo do modo "fit": bg = "blur" (o próprio vídeo desfocado) ou "solid" (cor sólida, preto por padrão).
   blur = intensidade 0–100 (0 = sem desfoque); dim = escurecimento 0–1 por cima do fundo. */
export const FIT_DEFAULTS = { bg: "blur", blur: 100, dim: 0.28, bgColor: "#000000" };
function drawFitBackground(ctx, el, sw, sh, fr){
  const o = { ...FIT_DEFAULTS, ...fr };
  ctx.save();
  if (o.bg === "solid"){ ctx.fillStyle = o.bgColor; ctx.fillRect(0, 0, W, H); }
  else if (o.blur <= 0){ const sc = cover(sw, sh), dw = sw * sc, dh = sh * sc; ctx.drawImage(el, (W - dw) / 2, (H - dh) / 2, dw, dh); }
  else if (FILTER_OK){
    const q = 4, r = o.blur * 0.6 / q;                     // raio no quadro reduzido (até 15 px = 60 px no reels)
    const m = Math.ceil(r * 2.5), aw = W / q + m * 2, ah = H / q + m * 2;   // margem: as bordas não escurecem
    if (bgA.width !== aw || bgA.height !== ah){ bgA.width = aw; bgA.height = ah; bgB.width = aw; bgB.height = ah; }
    const sc = Math.max(aw / sw, ah / sh) * 1.05, dw = sw * sc, dh = sh * sc;
    bgAx.imageSmoothingQuality = "high"; bgAx.drawImage(el, (aw - dw) / 2, (ah - dh) / 2, dw, dh);
    bgBx.clearRect(0, 0, aw, ah); bgBx.filter = `blur(${r.toFixed(2)}px)`; bgBx.drawImage(bgA, 0, 0); bgBx.filter = "none";
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bgB, m, m, W / q, H / q, 0, 0, W, H);
  } else {
    // sem filtro: reduz pela metade várias vezes e amplia de volta pela metade (cada etapa suaviza um pouco)
    const n = 2 + Math.round(o.blur / 100 * 4);            // 2 a 6 reduções
    const sc = cover(sw, sh) * 1.1, dw = sw * sc, dh = sh * sc;
    let w = Math.round(W / 2), h = Math.round(H / 2);
    let c = stepCanvas(0, w, h), x = c.getContext("2d"); x.imageSmoothingQuality = "high";
    x.drawImage(el, (w - dw / 2) / 2, (h - dh / 2) / 2, dw / 2, dh / 2);
    for (let i = 1; i < n; i++){ const nw = Math.max(2, Math.round(w / 2)), nh = Math.max(2, Math.round(h / 2)); const d = stepCanvas(i, nw, nh), dx = d.getContext("2d"); dx.imageSmoothingQuality = "high"; dx.drawImage(c, 0, 0, nw, nh); c = d; w = nw; h = nh; }
    for (let i = n - 2; i >= 0; i--){ const d = stepCanvas(i, steps[i].width, steps[i].height), dx = d.getContext("2d"); dx.imageSmoothingQuality = "high"; dx.drawImage(c, 0, 0, d.width, d.height); c = d; }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.drawImage(c, 0, 0, W, H);
  }
  if (o.dim > 0){ ctx.fillStyle = `rgba(0,0,0,${o.dim})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}
function drawMain(ctx, el, fr){
  const sw = el.videoWidth || el.naturalWidth, sh = el.videoHeight || el.naturalHeight;
  if (!sw || !sh) return;
  if (fr.mode === "fit") drawFitBackground(ctx, el, sw, sh, fr);
  const r = sourceRect(fr, sw, sh);
  if (fr.rot){ ctx.save(); ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.rotate(fr.rot * Math.PI / 180); ctx.drawImage(el, -r.w / 2, -r.h / 2, r.w, r.h); ctx.restore(); }
  else ctx.drawImage(el, r.x, r.y, r.w, r.h);
}

/* ---------- camada de zoom: um zoom in lento, independente dos cortes ----------
   p.zooms = [{ id, start, dur, amount, follow, x, y, ease }] são itens da timeline. Um zoom pode cobrir vários cortes:
   a aproximação continua de um corte para o outro, sem voltar ao começo.
   amount = escala no fim do zoom (1,08 = 8% mais perto) · follow = "face" (rosto do corte que está na tela), "center" ou "custom" (x, y)
   ease = "smooth" (acelera e desacelera) ou "linear". O ponto focal fica parado na tela enquanto o resto aproxima.
   Vale igual para os três formatos e vai junto na exportação. */
/* from = escala na entrada do bloco (1 = sem zoom) · k0, k1 = trecho da curva de suavização que o bloco percorre
   (0 → 1 no bloco inteiro; ao cortar um bloco em dois, cada metade fica com o seu trecho e o movimento continua igual) */
export const ZOOM_DEFAULTS = { amount: 1.08, from: 1, k0: 0, k1: 1, follow: "face", x: 0.5, y: 0.42, ease: "smooth" };
export function zoomOf(p, T){ for (const z of p.zooms || []) if (T >= z.start - 1e-6 && T < z.start + z.dur) return z; return null; }
export function zoomTarget(clip, z){
  z = { ...ZOOM_DEFAULTS, ...z };
  if (z.follow === "face" && clip?.face) return { x: clip.face.x, y: clip.face.y };
  if (z.follow === "custom") return { x: z.x, y: z.y };
  return { x: 0.5, y: 0.45 };
}
/* escala do zoom z no instante T (0 → 1 ao longo do zoom inteiro, não de cada corte) */
export function zoomScale(z, T){
  const k = Math.max(0, Math.min(1, (T - z.start) / Math.max(1e-6, z.dur))), from = z.from ?? 1;
  let e = k;
  if ((z.ease || "smooth") !== "linear"){
    const E = v => 0.5 - Math.cos(Math.PI * v) / 2, k0 = z.k0 ?? 0, k1 = z.k1 ?? 1, e0 = E(k0), e1 = E(k1);
    e = Math.abs(e1 - e0) < 1e-6 ? k : (E(k0 + (k1 - k0) * k) - e0) / (e1 - e0);
  }
  return from + (z.amount - from) * e;
}
/* escala e ponto fixo (em px do quadro) no instante T, para o corte que está na tela; z = força um zoom (miniaturas) */
export function zoomAt(p, T, clip, sw, sh, z = zoomOf(p, T), fr = frameOf(clip)){
  if (!z || !(Math.max(z.amount, z.from ?? 1) > 1.0001) || !sw) return null;
  const r = sourceRect(fr, sw, sh), tg = zoomTarget(clip, z);
  return { s: zoomScale(z, T), fx: Math.max(0, Math.min(W, r.x + tg.x * r.w)), fy: Math.max(0, Math.min(H, r.y + tg.y * r.h)) };
}

/* ---------- sobreposições ---------- */
function fadeMul(o, T){
  const t = T - o.start; let m = 1;
  if (o.fadeIn > 0) m = Math.min(m, t / o.fadeIn);
  if (o.fadeOut > 0) m = Math.min(m, (o.dur - t) / o.fadeOut);
  return Math.max(0, Math.min(1, m));
}
/* Retângulo de uma mídia sobreposta: "cover" ocupa a tela toda; "free" usa centro (cx, cy) e largura w. */
/* mídia por formato: cada formato pode ter o seu arquivo (ex.: vinheta reels, square e wide) e o seu modo
   (tela cheia ou livre). O tempo (início, duração, ponto de entrada) é o mesmo nos três. */
export const mediaIdOf = (o, fid = FMT) => o.mediaBy?.[fid] || o.mediaId;
export const fitOf = (o, fid = FMT) => o.fitBy?.[fid] || o.fit;
export function mediaRect(o, ew, eh){
  if (fitOf(o) === "cover"){ const sc = cover(ew, eh); return { x: (W - ew * sc) / 2, y: (H - eh * sc) / 2, w: ew * sc, h: eh * sc }; }
  const r = relOf(o), w = r.rs * SHORT(), h = w * eh / ew, cx = r.rx * W, cy = r.ry * H;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
export function letteringBox(o){
  const { L } = letteringFor(o); const b = L.box, r = relOf(o), s = r.rs || 1;
  const cx = b.x + b.w / 2 + r.rx * W, cy = b.y + b.h / 2 + r.ry * H;
  return { x: cx - b.w * s / 2, y: cy - b.h * s / 2, w: b.w * s, h: b.h * s };
}
export function drawLettering(ctx, o, T){
  const e = letteringFor(o), L = e.L, b = L.box, r = relOf(o), s = r.rs || 1;
  e.eng.S.dur = o.dur;                       // a animação de saída acontece no fim do item
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  ctx.save();
  ctx.translate(cx + r.rx * W, cy + r.ry * H); ctx.scale(s, s); ctx.translate(-cx, -cy);
  e.eng.render(ctx, W, H, Math.min(T - o.start, o.dur - 1e-4), L);
  ctx.restore();
  ctx.globalAlpha = 1;
}

/* Desenha o quadro do instante T.
   src.main(clip) devolve o <video> do corte já posicionado; src.media(o) devolve <img>/<video> da sobreposição. */
export function drawFrame(ctx, p, T, src, scale = 1, fid){
  if (fid) useFormat(fid);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
  const at = T < clipsDuration(p) || !p.overlays?.length ? clipAt(p, T) : null;   // passou do último corte: fundo preto
  if (at){
    const el = src.main(at.clip);
    if (el){
      const c = at.clip, fr = frameAt(c, at.src), z = zoomAt(p, T, c, el.videoWidth || el.naturalWidth, el.videoHeight || el.naturalHeight, undefined, fr);
      if (z){ ctx.save(); ctx.translate(z.fx, z.fy); ctx.scale(z.s, z.s); ctx.translate(-z.fx, -z.fy); drawMain(ctx, el, fr); ctx.restore(); }
      else drawMain(ctx, el, fr);
      const fg = clipFade(c, T - at.start);                    // fade in / fade out do corte: escurece até o preto
      if (fg < 1){ ctx.globalAlpha = 1 - fg; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    }
  }
  const list = p.overlays.filter(o => o.kind !== "caption" && isActive(o, T)).sort((a, b) => a.track - b.track);
  for (const o of list){
    if (o.kind === "lettering"){ drawLettering(ctx, o, T); continue; }
    const el = src.media(o); if (!el) continue;
    const ew = el.videoWidth || el.naturalWidth, eh = el.videoHeight || el.naturalHeight;
    if (!ew || !eh) continue;
    const a = (o.opacity ?? 1) * fadeMul(o, T); if (a <= 0.001) continue;
    const r = mediaRect(o, ew, eh);
    ctx.globalAlpha = a; ctx.drawImage(el, r.x, r.y, r.w, r.h); ctx.globalAlpha = 1;
  }
  // legendas: camada própria, sempre por cima e em px do reels (não acompanham zoom nem enquadramento do vídeo)
  const avoid = captionAvoid(p, T);
  for (const o of p.overlays) if (o.kind === "caption" && isActive(o, T)) drawCaption(ctx, o, capStyleFor(p, o), T, avoid);
}

/* ---------- legendas ---------- */
export const CAP_Y = { reels: 0.7, square: 0.8, wide: 0.83 };
export function capY(cs, fid = FMT){ return cs.yBy?.[fid] ?? (fid === "reels" && cs.y != null ? cs.y : CAP_Y[fid]); }
/* tamanho e largura da legenda são de cada formato (não sincronizam): no wide a linha é mais larga e a letra menor */
export const CAP_SIZE = { reels: 62, square: 56, wide: 50 }, CAP_MAXW = { reels: 0.84, square: 0.84, wide: 1.3 };
/* Posição do centro da legenda (0 a 1), no formato atual.
   Normal: a posição é da camada (todas as legendas da camada andam juntas). Com posição própria (o.pos), a legenda fica onde foi posta. */
export function capPos(o, cs, fid = FMT){
  const own = o?.pos?.[fid];
  return own ? { x: own.x, y: own.y, own: true } : { x: cs?.xBy?.[fid] ?? 0.5, y: capY(cs || CAP_DEFAULTS, fid), own: false };
}
/* cada camada de legenda tem o seu estilo e a sua posição; a camada é o "track" da legenda */
export function capStyleFor(p, o){ return p.capLayers?.[o?.track || 0] || p.capLayers?.[0] || p.capStyle || CAP_DEFAULTS; }
/* estilo antigo (um só entre caixa, contorno e sombra) → três chaves independentes; completa o que faltar com o padrão */
export function capMigrate(cs){
  const r = { ...CAP_DEFAULTS, ...cs };
  if (cs?.box == null && cs?.outline == null && cs?.shadow == null){
    r.box = r.style === "box"; r.outline = r.style === "outline"; r.shadow = r.style === "shadow";
    if (r.outline && cs?.outColor == null) r.outColor = r.boxColor;
  }
  r.box = !!r.box; r.outline = !!r.outline; r.shadow = !!r.shadow;
  if (r.outAnim == null) r.outAnim = r.out ? "fade" : "none";            // antes a saída era só "fade no fim" (sim/não)
  return r;
}
export function capOf(cs, fid = FMT){
  const by = cs?.by?.[fid] || {};
  return { ...capMigrate(cs),
    size: by.size ?? (fid === "reels" && cs?.size != null ? cs.size : CAP_SIZE[fid]),
    maxW: by.maxW ?? (fid === "reels" && cs?.maxW != null ? cs.maxW : CAP_MAXW[fid]) };
}
export const CAP_DEFAULTS = { size: 62, weight: 700, color: "#ffffff", style: "box", boxColor: "#000000", boxAlpha: 0.62, y: 0.7, maxW: 0.84, upper: false, font: "Montserrat", anim: "pop", hi: "#ffe066",
  italic: false, spacing: 0, lineH: 1.28,                                  // fonte: itálico, espaço entre letras (em × tamanho), altura da linha
  boxRadius: 0.18, boxPad: 0.32, boxMode: "line",                          // fundo: raio e respiro (× tamanho); uma caixa por linha ou um bloco só
  outColor: "#000000", outW: 0.16,                                         // contorno: cor e espessura (× tamanho)
  shColor: "#000000", shAlpha: 0.65, shBlur: 0.25, shY: 0.04,              // sombra: cor, opacidade, desfoque e deslocamento (× tamanho)
  speed: 1, out: false,                                                    // animação: velocidade e fade no fim
  hiMode: "color", hiText: "#0e100f", reveal: true };                      // palavra por palavra: destaque por cor, caixa ou tamanho; revelar aos poucos ou mostrar tudo
/* fontes de legenda: Montserrat e Inter Tight já vêm com a página; as outras são baixadas do Google Fonts quando escolhidas */
export const CAP_FONTS = { "Montserrat": null, "Inter Tight": null,
  "Poppins": "Poppins:ital,wght@0,500;0,600;0,700;0,800;0,900;1,500;1,600;1,700;1,800;1,900", "Roboto": "Roboto:ital,wght@0,500;0,700;0,900;1,500;1,700;1,900",
  "Nunito": "Nunito:ital,wght@0,600..900;1,600..900", "DM Sans": "DM+Sans:ital,wght@0,500;0,700;0,900;1,500;1,700;1,900",
  "Oswald": "Oswald:wght@500;600;700", "Barlow Condensed": "Barlow+Condensed:ital,wght@0,500;0,600;0,700;0,800;1,500;1,600;1,700;1,800",
  "Bebas Neue": "Bebas+Neue", "Anton": "Anton", "Archivo Black": "Archivo+Black", "Playfair Display": "Playfair+Display:ital,wght@0,600..900;1,600..900" };
const fontLinks = new Map();
export function ensureCapFont(name){
  if (!name || CAP_FONTS[name] === null) return Promise.resolve();      // já vem com a página
  const spec = CAP_FONTS[name];
  // lista curada: pesos certos; qualquer outra fonte do Google: pede todos os pesos e o Google devolve os que existem
  const href = spec ? `https://fonts.googleapis.com/css2?family=${spec}&display=swap`
    : `https://fonts.googleapis.com/css?family=${encodeURIComponent(name).replace(/%20/g, "+")}:400,500,600,700,800,900,400i,500i,600i,700i,800i,900i&display=swap`;
  if (!fontLinks.has(name)) fontLinks.set(name, new Promise(res => { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; l.onload = l.onerror = () => res(); document.head.appendChild(l); setTimeout(res, 6000); }));
  return fontLinks.get(name);
}
const capCtx = document.createElement("canvas").getContext("2d");
export function captionFont(cs){ return `${cs.italic ? "italic " : ""}${cs.weight} ${cs.size}px "${cs.font}", "Montserrat", sans-serif`; }
const setSpacing = (c, cs) => { if ("letterSpacing" in c) c.letterSpacing = ((cs.spacing || 0) * cs.size).toFixed(2) + "px"; };
function capLines(o, cs){
  capCtx.font = captionFont(cs); setSpacing(capCtx, cs);
  const text = cs.upper ? String(o.text || "").toLocaleUpperCase("pt-BR") : String(o.text || "");
  const maxW = cs.maxW * SHORT(), out = [];
  for (const para of text.split("\n")){
    let line = "";
    for (const w of para.split(/\s+/).filter(Boolean)){
      const t = line ? line + " " + w : w;
      if (line && capCtx.measureText(t).width > maxW){ out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
  }
  return out;
}
/* Letterings na tela no instante T: a legenda desvia deles (sobe para cima da caixa), em qualquer formato. */
export function captionAvoid(p, T){
  return p.overlays.filter(o => o.kind === "lettering" && isActive(o, T)).map(o => { try { return letteringBox(o); } catch (e) { return null; } }).filter(Boolean);
}
/* Caixa ocupada pela legenda (para clicar/arrastar no preview). */
export function captionBox(o, cs = CAP_DEFAULTS, avoid = []){
  cs = capOf(cs);
  const lines = capLines(o, cs); capCtx.font = captionFont(cs); setSpacing(capCtx, cs);
  const lh = cs.size * (cs.lineH || 1.28), h = lines.length * lh, w = Math.max(40, ...lines.map(l => capCtx.measureText(l).width));
  const pad = cs.size * (cs.boxPad ?? 0.32);
  const ps = capPos(o, cs), cx = ps.x * W;
  let cy = ps.y * H;
  for (const a of avoid){
    const top = cy - h / 2 - pad, bot = cy + h / 2 + pad;
    if (bot > a.y - 10 && top < a.y + a.h + 10 && cx - w / 2 - pad < a.x + a.w && cx + w / 2 + pad > a.x && !ps.own) cy = a.y - 24 - h / 2 - pad;   // posição própria não desvia do lettering
  }
  return { x: cx - w / 2 - pad, y: cy - h / 2 - pad * 0.6, w: w + pad * 2, h: h + pad * 1.2, lines, lh, cx };
}
/* Animações de entrada da legenda: "pop" (cresce com leve quique), "fade" (sobe aparecendo),
   "words" (palavra por palavra, com a palavra falada em destaque) e "none".
   No "words", usa o tempo de cada palavra da transcrição; sem ele, distribui as palavras por igual. */
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const backOut = v => { const c = 1.70158; v -= 1; return 1 + (c + 1) * v * v * v + c * v * v; };
function wordTimes(o, list){
  const n = list.length;
  if (Array.isArray(o.words) && o.words.length === n) return o.words.map(x => Math.max(0, x.t));
  // sem tempos da fala: o texto ocupa o bloco inteiro, cada palavra com um tempo proporcional ao seu tamanho
  const len = list.map(w => w.length + 1), total = len.reduce((a, b) => a + b, 0) || 1; let acc = 0;
  return len.map(l => { const t = o.dur * acc / total; acc += l; return t; });
}
/* Texto de uma legenda editado: recalcula o tempo de cada palavra a partir do texto novo e do tamanho do bloco.
   ref = palavras da transcrição [{w, t, d}]. As palavras que continuam no texto mantêm o instante em que foram faladas;
   as novas dividem, pelo tamanho, o intervalo entre as vizinhas conhecidas (ou até o fim do bloco).
   Sem nenhuma palavra em comum devolve null: aí o texto é distribuído pelo bloco inteiro (wordTimes). */
export function retimeWords(ref, text, dur){
  const toks = String(text || "").split(/\s+/).filter(Boolean), n = toks.length, m = ref?.length || 0;
  if (!n || !m) return null;
  const key = w => String(w).toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  const A = ref.map(r => key(r.w)), B = toks.map(key);
  const L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));           // maior sequência em comum
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = A[i] && A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const at = new Array(n).fill(-1); let i = 0, j = 0, hits = 0;
  while (i < m && j < n){ if (A[i] && A[i] === B[j]){ at[j] = i; hits++; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
  if (!hits) return null;
  const lastRef = ref[m - 1], gaps = []; for (let k = 1; k < m; k++) gaps.push(ref[k].t - ref[k - 1].t); gaps.sort((a, b) => a - b);
  const refEnd = Math.min(dur, lastRef.t + (lastRef.d > 0 ? lastRef.d : gaps.length ? Math.min(0.7, Math.max(0.22, gaps[gaps.length >> 1])) : 0.45));
  const out = toks.map((w, k) => at[k] >= 0 ? { w, t: ref[at[k]].t, ...(ref[at[k]].d > 0 ? { d: ref[at[k]].d } : {}) } : { w, t: null });
  for (let k = 0; k < n; k++){
    if (out[k].t != null) continue;
    let e = k; while (e < n && out[e].t == null) e++;                               // trecho novo: palavras k..e-1
    const prev = k > 0 ? out[k - 1] : null, next = e < n ? out[e] : null;
    const lo = prev ? prev.t : Math.min(ref[0].t, next ? next.t : ref[0].t), hi = next ? next.t : Math.max(lo, at.slice(0, k).some(x => x === m - 1) ? dur : refEnd);
    // se o trecho novo entrou no lugar de palavras da fala, ele começa onde a primeira delas começava
    const pi = k > 0 ? at[k - 1] : -1, ni = e < n ? at[e] : m, swapped = pi + 1 < ni;
    const len = [prev && !swapped ? prev.w.length + 1 : 0, ...out.slice(k, e).map(x => x.w.length + 1)], total = len.reduce((a, b) => a + b, 0) || 1; let acc = len[0];
    if (swapped){ const t0 = ref[pi + 1].t; for (let q = k; q < e; q++){ out[q].t = +(t0 + (hi - t0) * (acc - len[0]) / (total - len[0])).toFixed(3); acc += len[q - k + 1]; } k = e - 1; continue; }
    for (let q = k; q < e; q++){ out[q].t = +(lo + (hi - lo) * acc / total).toFixed(3); acc += len[q - k + 1]; }
    if (prev) delete prev.d;                                                         // a palavra anterior cede parte do seu tempo
    k = e - 1;
  }
  return out;
}
/* quando termina a última palavra falada: a duração dela na transcrição ou, sem isso, o ritmo das outras palavras.
   Se a legenda fica na tela depois disso, o destaque sai e o texto volta ao normal. */
function lastWordEnd(o, wt){
  const n = wt.length, last = wt[n - 1];
  if (!(Array.isArray(o.words) && o.words.length === n)) return o.dur;      // texto distribuído pelo bloco: a última palavra vai até o fim
  let d = o.words[n - 1].d;
  if (!(d > 0)){ const gaps = []; for (let i = 1; i < n; i++) gaps.push(wt[i] - wt[i - 1]); gaps.sort((a, b) => a - b); d = gaps.length ? Math.min(0.7, Math.max(0.22, gaps[gaps.length >> 1])) : 0.45; }
  return Math.min(o.dur, last + d);
}
function mixHex(a, b, k){
  const pa = /^#?([0-9a-f]{6})$/i.exec(a || ""), pb = /^#?([0-9a-f]{6})$/i.exec(b || ""); if (!pa || !pb) return k >= 0.5 ? b : a;
  const x = parseInt(pa[1], 16), y = parseInt(pb[1], 16), ch = s => Math.round(((x >> s) & 255) + (((y >> s) & 255) - ((x >> s) & 255)) * k);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
function drawCaption(ctx, o, cs, T, avoid = []){
  const b = captionBox(o, cs, avoid); if (!b.lines.length) return;
  cs = capOf(cs);
  const sp = cs.speed > 0 ? cs.speed : 1, t = T - o.start, ta = t * sp, anim = cs.anim || "pop";
  let alpha = 1, dy = 0, sc = 1;
  if (anim === "pop"){ const p = clamp01(ta / 0.24); sc = 0.72 + 0.28 * backOut(p); alpha = clamp01(ta / 0.08); }
  else if (anim === "fade"){ const p = 1 - (1 - clamp01(ta / 0.32)) ** 3; alpha = p; dy = (1 - p) * cs.size * 0.5; }
  else if (anim === "slide"){ const p = 1 - (1 - clamp01(ta / 0.34)) ** 4; alpha = clamp01(ta / 0.14); dy = (1 - p) * cs.size * 2.2; }
  else if (anim === "zoom"){ const p = 1 - (1 - clamp01(ta / 0.22)) ** 3; sc = 1.35 - 0.35 * p; alpha = p; }
  // saída: nos últimos instantes da legenda
  const oa = cs.outAnim || "none", tr = (o.dur - t) * sp;
  if (oa === "fade") alpha *= clamp01(tr / 0.18);
  else if (oa === "pop"){ const p = clamp01(tr / 0.18); sc *= 0.7 + 0.3 * p; alpha *= clamp01(tr / 0.1); }
  else if (oa === "down"){ const p = clamp01(tr / 0.26); dy += (1 - p) ** 2 * cs.size * 1.8; alpha *= clamp01(tr / 0.14); }
  else if (oa === "up"){ const p = clamp01(tr / 0.26); dy -= (1 - p) ** 2 * cs.size * 1.8; alpha *= clamp01(tr / 0.14); }
  else if (oa === "zoom"){ const p = clamp01(tr / 0.2); sc *= 1 + 0.3 * (1 - p); alpha *= p; }
  if (alpha <= 0.001) return;
  const cx = b.cx, cyc = b.y + b.h / 2;
  ctx.save();
  ctx.translate(cx, cyc + dy); ctx.scale(sc, sc); ctx.translate(-cx, -cyc);
  ctx.font = captionFont(cs); setSpacing(ctx, cs); ctx.textBaseline = "middle"; ctx.lineJoin = "round"; ctx.textAlign = "left";
  const pad = cs.size * cs.boxPad, top = cyc - b.lines.length * b.lh / 2, rad = cs.size * cs.boxRadius;
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, Math.min(r, h / 2, w / 2)) : ctx.rect(x, y, w, h); ctx.fill(); };
  const shadowOn = () => { if (cs.shadow){ ctx.shadowColor = hexA(cs.shColor, cs.shAlpha); ctx.shadowBlur = cs.size * cs.shBlur; ctx.shadowOffsetY = cs.size * cs.shY; } };
  const shadowOff = () => { ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; };
  /* um pedaço de texto: sombra na primeira camada desenhada, depois contorno e preenchimento */
  const text = (str, x, y, color, a) => {
    ctx.globalAlpha = a * alpha; shadowOn();
    if (cs.outline){ ctx.strokeStyle = cs.outColor; ctx.lineWidth = cs.size * cs.outW; ctx.strokeText(str, x, y); shadowOff(); }
    ctx.fillStyle = color; ctx.fillText(str, x, y); shadowOff();
  };
  const widths = b.lines.map(l => ctx.measureText(l).width), maxW = Math.max(...widths);
  const words = anim === "words", wt = words ? wordTimes(o, b.lines.flatMap(l => l.split(" "))) : null;
  const wEnd = words ? lastWordEnd(o, wt) / sp : 0, HOUT = 0.22;          // fim da última palavra e tempo de saída do destaque
  // máquina de escrever: quantas letras já apareceram
  const nChars = b.lines.reduce((n, l) => n + l.length, 0);
  let shown = anim === "type" ? Math.floor(ta / Math.min(0.045, (o.dur * 0.6) / Math.max(1, nChars))) : Infinity;
  // escrita suave: as letras entram da esquerda para a direita, com a frente esfumada (cada letra aparece aos poucos e desliza um pouco)
  const SOFT = 7, front = anim === "typefade" ? ta / Math.min(0.03, (o.dur * 0.5) / Math.max(1, nChars)) : Infinity;
  let cBase = 0;
  const boxIn = anim === "typefade" ? clamp01(ta / 0.16) : 1;       // na escrita suave o fundo entra num fade curto
  if (cs.box && cs.boxMode === "block" && (anim !== "type" || shown > 0)){
    ctx.globalAlpha = cs.boxAlpha * alpha * boxIn; ctx.fillStyle = cs.boxColor;
    rr(cx - maxW / 2 - pad, top - pad * 0.45, maxW + pad * 2, b.lines.length * b.lh + pad * 0.9, rad);
  }
  let wi = 0;
  b.lines.forEach((full, i) => {
    const cy = top + b.lh * (i + 0.5), x0 = cx - widths[i] / 2;
    let l = full;
    if (anim === "type"){ l = full.slice(0, Math.max(0, shown)); shown -= full.length; if (!l) return; }
    if (cs.box && cs.boxMode !== "block"){
      ctx.globalAlpha = cs.boxAlpha * alpha * boxIn; ctx.fillStyle = cs.boxColor;
      const w = anim === "type" ? ctx.measureText(l).width : widths[i];
      rr(x0 - pad, cy - b.lh / 2, w + pad * 2, b.lh, rad);
    }
    if (anim === "typefade"){
      let x = x0;
      for (let c = 0; c < full.length; c++){
        const chr = full[c], a = clamp01((front - (cBase + c)) / SOFT), cw = ctx.measureText(full.slice(0, c + 1)).width - ctx.measureText(full.slice(0, c)).width;
        if (a > 0 && chr !== " ") text(chr, x - (1 - a) * cs.size * 0.28, cy, cs.color, a);
        x += cw;
      }
      cBase += full.length; return;
    }
    if (!words){ text(l, x0, cy, cs.color, 1); return; }
    const parts = l.split(" "); let prefix = "";
    for (const part of parts){
      const x = x0 + ctx.measureText(prefix).width, pw = ctx.measureText(part).width; prefix += part + " ";
      const lastW = wi + 1 >= wt.length, ts = wt[wi] / sp, te = lastW ? wEnd : wt[wi + 1] / sp; wi++;
      const a = cs.reveal === false ? 1 : clamp01((t - ts) / 0.08); if (a <= 0) continue;
      // força do destaque: 1 na palavra falada; na última, depois que ela termina, o destaque sai aos poucos e o texto fica normal
      const h = t >= ts && t < te ? 1 : lastW && t >= te ? 1 - clamp01((t - te) / HOUT) : 0;
      if (h <= 0){ text(part, x, cy, cs.color, a); continue; }
      if (cs.hiMode === "box"){
        if (h < 1) text(part, x, cy, cs.color, a);                // saindo: o texto normal por baixo, a caixa some por cima
        ctx.globalAlpha = a * alpha * h; ctx.fillStyle = cs.hi; const px = cs.size * 0.14;
        rr(x - px, cy - cs.size * 0.62, pw + px * 2, cs.size * 1.24, cs.size * 0.2);
        shadowOff(); ctx.globalAlpha = a * alpha * h; ctx.fillStyle = cs.hiText; ctx.fillText(part, x, cy);   // sobre a caixa: texto limpo, sem contorno nem sombra
      } else if (cs.hiMode === "scale"){
        const k = 1 + 0.1 * Math.min(1, (t - ts) / 0.1) * h;
        ctx.save(); ctx.translate(x + pw / 2, cy); ctx.scale(k, k); ctx.translate(-(x + pw / 2), -cy); text(part, x, cy, mixHex(cs.color, cs.hi, h), a); ctx.restore();
      } else text(part, x, cy, mixHex(cs.color, cs.hi, h), a);
    }
  });
  ctx.restore();
}
/* miniatura de um estilo de legenda (presets e prévia das animações): desenha a legenda de exemplo no instante t, ajustada ao canvas */
export function captionThumb(cv, style, text = "Your caption here", t = 1.3, dur = 2.6){
  const ctx = cv.getContext("2d"), cw = cv.width, ch = cv.height;
  const cs = { ...capMigrate(style), by: { [FMT]: { size: 62, maxW: 0.84 } }, yBy: null, xBy: null };
  const o = { kind: "caption", text, start: 0, dur };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createLinearGradient(0, 0, cw, ch); g.addColorStop(0, "#5b6470"); g.addColorStop(1, "#2f343b"); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
  const b = captionBox(o, cs, []); if (!b.lines.length) return;
  const k = Math.min(cw / (b.w * 1.14), ch / (b.h * 1.5));
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, cw, ch); ctx.clip();
  ctx.setTransform(k, 0, 0, k, cw / 2 - b.cx * k, ch / 2 - (b.y + b.h / 2) * k);
  if (t >= 0 && t < dur) drawCaption(ctx, o, cs, t, []);
  ctx.restore(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
}
function hexA(hex, a){ const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return `rgba(0,0,0,${a})`; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

/* Guias da área segura do Reels (só no preview): topo, rodapé com legenda/botões e coluna de ícones à direita. */
export function drawSafeZones(ctx, scale){
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.save();
  ctx.fillStyle = "rgba(255,40,90,.16)";
  ctx.fillRect(0, 0, W, 220); ctx.fillRect(0, H - 420, W, 420); ctx.fillRect(W - 150, 220, 150, H - 640);
  ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.setLineDash([14, 12]); ctx.lineWidth = 3;
  ctx.strokeRect(60, 220, W - 210, H - 640);
  ctx.restore();
}
