'use strict';

// O que o Bionic (o app de agente do LM Studio) esta fazendo, lido no banco dele.
//
// A diferenca para os outros dois comeca no fato medido em 2026-12-27: o Bionic
// NAO TEM HOOK NENHUM — o `app.js` do bundle (v1.2.7) nunca menciona
// `SessionStart`, `PreToolUse` nem `Stop`; so existe a palavra solta 'Notification'.
// Entao aqui o leitor nao apenas empresta o nome da mesa: ele DERIVA o estado do
// que o banco gravou e devolve cada virada no formato de um aviso de hook, que o
// servidor empurra para a sala. O resto do escritorio nao sabe que isto nao e um
// POST.
//
// Onde esta, medido nesta maquina:
//   ~/.lmstudio/apps/bionic/.internal/ng-sessions.sqlite      o projeto padrao
//   ~/.lmstudio/apps/bionic/projects/<uuid>/project.json      {"name":"ArtCraft",...}
//   ~/.lmstudio/apps/bionic/projects/<uuid>/.internal/ng-sessions.sqlite
// A tabela `sessions` traz {session_id, session_name, suggested_session_name,
// is_transient, parent_session_id, has_unread, updated_timestamp,
// committed_head_entry_id} e a `chat_entries` guarda a conversa como lista ligada
// (`previous_id` -> `entry_json`). O fim de turno aparece como `turnSummary`
// seguido de `forkPoint` (medido no chat vivo c03f99bc: cabeca 'forkPoint <-
// turnSummary', dois saltos para tras) e `PRAGMA data_version` avanca para uma
// conexao somente-leitura aberta com o app escrevendo (medido: 2 -> 3 com tres
// entradas novas), entao o caminho rapido do leitor do Qoder vale aqui tambem.
//
// Interface (id = 'bionic:<session_id>'):
//   changes()     [{body, at}] das viradas desde a ultima chamada — o body ja e o
//                 formato do POST /state ({agent, id, event, state, cwd, error,
//                 helper, call}) e o `at` e o tempo do banco, nunca o relogio da
//                 maquina;
//   refresh(now)  consulta cada projeto no maximo uma vez a cada REFRESH_MS; na
//                 primeira passada o chat quieto desde antes da janela de 30 min
//                 fica mudo (registrado, sem empilhar aviso);
//   title(id)     o `suggested_session_name` (o titulo que o proprio Bionic da ao
//                 chat) ou o `session_name`, senao o nome do projeto, senao '';
//   exists(id)    false so quando uma passada boa confirma que a linha sumiu;
//   isSubagent(id) true para os filhos transitorios (Compaction, Shell Approval
//                 Reviewer) — eles nunca viram mesa, viram ajuda na mesa do pai;
//   viewedAt(id)  o instante (ms) em que o `has_unread` do chat voltou para 0, ou
//                 0 — lookup de Map como title/exists, nunca consulta;
//   recent(cutoff) [{id, label, folder, side:false, updatedAt}] das conversas vivas
//                 mexidas depois de cutoff, para o arranque reabrir as mesas.
//
// Fail-open em tudo, igual ao leitor do Qoder: banco ausente, travado, Node sem
// `node:sqlite` ou projeto que lanca nao apaga mesa nenhuma nem derruba o
// servidor, que roda o dia inteiro. Na falha a conexao daquele projeto e fechada,
// o erro vai para o log no maximo uma vez por minuto e as mesas ficam como estao.
// Uma passada que de repente nao devolve NENHUMA conversa de um projeto que ja
// tinha linhas tambem e suspeita: aquela consulta nao varre nada.
//
// O que o Bionic escreve no banco e a verdade sobre o turno, nao sobre o pixel:
// entre um `toolCallRequest` commitado e o resultado da ferramenta o banco fica
// quieto, entao o estado trocado aqui e de virada de turno, com ate REFRESH_MS de
// atraso. As mesas que ele deixa penduradas trabalhando sao derrubadas pelo
// STALE_WORK_MS da propria sala (tres minutos sem escrever = parado).

