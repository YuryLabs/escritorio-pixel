param(
  [switch]$Remove,
  [switch]$DryRun
)

$startupDir = [Environment]::GetFolderPath('Startup')
if (-not $startupDir -and $env:APPDATA) {
  $startupDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
}
if (-not $startupDir) {
  $startupDir = Join-Path ([System.IO.Path]::GetTempPath()) 'Startup'
}
$shortcutPath = Join-Path $startupDir 'Escritorio Pixel.lnk'
$startScript = Join-Path $PSScriptRoot 'start-server.ps1'
$projectRoot = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path $startScript)) {
  Write-Error "Script de inicializacao nao encontrado: $startScript"
  exit 1
}

if ($Remove) {
  if (Test-Path $shortcutPath -ErrorAction SilentlyContinue) {
    if ($DryRun) {
      Write-Output "[DryRun] Removeria atalho: $shortcutPath"
    } else {
      Remove-Item $shortcutPath -Force
      Write-Output "Atalho removido: $shortcutPath"
    }
  } else {
    Write-Output "Nenhum atalho encontrado em: $shortcutPath"
  }
  exit 0
}

$argsText = "-WindowStyle Hidden -ExecutionPolicy Bypass -File `"$startScript`""

if ($DryRun) {
  Write-Output "[DryRun] Criaria atalho: $shortcutPath -> powershell.exe $argsText"
  exit 0
}

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($shortcutPath)
$sc.TargetPath = 'powershell.exe'
$sc.Arguments = $argsText
$sc.WorkingDirectory = $projectRoot
$sc.WindowStyle = 7
$sc.Description = 'Escritorio Pixel Server'
$sc.Save()

Write-Output "Atalho criado: $shortcutPath"
Write-Output 'O servidor na porta 3000 subira automaticamente ao fazer login no Windows.'
