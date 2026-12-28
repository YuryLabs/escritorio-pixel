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
//                 chama e o servidor, no tick — a sala nao chama); antes do portao
//                 da consulta, varre o mapa de abas (TABS_MS);
//   title(id)     o titulo guardado da ultima consulta boa, ou '';
//   exists(id)    false quando a conversa foi vista numa consulta boa e sumiu da
//                 seguinte, e false para quem nenhuma consulta boa ja viu a partir
//                 da consulta seguinte ao primeiro pedido (graca de 1 consulta: o
//                 aviso pode chegar antes de o banco gravar a linha; depois do
//                 veredito o fantasma sai da sala em no maximo ~2 REFRESH_MS);
//                 false tambem para a janela lateral sem aba aberta no app — o unico
//                 sinal de "fechei a side task" que existe, lido em `scanTabs` (o mapa
//                 e atualizado pelo app, mas quantos segundos depois do clique ainda nao
//                 foi medido: o que esta medido e que o mapa reflete o estado aberto de
//                 hoje, visto no arquivo comprimido do app vivo);
//   viewedAt(id)  quando o usuario viu a conversa pela ultima vez (ms), ou 0 —
//                 lookup de Map como title/exists, nunca consulta;
//   isSide(id)    true quando a linha e `sideChat` — a mesa entao mostra o prisma de
//                 SIDE; vem do cache da ultima consulta boa e, se o id ainda nao e
//                 conhecido, de uma pergunta pontual pela chave primaria (a mesa nasce
//                 do hook dez segundos antes da consulta boa);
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
var TABS_MS = 2000;          // intervalo da leitura do mapa de abas (barata)
var TABS_FRESH_MS = 120000;  // mapa mais velho que isso para de expulsar mesa (falha aberto)
var ERROR_LOG_MS = 60000;    // o mesmo erro registrado no maximo 1x por minuto
var GONE_MAX = 256;          // teto de ids mortos em memoria (uso 24/7)

// As conversas que merecem mesa. `sideChat` e a janela lateral de um chat: ela tem
// mesa, mas com o prisma de SIDE em cima do tampo, e a mesa tem de sumir quando a
// janela fecha. O filtro abaixo cobre o fechamento que o banco REGISTRA (morrer junto
// com o chat dono: `side_chat_closed_at` = `deleted_at` e `archived` = 1, medido em
// 2026-12-26) — fechar a aba em si nao escreve nada (medido em 2026-12-28: as 37
// colunas de uma `sideChat` com a aba fechada sao identicas as de uma aberta, e o
// `extra_json` traz `sideChatPersistencePolicy: persistent-v2`). Quem fecha a aba e o
// mapa de abas do Session Storage, logo abaixo em `scanTabs`. Os dois `coalesce` sao
// para build que nao preenche um dos campos (NULL nunca pode significar "fechada").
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

