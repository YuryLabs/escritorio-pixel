'use strict';

// O que os nomes das conversas do Qoder sao, lidos no banco do proprio Qoder.
//
// O aviso do hook nao traz titulo nenhum, e o arquivo .jsonl da conversa continua
// no disco depois de apagar o chat — entao so o banco responde as tres perguntas
// que a sala precisa sobre o Qoder:
//   - "qual e o nome?": o campo `title` da tabela chat_sessions;
//   - "a conversa ainda existe?": os flags `deleted_at` / `archived`;
//   - "o usuario ja viu?": o `handled_at` da tabela local_inbox_items (vejam-se
//     `readViewed` e `viewedAt` logo abaixo).
//
// O banco esta aberto AGORA pelo app do Qoder. Este modulo abre uma unica
// conexao somente-leitura (`readOnly: true` + `PRAGMA busy_timeout = 2000`) e
// nunca escreve; nem uma linha do conteudo da conversa e lida.
//
// Interface (id = 'qoder:<session_id>'), chamada pelo servidor e pela sala:
//   refresh(now)  consulta o banco no maximo uma vez a cada REFRESH_MS (quem
//                 chama e o servidor, no tick — a sala nao chama);
//   title(id)     o titulo guardado da ultima consulta boa, ou '';
//   exists(id)    false quando a conversa foi vista numa consulta boa e sumiu da
//                 seguinte, e false para quem nenhuma consulta boa ja viu a partir
//                 da consulta seguinte ao primeiro pedido (graca de 1 consulta: o
//                 aviso pode chegar antes de o banco gravar a linha; depois do
//                 veredito o fantasma sai da sala em no maximo ~2 REFRESH_MS);
//   viewedAt(id)  quando o usuario viu a conversa pela ultima vez (ms), ou 0 —
//                 lookup de Map como title/exists, nunca consulta;
//   isSide(id)    true so quando a ultima consulta boa viu a linha como
//                 `sideChat` — a mesa entao mostra o prisma de SIDE;
//   recent(cutoff) [{id, label, folder, side, updatedAt}] das conversas vivas mexidas
//                  depois de cutoff (ms) — uma consulta so, feita no arranque
//                  para reabrir as mesas dos ultimos 30 minutos. A novidade fica
//                  no 'mexida': o updated_at do banco NAO acompanha a atividade
//                  (medido em 2026-12-15: o mais novo vivo tinha 118 min com
//                  chats abertos), entao updatedAt = max(updated_at, data de
//                  modificacao do transcript ~/.qoder/projects/<cwd codificada>/
//                  <session_id>.jsonl) — so um stat por linha viva, o conteudo
//                  do arquivo nunca e lido.
//
// Banco ausente, travado ou sem node:sqlite nao apaga mesa nenhuma nem lanca: o
// servidor roda o dia inteiro. Em caso de falha a conexao e fechada, o erro vai
// para o log no maximo uma vez por minuto, e o Map fica exatamente como estava.
// Uma consulta BOA que de subitamente zero conversas vivas, tendo o modulo
// conversas conhecidas, tambem e tratada como suspeita (ver `refresh`).
//
// O relogio deste modulo serve para duas coisinhas e so: o intervalo da consulta
// (REFRESH_MS) e o limite do registro no log (ERROR_LOG_MS). Nunca para o tempo
// de uma mesa — o updatedAt de cada fato vem dos dados (o instante do aviso, ou o
// updated_at / a data do transcript no `recent`). `refresh(now)` usa o relogio
// que o servidor passa; quando o chamador nao passa um numero utilisavel, cai no
// Date.now() apenas para medir esses dois intervalos.

var fs = require('fs');
var os = require('os');
var path = require('path');

var REFRESH_MS = 10000;      // intervalo da consulta ao banco
var ERROR_LOG_MS = 60000;    // o mesmo erro registrado no maximo 1x por minuto
var GONE_MAX = 256;          // teto de ids mortos em memoria (uso 24/7)

