/* Transcrição de fala no navegador (Whisper via Transformers.js), rodando num Worker para não travar a tela.
   O modelo é baixado do Hugging Face na primeira vez e fica no cache do navegador.
   Mensagens: { type:"run", id, model, audio: Float32Array mono 16 kHz } → { type:"result", id, words:[{w,s,e}] }
   Progresso: { type:"progress", stage:"download"|"load", loaded, total, file } */

import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
env.allowLocalModels = false;

let asr = null, loadedModel = null, device = "wasm";

async function load(model){
  if (asr && loadedModel === model) return asr;
  const progress_callback = p => {
    if (p.status === "progress") postMessage({ type: "progress", stage: "download", file: p.file, loaded: p.loaded, total: p.total });
    else if (p.status === "ready") postMessage({ type: "progress", stage: "load" });
  };
  let gpu = false;
  try { gpu = !!(self.navigator?.gpu && await navigator.gpu.requestAdapter()); } catch (e) {}
  try {
    if (!gpu) throw new Error("sem WebGPU");
    asr = await pipeline("automatic-speech-recognition", model, { device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" }, progress_callback });
    device = "webgpu";
  } catch (e){
    asr = await pipeline("automatic-speech-recognition", model, { device: "wasm", dtype: "q8", progress_callback });
    device = "wasm";
  }
  loadedModel = model;
  postMessage({ type: "ready", device });
  return asr;
}

self.onmessage = async ({ data }) => {
  if (data.type !== "run") return;
  try {
    const p = await load(data.model);
    const out = await p(data.audio, { language: "portuguese", task: "transcribe", return_timestamps: "word", chunk_length_s: 30, stride_length_s: 5 });
    const words = (out.chunks || []).map(c => ({ w: String(c.text || "").trim(), s: c.timestamp?.[0] ?? 0, e: c.timestamp?.[1] ?? c.timestamp?.[0] ?? 0 })).filter(x => x.w);
    postMessage({ type: "result", id: data.id, words, text: out.text, device });
  } catch (err){
    postMessage({ type: "error", id: data.id, message: String(err?.message || err) });
  }
};
