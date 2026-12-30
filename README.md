**Português (BR)** | [English](README.en.md)

# Escritório Pixel

[![checks](https://github.com/YuryLabs/escritorio-pixel/actions/workflows/verify.yml/badge.svg)](https://github.com/YuryLabs/escritorio-pixel/actions/workflows/verify.yml)
[![licença: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node: >=24](https://img.shields.io/badge/node-%3E%3D24-brightgreen.svg)](https://nodejs.org)
[![dependências: 0](https://img.shields.io/badge/dependencies-0-green.svg)](package.json)

Um **estúdio em pixel art em tempo real onde seus agentes de IA ficam sentados nas mesas deles** — feito para rodar liso até num tablet de 2011.

As sessões de **Qoder**, **Antigravity**, **Claude Code** e **Bionic** deste PC viram personagens trabalhando em 12 mesas fixas: eles digitam, carregam um teclado até a mesa, ganham um `sub` ou um `sup` ao lado, levantam para pegar café, cochilam no sofá e erguem um balão quando precisam de você. O front inteiro é **ES5 puro num canvas** e o back inteiro são **módulos nativos do Node** — não tem nada para instalar.

![O estúdio em 1024×768, a tela exata de um iPad 2](docs/preview.png)

---

## Em movimento

| A mesa enquanto trabalha | Um chat esperando sua resposta |
| :---: | :---: |
| ![Dono sentado, sub digitando na quina, supervisor em pé na beira da mesa, cartão de side task no tampo](docs/mesa-viva.gif) | ![Balão âmbar "waiting for you" com a marca de alerta sobre o agente sentado](docs/alerta-espera.gif) |

À esquerda: o dono atrás do monitor, o **sub** de perfil digitando no teclado que ele mesmo carregou, o **supervisor** em pé de braços cruzados na quina oeste da mesa e o cartão `SIDE / TASK` de uma janela lateral. À direita: o balão de estado fica âmbar com um `!` quando o chat precisa de você.

---

## Funcionalidades

### Zero dependências, feito para telas antigas
- **Nenhum `npm install`, nunca.** Só módulos nativos do Node: `node:sqlite`, `http`, `fs`, `zlib`, `crypto`, `os`, `path`.
- **iPad 2 (iOS 9.3.5 / Safari 9) é alvo de primeira classe:** o front usa só ES5 — `var` e `function`, sem `let`/`const`, arrow, `class`, template literal ou `fetch` — e a regra é vigiada por `node tools/check-es5.js`, não por costume.
- **Barato por construção:** cache de sprites montados, cadência adaptativa de quadros, `ETag` + `gzip` e reconexão automática (`ping`/`pong` + `bootId`/`assets`), então o tablet sobrevive a reinício do PC ou a tela que dormiu.
- **Tela cheia no tablet:** a página é um web app da Tela de Início (`apple-mobile-web-app-capable`, `black-translucent`, `apple-touch-startup-image` escuro), então Compartilhar → Adicionar à Tela de Início abre a sala sem as barras do Safari nos 1024×768 exatos.

### Quatro agentes, lidos do jeito que cada um guarda a verdade
- **Qoder** — SQLite somente leitura (`chat_sessions`) mais **10 eventos de hook**; a janela lateral é reconhecida pelo próprio schema (`session_kind = 'sideChat'`, consultado na hora em que a mesa nasce — ela já entra carregando o cartão). Quais abas laterais estão **abertas** vem do mapa de abas do Session Storage do app (`scanTabs`), não do banco, então fechar a aba esvazia a mesa (medido: ≤ 2 s depois do clique); uma side task que terminou **e** que ele já leu sai no tique seguinte, e o `sideQuietMin` (padrão 3, no `/config`) continua sendo a rede de segurança.
- **Antigravity** — `annotations/*.pbtxt` locais, mtimes de `.system_generated` e tarefas abertas, mais **4 eventos de hook**.
- **Claude Code** — **9 eventos de hook**.
- **Bionic** (o app de agente da LM Studio) — **nenhum hook**, medido no app 1.2.7: `lib/bionic.js` lê o `ng-sessions.sqlite` de cada projeto, somente leitura, a cada 2 s, então a mesa segue exatamente as linhas que o app escreve — turno fechado, chat não lido, título automático. Filho transitório é ajuda na mesa: `contextCompaction` chega como `sub`, `shellApprovalReviewer` como `sup`.
- O hook responde `{}` no stdout na hora e faz `POST` com timeout de 100 ms: **o escritório nunca trava o turno de um agente**.

### Uma sala de estúdio, não uma lista de status
- **12 mesas fixas em 2 ilhas (4×3)**, cada uma numerada de `1` a `12` na traseira do monitor numa fonte 5×7 desenhada à mão; o personagem principal também leva o número da mesa no peito quando sai dela.
- **Subagente (`sub`) e supervisor (`sup`) na mesma mesa ao mesmo tempo.** O sub chega carregando banquinho e teclado, senta na quina e digita com as duas mãos; o supervisor fica em pé de braços cruzados na beira da mesa, acena devagar e lê "vigiando", não "trabalhando". Contagens como `sub x3` somam por tipo.
- **Janela lateral ganha um cartão `SIDE / TASK`** dobrado em pé no tampo, carregado na mão na entrada e na saída.
- **Balões de estado** (`working`, `thinking`, `esperando você`, `error`, `attention`, `sleeping`…) em três idiomas, com a marca âmbar de alerta quando o chat precisa de você.
- **Vida ociosa que respeita a geometria:** máquina de café, bebedouro, janela, sofá com três lugares reservados, estante, cabideiro — ninguém senta no colo de ninguém e ninguém atravessa mesa; as regras de trânsito são medidas, não olhadas.
- **Relógio de parede real, brilho de monitor por agente e pilha de tokens voando** (`tokenPop`) que cresce com a sessão.

### Sete vistas na janela, cinco temas, três idiomas
`niteroi` (Baía de Guanabara), `tokyo` (Monte Fuji), `paris` (Torre Eiffel), `nyc`, `cairo`, `space` e `none` — cada uma com dia / amanhecer / entardecer / noite — sobre `tokyo-night`, `midnight`, `nord`, `amber-dark` e `light`, em `pt-BR`, `en` e `es`, tudo trocado ao vivo.

| Niterói de dia | Tóquio à noite | Paris à noite | Espaço sideral |
| :---: | :---: | :---: | :---: |
| ![Baía de Guanabara em plena luz](docs/preview-dia.png) | ![Monte Fuji à noite](docs/preview-tokyo.png) | ![Torre Eiffel à noite](docs/preview-paris.png) | ![Órbita e estação](docs/preview-space.png) |

### Painel em `/config`
QR Code SVG para `http://<seu-pc>.local:3000/`, tema, vista da janela, limpeza de mesa parada, sons, regra de reinício, status dos hooks e modo demonstração — no navegador do PC, sem editar arquivo de configuração.

---

## Como funciona

```mermaid
flowchart LR
  Q[Qoder] -->|10 eventos| H[hooks/escritorio-hook.js]
  A[Antigravity] -->|4 eventos| H
  C[Claude Code] -->|9 eventos| H
  H -->|"POST /state ≤ 8 KB, 100 ms"| S[server.js]
  Q -.->|SQLite somente leitura| R1[lib/qoder.js]
  A -.->|anotações + tarefas| R2[lib/antigravity.js]
  B[Bionic] -.->|"SQLite somente leitura, a cada 2 s"| R3[lib/bionic.js]
  R1 --> S
  R2 --> S
  R3 --> S
  S --> RM[lib/room.js<br/>12 mesas]
  RM -->|snapshot por WebSocket| P[public/js/office.js]
  P --> SC[scene.js + compose.js<br/>canvas ES5]
  ART[arte/*.sprite + pack.toml] -->|tools/build-art.js| J[public/office-art.json]
  J --> SC
```

- **`server.js`** cuida da porta HTTP/WS, da caixa de entrada de avisos e do tick.
- **`lib/room.js`** transforma avisos e leituras de disco em mesas (teto de 64, expiração opcional das paradas).
- **`public/js/scene.js`** desenha a sala; **`compose.js`** monta o personagem das camadas de corpo, cabelo e objeto usando as marcas `@mark` do sprite.
- **`tools/build-art.js`** compila o pack do pixtuoid mais os sprites autorados em `arte/` num único `public/office-art.json`.

---

## Início rápido

Requer **Node.js 24+** (desenvolvido no Node 26). O leitor do Qoder usa o `node:sqlite` embutido: no
Node 22.5 ele nem importa sem `--experimental-sqlite`, e no 22.13 ele carrega mas imprime
`ExperimentalWarning` no stderr — e stderr silencioso é uma das asserções deste projeto. Node 24 é a
linha em que as suítes passam. Nenhuma dependência para instalar.

```bash
node tools/install-hooks.js   # seguro: backups datados, reversível com --remove
node server.js                # modo ao vivo na porta 3000
node server.js --demo         # sala de demonstração, sem ler disco
```

Depois abra `http://localhost:3000/config` no PC e escaneie o QR Code no tablet (ou vá direto em `http://<seu-pc>.local:3000/`).

No Windows, `powershell -ExecutionPolicy Bypass -File tools/install-startup.ps1` cria um atalho na pasta Inicializar para o servidor voltar junto com o PC (`-DryRun` simula, `-Remove` desfaz).

---

## Verificação

Doze suítes sem dependência, sem rede, e todo banco que elas leem é criado dentro de `os.tmpdir()`:

```bash
node tools/check-all.js       # todas as suítes, sai com código != 0 na primeira falha
node tools/check-all.js scene # ou uma só: es5 config scene sessions room hook
                              # antigravity qoder bionic server live install
```

O `.github/workflows/verify.yml` roda exatamente isso num runner Windows com Node 24 e 26, e
falha se qualquer suíte escrever dentro do repositório.

| Suíte | O que ela prende |
| :--- | :--- |
| `es5` | todo `public/js/*.js` continua seguro no iPad 2 |
| `scene` | geometria das mesas, âncoras dos helpers, ordem de pintura, crachás, trânsito e tradução dos balões |
| `room` / `sessions` | as mesas saem dos avisos e do disco, e o formato da sessão continua neutro entre agentes |
| `hook` | o hook responde na hora, manda o aviso e nunca bloqueia o agente |
| `qoder` / `antigravity` / `bionic` | os leitores somente leitura, incluindo side chat, subtarefa e filho transitório |
| `server` / `live` | a superfície HTTP/WS e a sala se montando com tráfego real de hook |
| `install` | o instalador só mexe nas entradas dele (roda inteiro em `os.tmpdir()`) |

A arte é recompilada com `node tools/build-art.js`; um retrato da sala inteira sai com `node tools/preview.js out.png 2 0 330 21 niteroi pt-BR`.

---

## Privacidade e segurança

- Mutações (`POST /state`, `POST /api/*`) só são aceitas de **loopback** (`127.0.0.1` / `::1`); o caminho do tablet é somente leitura.
- Os leitores de disco são estritamente **somente leitura** (`readOnly: true` no SQLite) e a página nunca recebe transcrição, prompt ou segredo — só estado, rótulo, tokens e contagem de helpers.
- O instalador de hooks faz a mescla por marcador e grava backup datado, então não amassa o hook de outra ferramenta; `--remove` é reversível.
- Veja [SECURITY.md](SECURITY.md) para o modelo de ameaça e como reportar um problema ([English](SECURITY.en.md)).

---

## Como o repositório é organizado

```
server.js              HTTP + WebSocket + tick
lib/                   leitores (qoder, antigravity, bionic), room, sessions, agents, config, ws-server
public/js/             front ES5: scene, compose, view, office, página de config
public/office-art.json atlas de sprites compilado (pack + arte/)
arte/                  sprites autorados para este projeto
hooks/                 o único script que Qoder / Antigravity / Claude Code chamam
tools/                 build-art, preview, install-hooks e as 12 suítes check-*
.github/               CI e templates de issue / pull request
docs/                  prints, GIFs e o histórico de medições
```

Os textos públicos do repositório são em português primeiro, com espelho em inglês no mesmo
nível: [README.en.md](README.en.md), [CONTRIBUTING.en.md](CONTRIBUTING.en.md),
[SECURITY.en.md](SECURITY.en.md).

---

## Créditos e licença

- Distribuído sob a [Licença MIT](LICENSE). Histórico em [CHANGELOG.md](CHANGELOG.md); regras de contribuição em [CONTRIBUTING.md](CONTRIBUTING.md).
- Base de personagens e móveis em pixel art inspirada em **[pixtuoid](https://github.com/pixtuoid)** (MIT); a sala do estúdio, o sistema de identidade das mesas, as poses de sub e supervisor e as vistas da janela são desenhados para este projeto e compilados pelo `tools/build-art.js`.
