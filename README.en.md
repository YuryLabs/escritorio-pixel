[Português (BR)](README.md) | **English**

# Escritório Pixel

[![checks](https://github.com/YuryLabs/escritorio-pixel/actions/workflows/verify.yml/badge.svg)](https://github.com/YuryLabs/escritorio-pixel/actions/workflows/verify.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node: >=24](https://img.shields.io/badge/node-%3E%3D24-brightgreen.svg)](https://nodejs.org)
[![dependencies: 0](https://img.shields.io/badge/dependencies-0-green.svg)](package.json)

A real-time **pixel-art studio where your AI coding agents sit at their desks** — and it is built to run, smoothly, on a 2011 tablet.

**Qoder**, **Antigravity**, **Claude Code** and **Bionic** sessions on this PC appear as characters working at 12 fixed desks: they type, carry a keyboard to the table, get a `sub` or a `sup` beside them, stand up to grab coffee, fall asleep on the sofa, and put up a balloon when they need you. The whole front end is **pure ES5 on a canvas** and the whole back end is **native Node modules** — there is nothing to install.

![The studio at 1024×768, the exact screen of an iPad 2](docs/preview.png)

---

## In motion

| The desk while it works | A chat waiting for your answer |
| :---: | :---: |
| ![Owner seated, sub typing on the corner, supervisor standing arms-crossed at the desk edge, side-task card on the table](docs/mesa-viva.gif) | ![Amber "waiting for you" balloon with the alert mark over the seated agent](docs/alerta-espera.gif) |

Left: the owner behind the monitor, the **sub** in profile typing on the keyboard it carried in, the **supervisor** standing arms-crossed at the west corner, and the `SIDE / TASK` card of a side chat. Right: the state balloon turns amber with an `!` when the chat needs you.

---

## Features

### Zero dependencies, built for legacy screens
- **No `npm install`, ever.** Only native Node modules: `node:sqlite`, `http`, `fs`, `zlib`, `crypto`, `os`, `path`.
- **iPad 2 (iOS 9.3.5 / Safari 9) is a first-class target:** the front end is ES5 only — `var` and `function`, no `let`/`const`, arrow, `class`, template literal or `fetch` — and the rule is enforced by `node tools/check-es5.js`, not by convention.
- **Cheap by design:** sprite baking cache, adaptive frame pacing, `ETag` + `gzip`, and automatic reconnection (`ping`/`pong` + `bootId`/`assets`) so the tablet survives a PC reboot or the screen sleeping.
- **Full screen on the tablet:** the page is a Home Screen web app (`apple-mobile-web-app-capable`, `black-translucent`, dark `apple-touch-startup-image`), so Share -> Add to Home Screen opens the room with no Safari bars at exactly 1024x768.

### Four agents, read the way each one stores truth
- **Qoder** — read-only SQLite (`chat_sessions`) plus **10 hook events**; a side chat is recognized from the schema (`session_kind = 'sideChat'`, queried the instant the desk is born, so it walks in carrying its card). Which side tabs are open comes from the app's own Session Storage tab map (`scanTabs`), not from the database, so closing the tab empties the desk (measured: ≤ 2 s after the click); a side task that finished **and** was already read leaves on the next tick too, while `sideQuietMin` (default 3, in `/config`) stays the safety net.
- **Antigravity** — local `annotations/*.pbtxt`, `.system_generated` mtimes and open tasks, plus **4 hook events**.
- **Claude Code** — **9 hook events**.
- **Bionic** (the LM Studio agent app) — **no hook at all**, measured on app 1.2.7: `lib/bionic.js` reads each project's `ng-sessions.sqlite` read-only every 2 s, so a desk follows exactly the rows the app writes: a finished turn, an unread chat, an auto title. A transient child shows up as desk help: `contextCompaction` arrives as a `sub`, `shellApprovalReviewer` as a `sup`.
- Hooks answer `{}` on stdout immediately and `POST` with a 100 ms timeout, so **the office can never stall an agent turn**.

### A studio floor, not a status list
- **12 fixed desks in 2 islands (4×3)**, each numbered `1..12` on the back of its monitor in a hand-built 5×7 pixel font; the main character also wears its desk number on the chest when it walks away from the table.
- **Subagents (`sub`) and supervisors (`sup`) on the same desk at the same time.** The sub arrives carrying a stool and a keyboard, sits on the corner and types with both hands; the supervisor stands arms-crossed at the desk edge, nods slowly and reads as *watching*, not working. Counts like `sub x3` stack per kind.
- **Side chats get a folded `SIDE / TASK` card** on the table, carried in and out by hand.
- **State balloons** (`working`, `thinking`, `waiting for you`, `error`, `attention`, `sleeping`…) in three languages, with the amber alert mark when the chat needs you.
- **Idle life that respects geometry:** coffee machine, water cooler, window gazebo, sofa with three reserved seats, bookshelf, coat rack — nobody sits on a lap, nobody walks through a desk, and the traffic rules are measured, not eyeballed.
- **Real wall clock, per-agent monitor glow, flying token stack** (`tokenPop`) that grows with the session.

### Seven window views, five themes, three languages
`niteroi` (Guanabara Bay), `tokyo` (Mount Fuji), `paris` (Eiffel Tower), `nyc`, `cairo`, `space`, `none` — each with day / dawn / dusk / night — over `tokyo-night`, `midnight`, `nord`, `amber-dark` and `light`, in `pt-BR`, `en` and `es`, all switched live.

| Niterói by day | Tokyo by night | Paris by night | Deep space |
| :---: | :---: | :---: | :---: |
| ![Guanabara Bay in daylight](docs/preview-dia.png) | ![Mount Fuji at night](docs/preview-tokyo.png) | ![Eiffel Tower at night](docs/preview-paris.png) | ![Orbit and station](docs/preview-space.png) |

### Control panel at `/config`
SVG QR code for `http://<your-pc>.local:3000/`, theme, window view, idle-desk cleanup, sound alerts, restart rule, live hook status and a demo mode — from the PC browser, no config file editing.

---

## How it works

```mermaid
flowchart LR
  Q[Qoder] -->|10 events| H[hooks/escritorio-hook.js]
  A[Antigravity] -->|4 events| H
  C[Claude Code] -->|9 events| H
  H -->|"POST /state ≤ 8 KB, 100 ms"| S[server.js]
  Q -.->|read-only SQLite| R1[lib/qoder.js]
  A -.->|annotations + tasks| R2[lib/antigravity.js]
  B[Bionic] -.->|"read-only SQLite, every 2 s"| R3[lib/bionic.js]
  R1 --> S
  R2 --> S
  R3 --> S
  S --> RM[lib/room.js<br/>12 desks]
  RM -->|WebSocket snapshot| P[public/js/office.js]
  P --> SC[scene.js + compose.js<br/>ES5 canvas]
  ART[arte/*.sprite + pack.toml] -->|tools/build-art.js| J[public/office-art.json]
  J --> SC
```

- **`server.js`** owns the HTTP/WS port, the state inbox and the tick.
- **`lib/room.js`** turns notices and disk reads into desks (64-desk ceiling, optional expiry of idle ones).
- **`public/js/scene.js`** draws the room; **`compose.js`** assembles a character from body + hair + prop layers using the sprite `@mark` anchors.
- **`tools/build-art.js`** compiles the pixtuoid pack plus the sprites authored in `arte/` into one `public/office-art.json`.

---

## Quick start

Requires **Node.js 24+** (developed on Node 26). The Qoder reader uses the built-in `node:sqlite`:
on Node 22.5 it is not even importable without `--experimental-sqlite`, and on 22.13 it loads but
prints `ExperimentalWarning` to stderr — and a silent stderr is one of this project's assertions.
Node 24 is the line the suites are green on. No dependencies to install.

```bash
node tools/install-hooks.js   # safe: dated backups, reversible with --remove
node server.js                # live mode on port 3000
node server.js --demo         # demo floor, reads no disk
```

Then open `http://localhost:3000/config` on the PC and scan the QR code from the tablet (or go straight to `http://<your-pc>.local:3000/`).

On Windows, `powershell -ExecutionPolicy Bypass -File tools/install-startup.ps1` adds a Startup shortcut so the server comes back with the PC (`-DryRun` to preview, `-Remove` to uninstall).

---

## Verification

Twelve zero-dependency suites, no network, and every database they read is built inside `os.tmpdir()`:

```bash
node tools/check-all.js     # every suite, non-zero exit on the first failure
node tools/check-all.js scene   # or run one: es5 config scene sessions room hook
                              # antigravity qoder bionic server live install
```

`.github/workflows/verify.yml` runs exactly that on a Windows runner with Node 24 and 26, and
fails if any suite writes inside the repository.

| Suite | What it pins down |
| :--- | :--- |
| `es5` | every `public/js/*.js` stays iPad 2-safe |
| `scene` | desk geometry, helper anchors, paint order, badge placement, traffic, balloon translations |
| `room` / `sessions` | desks are built from notices and disk, and the session format stays agent-neutral |
| `hook` | the hook answers instantly, posts state and never blocks an agent |
| `qoder` / `antigravity` / `bionic` | the read-only readers, including side-chat, subtask and transient-child detection |
| `server` / `live` | the HTTP/WS surface and the floor assembling itself from real hook traffic |
| `install` | the hook installer only ever touches its own entries (runs entirely in `os.tmpdir()`) |

Static art is rebuilt with `node tools/build-art.js`; a still of the whole room renders with `node tools/preview.js out.png 2 0 330 21 niteroi pt-BR`.

---

## Privacy & security

- Mutations (`POST /state`, `POST /api/*`) are accepted from **loopback only** (`127.0.0.1` / `::1`); the tablet path is read-only.
- Disk readers are strictly **read-only** (`readOnly: true` for SQLite) and the page never receives transcripts, prompts or secrets — only state, label, tokens and helper counts.
- The hook installer merges entries by marker and writes dated backups, so it cannot clobber another tool's hooks; `--remove` is reversible.
- See [SECURITY.en.md](SECURITY.en.md) for the threat model and how to report a problem ([Português](SECURITY.md)).

---

## Repository layout

```
server.js              HTTP + WebSocket + tick
lib/                   readers (qoder, antigravity, bionic), room, sessions, agents, config, ws-server
public/js/             ES5 front end: scene, compose, view, office, config page
public/office-art.json compiled sprite atlas (pack + arte/)
arte/                  sprites authored for this project
hooks/                 the one script Qoder / Antigravity / Claude Code call
tools/                 build-art, preview, install-hooks and the 12 check-* suites
.github/               CI workflow and issue / pull-request templates
docs/                  screenshots, GIFs and the measurement history
```

The public texts of this repository are Portuguese first, with an English mirror next to them:
[README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md).

---

## Credits & license

- Licensed under the [MIT License](LICENSE). Change history in [CHANGELOG.md](CHANGELOG.md); contribution rules in [CONTRIBUTING.en.md](CONTRIBUTING.en.md).
- Pixel-art characters and furniture base inspired by **[pixtuoid](https://github.com/pixtuoid)** (MIT); the studio floor, the desk identity system, the sub/supervisor poses and the window views are drawn for this project and compiled by `tools/build-art.js`.
