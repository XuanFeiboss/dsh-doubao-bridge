# 带 CDP 调试端口启动豆包（Windows）。
#
# 豆包已在运行时 Chromium 单例会忽略新参数；本脚本不会杀进程，只提示你完全退出。
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\launch-doubao-debug.ps1 -Port 9333

param(
  [int]$Port = 9333,
  [string]$Exe = ''
)

$ErrorActionPreference = 'Stop'

function Find-DoubaoExe {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'Doubao\Application\Doubao.exe'),
    (Join-Path $env:LOCALAPPDATA 'DoubaoWork\Application\DoubaoWork.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Doubao\Doubao.exe'),
    (Join-Path $env:ProgramFiles 'Doubao\Doubao.exe')
  )
  foreach ($path in $candidates) {
    if (Test-Path -LiteralPath $path) { return $path }
  }
  $appDir = Join-Path $env:LOCALAPPDATA 'Doubao\Application'
  if (Test-Path -LiteralPath $appDir) {
    $versions = Get-ChildItem -LiteralPath $appDir -Directory | Sort-Object Name -Descending
    foreach ($version in $versions) {
      $path = Join-Path $version.FullName 'Doubao.exe'
      if (Test-Path -LiteralPath $path) { return $path }
    }
  }
  return ''
}

if ($Exe -eq '') { $Exe = Find-DoubaoExe }
if ($Exe -eq '' -or -not (Test-Path -LiteralPath $Exe)) {
  Write-Host '没有找到 Doubao.exe，请用 -Exe 指定完整路径。' -ForegroundColor Red
  exit 1
}

$running = Get-Process -Name 'Doubao', 'DoubaoWork' -ErrorAction SilentlyContinue
if ($null -ne $running) {
  Write-Host '豆包已经在运行。请先完全退出豆包（任务栏和托盘），再运行本脚本。' -ForegroundColor Yellow
  $running | Select-Object Id, ProcessName | Format-Table
  exit 2
}

Write-Host "启动：$Exe"
Write-Host "调试端口：$Port"
Start-Process -FilePath $Exe -ArgumentList "--remote-debugging-port=$Port", '--remote-allow-origins=*'

for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 750
  try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 1
    Write-Host '调试端口已就绪：' -ForegroundColor Green
    $version | ConvertTo-Json -Depth 4
    Write-Host "回到 DSH，点“豆包”面板的连接；或调用 doubao_attach。" -ForegroundColor Green
    exit 0
  } catch { }
}

Write-Host '30 秒内没有等到调试端口。豆包可能禁用了 DevTools，或启动参数被安全策略拦截。' -ForegroundColor Red
exit 3
