# Sobe o servidor do Escritório Pixel sem janela, para o atalho da pasta
# "Inicializar" do Windows. Se já houver um servidor na porta 3000, não faz nada.

$raiz = Split-Path -Parent $PSScriptRoot
$pastaLog = Join-Path $env:LOCALAPPDATA 'Temp'

if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { exit }

$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { exit }

Start-Process -FilePath $node -ArgumentList 'server.js' -WorkingDirectory $raiz `
  -RedirectStandardOutput (Join-Path $pastaLog 'escritorio-pixel.log') `
  -RedirectStandardError (Join-Path $pastaLog 'escritorio-pixel-erro.log') `
  -WindowStyle Hidden