// Os ids de janela lateral que um texto do Session Storage declara abertos. O LevelDB
// do Chromium nao alinha o valor (pode comecar em byte impar) e guarda registros
// antigos misturados, entao o chamador passa os dois descodificacoes e aqui cada
// achado e o objeto completo que contem '"sessions":{' — colchetes balanceados a mao,
// porque um registro truncado no fim do arquivo tem de ser ignorado, nao lancado.
function tabIdsInText(text) {
  var ids = [];
  var records = 0;
  var at = 0;
  for (;;) {
    at = text.indexOf('"sessions":{', at);
    if (at < 0) break;
    var start = text.lastIndexOf('{', at);
    var depth = 0, quoted = false, escaped = false, end = -1;
    if (start >= 0) {
      for (var p = start; p < text.length; p++) {
        var c = text.charAt(p);
        if (escaped) { escaped = false; continue; }
        if (c === '\\') { escaped = true; continue; }
        if (c === '"') { quoted = !quoted; continue; }
        if (quoted) continue;
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (!depth) { end = p; break; } }
      }
    }
    if (end > start) {
      var obj = null;
      try {
        obj = JSON.parse(text.slice(start, end + 1));
      } catch (error) {
        obj = null;
      }
      var owners = obj && obj.sessions && typeof obj.sessions === 'object'
        ? Object.keys(obj.sessions) : null;
      if (owners) {
        records++;
        for (var o = 0; o < owners.length; o++) {
          var tabs = obj.sessions[owners[o]] && obj.sessions[owners[o]].tabs;
          if (!Array.isArray(tabs)) continue;
          for (var t = 0; t < tabs.length; t++) {
            var tab = tabs[t] || {};
            if (typeof tab.resourceId === 'string' && tab.resourceId) ids.push(tab.resourceId);
            else if (typeof tab.id === 'string' && tab.id) ids.push(tab.id);
          }
        }
      }
    }
    at += 11;
  }
  return { ids: ids, records: records };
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
  // Onde o app guarda o mapa das abas abertas (LevelDB do Chromium). Medido nesta
  // maquina em 2026-12-28: e o UNICO lugar que registra o fechamento de uma janela
  // lateral — a linha do banco continua `active` para sempre depois do clique.
  this.tabDir = options.tabDir ||
    path.join(home, 'AppData', 'Roaming', 'com.qoder.app.stable', 'Session Storage');
  // session_id de janela lateral com aba aberta, da ultima varredura que achou um
  // registro. `tabsRead` so fica true depois de um registro parseado: sem isso a
  // pasta pode estar vazia porque o app acabou de subir, e mesa nao sai a toa.
  this.tabs = Object.create(null);
  this.tabsRead = false;
  // Quando o ultimo mapa valido foi lido: a store muda de numero a cada flush e uma
  // compactacao pode deixar a chave fora do alcance do leitor. Mapa velho demais para de
  // expulsar e a mesa volta a depender do silencio — ficar preso a um mapa antigo
  // expulsaria uma janela lateral RECEM-ABERTA, que e pior que o defeito original.
  this.tabsAt = 0;
  // arquivo -> 'tamanho@mtime' e os ids daquela leitura (o .log muda o tempo todo;
  // reler 54 KB a cada 2 s seria desperdicio, e o stat sozinho nao serve de veredito).
  this.tabFiles = Object.create(null);
  this.lastTabTry = -Infinity;
  this.log = typeof options.log === 'function' ? options.log : function (msg) {
    console.error(msg);
  };
  // session_id -> {title, folder, side} da ultima consulta boa. Null-prototype: o id
  // vem de fora e 'toString' nao pode virar mesa.
  this.rows = Object.create(null);
  // session_id -> resposta da consulta pontual de `isSide` (id que o cache ainda nao
  // conhece, caso da mesa nascida de aviso vivo). Esquecido na consulta boa seguinte.
  this.probed = Object.create(null);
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

// ---------------------------------------------------------------------------
// O mapa de abas do Session Storage (o unico sinal de "fechei a side task").
//
// Medido no app vivo em 2026-12-28: o Chromium guarda a chave
// `map-64-qoder:chat-session-side-chat-tabs:v1:primary` no LevelDB de
// `%APPDATA%/com.qoder.app.stable/Session Storage`, com o valor em UTF-16LE no shape
// {"version":1,"sessions":{"<dono>":{"tabs":[{"id":"sidechat-3","kind":"sidechat",
// "ordinal":1,"resourceId":"<session_id>"}],"activeTabId":...}}}.
//
// Duas coisas do formato pegam quem so sabe fazer grep:
//   - o valor e UTF-16LE, entao o texto nao aparece em busca ASCII;
//   - o registro so fica como texto puro no `.log` ativo (o Write-Ahead Log). Quando o
//     LevelDB fecha a volta ele joga o conteudo para um `.ldb` e **apaga o `.log`**
//     (no LOG do proprio LevelDB: `2026/12/27-23:55:24.869 Level-0 table #84` +
//     `Delete type=0 #81`), e os blocos do `.ldb` vao **comprimidos em snappy** — o
//     arquivo inteiro passa a nao conter nenhuma das palavras-chave. Ler so o `.log`
//     ente e ficar cego entre duas rodadas de gravacao, entao os dois caminhos aqui tem
//     de existir: `walRecords` para o `.log`, `sstRecords` para o `.ldb`.
//
// E tem a questao da idade: um `.ldb` velho guarda o estado de antes do fechar. Somar as
// abas de todos os arquivos (como uma uniao) reavivaria uma aba ja fechada, entao vale a
// regra do LevelDB: numero de arquivo maior = mais novo, e dentro do arquivo a ordem de
// aparecimento. O ultimo registro de cada chave e o que vale; chaves diferentes sao
// janelas diferentes e essas sim se somam.
// ---------------------------------------------------------------------------

