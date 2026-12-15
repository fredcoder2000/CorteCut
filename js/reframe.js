/* Enquadramento automático no rosto (opcional).
   Usa o detector de rostos do MediaPipe, que roda no navegador: o vídeo não sai do computador.
   Biblioteca e motor (.wasm, ~15 MB) ficam em lib/mediapipe/ e o modelo vai embutido em face-model.js,
   então tudo vem do próprio site (funciona também como artefato do Claude) e só carrega quando é usado.
   Se qualquer coisa falhar (navegador antigo), os cortes ficam centralizados. */

const MP = new URL("../lib/mediapipe", import.meta.url).href;
let detectorPromise = null;

async function modelBytes(){
  const { default: b64 } = await import("./face-model.js");
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
function getDetector(){
  if (!detectorPromise){
    detectorPromise = (async () => {
      const { FaceDetector, FilesetResolver } = await import(`${MP}/vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
      return FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: await modelBytes(), delegate: "CPU" },
        runningMode: "IMAGE",
        minDetectionConfidence: 0.5,
      });
    })();
    detectorPromise.catch(() => { detectorPromise = null; });
  }
  return detectorPromise;
}

function seek(v, t){
  return new Promise(res => {
    const done = () => { v.removeEventListener("seeked", done); clearTimeout(to); res(); };
    const to = setTimeout(done, 4000);
    v.addEventListener("seeked", done);
    v.currentTime = t;
  });
}

/* Carrega o detector antes de usar (e serve para testar se ele abre neste navegador). */
export async function warmUpFaces(){ await getDetector(); return true; }

/* Procura o rosto em alguns quadros de cada corte e devolve, para cada um, { x, y, h } ou null se não achou:
   x/y = centro do rosto (0..1 da largura/altura do original), h = altura do rosto (fração da altura do original).
   Usa a mediana de 3 quadros. onProgress(feitos, total) é chamado a cada quadro analisado. */
export async function findFaces(url, clips, onProgress){
  const det = await getDetector();
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error("vídeo")); });
  const cw = 640, ch = Math.round(cw * v.videoHeight / v.videoWidth);
  const c = document.createElement("canvas"); c.width = cw; c.height = ch;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const sq = document.createElement("canvas");
  const out = []; const total = clips.length * 3; let done = 0;
  const med = a => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; };
  for (const clip of clips){
    const xs = [], ys = [], hs = [];
    for (const f of [0.2, 0.5, 0.8]){
      await seek(v, clip.in + (clip.out - clip.in) * f);
      ctx.drawImage(v, 0, 0, cw, ch);
      const best = detectBest(det, c, sq, cw, ch);
      if (best){ xs.push(best.x); ys.push(best.y); hs.push(best.h); }
      onProgress?.(++done, total);
    }
    out.push(xs.length ? { x: med(xs), y: med(ys), h: med(hs) } : null);
  }
  v.removeAttribute("src"); v.load();
  return out;
}

/* Rosto principal de um quadro: o maior. O detector é feito para rostos próximos e reduz a imagem a 128 px;
   num quadro largo (16:9) o rosto fica pequeno, então, se não achar no quadro inteiro, procura em três
   recortes quadrados (esquerda, centro, direita). Devolve { x, y, h } relativos ao quadro inteiro. */
function detectBest(det, c, sq, cw, ch){
  const pick = (r, ox, oy, s) => (r.detections || []).map(d => d.boundingBox).filter(Boolean)
    .map(b => ({ x: (ox + (b.originX + b.width / 2) * s) / cw, y: (oy + (b.originY + b.height / 2) * s) / ch, h: b.height * s / ch, a: b.width * b.height * s * s }));
  let found = [];
  try { found = pick(det.detect(c), 0, 0, 1); } catch (e) {}
  if (!found.length){
    const side = Math.min(cw, ch), n = Math.max(1, Math.ceil(Math.max(cw, ch) / side * 1.5) - 1);
    sq.width = side; sq.height = side; const sx = sq.getContext("2d", { willReadFrequently: true });
    for (let i = 0; i < n; i++){
      const ox = cw > ch ? (cw - side) * (n === 1 ? 0.5 : i / (n - 1)) : 0, oy = ch > cw ? (ch - side) * (n === 1 ? 0.5 : i / (n - 1)) : 0;
      sx.drawImage(c, ox, oy, side, side, 0, 0, side, side);
      try { found.push(...pick(det.detect(sq), ox, oy, 1)); } catch (e) {}
    }
  }
  return found.sort((a, b) => b.a - a.a)[0] || null;
}

/* Posição (0..1 da sobra) que leva o ponto "c" do original para a posição "target" do quadro, num eixo.
   len = tamanho do original já escalado, L = tamanho do quadro. */
function panAxis(c, len, L, target){
  if (len <= L + 0.5) return 0.5;
  return Math.min(1, Math.max(0, (L * target - c * len) / (L - len)));
}
/* Compatível com a versão antiga: só o eixo horizontal. */
export function panForFace(faceX, sw, sh, W, H, zoom = 1){
  const sc = Math.max(W / sw, H / sh) * zoom;
  return panAxis(faceX, sw * sc, W, 0.5);
}
/* Enquadramento completo no rosto (modo Preencher): devolve { x, y, zoom }.
   closeUp = aproxima até o rosto ocupar ~30% da altura do quadro (no máximo 1,8×), como no Square. */
export function frameForFace(face, sw, sh, W, H, zoom = 1, closeUp = false){
  const base = Math.max(W / sw, H / sh);
  if (closeUp && face.h > 0) zoom = Math.min(1.8, Math.max(1, 0.3 / (face.h * base * sh / H)));
  const sc = base * zoom;
  return { zoom: +zoom.toFixed(3), x: panAxis(face.x, sw * sc, W, 0.5), y: panAxis(face.y, sh * sc, H, 0.42) };
}
