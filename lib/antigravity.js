'use strict';

// O que o Antigravity faz de verdade, lido na pasta da conversa.
//
// O aviso do hook nao cobre duas coisas, e as duas so existem no disco:
//   - o NOME do chat: o payload nao traz titulo (title = null), entao duas
//     conversas na mesma pasta do workspace sairiam com o mesmo nome na mesa.
//     O nome real esta no campo `title` de
//     ~/.gemini/<superficie>/annotations/<uuid>.pbtxt (as primeiras linhas);
//   - o TRABALHO em segundo plano: numa tarefa assim o Antigravity nao manda
//     aviso nenhum (o turno acaba, a sala ficaria quieta, e o trabalho continua).
//     Entao "esta trabalhando" vem da DATA de modificacao dos arquivos de
//     brain/<uuid>/.system_generated: tasks/task-N.log = subtarefa,
//     logs/transcript*.jsonl ou steps/N/output.txt = o modelo trabalhando.
//     Uma tarefa que roda calada (so escreve de vez em quando) passa dos 20 s de
//     LIVE_MS e a mesa parava no meio do trabalho: por isso a tarefa ABERTA
//     (log sem steps/N/output.txt) conta como rodando por OPEN_MS.
//
// Este modulo so le: fs.stat das datas e o comeco do arquivo de anotacoes. O
// conteudo da conversa nunca e lido, e nada aqui e escrito.
//
// Interface (id = 'antigravity:<uuid>'), chamada pela sala no tick dela:
//   note(id)        a sala viu o id pela primeira vez: acha a pasta e le o nome
//   title(id)       o nome do chat, ou '' quando nao ha anotacao
//   activity(id)    {kind: 'task'|'talk', at} se houve escrita nos ultimos
//                   LIVE_MS, senao null. A janela de 20 s mora AQUI e so aqui:
//     a sala nao limita a idade da escrita, entao uma escrita de uma hora atras
//     devolvida aqui manteria a mesa trabalhando para sempre.
//                   Tarefa aberta (log sem output, dentro de OPEN_MS) devolve
//                   {kind: 'task', at, open: true}: a sala mantem a mesa
//                   trabalhando sem mexer no relogio dela.
//   exists(id)      false quando a pasta da conversa nao existe mais (a mesa sai)
//   recent(cutoff)  [{id, label, folder, updatedAt}] das conversas escritas
//                   depois de cutoff E que tem titulo; as sem titulo entram na
//                   sala com o primeiro aviso, para nao ocupar mesa com nome de
//                   mentira. `updatedAt` e a data do arquivo mais novo.
//
// Nenhum relogio, nenhum watch: quem bate aqui e o tick da sala, a cada 2 s.

var fs = require('fs');
var os = require('os');
var path = require('path');

// As superficies do Antigravity, cada uma com a sua pasta em ~/.gemini: o app,
// a CLI e a IDE. A mesma conversa existe em uma delas.
var SURFACES = ['antigravity', 'antigravity-cli', 'antigravity-ide'];

var LIVE_MS = 20000;    // escrita nos ultimos 20 s = o chat esta trabalhando
var OPEN_MS = 3600000;  // tarefa aberta sem escrever: 1 h (o log so recebe linhas de vez em quando)
var TAIL = 3;           // quantos arquivos mais novos de cada pasta entram na conta
var TITLE_BYTES = 4096; // o `title` vem no comeco do arquivo de anotacoes
var TITLE_MAX = 120;    // nome maior que isso nao cabe na mesa de qualquer jeito
var ITEMS_MAX = 128;    // teto do cache de conversas em memoria (uso 24/7)

function trimItems(items) {
  var keys = Object.keys(items);
  if (keys.length <= ITEMS_MAX) return;
  var cut = keys.length - ITEMS_MAX;
  for (var i = 0; i < cut; i++) delete items[keys[i]];
}

