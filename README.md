# Gerador de Cortes

Transforma um vídeo longo num reels 9:16 a partir de uma lista de cortes, com edição não destrutiva, lettering, mídias sobrepostas e trilha. Tudo roda no navegador: o vídeo não sai do computador.

## Como usar

**1. Vídeo e cortes**
- Solte o vídeo original e cole a lista de cortes **em qualquer formato**. Cada linha com dois tempos vira um corte, e o resto da linha vira a descrição:
  ```
  1. 00:12–00:32 — Remo apresenta: cardiologista…
  2. 01:14 - 01:42 "Fui aluno da primeira turma…"
  de 3:48 até 4:06
  00:00:12,500 --> 00:00:32,000   (SRT)
  1m14s a 1m42s
  ```
- Confira a tabela (▶ assiste o trecho no original) e clique em **Montar timeline**.
- Com "Gerar legendas automáticas" ligado, a fala de cada corte é transcrita no navegador (Whisper) logo depois de montar a timeline. Na primeira vez o modelo é baixado: cerca de 250 MB na opção precisa e 80 MB na rápida. As transcrições ficam guardadas no navegador, então remontar a timeline ou aparar um corte não transcreve de novo.
- Com "Enquadrar no rosto automaticamente" ligado, cada corte é reenquadrado em 9:16 centralizando o rosto. O detector roda no navegador e é baixado na primeira vez, com uns 15 MB.

**2. Edit** (os termos da edição ficam em inglês, como no Premiere)
- **Três formatos ao mesmo tempo:** Reels 9:16, Square 1:1 e Wide 16:9 compartilham a mesma timeline (cortes, tempos, legendas, mídias e trilha). As miniaturas acima do preview mostram os três ao vivo; clique numa delas para ver e ajustar aquele formato.
  - Cada formato tem o próprio enquadramento por corte (zoom, posição, Fill/Fit). O Wide começa em "Fit + background" com o desfoque no máximo. O enquadramento no rosto é aplicado nos três.
  - As sobreposições guardam a posição relativa ao quadro e se ajustam sozinhas à largura de cada formato. Em "Position applies to" dá para ajustar só o formato atual (**1:1 only**, por exemplo) e depois voltar com "Match others".
  - As legendas quebram as linhas igual nos três formatos, têm altura própria em cada um e sobem sozinhas quando um lettering aparece embaixo delas.