// As conversas que merecem mesa. `sideChat` e a janela lateral de um chat: ela tem
// mesa, mas com o prisma de SIDE em cima do tampo, e a mesa tem de sumir quando a
// janela fecha — medido no banco vivo (2026-12-26): a janela fechada desta conversa
// tem `side_chat_closed_at` = `deleted_at` e `archived` = 1, entao o fechamento ja
// esta registrado antes de a linha sair do ar. O filtro abaixo cobre o caso de a
// janela fechar sem a linha ser apagada; os dois `coalesce` sao para build que nao
// preenche um dos campos (NULL nunca pode significar "fechada").
var LIVE_PLAIN = ' where deleted_at is null and archived = 0';
var LIVE_SIDE = LIVE_PLAIN + " and (session_kind is null or session_kind <> 'sideChat' or" +
  " (coalesce(side_chat_closed_at, 0) = 0 and coalesce(side_chat_lifecycle_state, 'active') <> 'closed'))";

function trimGone(gone) {
  var keys = Object.keys(gone);
  if (keys.length <= GONE_MAX) return;
  var cut = keys.length - GONE_MAX;
  for (var i = 0; i < cut; i++) delete gone[keys[i]];
}

// Em Node velho o node:sqlite nao existe: o leitor fica mudo (title '', exists
// true, recent []), que e o fail-open que o plano pede — a sala nao esvazia.
var sqlite = null;
try {
  sqlite = require('node:sqlite');
} catch (error) {
  sqlite = null;
}

// O nome da pasta no fim de um caminho (mesma regra da sala, com / ou \).
function baseName(filePath) {
  var s = String(filePath === null || filePath === undefined ? '' : filePath)
    .replace(/[\\/]+$/, '');
  var i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return s.slice(i + 1);
}

// A pasta do transcript no ~/.qoder/projects: cada caractere do cwd que nao e
// letra nem numero vira '-'. Regra medida nesta maquina em 2026-12-15 —
// 'C:\Users\demo\projects\escritorio-pixel' ->
// 'C--Users-demo-projects-escritorio-pixel'.
function encodeFolder(cwd) {
  return String(cwd === null || cwd === undefined ? '' : cwd)
    .replace(/[^A-Za-z0-9]/g, '-');
}

// 'qoder:<session_id>' -> o session_id cru; '' para qualquer outra coisa (outro
// agente, id vazio). O session_id e texto do banco, nunca vira caminho de
// arquivo aqui, entao nao precisa de mais guarda que o prefixo.
function parse(id) {
  var text = String(id || '');
  return text.slice(0, 6) === 'qoder:' && text.length > 6 ? text.slice(6) : '';
}

function Qoder(options) {
  options = options || {};
  var home = options.home || os.homedir();
  // O banco do app Qoder (medido nesta maquina; abrir sempre readOnly).
  this.dbFile = options.dbFile ||
    path.join(home, 'AppData', 'Roaming', 'com.qoder.app.stable', 'main.sqlite');
  // Onde o Qoder guarda os transcripts das conversas (o recent stata um arquivo
  // aqui por linha viva; o conteudo nunca e lido).
  this.projectsDir = path.join(home, '.qoder', 'projects');
  this.log = typeof options.log === 'function' ? options.log : function (msg) {
    console.error(msg);
  };
  // session_id -> {title, folder, side} da ultima consulta boa. Null-prototype: o id
  // vem de fora e 'toString' nao pode virar mesa.
  this.rows = Object.create(null);
  // session_id que alguma consulta boa confirmou mortos (sumiram das linhas, ou
  // nunca apareceram nelas depois do prazo do `pending`): estes saem da sala.
  this.gone = Object.create(null);
  // session_id que o `exists` viu sem nenhuma consulta boa conhecer ainda (mesa
  // nascida de aviso vivo, ou mesa restaurada do config/room.json): o pedido mais
  // recente fica true; a proxima consulta boa da o veredito (tem linha -> existe,
  // nao tem -> vira gone). Assim o fantasma do arquivo de estado nao e imortal.
  this.pending = Object.create(null);
  // session_id -> quando o usuario viu a conversa pela ultima vez (ms), da
  // ultima consulta boa. Null-prototype pelo mesmo motivo de `rows`.
  this.viewed = Object.create(null);
  this.hasGood = false;
  // null = ainda nao olhou o schema; true/false = a tabela tem a coluna de lado da
  // conversa (`kindCol`) e a de fechamento da janela lateral (`sideCols`).
  this.kindCol = false;
  this.sideCols = null;
  this.db = null;
  this.dvStmt = null;
  this.lastDataVersion = null;
  this.lastTry = -Infinity;
  this.lastErrorAt = -Infinity;
}