var fs = require('fs');
var os = require('os');
var path = require('path');

var REFRESH_MS = 2000;        // o mesmo relogio do TICK_MS do servidor
var ERROR_LOG_MS = 60000;     // o mesmo erro registrado no maximo 1x por minuto
var GONE_MAX = 256;           // teto de ids mortos em memoria (uso 24/7)
var WALK_MAX = 24;            // saltos para tras desde a cabeca da conversa
var CHILD_END_MS = 5000;      // pai escreveu isso depois do filho => o filho acabou
var SLEEP_AFTER_MS = 20 * 60 * 1000;  // sem escrever em isso => a mesa cochila
// A janela do arranque, o mesmo `restoreMin` padrao do painel: na primeira passada
// o chat quieto desde antes dela fica mudo (conhecido, mas sem empilhar aviso),
// senao cada reinicio reacenderia as conversas de ontem na sala.
var LIVE_WINDOW_MS = 30 * 60 * 1000;
var TITLE_MAX = 80;           // teto da placa (o banco guarda titulos longos)
var ROOTS_MAX = 8;            // teto da cadeia pai->avo para achar a raiz

// As entradas que SIGNIFICAM alguma coisa para o estado da mesa. As outras
// (forkPoint, redirect, subSessionReference, stateChange, ...) so marcam a
// passagem do tempo e sao puladas no caminho para tras.
var MEANING = Object.create(null);
['message', 'error', 'turnSummary', 'elicitationRequest', 'elicitationResponse',
  'interrupted'].forEach(function (name) { MEANING[name] = 1; });

// Os estados que seguram ajuda na mesa (a mesma tabela HELPER_KEEPS da sala).
var KEEPS_HELPERS = Object.create(null);
['working', 'executing', 'juggling', 'thinking'].forEach(function (name) {
  KEEPS_HELPERS[name] = 1;
});

// O estado derivado -> o nome do aviso que o expressa (lib/room.js so aceita os
// nomes que estao na tabela EVENTS do agente).
var EVENTS_OF_STATE = Object.create(null);
EVENTS_OF_STATE.working = 'PreToolUse';
EVENTS_OF_STATE.thinking = 'UserPromptSubmit';
EVENTS_OF_STATE.attention = 'Stop';
EVENTS_OF_STATE.idle = 'Stop';
EVENTS_OF_STATE.notification = 'Notification';
EVENTS_OF_STATE.sleeping = 'SessionEnd';
EVENTS_OF_STATE.error = 'PostToolUseFailure';

var sqlite = null;
try {
  sqlite = require('node:sqlite');
} catch (error) {
  sqlite = null;
}

function trimGone(gone) {
  var keys = Object.keys(gone);
  if (keys.length <= GONE_MAX) return;
  var cut = keys.length - GONE_MAX;
  for (var i = 0; i < cut; i++) delete gone[keys[i]];
}

// Todo projeto da lista ja foi enumerado por alguma passada boa? E a condicao do
// veredito do `pending`: enquanto faltar um, uma conversa pode morar justo ali.
function todosEnumerados(reader, projects) {
  for (var i = 0; i < projects.length; i++) {
    if (!reader.covered[projects[i].dir]) return false;
  }
  return true;
}

// 'bionic:<session_id>' -> o session_id cru; '' para qualquer outra coisa. O id e
// texto do banco e nunca vira caminho de arquivo aqui (so vira parametro de
// consulta), entao nao precisa de mais guarda que o prefixo.
function parse(id) {
  var text = String(id || '');
  return text.slice(0, 7) === 'bionic:' && text.length > 7 ? text.slice(7) : '';
}

function baseName(filePath) {
  var s = String(filePath === null || filePath === undefined ? '' : filePath)
    .replace(/[\\/]+$/, '');
  var i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return s.slice(i + 1);
}

function clip(text) {
  var s = String(text === null || text === undefined ? '' : text).replace(/\s+/g, ' ').trim();
  return s.length > TITLE_MAX ? s.slice(0, TITLE_MAX - 1) + '…' : s;
}

