/* Motor do lettering — copiado do Gerador de Lettering (github.com/rafaelrriva/GeradorLettering, script.js).
   É o mesmo layout e a mesma animação, só que empacotado para desenhar POR CIMA do vídeo:
   - createLettering(estado) devolve { layout(W,H), render(ctx,W,H,t,L), requestFonts() };
   - render() não limpa o canvas (no original havia ctx.clearRect, porque o lettering era exportado com alfa).
   Se o visual mudar no Gerador de Lettering, copie de novo as funções de layout/render para cá. */

export const DEFAULTS = {
  /* ===== TEXTO ===== */
  title:"Dra. Natália Nunes",            // Nome exibido em destaque (1ª linha). Também vira o nome do arquivo, sem "Dr./Dra."
  desc:"Médica oncologista Américas oncologia\ne Hospital Universitário dos Servidores do\nEstado - Unirio.", // Descrição; "\n" = quebra manual de linha
  font:"Montserrat",                     // Fonte da identidade visual (regra do projeto: sempre Montserrat)
  autoCase:true,                         // Formatar automático: Nome Em Título (partículas "da/de/do/dos/das/e" ficam minúsculas)
  descCase:false,                        // Formatar Descrição: formato frase. Desligado por padrão porque apaga siglas e nomes próprios (SP, Unirio)

  /* ===== NOME (t = title) =====
     Valores medidos quadro a quadro no .mov de referência (1920x1080) e depois ajustados pelo usuário. */
  tSize:85,                              // tamanho em px (referência era 80; usuário aumentou para 85)
  tWeight:700,                           // Bold, como no vídeo original
  tLH:80,                                // entrelinha, só usada se o nome quebrar em mais de uma linha
  tTrack:0.2,                            // espaçamento extra entre letras (px), compensa diferença de kerning AE x navegador
  tColor:"#1b1b1b",                      // quase preto, medido no vídeo

  /* ===== DESCRIÇÃO (d = description) ===== */
  dSize:46, dWeight:500,                 // Medium 46px: largura das linhas bateu com o vídeo nesse peso/tamanho
  dLH:56,                                // distância entre linhas (baseline a baseline), medida no vídeo
  dTrack:0.5,                            // leve espaçamento extra, o vídeo tinha linhas ~1% mais largas
  dColor:"#4e4e4e",                      // cinza médio, medido no vídeo
  gap:62,                                // baseline do texto anterior (nome ou CRM) até a 1ª baseline da descrição
  align:"left",                          // alinhamento do bloco de texto dentro da caixa

  /* ===== CRM (c = crm) =====
     Sempre exibido como "CRM-UF: NÚMERO" (ver crmText). Fica entre nome e descrição por pedido do usuário. */
  crmShow:true,                          // botão Ocultar/Mostrar CRM; oculto, a caixa se reajusta sem o espaço dele
  crmUF:"RJ", crmNum:"123456",           // estado (lista das 27 UFs) e número; colar o CRM preenche os dois sozinho
  rqes:[{esp:"", num:""}],               // lista de RQEs (opcional). Cada um tem especialidade + número; botão "+ Adicionar RQE" cria mais.
                                         // 1 RQE sem especialidade → mesma linha do CRM: "CRM-UF: 123 | RQE: 3545"
                                         // com especialidade ou mais de um → uma linha por RQE abaixo do CRM: "Cardiologia – RQE 12345"
  crmPos:"above",                        // "above" = acima da descrição | "below" = abaixo | "side" = na mesma linha do nome
  cSize:50, cWeight:700,                 // valores definidos pelo usuário
  cColor:"#563f99",                      // cor primária da marca (troca junto com o botão de Identidade)
  cTrack:1,                              // espaçamento entre letras, valor do usuário
  cGap:70,                               // baseline do nome até a baseline do CRM
  cSide:28,                              // distância do fim do nome até o CRM, só no modo "side"
  cStart:0.42, cSpread:0.2, cDx:12,      // animação: começa depois do nome, digita rápido (texto curto) e desliza 12px

  /* ===== CÍRCULOS =====
     Arco de bolinhas inspirado no símbolo da TribeMD. Ficam no canto inferior esquerdo, fora da caixa,
     num arco concêntrico à quina arredondada para parecer "orbitar" a caixa. */
  dotsOn:true,
  dotsStyle:"dots",                      // "dots" = arco de bolinhas | "ring" = um círculo só, contorno de linha contínua
  ringSize:150,                          // diâmetro do círculo de contorno (px)
  ringWidth:6,                           // espessura da linha do contorno (px)
  ringDur:0.7,                           // tempo para a linha "desenhar" a volta completa (s)
  dotsAnchor:"box",                      // "box" = canto da caixa | "screen" = canto da tela (usa a margem)
  dotsCount:8,                           // mesma quantidade aproximada do símbolo da marca
  dotsMax:30, dotsMin:8,                 // diâmetros: o 1º é o maior e vão diminuindo, como no logo
  dotsR:74,                              // raio do arco medido a partir do centro da curva da quina
  dotsA0:225, dotsA1:45,                 // ângulos (graus): 180 = esquerda, 90 = embaixo, 0 = direita. 225→45 contorna a quina por fora
  dotsOffX:0, dotsOffY:0,                // ajuste fino de posição
  dotsC1:"#563f99", dotsC2:"#7f7f7f",    // degradê da 1ª à última bolinha (definido pela marca escolhida)
  dotsStart:0.25,                        // começa quando a caixa já está ~90% aberta
  dotsStagger:0.05,                      // intervalo entre uma bolinha e a próxima (efeito "pipoca")
  dotsDur:0.35,                          // duração do "pop" de cada bolinha (escala com leve overshoot)

  /* ===== CAIXA ===== */
  boxColor:"#ececec",                    // cinza claro medido no vídeo
  boxAlpha:100,                          // opacidade da caixa (%)
  autoW:true,                            // largura automática: a caixa abraça o texto (pedido do usuário)
  boxW:1210,                             // largura fixa do vídeo original, usada só quando autoW = false
  maxW:1500,                             // no modo automático, a partir daqui o texto quebra linha
  padX:62,                               // respiro lateral (medido no vídeo)
  padTop:60,                             // topo da caixa até o topo das maiúsculas do nome (medido no vídeo)
  padBot:64,                             // última baseline até a base da caixa; reduzido para equilibrar com o topo
  radius:28,                             // arredondamento das quinas (o vídeo usava ~12; usuário pediu mais arredondado)

  /* ===== POSIÇÃO ===== */
  pos:"center",                          // centro da tela, como no vídeo; também há terço inferior esq./centro/dir.
  offX:0, offY:-15,                      // o vídeo tinha a caixa 15px acima do centro exato
  margin:96,                             // distância da borda nos modos de terço inferior (zona segura de TV ~5%)
  scale:100,                             // escala geral; tudo é calculado em 1080p e multiplicado proporcionalmente

  /* ===== ANIMAÇÃO (em segundos) ===== */
  dur:2,                                 // duração total do vídeo de referência (60 quadros a 30fps)
  origin:"center",                       // a caixa abre do centro para os lados, como no vídeo
  boxStart:0, boxDur:0.37,               // a caixa abre em 11 quadros
  tStart:0.22, tSpread:0.43,             // nome: começa no quadro ~7; "spread" = tempo entre a 1ª e a última letra começar
  dStart:0.31, dSpread:0.48,             // descrição: começa logo depois do nome e digita mais rápido (texto maior no mesmo tempo)
  charDur:0.45,                          // quanto cada letra leva para aparecer por completo (fade + deslize)
  tDx:26, dDx:12,                        // distância que cada letra desliza da direita até o lugar (medido: 26px no nome)
  ease:"0.35, 0, 0, 1",                  // curva ajustada matematicamente à abertura da caixa do vídeo (cubic-bezier)
  exitOn:false, exitDur:0.6,             // saída opcional: o texto some e a caixa fecha no fim

  /* ===== EXPORTAÇÃO E ESTADO ===== */
  res:"1920x1080", fps:30,               // igual ao vídeo de referência
  fitAuto:true,                          // reposiciona/redimensiona o lettering conforme a resolução (ver layout())
  fname:"",                              // vazio = usa o nome da pessoa
  brand:"tribemd"                        // identidade selecionada no topo
};
/* PALETAS RÁPIDAS (seção Cores): alteram só caixa, nome e descrição.
   Não mexem no CRM nem nos círculos para não brigar com a cor da marca escolhida na barra Identidade. */