- **Cortes:** arraste as bordas para ajustar o início e o fim. Dá para estender além do tempo da lista, porque o original nunca é cortado. Arraste o meio de um corte para mudar a ordem e use **S** para dividir no cursor.
- **Enquadramento:** clique no vídeo do preview e arraste para reposicionar. No painel há zoom, "Preencher" ou "Inteiro + fundo desfocado", e "Aplicar a todos".
- **Lettering:** use **+ Lettering**. É o mesmo motor do [Gerador de Lettering](https://github.com/rafaelrriva/GeradorLettering). No GitHub Pages os dois ficam no mesmo site, então o estilo salvo no Gerador de Lettering (tipografia, cores, tempos) e os últimos letterings exportados aparecem aqui.
- **Mídias:** ficam no dock à esquerda do preview, que amplia os ícones ao passar o mouse, como o Dock do macOS. Arraste um ícone para a timeline ou dê dois cliques para colocar no cursor. Também dá para arrastar imagens e vídeos do computador direto para a timeline. As camadas de cima ficam na frente. No preview, arraste para mover e use o quadrado do canto para redimensionar.
- **Trilha:** use **+ Trilha**. Na timeline, arraste as bordas para cortar e as bolinhas brancas para ajustar o fade in e o fade out. O volume fica no painel.
- **Fit + background:** o vídeo aparece inteiro, e o fundo pode ser o próprio vídeo desfocado (com intensidade ajustável) ou uma cor sólida (preto por padrão), com controle de escurecimento.
- **Enquadramento com gizmo:** ao selecionar um corte, aparecem o contorno do vídeo com alças nos cantos (zoom), o vídeo fora do quadro em transparência e uma barra vertical de zoom.
- **Captions:** ficam numa faixa própria, por cima de tudo, e não acompanham o zoom nem o enquadramento do vídeo. As opções são **Auto captions** (transcrição), **From cut list quotes** (usa o texto entre aspas da lista) ou **+ Caption** para escrever à mão. Há três animações de entrada (Pop, Fade up e Word by word, com a palavra falada em destaque) e o estilo vale para todas as legendas.
- **Snap:** botão "Snap" na barra ou tecla S.
- **Atalhos do Premiere Pro:** Espaço · J/K/L (repita para acelerar) · V seleção · C navalha · S snap · Ctrl/Cmd+K dividir (com Shift: todas as faixas) · Q/W aparar até o cursor · ↑/↓ pontos de edição · ←/→ quadro (Shift = 5) · Home/End · = e - zoom · \ ajustar · Delete / Shift+Delete (fecha o espaço) · Ctrl/Cmd+C, X, V · Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z.

- **Lettering:** **+ Lettering** abre a aba "Lettering", embaixo de "Edit", com o Gerador de Lettering completo. Monte o lettering e clique em **Adicionar ao vídeo**: ele entra no cursor com o mesmo texto, estilo e tempos. Para editar depois, selecione o lettering e use **Edit in Lettering generator**. O ícone Aa do dock continua adicionando um lettering rápido.
- **Seleção múltipla:** use Shift, Ctrl ou Cmd + clique, ou arraste uma caixa no fundo da timeline (Ctrl/Cmd+A seleciona tudo). O painel mostra as propriedades em comum (duração, enquadramento e fundo dos cortes, estilo dos letterings, tamanho, opacidade e fades das mídias, estilo das legendas, volume) e aplica a todos. Arrastar um dos itens move os outros junto.
- **Rodapé:** **+ Footer** (ou o ícone ▭ no dock) abre a aba "Rodapé", embaixo de "Edit", com o Gerador de Rodapé. Monte o rodapé e clique em **Adicionar ao vídeo**: o PNG entra na timeline durante o reels inteiro, na parte de baixo. Para mudar depois, selecione o rodapé e use **Edit footer in generator**. No GitHub Pages a aba usa o gerador publicado (`/GeradorRodapeTribe/`), então logos novos aparecem na hora. Fora dele (no artefato, por exemplo), usa a cópia em `rodape/`.

**Projetos**
- **Salvar projeto** (no topo) gera um pacote `.zip` com a edição inteira: cortes, letterings, legendas, mídias, trilha e as transcrições já feitas. O vídeo original é opcional, já que costuma ser grande.
- **Abrir projeto** (ou soltar o `.zip` na área do vídeo) restaura tudo. Se o vídeo original não estiver no pacote, o app pede para escolher o vídeo de novo.

**3. Exportar**
- Escolha os formatos (um, dois ou os três) e gere um MP4 (H.264) de cada, com o áudio dos cortes mixado com a trilha. Cada formato aparece com o próprio botão de baixar.
- **Exportar para o Premiere** gera um `.zip` com a sequência 1080×1920 em XML (Final Cut Pro 7, que o Premiere importa) com cortes, enquadramento, mídias, opacidade, fades e trilha. Vão junto os letterings renderizados em `.mov` com transparência, as legendas em `legendas.srt` e um `LEIA-ME.txt`. No Premiere, use Arquivo › Importar no `.xml` e "Vincular mídia" apontando para a pasta descompactada.
- Use o **Chrome ou o Edge no computador**. No Windows e no Mac o áudio sai em AAC. Em navegadores sem AAC, sai em Opus.

## Publicar no GitHub Pages

Settings → Pages → Deploy from a branch → `main` / root. Fica em `https://rafaelrriva.github.io/GeradorCortes/`.

Não tem build nem dependências para instalar.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `js/parser.js` | Lê a lista de cortes em texto livre |
| `js/compose.js` | Monta cada quadro (usado no preview e na exportação, então o resultado é idêntico) |
| `js/player.js` | Preview em tempo real (dois `<video>` alternados para emendas sem engasgo) |
| `js/export.js` | Exportação quadro a quadro com WebCodecs + `lib/mp4-muxer.mjs` |
| `js/mp4audio.js` + `js/mainaudio.js` | Leitura do áudio por trechos em MP4/MOV (índice do arquivo + decodificação só do que é usado) |
| `js/audio.js` | Forma de onda e mixagem (cortes + trilha com fades) |
| `js/lettering-engine.js` | Motor de layout e animação copiado do Gerador de Lettering |
| `js/reframe.js` | Detecção de rosto (MediaPipe) para o enquadramento automático |
| `js/premiere.js` + `js/mov.js` | Exportação para o Premiere (FCP7 XML, letterings em QuickTime Animation com alfa, SRT) |
| `lettering/` | Cópia do [Gerador de Lettering](https://github.com/rafaelrriva/GeradorLettering), usada quando o publicado não está acessível |
| `rodape/` | Cópia do [Gerador de Rodapé](https://github.com/rafaelrriva/GeradorRodapeTribe), usada quando o gerador publicado não está acessível. Para atualizar, copie de novo os arquivos de lá |
| `js/project.js` | Salvar e abrir projetos (pacote .zip sem compressão, lido direto do arquivo) |
| `js/captions.js` + `js/transcribe-worker.js` | Legendas automáticas: transcrição com Whisper (Transformers.js) num Worker, cache e agrupamento das palavras |

## Limites

- O projeto não é salvo. Se a página for fechada, só a lista de cortes fica guardada no navegador.
- O som de vídeos sobrepostos (b-roll) não entra na mixagem.
- **Vídeos longos (testado com 3 horas):** em MP4 e MOV o áudio é lido só nos trechos dos cortes, direto do arquivo, sem carregar o vídeo inteiro (AAC pelo WebCodecs, PCM convertido direto). Abrir um arquivo de 3 horas leva menos de 1 segundo e usa poucos MB de memória. Outros formatos (WebM, MKV) ainda decodificam o áudio inteiro e ficam limitados a arquivos de até ~1,6 GB.

### Transcrição pela Groq (opcional)

Na etapa 1, o seletor de legendas tem duas opções da **Groq** (Whisper Large v3 e Large v3 Turbo), que transcrevem na nuvem, com mais precisão e mais rápido que no navegador. O plano grátis da Groq não pede cartão: crie a chave em [console.groq.com/keys](https://console.groq.com/keys), cole no campo que aparece e clique em **Testar chave**. A chave fica guardada só neste navegador. Com essa opção, só o áudio dos cortes (não o vídeo) é enviado à Groq. Se o limite por minuto do plano grátis for atingido, o app espera e continua sozinho.