function mtimeOf(file) {
  try {
    var st = fs.statSync(file);
    var ms = Number(st.mtimeMs);
    return Number.isFinite(ms) ? Math.floor(ms) : 0;
  } catch (error) {
    return 0;
  }
}

function dbFileOf(dir) {
  return path.join(dir, '.internal', 'ng-sessions.sqlite');
}

// O nome do projeto no project.json do proprio Bionic; sem arquivo ou sem campo,
// o ultimo pedaco do caminho (o projeto padrao nao tem project.json).
function projectName(dir) {
  try {
    var raw = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
    var name = raw && typeof raw.name === 'string' ? clip(raw.name) : '';
    if (name) return name;
  } catch (error) {
    // sem nome mesmo: cai no caminho
  }
  return baseName(dir);
}

// Os projetos que o Bionic usa: o padrao (a propria pasta do app) mais cada pasta
// de `projects/`. Projeto sem banco de sessoes nao entra.
function listProjects(root) {
  var out = [];
  if (fs.existsSync(dbFileOf(root))) out.push({ dir: root, name: projectName(root) });
  var kids = [];
  try {
    kids = fs.readdirSync(path.join(root, 'projects'));
  } catch (error) {
    kids = [];
  }
  for (var i = 0; i < kids.length; i++) {
    var dir = path.join(root, 'projects', kids[i]);
    if (!fs.existsSync(dbFileOf(dir))) continue;
    out.push({ dir: dir, name: projectName(dir) });
  }
  return out;
}

// O estado de uma conversa principal a partir do que a cabeca diz e de ele ter ou
// nao novidade nao lida. `head` e o que `walk` achou (null = sem cabeca
// utilisavel) e `now` e o relogio da passada, usado so pelo chao do cochilo.
//
// O unico fim de turno que o banco marca de verdade e o `turnSummary` (medido: a
// cada turno acabado a cabeca e 'forkPoint <- turnSummary'). Enquanto o modelo
// esta escrevendo — o assistant commita [reasoning, text] e [.., toolCallRequest]
// no meio do turno — a mesa pensa ou trabalha; quem deixa isso pendurado para
// sempre e o STALE_WORK_MS da sala, que derruba a mesa parada.
// -> o estado da mesa
function derive(row, head, now, sleepAfterMs) {
  if (!head) return 'idle';
  if (head.type === 'elicitationRequest') return 'notification';
  if (head.type === 'error' && head.crit) return 'error';
  if (head.type === 'interrupted') return 'idle';
  // ferramenta pedida e o resultado ainda nao commitado = a ferramenta esta
  // rodando agora (medido: 128 toolCallRequest e 128 toolCallResult no parelha)
  if (head.type === 'message' && head.role === 'assistant' &&
      head.lastpart === 'toolCallRequest') {
    return 'working';
  }
  if (head.type !== 'turnSummary') return 'thinking';
  // turno acabado: tem coisa que ele ainda nao viu ('attention') ou nao
  if (row.unread === 1) return 'attention';
  if (now - row.ts >= sleepAfterMs) return 'sleeping';
  return 'idle';
}

// O tipo de ajuda que cada filho transitorio do Bionic representa: o revisor de
// comando julga o risco do shell antes de ele rodar (bracos cruzados =
// supervisor); a compactacao escreve no lugar do pai (subagente).
function kidKind(kid) {
  return kid.subKind === 'shellApprovalReviewer' ? 'sup' : 'sub';
}

