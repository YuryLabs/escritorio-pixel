<!--
Duas regras decidem quase todo comentário de revisão aqui: nenhum pacote npm, e `public/js/*.js`
continua ES5 (Safari 9 num iPad 2). Tudo abaixo existe para provar que as duas sobreviveram.
Two rules decide most review comments here: no npm dependency, and `public/js/*.js` stays ES5.
-->

## O que muda

Um parágrafo. O que uma pessoa olhando a sala vê diferente depois deste PR.

## Evidência

Cole o final da rodada, não a afirmação de que passou:

```
node tools/check-all.js
```

- [ ] As doze suítes passam na minha máquina (saída verbatim acima)
- [ ] `es5` intacto, ou estendido para um arquivo de front novo
- [ ] Nenhuma dependência nova, nenhum lockfile, nenhum build step

## Se a mudança mexe em algo no chão da sala

Geometria aqui é medida, não olhada no olho — uma posição que "parece certa" já errou três vezes só
na âncora do supervisor.

- [ ] O retângulo em pixels novo está registrado no check (gravador de `tools/lib/board.js`), não uma constante copiada do código
- [ ] A regra de oclusão continua de pé: trânsito do chão → cadeira → dono → mesa → teclado → balão → sub → plaquetas
- [ ] Um still e, para animação, um GIF anexados (`node tools/preview.js out.png 2 0 330 21 niteroi pt-BR`, `node tools/filmstrip.js`)
- [ ] `docs/` recebeu a imagem e `STATUS.md` recebeu a medição por trás dela

## Se a mudança toca na arte

- [ ] `arte/*.sprite` é a fonte, `public/office-art.json` é recompilado e commiteado no mesmo PR (`node tools/build-art.js`)
- [ ] Nenhum arquivo dentro de `referencias/` foi editado

## Docs

Os textos públicos são em português primeiro, com espelho em inglês no mesmo nível — mude os dois
lados no mesmo PR.

- [ ] `README.md` e `README.en.md` mudaram juntos, ou nenhum dos dois precisava
- [ ] `CONTRIBUTING.md` / `CONTRIBUTING.en.md` e `SECURITY.md` / `SECURITY.en.md`, se a mudança toca em regra ou superfície de rede
- [ ] `CHANGELOG.md` tem entrada em *Unreleased*
