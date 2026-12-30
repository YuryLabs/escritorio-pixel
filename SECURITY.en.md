[Português (BR)](SECURITY.md) | **English**

# Security Policy

Escritório Pixel is a **local** dashboard. It displays the state of coding-agent sessions running
on your own machine to a screen you own on your own network. That single design constraint shapes
the model below.

## What the process actually does

- Binds `0.0.0.0:3000` so a tablet on the LAN can reach it, and serves a page that opens one
  WebSocket to `/ws`.
- Reads agent state from disk: the Qoder SQLite database opened with `readOnly: true`, and
  Antigravity `annotations/*.pbtxt` plus task files. There is no write path to either.
- Accepts `POST /state` from its own hook script and `POST /api/*` from the `/config` panel.
- Never talks to any external host: no telemetry, no update check, no CDN, no remote asset. The
  page's only network peer is the machine running the server.

## Access control

| Surface | Who can use it |
| :--- | :--- |
| `GET /`, `GET /config`, static assets, `/ws` snapshot | any host on the LAN (this is the point of the product) |
| `POST /state` | loopback only (`127.0.0.0/8`, `::1`, `::ffff:127.x`) — `tools/check-server.js` asserts a LAN address gets `403` (the case is skipped on a machine with no local adapter) |
| `POST /api/*` (theme, view, language, cleanup, hook status writes) | loopback only |

Request bodies for the mutation routes are capped at 8 192 bytes, matching the ceiling the hook
script enforces on its own side.

## Data exposure

The snapshot sent to the browser carries, per desk: an integer desk number, an agent tag, a short
display label (chat title or folder basename), a state enum, a token count, and helper counts
(`sub`, `sup`). **Prompts, transcripts, tool arguments, file contents, and secrets are never
serialized to the client.** The payload is bounded — the persisted state file keeps at most
`STATE_MAX` (18) desks, the Antigravity reader caps titles at `TITLE_MAX` (120) characters, and the
hook identifier at 64. Server-side state lives in `config/room.json` and `config/settings.json`,
both gitignored.

The hook script answers `{}` on stdout immediately and posts with a 100 ms timeout, always exiting
`0`. A crashed or firewalled dashboard cannot block or corrupt an agent turn.

## Hook installation

`tools/install-hooks.js` merges its own entries into `~/.qoder/settings.json` and
`~/.gemini/config/hooks.json` **by marker**, writes a dated backup first, and is reversible with
`--remove`. It never touches the Qoder database and never writes anywhere else under `~/.gemini`.
It refuses to run without explicit human approval, and `tools/check-install.js` runs the whole
merge against copies in `os.tmpdir()`.

## Threat model — what this project does *not* protect against

1. **Anyone on your LAN who can route to port 3000 can read your chat titles.** Labels and states
   are visible without authentication. Do not expose this port beyond a trusted network, do not
   port-forward it, and do not put it behind a public reverse proxy. If your network is shared,
   keep the tablet on the same machine (`localhost`) or close the server.
2. **A local process can post fake state.** The loopback guard restricts *who*, not *what*; any
   program already running as your user can drive the floor. That is acceptable because the only
   consequence is cosmetic, and the alternative — a token the hook has to carry — would mean
   storing a secret in a config file.
3. **The dashboard trusts its own config files.** `config/settings.json` is written only by
   loopback requests and is gitignored; protect it like any other local file.
4. **The iPad 2 client is old.** Safari 9 has no modern TLS, so the LAN link is plain HTTP by
   design. Confidential content does not cross that link (see "Data exposure"); anything else
   should not be shown on this screen.

If you need the floor on an untrusted network, tunnel it yourself (e.g. an SSH or WireGuard
interface) rather than adding an auth layer here — authentication would push a credential onto a
2011 tablet that cannot store one safely.

## Reporting a vulnerability

Open a private security advisory on the repository
(`YuryLabs/escritorio-pixel` → Security → Report a vulnerability) instead of a public issue.
Include the commit or release tag, the OS and Node version, and the smallest reproduction. This is
a personal project with no formal SLA; you can expect an acknowledgement within a week.

## Supported versions

| Version | Supported |
| :--- | :--- |
| `main` | yes |
| latest tagged release | yes |
| older tags | best effort |
