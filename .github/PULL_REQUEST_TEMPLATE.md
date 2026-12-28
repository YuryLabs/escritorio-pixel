<!--
Two rules decide most review comments here: no npm dependency, and `public/js/*.js`
stays ES5 (Safari 9 on an iPad 2). Everything below exists to prove both survived.
-->

## What changes

One paragraph. What a person looking at the floor sees differently after this PR.

## Evidence

Paste the tail of the run, not a claim that it passed:

```
node tools/check-all.js
```

- [ ] All twelve suites pass on my machine (verbatim output above)
- [ ] `es5` untouched or extended for a new front-end file
- [ ] No new dependency, no lockfile, no build step

## If the change moves something on the floor

Geometry here is measured, not eyeballed — a position that "looks right" has been wrong
three times in the supervisor anchor alone.

- [ ] The new pixel rect is recorded in the check (`tools/lib/board.js` recorder), not a constant copied from the code
- [ ] The occlusion rule still holds: floor traffic → chair → owner → desk → keyboard → balloon → sub → nameplates
- [ ] A still and, for animation, a GIF are attached (`node tools/preview.js out.png 2 0 330 21 niteroi pt-BR`, `node tools/filmstrip.js`)
- [ ] `docs/` got the image and `STATUS.md` got the measurement behind it

## If the change touches art

- [ ] `arte/*.sprite` is the source, `public/office-art.json` is rebuilt and committed in the same PR (`node tools/build-art.js`)
- [ ] No file inside `referencias/` was edited

## Docs

- [ ] `README.md` and `README.pt-BR.md` changed together, or neither needed it
- [ ] `CHANGELOG.md` has an entry under *Unreleased*
