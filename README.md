# CorteCut (Gerador de Cortes)

Transforma um vídeo longo num reels 9:16 a partir de uma lista de cortes, com edição não destrutiva, lettering, mídias sobrepostas e trilha. Tudo roda no navegador: o vídeo não sai do computador.

## Como usar

O programa abre direto na edição. Em cima ficam o nome do app e o nome do projeto, as abas **Edit · Rodapé · Lettering** e o botão **Exportar**. Na barra flutuante da esquerda ficam, em grupos separados: **vídeo e cortes**, **abrir projeto** e **salvar projeto**; o **banco de letterings**; e as **mídias** (+, lettering, legenda, rodapé, trilha e os arquivos importados).

**1. Adicionar o vídeo** (botão **+** no centro, ou solte o arquivo no preview)
- Abre a janela **Importar vídeo**. O projeto ganha o nome "arquivo corte" (dá para renomear no topo).
- Cole a lista de cortes **em qualquer formato**. Cada linha com dois tempos vira um corte, e o resto da linha vira a descrição:
  ```
  1. 00:12–00:32 — Remo apresenta: cardiologista…
  2. 01:14 - 01:42 "Fui aluno da primeira turma…"
  de 3:48 até 4:06
  00:00:12,500 --> 00:00:32,000   (SRT)
  1m14s a 1m42s
  ```
