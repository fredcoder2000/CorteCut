/* QuickTime Animation (qtrle) com canal alfa — copiado do Gerador de Lettering (script.js).
   Usado na exportação para o Premiere: cada lettering vira um .mov transparente. */

export function encodeQtrle(rgba, W, H){
  const out = new Uint8Array(6 + H*(1 + 2 + Math.ceil(W/127)*(1+127*4)) + 1); let o=6;
  out[4]=0; out[5]=0; // header: atualiza todas as linhas
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, W*H);
  for (let y=0;y<H;y++){
    out[o++] = 1; // skip = 0 pixels
    const row = y*W; let x=0;
    while (x<W){
      let run=1; const v=u32[row+x];
      while (x+run<W && run<127 && u32[row+x+run]===v) run++;
      if (run>=2){ out[o++] = (256-run)&255; const p=(row+x)*4; out[o++]=rgba[p+3]; out[o++]=rgba[p]; out[o++]=rgba[p+1]; out[o++]=rgba[p+2]; x+=run; continue; }
      // literal: até a próxima repetição
      let n=1; while (x+n<W && n<127 && !(x+n+1<W && u32[row+x+n]===u32[row+x+n+1])) n++;
      out[o++]=n; for (let j=0;j<n;j++){ const p=(row+x+j)*4; out[o++]=rgba[p+3]; out[o++]=rgba[p]; out[o++]=rgba[p+1]; out[o++]=rgba[p+2]; }
      x+=n;
    }
    out[o++] = 255; // -1: fim da linha
  }
  out[o++] = 0; // fim do quadro
  new DataView(out.buffer).setUint32(0, o);
  return out.slice(0,o);
}
// Muxer QuickTime mínimo
function box(type, ...parts){ let len=8; for (const p of parts) len+=p.length; const b=new Uint8Array(len); const dv=new DataView(b.buffer);
  dv.setUint32(0,len); for (let i=0;i<4;i++) b[4+i]=type.charCodeAt(i); let o=8; for (const p of parts){ b.set(p,o); o+=p.length; } return b; }
function bytes(spec){ // [["u32",v],["u16",v],["u8",v],["str",s],["raw",Uint8Array]]
  let len=0; for (const [t,v] of spec) len += t==="u32"?4:t==="u16"?2:t==="u8"?1:t==="i16"?2:t==="str"?v.length:v.length;
  const b=new Uint8Array(len), dv=new DataView(b.buffer); let o=0;
  for (const [t,v] of spec){ if(t==="u32"){dv.setUint32(o,v>>>0);o+=4;} else if(t==="u16"){dv.setUint16(o,v);o+=2;} else if(t==="i16"){dv.setInt16(o,v);o+=2;} else if(t==="u8"){b[o++]=v;}
    else if(t==="str"){ for(let i=0;i<v.length;i++) b[o++]=v.charCodeAt(i); } else { b.set(v,o); o+=v.length; } }
  return b; }
const MATRIX = bytes([["u32",0x10000],["u32",0],["u32",0],["u32",0],["u32",0x10000],["u32",0],["u32",0],["u32",0],["u32",0x40000000]]);
export function buildMov(frames, W, H, fps){
  const ts = 30000, delta = Math.round(ts/fps), n = frames.length, dur = n*delta;
  const ftyp = box("ftyp", bytes([["str","qt  "],["u32",0x200],["str","qt  "]]));
  let mdatLen = 8; for (const f of frames) mdatLen += f.length;
  const big = mdatLen > 0xFFFFFFFF;
  const mdatHdr = big ? bytes([["u32",1],["str","mdat"],["u32",Math.floor((mdatLen+8)/2**32)],["u32",(mdatLen+8)>>>0]]) : bytes([["u32",mdatLen],["str","mdat"]]);
  const offs=[]; let off = ftyp.length + mdatHdr.length; for (const f of frames){ offs.push(off); off+=f.length; }
  const mvhd = box("mvhd", bytes([["u32",0],["u32",0],["u32",0],["u32",ts],["u32",dur],["u32",0x10000],["u16",0x100],["raw",new Uint8Array(10)],["raw",MATRIX],["raw",new Uint8Array(24)],["u32",2]]));
  const tkhd = box("tkhd", bytes([["u32",0x0000000F],["u32",0],["u32",0],["u32",1],["u32",0],["u32",dur],["raw",new Uint8Array(8)],["u16",0],["u16",0],["u16",0],["u16",0],["raw",MATRIX],["u32",W*65536],["u32",H*65536]]));
  const mdhd = box("mdhd", bytes([["u32",0],["u32",0],["u32",0],["u32",ts],["u32",dur],["u16",0],["u16",0]]));
  const name = "VideoHandler";
  const hdlr = box("hdlr", bytes([["u32",0],["str","mhlr"],["str","vide"],["str","appl"],["u32",0],["u32",0],["u8",name.length],["str",name]]));
  const vmhd = box("vmhd", bytes([["u32",1],["u16",0x40],["u16",0x8000],["u16",0x8000],["u16",0x8000]]));
  const dname = "DataHandler";
  const dhdlr = box("hdlr", bytes([["u32",0],["str","dhlr"],["str","alis"],["str","appl"],["u32",0],["u32",0],["u8",dname.length],["str",dname]]));
  const dref = box("dref", bytes([["u32",0],["u32",1]]), box("alis", bytes([["u32",1]])));
  const dinf = box("dinf", dref);
  const cname = "Animation"; const cn = new Uint8Array(32); cn[0]=cname.length; for (let i=0;i<cname.length;i++) cn[1+i]=cname.charCodeAt(i);
  const entry = box("rle ", bytes([["raw",new Uint8Array(6)],["u16",1],["u16",0],["u16",0],["str","appl"],["u32",0],["u32",1024],["u16",W],["u16",H],["u32",72*65536],["u32",72*65536],["u32",0],["u16",1],["raw",cn],["u16",32],["i16",-1]]));
  const stsd = box("stsd", bytes([["u32",0],["u32",1]]), entry);
  const stts = box("stts", bytes([["u32",0],["u32",1],["u32",n],["u32",delta]]));
  const stsc = box("stsc", bytes([["u32",0],["u32",1],["u32",1],["u32",1],["u32",1]]));
  const szs = new Uint8Array(12 + 4*n); const sdv = new DataView(szs.buffer); sdv.setUint32(4,0); sdv.setUint32(8,n); frames.forEach((f,i)=>sdv.setUint32(12+4*i,f.length));
  const stsz = box("stsz", szs);
  const use64 = off > 0xFFFFFFFF;
  const co = new Uint8Array(8 + (use64?8:4)*n); const cdv=new DataView(co.buffer); cdv.setUint32(4,n);
  offs.forEach((v,i)=>{ if(use64){ cdv.setUint32(8+8*i, Math.floor(v/2**32)); cdv.setUint32(12+8*i, v>>>0);} else cdv.setUint32(8+4*i, v); });
  const stco = box(use64?"co64":"stco", co);
  const stbl = box("stbl", stsd, stts, stsc, stsz, stco);
  const minf = box("minf", vmhd, dhdlr, dinf, stbl);
  const mdia = box("mdia", mdhd, hdlr, minf);
  const trak = box("trak", tkhd, mdia);
  const moov = box("moov", mvhd, trak);
  return new Blob([ftyp, mdatHdr, ...frames, moov], {type:"video/quicktime"});
}
// ZIP sem compressão (PNG já é comprimido)
