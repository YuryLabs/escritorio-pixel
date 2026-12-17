# Histórico e Medições — Escritório Pixel

Este arquivo guarda o histórico detalhado de medições técnicas, migrações antigas e decisões já concluídas, para manter o `agents.md` principal enxuto.

## Migração para hooks (2026-12-14 a 2026-12-15)

- **Clawd on Desk descontinuado:** `lib/clawd.js`, `config/clawd-device.json` e `--pair` saíram do projeto em 2026-12-15. Os dados vêm diretamente de `hooks/escritorio-hook.js` (`POST /state` em loopback) + leituras read-only em disco (`lib/qoder.js`, `lib/antigravity.js`).
- **Instalação real dos hooks:** feita em `2026-12-15 02:20` via `node tools/install-hooks.js` (com backups `.bak-2026-12-15-pre-escritorio`).
- **Custo medido do hook na máquina:** linha no stdout em 58–65 ms, processo fora em 67–76 ms; pior caso (stdin sem fim) ~470 ms. `STDIN_MAX = 262144` (256 KB), `BODY_MAX = 8192` bytes, `POST_TIMEOUT_MS = 100`.
- **Banco do Qoder:** `C:\Users\<usuario>\AppData\Roaming\com.qoder.app.stable\main.sqlite` (`readOnly: true`). `chat_sessions.updated_at` não acompanha atividade em tempo real, por isso `recent()` usa `max(updated_at, mtime do .jsonl)` em `~/.qoder/projects/<cwd codificada>/<sid>.jsonl`. `local_inbox_items.handled_at` alimenta `viewedAt()` para apagar o balão "respondeu" quando o usuário abre o chat.
- **Pastas do Antigravity:** `~/.gemini/{antigravity,antigravity-cli,antigravity-ide}/brain/<uuid>/.system_generated/`. `annotations/<uuid>.pbtxt` fornece `title` e `last_user_view_time`. Tarefas abertas (`tasks/task-N.log` sem `steps/N/output.txt`, < 1 h) mantêm a mesa trabalhando com subagente mesmo sem escrita recente no log.

## Evolução visual e de leveza (2026-12-15 a 2026-12-17)

- **Estúdio 12 mesas (4×3 em 2 ilhas):** `DESK_XS = [132, 222, 326, 416]`, `FIRST_DESK_Y = 112`, `WALL_H = 56`, porta em `(-12, 182)`, corredores `AISLE_LANES = [100, 68]` e `CENTER_LANES = [279, 293]`.
- **Pathfinding sem colisões:** `route()` em `public/js/scene.js` restringe caminhadas verticais aos dois corredores e horizontais por trás da própria fileira (`laneY(row)`), com ordenação Y dos pés de todos os bonecos em pé.
- **Subagentes (`sub`) e Supervisores (`sup`):** lista de helpers por mesa (`helpers` em `lib/room.js`, máx. 6), casamento por `call` id com corte de `1,5 s` (`BACKGROUND_MS`) para diferenciar primeiro vs. segundo plano, e plaquinha com contagem (`sub x3`).
- **Otimizações de leveza:** `office-art.json` podado para sprites usados, cache estável de paletas/texto no iPad, `ImageData` em `bake()`/`speckle()`, `ETag` + `gzip`, `PRAGMA data_version` no Qoder, `stateDirty` no `server.js`, luzes fixas em `drawStatic()` no `view.js`, e `seedRoom()` aplicando o corte de `restoreMin` também no `config/room.json`.
- **Hardware medido — iPad 2:** iOS 9.3.5, Safari 9 (AppleWebKit/601.1.46), tela 768×1024. Suporta WebSocket, Canvas 2D, `requestAnimationFrame`, SVG, Web Audio (`webkitAudioContext`); **não** suporta `fetch`, `let`/`const`, arrow functions, `class`, `import`/`export`, `async`/`await`, template literals, CSS grid/variables, WebP ou WebAssembly.
- **Arte do pixtuoid (MIT):** sprites em grade de texto `@4x` em `referencias/pixtuoid/`. Slots de recoloração: `H` (cabelo), `S` (pele), `B` (camisa), `P` (calça), `ι` (ink), com rampas em OKLab (`lib/ramp.js`).
