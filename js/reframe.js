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

/* Procura o rosto em alguns quadros de cada corte e devolve, para cada um,
   o centro horizontal do rosto (0 = borda esquerda, 1 = borda direita) ou null se não achou.
   onProgress(feitos, total) é chamado a cada quadro analisado. */
export async function findFaces(url, clips, onProgress){
  const det = await getDetector();
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error("vídeo")); });
  const cw = 640, ch = Math.round(cw * v.videoHeight / v.videoWidth);
  const c = document.createElement("canvas"); c.width = cw; c.height = ch;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const out = []; const total = clips.length * 3; let done = 0;
  for (const clip of clips){
    const xs = [];
    for (const f of [0.2, 0.5, 0.8]){
      await seek(v, clip.in + (clip.out - clip.in) * f);
      ctx.drawImage(v, 0, 0, cw, ch);
      try {
        const r = det.detect(c);
        // o maior rosto do quadro é quem está falando (na maioria das entrevistas)
        const best = (r.detections || []).map(d => d.boundingBox).filter(Boolean).sort((a, b) => b.width * b.height - a.width * a.height)[0];
        if (best) xs.push((best.originX + best.width / 2) / cw);
      } catch (e) { /* quadro ignorado */ }
      onProgress?.(++done, total);
    }
    xs.sort((a, b) => a - b);
    out.push(xs.length ? xs[Math.floor(xs.length / 2)] : null);
  }
  v.removeAttribute("src"); v.load();
  return out;
}

/* Converte o centro do rosto em "pan" do enquadramento (0..1), para o modo Preencher.
   sw/sh = tamanho do vídeo original, W/H = tamanho do reels, zoom = zoom do corte. */
export function panForFace(faceX, sw, sh, W, H, zoom = 1){
  const sc = Math.max(W / sw, H / sh) * zoom, dw = sw * sc;
  if (dw <= W + 0.5) return 0.5;
  const dx = W / 2 - faceX * dw;            // deslocamento que põe o rosto no centro
  return Math.min(1, Math.max(0, dx / (W - dw)));
}