- **Lettering do speaker por corte:** na lista de cortes, cada corte tem um campo de busca no banco de letterings (nome, CRM…). Escolha quem fala naquele corte e o lettering entra sozinho no começo dele. Campo vazio, ou texto digitado sem escolher da lista, não adiciona nada.
- **Vídeo grande (acima de 700 MB):** ao escolher o vídeo, o app abre o **conversor**. Ele cria, neste computador, uma cópia menor só para editar (540p, 720p ou 1080p, em três qualidades; H.264 a até 30 fps). O som AAC é copiado sem perda. A conversão pode demorar em vídeos longos: deixe a aba aberta e visível; o tempo estimado aparece assim que ela começa, e dá para cancelar. **Usar o original assim mesmo** pula a conversão. O original não é alterado e fica guardado: no popup de exportar, **Vídeo usado no export** escolhe entre o original (qualidade máxima) e o convertido (mais rápido). Os tempos são os mesmos nos dois. **Baixar o otimizado** salva a cópia no computador. O conversor lê MP4 e MOV em H.264 ou HEVC (HEVC depende do navegador e do computador).
- **Legendas automáticas** (animação Pop): a fala de cada corte é transcrita logo depois da importação, no navegador (Whisper; na primeira vez baixa 80 a 250 MB) ou pela Groq (veja abaixo). As transcrições ficam guardadas, então remontar ou aparar não transcreve de novo.
- **Enquadrar no rosto:** o app acha o rosto de quem fala em cada corte (detector de ~15 MB, baixado na primeira vez). No **Square** o vídeo centraliza e aproxima no rosto (até 1,8×, com o rosto ocupando uns 30% da altura e os olhos um pouco acima do meio); no **Reels** centraliza sem aproximar; o **Wide** continua mostrando o vídeo inteiro. Funciona com vídeos horizontais e verticais, e o botão **Reframe on face** refaz um corte.
- **Zoom in leve em cada corte** (ligado por padrão): cria na camada **Zoom** um zoom lento para cada corte, entrando no rosto (depois dá para juntar, esticar ou mover). Escolha a intensidade na importação (5%, 8%, 12% ou 20%).
- **Interface em inglês:** todos os textos do programa (tela inicial, importação, painéis, janelas, avisos) estão em inglês. Os Geradores de Rodapé e de Lettering, que abrem dentro das abas Footer e Lettering, são projetos separados e continuam em português; este README também.
- **FPS igual ao vídeo base (export):** no campo FPS do export há a opção **Same as source**, que lê a taxa de quadros do arquivo original (MP4 ou MOV) e exporta com ela, inclusive taxas quebradas como 29,97. Em WebM e outros formatos a opção fica indisponível.
- **Estimativa de tamanho (export):** acima do botão Export MP4 aparece o tamanho estimado, no total e por formato, e ele muda ao trocar a qualidade ou os formatos marcados. A conta é duração × taxa de dados da qualidade (High 14, Standard 8, Light 4 Mbps; o Square usa 75%) + áudio. É um teto aproximado: o arquivo real costuma sair um pouco menor.
- **Tempo digitável na barra da timeline:** à esquerda das ferramentas fica o tempo do cursor. Clique, digite (12.5, 1:23, 01:23.4, 1:02:03) e aperte Enter para ir direto àquele ponto; a timeline rola até o cursor.
- **Keyframes do vídeo (posição, escala e rotação):** no painel do corte, cada propriedade de Transform tem um **losango** ao lado do nome. Clicar nele liga a animação e grava o primeiro keyframe no cursor; a partir daí, mudar o valor em outro ponto (no painel ou arrastando o vídeo no preview) grava um keyframe novo, e clicar no losango em cima de um keyframe o remove. As setas ‹ › pulam entre keyframes e **Clear** tira a animação mantendo o valor atual. Os keyframes são **por formato**: animar no Reels não mexe no Square nem no Wide. Quando há animação no formato em edição aparece a faixa fina **Keyframes**, logo abaixo do vídeo (verde = escala, azul = posição, laranja = rotação), e ela se atualiza na hora a cada keyframe novo. Uma linha fina liga dois keyframes quando o valor muda entre eles; sem linha, o valor fica parado (valores iguais ou Hold). Arrastar um losango muda o instante, Delete apaga. Na barra da timeline, os botões **P**, **S** e **R** criam um keyframe de posição, escala ou rotação no cursor, no corte selecionado ou no que está sob o cursor. Com um keyframe selecionado, o painel mostra a **curva** até o próximo: Linear, Ease in, Ease out, Ease in-out, Hold, ou arrastando as duas alças do gráfico. Os keyframes acompanham o vídeo ao aparar ou dividir o corte e saem no MP4; o pacote do Premiere leva só o enquadramento fixo.
- **Word by word depois de editar o texto:** ao mudar o texto de uma legenda, o tempo de cada palavra é recalculado a partir do texto novo e do tamanho do bloco. Palavras que continuam no texto mantêm o instante em que foram faladas; palavras trocadas entram no lugar das antigas; palavras novas dividem, pelo tamanho, o intervalo até a próxima palavra conhecida (ou até o fim do bloco). Legendas escritas à mão, ou reescritas por inteiro, distribuem o texto pelo bloco inteiro, cada palavra com tempo proporcional ao seu tamanho.
- **Snap desligado abre espaços:** com o snap ligado, aparar a borda de uma legenda encostada na vizinha desliza a emenda (as duas mudam juntas). Com o snap desligado (S), ou segurando Alt, a vizinha fica parada e sobra um espaço vazio entre elas. Os cortes do vídeo principal continuam sempre em sequência, sem buracos.
- **Tela inicial:** sem projeto aberto, o programa mostra a tela de boas-vindas em tela cheia (a barra de cima, com Edit, Rodapé e Lettering, só aparece com um projeto aberto) com três caminhos: **Vídeo novo** (clique ou solte o arquivo em qualquer ponto da tela), **Abrir projeto .zip** e **Começar sem vídeo**; abaixo ficam os **5 últimos projetos** editados neste navegador. O botão **Novo**, ao lado de Edit, guarda o projeto atual nos últimos projetos, limpa tudo e volta para a tela inicial.
- **Decupagem (marcar os cortes no vídeo):** na janela de importar, abaixo do vídeo, há uma faixa com o vídeo inteiro, o transporte e os botões **Entrada** e **Saída**.
- **Corte automático de respiros (na importação):** marque **Cortar os respiros automaticamente** para ver o gráfico do volume do vídeo (ou só dos cortes da lista, lado a lado). A linha laranja é o **threshold**: arraste-a no gráfico ou digite o valor em dB; **Sugerir** calcula um valor entre o ruído de fundo e o volume da fala. O que está em verde fica, o que está apagado (faixa avermelhada) é cortado. **Pausa mínima** define a partir de quanto silêncio o programa corta, e **Margem** é a sobra de som antes e depois de cada fala. Com a opção ligada, qualquer reprodução na janela de importar (play, Espaço, ▶ de um corte) já pula os trechos que saem; **Ouvir sem os respiros** toca do começo ao fim, passando por todos os cortes da lista. Clicar no gráfico leva o vídeo àquele ponto. **+** e **−** (teclado, botões ao lado ou a rolagem do mouse em cima do gráfico) aproximam e afastam o gráfico; Shift + rolagem anda para os lados, e o gráfico acompanha a reprodução. Ao importar, cada corte da lista vira os seus trechos com som (lista vazia = vídeo todo); o lettering do speaker entra no primeiro trecho, o zoom e o enquadramento no rosto continuam um por corte da lista, e as legendas automáticas transcrevem o corte como um bloco só.
  - Toque o vídeo e aperte **I** no começo do trecho e **O** no fim: o corte entra como uma linha nova na lista de cortes e como um bloco na faixa.
  - A lista em texto e as marcas são a mesma coisa: editar o texto move os blocos, e marcar ou arrastar reescreve a linha (a descrição da linha é preservada).
  - **Ordem e numeração:** os cortes ficam em ordem de tempo e numerados em sequência (1, 2, 3…), mesmo quando são marcados fora de ordem. Para mudar a ordem na timeline, arraste a linha do corte pelo número (o pontilhado à esquerda): a timeline segue a ordem da lista. Depois de uma ordem manual, os cortes novos entram no fim. Os letterings escolhidos acompanham os cortes. A lista rola quando passa de 10 cortes.
  - **I sempre começa um corte novo**, mesmo com outro corte selecionado: marque I, vá até o fim do trecho e marque O.
  - Clique numa linha da lista ou num bloco para **selecionar o corte**: aí **O** ajusta a saída dele, **Shift+I** ajusta a entrada, e dá para arrastar as bordas do bloco. Esc tira a seleção; **×** (ou Delete) apaga o corte.
  - Atalhos, fora dos campos de texto: **I** / **O** marcam, **Espaço** ou **K** toca e pausa, **←** / **→** andam um quadro (com Shift, 1 s), **J** / **L** pulam 5 s. Há também velocidade de 0,5× a 3×. Clicar no vídeo toca e pausa.