// Chave do registro (o prefixo `map-64-` e do archive do Session Storage).
var TAB_KEY_RE = /side-chat-tabs/i;

var SNAPPY_MAX = 4 << 20;   // teto de tamanho descomprimido: arquivo podre nao aloca nada grande

// varint do LevelDB/snappy com cursor: devolve [valor, proxima-posicao] ou null.
function readVarint(buf, at) {
  var value = 0, shift = 0, i = at;
  for (;;) {
    if (i >= buf.length || shift > 49) return null;
    var byte = buf[i++];
    value += (byte & 127) * Math.pow(2, shift);
    if (value > SNAPPY_MAX) return null;
    if (!(byte & 128)) break;
    shift += 7;
  }
  return [value, i];
}

// Snappy no formato "raw" (sem moldura), que e o que o bloco do LevelDB usa.
function snappyDecode(raw) {
  var head = readVarint(raw, 0);
  if (!head || !head[0]) return null;
  var length = head[0], out = Buffer.alloc(length), o = 0, i = head[1];
  while (i < raw.length) {
    var tag = raw[i++];
    var kind = tag & 3;
    if (kind === 0) {                       // literal
      var lit = tag >> 2;
      if (lit < 60) lit += 1;
      else {
        var extra = lit - 59;
        if (i + extra > raw.length) return null;
        lit = 1;
        for (var e = 0; e < extra; e++) lit += raw[i + e] * Math.pow(256, e);
        i += extra;
      }
      if (i + lit > raw.length || o + lit > length) return null;
      raw.copy(out, o, i, i + lit);
      i += lit; o += lit;
    } else {                                // copia
      var len = 0, off = 0;
      if (kind === 1) {
        if (i >= raw.length) return null;
        len = 4 + ((tag >> 2) & 7);
        off = ((tag >> 5) << 8) | raw[i++];
      } else if (kind === 2) {
        if (i + 2 > raw.length) return null;
        len = (tag >> 2) + 1;
        off = raw.readUInt16LE(i); i += 2;
      } else {
        if (i + 4 > raw.length) return null;
        len = (tag >> 2) + 1;
        off = raw.readUInt32LE(i); i += 4;
      }
      if (!off || off > o || o + len > length) return null;
      for (var c = 0; c < len; c++) { out[o] = out[o - off]; o++; }
    }
  }
  return o ? out.slice(0, o) : null;
}

// Um bloco de table: `size` bytes em `off` + rodape de 5 (tipo, crc). Tipo 1 = snappy.
function blockData(buf, off, size) {
  if (!(size > 0) || off + size >= buf.length + 5) return null;
  var type = buf[off + size];
  var raw = buf.slice(off, off + size);
  if (type === 0) return raw;
  if (type === 1) return snappyDecode(raw);
  return null;   // 2 = zstd: nunca visto aqui, e nao ha decodificador nativo
}

// Entradas de um bloco (dados ou index): [shared][non_shared][value_len][chave][valor].
// A chave e o sufixo de 8 bytes do LevelDB (sequencia + tipo), e ela e **compartilhada**
// com a entrada anterior — sem remontar o prefixo, a chave que aparece e so o pedaco
// novo (medido no `000084.ldb` real: o registro do mapa sai com shared = 51 de
// `map-64-qoder:chat-session-side-chat-tabs:v1:primary` e delta de 8 bytes, ou seja, a
// busca pela chave nao achava nada). Aqui o sufixo sai e vira `type` (1 = valor, 0 =
// apagamento), porque a chave que o `.log` gravou e a nua: sem isso a mesma chave dos dois
// formatos nunca se encontra e o registro mais novo nao anula o mais velho. Para de na
// primeira leitura absurda: o fim do bloco tem a tabela de restart points, que nao e entrada.
function blockEntries(blk) {
  var list = [], i = 0, prev = Buffer.alloc(0);
  while (i < blk.length) {
    var shared = readVarint(blk, i);
    if (!shared || shared[0] > prev.length) break;
    var non = readVarint(blk, shared[1]);
    if (!non || non[0] > blk.length) break;
    var vl = readVarint(blk, non[1]);
    if (!vl || vl[0] > blk.length) break;
    var keyAt = vl[1], valAt = keyAt + non[0];
    if (valAt > blk.length || shared[0] + non[0] > 65536) break;
    var full = Buffer.concat([prev.slice(0, shared[0]), blk.slice(keyAt, valAt)]);
    prev = full;                        // o compartilhamento conta o sufixo interno inteiro
    var rec = { key: full, val: blk.slice(valAt, valAt + vl[0]) };
    if (full.length > 8) {
      rec.type = full[full.length - 8];
      rec.key = full.slice(0, full.length - 8);
    }
    list.push(rec);
    i = valAt + vl[0];
  }
  return list;
}

