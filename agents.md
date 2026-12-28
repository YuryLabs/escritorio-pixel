# Escritório Pixel — contexto do projeto

Painel em pixel art para um **iPad 2 (iOS 9.3.5 / Safari 9)** mostrando os chats de IA do PC (Qoder, Antigravity, Claude Code e Bionic) trabalhando em tempo real, com painel de configurações web no PC (`/config`).

## Regras invioláveis

- **Zero dependências externas:** não instalar pacotes `npm`. Só módulos nativos do Node (`fs`, `http`, `os`, `path`, `zlib`, `crypto`, `node:sqlite`).
- **iPad 2 = ES5 puro:** tudo em `public/js/*.js` deve usar apenas ES5 (`var`, `function`, sem `let`/`const`, arrow, `class`, template literal, `fetch`). Guardado por `node tools/check-es5.js`.
- **Não alterar nada fora desta pasta**, exceto `~/.qoder/settings.json` e `~/.gemini/config/hooks.json` via `tools/install-hooks.js` **somente** com autorização explícita ("pode") do Yury. Nunca escrever no banco do Qoder nem em `~/.gemini`.
- **Não reiniciar o servidor da porta 3000** nem matar o Qoder sem autorização explícita do Yury (`--test` e os checks usam portas livres e `os.tmpdir()`).
- **Segurança:** nunca incluir a palavra proibida que `tools/check-live.js:372` verifica em `server.js`.
- **Idioma e git:** código em inglês; comentários e docs em português; não inicializar git aqui dentro se não pedido.

## Arquitetura atual

- **Estúdio (12 mesas fixas em 2 ilhas, 4×3):** `public/js/scene.js` + `public/js/view.js` + `public/js/compose.js` + `public/js/office.js`. Aceita 11 estados (`attention`, `notification`, `error`, `thinking`, `sweeping`, `carrying`, `idle`, `sleeping`, `working`, `executing`, `juggling`), subagentes/supervisores (`sub`/`sup`), brilho do monitor, pilha de tokens e vista panorâmica.
- **Reconexão automática (`office.js` + `server.js`):** cliente manda `ping` a cada 60 s (ou ao acordar a aba via `visibilitychange`), servidor responde `pong`, envia `bootId`/`assets` no `snapshot` e `loadArt()` tenta de novo se o PC estiver reiniciando.
- **Hooks (`hooks/escritorio-hook.js`):** chamado pelo Qoder (10 eventos), Antigravity (4 eventos) e Claude Code (9 eventos), responde na hora no stdout e envia `POST http://127.0.0.1:3000/state` (≤ 8 KB, timeout 100 ms, sempre código `0`). O **Bionic não tem hook nenhum** (medido no app 1.2.7): a única fonte dele é o banco.
- **Leitores read-only:** `lib/qoder.js` (SQLite `readOnly: true` + `PRAGMA data_version` + `viewedAt` via `local_inbox_items`), `lib/antigravity.js` (`annotations/*.pbtxt` + mtimes de `.system_generated` + tarefas abertas) e `lib/bionic.js` (`projects/<pasta>/project.json` + `ng-sessions.sqlite` de cada projeto, consultado a cada 2 s no tick; filho transitório vira ajuda — `contextCompaction`=`sub`, `shellApprovalReviewer`=`sup`).
- **Sala e configurações:** `lib/room.js` (teto de 64 mesas, helpers por `call` id, expiração opcional de ociosas e `clearIdle()`), `lib/sessions.js`, `lib/agents.js`, `lib/config.js` (`config/settings.json`), `lib/ws-server.js`.
- **Painel `/config` (`public/config.html`):** acessível no navegador do PC; gera QR Code SVG para `http://<seu-pc>.local:3000/`, configura tema, vista da janela, regra de reinício (`restoreMin`), limpeza automática, sons e o status de leitura dos quatro agentes (o Bionic não tem hook: a placa dele diz "lido no disco"). Mutações `POST /api/*` e `/state` aceitam apenas loopback (`127.0.0.0/8` e `::1`).

## Comandos principais

```bash
node server.js                # servidor real (porta 3000, inicia com Windows via tools/start-server.ps1)
node server.js --demo         # modo demonstração sem ler disco
node server.js --test         # modo de teste (sem tick, sem disco, sem gravar estado)
node tools/check-es5.js       # valida ES5 em public/js/
node tools/preview.js [saida.png] [escala] [passo] [segundos] [hora]
node tools/install-hooks.js [--remove]   # exige autorização explícita
```

**Checks:** `node tools/check-{es5,config,scene,sessions,room,hook,antigravity,qoder,bionic,server,live,install}.js`
**Variáveis de ambiente:** `PORT`, `ESCRITORIO_PORT`, `ESCRITORIO_STATE`, `ESCRITORIO_CONFIG`, `ESCRITORIO_HOME`, `ESCRITORIO_QODER_SETTINGS`, `ESCRITORIO_ANTIGRAVITY_HOOKS`.

Mais detalhes em `STATUS.md` (backlog e estado ao vivo) e `docs/historico.md` (medições antigas e detalhes do pixtuoid/iPad 2).