- **Vídeo todo:** o botão **Importar para a timeline** fica sempre ligado quando há um vídeo. Com a lista de cortes vazia, o vídeo inteiro entra como um corte só (para cortar depois na timeline, com a navalha).
- **Sem vídeo principal:** dá para montar um projeto só com legendas, letterings, imagens, vídeos extras e áudio. Use **Começar sem vídeo principal** na tela inicial, ou simplesmente adicione qualquer item (legenda, lettering, rodapé, mídia de Assets, imagem ou áudio pelo +): o projeto começa sozinho, com fundo preto. Ele tem 10 s no mínimo (ajustável no painel, sem nada selecionado) e estica conforme o que estiver na timeline. Preview, MP4, salvar e projetos recentes funcionam igual; o pacote para o Premiere precisa de um vídeo principal. O ícone verde adiciona o vídeo principal depois, sem perder o que já está na timeline. Um vídeo escolhido pelo + antes de existir projeto ainda vira o vídeo principal.
- **Importar para a timeline** fecha a janela e monta tudo. Para mudar a lista depois, use o ícone verde **Vídeo principal**, à esquerda.

**2. Edit** (os termos da edição ficam em inglês, como no Premiere)
- **Três formatos ao mesmo tempo:** Reels 9:16, Square 1:1 e Wide 16:9 compartilham a mesma timeline (cortes, tempos, legendas, mídias e trilha). As miniaturas acima do preview mostram os três ao vivo; clique numa delas para ver e ajustar aquele formato.
  - Cada formato tem o próprio enquadramento por corte (zoom, posição, Fill/Fit). O Wide começa em "Fit + background" com o desfoque no máximo. O enquadramento no rosto é aplicado nos três.
  - **Mídias, rodapé e lettering têm tamanho e posição próprios em cada formato:** mexer no Reels não muda o Square nem o Wide. O modo (**Full screen** ou **Free**) também é de cada formato.
  - **Versões por formato:** clique numa mídia na timeline (sem arrastar) para abrir **Versões por formato**. Carregue ali o arquivo de cada formato, por exemplo a vinheta em reels, square e wide (clique no card ou solte o arquivo nele). O tempo é o mesmo nas três timelines; um formato sem arquivo próprio usa o original, e um arquivo com a proporção do formato entra em tela cheia. O botão **Versions per format** no painel faz o mesmo.
  - **Lettering e legendas não sincronizam o tamanho:** cada formato tem o seu. A legenda começa com 62 px no Reels, 56 px no Square e 50 px no Wide (com linha mais larga), e o tamanho, a largura e a altura ajustados num formato não mudam os outros. A escala e a posição do lettering também são de cada formato. Texto, tempos, estilo e animação continuam os mesmos nos três.
  - As legendas sobem sozinhas quando um lettering aparece embaixo delas.
