[CmdletBinding()]
param(
  [ValidateSet('build', 'dev', 'test', 'types', 'installer')]
  [string]$Action = 'build',
  [ValidateSet('amd64', 'arm64')]
  [string]$Architecture = $(if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }),
  [string]$Version = 'dev',
  [int]$Port = 5176
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$desktop = Join-Path $PSScriptRoot '../apps/desktop'

function Invoke-Checked {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}

function Update-DesktopTypes {
  Invoke-Checked go @('tool','tygo','generate')
  Invoke-Checked go @('tool','tygo','generate','--config','tygo-workspace.yaml')
  foreach ($target in 'frontend/src/entities/session/model/generated.ts','frontend/src/entities/workspace/model/generated-workspace.ts') {
    $file = (Resolve-Path $target).Path
    $clean = [IO.File]::ReadAllLines($file) | Where-Object { $_ -notmatch '^//' } | ForEach-Object { $_ -replace ' /\*[^*]*\*/','' }
    [IO.File]::WriteAllText($file, ($clean -join [char]10) + [char]10, [Text.UTF8Encoding]::new($false))
  }
}

Push-Location $desktop
$previous = @{}
foreach ($key in 'GOOS','GOARCH','CGO_ENABLED','FRONTEND_DEVSERVER_URL') {
  $previous[$key] = [Environment]::GetEnvironmentVariable($key)
}
try {
  if ($Action -eq 'types') { Update-DesktopTypes; return }
  Invoke-Checked npm.cmd @('ci','--prefix','frontend','--no-audit','--no-fund')
  if ($Action -eq 'test') {
    Invoke-Checked npm.cmd @('--prefix','frontend','run','check:styles')
    Invoke-Checked npm.cmd @('--prefix','frontend','run','test')
  }
  Invoke-Checked npm.cmd @('--prefix','frontend','run','build')
  $env:GOOS = 'windows'
  $env:GOARCH = $Architecture
  $env:CGO_ENABLED = '0'
  $out = Join-Path (Get-Location).Path "build/windows-$Architecture"
  New-Item -ItemType Directory -Force $out | Out-Null
  $flags = @('build','-trimpath')
  if ($Action -ne 'dev') { $flags += @('-tags','production') }
  $module = 'github.com/stormhop/soviff/apps/desktop/internal/api'
  Invoke-Checked go ($flags + @('-ldflags',"-s -w -H=windowsgui -X $module.appVersion=$Version",'-o',"$out/soviff-desktop.exe",'.'))
  Invoke-Checked go ($flags + @('-ldflags',"-s -w -X main.cliVersion=$Version",'-o',"$out/soviff.exe",'./cmd/soviff'))
  if ($Action -eq 'test') {
    Invoke-Checked go @('vet','./...')
    Invoke-Checked go @('test','./...')
  }
  if ($Action -eq 'installer') {
    if ($Version -notmatch '^\d+\.\d+\.\d+([+-].+)?$') { throw 'Specify a numeric release version.' }
    Invoke-Checked makensis @("/DPRODUCT_VERSION=$Version","/DARCH=$Architecture","/DEXECUTABLE_PATH=$out\soviff-desktop.exe","/DCLI_EXECUTABLE_PATH=$out\soviff.exe","/DOUT_FILE=$out\soviff-installer.exe",'packaging\windows\installer\project.nsi')
    Compress-Archive -Path "$out\soviff-desktop.exe", "$out\soviff.exe" -DestinationPath "$out\soviff-portable.zip" -Force
  }
  if ($Action -eq 'dev') {
    $url = "http://127.0.0.1:$Port"
    $vite = Start-Process node -ArgumentList @('frontend/node_modules/vite/bin/vite.js','frontend','--host','127.0.0.1','--port',$Port,'--strictPort') -PassThru -NoNewWindow
    try {
      $ready = $false
      for ($i=0; $i -lt 100; $i++) {
        if ($vite.HasExited) { throw 'Vite could not bind to the selected port.' }
        try {
          $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -OwningProcess $vite.Id -ErrorAction Stop
          if ($listener -and (Invoke-WebRequest "$url/@vite/client" -TimeoutSec 2).StatusCode -eq 200) { $ready=$true; break }
        } catch { Start-Sleep -Milliseconds 150 }
      }
      if (-not $ready) { throw 'Vite did not become ready.' }
      $env:FRONTEND_DEVSERVER_URL = $url
      $app = Start-Process "$out\soviff-desktop.exe" -PassThru
      $app.WaitForExit()
      if ($app.ExitCode -ne 0) { throw "Soviff exited with $($app.ExitCode)" }
    } finally { if (-not $vite.HasExited) { $vite.Kill() } }
  }
} finally {
  foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key]) }
  Pop-Location
}