// Os registros gravados de um `.ldb`: passa pelo rodape (48 bytes: handle do metaindex,
// handle do index), desce no index e depois em cada bloco de dados.
function sstRecords(buf) {
  var out = [];
  if (buf.length < 48) return out;
  var p = readVarint(buf, buf.length - 48);
  if (!p) return out;
  var ms = readVarint(buf, p[1]);
  if (!ms) return out;
  var io = readVarint(buf, ms[1]);
  if (!io) return out;
  var is = readVarint(buf, io[1]);
  if (!is) return out;
  var index = blockData(buf, io[0], is[0]);
  if (!index) return out;
  var handles = blockEntries(index);
  for (var h = 0; h < handles.length; h++) {
    var off = readVarint(handles[h].val, 0);
    if (!off) continue;
    var size = readVarint(handles[h].val, off[1]);
    if (!size) continue;
    var data = blockData(buf, off[0], size[0]);
    if (!data) continue;
    var ents = blockEntries(data);
    for (var k = 0; k < ents.length; k++) out.push(ents[k]);
  }
  return out;
}

// Os registros gravados de um `.log` (Write-Ahead Log): blocos de 32 KiB, cada entrada com
// [crc u32][comprimento u16][tipo u8]. Tipo 1 = registro inteiro; 2/3/4 = primeiro/meio/ultimo
// pedaco de um registro maior que o bloco — e o mapa de uma janela com muitas abas passa de
// 32 KiB, entao sem remontar os pedacos o leitor nao ve nada e fica fail-open para sempre.
// Dentro do payload: lote com cabecalho de tamanho FIXO [sequencia u64][contagem u32], medido
// no `.log` vivo do app (`9803000000000000 01000000 01 46 map-64-...`), e por entrada
// [tipo u8][varint chave][chave][varint valor][valor]. So o bit 0 do tipo vale: 1 = put,
// 0 = apagamento, e o apagamento nao carrega valor.
var WAL_BLOCK = 32768;
var WAL_MAX_ENTRIES = 100000;   // trava contra contagem podre virar laco infinito

function walBatchPuts(body, out) {
  if (body.length < 12) return;             // sem cabecalho de lote, o lote nao vale
  var count = body.readUInt32LE(8);
  if (count > WAL_MAX_ENTRIES) count = WAL_MAX_ENTRIES;
  var i = 12;
  for (var r = 0; r < count && i < body.length; r++) {
    var kind = body[i++] & 1;
    var kl = readVarint(body, i);
    if (!kl) break;
    var key = body.slice(kl[1], kl[1] + kl[0]);
    i = kl[1] + kl[0];
    if (kind === 0) { out.push({ key: key, val: Buffer.alloc(0), type: 0 }); continue; }
    var vl = readVarint(body, i);
    if (!vl) break;
    out.push({ key: key, val: body.slice(vl[1], vl[1] + vl[0]), type: 1 });
    i = vl[1] + vl[0];
  }
}