- **Barra de ferramentas:** só ícones (seleção, navalha, snap, dividir, apagar, desfazer, refazer, zoom e ajustar a timeline); o nome e o atalho aparecem ao passar o mouse.
- **Zoom do preview:** os botões **− / +** ao lado do play, ou Ctrl + rolagem do mouse em cima do preview (aproxima no ponto do cursor). Com zoom, a rolagem move a imagem; **Fit** volta ao normal. É só visualização: não muda o vídeo.
- **Mídias do projeto:** o ícone de pilha na barra da esquerda, logo abaixo de Assets (com a contagem), abre um carrossel vertical com todas as mídias. Clique para pôr no cursor ou arraste para a timeline. Mídias com versão por formato mostram um selo no canto, e já entram com o arquivo certo em cada formato. Cada arquivo aparece uma vez só, mesmo usado em vários pontos da timeline ou importado de novo.
- **Vídeo extra:** o vídeo dos cortes é o **vídeo principal** (ícone verde da barra). Qualquer outro vídeo importado pelo **+** entra como mídia extra numa camada, e pode ser movido, aparado e cortado na timeline como uma imagem. O som dele entra numa camada de áudio nova, só dele.
- **Mídia depois do fim do vídeo:** uma vinheta, um vídeo extra ou uma imagem pode passar do último corte (ou começar bem no fim dele). O projeto estica até o fim dessa mídia: a timeline, o preview e o MP4 vão até lá, com fundo preto depois do último corte e o som da mídia tocando. Vídeos e vinhetas entram sempre inteiros no cursor, sem serem encurtados nem empurrados para trás.
- **Fade da imagem do vídeo principal:** no painel do corte, **Fade in** e **Fade out** (em segundos). A imagem sai do preto ou vai para o preto; as camadas de cima não escurecem. Na timeline, as pontas do corte ficam sombreadas na largura do fade. O som tem os fades dele, na faixa Video audio.
- **Mini timeline (telas pequenas):** em janelas com menos de 1100 px de largura ou 860 px de altura aparece, logo abaixo da barra de play, uma linha fina com uma bolinha laranja, que é o cursor. Ela anda junto com a timeline principal e arrastar a bolinha move o cursor.
- **Cursor na borda:** ao arrastar o cursor pela régua até a borda visível da timeline, ela rola junto.
- **Som do vídeo principal (faixa Video audio):** o vídeo principal aparece em duas faixas: **Video** (imagem) e **Video audio** (som), com um item de som para cada corte. No item de som: as duas bolinhas brancas são o **fade in** e o **fade out** (arraste para os lados), a linha entre elas é o **volume** (arraste para cima ou para baixo) e o alto-falante é o **mudo**. Os mesmos valores estão no painel do corte (Audio). O som anda sempre junto com o corte: mover, aparar ou cortar é feito no corte, e clicar no item de som seleciona o corte. O volume do corte multiplica o volume geral do áudio original e tudo vale no preview e no MP4.
- **Mudo:** o alto-falante no canto do item liga e desliga o som: no canto de cima à direita do vídeo extra e no canto de baixo à direita de cada item de áudio (ou **Mute** no painel). O mudo vale no preview e no MP4.
- **Som linkado:** ao pôr na timeline um vídeo que tem som (uma vinheta, por exemplo), o som entra numa camada de áudio com 🔗 e anda junto com o vídeo: mover, aparar ou cortar um vale para o outro, e apagar o vídeo apaga o som. Volume e fades ficam no item de som (ou no painel do vídeo). **Unlink audio** separa os dois.
- **Camada Zoom (independente dos cortes):** cada zoom é um item próprio na faixa **Zoom** da timeline: arraste para mover, puxe as bordas para esticar ou encurtar, e ele gruda nos cortes. Um zoom pode cobrir vários cortes, e a aproximação continua de um corte para o outro, sem voltar ao começo. Como é independente, ele não anda sozinho quando um corte é movido ou aparado.
  - **Quantidade:** o controle deslizante vai até **+300%**, e o número ao lado é digitável: escreva o valor que quiser, sem teto (acima de +300% a imagem perde nitidez). As miniaturas **Start** e **End** mostram sempre o primeiro e o último quadro do próprio bloco de zoom, e acompanham o bloco quando ele é movido ou aparado.
  - **Cortar:** a navalha (C) corta só o vídeo e deixa o bloco de zoom inteiro. Para cortar o zoom, use **Ctrl/Cmd+K**: ele divide o vídeo e o bloco de zoom no cursor (com o bloco de zoom selecionado, divide só o zoom). Cada metade guarda o valor de **entrada** e de **saída** que o zoom tinha no ponto do corte, então o movimento continua idêntico. Os dois valores aparecem no painel (entrada → saída) e são digitáveis.
  - **É um bloco como os outros:** por padrão, cada corte importado já vem com o seu bloco de zoom. Para criar outro, use o ícone laranja de **lupa** na barra da esquerda (clique = no cursor; ou arraste para a timeline), duplo clique num trecho vazio da faixa Zoom, ou **Zoom on this cut** no painel do corte. O bloco novo ocupa o espaço livre do corte onde caiu. **Copiar e colar** (Ctrl/Cmd+C, V) põe a cópia no espaço livre logo depois; **Delete** apaga.
  - **Painel simples:** o quanto aproxima (em %, grande, com o controle logo abaixo) e duas miniaturas, **Start** e **End**, com o quadro real do vídeo no começo e no fim do zoom.
  - **Ponto focal:** a bolinha laranja no preview é o ponto para onde o zoom vai (ele fica parado na tela enquanto a imagem aproxima). Arraste a bolinha, ou escolha **Face** (o rosto de cada corte), **Center** ou **Custom**. As miniaturas mostram o mesmo ponto.
  - **Timing:** início e duração, **Smooth** (acelera e desacelera) ou **Linear**; **▶ Preview** toca o trecho; **Stretch over the whole video** deixa um zoom só, contínuo, do começo ao fim; **Remove** apaga.
