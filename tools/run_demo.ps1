# Archa on the demo laptop: pre-flight check, then the app server offline from the tile cache, restarted if it ever
# exits, and the browser on the map.
#   powershell -ExecutionPolicy Bypass -File tools\run_demo.ps1                      # cache in D:\Hackathon\UzSpace\tile_cache
#   powershell -ExecutionPolicy Bypass -File tools\run_demo.ps1 -Cache E:\tile_cache -NoBrowser
# Ctrl+C stops the watchdog and the server.
param(
    [string]$Cache = "D:\Hackathon\UzSpace\tile_cache",
    [int]$Port = 8010,
    [switch]$NoBrowser,
    [switch]$Online   # let the server fetch missing tiles from Earth Engine (needs an account); default: offline
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Url = "http://127.0.0.1:$Port/"
$LogDir = Join-Path $Root "logs"
New-Item -ItemType Directory -Force $LogDir | Out-Null

function Say($text, $ok) {
    $mark = if ($ok) { "ok  " } else { "FIX " }
    Write-Host ("  {0} {1}" -f $mark, $text) -ForegroundColor $(if ($ok) { "Green" } else { "Yellow" })
}

Write-Host "Archa pre-flight" -ForegroundColor Cyan
$py = (Get-Command python -ErrorAction SilentlyContinue)
Say "python: $($py.Source)" ($null -ne $py)
Say "web app built (web\dist\index.html)" (Test-Path "web\dist\index.html")
$stamp = "web\dist\build.json"
if (Test-Path $stamp) { $b = Get-Content $stamp -Raw | ConvertFrom-Json; $when = ([datetime]::Parse($b.built_at, $null, [Globalization.DateTimeStyles]::RoundtripKind)).ToLocalTime().ToString("yyyy-MM-dd HH:mm"); Say "build $($b.commit), $when (local time)" $true } else { Say "build stamp missing (rebuild: cd web; npm run build)" $false }
foreach ($f in "results\loss_patches.geojson", "results\stats.json", "results\validation.json", "results\patch_details.json", "web\dist\tour.json") {
    Say $f (Test-Path $f)
}
$tiles = 0
if (Test-Path $Cache) { $tiles = (Get-ChildItem -Recurse -File -Filter *.png $Cache | Measure-Object).Count }
Say "tile cache $Cache : $tiles tiles" ($tiles -gt 10000)
# the tour's views in the cache: the plan of tools\warm_tiles.py, counted without fetching anything
$env:ARCHA_TILE_CACHE = $Cache
$plan = & python tools\warm_tiles.py --plan 2>$null | Select-String "already cached"
if ($plan) { Say ($plan.ToString().Trim() -replace '^\S+\s', '') ($plan.ToString() -match 'to fetch: 0\b') }

$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) { Write-Host "Port $Port is already in use (pid $($busy.OwningProcess)): stop that server first." -ForegroundColor Red; exit 1 }

$serverArgs = @("-m", "server")
if (-not $Online) { $serverArgs += "--offline" }
$env:ARCHA_PORT = "$Port"
$browserOpened = $false
Write-Host "Starting the server on $Url (restarts if it exits; Ctrl+C to stop)" -ForegroundColor Cyan
try {
    while ($true) {
        $log = Join-Path $LogDir ("server_{0}.log" -f (Get-Date -Format "yyyyMMdd_HHmmss"))
        $p = Start-Process -FilePath python -ArgumentList $serverArgs -WorkingDirectory $Root -PassThru -NoNewWindow `
            -RedirectStandardOutput $log -RedirectStandardError "$log.err"
        $null = $p.Handle  # keeps the process handle, so ExitCode is known after it ends
        $up = $false
        for ($i = 0; $i -lt 60 -and -not $p.HasExited; $i++) {
            try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 $Url).StatusCode -eq 200) { $up = $true; break } } catch { }
            Start-Sleep -Milliseconds 500
        }
        if ($up) {
            Write-Host ("  server up (pid {0}), log {1}" -f $p.Id, $log) -ForegroundColor Green
            if (-not $NoBrowser -and -not $browserOpened) { Start-Process "${Url}#/map"; $browserOpened = $true }
        }
        $p.WaitForExit()
        Write-Host ("  server exited (code {0}) at {1}; restarting in 2 s" -f $p.ExitCode, (Get-Date -Format "HH:mm:ss")) -ForegroundColor Yellow
        Start-Sleep -Seconds 2
    }
}
finally {
    if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force }
}