// Abre (ou reabre) a conexao somente-leitura e prepara a checagem de versao.
// O busy_timeout de 2 s e para o banco estar ocupado pelo Qoder no instante da consulta.
Qoder.prototype.open = function () {
  if (!this.db) {
    this.db = new sqlite.DatabaseSync(this.dbFile, { readOnly: true });
    this.db.exec('PRAGMA busy_timeout = 2000');
    this.dvStmt = this.db.prepare('pragma data_version');
  }
};

Qoder.prototype.close = function () {
  if (!this.db) return;
  try {
    this.db.close();
  } catch (error) {
    // Ja estava fechada; nao ha o que fazer.
  }
  this.db = null;
  this.dvStmt = null;
  this.lastDataVersion = null;
  // Trocar de conexao pode trocar de banco: a sonda de schema refaz na reabertura.
  this.kindCol = false;
  this.sideCols = null;
};

// Um erro de banco registrado no maximo uma vez por minuto, no relogio que o
// chamador passou (o teste roda com relogio de mentira).
Qoder.prototype.logError = function (message, at) {
  if (at - this.lastErrorAt < ERROR_LOG_MS) return;
  this.lastErrorAt = at;
  this.log('qoder: ' + message);
};

// A sonda do schema, uma vez so por conexao ao banco e nunca lanca: build velho de
// banco nao tem nenhuma das duas colunas, e pedir `session_kind` na consulta seria
// derrubar a leitura inteira (a sala esvaziaria). Sem as colunas, a consulta fica a
// de antes: mesa de side chat so sai quando a linha e apagada.
Qoder.prototype.probeSide = function (handle) {
  var db = handle || this.db;
  if (this.sideCols !== null) return;
  this.kindCol = false;
  this.sideCols = false;
  try {
    var probe = db.prepare("select (select count(*) from pragma_table_info('chat_sessions')" +
      " where name = 'session_kind') as kind," +
      " (select count(*) from pragma_table_info('chat_sessions')" +
      " where name = 'side_chat_closed_at') as closed").get();
    this.kindCol = !!(probe && probe.kind);
    this.sideCols = !!(probe && probe.closed);
  } catch (error) {
    // Sem pragma_table_info: segue com a consulta simples.
  }
};

// O SELECT das conversas vivas. `cols` sao as colunas extras que o chamador precisa
// (o arranque pede o updated_at); o resto e decidido pela sonda.
Qoder.prototype.liveSelect = function (handle, cols) {
  this.probeSide(handle);
  return 'select session_id, title, cwd' + (cols || '') +
    (this.kindCol ? ', session_kind' : '') + ' from chat_sessions' +
    (this.kindCol && this.sideCols ? LIVE_SIDE : LIVE_PLAIN);
};

