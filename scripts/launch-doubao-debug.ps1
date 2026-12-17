# 带 CDP 调试端口启动豆包（Windows）。
#
# 探测顺序：-Exe 参数 → 正在运行的豆包进程路径 → 注册表 HKCU\Software\Doubao → 常见安装目录。
# 豆包已在运行且没开调试端口时，默认会先关闭旧进程再重启（-Restart 默认开启，可用 -NoRestart 关闭）。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\launch-doubao-debug.ps1 -Port 9333
#   powershell -ExecutionPolicy Bypass -File .\launch-doubao-debug.ps1 -Port 9333 -Exe "D:\...\Doubao.exe"
#   powershell -ExecutionPolicy Bypass -File .\launch-doubao-debug.ps1 -NoRestart

param(
  [int]$Port = 9333,
  [string]$Exe = '',
  [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'

function Test-CdpPort([int]$p) {
  try {
    $null = Invoke-RestMethod -Uri "http://127.0.0.1:$p/json/version" -TimeoutSec 1
    return $true
  } catch { return $false }
}

function Find-DoubaoExe([string]$Override) {
  if ($Override -ne '' -and (Test-Path -LiteralPath $Override)) { return $Override }

  $running = Get-Process -Name 'Doubao', 'DoubaoWork' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and (Test-Path -LiteralPath $_.Path) } | Select-Object -First 1
  if ($null -ne $running) { return $running.Path }

  try {
    $installDir = (Get-ItemProperty -Path 'HKCU:\Software\Doubao' -Name 'InstallDir' -ErrorAction Stop).InstallDir
    $exeName = (Get-ItemProperty -Path 'HKCU:\Software\Doubao' -Name 'ExeFileName' -ErrorAction SilentlyContinue).ExeFileName
    if (-not $exeName) { $exeName = 'Doubao.exe' }
    $candidates = @(
      (Join-Path $installDir $exeName),
      (Join-Path (Join-Path $installDir 'app') $exeName),
      (Join-Path (Join-Path $installDir 'Application') $exeName)
    )
    $appDir = Join-Path $installDir 'app'
    if (Test-Path -LiteralPath $appDir) {
      Get-ChildItem -LiteralPath $appDir -Directory | Sort-Object Name -Descending | ForEach-Object {
        $candidates += (Join-Path $_.FullName $exeName)
      }
    }
    foreach ($path in $candidates) {
      if (Test-Path -LiteralPath $path) { return $path }
    }
  } catch { }

  $common = @(
    (Join-Path $env:LOCALAPPDATA 'Doubao\Application\Doubao.exe'),
    (Join-Path $env:LOCALAPPDATA 'DoubaoWork\Application\DoubaoWork.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Doubao\Doubao.exe'),
    (Join-Path $env:ProgramFiles 'Doubao\Doubao.exe')
  )
  foreach ($path in $common) {
    if (Test-Path -LiteralPath $path) { return $path }
  }
  return ''
}

if (Test-CdpPort $Port) {
  Write-Host "调试端口 $Port 已经就绪，无需启动。" -ForegroundColor Green
  exit 0
}

if ($Exe -eq '') { $Exe = Find-DoubaoExe '' }
if ($Exe -eq '' -or -not (Test-Path -LiteralPath $Exe)) {
  Write-Host '没有找到 Doubao.exe，请用 -Exe 指定完整路径。' -ForegroundColor Red
  exit 1
}

$running = @(Get-Process -Name 'Doubao', 'DoubaoWork' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  if ($NoRestart) {
    Write-Host '豆包已经在运行。请先完全退出豆包（任务栏和托盘），或去掉 -NoRestart 让脚本自动重启。' -ForegroundColor Yellow
    $running | Select-Object Id, ProcessName, Path | Format-Table
    exit 2
  }
  Write-Host "关闭运行中的豆包进程（$($running.Count) 个）..." -ForegroundColor Yellow
  $running | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch { } }
  Start-Sleep -Milliseconds 1500
  Get-Process -Name 'Doubao', 'DoubaoWork' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  for ($i = 0; $i -lt 20; $i++) {
    if (@(Get-Process -Name 'Doubao', 'DoubaoWork' -ErrorAction SilentlyContinue).Count -eq 0) { break }
    Start-Sleep -Milliseconds 300
  }
}

Write-Host "启动：$Exe"
Write-Host "调试端口：$Port"
Start-Process -FilePath $Exe -ArgumentList "--remote-debugging-port=$Port", '--remote-allow-origins=*'

for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 500
  if (Test-CdpPort $Port) {
    Write-Host '调试端口已就绪：' -ForegroundColor Green
    (Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2) | ConvertTo-Json -Depth 4
    Write-Host "回到 DSH，调用 doubao_attach 或 doubao_launch 连接。" -ForegroundColor Green
    exit 0
  }
}

Write-Host '30 秒内没有等到调试端口。豆包可能禁用了 DevTools，或启动参数被安全策略拦截。' -ForegroundColor Red
exit 3