function Bionic(options) {
  options = options || {};
  var home = options.home || os.homedir();
  this.root = options.root || path.join(home, '.lmstudio', 'apps', 'bionic');
  this.log = typeof options.log === 'function' ? options.log : function (msg) {
    console.error(msg);
  };
  this.refreshMs = Number(options.refreshMs) > 0 ? Number(options.refreshMs) : REFRESH_MS;
  this.sleepAfterMs = Number(options.sleepAfterMs) >= 0
    ? Number(options.sleepAfterMs) : SLEEP_AFTER_MS;
  // session_id -> {id, title, project, ts, turnAt, unread, transient, parent,
  // subKind} da ultima passada boa
  this.rows = Object.create(null);
  // session_id -> o ultimo estado EMPURRADO para a sala (o corte da aresta)
  this.pushed = Object.create(null);
  // session_id do filho -> {kind, call, root, ended, at} (o `at` e o carimbo do Pre) 
  this.children = Object.create(null);
  // session_id -> quando o chat deixou de ter novidade para o usuario (ms)
  this.viewed = Object.create(null);
  this.gone = Object.create(null);
  this.pending = Object.create(null);
  this.conns = Object.create(null);   // dir do projeto -> conexao e estado dela
  // dir do projeto -> 1 depois que alguma passada boa enumerou aquele banco.
  this.covered = Object.create(null);
  this.lastErrorAt = Object.create(null);
  this.baseline = false;  // a primeira passada boa so monta a sala, nao empurra
  this.queue = [];
  this.lastTry = -Infinity;
}

Bionic.prototype.logError = function (dir, message, at) {
  var last = this.lastErrorAt[dir];
  if (last !== undefined && at - last < ERROR_LOG_MS) return;
  this.lastErrorAt[dir] = at;
  this.log('bionic: ' + message);
};

// Abre (ou reabre) a conexao somente-leitura de um projeto e prepara as duas
// consultas fixas. O busy_timeout de 2 s e para o instante em que o Bionic esta
// escrevendo; esta conexao nunca escreve.
Bionic.prototype.open = function (state) {
  if (state.db) return;
  state.db = new sqlite.DatabaseSync(state.file, { readOnly: true });
  state.db.exec('PRAGMA busy_timeout = 2000');
  state.dvStmt = state.db.prepare('pragma data_version');
  // A cabeca lida pelo SQL, pedindo so os campos que o estado usa: o entry_json
  // de uma mensagem de assistente e grande (raciocinio + texto) e a sala roda de
  // madrugada — nada de trazer a conversa para a memoria do Node.
  state.headStmt = state.db.prepare(
    'select json_extract(entry_json, \'$.type\') as t,' +
    ' json_extract(entry_json, \'$.previousId\') as p,' +
    ' json_extract(entry_json, \'$.message.role\') as role,' +
    ' json_extract(entry_json, \'$.createdTimestamp\') as ct,' +
    ' json_extract(entry_json, \'$.critical\') as crit,' +
    ' (select json_extract(value, \'$.type\') from json_each(entry_json,' +
    ' \'$.message.parts\') order by key desc limit 1) as lastpart' +
    ' from chat_entries where id = ?');
  state.dv = null;
};

Bionic.prototype.close = function (state) {
  if (!state || !state.db) return;
  try {
    state.db.close();
  } catch (error) {
    // Ja estava fechada; nao ha o que fazer.
  }
  state.db = null;
  state.dvStmt = null;
  state.headStmt = null;
  state.dv = null;
};

// A cabeca da conversa contada para tras ate a primeira entrada que significa
// alguma coisa -> {type, role, lastpart, crit, at}, ou null se a cadeia nao leva
// a lugar nenhum (banco de outro build, entrada fora do schema).
Bionic.prototype.walk = function (state, headId) {
  var cur = headId;
  for (var hops = 0; cur && hops < WALK_MAX; hops++) {
    var row = state.headStmt.get(cur);
    if (!row || typeof row.t !== 'string') return null;
    if (MEANING[row.t]) {
      return { type: row.t, role: row.role || '', lastpart: row.lastpart || '',
        crit: row.crit === 1 || row.crit === true, at: Number(row.ct) || 0 };
    }
    cur = row.p;
  }
  return null;
};