function walRecords(buf) {
  var out = [], pos = 0, parts = null;
  while (pos + 7 <= buf.length) {
    var room = WAL_BLOCK - (pos % WAL_BLOCK);
    if (room < 7) { pos += room; parts = null; continue; }
    var len = buf.readUInt16LE(pos + 4);    // depois do crc de 4 bytes
    var type = buf[pos + 6];
    var start = pos + 7;
    if (!len || start + len > pos + room) { pos += room; parts = null; continue; }
    pos = start + len;
    var piece = buf.slice(start, start + len);
    if (type === 1) { parts = null; walBatchPuts(piece, out); }
    else if (type === 2) parts = [piece];
    else if (type === 3) { if (parts) parts.push(piece); }
    else if (type === 4) {
      if (parts) { parts.push(piece); walBatchPuts(Buffer.concat(parts), out); parts = null; }
    } else parts = null;
  }
  return out;
}

// O texto de um valor nos alinhamentos possiveis: UTF-16LE puro, UTF-16LE a partir do
// segundo byte (o LevelDB nao garante o par — visto no fixture e no arquivo real) e, se o
// build gravar em 8 bits, latin1.
function valueTexts(val) {
  var out = [val.toString('utf16le')];
  if (val.length > 1) out.push(val.slice(1).toString('utf16le'));
  out.push(val.toString('latin1'));
  return out;
}

function recordKeyText(key) {
  return key.toString('latin1') + '|' + key.toString('utf16le');
}

// A varredura do mapa de abas, chamada no tick (antes do portao de REFRESH_MS, que e
// da consulta ao banco). Leitura pura: pasta ausente, arquivo travado, JSON podre ou
// registro truncado nao lancam e nao mudam veredito nenhum — sem pelo menos um
// registro parseado nesta vida o `exists` continua ignorando aba, e a mesa lateral sai
// pelo silencio como saia antes.
Qoder.prototype.scanTabs = function (now) {
  var at = Number(now);
  if (!Number.isFinite(at)) at = Date.now();
  if (at - this.lastTabTry < TABS_MS) return;
  this.lastTabTry = at;
  var names;
  try {
    names = fs.readdirSync(this.tabDir);
  } catch (error) {
    return;
  }
  var files = [];
  for (var n = 0; n < names.length; n++) {
    if (/\.(log|ldb)$/.test(names[n])) files.push(names[n]);
  }
  // Ordem da idade: table por numero e o `.log` por ultimo, porque o `.log` vivo e sempre a
  // palavra mais nova — na maquina ele era o #90 enquanto a table recem-flushada #91 trazia
  // conteudo mais velho (a saida do flush do log anterior).
  files.sort(function (a, b) {
    var la = /\.log$/.test(a) ? 1 : 0;
    var lb = /\.log$/.test(b) ? 1 : 0;
    if (la !== lb) return la - lb;
    return fileNumber(a) - fileNumber(b);
  });

  var cache = Object.create(null);
  var byKey = Object.create(null);
  var found = false;
  for (var i = 0; i < files.length; i++) {
    var name = files[i];
    var st;
    try {
      st = fs.statSync(path.join(this.tabDir, name));
    } catch (error) {
      continue;
    }
    if (!st.isFile()) continue;
    var stamp = st.size + '@' + Math.round(st.mtimeMs);
    var cached = this.tabFiles[name];
    var records = null;
    if (cached && cached.stamp === stamp) records = cached.records;
    else {
      try {
        records = tabRecords(name, fs.readFileSync(path.join(this.tabDir, name)));
      } catch (error) {
        continue;   // arquivo que nao abriu nesta volta: deixa o veredito como estava
      }
      this.tabFiles[name] = { stamp: stamp, records: records };
    }
    cache[name] = 1;
    for (var r = 0; r < records.length; r++) {
      byKey[records[r].key] = records[r].ids;   // o mais novo ganha, file number = idade
      found = true;
    }
  }
  var stale = Object.keys(this.tabFiles);
  for (var s = 0; s < stale.length; s++) {
    if (!cache[stale[s]]) delete this.tabFiles[stale[s]];
  }
  if (!found) return;   // nada lido desta vez: o ultimo mapa conhecido continua valendo
  var next = Object.create(null);
  var keys = Object.keys(byKey);
  for (var k = 0; k < keys.length; k++) {
    var ids = byKey[keys[k]];
    for (var j = 0; j < ids.length; j++) next[ids[j]] = 1;
  }
  this.tabs = next;
  this.tabsRead = true;
  this.tabsAt = at;
};

