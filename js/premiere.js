/* Exportação para o Adobe Premiere Pro.
   Gera um pacote .zip com:
     <nome>.xml          sequência 1080×1920 no formato Final Cut Pro 7 XML (Premiere: Arquivo › Importar)
     legendas.srt        as legendas (no Premiere: importar e arrastar para a timeline como legenda)
     lettering-*.mov     cada lettering renderizado como vídeo com transparência (QuickTime Animation)
     media/…             imagens, vídeos sobrepostos e trilha
     <vídeo original>    opcional
     LEIA-ME.txt         como abrir
   Convenções do Premiere no FCP7 XML: escala = % do tamanho do próprio arquivo; centro = deslocamento em px
   do quadro dividido pelo tamanho do arquivo (0,0 = centro, y para baixo). */

import { W, H, clipStarts, totalDuration, sourceRect, mediaRect, drawLettering, loadAllFonts, FIT_DEFAULTS, useFormat, frameOf, FORMATS, mediaIdOf } from "./compose.js";
import { encodeQtrle, buildMov } from "./mov.js";
import { buildZip, safeName } from "./project.js";

const x = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
const n6 = v => (Math.round(v * 1e6) / 1e6).toString();

function srtTime(t){
  const ms = Math.max(0, Math.round(t * 1000)), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}
export function buildSrt(p){
  const caps = p.overlays.filter(o => o.kind === "caption").sort((a, b) => a.start - b.start);
  return caps.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.start + c.dur)}\n${String(c.text || "").trim()}\n`).join("\n");
}

/* Lettering → .mov transparente do tamanho do reels (a posição e a escala já vão no próprio vídeo). */
async function renderLetteringMov(o, fps, onFrame, fid){
  useFormat(fid);
  const n = Math.max(1, Math.round(o.dur * fps));
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const frames = [];
  for (let i = 0; i < n; i++){
    useFormat(fid);                       // o preview pode ter trocado o formato durante a espera
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    drawLettering(ctx, o, o.start + (i + 0.5) / fps);
    frames.push(encodeQtrle(ctx.getImageData(0, 0, W, H).data, W, H));
    onFrame?.();
    if (i % 4 === 0) await new Promise(r => setTimeout(r, 0));
  }
  return buildMov(frames, W, H, fps);
}

/* Um ou mais formatos no mesmo pacote: cada formato vira um .xml (e os seus letterings). */
export async function exportPremiere(p, media, { fps = 30, includeSource = false, name = "Reels", formats = ["reels"], onProgress = () => {} } = {}){
  const parts = [], seenNames = new Set(); let xmls = [];
  for (let i = 0; i < formats.length; i++){
    const fid = formats[i], f = FORMATS[fid];
    const r = await premiereOne(p, media, { fps, includeSource: includeSource && i === 0, name: formats.length > 1 ? `${name} - ${f.short.replace(":", "x")}` : name, fid,
      onProgress: (x, t) => onProgress((i + x * 0.9) / formats.length * 0.9, formats.length > 1 ? `${f.label}: ${t}` : t) });
    for (const it of r.files) if (!seenNames.has(it.name)){ seenNames.add(it.name); parts.push(it); }
    xmls.push(r.xmlName);
  }
  const caps = p.overlays.filter(o => o.kind === "caption").length;
  const S = p.source;
  const readme = `PROJETO PARA O ADOBE PREMIERE PRO — ${name}

1. Descompacte este .zip numa pasta.
2. No Premiere: Arquivo > Importar e escolha ${xmls.map(x => `"${x}"`).join(", ")}.
   Cada .xml cria uma sequência (${formats.map(f => FORMATS[f].label).join(", ")}) com os cortes, o enquadramento, as sobreposições e a trilha.
3. As mídias vão aparecer como "offline" na primeira vez. Clique com o botão direito numa delas >
   "Vincular mídia" (Link Media) e aponte para esta pasta. Com "Vincular outras automaticamente"
   marcado, o Premiere encontra o resto sozinho.${includeSource ? "" : `
   O vídeo original não está no pacote: aponte para o seu arquivo "${S.name}".`}