// Le um projeto. Devolve null quando nada mudou desde a ultima leitura boa (o
// caminho rapido do `data_version`) ou quando a consulta falhou; senao
// {mains, kids, dv}. Cada item ja vem com o estado derivado.
Bionic.prototype.readProject = function (project, at) {
  var state = this.conns[project.dir];
  if (!state) {
    state = this.conns[project.dir] = {
      file: dbFileOf(project.dir), name: project.name, db: null, dvStmt: null,
      headStmt: null, dv: null, known: 0
    };
  }
  if (!sqlite) return null;
  var dv;
  try {
    this.open(state);
    var dvRow = state.dvStmt.get();
    dv = dvRow ? dvRow.data_version : null;
    if (dv !== null && dv === state.dv) return null;

    var mains = [];
    var kids = [];
    var rows = state.db.prepare('select session_id, session_name, suggested_session_name,' +
      ' is_transient, parent_session_id, has_unread, updated_timestamp,' +
      ' coalesce(committed_head_entry_id, positions_head_entry_id) as head,' +
      ' session_json from sessions').all();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (typeof r.session_id !== 'string' || !r.session_id) continue;
      var ts = Number(r.updated_timestamp);
      if (!Number.isFinite(ts)) ts = 0;
      var item = {
        id: r.session_id,
        dir: project.dir,
        project: project.name,
        ts: ts,
        turnAt: ts,
        unread: Number(r.has_unread) ? 1 : 0,
        transient: Number(r.is_transient) === 1,
        parent: typeof r.parent_session_id === 'string' ? r.parent_session_id : '',
        subKind: '',
        title: clip(r.suggested_session_name) || clip(r.session_name) || project.name
      };
      if (r.session_json) {
        try {
          var j = JSON.parse(r.session_json);
          item.subKind = j && typeof j.subSessionType === 'string' ? j.subSessionType : '';
        } catch (error) {
          // session_json de outro build: nao se sabe o tipo do filho.
        }
      }
      if (item.transient) {
        kids.push(item);
        continue;
      }
      var head = r.head ? this.walk(state, r.head) : null;
      item.state = derive(item, head, at, this.sleepAfterMs);
      if (head && head.at) item.turnAt = head.at;
      mains.push(item);
    }
    return { mains: mains, kids: kids, dv: dv, state: state };
  } catch (error) {
    this.close(state);
    this.logError(project.dir, String((error && error.message) || error), at);
    return null;
  }
};