export const PRESETS = [
  {name:"Cinza claro", v:{boxColor:"#ececec", tColor:"#1b1b1b", dColor:"#4e4e4e"}},
  {name:"Branco", v:{boxColor:"#ffffff", tColor:"#1b1b1b", dColor:"#4e4e4e"}},
  {name:"Escuro", v:{boxColor:"#2a2a2a", tColor:"#f3f3f3", dColor:"#d0d0d0"}}
];
/* IDENTIDADES: cores tiradas direto das logos do projeto (pixel mais frequente de cada logo).
   cColor = cor do CRM | dotsC1 = 1º círculo (maior) | dotsC2 = último círculo (menor).
   Bipp usa só tons de amarelo nos círculos: o degradê azul-petróleo → amarelo passava por um verde-oliva "sujo". */
export const BRANDS = [
  {id:"tribemd", name:"TribeMD",          v:{cColor:"#563f99", dotsC1:"#563f99", dotsC2:"#7f7f7f"}},
  {id:"oncobr",  name:"Oncologia Brasil", v:{cColor:"#144c6f", dotsC1:"#144c6f", dotsC2:"#69c3c4"}},
  {id:"hemo",    name:"Hemomeeting",      v:{cColor:"#dc2828", dotsC1:"#dc2828", dotsC2:"#f58b88"}},
  {id:"bipp",    name:"Bipp",             v:{cColor:"#034554", dotsC1:"#fbb500", dotsC2:"#fdd978"}},
];
export const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

