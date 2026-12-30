# Changelog

Este arquivo documenta as mudanças notáveis do projeto. O formato segue
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) e o projeto usa
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Os textos públicos do repositório são **em português primeiro**, com espelho em inglês ao lado
(`README.en.md`, `CONTRIBUTING.en.md`, `SECURITY.en.md`). Este histórico não é reescrito: as
entradas já publicadas ficam no idioma em que foram escritas e as novas entram em português.

## [Unreleased]

### Added

- **Bionic (the LM Studio agent app) is the fourth agent in the room.** Asked for on 2026-12-27 ("temos que adicionar o bionic tbm"). Measured on app 1.2.7: Bionic ships **no hook at all**, so `lib/bionic.js` reads what the app actually writes — each project's `ng-sessions.sqlite` under `~/.lmstudio/apps/bionic/projects/<folder>/`, opened `readOnly` and polled every 2 s inside the server tick (`PRAGMA data_version` was verified to advance across processes on a read-only connection: 1 → 2 → 3). A turn end is the entry pair `forkPoint` ← `turnSummary`, an unread chat is `has_unread = 1` and drops to 0 when the window is opened, the desk label is `suggested_session_name` and the folder comes from `project.json`. Transient children (`subSessionType` of `contextCompaction` / `shellApprovalReviewer`, linked by `parent_session_id`) never take a desk of their own: they arrive as desk help — `sub` and `sup` — and leave when the row does. On the first pass a chat quiet for longer than the 30-minute window is registered silently, otherwise every PC restart would relight yesterday's conversations. Bionic gets its own plate colour `#73daca` in the studio (the panel's `--green`), the demo source now cycles four agents, and `/config` lists it with an honest badge — **read on disk**, never "no hook", because there is nothing to install. Covered by `tools/check-bionic.js` (23 cases), the bionic desk cases in `tools/check-room.js` and `tools/check-server.js`, the `/api/hooks` and panel-badge cases in `tools/check-config.js` and the four-agent colour ruler in `tools/check-scene.js`; `bionic` is the twelfth suite in `node tools/check-all.js`. Measured after the review pass: a vanished project directory closes its own connection (with a read-only handle open, `rmSync` fails with `EPERM` on Windows, so the dashboard was holding the folder the app was trying to delete), a child row deleted while its parent is older takes the desk badge off instead of latching it (the end notice is stamped at least as new as its own start), and a quiet project no longer grants a verdict on ghosts — only a pass that actually read the databases may take a desk out of the room.
- **The office opens full screen from the iPad Home Screen.** Asked for on 2026-12-27 ("tem como deixar
  em tela cheia a tela do escritorio"). The page already shipped `apple-mobile-web-app-capable` and
  `black-translucent`, but nothing pointed at them and the first launch came up white. `tools/build-icons.js`
  now also emits `public/start-1024x768.png` and `public/start-768x1024.png` (5.2 KB each, the same 16x16
  grid as the icon over the page background `#24283b`), linked from `public/index.html` as
  `apple-touch-startup-image`, and the tablet card in `/config` states the route: Share -> Add to Home
  Screen. Standalone drops both Safari bars, so `fitCanvas()` settles on scale 1 -- the room is 1024x768
  and the iPad 2 panel is 1024x768, so the picture fills the screen with no letterboxing. Element
  `requestFullscreen()` does not exist in iOS 9 Safari, so no button was added to the page; on the PC,
  F11 already covers it.

### Fixed

- **Closing a side-task tab now empties its desk, instead of waiting out the silence clock.** Asked
  for on 2026-12-28 ("as sides tasks nao estão terminando quando fecho o chat da side task... tem que
  haver algum modo de pegar quando fecha o chat da side task"). The database cannot answer this and
  was re-measured to prove it: the 37 columns of a side chat whose tab was closed minutes earlier are
  **identical** to an open one (`side_chat_lifecycle_state = 'active'`,
  `side_chat_close_reason = NULL`, `side_chat_closed_at = NULL`, `archived = 0`), and the only
  `close_reason` ever written is `owner_deleted` — `extra_json` even says
  `sideChatPersistencePolicy: "persistent-v2"`, so the conversation is meant to outlive the tab. The
  signal is elsewhere: the app keeps its open-tab map in Chromium **Session Storage**
  (`%APPDATA%/com.qoder.app.stable/Session Storage`) under the key
  **`map-64-qoder:chat-session-side-chat-tabs:v1:primary`**, whose value is **UTF-16LE** (invisible to
  an ASCII grep) and shaped `{"version":1,"sessions":{"<owner>":{"tabs":[{"id":"sidechat-3",
  "kind":"sidechat","ordinal":1,"resourceId":"<session_id>"}],"activeTabId":"sidechat-3",
  "workspaceVisible":true}}`. Read back from his live store, the map lists exactly the one side tab
  open at that moment, while the `main.sqlite` row for it still says `active` — so the map is the
  truth and the database is not. **Observed with him clicking, on 2026-12-28:** a side task opened at
  16:49:10 was in the map in the same 500 ms sample and its desk was born **already carrying the SIDE
  prism**; closing the window emptied the map at 16:50:09.68 — the tab was still listed 0.5 s earlier —
  and the desk had left the room by 16:52:28. What is *not* known is the click-to-write gap: nothing
  stamps the moment he clicks, so an earlier "under 2 s" claim of mine stays retracted (it was a flush
  artifact, see below). The 3-minute silence clock in `lib/room.js` remains the ruler for the agents
  that have no map at all.
  `scanTabs()` in `lib/qoder.js` now parses the two on-disk LevelDB formats with native code only:
  `walRecords` walks the Write-Ahead Log (32 KiB blocks, header **`[crc u32][len u16][type u8]`** —
  measured on his live `000090.log` as `06b33a1c 7c32 01` — and a batch payload whose header is
  **fixed-width** `[seq u64][count u32]`, `9803000000000000 01000000`, followed per entry by
  `[type u8][varint key][key][varint value][value]` with bit 0 of the type selecting put/delete), and
  `sstRecords` reads the 48-byte footer, decodes the index block and unpacks each data block through
  a hand-written **raw snappy** decoder. **The first WAL reader never parsed a single record from the
  real file** — it read the length from byte 0, which is inside the crc, and the batch header as two
  varints — and the suite stayed green because **the fixture carried the same two mistakes**,
  mirrored. The format was re-derived from the live log (5 records, every byte of the file covered,
  one of them split as `type 2 → 4` across the block boundary, so fragmentation is real on his
  machine), the fixture was switched to the true bytes, the case went red, and only then the parser.
  That matters because the store **flushes and deletes its own log** — `Delete type=0 #81` in the
  store's `LOG` is what made a text-only scan come up empty and look like a closed tab, and after a
  flush the record exists *only* compressed inside an `.ldb`. Block entries also **share the key
  prefix** (the real case: 51 shared bytes plus an 8-byte delta) and carry LevelDB's 8-byte internal
  suffix, so the reader rebuilds the prefix before matching, and it strips that 8-byte suffix into a
  record type because the `.log` stores the bare user key — normalising both to the user key is what
  makes last-wins across the two formats work at all. **Age wins, not union:** an older `.ldb` still
  lists a tab the newer `.log` dropped, so tables apply in file-number order with the live `.log`
  **always last** (on his store the log was `#90` while the freshly flushed `#91.ldb` carried older
  content) and the **last record per key** decides, unioning only across distinct keys (distinct
  windows). **A deletion is that last record:** closing the last side tab *removes the key*, and the
  compacted `000089.ldb` holds all three map keys as zero-value tombstones, so an empty value is read
  as "this window has no side tabs" rather than as "unknown" — ignoring tombstones blinded the reader
  right after every compaction, which is exactly when the close signal is needed. `exists()`
  then answers `false` for a side desk with no open tab, which is the only seam the room needed:
  `lib/room.js` already drops the desk and broadcasts `gone` on a false `exists`, so `server.js`
  changed not at all and the figure walks the prism card to the door. It **fails open** —
  `tabsRead` turns true only after at least one record parses, because a fresh install may never
  write the key and Antigravity has no map at all, so a reader that mistook "unread" for "no tabs"
  would have emptied the room in one tick. Cost, measured against his real store: **8 ms cold, ~0 ms
  per 2 s tick with the `size@mtime` cache**. New case 14 in `tools/check-qoder.js` went red before
  the implementation and its fixtures now write **real LevelDB bytes** (compressed blocks,
  prefix-shared keys, a truncated WAL) rather than loose text: tabless side window leaves, `standard`
  stays, empty and missing directories evict nothing, distinct windows union, a compressed `.ldb`
  block counts, a stale `.ldb` does not resurrect a closed tab, a tombstone empties the side desk
  while the `standard` desk stays, a write in the `.log` outranks a higher-numbered table, and a batch
  split across blocks — a delete sharing its batch with a 30 KB put — is reassembled, which is how the
  three format bugs above stay fixed.
- **A frozen tab map could evict a side task that had just been opened.** `scanTabs` returns early
  when nothing parses (`if (!found) return;`), which keeps the last known map — and the store rotates
  on every flush, so a compaction can leave the key out of reach and freeze that map indefinitely. A
  window opened *after* the freeze is absent from it, so `exists()` answered `false` about two seconds
  after birth: a worse failure than the one being fixed. `scanTabs` now records `tabsAt`, and
  `exists()` only trusts a map younger than `TABS_FRESH_MS` (2 minutes); older than that it fails open
  and the desk falls back to `sideQuietMin`. New case 15 in `tools/check-qoder.js` pins all four
  transitions (fresh map evicts, stale map spares, a read that comes back takes the verdict over) and
  went red against the ungated reader first — `check-qoder: 35 casos ok`.

- **The `SIDE` card was unreadable on the tablet, and the same bug drew triangles into it.** The two
  lines were painted through `target.text(..., 3.2, 2.5, ...)`, which is two different failures at
  once: in the browser that size becomes `bold 6px Arial` on the iPad 2, and in the PC renderer the
  3x5 bitmap computes `px = 3.2/5 = 0.64` of a cell, which the tablet's `SCALE = 2` lands on
  **1.28 px** — half the stroke lit, half not, which is exactly the wedge the walk-in frames showed
  inside the `S`, `E` and `K`. The card now paints its own 3x5 glyph table (`PRISM_FONT`) through
  `Scene.glyph` at `size = 1`, so **one art cell per dot**: 2 crisp pixels on the tablet, identical
  in both renderers. The card grew from 13x11 to 17x13 cells and its anchor moved from `dy+1` to
  `dy-1` so the base stays on `dy+12`, leaning on the monitor foot as before.
- **A side desk whose tab was closed stayed at the table forever.** Reported again on 2026-12-27
  ("fechei a sidetask e a pessoa continua lá..agora ela começou a dormir"). Measured in the live
  database: closing or deleting a Qoder side-chat tab leaves `side_chat_lifecycle_state = 'active'`
  with `side_chat_close_reason` and `side_chat_closed_at` null, `archived = 0` and `deleted_at` null,
  and `extra_json` carries `sideChatPersistencePolicy: "persistent-v2"` — the conversation is
  designed to outlive the tab. Nothing else speaks either: the `SessionEnd` hook fired **0** times
  against **206** `SessionStart` in the current run, `Workbench close` only means the whole window
  (18 of them, all `application-quit` / `update-restart` / `window-close`), `runtimeState` never
  leaves `ready`/`running`/`opening`/`cold`, the sidebar placement table is a stale snapshot, and
  leveldb keeps a single overwritten route. So `exists()` never answers `false` and with
  `idleExpireMin = 0` the desk was immortal. Silence is the only honest judge, so side desks get
  their own clock: no notice and no writing for `sideQuietMin` (**3 minutes** by default, down from
  15 measured as a ghost the user complained about) and the character carries the prism out through
  the door. The value is editable in `/config` and `POST /api/config` applies it to the live room
  without a restart. Main chats keep `idleExpireMin`, and a desk asking for an answer never leaves.
- **A side desk walked in without its prism; the card appeared by magic once seated.** Reported on
  2026-12-27 ("só depois que senta na mesa que aparece como maginca na mesa"). The hook fires the
  instant the side chat is created and `lib/room.js:269` asks the reader `isSide(id)` for the walk-in
  sprite, but `Qoder.prototype.isSide` was a plain lookup in the `rows` cache, and that cache is only
  refilled every `REFRESH_MS = 10000` ms — twice as long as the ~5 s walk (8 cells at
  `WALK_SPEED = 96`). The desk was born `side = false` and only turned true at the seating re-check,
  which is the "magic". `isSide` now falls back to one primary-key query
  (`select session_kind from chat_sessions where session_id = ?`) on the connection that is already
  open, cached per id in `probed` and dropped by the next good refresh, so the answer is correct at
  birth and still costs nothing. Missing bank, locked file, old schema without `session_kind` and
  non-Qoder ids all answer `false` and never throw. Verified against the live database with an
  empty cache: 6/6 `sideChat` ids `true` (first probe 5 ms, rest 0 ms), 3 main chats `false`.

### Changed

- **A página pública passou a ler em português primeiro.** Pedido do Yury em 2026-12-30 ("tive um
  estalo de deixar a pagina prioritariamente em portugues... e embaixo em ingles"). `README.md` era
  inglês com `README.pt-BR.md` de espelho; agora o arquivo principal — o que o GitHub mostra ao abrir
  o repositório — é o português, e o inglês virou espelho com sufixo `.en.md`: `README.en.md`,
  `CONTRIBUTING.en.md`, `SECURITY.en.md`. Cada um dos seis abre com a linha de troca de idioma e com
  a mesma estrutura de seções do lado português, para quem troca de idioma não cair numa página mais
  velha que a outra. `README.pt-BR.md` deixou de existir: o texto subiu para `README.md`. Na subida
  o espelho português, que estava uma rodada atrás do inglês, pegou as duas diferenças — `node
  tools/check-all.js` em Verificação (no lugar do laço `for c in ...`) e a linha `.github/` no layout
  do repositório. `CHANGELOG.md` e `STATUS.md` ficam como registro: entradas novas em português, as
  já escritas não são reescritas. Nada em `tools/` lê os arquivos de doc, então nenhuma suíte mudou.

- **A finished side task empties its desk once he has read it.** Asked for on 2026-12-28 ("quando
  abro uma side task, abre uma janelinha do lado… eu queria que quando fechasse ou finalizasse a
  janelinha finalizasse a mesa"); between *leave when finished* and *leave when finished **and**
  read*, he chose the second, so the amber "waiting for you" bubble keeps its meaning. `Stop` maps
  to `attention` and the silence clock deliberately never touches a waiting state, so a finished
  side desk used to sit at its table until the tab was closed. `Room.tick` now retires a **side**
  desk in the same tick that `viewedAt` (Qoder's `local_inbox_items.handled_at` — the same signal
  that clears the replied badge) catches up with the last update; a main chat under identical
  conditions only loses the bubble, which the new `tools/check-room.js` case pins. Closing the tab
  is measured end to end too: pressing X moved the map from one tab to zero between two 2 s samples
  (16:50:07 → 16:50:09), and the live room kept no side desk.
- **`/config` grew a "Side task: sair após (min)" field** (`sideQuietMin`, 1–480, default 3, in
  pt-BR/en/es), so the ghost-desk patience is a knob instead of a constant. Saving it reaches the
  room on the same tick — `POST /api/config` re-applies `room.sideQuietMs` live — which matters
  because the server on port 3000 must not be restarted without an explicit word. The room can also
  be emptied by hand right now: `POST /api/clear` (the existing button) answered `{"ok":true,
  "removed":18}` and the room stayed at 2 desks, so no restart is needed to reclaim tables.
- **The card reads `SIDE / TASK`, not `SIDE / DESK`.** The whole scene is already desks, so the second
  line said nothing about why that table is different; `side task` is the name the app gives the
  window. Both words are four letters, so the card geometry is unchanged and only two glyphs (`T`, `A`)
  were added to the table.
- The showcase prints (`docs/preview*.png`, `docs/mesa-viva.gif`) were re-rendered and compared
  pixel-by-pixel against the committed ones: every difference sits inside the card's own
  17x15-cell box (161 pixels of 512x384 = 0.082 %), and `docs/alerta-espera.gif` came back byte
  identical because that crop has no side desk. `docs/prisma-glifos.png` is the 20x before/after.

## [0.2.1] - 2026-12-27

### Fixed

- **The documented Node floor was wrong, and continuous integration is what proved it.** The READMEs
  and `engines` asked for Node 22.5+, because `node:sqlite` was *added* there — but v22.5.0 through
  v22.12.x cannot import it without `--experimental-sqlite`, so a fresh 22.5 install threw
  `ERR_UNKNOWN_BUILTIN_MODULE` in `lib/qoder.js`. Raising the floor to 22.13 was still not enough:
  the module loads there, yet it prints `ExperimentalWarning: SQLite is an experimental feature` on
  stderr, and a **silent stderr** is an assertion of `check-config`, `check-server` and `check-live`.
  The floor is now **Node 24+** — the line the eleven suites pass on a clean Windows runner. Measured
  in CI, not read from memory: Node 22.5 failed `qoder` and `server`, Node 22.13 failed `config`,
  `server` and `live`, Node 24 passed everything including the rule that no suite may write inside
  the repository. The official Node.js SQLite documentation dates the flag removal to v23.4.0 /
  v22.13.0 and the release-candidate status to v25.7.0.

### Changed

- The CI matrix tests Node **24** and **26** instead of 22.5 and 24.
- `.editorconfig` pins LF, UTF-8 and two-space indent to match `.gitattributes`, so an editor on a
  Windows box with `core.autocrlf=true` stops rewriting whole files.

## [0.2.0] - 2026-12-27

The release that turned the floor from "a list of statuses with sprites" into a studio
where each chat is identifiable and each helper reads as what it is.

### Added

- **Desk identity.** Every desk is numbered `1..12` on the back of its monitor in a
  hand-built 5×7 pixel font (`DIGIT_FONT`), and the main character carries the same number
  on its chest whenever it is away from the table — walking, seen from behind, holding a
  coffee, pulling a chair or sitting on the sofa. Subagents and supervisors do not inherit it.
- **Sub and supervisor on the same desk.** A desk moved from one helper slot to a `visitors`
  list, one per kind, each with its own anchor, path and lifecycle, so a supervisor arriving
  no longer evicts the sub and the sub leaving leaves the supervisor seated. Counts are
  tracked per kind, so `sub x3` and `sup` can coexist.
- **The sub now works.** It walks in carrying a stool and a keyboard, the keyboard settles on
  the front edge of the table, and it types in profile with both hands on the keys. New
  authored sprites: `arte/sub_desk@4x.sprite`, `arte/teclado@4x.sprite`, `arte/banquinho@4x.sprite`.
- **The supervisor reads as watching.** `arte/standing_arms@4x.sprite` — arms crossed, no
  clipboard, no dangling hand, collar and tie knot over the fold, a slower nod
  (`SUP_NOD_MS = 3200`) — standing at the west corner of the desk.
- **Side chats are visible.** A Qoder side-chat window gets a folded `SIDE / DESK` card on the
  table, carried in and out by hand, and closing the window takes the desk out of the room.
  Detection comes from the Qoder schema (`side_chat_closed_at` / lifecycle state), probed so an
  older schema does not empty the floor.
- **Horizontal mirroring in the compositor.** `Compose.dress` accepts `options.flip` and
  mirrors the *composed* grid (body + hair + outline together), because the pack only draws a
  left-facing profile and the asymmetric hair would land on the wrong side otherwise.
- **Reconnect hardening.** The snapshot carries `bootId` and an `assets` stamp, `loadArt()`
  retries while the PC is booting, and the client pings every 60 s and on `visibilitychange`.
- **Art pipeline for authored sprites.** `tools/build-art.js` compiles the pixtuoid pack plus
  `arte/*.sprite` into one `public/office-art.json` (107 sprites, 173,916 cells, 188 KB), and
  `tools/filmstrip.js` renders an animation strip and encodes it to GIF with `ffmpeg`.

### Changed

- **Paint order of a desk** is now supervisor → chair → seated owner → table → keyboard →
  state balloon → sub → nameplates, which is what makes "standing beside the desk" legible
  instead of "floating behind it".
- **Helper nameplates are anchored to the body they label** (top of the composed grid, which
  already accounts for the hairstyle rise) instead of a fixed row above the desk, so tall
  hairstyles no longer collide with the plate.
- **Supervisor anchor moved three times by measurement**, ending at the west corner
  (`SUP_STAND_COL = -20`, `SUP_STAND_FEET = -4`): far enough west that the state balloon —
  painted after him — cannot cut his head, and low enough in front of the table that he is not
  in the walking lane.
- **Verification grew from a smoke test into measured rulers.** `tools/check-scene.js` now
  asserts positions read out of a real frame (sprite keys and box coordinates), not from
  constants: helper bodies versus keyboard, token stack, neighbouring desk, state balloon and
  the owner's head; traffic occupancy; badge containment; side-card placement.

### Fixed

- **The supervisor's nameplate was off-centre.** `visitorBadge` passes the *left* edge to
  `rect`, so the old `+ 15` anchor hung the plate seven columns east, half off the face; it now
  subtracts half the plate width.
- **A cut-off head.** With the supervisor behind the table, the state balloon (drawn later)
  covered his hair; the new corner position clears it on both axes, including the measured
  worst-case balloon width.
- **Third hand on the sub.** The pack's `side_seated` sprite carries a hand at its side, which
  stacked a third hand on top of the two on the keyboard; those columns were removed in
  `arte/sub_desk@4x.sprite`.
- **Closed side chats kept their desk.** The live query only saw deletions, not closures, so a
  window the user closed stayed on the floor.

## [0.1.0] - 2026-12-17

### Added

- Initial public release: zero-dependency Node server, ES5 canvas studio for an iPad 2,
  Qoder / Antigravity / Claude Code readers and hooks, 12-desk studio floor, seven window
  views, five themes, three languages, the `/config` panel with QR pairing, Web Audio alert
  chimes, waiting-for-user detection, subagent filtering and a responsive canvas fit.

[0.2.1]: https://github.com/YuryLabs/escritorio-pixel/releases/tag/v0.2.1
[0.2.0]: https://github.com/YuryLabs/escritorio-pixel/releases/tag/v0.2.0
[0.1.0]: https://github.com/YuryLabs/escritorio-pixel/releases/tag/v0.1.0