// A consulta da sala viva. Sucesso troca o Map e marca de gone o que sumiu —
// menos quando o resultado e vazio e o modulo ja conhecia conversas, caso que e
// tratado como suspeito e deixa tudo exatamente como estava; falha fecha a
// conexao, registra o erro e nao altera nada.
Qoder.prototype.refresh = function (now) {
  var at = Number(now);
  if (!Number.isFinite(at)) at = Date.now();
  if (at - this.lastTry < REFRESH_MS) return;
  this.lastTry = at;
  if (!sqlite) return;
  try {
    this.open();
    var dvRow = this.dvStmt.get();
    var dv = dvRow ? dvRow.data_version : null;
    if (this.hasGood && dv !== null && dv === this.lastDataVersion) {
      // Banco nao mudou desde a ultima leitura: so fecha o veredito de pending.
      var waitingSame = Object.keys(this.pending);
      for (var ws = 0; ws < waitingSame.length; ws++) {
        delete this.pending[waitingSame[ws]];
        if (!this.rows[waitingSame[ws]]) this.gone[waitingSame[ws]] = 1;
      }
      trimGone(this.gone);
      return;
    }
    var rows = this.db.prepare(this.liveSelect(null, '')).all();
    var next = Object.create(null);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (typeof row.session_id !== 'string' || !row.session_id) continue;
      next[row.session_id] = {
        title: row.title === null || row.title === undefined ? '' : String(row.title),
        folder: baseName(row.cwd),
        side: row.session_kind === 'sideChat'
      };
    }
    var previous = this.rows;
    var knownBefore = Object.keys(previous).length;
    // Consulta que nao devolve NENHUMA conversa viva — zero linhas, ou linhas sem
    // session_id utilisavel — quando o modulo ja conhecia conversas e suspeita:
    // banco trocado, tabela recriada, consulta que respondeu vazia por fora. Se
    // isso virar verdade, todas as mesas do Qoder saem da sala no proximo tick,
    // entao o Map de antes continua sendo a verdade e nada e marcado como gone.
    // Banco realmente vazio no arranque (nada conhecido ainda) segue o caminho
    // normal: aqui nao ha o que preservar.
    if (!Object.keys(next).length && knownBefore) {
      this.logError('consulta boa sem nenhuma linha viva com ' + knownBefore +
        ' conversas conhecidas: resultado vazio ignorado, nada sai da sala', at);
      return;
    }
    var gone = this.gone;
    var known = Object.keys(previous);
    for (var j = 0; j < known.length; j++) {
      if (!next[known[j]]) gone[known[j]] = 1;
    }
    // Veredito do `pending`: conversa nova que esta consulta achou no banco para de
    // precisar de graca; a que nem o banco antigo nem o novo conhece e fantasma do
    // arquivo de estado (ou conversa que nunca existiu) e sai da sala. So depois do
    // guarda de resultado vazio: consulta suspeita nao consome a graca de ninguem.
    var waiting = Object.keys(this.pending);
    for (var w = 0; w < waiting.length; w++) {
      delete this.pending[waiting[w]];
      if (!next[waiting[w]]) gone[waiting[w]] = 1;
    }
    // o que voltou (re-abrir conversa, religar banco quebrado) deixa de ser gone
    for (var k = 0; k < rows.length; k++) {
      delete gone[rows[k].session_id];
    }
    trimGone(gone);
    this.rows = next;
    this.hasGood = true;
    this.lastDataVersion = dv;
    this.readViewed(next, at);
  } catch (error) {
    this.close();
    this.logError(String((error && error.message) || error), at);
  }
};

// A data de visualizacao de cada conversa viva (ms), lida da caixa de entrada
// do proprio Qoder. O app cria um item por mensagem enviada na conversa
// (`chat_session.updated`, `occurred_at` = o envio) e marca `handled_at` no
// instante em que o usuario esta com a conversa na tela: no fim do turno, se
// ele estava ali, ou quando ele volta e abre o chat (medido em 2026-12-16 no
// banco vivo: 133 itens, `handled_at` 2 s depois de abrir o chat, ou no mesmo
// segundo do fim do turno; e um item de permissao, `user_input_required`, e
// tratado quando o usuario responde).
//
// So entra no Map quem esta vivo (`live`): quem saiu da sala nao precisa mais
// de data de visualizacao, e assim o Map nao cresce para sempre. Tabela fora do
// schema esperado ou banco travado nao derrubam a consulta das conversas: o Map
// de antes continua valendo e o erro vai para o log no maximo 1x por minuto.
Qoder.prototype.readViewed = function (live, at) {
  try {
    var rows = this.db.prepare('select source_session_id, max(handled_at) as viewed' +
      ' from local_inbox_items where handled_at is not null group by source_session_id').all();
    var next = Object.create(null);
    for (var i = 0; i < rows.length; i++) {
      var sid = rows[i].source_session_id;
      var viewed = Number(rows[i].viewed);
      if (typeof sid === 'string' && live[sid] && Number.isFinite(viewed)) next[sid] = viewed;
    }
    this.viewed = next;
  } catch (error) {
    this.logError('caixa de entrada: ' + String((error && error.message) || error), at);
  }
};

// Quando o usuario viu a conversa pela ultima vez (ms), ou 0 quando nao ha
// sinal (conversa desconhecida, outra agente, banco que nunca respondeu).
Qoder.prototype.viewedAt = function (id) {
  var sid = parse(id);
  var at = sid ? this.viewed[sid] : 0;
  return typeof at === 'number' ? at : 0;
};

// O nome da conversa, ou '' — lookup de Map, nunca consulta (a sala chama a cada
// tick). Sem consulta boa ainda nao ha nome: o placeholder da sala segura a placa.
Qoder.prototype.title = function (id) {
  var sid = parse(id);
  var row = sid ? this.rows[sid] : null;
  return row ? row.title : '';
};

