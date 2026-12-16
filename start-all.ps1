# 一鍵啟動：地圖後端(8080)、AI 服務(8000)、網站(8765)。需要 PostgreSQL 已在執行。
param([int]$WebPort = 8765, [switch]$Rebuild)
$ErrorActionPreference = 'Stop'
$db = $PSScriptRoot
# 前端 App 放在本儲存庫的 worksafe-app 資料夾；舊的做法是放在儲存庫旁邊，兩種都支援
$app = Join-Path $db 'worksafe-app'
if (-not (Test-Path (Join-Path $app 'package.json'))) { $app = Join-Path (Split-Path $db) 'worksafe-app' }
$python = Join-Path $db 'ai-service\.venv\Scripts\python.exe'
$map = Join-Path $db 'backend\build\Release\employer_radar_api.exe'
$envFile = Join-Path $db 'ai-service\.env'
foreach ($p in $python, $map, $envFile, $app) { if (-not (Test-Path $p)) { throw "找不到 $p" } }

function Test-Port($port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }

$config = @{}
Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { $config[$Matches[1]] = $Matches[2].Trim() }

if (Test-Port 8080) { Write-Host '地圖後端已在執行 (8080)' } else {
    $env:PGPASSWORD = $config['DB_PASSWORD']; $env:PGDATABASE = $config['DB_NAME']
    $env:PATH = "C:\Program Files\PostgreSQL\18\bin;$env:PATH"
    Start-Process $map -WorkingDirectory (Join-Path $db 'backend') -WindowStyle Minimized
}
if (Test-Port 8000) { Write-Host 'AI 服務已在執行 (8000)' } else {
    $env:ALLOWED_ORIGINS = "http://127.0.0.1:$WebPort,http://localhost:$WebPort,http://localhost:8081"
    Start-Process $python -ArgumentList '-m uvicorn main:app --host 127.0.0.1 --port 8000' -WorkingDirectory (Join-Path $db 'ai-service') -WindowStyle Minimized
}
if ($Rebuild -or -not (Test-Path (Join-Path $app 'dist\index.html'))) {
    Push-Location $app; npm run build:web; Pop-Location
}
if (Test-Port $WebPort) { Write-Host "port $WebPort 已被占用；若是舊版網站請先關閉，或用 -WebPort 8766" } else {
    $env:WORKSAFE_PORT = "$WebPort"
    Start-Process node -ArgumentList 'scripts/serve-integrated.mjs' -WorkingDirectory $app -WindowStyle Minimized
}
Start-Sleep -Seconds 3
Start-Process "http://127.0.0.1:$WebPort/"