// Uma passada do leitor inteiro: consulta cada projeto, atualiza os Maps e empilha
// as viradas em `this.queue` (quem entrega a sala e o servidor, via `changes()`).
Bionic.prototype.refresh = function (now) {
  var at = Number(now);
  if (!Number.isFinite(at)) at = Date.now();
  if (at - this.lastTry < this.refreshMs) return;
  this.lastTry = at;
  if (!sqlite) return;

  var projects = listProjects(this.root);
  var alive = Object.create(null);
  // Os projetos que ESTA passada leu de verdade. O varredor so pode falar de uma
  // conversa cujo banco foi consultado: projeto com o banco parado (o
  // `data_version` nao mudou) nao le nada e nao tem direito a apagar mesa nenhuma.
  var readDirs = Object.create(null);
  var anyGood = false;

  for (var p = 0; p < projects.length; p++) {
    var out = this.readProject(projects[p], at);
    if (!out) continue;
    anyGood = true;
    // Projeto que tinha conversas e de repente nao devolve nenhuma: suspeito
    // (arquivo trocado, tabela recriada). As mesas ficam onde estao.
    if (!out.mains.length && out.state.known) {
      this.logError(projects[p].dir, 'passada boa sem conversa viva com ' + out.state.known +
        ' conhecidas: resultado vazio ignorado, nada sai da sala', at);
      continue;
    }
    out.state.known = out.mains.length;
    out.state.dv = out.dv;
    readDirs[projects[p].dir] = 1;
    // Enumerado pelo menos uma vez desde que o processo nasceu: e o que o veredito
    // do `pending` precisa, nao que todos mudem na mesma batida.
    this.covered[projects[p].dir] = 1;

    for (var i = 0; i < out.mains.length; i++) {
      var row = out.mains[i];
      alive[row.id] = 1;
      var before = this.rows[row.id];
      this.rows[row.id] = row;
      delete this.gone[row.id];
      delete this.pending[row.id];
      // o "visto": o Bionic limpa o `has_unread` quando ele abre o chat
      if (before && before.unread === 1 && row.unread !== 1) this.viewed[row.id] = at;
      // o arranque mudo: o chat parado desde antes da janela e registrado como se
      // a sala ja o conhecesse — nao empilha aviso nenhum. Continua vivo para o
      // exists() (a mesa volta do arquivo de estado quieta) e acende na primeira
      // virada real, porque o `pushed` fica cheio com o estado do banco.
      if (!this.baseline && at - row.ts > LIVE_WINDOW_MS) this.pushed[row.id] = row.state;
      // a mesa acende no estado em que o banco ja a encontrou (um chat trabalhando
      // no arranque nao pode esperar a proxima virada para aparecer trabalhando)
      else this.emit(row, at);
    }

    for (var k = 0; k < out.kids.length; k++) {
      alive[out.kids[k].id] = 1;
      this.rows[out.kids[k].id] = out.kids[k];
      // o filho so e anunciado depois da primeira passada boa: uma compactacao de
      // anteontem nao pode acender um subagente na mesa na hora do boot
      if (this.baseline) this.emitKid(out.kids[k], at);
    }
  }

  // O veredito so vem de uma passada que olhou os bancos de fato: projeto quieto nao
  // da veredito, senao a mesa de um chat recem-avizado sumiria no meio do boot.
  if (!anyGood) return;
  // O que alguma passada boa conhecia e esta passada boa nao viu: conversa apagada
  // (sai da sala) ou filho que sumiu (fecha a conta dele na mesa do pai). Projeto de
  // banco parado nao foi consultado agora e nao tem direito de apagar a propria mesa;
  // projeto fora da lista nao existe mais — a pasta saiu do app e nenhuma consulta
  // volta aquele banco, entao a conta dele fecha junto.
  //
  // Fechar a conexao do projeto sumido tambem libera o arquivo: medido no Windows,
  // com uma conexao so-leitura aberta o rmSync da EPERM — o escritorio seguraria a
  // pasta que o proprio app esta tentando apagar.
  var listed = Object.create(null);
  for (var d = 0; d < projects.length; d++) listed[projects[d].dir] = 1;
  var connDirs = Object.keys(this.conns);
  for (var cd = 0; cd < connDirs.length; cd++) {
    if (listed[connDirs[cd]]) continue;
    this.close(this.conns[connDirs[cd]]);
    delete this.conns[connDirs[cd]];
    delete this.covered[connDirs[cd]];
  }

  var known = Object.keys(this.rows);
  for (var g = 0; g < known.length; g++) {
    var sid = known[g];
    if (alive[sid]) continue;
    // Projeto so nao consultado AGORA (banco quieto): nao ha veredito. Projeto fora
    // da lista nao existe mais: a conta fecha junto.
    if (!readDirs[this.rows[sid].dir] && listed[this.rows[sid].dir]) continue;
    if (this.rows[sid].transient) {
      this.closeKid(sid, at, false);
      delete this.rows[sid];
      delete this.children[sid];
      continue;
    }
    this.gone[sid] = 1;
    delete this.rows[sid];
    delete this.pushed[sid];
    delete this.viewed[sid];
  }
  trimGone(this.gone);
  // O veredito do `pending`: um id que nenhuma passada boa conheceu e fantasma do
  // arquivo de estado. Nao ha como saber enquanto algum projeto listado espera a
  // primeira enumeracao — depois disso, o banco quieto nao esconde nada: linha nova
  // mexe o `data_version` e teria aparecido.
  if (todosEnumerados(this, projects)) this.settlePending();
  this.baseline = true;
};

// Fecha todas as conexoes de projeto (limpeza de teste no Windows: um .sqlite
// aberto segura o arquivo e o rmSync da EPERM).
Bionic.prototype.closeAll = function () {
  var dirs = Object.keys(this.conns);
  for (var i = 0; i < dirs.length; i++) this.close(this.conns[dirs[i]]);
  this.conns = Object.create(null);
};

