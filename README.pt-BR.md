[English](README.md) | **Português (BR)**

# Escritório Pixel

Um **estúdio em pixel art em tempo real** projetado para tablets antigos (**iPad 2 / iOS 9.3.5 / Safari 9**), mostrando suas sessões locais de IA (**Qoder**, **Antigravity** e **Claude Code**) trabalhando nas mesas a partir de um servidor Node.js leve.

![Escritório Pixel — prévia ao vivo do estúdio](docs/preview.png)

| Tóquio / Monte Fuji (noite) | Paris / Torre Eiffel (noite) |
| :---: | :---: |
| ![Vista de Tóquio](docs/preview-tokyo.png) | ![Vista de Paris](docs/preview-paris.png) |

---

## Funcionalidades

- **Zero dependências externas:** construído apenas com módulos nativos do Node.js (`node:sqlite`, `http`, `fs`, `zlib`, `crypto`). Não precisa de `npm install`.
- **Feito para tablets antigos (iPad 2 / iOS 9.3.5 / Safari 9):** frontend em Canvas ES5 puro, cache de sprites pré-renderizados, `ETag` + compressão `gzip` e reconexão automática (`ping`/`pong` + `bootId`/`assets`) ao reiniciar ou suspender o PC.
- **3 agentes de código suportados:** **Qoder** (SQLite read-only + 10 eventos de hook), **Antigravity** (anotações/tarefas locais + 4 eventos de hook) e **Claude Code** (9 eventos de hook + simulador gratuito `node tools/simulate-claude.js` para testar ao vivo sem gastar créditos).
- **7 vistas panorâmicas na janela (dia / amanhecer / entardecer / noite):** Niterói / Baía de Guanabara, Tóquio / Monte Fuji, Paris / Torre Eiffel, Nova York / Manhattan, Egito / Pirâmides de Gizé, Espaço Sideral e Parede Fechada.
- **5 temas e 3 idiomas na interface:** `pt-BR`, `en` e `es` trocados ao vivo pelo `/config` (`tokyo-night`, `midnight`, `nord`, `amber-dark`, `light`).
- **Painel de Controle Web (`/config`):** QR Code SVG instantâneo (`http://<seu-pc>.local:3000/`), alertas Web Audio no tablet, botão de Modo Demonstração ao vivo, status dos hooks em somente leitura, limpeza de mesas paradas e expiração inteligente de `attention` (5 min / visualizado) e `error` (10 min / visualizado).
- **Estúdio vivo em pixel art:** 12 mesas fixas em 2 ilhas (4×3), subagentes (`sub`) e supervisores (`sup`) com contagem por chamada, brilho do monitor por agente, pilha de tokens animada (`tokenPop`), relógio de parede real e passeio com sentido (café, bebedouro, janela, sofá, estante, cabideiro) sem atravessar mesas.

---

## Início Rápido

1. **Instale os hooks** (seguro, cria backups datados e é reversível com `--remove`):
   ```bash
   node tools/install-hooks.js
   ```
2. **Inicie o servidor:**
   ```bash
   node server.js          # modo ao vivo (porta 3000)
   node server.js --demo   # modo demonstração sem ler o disco
   ```
   Para testar o Claude Code ao vivo sem gastar créditos:
   ```bash
   node tools/simulate-claude.js
   ```
3. **Abra no iPad / Tablet:** acesse `http://localhost:3000/config` no PC e escaneie o QR Code (ou abra `http://<seu-pc>.local:3000/`).
4. **Inicialização automática opcional no Windows** (cria um atalho na pasta Inicializar):
   ```powershell
   powershell -ExecutionPolicy Bypass -File tools/install-startup.ps1
   ```
   *(Use `-DryRun` para simular ou `-Remove` para remover.)*

---

## Verificação

Rode as 11 suítes de verificação sem dependências:

```powershell
$checks = @('es5','config','scene','sessions','room','hook','antigravity','qoder','server','live','install')
foreach ($c in $checks) { node "tools\check-$c.js" }
```

---

## Privacidade e Segurança

- Todas as mutações de estado (`POST /state`, `POST /api/*`) são restritas a loopback (`127.0.0.1` / `::1`).
- Os leitores de disco (`lib/qoder.js`, `lib/antigravity.js`) são estritamente somente leitura (`readOnly: true` no SQLite) e nunca expõem transcrições ou segredos para o navegador.
- O script de hook responde imediatamente no stdout (`{}`) com timeout de 100 ms no `POST`, garantindo que nunca bloqueie o turno do agente.

---

## Créditos e Licença

- Distribuído sob a [Licença MIT](LICENSE).
- Base de sprites em pixel art inspirada em **pixtuoid** (MIT).