- **Cortes:** arraste as bordas para ajustar o início e o fim. Dá para estender além do tempo da lista, porque o original nunca é cortado. Arraste o meio de um corte para mudar a ordem e use **S** para dividir no cursor.
- **Enquadramento:** clique no vídeo do preview e arraste para reposicionar. No painel há zoom, "Preencher" ou "Inteiro + fundo desfocado", e "Aplicar a todos".
- **Barra da esquerda, grupo de mídias** (abaixo do banco): **+** importa imagens, vídeos, música e efeitos sonoros; **T** adiciona lettering; **CC** adiciona legenda; **▭** abre o rodapé. As mídias importadas aparecem logo abaixo, na mesma barra: arraste para a timeline ou dê dois cliques para colocar no cursor.
- **Lettering:** o **Aa** pergunta se é para **criar um novo** (abre a aba Lettering, com o Gerador de Lettering completo) ou **pegar do banco**. Na aba Lettering, **Adicionar ao vídeo** coloca no cursor e **Salvar no banco** deixa disponível para a equipe. Um lettering já na timeline também tem **Save to database** no painel.
- **Mídias:** também dá para arrastar imagens e vídeos do computador direto para a timeline. As camadas de cima ficam na frente. No preview, arraste para mover e use o quadrado do canto para redimensionar.
- **Áudio:** importe pelo **+** da barra da esquerda (ou solte o arquivo na timeline). Música e efeitos sonoros são a mesma coisa: todo áudio entra no cursor, na primeira camada livre. As camadas se chamam **Audio 1, Audio 2…**, são todas iguais e sempre sobra uma vazia; arraste um item para cima ou para baixo para trocar de camada. Todo áudio entra com volume 80% e sem fade, então baixe o volume da música de fundo. Em cada item:
  - **Fades:** as duas bolinhas brancas, grandes, no alto do item (arraste para os lados). Elas ficam sempre um pouco para dentro da borda, então não se confundem com o trim.
  - **Trim:** as bordas, na metade de baixo do item.
  - **Volume:** a linha branca entre as bolinhas (arraste para cima ou para baixo). O desenho do envelope mostra o volume e os fades.
  - O volume e os fades do painel de propriedades e os da timeline andam juntos: mexer num atualiza o outro na hora.
  - **Replace file** no painel troca o arquivo do item, mantendo lugar, volume e fades.
  - **Cortar:** a navalha (C) num ponto da música, ou **Split** / **Split at playhead** com a música selecionada. Cada pedaço pode ser movido, aparado, ter volume e fades próprios, ou ser apagado.
