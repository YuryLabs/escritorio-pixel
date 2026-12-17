# Status do Projeto — Escritório Pixel

**Última atualização:** 2026-12-17
**Endereços:**
- iPad / rede local (recomendado): `http://<seu-pc>.local:3000/`
- Painel de configurações no PC: `http://localhost:3000/config`

---

## 1. O que já está pronto

- **Estúdio 4×3 (12 mesas em 2 ilhas):** móveis, porta de entrada, café, bebedouro, lounge, estante, impressora, relógio de parede real (`wallClock`), brilho do monitor por agente, pilha de tokens com animação (`tokenPop`) e suporte a múltiplos subagentes (`sub`) e supervisores (`sup`) por mesa (`public/js/scene.js`, `public/office-art.json`).
- **7 vistas panorâmicas na janela (`public/js/view.js`):** `niteroi` (Niterói / Baía de Guanabara), `tokyo` (Tóquio / Monte Fuji + Tokyo Tower/Skytree + trem-bala), `paris` (Paris / Torre Eiffel + Arco do Triunfo + Notre-Dame + Sacré-Cœur + Sena), `nyc` (Nova York / Estátua da Liberdade + Manhattan + Ponte do Brooklyn), `cairo` (Egito / Pirâmides de Gizé + Esfinge + Oásis + Rio Nilo), `space` (espaço sideral) e `none` (parede fechada), todas respeitando as 4 fases do dia (`night`, `dawn`, `day`, `dusk`).
- **Agentes suportados:** **Qoder** (SQLite read-only + `viewedAt` + 10 eventos), **Antigravity** (`annotations/*.pbtxt` + tarefas abertas + 4 eventos) e **Claude Code** (9 eventos + simulador gratuito `tools/simulate-claude.js`).
- **Painel `/config` (`public/config.html`) e iPad 2 (`public/js/office.js`):** QR Code SVG, 5 temas (`tokyo-night`, `midnight`, `nord`, `amber-dark`, `light`), troca dinâmica de idioma (`pt-BR`, `en`, `es`) nos controles, balões, labels de demo/placeholder e avisos de conexão, sons no iPad (`off`, `urgent`, `all`) e reconexão automática (`ping`/`pong` + `bootId`/`assets`).
- **Passeio com sentido (`WANDER_SPOTS`):** ao ficar ocioso, o boneco caminha por `route()` (sem atravessar mesas) até café, bebedouro, janela, sofá, estante, cabideiro ou corredor central, virando para o ponto durante a pausa.
- **Expiração inteligente:** `attention` apaga ao visualizar o chat ou após 5 min (`ATTENTION_TTL_MS`); `error` apaga ao visualizar o chat ou após 10 min (`ERROR_TTL_MS`).
- **Verificação:** os 11 scripts `tools/check-{es5,config,scene,sessions,room,hook,antigravity,qoder,server,live,install}.js` passam com `TOTAL_FAILED=0`.

---

## 2. Backlog

1. **Mascotes configuráveis** (sprites em `referencias/pixtuoid`).
2. **Favicon / `apple-touch-icon`** próprio do Escritório Pixel.
3. **Vitrine GitHub** (`docs/preview.png`, `README.md` bilíngue e instalador de inicialização automática no Windows).
4. **Teste final no iPad 2 físico** com o pacote completo.
