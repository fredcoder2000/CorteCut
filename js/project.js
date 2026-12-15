/* Projetos: salvar e abrir um pacote .zip com tudo o que foi editado.
   Dentro do pacote:
     project.json        cortes, sobreposições, trilha, legendas, estilos, lista de cortes e transcrições
     media/…             imagens, vídeos sobrepostos e trilha
     source/…            o vídeo original (opcional: costuma ser grande)
   O .zip é "sem compressão" (vídeo e imagem já são comprimidos), então salvar é rápido e os arquivos
   são lidos direto do pacote, sem copiar para a memória. */

export const FORMAT = "gerador-cortes-projeto";
export const VERSION = 1;

/* ---------- CRC32 (exigido pelo formato zip) ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++){ let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
async function crc32Blob(blob, onBytes){
  let c = 0xFFFFFFFF; const CH = 8 << 20;
  for (let off = 0; off < blob.size; off += CH){
    const u8 = new Uint8Array(await blob.slice(off, off + CH).arrayBuffer());
    for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
    onBytes?.(u8.length);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ---------- escrita ---------- */
const enc = new TextEncoder();
function dosTime(d){ return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; }
/* files: [{ name, blob }] → Blob do .zip. onProgress(fração) acompanha o cálculo dos CRCs. */
export async function buildZip(files, onProgress = () => {}){
  const total = files.reduce((a, f) => a + f.blob.size, 0) || 1;
  if (total > 0xFFFFFFFF - 1e6) throw new Error("O projeto passa de 4 GB: salve sem o vídeo original.");
  let done = 0; const parts = [], central = []; let offset = 0;
  const { time, date } = dosTime(new Date());
  for (const f of files){
    const name = enc.encode(f.name), size = f.blob.size;
    const crc = await crc32Blob(f.blob, n => { done += n; onProgress(done / total); });
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, f.blob);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + size;
  }
  const cdSize = central.reduce((a, p) => a + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

/* ---------- leitura (só pacotes sem compressão, como os que este app gera) ---------- */
export async function readZip(blob){
  const tail = new DataView(await blob.slice(Math.max(0, blob.size - 65558)).arrayBuffer());
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50){ e = i; break; }
  if (e < 0) throw new Error("Esse arquivo não é um projeto do Gerador de Cortes.");
  const count = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder(), out = new Map();
  let p = 0;
  for (let i = 0; i < count; i++){
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = cd.getUint16(p + 10, true), size = cd.getUint32(p + 20, true);
    const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true), lo = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    p += 46 + nl + xl + cl;
    if (method !== 0) throw new Error(`"${name}" está comprimido: abra só projetos salvos pelo Gerador de Cortes.`);
    const lh = new DataView(await blob.slice(lo, lo + 30).arrayBuffer());
    const start = lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    out.set(name, blob.slice(start, start + size));
  }
  return out;
}

export const safeName = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "arquivo";