- **Fit + background:** o vídeo aparece inteiro, e o fundo pode ser o próprio vídeo desfocado (com intensidade ajustável) ou uma cor sólida (preto por padrão), com controle de escurecimento.
- **Enquadramento com gizmo:** ao selecionar um corte, aparecem o contorno do vídeo com alças nos cantos (zoom), o vídeo fora do quadro em transparência e uma barra vertical de zoom.
- **Captions:** ficam numa faixa própria, por cima de tudo, e não acompanham o zoom nem o enquadramento do vídeo. As opções são **Auto captions** (transcrição), **From cut list quotes** (usa o texto entre aspas da lista) ou **+ Caption** para escrever à mão. Há três animações de entrada (Pop, Fade up e Word by word, com a palavra falada em destaque) e o estilo vale para todas as legendas.
- **Camadas de legenda:** dá para ter mais de uma legenda na tela ao mesmo tempo, em camadas diferentes (por exemplo, a fala e a tradução). Com uma legenda selecionada, **Caption layer** no painel move a legenda para outra camada ou cria uma nova (**+ New layer**); na timeline, cada camada vira uma faixa (Captions 1, Captions 2…) e dá para arrastar a legenda de uma para a outra. Cada camada tem estilo, animação, preset e posição próprios: o painel edita a camada da legenda selecionada. Uma camada nova nasce igual à primeira, um pouco acima na tela. A regra de não sobrepor vale dentro de cada camada.
- **Legendas na timeline:** uma legenda nunca entra em cima da outra. Ao mover, ela para na vizinha; ao aparar uma borda, ela para onde a vizinha começa ou termina. Se a borda arrastada já está encostada na vizinha, a emenda desliza: uma legenda encurta enquanto a outra estica, sem abrir buraco. As bordas grudam (snap) nas outras legendas, nos cortes e no cursor, como no vídeo.
- **Estilo das legendas** (painel, com uma legenda selecionada; vale para todas):
  - **Presets:** cada preset aparece com uma miniatura do estilo; passar o mouse toca a animação dele. Vêm com o app: Classic, Karaoke, Bold outline, Soft shadow, Block, Orange block (caixa laranja, texto branco em itálico e a palavra falada em preto) e Typewriter. **Save as preset** guarda o estilo atual com um nome: fica neste navegador; se o administrador estiver conectado (Assets), vai para `dados/caption-presets.json` e vale para todos (marcado com ★). Tamanho e posição de cada formato não entram no preset. A aba **Captions** em Assets lista e apaga os presets salvos.
  - **Animation:** Pop, Slide up, Zoom in, Typewriter, Soft type (escrita da esquerda para a direita com a frente esfumada), Word by word ou None; velocidade e **animação de saída** (None, Fade out, Pop out, Slide down ou Slide up), que toca no fim de cada legenda. No Word by word, o destaque da palavra falada pode ser por cor, por caixa ou por tamanho, e as palavras podem aparecer aos poucos ou ficar todas visíveis. Se a legenda continua na tela depois da última palavra falada, o destaque sai numa transição curta e o texto fica no estado normal até o fim.
  - **Font:** o campo busca em todas as famílias do Google Fonts (a fonte é baixada ao escolher; dá para digitar um nome que não esteja na lista), com atalhos para 12 fontes recomendadas. Peso (cinco botões "A"), itálico e caixa alta ficam numa linha de ícones; mais cor, tamanho, espaço entre letras e altura da linha.
  - **Cores prontas:** ao lado de cada cor (texto, destaque, fundo, contorno, sombra) há bolinhas com cores prontas: roxo, lilás, laranja, azul, vermelho, amarelo, coral, branco, preto e amarelo claro. A lista é `QUICK_COLORS`, em `js/app.js`.
  - **Prévia das animações:** passar o mouse num botão de animação (entrada, saída ou destaque da palavra) mostra uma prévia em movimento com o estilo atual.
  - **Background, Outline e Shadow:** três camadas independentes, que podem ser combinadas. Fundo com cor, opacidade, raio, respiro e forma (uma caixa por linha ou um bloco só); contorno com cor e espessura; sombra com cor, opacidade, desfoque e deslocamento.
  - **Position:** arraste a legenda no preview para qualquer direção (Shift prende num eixo). Ao passar pelo centro horizontal ou pelo centro vertical da tela, a legenda prende ali por um instante e uma guia fina dá uma brilhada; a guia fica acesa enquanto ela está centralizada (o botão de snap desligado ou a tecla Alt soltam). Com a legenda selecionada, o canto de cima do preview mostra **Posição da legenda: Todas / Independente**, para escolher se a posição vale para a camada ou só para ela, ou use os controles de posição horizontal e vertical. **Same as the layer**: a posição é da camada e todas as legendas dela andam juntas. **Independent**: só aquela legenda fica na posição escolhida (e deixa de desviar dos letterings). Posição e largura máxima são de cada formato.
- **Snap:** botão "Snap on/off" na barra ou tecla S. Ligado, as bordas encaixam no cursor, nos cortes e nas bordas dos outros itens; desligado, tudo anda livre.
- **Zoom da timeline:** vai de bem perto até a timeline inteira na tela. O botão **Fit** (ou a tecla \\) encolhe a timeline até caber toda na largura visível, mesmo em vídeos de horas; a régua passa a marcar minutos ou horas.
- **Atalhos do Premiere Pro:** Espaço · J/K/L (repita para acelerar) · V seleção · C navalha · S snap · Ctrl/Cmd+K dividir (com Shift: todas as faixas) · Q/W aparar até o cursor · ↑/↓ pontos de edição · ←/→ quadro (Shift = 5) · Home/End · + (ou =) e − aproximam e afastam a timeline, também no teclado numérico · \ ajusta a timeline inteira à tela · Delete / Shift+Delete (fecha o espaço) · Ctrl/Cmd+C, X, V · Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z.

- **Copiar e colar (Ctrl/Cmd+C, V):** o bloco colado entra logo depois do bloco copiado, na mesma faixa, nunca em cima dele; se já há outro bloco ali, entra depois dele. Colar de novo continua a fila para a frente. Vale para mídias, letterings, legendas, áudio e cortes (o corte colado empurra os seguintes). Recortar (Ctrl/Cmd+X) e colar leva o bloco para o cursor.
- **Seleção múltipla:** use Shift, Ctrl ou Cmd + clique, ou arraste uma caixa no fundo da timeline (Ctrl/Cmd+A seleciona tudo). O painel mostra as propriedades em comum (duração, enquadramento e fundo dos cortes, estilo dos letterings, tamanho, opacidade e fades das mídias, estilo das legendas, volume) e aplica a todos. Arrastar um dos itens move os outros junto.
- **Rodapé:** a aba **Rodapé** (ou o ícone ▭ na barra da esquerda) tem o Gerador de Rodapé. Monte o rodapé e clique em **Adicionar ao vídeo**: o PNG entra na timeline durante o reels inteiro, na parte de baixo. Para mudar depois, selecione o rodapé e use **Edit footer in generator**. A aba usa a cópia em `rodape/`, com o próprio banco de logos em `rodape/logos/`. Para usar um gerador publicado à parte no mesmo site, preencha `"geradorRodape"` em `dados/config.json` (por exemplo, `"../rodape-whitelabel/"`).

