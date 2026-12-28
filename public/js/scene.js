(function (root, factory) {
  'use strict';
  var compose = (typeof module === 'object' && module.exports) ? require('./compose') : root.Compose;
  var view = (typeof module === 'object' && module.exports) ? require('./view') : root.View;
  var api = factory(compose, view);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Scene = api;
}(typeof window !== 'undefined' ? window : this, function (Compose, View) {
  'use strict';

  // Tudo em celulas da arte @4x. A sala tem 512 x 384 celulas, o que da
  // exatamente 1024 x 768 pixels com 2 pixels por celula.
  var ROOM_W = 512;
  var ROOM_H = 384;
  var WALL_H = 56;
  var COLS = 4;
  var ROWS = 3;
  var DESK_W = 56;
  var DESK_XS = [132, 222, 326, 416];
  var ROW_PITCH = 100;
  var FIRST_DESK_Y = 112;
  var DOOR_X = -12;
  var DOOR_Y = 182;
  var AISLE_X = 100;
  var CENTER_AISLE_X = 290;
  // O corpo de um boneco em pe tem 32 celulas de largura, mas os pixels dele
  // ficam em x+3..x+28 (o resto e transparente, e a linha de contorno ja vai
  // inclusa): a folga e o que deixa duas faixas caberem no corredor do meio.
  var BODY_W = 32;
  var BODY_LEFT = 4;
  var BODY_RIGHT = 27;
  // O corredor do meio tem duas faixas (48 celulas para dois corpos de 32): quem
  // passa por tras fica coberto pela metade, mas na ordem certa. O da esquerda tem
  // UMA faixa so: a caixa de 32 celulas do boneco encosta na primeira mesa (x=132)
  // e uma segunda faixa (x=68) cairia em cima do sofa, do bufete e do bebedouro —
  // o corredor passa na frente desses moveis, nao por dentro deles.
  var CENTER_LANES = [279, 293];
  // Na faixa por tras da propria fileira a segunda faixa anda 8 celulas acima.
  var LANE_FEET_GAP = 8;
  // Quem entra pela porta enquanto outro boneco ainda esta saindo dela comeca
  // mais para fora da tela, para nao entrar em cima dele.
  var DOOR_GAP = 44;

  // Temas de cor do escritorio (padrao "tokyo-night").
  var THEMES = {
    'tokyo-night': {
      wall: '#1a1b26',
      trim: '#414868',
      carpet: '#24283b',
      carpetLight: '#303448',
      carpetDark: '#1a1c2a',
      rugFill: '#212538',
      rugEdge: '#2f354d',
      loungeFill: '#2b273c',
      loungeEdge: '#3e3854',
      steam: '#a9b8dc',
      sleepZ: '#7dcfff',
      attention: '#e0af68',
      replied: '#7aa2f7',
      thinking: '#a9b1d6',
      label: '#a9b1d6',
      notice: '#767da6',
      balloon: '#1f2335',
      repliedInk: '#c0caf5'
    },
    midnight: {
      wall: '#0d0f17',
      trim: '#262b40',
      carpet: '#121521',
      carpetLight: '#191d2e',
      carpetDark: '#0b0d14',
      rugFill: '#151928',
      rugEdge: '#232942',
      loungeFill: '#191624',
      loungeEdge: '#2a253d',
      steam: '#8ea6c8',
      sleepZ: '#65a8d6',
      attention: '#c99754',
      replied: '#6384cc',
      thinking: '#8b93b8',
      label: '#8b93b8',
      notice: '#61688a',
      balloon: '#131624',
      repliedInk: '#a5b0d6'
    },
    nord: {
      wall: '#242933',
      trim: '#4c566a',
      carpet: '#2e3440',
      carpetLight: '#3b4252',
      carpetDark: '#232831',
      rugFill: '#2b313c',
      rugEdge: '#434c5e',
      loungeFill: '#323846',
      loungeEdge: '#4c566a',
      steam: '#d8dee9',
      sleepZ: '#88c0d0',
      attention: '#ebcb8b',
      replied: '#81a1c1',
      thinking: '#d8dee9',
      label: '#d8dee9',
      notice: '#8fa1b3',
      balloon: '#262b36',
      repliedInk: '#eceff4'
    },
    'amber-dark': {
      wall: '#1b1612',
      trim: '#4a3a2d',
      carpet: '#241d17',
      carpetLight: '#30271f',
      carpetDark: '#191410',
      rugFill: '#211a14',
      rugEdge: '#3d3025',
      loungeFill: '#2c221a',
      loungeEdge: '#4a392b',
      steam: '#e8d5b8',
      sleepZ: '#d9a86c',
      attention: '#f0b860',
      replied: '#c9925a',
      thinking: '#d9c5b2',
      label: '#d9c5b2',
      notice: '#9e8a78',
      balloon: '#1f1914',
      repliedInk: '#f0dec8'
    },
    light: {
      wall: '#dfe4ee',
      trim: '#9aa5be',
      carpet: '#cfd6e4',
      carpetLight: '#dce2ee',
      carpetDark: '#bcc5d6',
      rugFill: '#c2cbdc',
      rugEdge: '#9eaac2',
      loungeFill: '#c7c2d6',
      loungeEdge: '#a29bb8',
      steam: '#f2f6ff',
      sleepZ: '#3d6ea8',
      attention: '#b56e12',
      replied: '#3a66b0',
      thinking: '#36415c',
      label: '#2a3042',
      notice: '#525c75',
      balloon: '#eef2f9',
      repliedInk: '#2a3042'
    }
  };
  var COLORS = THEMES['tokyo-night'];
  var VALID_VIEWS = { niteroi: 1, tokyo: 1, paris: 1, nyc: 1, cairo: 1, space: 1, none: 1 };

  // Traducao dos textos de balao (session.doing vem em pt-BR do servidor).
  var DOING_I18N = {
    en: {
      respondeu: 'replied',
      'esperando você': 'waiting for you',
      erro: 'error',
      pensando: 'thinking',
      arrumando: 'tidying up',
      carregando: 'loading',
      subtarefa: 'subtask',
      trabalhando: 'working'
    },
    es: {
      respondeu: 'respondió',
      'esperando você': 'esperándote',
      erro: 'error',
      pensando: 'pensando',
      arrumando: 'ordenando',
      carregando: 'cargando',
      subtarefa: 'subtarea',
      trabalhando: 'trabajando'
    }
  };

  // A cor de cada agente na plaquinha da mesa.
  // A cor de cada agente na plaquinha e no brilho do monitor. O teal do Bionic e o
  // mesmo --green do painel: na sala nao ha outra cor fria sobrando, e o verde-acido
  // gritaria ao lado do azul, do roxo e do ambar pastel que os outros tres usam.
  var AGENT_COLORS = { qoder: '#7aa2f7', antigravity: '#bb9af7', claude: '#e0af68', bionic: '#73daca' };

  // A plaquinha fica pendurada na beirada da mesa, nao em cima do tampo: a linha 20
  // cai na regua de baixo do tampo (a quina clara e a 28 da arte), liberando as linhas
  // 123..131 para o teclado do ajudante, que precisa das maos em cima das teclas.
  var PLATE_Y = 20;
  var PLATE_H = 9;
  var PLATE_TEXT = 5.5;

  // O nome do chat fica embaixo da mesa e sempre dentro da largura dela: uma
  // linha quando cabe; senao, duas linhas com a letra encolhida. Nunca corta.
  var LABEL_TOP = 33;
  var LABEL_SIZE = 8;    // 16 px
  var LABEL_MIN = 5.5;   // 11 px: uma linha
  var LABEL_MIN2 = 5;    // 10 px: duas linhas
  var LABEL_FLOOR = 1;   // 2 px: ultimo recurso, para o nome nunca ser cortado

  // O que cada estado do Clawd vira na cena.
  var WORKING = { working: 1, executing: 1, juggling: 1 };
  var NEEDS_ACTION = { error: 1, notification: 1 };
  var REPLIED = { attention: 1 };

  var TYPING_MS = 125;
  var FAST_MS = 33;      // ~30 fps: andando, sentando ou folha voando
  var WORK_MS = 50;      // ~20 fps: trabalhando / brilho pulsando
  var SLOW_MS = 100;     // 10 fps: esperando, pensando, cochilando
  var SETTLE_MS = 260;   // acomodar na cadeira ao sentar
  var PULL_MS = 380;     // puxar a cadeira antes de sentar
  var TOKEN_POP_MS = 450;// folhinha voando para a pilha
  var WALK_ACCEL = 0.00025; // aceleracao suave (celulas/ms^2)
  var WALK_DECEL_DIST = 18; // distancia em que comeca a frear antes do destino
  var WALK_STEP_CELLS = 12; // 96 celulas / 8 quadros = 12 celulas por quadro
  var CLOCK_CX = 46;     // centro do wall_clock (x=32+14, y=8+14)
  var CLOCK_CY = 22;
  // O brilho do monitor de quem trabalha: acende em 400 ms, apaga em 600 ms,
  // pulsa devagar e fica fraco (conforto visual).
  var GLOW_IN_MS = 400;
  var GLOW_OUT_MS = 600;
  var GLOW_PULSE_MS = 1800;
  var GLOW_BASE = 0.4;
  var GLOW_SWING = 0.1;
  var GLOW_TYPE = 0.06;
  var GLOW_BANDS = [0.6, 0.45, 0.3, 0.18, 0.08];
  var GLOW_BAND_H = 4;
  var MONITOR_X = 11;  // coluna do monitor no sprite da mesa
  var MONITOR_W = 34;
  var Z_CYCLE_MS = 2400;
  var Z_RISE_MS = 2000;
  var Z_MAX_RISE = 4;
  var THOUGHT_MS = 1200;

  // O balao do que o chat esta fazendo fica em cima da cabeca, entre o boneco e
  // o nome da mesa de cima. O "!" de quem precisa do usuario pulsa devagar.
  var BALLOON_TOP = 54;
  var BALLOON_H = 12;
  var BALLOON_MAX = 72;
  var BALLOON_TEXT = 5.5;
  var BLINK_MS = 1200;

  // Vida fora da mesa: cochila parado ha 15 s, levanta e passeia depois de
  // 3 minutos sem atividade, e volta assim que o chat volta a trabalhar.
  var DOZE_MS = 15000;
  var IDLE_MS = 180000;
  // A animacao de caminhar do pixtuoid: 8 quadros de 220 ms, andando 24 pixels
  // da arte 1x (96 celulas da @4x) a cada ciclo.
  var WALK_MS = 220;
  var WALK_SPEED = 96 / (8 * WALK_MS);
  var WALK_FRAMES = 8;
  // Cedencia no corredor. A silhueta do boneco mede 24 colunas (4..27 do corpo), entao
  // dois no mesmo rastro precisam de ~22 celulas de folga para nao virarem um so e para
  // os crachas do peito nao se cruzarem. `YIELD_SIDE` e o que conta como "no mesmo
  // rastro": as duas faixas do corredor do meio ficam a 14 celulas, e e de proposito que
  // elas NAO se bloqueiem — dois boneco lado a lado em faixas vizinhas tem os crachas a
  // 14 de distancia (a placa mais larga faz 13), entao se veem os dois numeros. Bloquear
  // a faixa vizinha tambem travava a sala inteira: quem para num ponto do corredor
  // virava um muro que ninguem mais passava.
  var YIELD_GAP = 22;
  var YIELD_SIDE = 10;
  // Caixa do espaco pessoal na travesia, em celulas. O criterio da regua para "os dois
  // crachas se cruzam" e |dx| < 14 e |dfundo| < 12; um dedo de folga de cada lado e os
  // dois numeros seguem legiveis. Uma circunferencia nao serve: o canto da caixa faz 18
  // de raio, entao ela deixaria passar pares já sobrepostos.
  var BADGE_X = 15;
  var BADGE_F = 13;
  // Quanto tempo ele espera atras de um boneco antes de o parado ceder o lugar e voltar
  // para a mesa, ou antes de ele mesmo passar (so quem tem menos caminho ate o destino).
  // Sem isso, um unico boneco estacionado na faixa do corredor (janela central, ponto do
  // meio) segura a sala atras dele para sempre.
  var BLOCK_PATIENCE_MS = 1400;
  // Sem ponto livre o boneco fica onde esta e tenta de novo depois — antes o fallback
  // incondicional mandava todos para o bufe, que era o lugar mais cheio da sala.
  var WANDER_RETRY_MS = 2600;
  // Os bonecos entram e saem pela borda esquerda da tela.
  var ENTER_X = -36;
  // Quantos "tokens" de trabalho cada altura da pilha na mesa representa.
  var TOWER_STEPS = [4, 16, 48];

  // Glifos de 1 pixel da arte base; cada pixel vale 4 celulas da arte @4x.
  var SLEEP_Z = ['##', '.#', '##'];
  // O "!" de dentro do balao e menor: cada pixel vale 2 celulas.
  var SMALL_MARK = ['.#.', '.#.', '.#.', '...', '.#.'];

  // Fonte 5x7 de um pixel por celula para o numero da mesa. O digito de 3x5 e o que
  // a camisa ja usava: a 2 px por celula no iPad 2 ele vira textura, entao o cracha
  // dobra a altura (10x14 px no aparelho) e passa a caber no maximo dois digitos.
  var DIGIT_FONT = {
    '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
    '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '####.'],
    '3': ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'],
    '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    '5': ['#####', '#....', '#....', '####.', '....#', '#...#', '.###.'],
    '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
    '7': ['#####', '....#', '...#.', '..#..', '..#..', '..#..', '..#..'],
    '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..']
  };
  var TAG_PLATE = '#e9e6dd';
  var TAG_INK = '#1a1a22';
  var TAG_W = 5;
  var TAG_GAP = 1;
  var TAG_PAD = 1;
  var TAG_H = 9;

  // SHIRT_CX e o eixo do corpo (a silhueta mede 4..27 em todos os quadros, centro
  // 15,5), nao o centro da faixa da camisa — o braco direito da pack e desenhado com
  // a rampa mais escura do slot B, entao a faixa 6..19 fica 3 celulas para tras.
  // SHIRT_TOP e a linha do peito: o torso andando tem 28..37 limpo na frente e nas
  // costas, e a placa de 9 linhas fica 28..36, longe da gola e da barra da camisa.
  var SHIRT_CX = 15;
  var SHIRT_TOP = 28;

  // O cracha da mesa vai na traseira do monitor, no eixo da mesa (MONITOR_X 11 +
  // MONITOR_W 34 / 2). No painel da frente nao cabe: a plaquinha do agente e centralizada
  // no mesmo eixo e com o nome `antigravity` ela mede da coluna 1 a 54, ou seja, o painel
  // inteiro. Na traseira fica livre de tudo — o brilho do monitor e os Z sobem acima da
  // linha 0, a pilha de tokens comeca na coluna 40 e a caneca esta na 8 — e o numero
  // continua visível com a mesa vazia, ocupada ou com o dono de costas.
  var DESK_TAG_CX = 28;
  var DESK_TAG_TOP = 1;

  // O prisma de mesa da side task: um cartao dobrado em pe no tampo, do lado
  // esquerdo do monitor, com SIDE / TASK em duas linhas. Diz "task" e não "desk"
  // porque a cena inteira já é feita de mesas: o que distingue esta mesa é o tipo de
  // trabalho dela, e "side task" é o nome que o próprio app dá à janela. Medido na
  // mesa desenhada
  // (arte 56x36 em dx,dy-4): a base fica na linha dy+12 (a plaquinha do agente
  // comeca em dy+15) e o cartao encosta no monitor — um cartao de mesa de verdade
  // fica na frente do pe da tela, nao flutuando na madeira. O pe do abajur fica
  // atras do cartao, que e o canto dele numa mesa de verdade. O boneco sentado nao
  // tape nada: a mesa (e o prisma) desenham depois dele.
  //
  // As letras NAO usam `target.text`: no navegador aquilo e a fonte do sistema
  // (Arial) e a 3,2 celulas = 6 px no iPad 2 vira mancha, e no render do PC os
  // pontos de 0,64 celula caem em 1,28 px — metade ligada, metade desligada, o que
  // desenha cunhas e triangulos dentro das letras. Aqui cada ponto do glifo e uma
  // celula de arte inteira: 2 px nitidos no tablet, iguais nos dois desenhadores.
  var PRISM_FONT = {
    S: ['.##', '#..', '.#.', '..#', '##.'],
    I: ['###', '.#.', '.#.', '.#.', '###'],
    D: ['##.', '#.#', '#.#', '#.#', '##.'],
    E: ['###', '#..', '##.', '#..', '###'],
    K: ['#.#', '##.', '#..', '##.', '#.#'],
    T: ['###', '.#.', '.#.', '.#.', '.#.'],
    A: ['.#.', '#.#', '###', '#.#', '#.#']
  };
  var PRISM_GLYPH_W = 3;
  var PRISM_GLYPH_H = 5;
  var PRISM_GAP = 1;
  var PRISM_LINE1 = 1;   // linhas dentro da face, contadas do topo do cartao
  var PRISM_LINE2 = 7;
  var PRISM_W = PRISM_GLYPH_W * 4 + PRISM_GAP * 3 + 2;   // 17
  var PRISM_H = PRISM_LINE2 + PRISM_GLYPH_H + 1;         // 13
  var PRISM_LX = 1;    // coluna no tampo, a partir de dx
  var PRISM_LY = 12 - PRISM_H;   // base em dy+12, o mesmo lugar de antes
  var PRISM_BACK = '#b8b2a4';
  // Carregado na mao: a mesma ancora dos objetos que o sub leva (14 celulas acima da
  // linha dos pes), so que pelo lado direito, onde a silhueta termina na coluna 27.
  var PRISM_HX = 24;
  var PRISM_HY = 14;

  var DECOR = [
    { sprite: 'plant', x: 4, y: 28 },
    { sprite: 'wall_clock', x: 32, y: 8 },
    { sprite: 'notice_board', x: 452, y: 10 },
    { sprite: 'plant_flower', x: 484, y: 32 }
  ];

  // Moveis colados na parede ou longe de qualquer caminho: vao na camada fixa da
  // sala e nunca precisam de ordem de profundidade.
  var WALL_FIXTURES = [
    { sprite: 'coat_rack', x: 6, y: 114 },
    { sprite: 'plant_tall', x: 6, y: 204 },
    { sprite: 'bookshelf', x: 12, y: 326 },
    { sprite: 'printer', x: 482, y: 136 },
    { sprite: 'plant_tall', x: 486, y: 332 }
  ];

  // Moveis no chao por onde alguem passa: cada um tem a linha da sua frente
  // (o ultimo pixel + 1). Quem tem os pes acima dessa linha passa atras dele e e
  // desenhado antes; quem tem os pes abaixo passa na frente. `front` e medido no
  // sprite, nao no quadro (as bordas sao transparentes).
  var FLOOR_FIXTURES = [
    { sprite: 'pantry_small', x: 10, y: 62, front: 94 },
    { sprite: 'desk_cup', x: 30, y: 70, front: 94 },
    { sprite: 'water_cooler', x: 92, y: 60, front: 96 },
    { sprite: 'meeting_table', x: 34, y: 304, front: 324 },
    { sprite: 'floor_lamp', x: 0, y: 250, front: 298 }
  ];

  // O sofa e uma unidade propria: as costas, quem esta sentado nele, a frente dos
  // assentos por cima das pernas e o "Z" de quem cochila. As tres almofadas tem o
  // centro em x 32, 55 e 78 (o sprite comeca em x=16 e as divisoes estao nas
  // colunas 27/28 e 51/52), entao o x de cada boneco e 16, 39 e 62.
  // A superficie da almofada e a linha 14 do sprite (y 280). O boneco sentado tem
  // o quadril na linha 35, entao ele e desenhado em y = 244 - rise. De pe, os pes
  // na linha 292 dao a cabeca exatamente no mesmo y (292-48+12 = 244+12): quando o
  // quadro troca de "em pe" para "sentado" a cabeca nao se mexe uma celula.
  var SOFA_X = 16;
  var SOFA_Y = 266;
  var SOFA_FRONT = 294;
  var SOFA_W = 80;
  // Linha de pes de quem passa NA FRENTE do sofa: um dedo depois da almofada
  // (294) e antes do balcao da reuniao (304). E por ai que se entra na almofada,
  // na vertical, em vez de atravessar o retangulo do sofa de lado.
  var SOFA_APPROACH_FEET = 300;
  var SOFA_SEATS = [16, 39, 62];
  var SOFA_SEAT_FEET = 292;
  var SOFA_SEAT_TOP = 244;
  // A frente das almofadas (linhas 15..27 do sprite) e o que cobre as pernas.
  var SOFA_CUSHION_ROW = 15;
  // A pack nao desenha coxa em pose sentada: o `seated` para na barra da camisa, na
  // linha 36 das 40. O chao do sofa e a linha 294, entao vao 14 linhas entre a
  // cintura e o pe — e e exatamente o tamanho do bloco de perna, que comeca na
  // propria barra da camisa do quadro em pe. Menos que isso deixa buraco entre o
  // joelho e a cintura; mais nao cabe porque o pe tem que pisar o chao.
  var SEATED_HEM_ROW = 36;
  var SOFA_LEG_ROWS = SOFA_FRONT - SOFA_SEAT_TOP - SEATED_HEM_ROW;

  // O sub senta na quina direita da mesa, de PERFIL, virado para o oeste - para a
  // mesa mesma - e apoia as duas maos no teclado. A grade `sub_desk` tem 32 colunas
  // porque o corpo inteiro cabe no perfil: a cabeca nas 5..21, o tronco nas 3..23, a
  // coxa indo para o oeste nas 4..21 e a canela caindo nas 4..7. O numero
  // 44 e o recuo 17 vem do sheet docs/sub-perfil.png: e onde as maos (cols 0..7,
  // linhas 29..33) caem em cima das teclas (sala 168..183, linhas 126..130) e o pe
  // (linhas 45..47) ainda pisa a linha dy+32, o mesmo chao da pose antiga.
  var SUB_SEAT_COL = 44;
  var SUB_SEAT_DROP = 17;
  // O pe do sub sentado pisa a linha dy+32, uma abaixo da base da arte da mesa; a
  // chegada usa o mesmo numero para o sentar nao dar salto.
  var SUB_SEAT_FEET = 25;
  // O banquinho (14 de largura) e centralizado no quadril do perfil, que e a coluna
  // 12 da grade: 12 - 7 = 5. Ele vai atras do corpo, entao so a aba do assento e as
  // pernas aparecem, embaixo da coxa.
  var SUB_STOOL_COL = 5;
  var SUB_STOOL_ROW = 24;
  // O caminho e desenhado nos quadros `walking_*`, cujo pe ocupa as colunas 7..23
  // (centro 15). O pe do perfil sentado ocupa as 0..7 (centro 3,5), entao a coluna do
  // passo e o recuo do assento menos a diferenca dos dois centros: 44 - 11,5 = 32,5.
  // Assim o sentar nao desloca o pe de lado, medido na sala real pelo check-scene.
  var SUB_WALK_COL = SUB_SEAT_COL - 12;
  // O supervisor fica em pe AO LADO da mesa, na quina oeste, de bracos cruzados. Yury
  // pediu em 2026-12-27, com o print da sala marcando o chao a esquerda da mesa 1: "tenta
  // colocar o sup mais pra ali no quadrado...em um ponto que fique mais visualmente
  // perceptivel que ela esta vigiando aquele trabalho". As duas medidas que definem o
  // lugar: (a) atras do tampo (coluna 2, rodada anterior) a cabeca dele caia embaixo do
  // balao de estado, que e desenhado DEPOIS dele no passe da mesa — ele virava uma cabeca
  // cortada; em -20 a cabeca (colunas 120..135 da sala) fica a OESTE do balao, que ate no
  // pior caso medido (72 colunas, o teto BALLOON_MAX com `esperando voce` urgente) comeca
  // na 124, e as linhas 68..79 dele ficam abaixo da borda de baixo do balao (69). (b) para
  // ele ler "de pe do lado da mesa" e nao "flutuando atras", os pes desceram de `dy - 2`
  // para `dy + 4`: assim a perna direita afunda oito colunas na quina do tampo (a mesa,
  // pintada depois, corta o sapato) e ele fica dez linhas A FRENTE da faixa de passagem da
  // fileira (`dy - 6`), o que so reforça a ordem de pintura — quem anda sai no passe dos
  // pes, antes dele. O corpo visivel (colunas 4..27 da grade) e 116..139: oito colunas de
  // folga do bebedouro (96..108) e o teclado (174..189), a pilha (172..187) e o sub
  // (176..207) continuam a leste sem encostar nele.
  var SUP_STAND_COL = -20;
  var SUP_STAND_FEET = -4;
  // O ritmo do aceno de quem so esta olhando: mais lento que o de quem trabalha,
  // porque o supervisor nao faz nada, ele confere.
  var SUP_NOD_MS = 3200;
  // A marca `tower` da arte cai nas colunas 44..59, quatro colunas fora da mesa,
  // que acaba na 55 — a pilha ficava flutuando sobre o chao. Recuada quatro
  // colunas ela cabe inteira no tampo, encostada na lateral do monitor.
  var TOWER_PULL = 4;
  // A coluna 44 centralizava o teclado de doze colunas exatamente embaixo das duas
  // maos do sub (sala 176..182) e da manga dele (183..187): medido na cena pronta,
  // zero das sessenta celulas do teclado sobrava — o que o iPad mostra era uma mao
  // sobre a madeira, e madeira escura tem quase a cor da pele. Trinta e seis poe o
  // corpo do teclado em 169..182, com sete colunas de tecla livres a oeste das maos.
  var KB_COL = 36;
  var KB_MS = 420;
  // A linha 12 punha as teclas na beirada de tras do tampo (sala 120..124), acima do
  // ombro de quem esta sentado na quina — nenhum braco alcancava sem ficar reto para
  // o alto. Na 18 o teclado cobre exatamente a faixa das maos do sub (sala 126..130),
  // entao as duas maos pousam em cima das teclas e nao ao lado delas; para isso a
  // plaquinha do agente saiu do tampo (ver PLATE_Y), porque ela desenha depois e
  // tapava o teclado inteiro — medido na sala pronta: 0/60 celulas de teclado visiveis.
  // A pilha de tokens (base na 124) fica atras das maos.
  var KB_ROW = 18;

  // O cafe fumega: a arte ja traz tres pixels de fuma (coluna 16, linhas 25..27)
  // acima da caneca. A cena emenda a trilha ali (linha 24) e sobe: um pixel a cada
  // STEAM_MS, nunca um pixel novo a cada quadro. Fixo em alpha por altura, sem
  // piscar — o que muda e a posicao, nao o brilho.
  var STEAM_MS = 200;
  var STEAM_STEPS = 7;
  var STEAM_X = 16;
  var STEAM_Y = 24;
  var SIP_MS = 3400;

  // Cada ponto do passeio e de uma pessoa so (`spotTaken`): o dono reserva o ponto na
  // hora que sorteia, antes mesmo de chegar, e so libera quando volta para a mesa ou
  // sai da sala. O sofa e a unica excecao porque a arte tem tres almofadas, cada uma
  // com o seu dono. Medido com a sala cheia de ociosos, o balcao do cafe/agua
  // acumulava 31176 pares de boneco em cima de boneco porque nenhum ponto tinha dono.
  var WANDER_SPOTS = [
    { name: 'coffee', x: 44, feet: 106, dx: 0, dy: -1, kind: 'coffee', minPause: 5000, maxPause: 8500 },
    { name: 'water', x: 84, feet: 106, dx: 0, dy: -1, kind: 'stand', minPause: 3500, maxPause: 6500 },
    { name: 'window_left', x: 64, feet: 100, dx: 0, dy: -1, kind: 'stand', minPause: 5500, maxPause: 9000 },
    { name: 'window_center', x: 284, feet: 86, dx: 0, dy: -1, kind: 'stand', minPause: 5500, maxPause: 9500 },
    { name: 'sofa', x: 39, feet: SOFA_SEAT_FEET, dx: 0, dy: -1, kind: 'sofa', minPause: 9000, maxPause: 16000 },
    { name: 'bookshelf', x: 44, feet: 344, dx: -1, dy: 0, kind: 'stand', minPause: 4500, maxPause: 8000 },
    { name: 'coat_rack', x: 30, feet: 150, dx: -1, dy: 0, kind: 'stand', minPause: 3000, maxPause: 5500 },
    { name: 'aisle_mid', x: 280, feet: 224, dx: 0, dy: 1, kind: 'stand', minPause: 3000, maxPause: 5500 }
  ];

  function hash(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function isTypingBurst(actor, now) {
    var t = (now + actor.seed % 2600) % 2600;
    return t < 2150;
  }

  function typingFrame(actor, now) {
    if (!isTypingBurst(actor, now)) return -1;
    return Math.floor((now + actor.seed % (TYPING_MS * 2)) / 105) % 2;
  }

  // O teclado ja esta apoiado na mesa? Ele apoia KB_MS depois de sentar e leva de
  // volta quando e mandado embora, entao a mesa so desenha o teclado com o sub
  // sentado e com o apoio ja concluido.
  function kbPlaced(v, now) {
    return !!v && v.kind === 'sub' && v.mode === 'active' && (now - (v.activeAt || 0)) >= KB_MS;
  }

  // Os dois tipos de corpo que uma mesa pode ter ao lado dela, na ordem de chamada.
  var HELPER_KINDS = ['sub', 'sup'];
  var NO_VISITORS = [];

  function visitorsOf(actor) {
    return actor.visitors || NO_VISITORS;
  }

  // O corpo daquele tipo na mesa, ou null. Cada mesa tem no maximo um de cada.
  function visitorOf(actor, kind) {
    var list = visitorsOf(actor);
    for (var i = 0; i < list.length; i++) if (list[i].kind === kind) return list[i];
    return null;
  }

  // A mesa pede um corpo por tipo: tres subs e um sup viram dois bonecos, um de
  // cada, e a plaquinha mostra quantos tem de cada lado. Sem a lista vale o tipo
  // unico de sempre.
  function wantsKind(session, kind) {
    var list = session && session.helpers;
    if (list && list.length) {
      for (var i = 0; i < list.length; i++) if (list[i] === kind) return true;
      return false;
    }
    return !!session && session.helper === kind;
  }

  function countKind(session, kind) {
    var list = session && session.helpers;
    if (list && list.length) {
      var n = 0;
      for (var i = 0; i < list.length; i++) if (list[i] === kind) n++;
      return n;
    }
    return session && session.helper === kind ? 1 : 0;
  }

  function deskX(index) { return DESK_XS[index % COLS]; }
  function deskY(index) { return FIRST_DESK_Y + Math.floor(index / COLS) * ROW_PITCH; }
  // O boneco em pe fica com os pes na mesma linha do boneco sentado.
  function seatX(index) { return deskX(index) + 12; }
  function seatFeet(index) { return deskY(index) + 8; }
  // Corredores: o da esquerda (entre a parede e a ilha 1) e o do meio (entre as
  // duas ilhas). A "zona" de um corredor e a faixa de x em que o corpo inteiro
  // do boneco cabe fora das mesas.
  var ISLAND1_RIGHT = DESK_XS[1] + DESK_W;
  function zoneOf(x) {
    if (x <= AISLE_X) return 'left';
    if (x >= ISLAND1_RIGHT && x + BODY_W <= DESK_XS[2]) return 'center';
    return 'island';
  }
  // Por qual corredor se chega a um destino: o da esquerda para a porta, o cafe
  // e a metade esquerda da ilha 1; o do meio para o resto.
  function aisleZoneFor(x) {
    var zone = zoneOf(x);
    if (zone === 'island') return x < 205 ? 'left' : 'center';
    return zone;
  }
  // O x da faixa `lane` (0 ou 1) dentro do corredor.
  function aisleX(zone, lane) {
    return zone === 'left' ? AISLE_X : CENTER_LANES[lane ? 1 : 0];
  }
  // A linha de pes em que o boneco atravessa por tras das mesas da propria
  // fileira. Fica SEIS linhas acima do topo do sprite da mesa, e nao dentro dele:
  // o retangulo da mesa (36 linhas) e o que o boneco tem de pisar por fora. Com os
  // pes dentro do retangulo, a mesa e desenhada por cima e so sobra a cabeça — que
  // e exatamente o "passando por cima da mesa" que se via antes.
  function laneY(row) { return FIRST_DESK_Y + row * ROW_PITCH - 6; }
  function inBand(feet, row) {
    var y = FIRST_DESK_Y + row * ROW_PITCH;
    return feet >= y - 12 && feet <= y + 12;
  }
  // O retangulo do sofa no chao: 16..96 por 266..294. O corpo de um boneco em pe
  // (46 linhas) cabe inteiro ali dentro, e como a frente do sofa e a linha 294,
  // quem pisa essa faixa e desenhado ATRAS — vira uma cabeça passeando em cima da
  // almofada. Entao o caminho trata o retangulo como macico: atravessar por fora
  // (pelo corredor) e entrar na almofada pela frente, na vertical.
  function onSofaX(x) {
    return x + BODY_RIGHT >= SOFA_X && x + BODY_LEFT <= SOFA_X + SOFA_W;
  }
  function inSofaBand(feet) { return feet > SOFA_Y && feet <= SOFA_FRONT; }
  function crossesSofaBand(a, b) {
    return (a > SOFA_FRONT && b <= SOFA_Y) || (b > SOFA_FRONT && a <= SOFA_Y);
  }
  // Conserta o caminho: nenhum ponto (nem o de partida) pisa a faixa do sofa em
  // cima do sofa, e nenhum trecho atravessa a faixa de dentro para fora sem dar a
  // volta pelo corredor. O degrau final da almofada e a unica excecao — ele e na
  // vertical, vindo da frente (SOFA_APPROACH_FEET), e e o proprio sentar.
  function sofaSafe(fromX, fromFeet, pts) {
    var out = [];
    var ax = fromX;
    var af = fromFeet;
    if (inSofaBand(af) && onSofaX(ax)) {
      af = SOFA_APPROACH_FEET;
      out.push({ x: ax, feet: af });
    }
    for (var i = 0; i < pts.length; i++) {
      var bx = pts[i].x;
      var bf = pts[i].feet;
      // Almofada: o ultimo ponto pode ser o proprio assento, que fica dentro da
      // faixa. Nesse caso o degrau e acrescentado DEPOIS de subir para a frente do
      // sofa, na coluna da almofada — assim o sentar e sempre na vertical.
      var seat = i === pts.length - 1 && inSofaBand(bf) && onSofaX(bx);
      if (inSofaBand(bf)) {
        // Para de contar o x: um ponto na faixa faz o trecho ate ele atravessar a
        // almofada de lado, mesmo quando o ponto ja esta na direita do sofa.
        bf = SOFA_APPROACH_FEET;
      }
      if (crossesSofaBand(af, bf) && (onSofaX(ax) || onSofaX(bx))) {
        out.push({ x: AISLE_X, feet: af });
        out.push({ x: AISLE_X, feet: bf });
      }
      out.push({ x: bx, feet: bf });
      if (seat) out.push({ x: bx, feet: pts[i].feet });
      ax = bx;
      af = bf;
    }
    return out;
  }

  // Caminho em corredor: so anda na vertical dentro dos corredores e na
  // horizontal pela faixa de tras da fileira (ou dentro de um corredor). Nunca
  // pisa o retangulo de uma mesa nem o do sofa. `lane` (0 ou 1) escolhe a faixa
  // do corredor e a altura da faixa da fileira, para dois bonecos nao andarem um
  // em cima do outro.
  function route(fromX, fromFeet, toX, toFeet, row, lane) {
    return sofaSafe(fromX, fromFeet, routeRaw(fromX, fromFeet, toX, toFeet, row, lane));
  }

  function routeRaw(fromX, fromFeet, toX, toFeet, row, lane) {
    var x = fromX;
    var f = fromFeet;
    var pts = [];
    var fromZone = zoneOf(x);
    var toZone = zoneOf(toX);
    var laneFeet = laneY(row) - (lane ? LANE_FEET_GAP : 0);

    if (fromZone === 'island' && inBand(f, row) && inBand(toFeet, row)) {
      if (f !== laneFeet) pts.push({ x: x, feet: laneFeet });
      pts.push({ x: toX, feet: laneFeet });
      if (laneFeet !== toFeet) pts.push({ x: toX, feet: toFeet });
      return pts;
    }
    if (fromZone !== 'island' && fromZone === toZone) {
      if (f !== toFeet) pts.push({ x: x, feet: toFeet });
      pts.push({ x: toX, feet: toFeet });
      return pts;
    }

    var here = aisleX(fromZone, lane);
    var arrive = aisleX(aisleZoneFor(toX), lane);
    if (fromZone === 'island') {
      if (f !== laneFeet) { pts.push({ x: x, feet: laneFeet }); f = laneFeet; }
    } else {
      if (x !== here) { pts.push({ x: here, feet: f }); x = here; }
    }
    if (x !== arrive) {
      if (f !== laneFeet) { pts.push({ x: x, feet: laneFeet }); f = laneFeet; }
      pts.push({ x: arrive, feet: laneFeet });
      x = arrive;
      f = laneFeet;
    }
    if (toZone === 'island') {
      // A mesa fica na frente da faixa de tras, entao o assento so e alcancado por
      // cima: ele sobe para a faixa da fileira, atravessa atras das mesas e desce
      // na vertical para dentro do proprio assento. Descer de baixo (da frente da
      // mesa) faria o boneco atravessar o retangulo da mesa por dentro.
      if (f !== laneFeet) { pts.push({ x: x, feet: laneFeet }); f = laneFeet; }
      if (x !== toX) pts.push({ x: toX, feet: laneFeet });
    } else if (f !== toFeet) {
      pts.push({ x: x, feet: toFeet });
      f = toFeet;
    }
    pts.push({ x: toX, feet: toFeet });
    return pts;
  }

  function pathToDesk(fromX, fromFeet, desk, tx, tf, lane) {
    return route(fromX, fromFeet, tx, tf, Math.floor(desk / COLS), lane);
  }

  function pathToDoor(fromX, fromFeet, desk, lane) {
    return route(fromX, fromFeet, DOOR_X, DOOR_Y, Math.floor(desk / COLS), lane);
  }

  function setPath(entity, pts) {
    entity.waypoints = pts.slice(1);
    entity.goalX = pts[0].x;
    entity.goalFeet = pts[0].feet;
    // Quanto falta ate o fim do caminho, medido daqui: e o desempate da cedencia, o
    // boneco com menos caminho na frente passa primeiro e o outro espera.
    var left = distance(entity.x, entity.feet, pts[0].x, pts[0].feet);
    for (var i = 1; i < pts.length; i++) {
      left += distance(pts[i - 1].x, pts[i - 1].feet, pts[i].x, pts[i].feet);
    }
    entity.pathLeft = left;
    entity.pushing = false;
    entity.pushedMs = 0;
  }

  function towerLevel(tokens) {
    var level = 0;
    for (var i = 0; i < TOWER_STEPS.length; i++) {
      if (tokens >= TOWER_STEPS[i]) level = i + 1;
    }
    return level;
  }

  function sameSlots(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    var count = 0;
    var key;
    for (key in a) {
      if (Object.prototype.hasOwnProperty.call(a, key)) {
        if (a[key] !== b[key]) return false;
        count++;
      }
    }
    for (key in b) {
      if (Object.prototype.hasOwnProperty.call(b, key)) count--;
    }
    return count === 0;
  }

  function isNightDimHour(now, start, end) {
    var h = new Date(now).getHours();
    if (start === end) return true;
    if (start < end) return h >= start && h < end;
    return h >= start || h < end;
  }

  function Scene(art) {
    this.art = art;
    // As 12 mesas fixas do estudio (2 ilhas de 2x3), cada uma com ator ou null.
    this.desks = [];
    for (var i = 0; i < COLS * ROWS; i++) this.desks.push(null);
    this.grids = {};
    this.palettes = {};
    this.supPal = null;
    this.subPals = {};
    this.notice = '';
    this.config = {
      lang: 'pt-BR',
      theme: 'tokyo-night',
      windowView: 'niteroi',
      dozeSec: 15,
      wanderSec: 180,
      maxOut: 4,
      showHelpers: true,
      showTokens: true,
      showBalloons: true,
      nightDim: false,
      nightDimStart: 22,
      nightDimEnd: 6
    };
    this.theme = THEMES['tokyo-night'];
    this.dozeMs = DOZE_MS;
    this.idleMs = IDLE_MS;
    this.lastNow = null;
    this.lastSessions = null;
    this.labelCache = {};
    this.labelCount = 0;
    this.labelProbe = -1;
    this.measureCache = {};
    this.measureCount = 0;
  }

  Scene.prototype.setConfig = function (cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.theme === 'string' && THEMES[cfg.theme]) {
      if (this.config.theme !== cfg.theme) this.amber = null;
      this.config.theme = cfg.theme;
      this.theme = THEMES[cfg.theme];
    }
    if (typeof cfg.windowView === 'string' && VALID_VIEWS[cfg.windowView]) {
      this.config.windowView = cfg.windowView;
    }
    if (Number(cfg.dozeSec) > 0) {
      this.config.dozeSec = Number(cfg.dozeSec);
      this.dozeMs = this.config.dozeSec * 1000;
    }
    if (Number(cfg.wanderSec) > 0) {
      this.config.wanderSec = Number(cfg.wanderSec);
      this.idleMs = this.config.wanderSec * 1000;
    }
    if (Number(cfg.maxOut) > 0) this.config.maxOut = Number(cfg.maxOut);
    if (typeof cfg.showHelpers === 'boolean') this.config.showHelpers = cfg.showHelpers;
    if (typeof cfg.showTokens === 'boolean') this.config.showTokens = cfg.showTokens;
    if (typeof cfg.showBalloons === 'boolean') this.config.showBalloons = cfg.showBalloons;
    if (typeof cfg.nightDim === 'boolean') this.config.nightDim = cfg.nightDim;
    if (typeof cfg.nightDimStart === 'number') this.config.nightDimStart = cfg.nightDimStart;
    if (typeof cfg.nightDimEnd === 'number') this.config.nightDimEnd = cfg.nightDimEnd;
    if (cfg.lang === 'pt-BR' || cfg.lang === 'en' || cfg.lang === 'es') {
      this.config.lang = cfg.lang;
    }
  };

  Scene.prototype.translateDoing = function (text) {
    if (!text || this.config.lang === 'pt-BR') return text;
    var map = DOING_I18N[this.config.lang];
    return (map && map[text]) ? map[text] : text;
  };

  Scene.prototype.translateLabel = function (text) {
    if (!text || this.config.lang === 'pt-BR') return text;
    if (/^teste \d+$/.test(text)) {
      return (this.config.lang === 'en' ? 'test ' : 'prueba ') + text.slice(6);
    }
    if (text.indexOf('conversa ') === 0) {
      return 'chat ' + text.slice(9);
    }
    return text;
  };

  Scene.prototype.slotPalette = function (baseColors) {
    var palette = this.art.palette.slice();
    var slots = this.art.slots || [];
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      var key = slot.kind === 'target' ? slot.name : slot.of;
      var table = baseColors[key];
      if (!table) continue;
      if (slot.kind === 'target') palette[slot.index] = table.base;
      else if (slot.level < -3 && table.darkest) palette[slot.index] = table.darkest;
      else if (slot.level < 0 && table.dark) palette[slot.index] = table.dark;
      else if (slot.level > 2 && table.bright) palette[slot.index] = table.bright;
      else if (slot.level > 0 && table.light) palette[slot.index] = table.light;
      else palette[slot.index] = table.base;
    }
    return palette;
  };

  Scene.prototype.supPalette = function () {
    if (!this.supPal) {
      this.supPal = this.slotPalette({
        shirt: { base: '#1e2336', dark: '#141826', darkest: '#0e111c', light: '#2b314a', bright: '#353c59' },
        pants: { base: '#141724', dark: '#0d0f18', darkest: '#090b12', light: '#1d2133', bright: '#252a40' },
        hair: { base: '#484e5e', dark: '#323642', darkest: '#22252e', light: '#687082', bright: '#8a92a4' },
        skin: { base: '#d6a684', dark: '#ba8a68', darkest: '#986a4c', light: '#e4b898', bright: '#efd0b8' },
        ink: { base: '#11131c', dark: '#0a0b10', light: '#1c202e' }
      });
    }
    return this.supPal;
  };

  Scene.prototype.subPalette = function (visitor) {
    var key = visitor.id;
    if (!this.subPals[key]) {
      var hairs = [
        { base: '#7a4b2c', dark: '#59331c', light: '#99633e', bright: '#b87d56' },
        { base: '#2c2b38', dark: '#1c1b24', light: '#434154', bright: '#5b5970' },
        { base: '#b57b3c', dark: '#8c5b28', light: '#cf9654', bright: '#e6b272' },
        { base: '#5a3a4a', dark: '#3d2532', light: '#7a5266', bright: '#996b82' }
      ];
      var skins = [
        { base: '#e2b694', dark: '#c79674', darkest: '#a67554' },
        { base: '#c48f6a', dark: '#a67250', darkest: '#85573a' },
        { base: '#8d5b3e', dark: '#70442c', darkest: '#54301c' }
      ];
      var shirts = [
        { base: '#3b4b6b', dark: '#28344d', darkest: '#1c2538', light: '#52668f', bright: '#6880b0' },
        { base: '#2e5c58', dark: '#1f423f', darkest: '#142e2c', light: '#427a75', bright: '#589993' },
        { base: '#54426e', dark: '#3a2d4f', darkest: '#281e38', light: '#6e588f', bright: '#8870ad' }
      ];
      var h = visitor.seed;
      this.subPals[key] = this.slotPalette({
        hair: hairs[h % hairs.length],
        skin: skins[(h >>> 4) % skins.length],
        shirt: shirts[(h >>> 8) % shirts.length],
        pants: { base: '#232738', dark: '#181b28', light: '#30364d' },
        ink: { base: '#151722', dark: '#0d0e16', light: '#242838' }
      });
    }
    return this.subPals[key];
  };

  Scene.prototype.grid = function (name, frame) {
    var key = name + ':' + (frame || 0);
    var grid = this.grids[key];
    if (!grid) grid = this.grids[key] = Compose.gridOf(this.art, name, frame || 0);
    return grid;
  };

  Scene.prototype.dressed = function (sprite, frame, style, flip) {
    var key = 'dressed:' + sprite + ':' + frame + ':' + style + (flip ? ':m' : '');
    var grid = this.grids[key];
    if (!grid) {
      grid = this.grids[key] = Compose.dress(
        this.art, { sprite: sprite, frame: frame, style: style, flip: !!flip });
    }
    return grid;
  };

  // Um recorte de um quadro ja compilado: a frente do sofa, que e desenhada por
  // cima de quem senta nele (do mesmo jeito que a mesa tape as pernas de quem
  // trabalha). O recorte e cacheado como qualquer outro quadro.
  Scene.prototype.crop = function (name, frame, x, y, w, h) {
    var key = 'crop:' + name + ':' + frame + ':' + x + ':' + y + ':' + w + ':' + h;
    var out = this.grids[key];
    if (out) return out;
    var src = this.grid(name, frame);
    var cells = [];
    for (var row = 0; row < h; row++) {
      for (var col = 0; col < w; col++) {
        cells.push(src.cells[(y + row) * src.w + (x + col)]);
      }
    }
    out = { w: w, h: h, cells: cells, marks: null };
    this.grids[key] = out;
    return out;
  };

  // A pack nunca desenha perna em pose sentada: o `seated` para na barra da
  // camisa porque na sala do pixtuoid quem senta esta sempre atras de uma mesa, e
  // a frente da mesa tapa o colo. Aqui duas pessoas sentam a mostra — o sub no
  // banquinho e o sofa —, entao a perna volta de onde ela existe: o recorte das
  // ultimas linhas do proprio quadro em pe, que ja traz calca (12/124), sapato
  // (65/66) e contorno, tudo nos slots de recoloracao do agente.
  Scene.prototype.legBlock = function (style, rows) {
    var key = 'legs:' + style + ':' + rows;
    var block = this.grids[key];
    if (block) return block;
    var src = this.dressed('standing', 0, style);
    var cells = [];
    for (var row = src.h - rows; row < src.h; row++) {
      for (var col = 0; col < src.w; col++) cells.push(src.cells[row * src.w + col]);
    }
    block = { w: src.w, h: rows, cells: cells, marks: null };
    this.grids[key] = block;
    return block;
  };

  // A paleta de um agente: a da arte com os slots que o servidor mandou.
  // `version` muda apenas quando os valores dos slots mudam de verdade, para
  // evitar refazer o cache de sprites a cada mensagem WebSocket.
  Scene.prototype.paletteFor = function (session) {
    var entry = this.palettes[session.id];
    if (!entry || !sameSlots(entry.slots, session.slots)) {
      var palette = this.art.palette.slice();
      for (var index in session.slots) palette[index] = session.slots[index];
      entry = this.palettes[session.id] = {
        slots: session.slots,
        palette: palette,
        version: entry ? entry.version + 1 : 0
      };
    } else {
      entry.slots = session.slots;
    }
    return entry;
  };

  // Cada chat fica sempre na mesma mesa: so quem entra ou sai troca de lugar.
  // Chat novo entra andando; chat que sumiu levanta e vai embora.
  Scene.prototype.assign = function (sessions, now) {
    var visible = sessions.slice().sort(function (a, b) {
      var byDate = (b.updatedAt || 0) - (a.updatedAt || 0);
      if (byDate) return byDate;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    }).slice(0, this.desks.length);

    var wanted = {};
    var placed = {};
    var i, actor;
    for (i = 0; i < visible.length; i++) wanted[visible[i].id] = visible[i];

    for (i = 0; i < this.desks.length; i++) {
      actor = this.desks[i];
      if (!actor) continue;
      placed[actor.id] = true;
      if (wanted[actor.id]) {
        actor.session = wanted[actor.id];
        if (actor.mode === 'leaving') {
          actor.mode = 'returning';
          setPath(actor, pathToDesk(actor.x, actor.feet, actor.desk, seatX(actor.desk), seatFeet(actor.desk), actor.lane));
        }
      } else if (actor.mode !== 'leaving') {
        actor.mode = 'leaving';
        // Quem sai da sala devolve o ponto do passeio na hora: o caminho ate a porta
        // e longo e, sem isso, a mesa ficaria reservada para um boneco ja de saida.
        actor.spotName = '';
        actor.spotKind = '';
        actor.sofaSeat = -1;
        actor.pauseUntil = 0;
        setPath(actor, pathToDoor(actor.x, actor.feet, actor.desk, actor.lane));
      }
    }

    for (i = 0; i < visible.length; i++) {
      var session = visible[i];
      if (placed[session.id]) continue;
      for (var free = 0; free < this.desks.length; free++) {
        if (!this.desks[free]) {
          this.desks[free] = this.arrive(session, free, now);
          break;
        }
      }
    }
  };

  // A faixa menos usada por quem esta andando agora: quem chega pega a outra,
  // para dois bonecos nao se empilharem no mesmo corredor.
  Scene.prototype.freeLane = function () {
    var used = [0, 0];
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      if (actor.mode !== 'seated' && actor.mode !== 'pulling') used[actor.lane ? 1 : 0]++;
      var list = visitorsOf(actor);
      for (var j = 0; j < list.length; j++) {
        if (list[j].mode !== 'active') used[list[j].lane ? 1 : 0]++;
      }
    }
    return used[0] <= used[1] ? 0 : 1;
  };

  // Quantos bonecos estao na porta agora: quem chega comeca mais para fora da
  // tela, para nao entrar em cima de quem ainda esta saindo.
  Scene.prototype.doorQueue = function () {
    var count = 0;
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      if (actor.mode !== 'seated' && actor.mode !== 'pulling' &&
          actor.x < 70 && Math.abs(actor.feet - DOOR_Y) < 44) count++;
      var list = visitorsOf(actor);
      for (var j = 0; j < list.length; j++) {
        var v = list[j];
        if (v.mode !== 'active' && v.x < 70 && Math.abs(v.feet - DOOR_Y) < 44) count++;
      }
    }
    return count;
  };

  Scene.prototype.arrive = function (session, desk, now) {
    var lane = this.freeLane();
    var startX = DOOR_X - this.doorQueue() * DOOR_GAP;
    var actor = {
      id: session.id,
      desk: desk,
      session: session,
      mode: 'entering', // entering | pulling | seated | wandering | returning | leaving
      x: startX,
      feet: DOOR_Y,
      lane: lane,
      goalX: seatX(desk),
      goalFeet: seatFeet(desk),
      waypoints: [],
      moving: false,
      dx: 1,
      dy: 0,
      lastSeen: now,
      updatedAt: session.updatedAt,
      pauseUntil: 0,
      done: false,
      glow: 0,
      speed: 0,
      walkDist: 0,
      pull: 0,
      settle: 0,
      tokenPop: 0,
      lastTokens: session.tokens || 0,
      visitors: [],
      spotName: '',
      spotKind: '',
      spotFace: null,
      spotPause: null,
      sofaSeat: -1,
      cup: false,
      seed: hash(session.id)
    };
    setPath(actor, pathToDesk(startX, DOOR_Y, desk, seatX(desk), seatFeet(desk), lane));
    return actor;
  };

  // Sorteio proprio de cada boneco, para o passeio ser sempre o mesmo.
  Scene.prototype.random = function (actor, min, max) {
    actor.seed = (Math.imul(actor.seed, 1664525) + 1013904223) >>> 0;
    return min + (actor.seed / 4294967296) * (max - min);
  };

  function distance(ax, ay, bx, by) {
    var dx = ax - bx;
    var dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Almofada livre do sofa: a reserva nasce no sorteio do passeio e morre quando o
  // boneco muda de lugar, volta pra mesa ou sai da sala.
  Scene.prototype.freeSofaSeat = function () {
    var taken = [false, false, false];
    for (var i = 0; i < this.desks.length; i++) {
      var a = this.desks[i];
      if (a && a.sofaSeat >= 0 && a.sofaSeat < taken.length) taken[a.sofaSeat] = true;
    }
    for (var s = 0; s < taken.length; s++) {
      if (!taken[s]) return s;
    }
    return -1;
  };

  // Um candidato vira destino: no sofa o x e a almofada reservada; nos pontos do
  // corredor do meio o x e a faixa do boneco (ele nao para em cima do caminho).
  Scene.prototype.spotFor = function (cand, seat, lane) {
    var x = seat >= 0 ? SOFA_SEATS[seat] : cand.x;
    if (seat < 0 && zoneOf(x) === 'center') x = CENTER_LANES[lane ? 1 : 0];
    return {
      name: cand.name,
      x: x,
      feet: cand.feet,
      dx: cand.dx,
      dy: cand.dy,
      kind: cand.kind,
      seat: seat,
      minPause: cand.minPause,
      maxPause: cand.maxPause
    };
  };

  // O mesmo sorteio de antes, mas com ponto com dono: descarta o sofa cheio, o ponto
  // que ja tem dueno (mesmo que o dono ainda esteja a caminho) e o lugar em que ele
  // proprio esta — e mede a distancia ate o destino real (a almofada), nao ate o centro.
  // Quem ja esta cochilando nao vai para o sofa: a unica pose de sono da pack e a
  // de mesa (cara afundada nos proprios bracos), que no sofa leria como alguem
  // sentado de costas. Esse volta direto para a cadeira dele.
  Scene.prototype.spotTry = function (actor, cand, now) {
    if (cand.name === actor.spotName) return null;
    var seat = -1;
    if (cand.kind === 'sofa') {
      if (this.napping(actor, now)) return null;
      seat = this.freeSofaSeat();
      if (seat < 0) return null;
    } else if (this.spotTaken(cand.name, actor)) {
      return null;
    }
    var spot = this.spotFor(cand, seat, actor.lane);
    if (distance(actor.x, actor.feet, spot.x, spot.feet) < 12) return null;
    return spot;
  };

  // Um ponto de pe tem um dueno por vez. A reserva nasce no sorteio e morre quando o
  // dono volta para a mesa, sai da sala ou e chamado de volta — nunca por tempo, para
  // o ponto nao ficar preso se o boneco for interrompido no caminho.
  Scene.prototype.spotTaken = function (name, self) {
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (actor && actor !== self && actor.spotName === name) return true;
    }
    return false;
  };

  Scene.prototype.wanderSpot = function (actor, now) {
    var spot = null;
    for (var tries = 0; tries < 8 && !spot; tries++) {
      var idx = Math.floor(this.random(actor, 0, WANDER_SPOTS.length));
      spot = this.spotTry(actor, WANDER_SPOTS[idx], now);
    }
    if (!spot) {
      for (var j = 0; j < WANDER_SPOTS.length && !spot; j++) {
        spot = this.spotTry(actor, WANDER_SPOTS[j], now);
      }
    }
    // Nada livre em lugar nenhum: fica onde esta e tenta de novo mais tarde. O antigo
    // fallback incondicional para o bufe e o que empilhava todo mundo no mesmo balcao.
    return spot;
  };

  // Distancia ate o boneco andando mais proximo do ponto (onde ele esta e onde
  // vai parar): o passeio sorteia alguns lugares e fica com o mais folgado.
  Scene.prototype.roomAt = function (gx, gf, self) {
    var min = 9999;
    for (var i = 0; i < this.desks.length; i++) {
      var other = this.desks[i];
      if (!other || other === self) continue;
      if (other.mode !== 'seated' && other.mode !== 'pulling') {
        min = Math.min(min, distance(gx, gf, other.x, other.feet));
        min = Math.min(min, distance(gx, gf, other.goalX, other.goalFeet));
      }
      var list = visitorsOf(other);
      for (var j = 0; j < list.length; j++) {
        var v = list[j];
        if (v.mode !== 'active') {
          min = Math.min(min, distance(gx, gf, v.x, v.feet));
          min = Math.min(min, distance(gx, gf, v.goalX, v.goalFeet));
        }
      }
    }
    return min;
  };

  // Quantos bonecos estao fora da mesa agora (andando, em pausa, entrando ou saindo), sem
  // contar o proprio. Nao e preguica dos doze ociosos: sao oito pontos num corredor de uma
  // faixa so, entao quanto mais gente na rua, mais os gargalos (a frente do bufe, a porta, a
  // linha do sofa) viram fila e mais um cracha passa por cima do outro. O teto deixa a sala
  // com gente passeando em vez de cheia de gente passeando.
  Scene.prototype.outCount = function (self) {
    var n = 0;
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      if (actor !== self && actor.mode !== 'seated' && actor.mode !== 'pulling') n++;
      var list = visitorsOf(actor);
      for (var j = 0; j < list.length; j++) {
        if (list[j].mode !== 'active' && list[j] !== self) n++;
      }
    }
    return n;
  };

  // Devolve true quando ele realmente ganhou um ponto. Sem ponto livre ele nao sai
  // andando para lugar nenhum: marca a nova tentativa e fica onde esta (sentado ou na
  // pausa do ponto atual), o que tambem e o que faz a sala parar de virar formigueiro
  // quando os doze chats estao ociosos ao mesmo tempo.
  Scene.prototype.wander = function (actor, now) {
    if (this.outCount(actor) >= this.config.maxOut) {
      actor.wanderRetry = now + WANDER_RETRY_MS;
      return false;
    }
    var best = null;
    var bestRoom = -1;
    for (var k = 0; k < 4; k++) {
      var spot = this.wanderSpot(actor, now);
      if (!spot) break;
      var room = this.roomAt(spot.x, spot.feet, actor);
      if (room > bestRoom) {
        bestRoom = room;
        best = spot;
      }
    }
    if (!best) {
      actor.wanderRetry = now + WANDER_RETRY_MS;
      return false;
    }
    actor.mode = 'wandering';
    actor.spotName = best.name;
    actor.spotKind = best.kind;
    actor.sofaSeat = best.seat;
    actor.spotFace = { dx: best.dx, dy: best.dy };
    actor.spotPause = [best.minPause, best.maxPause];
    actor.wanderRetry = 0;
    setPath(actor, route(actor.x, actor.feet, best.x, best.feet, Math.floor(actor.desk / COLS), actor.lane));
    actor.pauseUntil = 0;
    return true;
  };

  // Quanto ele pode andar neste quadro sem subir em quem ja esta na frente. Duas regras:
  // a da FILA (ele esta no meu rastro, a minha frente) segurando a distancia de passeio, e
  // a da CAIXA (travesia ou cara a cara) que nao deixa nenhuma das duas do cracha entrar na
  // outra. Cada um decide sozinho e os dois calculam os mesmos numeros, entao a decisao e
  // consistente sem ninguem mandar em ninguem. Ceder para "quem esta parado" travava a sala
  // inteira, porque dois bonecos bloqueados um pelo outro estao os dois parados — quem fica
  // sem andar a paciencia resolve (ver `advanceEntity`). Quem esta atras da propria mesa
  // (sentado ou puxando a cadeira) nao conta: esta escondido pelo tampo.
  Scene.prototype.gapAhead = function (entity, ux, uy, reach) {
    var min = reach;
    entity.blockedBy = null;
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      var list = visitorsOf(actor);
      // -1 e o dono da mesa, 0.. os corpos que a mesa chama: cada um deles anda
      // pela rua e tem de entrar na conta da distancia.
      for (var k = -1; k < list.length; k++) {
        var other = k < 0 ? actor : list[k];
        if (other === entity) continue;
        if (other.mode === 'seated' || other.mode === 'pulling' || other.mode === 'active') continue;
        var rx = other.x - entity.x;
        var ry = other.feet - entity.feet;
        var along = rx * ux + ry * uy;
        // Fila: ele esta no meu rastro, a minha frente. Nao e so "parar antes dele" — e
        // andar no passo dele, mantendo o passeio de `YIELD_GAP` celulas.
        if (along > 0 && along <= YIELD_GAP + reach && Math.abs(rx * uy - ry * ux) <= YIELD_SIDE) {
          if (along - YIELD_GAP < min) {
            min = Math.max(0, along - YIELD_GAP);
            entity.blockedBy = other;
          }
          continue;
        }
        // Caixa: os caminhos vao cruzar. Como as rotas sao todas de eixo reto (`route()`
        // so faz perna horizontal ou vertical), cada eixo entra na propria faixa em tempos
        // previsiveis; os dois crachas ficam sobrepostos na JANELA em que os dois eixos estao
        // dentro ao mesmo tempo, e ele anda ate a beira dela. Um eixo folgado ja chega:
        // e assim que as duas faixas do corredor do meio (a 14 celulas) andam juntas sem
        // uma bloquear a outra, e que quem ja passou do outro segue sem olhar para tras.
        var ax = overlapSpan(rx, ux, BADGE_X);
        if (!ax) continue;
        var af = overlapSpan(ry, uy, BADGE_F);
        if (!af) continue;
        var start = ax[0] > af[0] ? ax[0] : af[0];
        var end = ax[1] < af[1] ? ax[1] : af[1];
        if (end <= 0 || start <= 0 || start >= reach) continue;
        if (start < min) {
          min = start;
          entity.blockedBy = other;
        }
      }
    }
    return min;
  };

  // Janela de passos (em celulas) em que a distancia no eixo `r` cai dentro de `band` com
  // velocidade `u`; null quando os dois nunca se encostam nesse eixo.
  function overlapSpan(r, u, band) {
    if (Math.abs(u) <= 0.01) return Math.abs(r) < band ? [-1e9, 1e9] : null;
    var a = (r - band) / u;
    var b = (r + band) / u;
    if (a > b) { var t = a; a = b; b = t; }
    return [a, b];
  }

  // Fim do passeio: devolve o ponto (ou a almofada) e volta para a propria cadeira.
  Scene.prototype.goHome = function (actor) {
    actor.mode = 'returning';
    actor.spotName = '';
    actor.spotKind = '';
    actor.spotFace = null;
    actor.spotPause = null;
    actor.sofaSeat = -1;
    actor.pauseUntil = 0;
    setPath(actor, pathToDesk(actor.x, actor.feet, actor.desk, seatX(actor.desk), seatFeet(actor.desk), actor.lane));
  };

  Scene.prototype.advanceEntity = function (entity, dt) {
    var dx = entity.goalX - entity.x;
    var dy = entity.goalFeet - entity.feet;
    var distance = Math.sqrt(dx * dx + dy * dy);
    var isFinal = !entity.waypoints || entity.waypoints.length === 0;
    var targetSpeed = WALK_SPEED;
    if (isFinal && distance < WALK_DECEL_DIST) {
      targetSpeed = WALK_SPEED * Math.max(0.28, distance / WALK_DECEL_DIST);
    }
    var spd = entity.speed || 0;
    if (spd < targetSpeed) spd = Math.min(targetSpeed, spd + WALK_ACCEL * dt);
    else spd = targetSpeed;
    entity.speed = spd;
    var reach = spd * dt;
    if (distance > reach && distance > 0.25) {
      var ux = dx / distance;
      var uy = dy / distance;
      var raw = this.gapAhead(entity, ux, uy, reach);
      var step = raw;
      if (raw < 0.25) {
        // Empurre: a vez dele de passar, decidida pela paciencia logo abaixo. Tem teto de
        // tempo porque um boneco encravado numa porta nao pode virar rolo compressor.
        if (entity.pushing) {
          entity.pushedMs = (entity.pushedMs || 0) + dt;
          if (entity.pushedMs > BLOCK_PATIENCE_MS) {
            entity.pushing = false;
            entity.pushedMs = 0;
          } else {
            step = reach;
          }
        }
      } else {
        entity.pushing = false;
        entity.pushedMs = 0;
      }
      if (step < 0.25) {
        // Encostou na caixa de alguem: para no corredor, em pose de pe, e espera abrir.
        // Andar no lugar e o que fazia os dois crachas se cruzarem.
        entity.speed = 0;
        entity.moving = false;
        entity.blockedFor = (entity.blockedFor || 0) + dt;
        var hold = entity.blockedBy;
        if (entity.blockedFor > BLOCK_PATIENCE_MS) {
          entity.blockedFor = 0;
          // Ja esperou demais. Se quem segura esta folgando num ponto do passeio, ele
          // desiste da folga e volta para a mesa (o `yieldNow` e tratado no passo dele,
          // porque parado ele nem chega a andar). Se os dois so estao se esperando, passa
          // quem tem menos caminho ate o destino — os dois comparam os mesmos dois numeros,
          // entao a decisao nunca inverte de um lado para o outro.
          if (hold && hold.resting) hold.yieldNow = true;
          else if (!(hold && (hold.pathLeft || 0) < (entity.pathLeft || 0))) entity.pushing = true;
        }
        return false;
      }
      entity.x += ux * step;
      entity.feet += uy * step;
      entity.walkDist = (entity.walkDist || 0) + step;
      if (entity.pathLeft) entity.pathLeft = Math.max(0, entity.pathLeft - step);
      entity.dx = dx;
      entity.dy = dy;
      entity.moving = true;
      entity.blockedFor = 0;
      return false;
    }
    entity.x = entity.goalX;
    entity.feet = entity.goalFeet;
    if (entity.waypoints && entity.waypoints.length > 0) {
      var next = entity.waypoints.shift();
      entity.goalX = next.x;
      entity.goalFeet = next.feet;
      entity.moving = true;
      return false;
    }
    entity.speed = 0;
    entity.moving = false;
    return true;
  };

  // Manda o corpo do tipo pedido entrar pela porta ate o lugar dele na mesa.
  Scene.prototype.spawnVisitor = function (actor, kind) {
    var session = actor.session;
    var styles = Object.keys(this.art.hairstyles);
    var vseed = hash(session.id + ':' + kind);
    var vlane = this.freeLane();
    var vstartX = DOOR_X - this.doorQueue() * DOOR_GAP;
    var tx = deskX(actor.desk) + (kind === 'sub' ? SUB_WALK_COL : SUP_STAND_COL);
    var tf = seatFeet(actor.desk) + (kind === 'sub' ? SUB_SEAT_FEET : SUP_STAND_FEET);
    var v = {
      id: session.id + ':' + kind,
      kind: kind,
      mode: 'entering', // entering | active | leaving
      x: vstartX,
      feet: DOOR_Y,
      lane: vlane,
      goalX: tx,
      goalFeet: tf,
      // O lugar dele na mesa, guardado a parte porque `goalX` muda a cada perna do
      // caminho — e e para aqui que ele volta se a mesa pedir o tipo de novo.
      homeX: tx,
      homeFeet: tf,
      waypoints: [],
      speed: 0,
      walkDist: 0,
      dx: 1,
      dy: 0,
      moving: false,
      seed: vseed,
      style: styles[vseed % styles.length]
    };
    actor.visitors.push(v);
    setPath(v, pathToDesk(vstartX, DOOR_Y, actor.desk, tx, tf, vlane));
    return v;
  };

  // Cada mesa tem no maximo um corpo de cada tipo ao mesmo tempo: o sub sentado na
  // ponta direita e o supervisor em pe atras do tampo. Um sair nao segura o outro
  // entrar, entao uma mesa com sub E sup mostra os dois.
  Scene.prototype.stepVisitor = function (actor, now, dt) {
    var session = actor.session;
    var list = actor.visitors;
    var seated = this.config.showHelpers && actor.mode === 'seated';

    for (var k = 0; k < HELPER_KINDS.length; k++) {
      var kind = HELPER_KINDS[k];
      var wanted = seated && wantsKind(session, kind);
      var v = visitorOf(actor, kind);
      if (wanted) {
        if (!v) {
          this.spawnVisitor(actor, kind);
        } else if (v.mode === 'leaving') {
          // A mesa pediu o mesmo tipo de novo antes dele chegar na porta: ele vira
          // e volta, em vez de sair pela borda para depois entrar de novo.
          v.mode = 'entering';
          setPath(v, pathToDesk(v.x, v.feet, actor.desk, v.homeX, v.homeFeet, v.lane));
        }
      } else if (v && v.mode !== 'leaving') {
        v.mode = 'leaving';
        setPath(v, pathToDoor(v.x, v.feet, actor.desk, v.lane));
      }
    }

    // Anda com cada corpo que ainda esta a caminho. Andar de tras para frente
    // porque o que chega na porta sai da lista.
    for (var i = list.length - 1; i >= 0; i--) {
      var body = list[i];
      if (body.mode === 'active') continue;
      if (!this.advanceEntity(body, dt)) continue;
      if (body.mode === 'leaving') {
        delete this.subPals[body.id];
        list.splice(i, 1);
      } else {
        body.mode = 'active';
        // Ancora o beat de apoiar o teclado no instante em que ele senta.
        body.activeAt = now;
      }
    }
  };

  Scene.prototype.step = function (actor, now, dt) {
    var session = actor.session;
    if (WORKING[session.state] || NEEDS_ACTION[session.state] || REPLIED[session.state] ||
        session.state === 'thinking' || session.updatedAt !== actor.updatedAt) {
      actor.lastSeen = now;
    }
    actor.updatedAt = session.updatedAt;

    var lit = actor.mode === 'seated' && WORKING[session.state] ? 1 : 0;
    var glow = actor.glow || 0;
    if (lit > glow) glow = Math.min(1, glow + dt / GLOW_IN_MS);
    else if (lit < glow) glow = Math.max(0, glow - dt / GLOW_OUT_MS);
    actor.glow = glow;

    if (actor.settle > 0) actor.settle = Math.max(0, actor.settle - dt / SETTLE_MS);
    if (actor.tokenPop > 0) actor.tokenPop = Math.max(0, actor.tokenPop - dt / TOKEN_POP_MS);

    var tok = session.tokens || 0;
    if (tok > (actor.lastTokens || 0)) actor.tokenPop = 1;
    actor.lastTokens = tok;

    // `resting` so vale enquanto ele esta na pausa do ponto: limpo no comeco do passo e
    // ligado apenas na hora que ele para, senao ele continuaria "folgando" depois de sair
    // andando e a sala inteira continuaria cedendo passagem para quem ja foi.
    actor.resting = false;

    this.stepVisitor(actor, now, dt);

    if (actor.mode === 'pulling') {
      actor.pull = Math.max(0, (actor.pull || 0) - dt / PULL_MS);
      if (actor.pull === 0) {
        actor.mode = 'seated';
        actor.settle = 1;
      }
      return;
    }

    if (actor.mode === 'seated') {
      if (now - actor.lastSeen >= this.idleMs &&
        (!actor.wanderRetry || now >= actor.wanderRetry)) this.wander(actor, now);
      return;
    }
    // Duas razoes para largar o passeio e voltar: chegou trabalho novo, ou bateu o
    // sono enquanto ele estava numa almofada (a pose de sono da pack e de mesa).
    if (actor.mode === 'wandering' && (now - actor.lastSeen < this.idleMs ||
        (actor.sofaSeat >= 0 && this.napping(actor, now)))) this.goHome(actor);
    if (actor.mode === 'wandering' && actor.yieldNow) {
      actor.yieldNow = false;
      this.goHome(actor);
    }
    if (actor.mode === 'wandering' && actor.pauseUntil > 0) {
      if (now < actor.pauseUntil) {
        actor.moving = false;
        actor.resting = true;
        return;
      }
      // Fim da pausa: metade das vezes ele ainda quer outro ponto, metade das vezes a
      // folga acabou e ele volta. Voltar quando nao ha ponto livre e o que faz os
      // lugares girarem — sem isso dez bonecos entupiam os dez pontos e a sala
      // congelava com dois sentados para sempre.
      if (this.random(actor, 0, 100) >= 55 || !this.wander(actor, now)) this.goHome(actor);
    }

    if (this.advanceEntity(actor, dt)) {
      if (actor.mode === 'wandering') {
        if (actor.spotFace) {
          actor.dx = actor.spotFace.dx;
          actor.dy = actor.spotFace.dy;
        }
        // No cafe ele enche a caneca e leva na mao ate a mesa; no sofa ele senta
        // (o `settle` e o corpo afundando nas almofadas).
        if (actor.spotKind === 'coffee') actor.cup = true;
        if (actor.spotKind === 'sofa') {
          actor.cup = false;
          actor.settle = 1;
        }
        var pMin = actor.spotPause ? actor.spotPause[0] : 2000;
        var pMax = actor.spotPause ? actor.spotPause[1] : 6000;
        actor.pauseUntil = now + this.random(actor, pMin, pMax);
      } else if (actor.mode === 'leaving') actor.done = true;
      else {
        actor.mode = 'pulling';
        actor.pull = 1;
        actor.cup = false;
        actor.sofaSeat = -1;
        actor.spotName = '';
        actor.spotKind = '';
        actor.spotFace = null;
        actor.spotPause = null;
      }
    }
  };

  Scene.prototype.napping = function (actor, now) {
    return actor.session.state === 'sleeping' || now - actor.lastSeen >= this.dozeMs;
  };

  Scene.prototype.draw = function (target, sessions, now) {
    var self = this;
    var dt = this.lastNow === null ? 0 : Math.min(500, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    if (sessions !== this.lastSessions) {
      this.lastSessions = sessions;
      this.assign(sessions, now);
    }
    for (var i = 0; i < this.desks.length; i++) {
      if (this.desks[i]) this.step(this.desks[i], now, dt);
    }

    target.layer('room:' + this.config.theme, ROOM_W, ROOM_H, function (layer) { self.room(layer); });

    if (this.config.windowView !== 'none') {
      var viewStyle = this.config.windowView;
      var phase = View.phase(now);
      target.layer('view:' + viewStyle + ':' + phase, ROOM_W, WALL_H, function (layer) {
        View.drawStatic(layer, phase, viewStyle);
      });
      View.drawLive(target, phase, now, viewStyle);
      target.layer('view:frame', ROOM_W, WALL_H, function (layer) { View.drawFrame(layer); });
    }
    this.wallClock(target, now);

    // O aviso (sem conexao) fica no canto da parede quando ha gente na sala;
    // com a sala vazia aparece grande no meio.
    var empty = true;
    for (i = 0; i < this.desks.length; i++) {
      if (this.desks[i]) { empty = false; break; }
    }
    if (this.notice) {
      if (empty) target.text(ROOM_W / 2, ROOM_H / 2 - 8, this.notice, this.theme.label, ROOM_W - 40, 9);
      // y = 12 celulas: em tela cheia (web app da Tela de Início) a barra de status
      // translucida do iOS cobre os 20 px (10 celulas) de topo da parede.
      else target.text(120, 12, this.notice, this.theme.notice, 220);
    }

    // De cima para baixo, fileira a fileira: quem esta em pe passa por tras das
    // mesas; cadeiras e quem esta sentado/puxando sao desenhados antes da mesa;
    // todas as 12 mesas fixas ficam visiveis (vazias tem monitor apagado).
    var actor;

    // Uma unica fila de profundidade para tudo que fica no chao: os bonecos em pe,
    // os moveis do lounge e o sofa. Cada item tem uma linha da frente — os pes do
    // boneco, a base do movel — e o que esta mais embaixo tape o que esta mais em
    // cima. Os moveis do lounge nao vao mais na camada estatica da sala justamente
    // para poderem tape um boneco que passa atras (e para o sofa poder sentar
    // alguem). Empate: o movel desenhado por ultimo, tape o pe de quem esta na
    // linha dele. As 12 mesas ficam depois, fileira a fileira: quem esta em pe no
    // corredor passa atras delas.
    var pass = [];
    for (i = 0; i < this.desks.length; i++) {
      actor = this.desks[i];
      if (!actor) continue;
      if (actor.mode !== 'seated' && actor.mode !== 'pulling' && !this.onSofa(actor, now)) {
        pass.push({ depth: Math.round(actor.feet), actor: actor, key: actor.id });
      }
      var bodies = visitorsOf(actor);
      for (var j = 0; j < bodies.length; j++) {
        if (bodies[j].mode !== 'active') {
          pass.push({ depth: Math.round(bodies[j].feet), actor: bodies[j], key: bodies[j].id });
        }
      }
    }
    for (i = 0; i < FLOOR_FIXTURES.length; i++) {
      pass.push({ depth: FLOOR_FIXTURES[i].front, fixture: FLOOR_FIXTURES[i], key: FLOOR_FIXTURES[i].sprite });
    }
    pass.push({ depth: SOFA_FRONT, sofa: true, key: 'sofa' });
    pass.sort(function (a, b) {
      if (a.depth !== b.depth) return a.depth - b.depth;
      var ka = a.actor ? 0 : 1;
      var kb = b.actor ? 0 : 1;
      if (ka !== kb) return ka - kb;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    for (i = 0; i < pass.length; i++) {
      var item = pass[i];
      if (item.actor) {
        if (item.actor.session) this.walker(target, item.actor, now);
        else this.walkVisitor(target, item.actor, now);
      } else if (item.sofa) {
        this.sofa(target, now);
      } else {
        target.grid(this.grid(item.fixture.sprite, 0), item.fixture.x, item.fixture.y,
          this.art.palette, item.fixture.sprite);
      }
    }

    for (var row = 0; row < ROWS; row++) {
      var from = row * COLS;
      var to = from + COLS;
      for (i = from; i < to; i++) {
        actor = this.desks[i];
        var cx = deskX(i) + 12;
        var cy = deskY(i) - 16;
        // O supervisor fica em pe ATRAS da esta e do dono da mesa, entao ele vem
        // antes dos dois: a cadeira e o ombro de quem senta cobrem a canela dele, e
        // e isso que diz que ele esta atras, nao encostado no tampo. O sub em perfil
        // pisa a ponta direita da mesa, por isso vai para o segundo laco.
        var pre = actor ? visitorsOf(actor) : NO_VISITORS;
        for (var w = 0; w < pre.length; w++) {
          if (pre[w].mode === 'active' && pre[w].kind !== 'sub') {
            this.activeVisitor(target, actor, pre[w], now);
          }
        }
        if (actor && actor.mode === 'pulling') {
          var pullOff = Math.round(Math.sin(actor.pull * Math.PI) * 6);
          target.grid(this.grid('desk_chair', 0), cx, cy - pullOff, this.art.palette, 'desk_chair');
          this.puller(target, actor);
        } else {
          target.grid(this.grid('desk_chair', 0), cx, cy, this.art.palette, 'desk_chair');
          if (actor && actor.mode === 'seated') this.sitter(target, actor, now);
        }
      }
      for (i = from; i < to; i++) {
        actor = this.desks[i];
        if (actor) {
          this.desk(target, actor, now);
          var post = visitorsOf(actor);
          for (w = 0; w < post.length; w++) {
            if (post[w].mode === 'active' && post[w].kind === 'sub') {
              this.activeVisitor(target, actor, post[w], now);
            }
          }
          for (w = 0; w < post.length; w++) {
            if (post[w].mode === 'active') this.visitorBadge(target, actor, post[w]);
          }
        } else {
          this.emptyDesk(target, i);
        }
      }
    }

    // Quem ja saiu pela borda libera a mesa e o cache de paleta.
    for (i = 0; i < this.desks.length; i++) {
      var gone = this.desks[i];
      if (gone && gone.done) {
        var held = visitorsOf(gone);
        for (w = 0; w < held.length; w++) delete this.subPals[held[w].id];
        delete this.palettes[gone.id];
        this.desks[i] = null;
        this.lastSessions = null;
      }
    }

    if (this.config.nightDim && isNightDimHour(now, this.config.nightDimStart, this.config.nightDimEnd)) {
      target.rect(0, 0, ROOM_W, ROOM_H, '#000000', 0.28);
    }
  };

  // Intervalo ideal (ms) ate o proximo redesenho necessario na pagina do iPad.
  Scene.prototype.nextInterval = function (now) {
    var hasActors = false;
    var working = false;
    var slow = false;
    var paused = false;
    var steaming = false;
    var minIdleWait = 1000;
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      hasActors = true;
      var crowd = visitorsOf(actor);
      for (var j = 0; j < crowd.length; j++) {
        if (crowd[j].mode !== 'active') return FAST_MS;
      }
      if (actor.settle > 0 || actor.tokenPop > 0) return FAST_MS;
      if (actor.mode !== 'seated') {
        // Parado num ponto do passeio: o corpo nao se mexe. Se ele tem a caneca,
        // a unica animacao e a fumaca — um pixel a cada STEAM_MS. Se ele cochila de
        // pe, o peito para de subir e a sala pode ir no ritmo de quem dorme.
        if (actor.mode === 'wandering' && !actor.moving && actor.pauseUntil > now) {
          if (this.napping(actor, now)) slow = true;
          else if (actor.cup) steaming = true;
          paused = true;
          continue;
        }
        return FAST_MS;
      }
      var state = actor.session.state;
      var busy = false;
      for (j = 0; j < crowd.length; j++) if (crowd[j].mode === 'active') busy = true;
      if (WORKING[state] || actor.glow > 0.01 || busy) {
        working = true;
      } else if (NEEDS_ACTION[state] || REPLIED[state] || state === 'thinking' || this.napping(actor, now)) {
        slow = true;
      } else {
        var idleFor = now - actor.lastSeen;
        var rem = idleFor < this.dozeMs ? (this.dozeMs - idleFor) : (this.idleMs - idleFor);
        if (rem > 0 && rem < minIdleWait) minIdleWait = rem;
      }
    }
    if (!hasActors) return 1000;
    if (working) return WORK_MS;
    if (slow) return SLOW_MS;
    // Quem esta de pe no lounge acorda na hora em que a pausa acaba ou quando
    // chega aviso novo, entao 250 ms e o teto do que a sala parada precisa.
    if (paused) return steaming ? STEAM_MS : 250;
    return Math.max(250, Math.min(1000, minIdleWait));
  };

  Scene.prototype.wallClock = function (target, now) {
    var d = new Date(now);
    var m = d.getMinutes() + d.getSeconds() / 60;
    var h = (d.getHours() % 12) + m / 60;
    this.clockHand(target, h / 12, 5, '#1a1b26');
    this.clockHand(target, m / 60, 8, '#24283b');
    target.rect(CLOCK_CX, CLOCK_CY, 1, 1, '#c25450');
  };

  Scene.prototype.clockHand = function (target, frac, len, color) {
    var angle = frac * 2 * Math.PI - Math.PI / 2;
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    for (var r = 1; r <= len; r++) {
      target.rect(Math.round(CLOCK_CX + cos * r), Math.round(CLOCK_CY + sin * r), 1, 1, color);
    }
  };

  Scene.prototype.room = function (target) {
    var th = this.theme;
    target.rect(0, 0, ROOM_W, WALL_H, th.wall);

    if (typeof target.speckle === 'function') {
      target.speckle(WALL_H, ROOM_W, ROOM_H - WALL_H, th.carpet, th.carpetLight, th.carpetDark);
    } else {
      target.rect(0, WALL_H, ROOM_W, ROOM_H - WALL_H, th.carpet);
      // O tapete salpicado do pixtuoid (pixel_painter__background__mod.rs).
      for (var y = WALL_H; y < ROOM_H; y++) {
        for (var x = 0; x < ROOM_W; x++) {
          var speckle = ((x * 73 + y * 151) ^ (x * 11 ^ y * 37)) >>> 0;
          var tone = speckle % 17;
          if (tone < 2) target.rect(x, y, 1, 1, th.carpetLight);
          else if (tone < 4) target.rect(x, y, 1, 1, th.carpetDark);
        }
      }
    }

    target.rect(0, WALL_H - 2, ROOM_W, 2, th.trim);

    // Tapetes de setor para quebrar o grid: Ilha 1, Ilha 2, Lounge e Porta.
    this.rug(target, 122, 78, 166, 286, th.rugFill, th.rugEdge);
    this.rug(target, 316, 78, 166, 286, th.rugFill, th.rugEdge);
    this.rug(target, 10, 258, 100, 108, th.loungeFill, th.loungeEdge);
    this.rug(target, 0, 168, 18, 28, '#3a3248', '#524766');
    target.rect(0, 160, 4, 44, th.trim);
    target.rect(3, 164, 1, 36, th.replied, 0.45);

    for (var f = 0; f < WALL_FIXTURES.length; f++) {
      var mob = WALL_FIXTURES[f];
      target.grid(this.grid(mob.sprite, 0), mob.x, mob.y, this.art.palette, mob.sprite);
    }

    for (var i = 0; i < DECOR.length; i++) {
      var item = DECOR[i];
      target.grid(this.grid(item.sprite, 0), item.x, item.y, this.art.palette, item.sprite);
    }
  };

  Scene.prototype.rug = function (target, x, y, w, h, fill, edge) {
    target.rect(x, y, w, h, fill, 0.75);
    target.rect(x, y, w, 1, edge);
    target.rect(x, y + h - 1, w, 1, edge);
    target.rect(x, y, 1, h, edge);
    target.rect(x + w - 1, y, 1, h, edge);
  };

  // Boneco em pe ou andando, fora da mesa.
  // A fumacinha do cafe: tres filetes que sobem da caneca um pixel a cada
  // STEAM_MS e vao afinando ate sumir (o que muda e a altura, nunca o brilho de
  // uma celula no mesmo lugar). A arte ja tem tres pixels de fuma na caneca; a
  // trilha comeca logo acima deles.
  Scene.prototype.steam = function (target, x, y, now, seed) {
    var step = Math.floor((now + seed) / STEAM_MS) % STEAM_STEPS;
    for (var k = 0; k < 3; k++) {
      var h = (step + k * 2) % STEAM_STEPS;
      var sway = h % 4 < 2 ? 0 : 1;
      target.rect(x + sway, y - h, 1, 1, this.theme.steam, 0.6 - h * 0.09);
    }
  };

  // Sentado no sofa = reservou a almofada, chegou e esta na pausa do lugar. Enquanto
  // ele caminha ate la ainda e um boneco em pe (e passa na frente do sofa).
  Scene.prototype.onSofa = function (actor, now) {
    return actor.sofaSeat >= 0 && actor.mode === 'wandering' && !actor.moving &&
      actor.pauseUntil > now;
  };

  // O sofa como uma unidade de profundidade: as costas, quem esta sentado e a
  // frente das almofadas por cima das pernas — igual a mesa que tape quem trabalha
  // na sua fileira. O `front` da unidade (SOFA_FRONT) e que decide se um boneco
  // passa na frente ou atras dele.
  Scene.prototype.sofa = function (target, now) {
    target.grid(this.grid('meeting_sofa', 0), SOFA_X, SOFA_Y, this.art.palette, 'meeting_sofa');
    var seated = [];
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (actor && this.onSofa(actor, now)) {
        this.sofaSitter(target, actor);
        seated.push(actor);
      }
    }
    target.grid(this.crop('meeting_sofa', 0, 0, SOFA_CUSHION_ROW, 80, 28 - SOFA_CUSHION_ROW),
      SOFA_X, SOFA_Y + SOFA_CUSHION_ROW, this.art.palette, 'sofa:front');
    // A frente do sofa tape a coxa (e o banco, entao nao ha salto quando ele
    // afunda), mas a perna inteira cai na frente dela: sem pe no chao o sentadinho
    // vira um busto flutuando em cima da almofada, e sem o quadril fica um buraco
    // entre a cintura e o joelho. Por isso o bloco comeca na barra da camisa (14
    // linhas = camisa + quadril + canela + sapato) e nao na canela.
    for (var s = 0; s < seated.length; s++) {
      var sitter = seated[s], colors = this.paletteFor(sitter.session);
      target.grid(this.legBlock(sitter.session.style, SOFA_LEG_ROWS), SOFA_SEATS[sitter.sofaSeat],
        SOFA_Y + 28 - SOFA_LEG_ROWS, colors.palette, sitter.session.id + ':legs:sofa');
    }
  };

  // Quem senta no sofa ja chegou e reservou a almofada: o x dele e o centro do
  // assento, e o y e escolhido para a cabeca cair no mesmo pixel de quando ele
  // estava em pe no mesmo lugar (SOFA_SEAT_FEET), entao nao ha salto na troca.
  // A pose e sempre a `seated`, de frente: e a mesma de quem trabalha, mas aqui as
  // almofadas tape a cintura, entao o que aparece e a cara e nao as costas.
  Scene.prototype.sofaSitter = function (target, actor) {
    var session = actor.session;
    var body = this.dressed('seated', 0, session.style);
    var colors = this.paletteFor(session);
    var x = SOFA_SEATS[actor.sofaSeat];
    var y = SOFA_SEAT_TOP - body.rise;
    if (actor.settle > 0) y += Math.round(Math.sin(actor.settle * Math.PI) * 2);
    target.grid(body, x, y, colors.palette,
      session.id + ':' + colors.version + ':seated:sofa');
    this.chestMark(target, x, y, actor);
  };

  Scene.prototype.walker = function (target, actor, now) {
    var session = actor.session;
    var sprite = 'standing';
    var bob = 0;
    var still = actor.mode === 'wandering' && !actor.moving && actor.pauseUntil > now;
    if (actor.moving) {
      var frame = Math.floor((actor.walkDist || 0) / WALK_STEP_CELLS) % WALK_FRAMES;
      var away = actor.dy < 0 && -actor.dy > Math.abs(actor.dx);
      sprite = (away ? 'walking_back_' : actor.cup ? 'walking_coffee_' : 'walking_') + frame;
      if (frame % 4 === 1 || frame % 4 === 2) bob = -1;
    } else if (actor.cup && still) {
      // Parado com a caneca na mao: a arte do cafe traz o braco dobrado e tres
      // pixels de fuma. Um gole a cada SIP_MS sobe o corpo um pixel.
      sprite = 'holding_coffee';
      if ((now + actor.seed) % SIP_MS < 300) bob = -1;
    }
    var sw = bob ? 16 : 18;
    target.rect(Math.round(actor.x + (32 - sw) / 2), Math.round(actor.feet) - 2, sw, 3, '#0f111c', 0.35);
    var body = this.dressed(sprite, 0, session.style);
    var colors = this.paletteFor(session);
    var bx = Math.round(actor.x);
    var by = Math.round(actor.feet) - body.h + bob;
    target.grid(body, bx, by, colors.palette,
      session.id + ':' + colors.version + ':' + sprite + ':0');
    this.chestMark(target, bx, by, actor);
    this.prismInHand(target, actor);
    if (sprite === 'holding_coffee') this.steam(target, bx + STEAM_X, by + STEAM_Y, now, actor.seed);
  };

  Scene.prototype.puller = function (target, actor) {
    var session = actor.session;
    var body = this.dressed('standing', 0, session.style);
    var colors = this.paletteFor(session);
    var lean = Math.round(Math.sin(actor.pull * Math.PI) * 2);
    var px = seatX(actor.desk);
    var py = Math.round(actor.feet) - body.h - lean;
    target.grid(body, px, py, colors.palette,
      session.id + ':' + colors.version + ':standing:0');
    this.chestMark(target, px, py, actor);
  };

  // O cracha: placa clara com borda escura e o numero em digitos de 5x7. A largura
  // segue os digitos (7 celulas para mesa 1..9, 13 para 10..12) mas a altura e fixa,
  // senao as mesas de um digito pareceriam outro objeto. `centerX` e o eixo horizontal
  // da placa e `top` a linha do topo.
  Scene.prototype.tag = function (target, centerX, top, n) {
    var s = String(n), ink = s.length * (TAG_W + TAG_GAP) - TAG_GAP;
    var w = ink + TAG_PAD * 2, x = Math.round(centerX - w / 2), x0 = x + Math.round((w - ink) / 2), i;
    target.rect(x, top, w, TAG_H, TAG_PLATE);
    target.rect(x, top, w, 1, TAG_INK);
    target.rect(x, top + TAG_H - 1, w, 1, TAG_INK);
    for (i = 0; i < s.length; i++) {
      this.glyph(target, DIGIT_FONT[s.charAt(i)], x0 + i * (TAG_W + TAG_GAP), top + 1, TAG_INK, 1, 1);
    }
    return w;
  };

  // O numero da mesa no painel da frente. A mesa vazia tambem leva, porque sem o
  // numero dela a sala deixa de ser o mapa que associa o cracha do boneco a uma mesa.
  Scene.prototype.deskTag = function (target, index) {
    this.tag(target, deskX(index) + DESK_TAG_CX, deskY(index) + DESK_TAG_TOP, index + 1);
  };

  // O numero da mesa na camisa de quem anda: a plaquinha da mesa fica la embaixo,
  // entao quem sai da mesa leva o cracha junto. Fica por cima do braco (medido nas 30
  // quadros do ciclo: a faixa do peito 28..32 tem 15 celulas de largura na frente e nas
  // costas e a barriga 33..37 tem 13 na frente, mas nenhuma delas e limpa em todos os
  // quadros) e ancorado no eixo do corpo, nao no centro da faixa da camisa.
  Scene.prototype.chestMark = function (target, bx, by, actor) {
    this.tag(target, bx + SHIRT_CX, by + SHIRT_TOP, actor.desk + 1);
  };

  // O cartao dobrado: a face de tras da dobradura aparece um pixel acima da de
  // frente, a frente e clara com a borda escura (a mesma linguagem do cracha) e as
  // duas linhas no meio. `x`,`y` sao o canto superior esquerdo da face da frente;
  // `grounded` poe a sombra de um pixel embaixo, para ele parecer em pe no tampo.
  Scene.prototype.prismWord = function (target, x, y, word, color) {
    for (var i = 0; i < word.length; i++) {
      this.glyph(target, PRISM_FONT[word.charAt(i)], x + i * (PRISM_GLYPH_W + PRISM_GAP),
        y, color, 1, 1);
    }
  };

  Scene.prototype.prismCard = function (target, x, y, grounded) {
    if (grounded) target.rect(x + 1, y + PRISM_H, PRISM_W - 2, 1, '#0f111c', 0.25);
    target.rect(x + 1, y - 1, PRISM_W - 2, 1, PRISM_BACK);
    target.rect(x, y, PRISM_W, PRISM_H, TAG_PLATE);
    target.rect(x, y, 1, PRISM_H, TAG_INK);
    target.rect(x + PRISM_W - 1, y, 1, PRISM_H, TAG_INK);
    target.rect(x + 1, y + PRISM_H - 1, PRISM_W - 2, 1, TAG_INK);
    this.prismWord(target, x + 1, y + PRISM_LINE1, 'SIDE', TAG_INK);
    this.prismWord(target, x + 1, y + PRISM_LINE2, 'TASK', TAG_INK);
  };

  // Na entrada e na saida ele carrega o prisma na mao; nos outros modos (sentado,
  // puxando a cadeira, passeando, voltando) o cartao fica em pe no tampo, porque a
  // mesa continua sendo de side task mesmo com o dono no sofa. Fechar a janela ja
  // tira a mesa da sala (o leitor marca a conversa como morta), entao o boneco sai
  // carregando o prisma e a mesa fica limpa depois dele.
  function carrying(actor) {
    return actor.mode === 'entering' || actor.mode === 'leaving';
  }

  Scene.prototype.prismOnDesk = function (target, actor) {
    if (!actor.session || !actor.session.side || carrying(actor)) return;
    this.prismCard(target, deskX(actor.desk) + PRISM_LX, deskY(actor.desk) + PRISM_LY, true);
  };

  Scene.prototype.prismInHand = function (target, actor) {
    if (!actor.session || !actor.session.side || !carrying(actor)) return;
    this.prismCard(target, Math.round(actor.x) + PRISM_HX,
      Math.round(actor.feet) - PRISM_HY - PRISM_H, false);
  };

  // Colarinho e gravata do supervisor: ele ja entra de gravata, andando ou parado
  // (de costas nao se ve a gravata).
  function supTie(target, vx, vy) {
    target.rect(vx + 14, vy + 26, 4, 2, '#e8e6e0');
    target.rect(vx + 15, vy + 27, 2, 1, '#9e3c38');
    target.rect(vx + 15, vy + 28, 2, 5, '#c25450');
  }

  Scene.prototype.walkVisitor = function (target, v, now) {
    var frame = Math.floor((v.walkDist || 0) / WALK_STEP_CELLS) % WALK_FRAMES;
    var away = v.dy < 0 && -v.dy > Math.abs(v.dx);
    var sprite = (away ? 'walking_back_' : 'walking_') + frame;
    var bob = (frame % 4 === 1 || frame % 4 === 2) ? -1 : 0;
    if (v.kind === 'sub') {
      // Ele carrega o proprio banquinho na mao esquerda e o teclado na direita. As
      // maos do boneco em pe ficam nas linhas 34..36 da grade de 48, entao os dois
      // vao pendurados a partir de feet-14 e ficam um pouco acima do chao. Desenhados
      // antes do corpo: a borda de dentro some atras do braco e le como "segurando".
      var fy = Math.round(v.feet) - 14 + bob;
      target.grid(this.grid('banquinho', 0), Math.round(v.x) - 12, fy + 1,
        this.art.palette, 'banquinho');
      target.grid(this.grid('teclado', 0), Math.round(v.x) + 26, fy + 2,
        this.art.palette, 'teclado');
    }
    var sw = bob ? 16 : 18;
    target.rect(Math.round(v.x + (32 - sw) / 2), Math.round(v.feet) - 2, sw, 3, '#0f111c', 0.35);
    var body = this.dressed(sprite, 0, v.style);
    var pal = v.kind === 'sup' ? this.supPalette() : this.subPalette(v);
    var bx = Math.round(v.x);
    var by = Math.round(v.feet) - body.h + bob;
    target.grid(body, bx, by, pal, v.id + ':' + sprite + ':0');
    if (v.kind === 'sup' && !away) supTie(target, bx, by);
  };

  Scene.prototype.activeVisitor = function (target, actor, v, now) {
    var dx = deskX(actor.desk);
    var dy = deskY(actor.desk);
    if (v.kind === 'sub') {
      // De PERFIL, virado para a mesa, com os dois bracos saindo do ombro e as duas
      // maos em cima das teclas. O segundo quadro inverte qual mao esta afundada, o
      // revezamento de `typing_0`/`typing_1` da pack - e isso que faz ele ler como
      // quem esta digitando e nao como uma estatua com a mao pousada.
      var placed = kbPlaced(v, now);
      var working = actor.session && WORKING[actor.session.state];
      var frame = placed && working && typingFrame(v, now) === 1 ? 1 : 0;
      var body = this.dressed('sub_desk', frame, v.style, true);
      var pal = this.subPalette(v);
      var bx = dx + SUB_SEAT_COL;
      var by = dy - 32 + SUB_SEAT_DROP - body.rise;
      // O banquinho vai por baixo do corpo, ancorado na MESA e nao no tronco: o
      // tronco sobe com o cabelo (`rise`), e se ele subir junto o assento descola do
      // quadril. A perna nao precisa mais de recorte - o proprio quadro de perfil ja
      // traz a coxa, a canela e o sapato, tudo nos slots do agente.
      target.grid(this.grid('banquinho', 0), bx + SUB_STOOL_COL, dy + SUB_STOOL_ROW,
        this.art.palette, 'banquinho');
      if (!placed) {
        // Ele ainda esta apoiando o teclado: nos primeiros KB_MS o teclado desce e
        // recua ate o canto direito do tampo, onde a mesa passa a desenha-lo. Fica
        // atras do corpo para o braco terminar em cima das teclas.
        var kb = this.grid('teclado', 0);
        var p = (now - (v.activeAt || 0)) / KB_MS;
        p = 1 - (1 - p) * (1 - p);
        if (p > 1) p = 1;
        var kx = dx + KB_COL + Math.round(6 * (1 - p));
        var ky = dy + KB_ROW - kb.h + 1 - Math.round(7 * (1 - p));
        target.grid(kb, kx, ky, this.art.palette, 'teclado');
      }
      target.grid(body, bx, by, pal, v.id + ':sub_desk:' + frame);
      return;
    }
    // Supervisor de terno e bracos cruzados, conferindo o trabalho de tras. A pack
    // nao tem pose de gesto nenhuma, entao o `standing_arms` e a grade do
    // `standing` com os dois antebracos dobrados sobre o peito
    // (arte/standing_arms@4x.sprite): sem prancheta na mao e sem mao pendurada na
    // lateral, ele para de ler como "mais um digitando na mesa".
    var nod = Math.sin((now + v.seed % SUP_NOD_MS) / SUP_NOD_MS * 2 * Math.PI) > 0.72 ? -1 : 0;
    var sbody = this.dressed('standing_arms', 0, v.style);
    var vx = Math.round(v.x);
    var vy = Math.round(v.feet) - sbody.h + nod;
    target.grid(sbody, vx, vy, this.supPalette(), v.id + ':standing_arms:0');
    // Colarinho e no por cima do braco cruzado: e o que diz que o terno e de quem
    // confere, nao de quem trabalha. A gravata nao continua abaixo do braco porque o
    // tampo ja cobre a cintura dele, entao nao ha onde ela aparecer.
    target.rect(vx + 14, vy + 26, 4, 2, '#e8e6e0');
    target.rect(vx + 15, vy + 27, 2, 1, '#9e3c38');
    target.rect(vx + 14, vy + 28, 3, 1, '#c25450');
  };

  // A plaquinha do helper: 'sub' ou 'sup'. A contagem e por tipo, nao da mesa —
  // uma mesa com dois subs e um sup mostra 'sub x2' em cima do sub e 'sup' em cima
  // do supervisor.
  Scene.prototype.visitorBadge = function (target, actor, v) {
    var dx = deskX(actor.desk);
    var dy = deskY(actor.desk);
    var total = countKind(actor.session, v.kind);
    if (total < 1) total = 1;
    var wide = total > 1;
    var w = wide ? 24 : 14;
    // A plaquinha fica centrada na cabeca: no perfil da grade de 32 a cara inteira
    // (pele e cabelo) ocupa as colunas 5..21, entao o meio da cabeca e a 12. No supervisor
    // da grade em pe a cara e 8..23, meio na 15 — e o `bx` e a ESQUERDA da caixa (o texto
    // sai de bx + w/2), entao as duas ancoras tem de descontar metade da largura. Antes
    // disso a placa do sup saia sete colunas a leste, pendurada no ombro e meio fora da
    // cabeca, o que ficou obvio quando ele passou para a quina esquerda da mesa.
    var bx = v.kind === 'sub' ? dx + SUB_SEAT_COL + 12 - (w >> 1)
      : Math.round(v.x) + 15 - (w >> 1);
    // A plaquinha fica acima da cabeca e desce junto com o sub sentado, entao ela e
    // ancorada na linha real do topo do boneco montado (o cabelo alto sobe o topo e a
    // placa encostava na mecha). No supervisor o ultimo quadro antes do tampo e a linha
    // de baixo do balao de estado, entao a folga de uma linha em relacao aos pes e o que
    // impede a placa de encostar na borda do balao quando o texto vai ate a largura maxima.
    var by;
    if (v.kind === 'sub') {
      var g = this.dressed('sub_desk', 0, v.style, true);
      by = dy - 32 + SUB_SEAT_DROP - g.rise + g.top - 9;
    } else {
      by = Math.round(v.feet) - 40;
    }
    var color = v.kind === 'sup' ? this.theme.attention : this.theme.sleepZ;
    var label = wide ? v.kind + ' x' + total : v.kind;
    target.rect(bx, by, w, 7, this.theme.balloon);
    target.rect(bx, by, w, 1, color, 0.7);
    target.rect(bx, by + 6, w, 1, color, 0.7);
    target.text(bx + w / 2, by + 1, label, color, w - 2, 4.5, 3.5, 5);
  };

  Scene.prototype.emptyDesk = function (target, index) {
    var dx = deskX(index);
    var dy = deskY(index);
    var desk = this.grid('desk', 0);
    target.grid(desk, dx, dy - 4, this.art.palette, 'desk');
    target.rect(dx + 12, dy - 3, 32, 14, '#14151e', 0.35);
    this.deskTag(target, index);
  };

  // Boneco sentado atras da mesa: a mesa e desenhada por cima dele.
  Scene.prototype.sitter = function (target, actor, now) {
    var session = actor.session;
    var sprite = 'seated';
    var tf = -1;
    var yOff = 0;
    if (WORKING[session.state]) {
      tf = typingFrame(actor, now);
      if (tf >= 0) {
        sprite = 'typing_' + tf;
        if (tf === 1) yOff -= 1;
      }
    } else if (this.napping(actor, now)) {
      sprite = 'seated_sleeping';
      if (Math.sin((now + actor.seed % 3200) / 3200 * 2 * Math.PI) > 0.5) yOff += 1;
    } else if (NEEDS_ACTION[session.state]) {
      if (Math.sin((now + actor.seed % 1200) / 1200 * 2 * Math.PI) > 0.55) yOff -= 1;
    } else if (session.state === 'thinking') {
      if (Math.sin((now + actor.seed % 2400) / 2400 * 2 * Math.PI) > 0.65) yOff -= 1;
    }
    if (actor.settle > 0) yOff += Math.round(Math.sin(actor.settle * Math.PI) * 2);

    var body = this.dressed(sprite, 0, session.style);
    var colors = this.paletteFor(session);
    var x = seatX(actor.desk);
    var y = deskY(actor.desk) - 32 - body.rise + yOff;
    if (NEEDS_ACTION[session.state]) this.halo(target, body, x, y, sprite + ':' + session.style);
    target.grid(body, x, y, colors.palette,
      session.id + ':' + colors.version + ':' + sprite + ':0');
    this.screenGlow(target, actor, now);
  };

  // Brilho suave do monitor no rosto de quem trabalha, na cor do agente.
  Scene.prototype.screenGlow = function (target, actor, now) {
    var glow = actor.glow || 0;
    if (!(glow > 0.01)) return;
    var color = AGENT_COLORS[actor.session.agent] || AGENT_COLORS.qoder;
    var phase = ((now + actor.seed % GLOW_PULSE_MS) % GLOW_PULSE_MS) / GLOW_PULSE_MS;
    var strength = glow * (GLOW_BASE + GLOW_SWING * Math.sin(phase * 2 * Math.PI));
    var key = typingFrame(actor, now);
    if (key > 0) strength += glow * GLOW_TYPE;
    var dx = deskX(actor.desk);
    var top = deskY(actor.desk) - 4;
    for (var i = 0; i < GLOW_BANDS.length; i++) {
      var w = MONITOR_W - i * 4;
      var x = dx + MONITOR_X + i * 2;
      var y = top - (i + 1) * GLOW_BAND_H;
      target.rect(x, y, w, GLOW_BAND_H, color, strength * GLOW_BANDS[i]);
    }
    target.rect(dx + MONITOR_X + 2, top - 1, MONITOR_W - 4, 1, color, Math.min(0.7, strength * 1.4));
  };

  // A silhueta do boneco, 1 celula para cada lado, na cor de atencao: usa um
  // unico sprite ambar em cache desenhado nos 4 deslocamentos.
  Scene.prototype.halo = function (target, body, x, y, key) {
    var att = this.theme.attention;
    if (!this.amber) {
      this.amber = this.art.palette.map(function () { return att; });
    }
    var cacheKey = (this.config.theme === 'tokyo-night' ? 'halo:' : 'halo:' + this.config.theme + ':') + key;
    target.grid(body, x - 1, y, this.amber, cacheKey);
    target.grid(body, x + 1, y, this.amber, cacheKey);
    target.grid(body, x, y - 1, this.amber, cacheKey);
    target.grid(body, x, y + 1, this.amber, cacheKey);
  };

  // A mesa fica sempre no lugar, com ou sem boneco em cima: a pilha de tokens,
  // os efeitos de quem esta sentado e o nome do chat.
  Scene.prototype.desk = function (target, actor, now) {
    var session = actor.session;
    var dx = deskX(actor.desk);
    var dy = deskY(actor.desk);
    var desk = this.grid('desk', 0);
    target.grid(desk, dx, dy - 4, this.art.palette, 'desk');

    if (this.config.showTokens) {
      var pop = actor.tokenPop || 0;
      var popP = 1 - pop;
      var towerBounce = (pop > 0 && popP > 0.75) ? -1 : 0;
      var level = towerLevel(session.tokens);
      if (level > 0) {
        var tower = this.grid('token_tower', level - 1);
        target.grid(tower, dx + desk.marks.tower[0] - TOWER_PULL,
          dy - 4 + desk.marks.tower[1] - tower.h + 1 + towerBounce,
          this.art.palette, 'tower:' + level);
      }
      if (pop > 0) {
        var fx = Math.round(dx + 24 + (desk.marks.tower[0] - TOWER_PULL - 24) * popP);
        var fy = Math.round(dy - 4 - Math.sin(popP * Math.PI) * 14 + (desk.marks.tower[1] - 4) * popP);
        target.rect(fx, fy, 6, 3, '#e8e6e0', 0.9);
        target.rect(fx + 1, fy + 1, 4, 1, this.theme.replied, 0.7);
      }
    }

    // O teclado que o sub apoiou fica no canto direito do tampo enquanto ele esta
    // sentado: a mesa desenha primeiro para o corpo dele sair por cima com as maos
    // em cima das teclas.
    if (kbPlaced(visitorOf(actor, 'sub'), now)) {
      var kb = this.grid('teclado', 0);
      var kx = dx + KB_COL;
      var ky = dy + KB_ROW - kb.h + 1;
      target.rect(kx + kb.marks.cable[0] - 6, ky + kb.marks.cable[1], 7, 1, '#1a1a22');
      target.grid(kb, kx, ky, this.art.palette, 'teclado');
    }

    this.prismOnDesk(target, actor);

    if (actor.mode === 'seated') {
      var headX = dx + 12;
      var headY = dy - 32;
      var napping = this.napping(actor, now);
      if (this.config.showBalloons && session.doing && !napping) {
        var balloonMode = NEEDS_ACTION[session.state] ? 'urgent' : (REPLIED[session.state] ? 'replied' : '');
        this.balloon(target, dx + DESK_W / 2, dy - BALLOON_TOP, this.translateDoing(session.doing), balloonMode, now);
      } else if (session.state === 'thinking') {
        this.thought(target, headX + 6, headY - 24, now);
      }
      if (napping) this.sleepZ(target, headX + 20, headY, now + actor.seed % Z_CYCLE_MS);
    }

    if (session.agent) this.plate(target, dx + DESK_W / 2, dy + PLATE_Y, session.agent);

    this.deskTag(target, actor.desk);
    this.label(target, dx + DESK_W / 2, dy + LABEL_TOP, this.translateLabel(session.label || ''));
  };

  // Mantem os caches de medida alinhados com o alvo atual (e ignora alvos
  // vazios como o `blank` do preview.js, onde measure devolve 0).
  Scene.prototype.syncMeasureCache = function (target) {
    var probe = Math.round(target.measure('M', 8) * 10);
    if (probe <= 0) return false;
    if (probe !== this.labelProbe) {
      this.labelCache = {};
      this.labelCount = 0;
      this.measureCache = {};
      this.measureCount = 0;
      this.labelProbe = probe;
    }
    return true;
  };

  Scene.prototype.measureText = function (target, str, sizeCells) {
    if (!this.syncMeasureCache(target)) return target.measure(str, sizeCells);
    var key = sizeCells + ':' + str;
    var cached = this.measureCache[key];
    if (cached !== undefined) return cached;
    if (this.measureCount >= 128) {
      this.measureCache = {};
      this.measureCount = 0;
    }
    cached = target.measure(str, sizeCells);
    this.measureCache[key] = cached;
    this.measureCount++;
    return cached;
  };

  // O nome do chat, sempre inteiro e sempre dentro da largura da mesa: uma
  // linha se couber; senao, duas linhas, encolhendo a letra ate caber.
  Scene.prototype.label = function (target, centerX, top, text) {
    if (!text) return;

    var canCache = this.syncMeasureCache(target);
    var layout = canCache ? this.labelCache[text] : null;
    if (!layout) {
      var size = LABEL_SIZE;
      while (size > LABEL_MIN && target.measure(text, size) > DESK_W) size -= 0.5;
      if (target.measure(text, size) <= DESK_W) {
        layout = { single: true, size: size };
      } else {
        // Duas linhas: o maior tamanho de letra em que algum corte entre palavras
        // faz as duas caberem, escolhendo o corte mais equilibrado.
        var words = text.split(' ');
        var best = null;
        for (var s = LABEL_MIN2; s >= LABEL_FLOOR && !best; s -= 0.5) {
          for (var i = 1; i < words.length; i++) {
            var a = words.slice(0, i).join(' ');
            var b = words.slice(i).join(' ');
            var widest = Math.max(target.measure(a, s), target.measure(b, s));
            if (widest <= DESK_W && (!best || widest < best.widest)) {
              best = { single: false, a: a, b: b, size: s, widest: widest };
            }
          }
        }

        // Uma palavra so, maior que a mesa: quebra no meio.
        if (!best) {
          var half = Math.ceil(text.length / 2);
          var head = text.slice(0, half);
          var tail = text.slice(half);
          var small = LABEL_MIN2;
          while (small > LABEL_FLOOR &&
              (target.measure(head, small) > DESK_W || target.measure(tail, small) > DESK_W)) {
            small -= 0.5;
          }
          best = { single: false, a: head, b: tail, size: small, widest: 0 };
        }
        layout = best;
      }
      if (canCache) {
        if (this.labelCount >= 128) {
          this.labelCache = {};
          this.labelCount = 0;
        }
        this.labelCache[text] = layout;
        this.labelCount++;
      }
    }

    if (layout.single) {
      target.text(centerX, top + 1, text, this.theme.label, DESK_W, layout.size, layout.size, 8);
      return;
    }
    target.text(centerX, top + 1, layout.a, this.theme.label, DESK_W, layout.size, layout.size, layout.size);
    target.text(centerX, top + 2 + layout.size, layout.b, this.theme.label, DESK_W, layout.size, layout.size, layout.size);
  };

  // A plaquinha com o nome do agente, no painel da frente da mesa.
  Scene.prototype.plate = function (target, centerX, top, agent) {
    var color = AGENT_COLORS[agent] || this.theme.label;
    var textW = this.measureText(target, agent, PLATE_TEXT);
    var w = Math.ceil(textW) + 6;
    var x = Math.round(centerX - w / 2);
    target.rect(x, top, w, PLATE_H, this.theme.balloon);
    target.text(centerX, top, agent, color, w - 4, PLATE_TEXT, 0, PLATE_H);
  };

  // O balao com o que o chat esta fazendo, em cima da cabeca. Quem precisa do
  // usuario ganha o balao ambar com "!"; fim de turno mostra bolinha azul suave.
  Scene.prototype.balloon = function (target, centerX, top, text, mode, now) {
    var urgent = mode === 'urgent' || mode === true;
    var replied = mode === 'replied';
    if (urgent && Math.cos(now / BLINK_MS * 2 * Math.PI) > 0.5) top -= 1;
    var markW = urgent ? 9 : (replied ? 7 : 0);
    var textW = this.measureText(target, text, BALLOON_TEXT);
    var w = Math.min(BALLOON_MAX, Math.ceil(markW + textW) + 8);
    var x = Math.round(centerX - w / 2);
    var th = this.theme;
    var edge = urgent ? th.attention : (replied ? th.replied : th.trim);
    var ink = urgent ? th.attention : (replied ? th.repliedInk : th.label);
    var tail = Math.round(centerX);

    target.rect(x, top, w, BALLOON_H, th.balloon);
    target.rect(x, top, w, 1, edge);
    target.rect(x, top + BALLOON_H - 1, w, 1, edge);
    target.rect(x, top, 1, BALLOON_H, edge);
    target.rect(x + w - 1, top, 1, BALLOON_H, edge);
    target.rect(tail - 2, top + BALLOON_H, 4, 2, edge);
    target.rect(tail - 1, top + BALLOON_H + 2, 2, 2, edge);

    var left = x + 4;
    if (urgent) {
      var pulse = 0.5 + 0.5 * Math.cos(now / BLINK_MS * 2 * Math.PI);
      this.glyph(target, SMALL_MARK, left, top + 1, th.attention, 0.6 + 0.4 * pulse, 2);
      left += markW;
    } else if (replied) {
      var dotPulse = 0.5 + 0.5 * Math.cos(now / BLINK_MS * 2 * Math.PI);
      target.rect(left, top + 4, 4, 4, th.replied, 0.55 + 0.45 * dotPulse);
      left += markW;
    }
    target.text(left + textW / 2, top + 3, text, ink, BALLOON_MAX - 8 - markW, BALLOON_TEXT);
  };

  Scene.prototype.glyph = function (target, rows, x, y, color, alpha, size) {
    var step = size || 4;
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < rows[r].length; c++) {
        if (rows[r].charAt(c) === '#') target.rect(x + c * step, y + r * step, step, step, color, alpha);
      }
    }
  };

  // O "z" que sobe e some (effects__look.rs).
  Scene.prototype.sleepZ = function (target, x, headY, clock) {
    var phase = clock % Z_CYCLE_MS;
    if (phase >= Z_RISE_MS) return;
    var t = phase / Z_RISE_MS;
    var alpha = 0.9 * Math.min(1, phase / 150) * (1 - t);
    if (alpha < 0.06) return;
    var rise = Math.round(t * Z_MAX_RISE * 4);
    var sway = Math.round(Math.sin(t * 2 * Math.PI) * 2);
    this.glyph(target, SLEEP_Z, x + sway, headY - 12 - rise, this.theme.sleepZ, alpha);
  };

  // Tres pontinhos que vao aparecendo: o "pensando" que o pixtuoid nao tem.
  Scene.prototype.thought = function (target, x, y, now) {
    for (var i = 0; i < 3; i++) {
      var wave = Math.max(0, Math.sin(now / 260 - i * 1.1));
      var lift = Math.round(wave * 3);
      var alpha = 0.45 + 0.55 * wave;
      target.rect(x + i * 8, y - lift, 4, 4, this.theme.thinking, alpha);
    }
  };

  return {
    Scene: Scene,
    ROOM_W: ROOM_W,
    ROOM_H: ROOM_H,
    COLS: COLS,
    ROWS: ROWS
  };
}));