// `000084.ldb` -> 84: no LevelDB o numero do arquivo e a idade dele, e o `.log` sempre e
// o mais novo da pasta.
function fileNumber(name) {
  var m = /^(\d+)\./.exec(name);
  return m ? Number(m[1]) : 0;
}

// Os registros de mapa de abas de um arquivo, na ordem de aparecimento: `.log` pelo
// Write-Ahead Log, `.ldb` pela table com blocos snappy. Cada item e {key, ids}. Valor de
// zero bytes e apagamento da chave — e assim que o app marca que uma janela nao tem mais
// aba lateral (medido no `000089.ldb` da maquina, logo depois de ele fechar a aba), entao
// ele VALE como mapa vazio daquela chave em vez de ser descartado como lixo.
function tabRecords(name, buf) {
  var raw = /\.log$/.test(name) ? walRecords(buf) : sstRecords(buf);
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var keyText = recordKeyText(raw[i].key);
    if (!TAB_KEY_RE.test(keyText)) continue;
    if (!raw[i].val.length) { out.push({ key: keyText, ids: [] }); continue; }
    var texts = valueTexts(raw[i].val);
    var ids = [], hit = null;
    for (var t = 0; t < texts.length; t++) {
      hit = tabIdsInText(texts[t]);
      if (hit.records) break;
    }
    if (!hit || !hit.records) continue;   // valor que nao e o mapa: nao conta
    out.push({ key: keyText, ids: hit.ids });
  }
  return out;
}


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
  // O mapa de abas e lido no tick, antes do portao abaixo (que e so da consulta ao
  // banco): fechar a aba tem de liberar a mesa em segundos, nao em dez.
  this.scanTabs(at);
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
    this.probed = Object.create(null);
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
// e responde true; a consulta boa seguinte decide. O mapa de abas tambem so vale
// fresco: varredura parada nao e prova de aba fechada.
Qoder.prototype.exists = function (id) {
  if (!this.hasGood) return true;
  var sid = parse(id);
  if (!sid) return true; // id de outro mundo nao e conta deste banco
  if (this.gone[sid]) return false;
  var row = this.rows[sid];
  if (row) {
    // Janela lateral sem aba aberta no app: o banco diz que a conversa existe para
    // sempre (medido 2026-12-28), entao quem libera a mesa e o mapa de abas. Chat
    // normal nunca sai por aqui — a aba de um chat principal nao e a conversa.
    if (row.side && this.tabsRead && Date.now() - this.tabsAt <= TABS_FRESH_MS &&
      !this.tabs[sid]) return false;
    return true;
  }
  this.pending[sid] = 1;   // nunca visto: graca de uma consulta, depois e gone
  return true;
};

// A conversa e uma janela lateral de outro chat (o `sideChat` do Qoder)? Lookup do Map
// da ultima consulta boa e, para id que nenhuma consulta viu, uma pergunta pontual pela
// chave primaria (`askSide`) — o prisma nasce com a mesa, nao depois de ela sentar.
// false para id desconhecido, banco mudo ou conversa de outra agente.
Qoder.prototype.isSide = function (id) {
  var sid = parse(id);
  if (!sid) return false;
  var row = this.rows[sid];
  if (row) return !!row.side;
  if (typeof this.probed[sid] === 'boolean') return this.probed[sid];
  var value = this.askSide(sid);
  this.probed[sid] = value;
  return value;
};

// O veredito de "janela lateral" para um id que nenhuma consulta boa viu ainda: a mesa
// nasce no instante do hook e a consulta boa so vem dez segundos depois, entao sem esta
// pergunta o prisma de SIDE so aparecia ja com o boneco sentado. Uma leitura pela chave
// primaria na conexao que ja esta aberta; banco ausente, travado, modulo sem node:sqlite
// ou schema velho respondem false — nunca lancam.
Qoder.prototype.askSide = function (sid) {
  if (!sqlite) return false;
  try {
    this.open();
    this.probeSide();
    if (!this.kindCol) return false;
    var row = this.db.prepare('select session_kind as kind from chat_sessions' +
      ' where session_id = ?').get(sid);
    return !!row && row.kind === 'sideChat';
  } catch (error) {
    this.close();
    return false;
  }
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