**Projetos**
- **Salvamento automático:** o programa salva o projeto sozinho no navegador a cada mudança e guarda os **5 últimos**. Os vídeos não são gravados (nem o original, nem vídeos sobrepostos); imagens e áudios pequenos vão junto.
- **Abrir projeto** (ícone à esquerda): abre um popup com os 5 projetos recentes e uma área para **soltar o .zip** de um projeto salvo (ou clicar para escolher).
- **Mídia offline:** ao abrir um recente, os vídeos aparecem como offline. O vídeo original mostra um aviso vermelho no preview com **Localizar vídeo**; mídias offline ficam vermelhas na timeline e na barra da esquerda, e um clique nelas abre a escolha do arquivo. Importar um arquivo com o mesmo nome e tamanho, ou tê-lo no banco de mídias, religa sozinho. Com o original offline dá para ver e ajustar a timeline, mas não exportar.
- **Salvar projeto** (ícone à esquerda) gera um pacote `.zip` com a edição inteira: cortes, letterings, legendas, mídias, trilha e as transcrições já feitas. O vídeo original é opcional, já que costuma ser grande.
- **Abrir projeto** (ícone à esquerda, ou soltar o `.zip` no preview) restaura tudo. Se o vídeo original não estiver no pacote, o app pede para escolher o vídeo de novo.

**3. Exportar** (botão brilhante no canto superior direito: **segure 0,3 s**; o botão enche, um som sobe de tom e o popup abre no fim. Soltar antes cancela. No teclado, segure Enter ou Espaço.)
- Escolha os formatos (um, dois ou os três) e gere um MP4 (H.264) de cada, com o áudio dos cortes mixado com a trilha. Cada formato aparece com o próprio botão de baixar.
- **Exportar para o Premiere** gera um `.zip` com uma sequência por formato em XML (Final Cut Pro 7, que o Premiere importa) com cortes, enquadramento, mídias, opacidade, fades e trilha. Vão junto os letterings renderizados em `.mov` com transparência, as legendas em `legendas.srt` e um `LEIA-ME.txt`. No Premiere, use Arquivo › Importar no `.xml` e "Vincular mídia" apontando para a pasta descompactada.
- Use o **Chrome ou o Edge no computador**. No Windows e no Mac o áudio sai em AAC. Em navegadores sem AAC, sai em Opus.

## Assets (letterings e mídias)

O ícone **Assets**, à esquerda, tem duas abas:

- **Letterings:** o banco compartilhado, descrito abaixo.
- **Transições:** o stinger em sete cores (roxo, vermelho, azul, amarelo, verde, laranja e coral). São transições prontas que vêm com o site (iguais para todos), com transparência e um arquivo por formato. **Use** coloca a transição por cima do corte mais próximo do cursor. Para incluir outra, ponha os arquivos em `assets/transicoes/` (WebM VP9 com transparência) e registre em `dados/assets.json`.
- **Mídias do site:** no alto da aba Mídias ficam as mídias que vêm com o site, iguais para todos. A lista vem vazia. **Use** coloca a vinheta no cursor com o arquivo certo em cada formato e o som numa camada de áudio. Para incluir outras, ponha os arquivos em `assets/midias/` e registre em `dados/assets.json`.
- **Mídias:** um banco de mídias só seu, **salvo neste navegador** (não vai para o GitHub). Solte ou escolha vinhetas, logos e trilhas; elas ficam guardadas e **Use** coloca a mídia no projeto, no cursor da timeline. O espaço depende do navegador; se um arquivo não couber, o app avisa. Limpar os dados do navegador apaga o banco de mídias e os projetos recentes.

### Banco de letterings

**Neste navegador (sem configurar nada).** **Save to library** guarda o lettering neste navegador, com a etiqueta "this browser only". Dá para usar, alterar e apagar.

**No GitHub (para todos).** O banco compartilhado é o arquivo `dados/letterings.json`. Quem abre o site vê a lista; para gravar:

1. No GitHub, abra **Settings › Developer settings › Fine-grained tokens** e crie uma chave com acesso só a este repositório e a permissão **Contents: Read and write**.
2. No editor, abra **Assets › Letterings › Admin area**, confira o repositório e a branch, cole a chave e conecte.
3. **Upload the ones saved only in this browser** envia ao GitHub o que já estava salvo no navegador.

Cada mudança vira um commit. A chave fica só no navegador de quem conectou: nunca a coloque nos arquivos do site. Se o repositório for público, os nomes e números de CRM salvos nele também são.

