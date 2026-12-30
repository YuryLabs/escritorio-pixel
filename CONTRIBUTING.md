**Português (BR)** | [English](CONTRIBUTING.en.md)

# Contribuindo

Escritório Pixel tem duas regras que decidem quase toda pergunta de design. Todo o resto deste
arquivo existe para mantê-las verdadeiras enquanto o projeto cresce.

## As duas regras invioláveis

1. **Zero dependência externa.** Nada de `npm install`, nada de lockfile, nada de build step. O
   servidor roda só com módulos nativos do Node (`node:sqlite`, `http`, `fs`, `zlib`, `crypto`,
   `os`, `path`) e o navegador roda com arquivos servidos direto do disco. PR que adiciona pacote
   é recusado de cara — se uma dependência compra algo importante, mostre como fazer isso em
   ~40 linhas.
2. **iPad 2 é alvo de primeira classe.** O tablet roda iOS 9.3.5 / Safari 9, então todo arquivo em
   `public/js/*.js` tem que ser ES5 puro: `var`, `function`, sem `let`/`const`, sem arrow, sem
   `class`, sem template literal, sem `fetch`, sem `Promise`, sem optional chaining. Isso é vigiado
   por `node tools/check-es5.js`, não por costume. Os arquivos de servidor (`server.js`, `lib/`,
   `tools/`) podem usar Node moderno, mas o estilo da casa lá também é `var` e funções pequenas.

## Se orientando

```bash
node server.js --demo     # sala com sessões falsas; não encosta no disco
node server.js            # modo ao vivo na :3000, lê o estado de Qoder + Antigravity
node tools/preview.js out.png 2 0 330 21 niteroi pt-BR   # retrato da sala inteira
```

`tools/preview.js` recebe: caminho de saída, escala inteira, offset inicial (ms), duração (ms),
hora, vista da janela e idioma, mais `--clean` e `--idle`. Ele renderiza pelo mesmo
`tools/lib/board.js` que os checks usam, então print e régua concordam.

Os prints da vitrine e dos releases saem com `en`, para a galeria ler como um idioma só. O mesmo
quadro em português ou espanhol é só trocar o último argumento — nomes de mesa, balões de estado e
tudo passam por `translateLabel` / `translateDoing` em `public/js/scene.js`, então um print nunca
precisa de um segundo renderizador.

## Verifique antes de abrir um PR

```bash
node tools/check-all.js        # as doze suítes, código != 0 na primeira falha
node tools/check-all.js scene  # uma suíte só
```

| Suíte | O que ela guarda |
| :--- | :--- |
| `es5` | pureza ES5 de `public/js/` |
| `config` | enums, padrões e persistência das configurações |
| `scene` | geometria das mesas, âncoras dos helpers, ordem de pintura, crachás, trânsito, balões |
| `sessions` / `room` | o formato de sessão neutro entre agentes e como as mesas são montadas |
| `hook` | o hook responde na hora, manda o aviso e nunca bloqueia um agente |
| `antigravity` / `qoder` / `bionic` | os leitores de disco somente leitura |
| `server` / `live` | a superfície HTTP/WS e a sala montada com tráfego real de hook |
| `install` | o instalador de hooks mexe só nas entradas marcadas dele |

Check não pode escrever fora de `os.tmpdir()`, não pode fixar porta e não pode reiniciar o servidor
da :3000. Mantenha esse contrato em qualquer suíte nova.

## Meça, não olhe no olho

O hábito mais útil deste repositório: **quando você coloca algo no chão da sala, registre o retângulo
em pixels e asserite nele.** `tools/lib/board.js` dá um alvo com `rect`, `grid`, `layer`, `text` e
`measure`; um check pode enrolar isso num gravador e procurar a chave de sprite certa num quadro real.
Foi assim que a posição do supervisor foi decidida — três mudanças, cada uma justificada por uma
largura de balão e uma caixa de cabeça medidas e escritas em [STATUS.md](STATUS.md), não por como a
imagem parecia.

Consequências a ter em mente ao mexer em `public/js/scene.js`:

- A ordem de pintura carrega significado: trânsito do chão → quem está a caminho → cadeira → dono
  sentado → mesa → teclado → balão de estado → sub → plaquetas de nome. Mudar isso muda o que
  esconde o quê.
- O atlas de arte vem de `public/office-art.json`; as posições estão em *células* de sprite, não em
  pixels, e `Compose.dress` devolve `{w, h, cells, rise, top}` de que os chamadores dependem.
- Arquivos de sprite usam marcas `@mark` para o empilhamento. `mirror()` roda por último, então um
  cabelo assimétrico vira junto com o corpo.

## Mudando a arte

`tools/build-art.js` compila o pack do pixtuoid mais os sprites autorados em `arte/` em
`public/office-art.json`. Arquivos em `arte/` sobrescrevem um sprite de mesmo nome do pack, e é por
isso que as poses do estúdio moram lá e o pack baixado fica intacto.

O pack em si está em `referencias/`, que **não** é commitado. Depois de baixá-lo, rode
`node tools/build-art.js` e commite o JSON regenerado junto com os fontes `.sprite`. Se você mexe
só na matemática do layout, não precisa do pack — o JSON commitado basta.

## Idioma dos textos públicos

Os documentos públicos do repositório são em **português primeiro**, com um espelho em inglês no
mesmo nível, porque é assim que o projeto é escrito por dentro (comentários e docs em português,
código e identificadores em inglês):

| Português (principal) | English (mirror) |
| :--- | :--- |
| [README.md](README.md) | [README.en.md](README.en.md) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | [CONTRIBUTING.en.md](CONTRIBUTING.en.md) |
| [SECURITY.md](SECURITY.md) | [SECURITY.en.md](SECURITY.en.md) |

Mude os dois lados no mesmo PR: estrutura de seções, âncoras e contagem de tabelas iguais, para o
leitor que troca de idioma não cair numa página mais antiga que a outra. `CHANGELOG.md` é o registro
histórico e mantém as entradas já escritas como foram.

## Estilo

- Arquivos em LF com indentação de dois espaços, travado por `.gitattributes` e `.editorconfig` —
  numa máquina Windows com `core.autocrlf=true` é isso que mantém o diff nas linhas que você tocou.
- Código e identificadores em inglês. Comentários e docs do projeto em português (veja
  [STATUS.md](STATUS.md) e [docs/historico.md](docs/historico.md)).
- Conventional Commits: `feat(studio): ...`, `fix(hook): ...`, `docs: ...`, `test: ...`. Uma
  preocupação por commit; comite a evidência da medição no mesmo PR da mudança que ela justifica.
- Não adicione shim de compatibilidade para um chamador interno que você pode só atualizar.
- Nada de segredo, caminho ou constante de máquina em `server.js` além dos overrides documentados
  `ESCRITORIO_*`.

## O que não pertence aqui

Qualquer coisa que meta a mão em `~/.qoder` ou `~/.gemini` além dos dois arquivos de configuração de
hook que `tools/install-hooks.js` mescla por marcador (e só com a aprovação explícita do dono),
qualquer escrita no banco do Qoder, qualquer dependência npm e qualquer sintaxe de front que o
Safari 9 não consiga interpretar.