${caps ? `4. Legendas: importe "legendas.srt" e arraste para a timeline (vira uma faixa de legendas editável).
` : ""}
O que vem pronto: cortes e ordem, escala e posição de cada corte em cada formato, fundo desfocado do modo Fit,
mídias com posição, opacidade e fades, letterings (vídeos .mov com transparência, um por formato), trilha com volume e fades.
O que ajustar no Premiere: animação das legendas (o SRT leva só o texto e o tempo), escurecimento do fundo do modo Fit${p.clips.some(c => c.zoom) ? `,
e o zoom in de cada corte (a camada Zoom não vai no XML: o Premiere não importa bem keyframes de posição; refaça com
keyframes de Escala no Controle de efeitos, ancorando no rosto)` : ""}.
Gerado pelo Gerador de Cortes.
`;
  const all = [
    ...parts.filter(f => f.name.endsWith(".xml")),
    { name: "LEIA-ME.txt", blob: new Blob([readme], { type: "text/plain" }) },
    ...(caps ? [{ name: "legendas.srt", blob: new Blob([buildSrt(p)], { type: "text/plain" }) }] : []),
    ...parts.filter(f => !f.name.endsWith(".xml")),
  ];
  onProgress(0.9, "Packing…");
  const zip = await buildZip(all, x => onProgress(0.9 + x * 0.1, "Packing…"));
  onProgress(1, "Ready.");
  return { zip, files: all.map(f => f.name) };
}

async function premiereOne(p, media, { fps, includeSource, name, fid, onProgress }){
  useFormat(fid);
  const fr = t => Math.round(t * fps);
  const total = totalDuration(p), N = fr(total);
  const rate = `<rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`;
  const files = [], seen = new Set(); let idn = 0;
  const id = pfx => `${pfx}-${++idn}`;
  const pkgFiles = [];        // arquivos que vão no .zip

  /* <file>: completo na primeira vez, depois só a referência */
  function fileXml(fid, fname, durFrames, kind, w, h){
    if (seen.has(fid)) return `<file id="${fid}"/>`;
    seen.add(fid);
    const vid = kind !== "audio" ? `<video><samplecharacteristics>${rate}<width>${w}</width><height>${h}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video>` : "";
    const aud = kind === "video" || kind === "audio" ? `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>` : "";
    return `<file id="${fid}"><name>${x(fname)}</name><pathurl>file://localhost/${encodeURIComponent(fname)}</pathurl>${rate}<duration>${durFrames}</duration><media>${vid}${aud}</media></file>`;
  }
  const motion = (scale, ch, cv) => `<filter><effect><name>Basic Motion</name><effectid>basic</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype>
<parameter authoringApp="PremierePro"><parameterid>scale</parameterid><name>Scale</name><valuemin>0</valuemin><valuemax>1000</valuemax><value>${n6(scale)}</value></parameter>
<parameter authoringApp="PremierePro"><parameterid>center</parameterid><name>Center</name><value><horiz>${n6(ch)}</horiz><vert>${n6(cv)}</vert></value></parameter>
</effect></filter>`;
  const opacity = v => `<filter><effect><name>Opacity</name><effectid>opacity</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype><parameter authoringApp="PremierePro"><parameterid>opacity</parameterid><name>opacity</name><valuemin>0</valuemin><valuemax>100</valuemax><value>${n6(v * 100)}</value></parameter></effect></filter>`;
  const blur = r => `<filter><effect><name>Gaussian Blur</name><effectid>gaussianblur</effectid><effectcategory>Blur</effectcategory><effecttype>filter</effecttype><mediatype>video</mediatype><parameter><parameterid>radius</parameterid><name>Radius</name><valuemin>0</valuemin><valuemax>100</valuemax><value>${n6(r)}</value></parameter></effect></filter>`;
  const level = v => `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid><name>Level</name><valuemin>0.00001</valuemin><valuemax>31.6228</valuemax><value>${n6(v)}</value></parameter></effect></filter>`;
  // transição no começo/fim de um item sem nada ao lado (fade)
  const vfade = (s, e, align) => `<transitionitem>${rate}<start>${s}</start><end>${e}</end><alignment>${align}</alignment><effect><name>Cross Dissolve</name><effectid>Cross Dissolve</effectid><effectcategory>Dissolve</effectcategory><effecttype>transition</effecttype><mediatype>video</mediatype></effect></transitionitem>`;
  const afade = (s, e, align) => `<transitionitem>${rate}<start>${s}</start><end>${e}</end><alignment>${align}</alignment><effect><name>Cross Fade (+3dB)</name><effectid>KGAudioTransCrossFade3dB</effectid><effectcategory>audiotransition</effectcategory><effecttype>transition</effecttype><mediatype>audio</mediatype></effect></transitionitem>`;
  const transform = (r, mw, mh) => motion(r.w / mw * 100, (r.x + r.w / 2 - W / 2) / mw, (r.y + r.h / 2 - H / 2) / mh);

  // ---- vídeo original ----
  const S = p.source, srcName = safeName(S.name);
  const srcFrames = fr(S.duration);
  if (includeSource) pkgFiles.push({ name: srcName, blob: S.file });
  const starts = clipStarts(p);
  const vTracks = [], aTracks = [];

  // V1: fundo dos cortes em "Fit + background" (o próprio vídeo ampliado e desfocado)
  const bgItems = [];
  p.clips.forEach((c, i) => {
    const f = { ...FIT_DEFAULTS, ...frameOf(c, fid) };
    if (f.mode !== "fit" || f.bg !== "blur") return;
    const s = fr(starts[i]), e = fr(starts[i] + c.out - c.in), sc = Math.max(W / S.w, H / S.h) * 1.15;
    bgItems.push(`<clipitem id="${id("clipitem")}"><name>${x(S.name)} (fundo)</name><enabled>TRUE</enabled><duration>${srcFrames}</duration>${rate}<start>${s}</start><end>${e}</end><in>${fr(c.in)}</in><out>${fr(c.in) + e - s}</out>${fileXml("file-src", srcName, srcFrames, "video", S.w, S.h)}${motion(sc * 100, 0, 0)}${f.blur > 0 ? blur(f.blur * 0.8) : ""}</clipitem>`);
  });
  if (bgItems.length) vTracks.push(bgItems.join("\n"));

  // V2: cortes
  vTracks.push(p.clips.map((c, i) => {
    const s = fr(starts[i]), e = fr(starts[i] + c.out - c.in);
    return `<clipitem id="${id("clipitem")}"><name>${x(c.label || S.name)}</name><enabled>TRUE</enabled><duration>${srcFrames}</duration>${rate}<start>${s}</start><end>${e}</end><in>${fr(c.in)}</in><out>${fr(c.in) + e - s}</out>${fileXml("file-src", srcName, srcFrames, "video", S.w, S.h)}${transform(sourceRect(frameOf(c, fid), S.w, S.h), S.w, S.h)}</clipitem>`;
  }).join("\n"));

  // A1: áudio dos cortes
  if (!p.origMute && p.origVol > 0){
    aTracks.push(p.clips.map((c, i) => {
      const s = fr(starts[i]), e = fr(starts[i] + c.out - c.in);
      return `<clipitem id="${id("clipitem")}"><name>${x(c.label || S.name)}</name><enabled>TRUE</enabled><duration>${srcFrames}</duration>${rate}<start>${s}</start><end>${e}</end><in>${fr(c.in)}</in><out>${fr(c.in) + e - s}</out>${fileXml("file-src", srcName, srcFrames, "video", S.w, S.h)}<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>${p.origVol !== 1 ? level(p.origVol) : ""}</clipitem>`;
    }).join("\n"));
  }

  // ---- sobreposições: uma faixa de vídeo por camada ----
  const ovs = p.overlays.filter(o => o.kind !== "caption");
  const lettCount = ovs.filter(o => o.kind === "lettering").length;
  const lettFrames = ovs.filter(o => o.kind === "lettering").reduce((a, o) => a + Math.max(1, Math.round(o.dur * fps)), 0) || 1;
  let lettDone = 0, lettIdx = 0;
  if (lettCount){ await loadAllFonts(p); useFormat(fid); }
  const usedMedia = new Map();
  const layers = [...new Set(ovs.map(o => o.track))].sort((a, b) => a - b);
  for (const t of layers){
    const items = [];
    for (const o of ovs.filter(o => o.track === t).sort((a, b) => a.start - b.start)){
      const s = fr(o.start), e = fr(Math.min(total, o.start + o.dur)); if (e <= s) continue;
      let fileTag, motionTag, inF = 0, nm;
      if (o.kind === "lettering"){
        lettIdx++;
        nm = `lettering-${fid}-${lettIdx}-${safeName((o.L.title || "lettering").split("\n")[0]).replace(/\s+/g, "_")}.mov`;
        onProgress(lettDone / lettFrames * 0.9, `Rendering lettering ${lettIdx} of ${lettCount}…`);
        const mov = await renderLetteringMov(o, fps, () => { lettDone++; if (lettDone % 10 === 0) onProgress(lettDone / lettFrames * 0.9, `Rendering lettering ${lettIdx} of ${lettCount}…`); }, fid);
        useFormat(fid);
        pkgFiles.push({ name: nm, blob: mov });
        fileTag = fileXml(id("file"), nm, e - s, "image", W, H);   // vídeo sem áudio
        motionTag = motion(100, 0, 0);
      } else {
        const m = media.get(mediaIdOf(o, fid)); if (!m || m.offline) continue;   // versão do arquivo deste formato
        nm = `media/${m.id}-${safeName(m.name)}`;
        if (!usedMedia.has(m.id)){ usedMedia.set(m.id, nm); pkgFiles.push({ name: nm, blob: m.file }); }
        const fileId = "file-" + m.id, mw = m.w, mh = m.h;
        const dur = m.kind === "video" ? fr(m.duration) : Math.max(e - s, fr(total));
        fileTag = fileXml(fileId, nm.split("/").pop(), dur, m.kind === "video" ? "video" : "image", mw, mh);
        motionTag = transform(mediaRect(o, mw, mh), mw, mh) + ((o.opacity ?? 1) < 1 ? opacity(o.opacity) : "");
        inF = m.kind === "video" ? fr(o.in || 0) : 0;
      }
      if (o.kind !== "lettering" && o.fadeIn > 0.04) items.push(vfade(s, s + Math.max(1, fr(o.fadeIn)), "start-black"));
      items.push(`<clipitem id="${id("clipitem")}"><name>${x(o.kind === "lettering" ? (o.L.title || "Lettering").split("\n")[0] : media.get(mediaIdOf(o, fid))?.name)}</name><enabled>TRUE</enabled><duration>${e - s + inF}</duration>${rate}<start>${s}</start><end>${e}</end><in>${inF}</in><out>${inF + e - s}</out>${fileTag}${motionTag}</clipitem>`);
      if (o.kind !== "lettering" && o.fadeOut > 0.04) items.push(vfade(e - Math.max(1, fr(o.fadeOut)), e, "end-black"));
    }
    if (items.length) vTracks.push(items.join("\n"));
  }

  // ---- trilha ----
  const aSegs = p.music ? [p.music, ...(p.musicMore || [])].sort((a, b) => (a.track || 0) - (b.track || 0) || a.start - b.start) : [];
  const aPacked = new Set(); let mItems = [], aTrk = null;
  const flushA = () => { if (mItems.length) aTracks.push(mItems.join("\n")); mItems = []; };
  for (const mu of aSegs){
    const mm = media.get(mu.mediaId); if (!mm || mm.offline) continue;
    if ((mu.track || 0) !== aTrk){ flushA(); aTrk = mu.track || 0; }      // uma faixa de áudio por camada
    const nm = `media/${mm.id}-${safeName(mm.name)}`;
    if (!aPacked.has(mm.id)){ aPacked.add(mm.id); pkgFiles.push({ name: nm, blob: mm.file }); }
    const s = fr(mu.start), e = fr(Math.min(total, mu.start + mu.dur));
    if (e > s){
      const items = mItems;
      if (mu.fadeIn > 0.04) items.push(afade(s, s + Math.max(1, fr(mu.fadeIn)), "start-black"));
      items.push(`<clipitem id="${id("clipitem")}"><name>${x(mm.name)}</name><enabled>TRUE</enabled><duration>${fr(mm.duration)}</duration>${rate}<start>${s}</start><end>${e}</end><in>${fr(mu.in)}</in><out>${fr(mu.in) + e - s}</out>${fileXml("file-a-" + mm.id, nm.split("/").pop(), fr(mm.duration), "audio", 0, 0)}<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>${level(mu.vol)}</clipitem>`);
      if (mu.fadeOut > 0.04) items.push(afade(e - Math.max(1, fr(mu.fadeOut)), e, "end-black"));
    }
  }
  flushA();

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
<sequence id="sequence-1">
<name>${x(name)}</name>
<duration>${N}</duration>
${rate}
<media>
<video>
<format><samplecharacteristics>${rate}<width>${W}</width><height>${H}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>
${vTracks.map(t => `<track>\n${t}\n<enabled>TRUE</enabled><locked>FALSE</locked></track>`).join("\n")}
</video>
<audio>
<numOutputChannels>2</numOutputChannels>
<format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>
${aTracks.map(t => `<track>\n${t}\n<enabled>TRUE</enabled><locked>FALSE</locked></track>`).join("\n")}
</audio>
</media>
<timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>
</sequence>
</xmeml>
`;
  const xmlName = `${safeName(name)}.xml`;
  return { xmlName, files: [{ name: xmlName, blob: new Blob([xml], { type: "application/xml" }) }, ...pkgFiles] };
}