**Um banco para várias ferramentas.** Preencha `"repo"` (`usuario/repositorio`, público) e `"branch"` em `dados/config.json`, com o mesmo valor aqui e no Gerador de Lettering.

## Colocar a sua identidade

- **Nome e ícones:** `index.html` e a pasta `assets/`.
- **Cores da interface:** `tema/tokens.css`.
- **Cores prontas do lettering:** `BRANDS`, em `js/lettering-engine.js` e `lettering/script.js` (deixe os dois iguais).

## Publicar no GitHub Pages

Em **Settings › Pages**, escolha **Deploy from a branch**, a branch publicada e a pasta `/ (root)`. Contas gratuitas do GitHub só publicam o Pages de repositórios públicos.

Não tem build nem dependências para instalar.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `js/parser.js` | Lê a lista de cortes em texto livre |
| `js/compose.js` | Monta cada quadro (usado no preview e na exportação, então o resultado é idêntico) |
| `js/player.js` | Preview em tempo real (dois `<video>` alternados para emendas sem engasgo) |
| `js/export.js` | Exportação quadro a quadro com WebCodecs + `lib/mp4-muxer.mjs` |
| `js/mp4audio.js` + `js/mainaudio.js` | Leitura do áudio por trechos em MP4/MOV (índice do arquivo + decodificação só do que é usado) |
| `js/convert.js` | Conversor de vídeo grande: lê o índice do MP4/MOV, decodifica, reduz e codifica de novo, gravando no disco do navegador |
| `js/audio.js` | Forma de onda e mixagem (cortes + trilha com fades) |
| `js/lettering-engine.js` | Motor de layout e animação copiado do Gerador de Lettering |
| `js/reframe.js` | Detecção de rosto (MediaPipe) para o enquadramento automático |
| `js/premiere.js` + `js/mov.js` | Exportação para o Premiere (FCP7 XML, letterings em QuickTime Animation com alfa, SRT) |
| `lettering/` | Cópia do Gerador de Lettering, usada na aba Lettering. Para atualizar, copie de novo os arquivos de lá e mantenha `../tema/` no `index.html` |
| `rodape/` | Cópia do Gerador de Rodapé, usada na aba Footer. Para atualizar, copie de novo os arquivos de lá e mantenha `../tema/` e `data-pasta="rodape/"` no `index.html` |
| `js/letterdb.js` | Banco de letterings: leitura, adicionar, alterar e excluir, no navegador ou no GitHub |
| `dados/letterings.json` · `dados/config.json` | O banco de letterings e a configuração do site (banco central e endereço dos geradores) |
| `js/store.js` | Armazenamento no navegador: projetos recentes (salvamento automático) e banco de mídias |
| `js/project.js` | Salvar e abrir projetos (pacote .zip sem compressão, lido direto do arquivo) |
| `js/captions.js` + `js/transcribe-worker.js` | Legendas automáticas: transcrição com Whisper (Transformers.js) num Worker, cache e agrupamento das palavras |

## Limites

- Os projetos recentes e o banco de mídias ficam só neste navegador e neste computador. Para levar um projeto para outra máquina, salve o .zip.
- No artefato do Claude o banco do GitHub e a Groq ficam bloqueados: letterings salvos lá ficam só naquela visualização.
- **Conversor:** o vídeo convertido fica no armazenamento privado do navegador e é apagado na conversão seguinte; para guardar, use **Baixar o otimizado**. Um projeto reaberto depois (recente ou .zip) lembra só do vídeo usado na edição: para exportar de novo a partir do original, importe o original outra vez. O export para o Premiere usa o vídeo da edição. Sem o armazenamento do navegador (janela anônima, artefato), a conversão só funciona para saídas de até cerca de 1,2 GB.
- **Vídeos longos (testado com 3 horas):** em MP4 e MOV o áudio é lido só nos trechos dos cortes, direto do arquivo, sem carregar o vídeo inteiro (AAC pelo WebCodecs, PCM convertido direto). Abrir um arquivo de 3 horas leva menos de 1 segundo e usa poucos MB de memória. Outros formatos (WebM, MKV) ainda decodificam o áudio inteiro e ficam limitados a arquivos de até ~1,6 GB.

### Transcrição pela Groq (opcional)

Na janela Importar vídeo, o seletor de legendas tem duas opções da **Groq** (Whisper Large v3 e Large v3 Turbo), que transcrevem na nuvem, com mais precisão e mais rápido que no navegador. O plano grátis da Groq não pede cartão: crie a chave em [console.groq.com/keys](https://console.groq.com/keys), cole no campo que aparece e clique em **Testar chave**. A chave fica guardada só neste navegador. Com essa opção, só o áudio dos cortes (não o vídeo) é enviado à Groq. Se o limite por minuto do plano grátis for atingido, o app espera e continua sozinho.
