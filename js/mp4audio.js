/* Leitura de áudio por trechos, direto do arquivo MP4/MOV, sem carregar o vídeo inteiro.
   1) Lê só os cabeçalhos das "caixas" do arquivo e a caixa moov (o índice: onde está cada pedaço de áudio).
      Funciona com o índice no começo (faststart) ou no fim do arquivo, mesmo com arquivos de várias horas.
   2) Para um trecho [t0, t1], lê do disco só os pedaços de áudio desse trecho e decodifica:
      AAC com WebCodecs (AudioDecoder) e PCM (comum em MOV de câmera) convertendo os bytes direto.
   A memória usada depende só do tamanho do trecho pedido. */

const FOURCC = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf"]);
const PCM = new Set(["sowt", "twos", "lpcm", "in24", "in32", "fl32", "fl64", "raw ", "ipcm"]);

async function readDV(file, a, b){ return new DataView(await file.slice(a, b).arrayBuffer()); }

/* caixas de primeiro nível: só os cabeçalhos (pula o mdat, que é o vídeo em si) */
async function topLevel(file){
  const out = []; let off = 0;
  while (off + 8 <= file.size){
    const h = await readDV(file, off, Math.min(file.size, off + 16));
    let size = h.getUint32(0), hdr = 8; const type = FOURCC(h, 4);
    if (size === 1){ size = Number(h.getBigUint64(8)); hdr = 16; } else if (size === 0) size = file.size - off;
    if (size < 8) break;
    out.push({ type, off, size, hdr });
    off += size;
  }
  return out;
}
/* filhos de uma caixa dentro de um DataView */
function* boxes(dv, start, end){
  let p = start;
  while (p + 8 <= end){
    let size = dv.getUint32(p), hdr = 8; const type = FOURCC(dv, p + 4);
    if (size === 1){ size = Number(dv.getBigUint64(p + 8)); hdr = 16; } else if (size === 0) size = end - p;
    if (size < 8 || p + size > end) break;
    yield { type, start: p, body: p + hdr, end: p + size };
    p += size;
  }
}
function find(dv, start, end, path){
  let s = start, e = end, hit = null;
  for (const t of path){ hit = null; for (const b of boxes(dv, s, e)) if (b.type === t){ hit = b; break; } if (!hit) return null; s = hit.body; e = hit.end; }
  return hit;
}
function findDeep(dv, start, end, type){
  for (const b of boxes(dv, start, end)){ if (b.type === type) return b; if (CONTAINERS.has(b.type) || b.type === "wave"){ const r = findDeep(dv, b.body, b.end, type); if (r) return r; } }
  return null;
}
/* tamanho de descritor MPEG-4 (1 a 4 bytes) */
function descLen(dv, p){ let len = 0, i = 0, b; do { b = dv.getUint8(p + i); len = (len << 7) | (b & 0x7f); i++; } while (b & 0x80 && i < 4); return [len, i]; }
/* esds → AudioSpecificConfig (usado como "description" do AudioDecoder) */
function parseEsds(dv, box){
  let p = box.body + 4;                                   // versão + flags
  const end = box.end;
  while (p < end){
    const tag = dv.getUint8(p); const [len, n] = descLen(dv, p + 1); const body = p + 1 + n;
    if (tag === 0x03){ let q = body + 2; const flags = dv.getUint8(q); q++; if (flags & 0x80) q += 2; if (flags & 0x40){ q += 1 + dv.getUint8(q); } if (flags & 0x20) q += 2; p = q; continue; }
    if (tag === 0x04){ p = body + 13; continue; }
    if (tag === 0x05) return new Uint8Array(dv.buffer.slice(dv.byteOffset + body, dv.byteOffset + body + len));
    p = body + len;
  }
  return null;
}
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
function parseASC(asc){
  let bit = 0; const rd = n => { let v = 0; for (let i = 0; i < n; i++){ v = (v << 1) | ((asc[bit >> 3] >> (7 - (bit & 7))) & 1); bit++; } return v; };
  let aot = rd(5); if (aot === 31) aot = 32 + rd(6);
  const fi = rd(4); const rate = fi === 15 ? rd(24) : AAC_RATES[fi];
  const ch = rd(4);
  return { aot, rate, channels: ch || 2 };
}