/* Cria um lettering a partir de um estado (qualquer chave ausente vem de DEFAULTS). */
export function createLettering(state){
const S = {...DEFAULTS, ...state};
const fmtRQE = v => String(v||"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");
/* RQEs preenchidos (ignora linhas sem número). */
const rqeList = () => (Array.isArray(S.rqes) ? S.rqes : []).map(r => ({ esp: String(r.esp||"").trim(), num: fmtRQE(r.num) })).filter(r => r.num);
/* Bloco do CRM:
   - só CRM: "CRM-UF: NÚMERO"
   - CRM + 1 RQE sem especialidade: "CRM-UF: NÚMERO | RQE: 3545" (uma linha, como antes)
   - com especialidade ou vários RQEs: CRM na 1ª linha e cada RQE numa linha própria:
       CRM-SP: 00000
       Cardiologia – RQE 12345
       Ecocardiografia – RQE 67890
   As linhas são separadas por "\n" e o layout desenha cada uma com o estilo do CRM. */
const crmText = () => {
  if (!S.crmShow) return "";
  const num = String(S.crmNum).trim().replace(/^crm[\s-]*[a-z]{0,2}[:\s]*/i,"").toLocaleUpperCase("pt-BR");
  const crm = num ? `CRM${S.crmUF ? "-" + S.crmUF : ""}: ${num}` : "";   // sem UF informada: só "CRM: número"
  const rq = rqeList();
  if (rq.length === 1 && !rq[0].esp) return [crm, `RQE: ${rq[0].num}`].filter(Boolean).join(" | ");
  const linhas = rq.map(r => r.esp ? `${r.esp} – RQE ${r.num}` : `RQE: ${r.num}`);
  return [crm, ...linhas].filter(Boolean).join("\n");
};
/* formatação automática: nome em Título, descrição em frase */
/* Partículas de nomes em português que ficam minúsculas no formato Título ("Maria da Silva"). */
const PARTICLES = new Set("da de do das dos e di du del della van von".split(" "));
/* Nome em Título: tudo minúsculo, depois maiúscula no início de cada palavra (e depois de hífen/apóstrofo). */
function titleCase(s){ return String(s).toLocaleLowerCase("pt-BR").replace(/\S+/g, (w, i) => {
  if (i>0 && PARTICLES.has(w)) return w;
  return w.replace(/(^|[-'’])(\p{L})/gu, (m,a,b) => a + b.toLocaleUpperCase("pt-BR")); }); }
/* Descrição em frase: maiúscula só no começo do texto e depois de . ! ?
   Quebras de linha manuais NÃO viram maiúscula (no vídeo, a 2ª linha começa com "e Hospital…"). */
function sentenceCase(s){ return String(s).toLocaleLowerCase("pt-BR").replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (m,a,b) => a + b.toLocaleUpperCase("pt-BR")); }
/* A formatação é aplicada só na hora de desenhar: o texto digitado no campo nunca é alterado. */
const fmtTitle = () => S.autoCase ? titleCase(S.title) : S.title;
const fmtDesc  = () => S.descCase ? sentenceCase(S.desc) : S.desc;
function bezier(x1,y1,x2,y2){
  return x => { if (x<=0) return 0; if (x>=1) return 1;
    let lo=0, hi=1, t=x;
    for (let i=0;i<30;i++){ t=(lo+hi)/2; const bx=3*(1-t)*(1-t)*t*x1+3*(1-t)*t*t*x2+t*t*t; if (bx<x) lo=t; else hi=t; }
    return 3*(1-t)*(1-t)*t*y1+3*(1-t)*t*t*y2+t*t*t; };
}
function parseEase(s){ const n=String(s).split(/[ ,]+/).map(parseFloat).filter(Number.isFinite);
  return n.length===4 ? bezier(...n) : bezier(0.35,0,0,1); }
let EASE = parseEase(S.ease);
const clamp01 = v => v<0?0:v>1?1:v;
const easeOutQuad = v => 1-(1-v)*(1-v);
function fontStr(w, size){ return `${w} ${size}px "${S.font}", "Montserrat", sans-serif`; }
async function requestFonts(){
  try { await Promise.all([document.fonts.load(fontStr(S.tWeight,40), S.title||"A"), document.fonts.load(fontStr(S.dWeight,40), S.desc||"a"), document.fonts.load(fontStr(S.cWeight,40), crmText()||"CRM")]); } catch(e){}
}
const measureCtx = document.createElement("canvas").getContext("2d");
function textW(ctx, s, track){ return ctx.measureText(s).width + track*Math.max(0, [...s].length-1); }
/* Quebra de linha: respeita os Enter digitados e quebra por palavra quando passa da largura máxima. */
function wrap(ctx, text, maxW, track){
  const out=[];
  for (const para of String(text).split("\n")){
    const words = para.split(/ +/); let line="";
    if (!para.trim()){ out.push(""); continue; }
    for (const w of words){ const test = line ? line+" "+w : w;
      if (line && textW(ctx,test,track) > maxW){ out.push(line); line=w; } else line=test; }
    out.push(line);
  }
  while (out.length && out[out.length-1]==="") out.pop();
  return out;
}
/* ENCAIXE POR RESOLUÇÃO
   layout() decide a escala (k) e a posição de acordo com o formato escolhido; layoutAt() monta o lettering.
   - Paisagem (1080p/4K): centralizado no quadro; só encolhe se não couber.
   - Vertical 9:16: escala para ocupar a largura entre as margens laterais, apoiado embaixo com folga maior
     (a interface do Reels/Stories cobre a base da tela).
   - Feed 4:5: igual ao vertical, alinhado à esquerda, com folga menor na base.
   - Quadrado: escala pela largura do quadro, apoiado embaixo.
   Em todos: a caixa (e o arco de círculos) nunca sai do quadro; se não couber, tudo é reduzido junto. */
function formatOf(W, H){ if (!S.fitAuto) return "free"; if (W > H) return "land"; if (W === H) return "square"; return (H/W > 1.5) ? "vertical" : "feed"; }
// quanto o arco de círculos passa para fora da caixa (à esquerda e embaixo), em px de 1080p
function dotsOut(){ if (!(S.dotsOn && S.dotsAnchor==="box")) return 0; return S.dotsStyle==="ring" ? (S.ringSize + S.ringWidth)/2 : Math.max(0, S.dotsR + S.dotsMax/2 - S.radius); }
function layout(W, H){
  const fmt = formatOf(W, H), base = S.scale/100, safe = 0.04*Math.min(W,H), dOut = dotsOut();
  let k = (Math.min(W,H)/1080) * base;
  if (fmt === "free" || fmt === "land"){
    // 1080p/4K com ajuste ligado: caixa exatamente no centro do quadro (Posição/Ajuste X-Y valem só com o ajuste desligado)
    const place = fmt === "land" ? (bw, bh) => [(W - bw)/2, (H - bh)/2] : null;
    const L0 = layoutAt(W, H, k, place, null, safe);
    const f = Math.min(1, (W - 2*safe) / (L0.box.w + dOut*k), (H - 2*safe) / (L0.box.h + dOut*k));
    return f < 1 ? layoutAt(W, H, k*f, place, null, safe) : L0;
  }
  const side = 0.06*W;                                                    // folga das "paredes" laterais
  const bottom = fmt === "vertical" ? 0.13*H : 0.06*H;                    // folga da base do vídeo
  const L0 = layoutAt(W, H, k / base, null, null, safe);  // mede no tamanho 100%
  k /= base;
  let f = (W - 2*side) / (L0.box.w + dOut*k);                             // ocupar a largura entre as paredes
  f = Math.min(f, (H*0.6) / (L0.box.h + dOut*k));                         // sem passar de 60% da altura
  // slider "Tamanho": aqui 100% = encostar nas paredes. Abaixo disso o lettering encolhe;
  // acima de 100% não cresce mais, porque já sairia pelas laterais.
  k *= f * Math.min(1, base);
  const align = fmt === "feed" ? "left" : null;
  return layoutAt(W, H, k, (bw, bh) => {
    const x = fmt === "feed" ? side + dOut*k : (W - bw + dOut*k)/2;          // feed: à esquerda | vertical/quadrado: centralizado
    return [Math.max(side + dOut*k, x), H - bottom - bh - dOut*k];
  }, align, safe);
}
function layoutAt(W, H, k, placeFn, alignOverride, safe){
  const ctx = measureCtx;
  const tSize=S.tSize*k, dSize=S.dSize*k, tTr=S.tTrack*k, dTr=S.dTrack*k, padX=S.padX*k;
  const TT = fmtTitle(), DD = fmtDesc(); const hasT = TT.trim().length>0, hasD = DD.trim().length>0, crmTxt = crmText(), hasC = crmTxt.length>0;
  const cSize=S.cSize*k, cTr=S.cTrack*k, side = hasC && hasT && S.crmPos==="side";
  let wrapW = S.autoW ? S.maxW*k : S.boxW*k - 2*padX;
  ctx.font = fontStr(S.tWeight, tSize); const tLines = hasT ? wrap(ctx, TT, wrapW, tTr) : [];
  const tWidths = tLines.map(l => textW(ctx,l,tTr));
  ctx.font = fontStr(S.dWeight, dSize); const dLines = hasD ? wrap(ctx, DD, wrapW, dTr) : [];
  const dWidths = dLines.map(l => textW(ctx,l,dTr));
  ctx.font = fontStr(S.cWeight, cSize); const cLines = hasC ? (side ? [crmTxt.split("\n").join(" | ")] : wrap(ctx, crmTxt, wrapW, cTr)) : [];
  const cWidths = cLines.map(l => textW(ctx,l,cTr));
  const tW2 = tWidths.slice(); if (side) tW2[tW2.length-1] += S.cSide*k + cWidths[0];
  const contentW = Math.max(0, ...tW2, ...dWidths, ...(side?[]:cWidths));
  const boxW = S.autoW ? contentW + 2*padX : S.boxW*k;
  const innerW = boxW - 2*padX;
  const capT = 0.7*tSize, capD = 0.7*dSize;
  // vertical: baselines relative to box top
  let y = S.padTop*k, baselines=[];
  if (hasT){ y += capT; tLines.forEach((_,i)=>{ baselines.push(["t",i,y]); if (i<tLines.length-1) y+=S.tLH*k; }); }
  const tLastBase = y; const above = hasC && !side && S.crmPos==="above";
  if (above){ y += hasT ? S.cGap*k : 0.7*cSize; cLines.forEach((_,i)=>{ baselines.push(["c",i,y]); if (i<cLines.length-1) y+=S.cSize*1.25*k; }); }
  if (hasD){ y += (hasT||above) ? S.gap*k : capD; dLines.forEach((_,i)=>{ baselines.push(["d",i,y]); if (i<dLines.length-1) y+=S.dLH*k; }); }
  if (hasC && !side && !above){ y += (hasT||hasD) ? S.cGap*k : 0.7*cSize; cLines.forEach((_,i)=>{ baselines.push(["c",i,y]); if (i<cLines.length-1) y+=S.cSize*1.25*k; }); }
  const boxH = y + S.padBot*k;
  // position
  const m = S.margin*k; let bx, by;
  if (placeFn) [bx, by] = placeFn(boxW, boxH); else {
  switch (S.pos){
    case "lowerLeft":  bx = m; by = H - m - boxH; break;
    case "lowerRight": bx = W - m - boxW; by = H - m - boxH; break;
    case "lowerCenter":bx = (W-boxW)/2; by = H - m - boxH; break;
    default:           bx = (W-boxW)/2; by = (H-boxH)/2;
  }
  bx += S.offX*k; by += S.offY*k; }
  // nunca deixar a caixa (nem o arco de círculos) sair do quadro
  const dO = dotsOut()*k;
  bx = Math.min(Math.max(bx, safe + dO), W - safe - boxW);
  by = Math.min(Math.max(by, safe), H - safe - boxH - dO);
  const ALIGN = alignOverride || S.align;
  // characters
  const chars = { t:[], d:[], c:[] };
  const G = { t:[tLines,tW2,tTr,fontStr(S.tWeight,tSize)], d:[dLines,dWidths,dTr,fontStr(S.dWeight,dSize)], c:[cLines,cWidths,cTr,fontStr(S.cWeight,cSize)] };
  const place = (g, line, lx, yb) => { const [, , tr, font] = G[g]; ctx.font = font; let prefix="";
    [...line].forEach((ch,j)=>{ const x = lx + ctx.measureText(prefix).width + tr*j; prefix+=ch; if (ch.trim()) chars[g].push({ch, x, y: yb}); }); };
  for (const [g,i,base] of baselines){
    const [lines, widths] = G[g]; const lw = widths[i];
    let lx = bx + padX; if (ALIGN==="center") lx = bx + padX + (innerW-lw)/2; else if (ALIGN==="right") lx = bx + boxW - padX - lw;
    place(g, lines[i], lx, by+base);
    if (side && g==="t" && i===tLines.length-1) place("c", cLines[0], lx + tWidths[i] + S.cSide*k, by+tLastBase);
  }
  return {k, box:{x:bx,y:by,w:boxW,h:boxH}, chars, tFont:G.t[3], dFont:G.d[3], cFont:G.c[3]};
}

/* RENDER: desenha o quadro do instante t. Não guarda estado entre quadros, então qualquer quadro pode ser
   gerado em qualquer ordem — o preview, o PNG avulso e a exportação usam exatamente esta função.
   Ordem: círculos (fora da caixa) → caixa abrindo → texto recortado pela caixa (não vaza enquanto ela abre).
   Cada letra: começa em início + spread × (posição/total), faz fade-in e desliza dx px da direita para o lugar. */
/* ---------------- render (pure function of time) ---------------- */
function roundRect(ctx,x,y,w,h,r){ r=Math.max(0,Math.min(r,w/2,h/2)); ctx.beginPath();
  ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }
function renderFrame(ctx, W, H, t, L){
  const {box,k} = L;
  let open = EASE(clamp01((t - S.boxStart)/S.boxDur));
  let textMul = 1, boxFade = 1;
  if (S.exitOn){ const te = t - (S.dur - S.exitDur);
    if (te > 0){ textMul = 1 - easeOutQuad(clamp01(te/(S.exitDur*0.45)));
      const pc = EASE(clamp01((te - S.exitDur*0.35)/(S.exitDur*0.65))); open = Math.min(open, 1-pc); } }
  if (S.origin==="none"){ boxFade = open; open = open>0?1:0; }
  if (S.dotsOn) (S.dotsStyle === "ring" ? drawRing : drawDots)(ctx, W, H, t, L, textMul);
  const w = box.w*open; if (w < 0.5) return;
  let x = box.x; if (S.origin==="center") x = box.x + (box.w-w)/2; else if (S.origin==="right") x = box.x + box.w - w;
  ctx.save();
  ctx.globalAlpha = (S.boxAlpha/100)*boxFade; ctx.fillStyle = S.boxColor;
  roundRect(ctx, x, box.y, w, box.h, S.radius*k); ctx.fill();
  ctx.globalAlpha = 1;
  roundRect(ctx, x, box.y, w, box.h, S.radius*k); ctx.clip();
  ctx.textBaseline = "alphabetic";
  const groups = [["t", S.tStart, S.tSpread, S.tDx, L.tFont, S.tColor], ["d", S.dStart, S.dSpread, S.dDx, L.dFont, S.dColor], ["c", S.cStart, S.cSpread, S.cDx, L.cFont, S.cColor]];
  for (const [g, start, spread, dx, font, color] of groups){
    const arr = L.chars[g]; const N = arr.length; ctx.font = font; ctx.fillStyle = color;
    for (let i=0;i<N;i++){
      const st = start + (N>1 ? spread*i/(N-1) : 0);
      const p = clamp01((t - st)/S.charDur); if (p<=0) continue;
      const a = easeOutQuad(clamp01(p/0.6)) * textMul * boxFade; if (a<=0.001) continue;
      ctx.globalAlpha = a;
      ctx.fillText(arr[i].ch, arr[i].x + dx*k*(1-EASE(p)), arr[i].y);
    }
  }
  ctx.restore();
}

/* CÍRCULOS: n bolinhas distribuídas no arco entre dotsA0 e dotsA1, centro na curva da quina inferior esquerda.
   Tamanho e cor interpolam do 1º (maior, dotsC1) ao último (menor, dotsC2).
   Cada uma entra com "backOut" (passa um pouco de 100% e volta), dando um efeito de pop. */
/* círculos (arco de bolinhas da marca) */
function mix(a,b,f){ const p=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)); const A=p(a),B=p(b);
  return "rgb("+A.map((v,i)=>Math.round(v+(B[i]-v)*f)).join(",")+")"; }
const backOut = v => { const c=1.70158; v-=1; return 1 + (c+1)*v*v*v + c*v*v; };
/* CÍRCULO DE CONTORNO (opção "ring"): um anel de linha contínua centrado na quina inferior esquerda da caixa.
   É desenhado antes da caixa, então a caixa cobre parte dele e o anel parece "sair de trás" da quina.
   Animação: a linha se desenha em volta completa (de cima, sentido horário) com a mesma curva da caixa.
   Cor: dotsC1 (cor da marca). Ajuste X/Y e início vêm dos campos dos círculos. */
function drawRing(ctx, W, H, t, L, mul){
  const {box,k} = L;
  let cx, cy;
  if (S.dotsAnchor==="screen"){ cx = S.margin*k; cy = H - S.margin*k; } else { cx = box.x; cy = box.y + box.h; }
  cx += S.dotsOffX*k; cy += S.dotsOffY*k;
  const p = EASE(clamp01((t - S.dotsStart)/S.ringDur)); if (p <= 0 || mul <= 0.001) return;
  const r = S.ringSize*k/2, a0 = -Math.PI/2;
  ctx.save(); ctx.globalAlpha = mul; ctx.strokeStyle = S.dotsC1; ctx.lineWidth = S.ringWidth*k; ctx.lineCap = "round";
  ctx.beginPath(); ctx.arc(cx, cy, r, a0, a0 + Math.PI*2*p); ctx.stroke(); ctx.restore();
}
function drawDots(ctx, W, H, t, L, mul){
  const {box,k}=L, n=Math.max(1,Math.round(S.dotsCount));
  let cx, cy;
  if (S.dotsAnchor==="screen"){ cx = S.margin*k; cy = H - S.margin*k; }
  else { const rr = Math.min(S.radius*k, box.w/2, box.h/2); cx = box.x + rr; cy = box.y + box.h - rr; } // concêntrico à quina arredondada
  cx += S.dotsOffX*k; cy += S.dotsOffY*k;
  const R = S.dotsR*k;
  for (let i=0;i<n;i++){
    const f = n>1 ? i/(n-1) : 0;
    const a = (S.dotsA0 + (S.dotsA1-S.dotsA0)*f) * Math.PI/180;
    const r = (S.dotsMax + (S.dotsMin-S.dotsMax)*f) * k / 2;
    const p = clamp01((t - (S.dotsStart + i*S.dotsStagger))/S.dotsDur); if (p<=0) continue;
    const sc = Math.max(0, backOut(p)) * (0.25 + 0.75*mul); const al = clamp01(p*3) * mul; if (al<=0.001||sc<=0) continue;
    ctx.globalAlpha = al; ctx.fillStyle = mix(S.dotsC1, S.dotsC2, f);
    ctx.beginPath(); ctx.arc(cx + R*Math.cos(a), cy + R*Math.sin(a), r*sc, 0, Math.PI*2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
return { S, layout, render: renderFrame, requestFonts, crmText };
}