// A conversa ainda merece mesa? Fail-open em tudo: banco que nunca respondeu
// continua true; false so para quem foi vista numa consulta boa e sumiu da
// seguinte, e para os ids do `pending` sem linha depois do veredito. Um id que o
// aviso acabou de criar tem a graca de uma consulta: o pedido anota no `pending`
// e responde true; a consulta boa seguinte decide.
Qoder.prototype.exists = function (id) {
  if (!this.hasGood) return true;
  var sid = parse(id);
  if (!sid) return true; // id de outro mundo nao e conta deste banco
  if (this.gone[sid]) return false;
  if (this.rows[sid]) return true;
  this.pending[sid] = 1;   // nunca visto: graca de uma consulta, depois e gone
  return true;
};

// A conversa e uma janela lateral de outro chat (o `sideChat` do Qoder)? Lookup de
// Map como `title`: false para id desconhecido, banco mudo ou conversa de outra
// agente — o prisma de SIDE so aparece com a confirmação do banco.
Qoder.prototype.isSide = function (id) {
  var sid = parse(id);
  var row = sid ? this.rows[sid] : null;
  return !!(row && row.side);
};

// A data de modificacao (ms, inteiro) do transcript da conversa, ou 0 quando
// nao ha arquivo nenhum: pasta/cwd ausentes, id com barra, stat que falha — o
// transcript simplesmente nao contribui e o updated_at do banco decide sozinho.
// Um unico fs.statSync por chamada; o conteudo do .jsonl nunca e lido.
Qoder.prototype.transcriptMtime = function (cwd, sid) {
  if (typeof cwd !== 'string' || !cwd) return 0;
  if (typeof sid !== 'string' || !sid) return 0;
  if (sid.indexOf('/') >= 0 || sid.indexOf('\\') >= 0) return 0;
  try {
    var st = fs.statSync(path.join(this.projectsDir, encodeFolder(cwd), sid + '.jsonl'));
    var ms = Number(st.mtimeMs);
    return Number.isFinite(ms) ? Math.floor(ms) : 0;
  } catch (error) {
    return 0;
  }
};

// O arranque: as conversas vivas mexidas depois de `cutoff` (ms), da mais nova
// para a mais velha. Uma consulta so, com conexao propria que fecha na hora —
// o `updated_at` do banco ja esta em milissegundos (medido no banco vivo).
// O corte NAO vai no SQL: com o chat trabalhando o updated_at pode estar horas
// atrasado (medido em 2026-12-15), entao a conversa e viva quando o MAIOR dos
// dois tempos — updated_at ou a data do transcript — passa o corte. O vencedor
// e o updatedAt devolvido, para a mesa reaparecer no ponto certo do cochilo.
// So o arranque chama isto: o stat de cada linha viva e custo de boot, nunca de
// tick (title/exists continuam lookup puro de Map).
Qoder.prototype.recent = function (cutoff) {
  var out = [];
  if (!sqlite) return out;
  var limit = Number(cutoff);
  if (!Number.isFinite(limit)) limit = 0;
  var db = null;
  try {
    db = new sqlite.DatabaseSync(this.dbFile, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 2000');
    var rows = db.prepare(this.liveSelect(db, ', updated_at')).all();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (typeof row.session_id !== 'string' || !row.session_id) continue;
      var stamp = Number(row.updated_at);
      if (!Number.isFinite(stamp)) stamp = 0;
      var at = Math.max(stamp, this.transcriptMtime(row.cwd, row.session_id));
      if (at <= limit) continue;
      out.push({
        id: 'qoder:' + row.session_id,
        label: row.title === null || row.title === undefined ? '' : String(row.title),
        folder: baseName(row.cwd),
        side: row.session_kind === 'sideChat',
        updatedAt: at
      });
    }
    out.sort(function (a, b) {
      return b.updatedAt - a.updatedAt;
    });
  } catch (error) {
    out = [];
    this.logError(String((error && error.message) || error), Date.now());
  } finally {
    if (db) {
      try {
        db.close();
      } catch (error) {
        // Fecha sozinha quando o processo sair.
      }
    }
  }
  return out;
};

module.exports = {
  Qoder: Qoder,
  REFRESH_MS: REFRESH_MS
};