/* Abre o áudio do arquivo. Devolve null se não for MP4/MOV ou se o formato de áudio não for suportado. */
export async function openMp4Audio(file){
  const top = await topLevel(file);
  const moovBox = top.find(b => b.type === "moov");
  if (!moovBox || !top.some(b => b.type === "ftyp" || b.type === "mdat" || b.type === "wide")) return null;
  const dv = await readDV(file, moovBox.off, moovBox.off + moovBox.size);
  const M = { body: moovBox.hdr, end: moovBox.size };
  const mvhd = find(dv, M.body, M.end, ["mvhd"]);
  const movieTS = mvhd ? (dv.getUint8(mvhd.body) === 1 ? dv.getUint32(mvhd.body + 20) : dv.getUint32(mvhd.body + 12)) : 1000;
  for (const trak of boxes(dv, M.body, M.end)){
    if (trak.type !== "trak") continue;
    const hdlr = find(dv, trak.body, trak.end, ["mdia", "hdlr"]);
    if (!hdlr || FOURCC(dv, hdlr.body + 8) !== "soun") continue;
    const mdhd = find(dv, trak.body, trak.end, ["mdia", "mdhd"]);
    const v1 = dv.getUint8(mdhd.body) === 1;
    const ts = v1 ? dv.getUint32(mdhd.body + 20) : dv.getUint32(mdhd.body + 12);
    // lista de edição: atraso inicial e ponto de início no áudio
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
    const fmt = entry.type, e = entry.start;
    const sdVer = dv.getUint16(e + 16);
    let channels = dv.getUint16(e + 24), bits = dv.getUint16(e + 26), rate = dv.getUint32(e + 32) / 65536, childStart = e + 36;
    let bytesPerFrame = 0, lpcmFlags = 0;
    if (sdVer === 1){ bytesPerFrame = dv.getUint32(e + 44); childStart = e + 52; }
    if (sdVer === 2){ rate = dv.getFloat64(e + 40); channels = dv.getUint32(e + 48); bits = dv.getUint32(e + 56); lpcmFlags = dv.getUint32(e + 60); bytesPerFrame = dv.getUint32(e + 64); childStart = e + 72; }
    // tabelas de amostras
    const stts = find(dv, stbl.body, stbl.end, ["stts"]), stsc = find(dv, stbl.body, stbl.end, ["stsc"]);
    const stsz = find(dv, stbl.body, stbl.end, ["stsz"]);
    const stco = find(dv, stbl.body, stbl.end, ["stco"]) || find(dv, stbl.body, stbl.end, ["co64"]);
    const is64 = stco.type === "co64";
    const nChunks = dv.getUint32(stco.body + 4);
    const chunkOff = new Float64Array(nChunks);
    for (let i = 0; i < nChunks; i++) chunkOff[i] = is64 ? Number(dv.getBigUint64(stco.body + 8 + i * 8)) : dv.getUint32(stco.body + 8 + i * 4);
    const scN = dv.getUint32(stsc.body + 4), sc = [];
    for (let i = 0; i < scN; i++){ const q = stsc.body + 8 + i * 12; sc.push([dv.getUint32(q), dv.getUint32(q + 4)]); }
    const spcOf = new Uint32Array(nChunks);
    for (let c = 0, j = 0; c < nChunks; c++){ while (j + 1 < sc.length && c + 1 >= sc[j + 1][0]) j++; spcOf[c] = sc[j][1]; }
    const fixedSize = dv.getUint32(stsz.body + 4), nSamples = dv.getUint32(stsz.body + 8);
    const base = { file, ts, delay, mediaStart, channels, rate };

    if (fmt === "mp4a"){
      const esds = findDeep(dv, childStart, entry.end, "esds"); if (!esds) return null;
      const asc = parseEsds(dv, esds); if (!asc) return null;
      const a = parseASC(asc);
      const sizes = new Uint32Array(nSamples), offs = new Float64Array(nSamples), dts = new Float64Array(nSamples + 1);
      for (let i = 0; i < nSamples; i++) sizes[i] = fixedSize || dv.getUint32(stsz.body + 12 + i * 4);
      for (let c = 0, i = 0; c < nChunks && i < nSamples; c++){ let o = chunkOff[c]; for (let k = 0; k < spcOf[c] && i < nSamples; k++, i++){ offs[i] = o; o += sizes[i]; } }
      const ttN = dv.getUint32(stts.body + 4); let t = 0, i = 0;
      for (let k = 0; k < ttN; k++){ const cnt = dv.getUint32(stts.body + 8 + k * 8), d = dv.getUint32(stts.body + 12 + k * 8); for (let j = 0; j < cnt && i < nSamples; j++){ dts[i++] = t; t += d; } }
      dts[nSamples] = t;
      return new AacSource({ ...base, asc, codec: "mp4a.40." + a.aot, channels: a.channels || channels, rate: a.rate || rate, sizes, offs, dts, n: nSamples, duration: delay + t / ts - mediaStart });
    }
    if (PCM.has(fmt)){
      // PCM: cada "amostra" da tabela é um quadro de áudio; trabalha por blocos (chunks), sem expandir milhões de entradas
      let bps = bits / 8, float = fmt === "fl32" || fmt === "fl64", be = fmt === "twos" || fmt === "in24" || fmt === "in32" || fmt === "fl32" || fmt === "fl64";
      if (fmt === "lpcm"){ float = !!(lpcmFlags & 1); be = !!(lpcmFlags & 2); }
      if (fmt === "sowt") be = false;
      if (findDeep(dv, childStart, entry.end, "enda")){ const en = findDeep(dv, childStart, entry.end, "enda"); be = dv.getUint16(en.body) === 0; }
      if (fmt === "in24") bps = 3; if (fmt === "in32" || fmt === "fl32") bps = 4; if (fmt === "fl64") bps = 8;
      const bpf = bytesPerFrame || channels * bps;
      const first = new Float64Array(nChunks + 1);
      for (let c = 0; c < nChunks; c++) first[c + 1] = first[c] + spcOf[c];
      return new PcmSource({ ...base, chunkOff, first, nChunks, bpf, bps, float, be, duration: delay + first[nChunks] / rate - mediaStart });
    }
    return null;                                          // outro formato: quem chamou usa o caminho antigo
  }
  return null;
}

