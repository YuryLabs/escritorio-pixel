# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