// A virada de estado de uma conversa principal, em corpo de aviso. Aresta: o
// mesmo estado duas vezes seguidas nao empilha nada, senao a pilha de tokens da
// mesa cresceria a cada duas segundos.
Bionic.prototype.emit = function (row, at) {
  var state = row.state;
  if (this.pushed[row.id] === state) return;
  this.pushed[row.id] = state;
  var event = EVENTS_OF_STATE[state] || 'PreToolUse';
  this.queue.push({
    at: row.turnAt || row.ts || at,
    body: {
      agent: 'bionic',
      id: 'bionic:' + row.id,
      event: event,
      // o erro nao e um estado da tabela de avisos: e a flag que a sala respeita
      // acima do estado, entao o corpo vem com o estado de trabalho e error true
      state: state === 'error' ? 'working' : state,
      error: state === 'error',
      cwd: row.project
    }
  });
};

// Raiz de um filho: o pai pode ser filho (medido: o reviewer da compactacao tem
// a compactacao por pai), entao sobe a cadeia ate achar uma conversa principal.
Bionic.prototype.rootOf = function (sid, depth) {
  if (depth > ROOTS_MAX) return '';
  var row = this.rows[sid];
  if (!row) return '';
  if (!row.transient) return sid;
  return row.parent ? this.rootOf(row.parent, depth + 1) : '';
};

// Filho novo entra na mesa do pai com PreInvocation e sai com PostInvocation
// quando o pai escreve depois dele. O corpo do filho carrega o estado do pai de
// proposito: fora dos estados que seguram ajuda a sala esvazia a lista sozinha,
// entao nao ha o que anunciar.
Bionic.prototype.emitKid = function (kid, at) {
  var root = this.rootOf(kid.id, 0);
  if (!root) return;
  var parent = this.rows[root];
  var known = this.children[kid.id];
  var live = !!(parent && parent.ts - kid.ts < CHILD_END_MS);
  if (!known) {
    if (!live || !KEEPS_HELPERS[this.pushed[root]]) return;
    this.children[kid.id] = { kind: kidKind(kid), call: kid.id, root: root,
      ended: false, at: kid.ts || at };
    this.queue.push({
      at: kid.ts || at,
      body: { agent: 'bionic', id: 'bionic:' + root, event: 'PreInvocation',
        state: this.pushed[root], helper: kidKind(kid), call: kid.id.slice(0, 64),
        cwd: parent.project }
    });
    return;
  }
  this.closeKid(kid.id, at, live);
};

// Fecha a conta de um filho: o PostInvocation so sai se a mesa do pai ainda
// estiver em um estado que segura ajuda.
//
// O carimbo do fim nunca pode ser mais velho que o do proprio comeco: a sala tira
// a ajuda quando o fim chega depois do comeco (`BACKGROUND_MS` de lib/room.js), e
// um fim mais antigo que o comeco deixa o cracha colado na mesa ate o estado
// virar. Medido no banco vivo em 2026-12-27: o filho escreve enquanto o pai espera
// por ele, entao a cabeca do pai e que fica para tras — de onde o `Math.max`.
Bionic.prototype.closeKid = function (sid, at, live) {
  var known = this.children[sid];
  if (!known || known.ended || live) return;
  known.ended = true;
  var parent = this.rows[known.root];
  if (!parent || !KEEPS_HELPERS[this.pushed[known.root]]) return;
  var stamp = Math.max(Number(known.at) || 0, Number(at) || 0,
    Number(parent.turnAt) || Number(parent.ts) || 0);
  this.queue.push({
    at: stamp,
    body: { agent: 'bionic', id: 'bionic:' + known.root, event: 'PostInvocation',
      state: this.pushed[known.root], helper: known.kind, call: sid.slice(0, 64),
      cwd: parent.project }
  });
};