/* busca binária: maior i com arr[i] <= v */
function floorIdx(arr, n, v){ let lo = 0, hi = n - 1; if (v < arr[0]) return 0; while (lo < hi){ const m = (lo + hi + 1) >> 1; if (arr[m] <= v) lo = m; else hi = m - 1; } return lo; }

class AacSource {
  constructor(o){ Object.assign(this, o); }
  static async supported(o){ try { return (await AudioDecoder.isConfigSupported({ codec: o.codec, sampleRate: o.rate, numberOfChannels: o.channels, description: o.asc })).supported; } catch (e) { return false; } }
  /* devolve { rate, channels, start, data: [Float32Array por canal] } com start = tempo do 1º valor */
  async decode(t0, t1){
    if (typeof AudioDecoder === "undefined") throw new Error("sem AudioDecoder");
    const toMedia = t => (t - this.delay + this.mediaStart) * this.ts;
    const i0 = Math.max(0, floorIdx(this.dts, this.n, toMedia(Math.max(0, t0))) - 2);
    const i1 = Math.min(this.n, floorIdx(this.dts, this.n, toMedia(t1)) + 2);
    const out = []; let err = null;
    const dec = new AudioDecoder({ output: ad => out.push(ad), error: e => { err = e; } });
    dec.configure({ codec: this.codec, sampleRate: this.rate, numberOfChannels: this.channels, description: this.asc });
    // lê do disco em blocos contíguos (os pedaços de um mesmo chunk ficam juntos no arquivo)
    let i = i0;
    while (i < i1){
      let j = i + 1; while (j < i1 && this.offs[j] === this.offs[j - 1] + this.sizes[j - 1] && this.offs[j] - this.offs[i] < 4e6) j++;
      const a = this.offs[i], buf = new Uint8Array(await this.file.slice(a, this.offs[j - 1] + this.sizes[j - 1]).arrayBuffer());
      for (let k = i; k < j; k++){
        const pt = this.dts[k] / this.ts - this.mediaStart + this.delay;
        dec.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(pt * 1e6), duration: Math.round((this.dts[k + 1] - this.dts[k]) / this.ts * 1e6), data: buf.subarray(this.offs[k] - a, this.offs[k] - a + this.sizes[k]) }));
      }
      i = j;
      if (dec.decodeQueueSize > 200) await new Promise(r => setTimeout(r, 0));
    }
    await dec.flush(); dec.close();
    if (err) throw err;
    if (!out.length) return { rate: this.rate, channels: this.channels, start: t0, data: Array.from({ length: this.channels }, () => new Float32Array(0)) };
    const rate = out[0].sampleRate, ch = out[0].numberOfChannels;
    const len = Math.max(1, Math.ceil((t1 - t0) * rate));
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    for (const ad of out){
      const at = Math.round((ad.timestamp / 1e6 - t0) * rate), n = ad.numberOfFrames;
      const tmp = new Float32Array(n);
      for (let c = 0; c < ch; c++){
        ad.copyTo(tmp, { planeIndex: c, format: "f32-planar" });
        const s = Math.max(0, -at), e = Math.min(n, len - at);
        if (e > s) data[c].set(tmp.subarray(s, e), at + s);
      }
      ad.close();
    }
    return { rate, channels: ch, start: t0, data };
  }
}

