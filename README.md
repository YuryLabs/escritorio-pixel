**English** | [Português (BR)](README.pt-BR.md)

# Escritório Pixel

A real-time **pixel art AI studio** designed for legacy tablets (**iPad 2 / iOS 9.3.5 / Safari 9**), showing your local AI coding sessions (**Qoder**, **Antigravity**, and **Claude Code**) working at their desks from a lightweight Node.js server.

![Escritório Pixel — live studio preview](docs/preview.png)

| Tokyo / Mount Fuji (night) | Paris / Eiffel Tower (night) |
| :---: | :---: |
| ![Tokyo view](docs/preview-tokyo.png) | ![Paris view](docs/preview-paris.png) |

---

## Features

- **Zero external dependencies:** built strictly with native Node.js modules (`node:sqlite`, `http`, `fs`, `zlib`, `crypto`). No `npm install` required.
- **Built for legacy tablets (iPad 2 / iOS 9.3.5 / Safari 9):** pure ES5 Canvas frontend, sprite baking cache, `ETag` + `gzip` compression, and automatic reconnection (`ping`/`pong` + `bootId`/`assets`) across PC reboots or sleep.
- **3 AI coding agents supported:** **Qoder** (SQLite read-only + 10 hook events), **Antigravity** (local annotations/tasks + 4 hook events), and **Claude Code** (9 hook events + a free hook simulator `node tools/simulate-claude.js` to test live without spending API credits).
- **7 panoramic window views (day / dawn / dusk / night):** Niterói / Guanabara Bay, Tokyo / Mount Fuji, Paris / Eiffel Tower, New York / Manhattan, Egypt / Pyramids of Giza, Deep Space, and Closed Wall.
- **5 themes & 3 UI languages:** `pt-BR`, `en`, and `es` switched live from `/config` (`tokyo-night`, `midnight`, `nord`, `amber-dark`, `light`).
- **Web Control Panel (`/config`):** instant SVG QR Code (`http://<your-pc>.local:3000/`), Web Audio alerts on tablet, live Demo Mode toggle, read-only hook status, idle desk cleanup, and smart `attention` (5 min / viewed) & `error` (10 min / viewed) expiration.
- **Living pixel studio:** 12 fixed desks in 2 islands (4×3), subagents (`sub`) and supervisors (`sup`) with per-call tracking, monitor glow per agent, flying token stack (`tokenPop`), real wall clock, and meaningful idle wandering (coffee, water cooler, windows, sofa, bookshelf, coat rack) without desk collisions.

---

## Quick Start

1. **Install hooks** (safe, creates dated backups, reversible with `--remove`):
   ```bash
   node tools/install-hooks.js
   ```
2. **Start the server:**
   ```bash
   node server.js          # live mode (port 3000)
   node server.js --demo   # demo mode without reading disk
   ```
   To test Claude Code live without API credits:
   ```bash
   node tools/simulate-claude.js
   ```
3. **Open on iPad / Tablet:** visit `http://localhost:3000/config` on your PC and scan the QR Code (or open `http://<your-pc>.local:3000/`).
4. **Optional Windows auto-start** (adds a shortcut in your Startup folder):
   ```powershell
   powershell -ExecutionPolicy Bypass -File tools/install-startup.ps1
   ```
   *(Use `-DryRun` to preview or `-Remove` to uninstall.)*

---

## Verification

Run the 11 zero-dependency verification suites:

```powershell
$checks = @('es5','config','scene','sessions','room','hook','antigravity','qoder','server','live','install')
foreach ($c in $checks) { node "tools\check-$c.js" }
```

---

## Privacy & Security

- All state mutations (`POST /state`, `POST /api/*`) are restricted to loopback (`127.0.0.1` / `::1`).
- Disk readers (`lib/qoder.js`, `lib/antigravity.js`) are strictly read-only (`readOnly: true` for SQLite) and never expose transcripts or secrets to the browser.
- Hook scripts respond immediately on stdout (`{}`) with a 100 ms `POST` timeout so they never block an agent turn.

---

## Credits & License

- Licensed under the [MIT License](LICENSE).
- Pixel art character/furniture base inspired by **pixtuoid** (MIT).