// So um uuid CANONICO de verdade vira caminho de arquivo: 8-4-4-4-12 em
// hexadecimal, com ou sem tracos — a mesma regra do hook (UUID_RE em
// hooks/escritorio-hook.js). Antes o leitor aceitava qualquer mistura de 20 a 40
// hex/tracos ('aaaa-bbbb-cccc' passava). O nu de 32 e o maiusculo continuam
// valendo porque o normalizeUuid abaixo os converte antes do uso. Um id com
// '.', '/' ou '\\' nunca passa.
var UUID_RE = /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;
var BARE_UUID_RE = /^[0-9a-f]{32}$/;

function numberIn(name) {
  var match = name.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : -1;
}

function mtimeOf(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch (error) {
    return 0;
  }
}

function namesOf(dir) {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    return [];
  }
}

// A data mais nova entre os TAIL arquivos mais recentes de uma pasta, em uma
// unica passada O(N). `checkOutputTxt` so vale para `steps/` (em `tasks/` os
// itens ja sao arquivos .log).
function newestStamp(dir, checkOutputTxt) {
  var names = namesOf(dir);
  var top = [];
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var num = numberIn(name);
    var last = top[top.length - 1];
    if (top.length < TAIL || num > last.num || (num === last.num && name < last.name)) {
      var pos = top.length;
      while (pos > 0) {
        var prev = top[pos - 1];
        if (num > prev.num || (num === prev.num && name < prev.name)) pos--;
        else break;
      }
      top.splice(pos, 0, { name: name, num: num });
      if (top.length > TAIL) top.pop();
    }
  }
  var stamp = 0;
  for (var j = 0; j < top.length; j++) {
    var entry = path.join(dir, top[j].name);
    stamp = Math.max(stamp, mtimeOf(entry));
    if (checkOutputTxt) stamp = Math.max(stamp, mtimeOf(path.join(entry, 'output.txt')));
  }
  return stamp;
}

// As duas datas de uma pasta `.system_generated`, na mesma conta para o
// `activity` do tick e para o `recent` do reinicio: `talk` = a conversa
// escrevendo, `task` = tarefa em segundo plano.
function stampsOf(sysDir) {
  return {
    talk: Math.max(
      mtimeOf(path.join(sysDir, 'logs', 'transcript.jsonl')),
      mtimeOf(path.join(sysDir, 'logs', 'transcript_full.jsonl')),
      newestStamp(path.join(sysDir, 'steps'), true)
    ),
    task: newestStamp(path.join(sysDir, 'tasks'), false)
  };
}

// A data do log da tarefa ABERTA mais recente (0 quando nao ha nenhuma): existe
// tasks/task-N.log e NAO existe steps/N/output.txt. O Antigravity grava o
// output.txt no mesmo segundo em que fecha a tarefa (medido em 2026-12-15: 11 de
// 11 tarefas fechadas), entao log sem output e a tarefa rodando — mesmo que ela
// fique minutos sem escrever nada. `closed` guarda as tarefas ja vistas fechadas
// (uma vez fechadas, ficam): depois da primeira varredura so as tarefas novas
// custam um stat por tick.
function openTaskStamp(sysDir, closed) {
  var dir = path.join(sysDir, 'tasks');
  var names = namesOf(dir);
  var stamp = 0;
  for (var i = 0; i < names.length; i++) {
    var match = names[i].match(/^task-(\d+)\.log$/);
    if (!match) continue;
    var num = match[1];
    if (closed && closed[num]) continue;
    if (fs.existsSync(path.join(sysDir, 'steps', num, 'output.txt'))) {
      if (closed) closed[num] = true;
      continue;
    }
    var at = mtimeOf(path.join(dir, names[i]));
    if (at > stamp) stamp = at;
  }
  return stamp;
}

function readHead(file, limit) {
  var handle;
  try {
    handle = fs.openSync(file, 'r');
  } catch (error) {
    return '';
  }
  try {
    var buffer = Buffer.alloc(limit);
    var count = fs.readSync(handle, buffer, 0, limit, 0);
    return buffer.slice(0, count).toString('utf8');
  } catch (error) {
    return '';
  } finally {
    try {
      fs.closeSync(handle);
    } catch (error) {
      // Ja estava fechado; nao ha o que fazer.
    }
  }
}