class PcmSource {
  constructor(o){ Object.assign(this, o); }
  async decode(t0, t1){
    const f0 = Math.max(0, Math.floor((Math.max(0, t0) - this.delay + this.mediaStart) * this.rate));
    const f1 = Math.min(this.first[this.nChunks], Math.ceil((t1 - this.delay + this.mediaStart) * this.rate));
    const len = Math.max(1, Math.ceil((t1 - t0) * this.rate)), ch = this.channels;
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    let c = floorIdx(this.first, this.nChunks, f0);
    for (; c < this.nChunks && this.first[c] < f1; c++){
      const a = Math.max(f0, this.first[c]), b = Math.min(f1, this.first[c + 1]); if (b <= a) continue;
      const byte0 = this.chunkOff[c] + (a - this.first[c]) * this.bpf;
      const dv = new DataView(await this.file.slice(byte0, byte0 + (b - a) * this.bpf).arrayBuffer());
      const le = !this.be, bps = this.bps;
      for (let f = 0; f < b - a; f++){
        const at = Math.round(((a + f) / this.rate + this.delay - this.mediaStart - t0) * this.rate); if (at < 0 || at >= len) continue;
        for (let k = 0; k < ch; k++){
          const p = f * this.bpf + k * bps; let v;
          if (this.float) v = bps === 8 ? dv.getFloat64(p, le) : dv.getFloat32(p, le);
          else if (bps === 2) v = dv.getInt16(p, le) / 32768;
          else if (bps === 3){ const b0 = dv.getUint8(p), b1 = dv.getUint8(p + 1), b2 = dv.getUint8(p + 2); let x = le ? (b2 << 16) | (b1 << 8) | b0 : (b0 << 16) | (b1 << 8) | b2; if (x & 0x800000) x -= 0x1000000; v = x / 8388608; }
          else if (bps === 4) v = dv.getInt32(p, le) / 2147483648;
          else v = (dv.getUint8(p) - 128) / 128;
          data[k][at] = v;
        }
      }
    }
    return { rate: this.rate, channels: ch, start: t0, data };
  }
}
export { AacSource, topLevel, boxes, find, findDeep, readDV, FOURCC };
