[Português (BR)](CONTRIBUTING.md) | **English**

# Contributing

Escritório Pixel has two rules that decide almost every design question. Everything else in
this file exists to keep them true while the project grows.

## The two inviolable rules

1. **Zero external dependencies.** No `npm install`, no lockfile, no build step. The server runs
   on native Node modules only (`node:sqlite`, `http`, `fs`, `zlib`, `crypto`, `os`, `path`) and
   the browser runs on files served straight from disk. A PR that adds a package is rejected on
   sight — if a dependency buys you something important, show how to do it in ~40 lines instead.
2. **iPad 2 is a first-class target.** The tablet runs iOS 9.3.5 / Safari 9, so every file in
   `public/js/*.js` must be pure ES5: `var`, `function`, no `let`/`const`, no arrow functions, no
   `class`, no template literals, no `fetch`, no `Promise`, no optional chaining. This is enforced
   by `node tools/check-es5.js`, not by custom. Server-side files (`server.js`, `lib/`, `tools/`)
   may use modern Node but the house style there is `var` and small functions too.

## Getting oriented

```bash
node server.js --demo     # a floor with fake sessions; touches no disk
node server.js            # live mode on :3000, reads Qoder + Antigravity state
node tools/preview.js out.png 2 0 330 21 niteroi pt-BR   # still of the whole room
```

`tools/preview.js` takes: output path, integer scale, start offset (ms), duration (ms), hour,
window view, language, plus `--clean` and `--idle`. It renders through the same
`tools/lib/board.js` the checks use, so a screenshot and a ruler agree.

The screenshots in the READMEs and in the releases use `en`, so the showcase reads as one
language. The same frame in Portuguese or Spanish is that last argument changed — desk names,
state balloons and all go through `translateLabel` / `translateDoing` in `public/js/scene.js`,
so a print never needs a second renderer.

## Verify before you open a PR

```bash
node tools/check-all.js        # all twelve suites, non-zero exit on first failure
node tools/check-all.js scene  # one suite
```

| Suite | Guards |
| :--- | :--- |
| `es5` | ES5 purity of `public/js/` |
| `config` | settings enums, defaults and persistence |
| `scene` | desk geometry, helper anchors, paint order, badges, traffic, balloons |
| `sessions` / `room` | the agent-neutral session format and how desks are built |
| `hook` | the hook answers immediately, posts state, never blocks an agent |
| `antigravity` / `qoder` / `bionic` | the read-only disk readers |
| `server` / `live` | HTTP/WS surface and a floor assembled from real hook traffic |
| `install` | the hook installer only touches its own marked entries |

Checks must not write outside `os.tmpdir()`, must not bind a fixed port, and must never restart
the server on :3000. Keep that contract in any new suite.

## Measure, don't eyeball

The single most useful habit in this repository: **when you place something on the floor, record
its pixel rect and assert on it.** `tools/lib/board.js` gives a target with `rect`, `grid`,
`layer`, `text` and `measure`; a check can wrap it in a recorder and search a real frame for the
sprite key it cares about. That is how the supervisor position was settled — three moves, each one
justified by a measured balloon width and head box written into
[STATUS.md](STATUS.md), not by how the picture looked.

Consequences to keep in mind when touching `public/js/scene.js`:

- Paint order carries meaning: floor traffic → pre-visit walkers → chair → seated owner → desk →
  keyboard → state balloon → sub → nameplates. Changing it changes what occludes what.
- The art atlas is served from `public/office-art.json`; positions are in sprite *cells*, not
  pixels, and `Compose.dress` returns `{w, h, cells, rise, top}` that callers depend on.
- Sprite files use `@mark` anchors for layering. `mirror()` runs last, so an asymmetric hairstyle
  flips with the body.

## Changing the art

`tools/build-art.js` compiles the pixtuoid pack plus the sprites authored in `arte/` into
`public/office-art.json`. Files in `arte/` override a pack sprite of the same name, which is why
the studio poses live there and the downloaded pack stays untouched.

The pack itself sits in `referencias/`, which is **not** committed. After fetching it, run
`node tools/build-art.js` and commit the regenerated JSON with the `.sprite` sources. If you only
change layout math, you do not need the pack — the committed JSON is enough.

## Public doc language

The public documents of this repository are **Portuguese first**, with an English mirror at the
same level, because that is how the project is written internally (comments and docs in
Portuguese, code and identifiers in English):

| Português (primary) | English (mirror) |
| :--- | :--- |
| [README.md](README.md) | [README.en.md](README.en.md) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | [CONTRIBUTING.en.md](CONTRIBUTING.en.md) |
| [SECURITY.md](SECURITY.md) | [SECURITY.en.md](SECURITY.en.md) |

Change both sides in the same PR: same section order, same anchors, same table shape, so a reader
who switches language never lands on a page older than the other one. `CHANGELOG.md` is the
historical record and keeps the entries already written as they were.

## Style

- Files are LF with two-space indent, pinned by `.gitattributes` and `.editorconfig` — on a Windows
  machine with `core.autocrlf=true` that is what keeps a diff to the lines you actually touched.
- Code and identifiers in English. Comments and project docs in Portuguese (see
  [STATUS.md](STATUS.md) and [docs/historico.md](docs/historico.md)).
- Conventional Commits: `feat(studio): ...`, `fix(hook): ...`, `docs: ...`, `test: ...`. One
  concern per commit; commit the measurement evidence in the same PR as the change it justifies.
- Do not add a compatibility shim for an internal caller you can just update.
- No secret, path, or machine-specific constant in `server.js` beyond the documented
  `ESCRITORIO_*` environment overrides.

## What does not belong here

Anything that reaches into `~/.qoder` or `~/.gemini` beyond the two hook config files that
`tools/install-hooks.js` merges by marker (and only with the owner's explicit approval), any
write to the Qoder database, any npm dependency, and any front-end syntax that Safari 9 cannot
parse.