// O `title:"..."` do arquivo de anotacoes, ou '' quando nao ha. O arquivo grava
// o texto em UTF-8; os escapes do formato (`\"`, `\u00ed`) viram letra.
function titleFromHead(head) {
  var match = head.match(/^title:"((?:[^"\\]|\\.)*)"/);
  if (!match) return '';
  return unescapeText(match[1]).replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
}

function titleOf(file) {
  return titleFromHead(readHead(file, TITLE_BYTES));
}

function viewedAtOf(head) {
  var match = head.match(/last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?/);
  if (!match) return 0;
  var sec = parseInt(match[1], 10);
  var nanos = match[2] ? parseInt(match[2], 10) : 0;
  return sec * 1000 + Math.floor(nanos / 1e6);
}

function unescapeText(text) {
  return text.replace(/\\(["'\\nrt]|u[0-9a-fA-F]{4})/g, function (all, code) {
    if (code.slice(0, 1) === 'u') return String.fromCharCode(parseInt(code.slice(1), 16));
    if (code === 'n') return '\n';
    if (code === 'r') return '\r';
    if (code === 't') return '\t';
    return code;
  });
}

// O uuid do Antigravity pode chegar em maiusculo ou sem os tracos (e o texto que
// o agente botou no payload); a pasta em disco e minuscula com tracos.
function normalizeUuid(uuid) {
  var text = uuid.toLowerCase();
  if (BARE_UUID_RE.test(text)) {
    return text.slice(0, 8) + '-' + text.slice(8, 12) + '-' + text.slice(12, 16) +
      '-' + text.slice(16, 20) + '-' + text.slice(20);
  }
  return text;
}

// 'antigravity:<uuid>' -> o uuid do disco; '' para qualquer outra coisa (outro
// agente, id vazio, texto com ponto ou barra). Nada aqui monta caminho com
// texto que nao passou por UUID_RE.
function parse(id) {
  var text = String(id || '');
  var cut = text.indexOf(':');
  if (cut === -1 || text.slice(0, cut) !== 'antigravity') return '';
  var uuid = text.slice(cut + 1);
  if (!UUID_RE.test(uuid)) return '';
  return normalizeUuid(uuid);
}

// O nome e a data de visualizacao do chat, quando o arquivo de anotacoes mudou.
function readNotes(item) {
  var stamp = mtimeOf(item.notes);
  if (!stamp || stamp === item.titleAt) return;
  item.titleAt = stamp;
  var head = readHead(item.notes, TITLE_BYTES);
  item.title = titleFromHead(head);
  item.viewedAt = viewedAtOf(head);
}

function Antigravity(options) {
  options = options || {};
  this.home = options.home || os.homedir();
  this.liveMs = options.liveMs || LIVE_MS;
  this.openMs = options.openMs || OPEN_MS;
  // uuid -> {root, brain, dir, notes, title, titleAt}
  this.items = {};
}

// A pasta da conversa, achada nas tres superficies e guardada no item so
// quando existir no disco (evita acumular fantasmas na memoria 24/7).
Antigravity.prototype.entry = function (uuid) {
  var item = this.items[uuid];
  if (item && item.root) return item;
  var gemini = path.join(this.home, '.gemini');
  for (var i = 0; i < SURFACES.length; i++) {
    var root = path.join(gemini, SURFACES[i]);
    var brain = path.join(root, 'brain', uuid);
    if (fs.existsSync(brain)) {
      item = {
        root: root,
        brain: brain,
        dir: path.join(brain, '.system_generated'),
        notes: path.join(root, 'annotations', uuid + '.pbtxt'),
        title: '',
        titleAt: 0,
        viewedAt: 0,
        closed: {}
      };
      this.items[uuid] = item;
      trimItems(this.items);
      return item;
    }
  }
  return { root: '', brain: '', dir: '', notes: '', title: '', titleAt: 0, viewedAt: 0 };
};

// A sala esta vendo este id pela primeira vez: localizar a pasta e ler o nome na
// hora, para a mesa ja nascer com o nome certo.
Antigravity.prototype.note = function (id) {
  var uuid = parse(id);
  if (!uuid) return;
  var item = this.entry(uuid);
  if (item.notes) readNotes(item);
};

// O nome do chat, quando o Antigravity tem; '' quando nao.
Antigravity.prototype.title = function (id) {
  var uuid = parse(id);
  if (!uuid) return '';
  var item = this.items[uuid];
  if (!item) return '';
  // A anotacao pode chegar depois do primeiro aviso; o nome acompanha.
  readNotes(item);
  return item.title;
};

// Quando o usuario visualizou o chat pela ultima vez (ms), ou 0 se desconhecido.
Antigravity.prototype.viewedAt = function (id) {
  var uuid = parse(id);
  if (!uuid) return 0;
  var item = this.items[uuid];
  if (!item) return 0;
  readNotes(item);
  return item.viewedAt || 0;
};

// A conversa ainda existe? Sem pasta achada, a busca e refeita (a conversa pode
// ter aparecido depois do aviso). O cache mantem ate ITEMS_MAX itens em memoria.
Antigravity.prototype.exists = function (id) {
  var uuid = parse(id);
  if (!uuid) return false;
  var item = this.entry(uuid);
  return !!item.brain && fs.existsSync(item.brain);
};

// {kind: 'task'|'talk', at: ms} quando a conversa esta escrevendo agora; senao
// null. `task` = tarefa em segundo plano; `talk` = o modelo trabalhando. A
// janela de LIVE_MS e aplicada aqui, no unico lugar. Tarefa aberta (log sem
// output) devolve `open: true` e vale por OPEN_MS: e ela que mantem o subagente
// na mesa enquanto a tarefa roda calada.
Antigravity.prototype.activity = function (id) {
  var uuid = parse(id);
  if (!uuid) return null;
  var item = this.items[uuid];
  if (!item || !item.dir) return null;
  var stamps = stampsOf(item.dir);
  var open = openTaskStamp(item.dir, item.closed);
  var now = Date.now();
  if (open && now - open < this.openMs) return { kind: 'task', at: open, open: true };
  if (stamps.task >= stamps.talk && now - stamps.task < this.liveMs) {
    return { kind: 'task', at: stamps.task };
  }
  if (now - stamps.talk < this.liveMs) return { kind: 'talk', at: stamps.talk };
  return null;
};

// Uma volta so pelas pastas `brain` das superficies, para o reinicio: o que foi
// escrito depois de `cutoff` e tem titulo, da mais nova para a mais velha. So
// fs.stat e o comeco da anotacao — o corte de idade acontece antes de abrir
// qualquer arquivo, entao o preco e uma leitura por conversa viva.
Antigravity.prototype.recent = function (cutoff) {
  var limit = Number(cutoff);
  if (!Number.isFinite(limit)) limit = 0;
  var out = [];
  var gemini = path.join(this.home, '.gemini');
  for (var i = 0; i < SURFACES.length; i++) {
    var root = path.join(gemini, SURFACES[i]);
    var uuids = namesOf(path.join(root, 'brain'));
    for (var j = 0; j < uuids.length; j++) {
      var uuid = uuids[j];
      // nada que nao seja conversa (pasta de lixo, nome com ponto) entra na sala
      if (!UUID_RE.test(uuid)) continue;
      var stamps = stampsOf(path.join(root, 'brain', uuid, '.system_generated'));
      var at = Math.max(stamps.talk, stamps.task);
      if (at <= limit) continue;
      var label = titleOf(path.join(root, 'annotations', uuid + '.pbtxt'));
      // sem titulo a mesa ocuparia um lugar com nome de mentira: fica de fora
      if (!label) continue;
      out.push({ id: 'antigravity:' + uuid, label: label, folder: '', updatedAt: at });
    }
  }
  out.sort(function (a, b) {
    return b.updatedAt - a.updatedAt;
  });
  return out;
};

module.exports = {
  Antigravity: Antigravity,
  parse: parse,
  LIVE_MS: LIVE_MS
};
