**Português (BR)** | [English](SECURITY.en.md)

# Política de segurança

Escritório Pixel é um painel **local**. Ele mostra o estado das sessões de agentes de código que
rodam na sua própria máquina para uma tela sua, na sua própria rede. É essa única restrição de
projeto que desenha o modelo abaixo.

## O que o processo realmente faz

- Escuta em `0.0.0.0:3000` para um tablet na LAN conseguir chegar, e serve uma página que abre um
  único WebSocket em `/ws`.
- Lê estado de agente no disco: o banco SQLite do Qoder aberto com `readOnly: true`, e os
  `annotations/*.pbtxt` do Antigravity mais os arquivos de tarefa. Não existe caminho de escrita
  para nenhum dos dois.
- Aceita `POST /state` do próprio script de hook e `POST /api/*` do painel `/config`.
- Nunca fala com host externo: telemetria não, checagem de atualização não, CDN não, asset remoto
  não. O único par de rede da página é a máquina onde o servidor roda.

## Controle de acesso

| Superfície | Quem pode usar |
| :--- | :--- |
| `GET /`, `GET /config`, assets estáticos, snapshot em `/ws` | qualquer host da LAN (é esse o objetivo do produto) |
| `POST /state` | só loopback (`127.0.0.0/8`, `::1`, `::ffff:127.x`) — `tools/check-server.js` assere que endereço de LAN leva `403` (o caso é pulado em máquina sem adaptador local) |
| `POST /api/*` (tema, vista, idioma, limpeza, escrita do status de hook) | só loopback |

O corpo das rotas de mutação é limitado a 8 192 bytes, o mesmo teto que o script de hook impõe do
próprio lado.

## Exposição de dados

O snapshot mandado ao navegador carrega, por mesa: um número inteiro de mesa, uma etiqueta de
agente, um rótulo curto de exibição (título do chat ou nome da pasta), um estado do enum, a
contagem de tokens e a contagem de ajuda (`sub`, `sup`). **Prompt, transcrição, argumento de
ferramenta, conteúdo de arquivo e segredo nunca são serializados para o cliente.** O payload é
limitado — o arquivo de estado persistido guarda no máximo `STATE_MAX` (18) mesas, o leitor do
Antigravity corta título em `TITLE_MAX` (120) caracteres e o identificador de hook em 64. O estado
do lado do servidor fica em `config/room.json` e `config/settings.json`, os dois no gitignore.

O script de hook responde `{}` no stdout na hora e faz o `POST` com timeout de 100 ms, sempre
saindo com código `0`. Um painel quebrado ou bloqueado por firewall não consegue travar nem
corromper o turno de um agente.

## Instalação dos hooks

`tools/install-hooks.js` mescla as entradas dele em `~/.qoder/settings.json` e
`~/.gemini/config/hooks.json` **por marcador**, grava backup datado antes, e é reversível com
`--remove`. Ele nunca toca o banco do Qoder e nunca escreve em mais lugar nenhum dentro de
`~/.gemini`. Ele se recusa a rodar sem aprovação humana explícita, e `tools/check-install.js` roda
a mescla inteira contra cópias em `os.tmpdir()`.

## Modelo de ameaça — contra o que este projeto *não* protege

1. **Quem estiver na sua LAN e rotear até a porta 3000 lê os títulos dos seus chats.** Rótulos e
   estados ficam visíveis sem autenticação. Não exponha essa porta fora de uma rede confiável, não
   faça port-forward dela, não coloque atrás de proxy reverso público. Se a rede é compartilhada,
   deixe o tablet na mesma máquina (`localhost`) ou desligue o servidor.
2. **Um processo local pode publicar estado falso.** A trava de loopback restringe *quem*, não
   *o quê*; qualquer programa já rodando com o seu usuário mexe no chão da sala. Isso é aceitável
   porque a única consequência é cosmética, e a alternativa — um token que o hook teria que carregar
   — significaria guardar um segredo num arquivo de configuração.
3. **O painel confia nos próprios arquivos de configuração.** `config/settings.json` só é escrito
   por requisição de loopback e fica no gitignore; proteja-o como qualquer arquivo local.
4. **O cliente iPad 2 é velho.** Safari 9 não tem TLS moderno, então o link na LAN é HTTP puro por
   projeto. Conteúdo confidencial não passa por esse link (veja "Exposição de dados"); qualquer
   outra coisa não deveria aparecer nessa tela.

Se você precisa da sala numa rede não confiável, faça o túnel você mesmo (interface SSH ou
WireGuard, por exemplo) em vez de adicionar camada de autenticação aqui — autenticação empurraria
uma credencial para um tablet de 2011 que não consegue guardar uma com segurança.

## Reportando uma vulnerabilidade

Abra um *private security advisory* no repositório (`YuryLabs/escritorio-pixel` → Security →
Report a vulnerability) em vez de uma issue pública. Inclua o commit ou a tag do release, o SO e a
versão do Node, e a menor reprodução possível. Este é um projeto pessoal, sem SLA formal; dá para
esperar uma resposta dentro de uma semana.

## Versões suportadas

| Versão | Suportada |
| :--- | :--- |
| `main` | sim |
| release taggeada mais recente | sim |
| tags anteriores | melhor esforço |