// As viradas desde a ultima chamada, no formato do POST /state.
Bionic.prototype.changes = function () {
  var out = this.queue;
  this.queue = [];
  return out;
};

Bionic.prototype.title = function (id) {
  var sid = parse(id);
  var row = sid ? this.rows[sid] : null;
  return row && !row.transient ? row.title : '';
};

// A conversa ainda merece mesa? Fail-open como no Qoder: false so para quem uma
// passada boa confirmou apagada. Um id que o `exists` pede sem a sala conhecer a
// linha (mesa restaurada do config/room.json) tem a graca de uma passada: o
// pedido anota no `pending` e responde true; a passada boa seguinte decide.
Bionic.prototype.exists = function (id) {
  var sid = parse(id);
  if (!sid) return true;              // id de outro mundo nao e conta deste banco
  if (this.gone[sid]) return false;
  if (this.rows[sid]) return true;
  if (!this.baseline) return true;    // ainda sem nenhuma passada boa: nada a dizer
  this.pending[sid] = 1;
  return true;
};

// O veredito do `pending`: chamado no fim de cada passada boa — um id que nem o
// banco de antes nem o de agora conhece e fantasma do arquivo de estado e sai da
// sala na proxima batida da sala.
Bionic.prototype.settlePending = function () {
  var waiting = Object.keys(this.pending);
  for (var i = 0; i < waiting.length; i++) {
    delete this.pending[waiting[i]];
    if (!this.rows[waiting[i]]) this.gone[waiting[i]] = 1;
  }
  trimGone(this.gone);
};

// Filho transitorio = ajuda na mesa do pai, nunca mesa propria.
Bionic.prototype.isSubagent = function (id) {
  var sid = parse(id);
  var row = sid ? this.rows[sid] : null;
  return !!(row && row.transient);
};

Bionic.prototype.viewedAt = function (id) {
  var sid = parse(id);
  var at = sid ? this.viewed[sid] : 0;
  return typeof at === 'number' ? at : 0;
};

// O arranque: as conversas principais mexidas depois de `cutoff`, da mais nova
// para a mais velha, no mesmo formato do leitor do Qoder. Uma conexao por
// projeto, fechada na hora — custo de boot, nunca de batida. O banco e lido pelo
// arquivo do proprio projeto (o `data_version` das conexoes fixas nao vale antes
// da primeira passada).
Bionic.prototype.recent = function (cutoff) {
  var out = [];
  if (!sqlite) return out;
  var limit = Number(cutoff);
  if (!Number.isFinite(limit)) limit = 0;
  var projects = listProjects(this.root);
  for (var p = 0; p < projects.length; p++) {
    var file = dbFileOf(projects[p].dir);
    // projeto inteiro parado antes do corte: nenhuma conversa dele pode ser nova
    if (mtimeOf(file) <= limit && mtimeOf(file + '-wal') <= limit) continue;
    var db = null;
    try {
      db = new sqlite.DatabaseSync(file, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 2000');
      var rows = db.prepare('select session_id, session_name, suggested_session_name,' +
        ' updated_timestamp from sessions where is_transient = 0').all();
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (typeof r.session_id !== 'string' || !r.session_id) continue;
        var ts = Number(r.updated_timestamp);
        if (!Number.isFinite(ts)) ts = 0;
        if (ts <= limit) continue;
        out.push({
          id: 'bionic:' + r.session_id,
          label: clip(r.suggested_session_name) || clip(r.session_name) || projects[p].name,
          folder: projects[p].name,
          side: false,
          updatedAt: ts
        });
      }
    } catch (error) {
      this.logError(projects[p].dir, 'recent: ' + String((error && error.message) || error),
        Date.now());
    } finally {
      if (db) {
        try {
          db.close();
        } catch (error) {
          // Fecha sozinha quando o processo sair.
        }
      }
    }
  }
  out.sort(function (a, b) {
    return b.updatedAt - a.updatedAt;
  });
  return out;
};

module.exports = {
  Bionic: Bionic,
  REFRESH_MS: REFRESH_MS,
  parse: parse
};
