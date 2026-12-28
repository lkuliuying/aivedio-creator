<#
.SYNOPSIS
  Read-only pre-flight verification doctor for VideoCut Studio (Electron + React 19 + Vite + Node TS Server).
  Never kills running user processes.
#>
param(
    [int]$WebPort = 5173,
    [int]$ServerPort = 3210
)

$ErrorActionPreference = "Continue"
$ok = $true

Write-Output "=== VideoCut Studio Verification Doctor (Electron + React + Node) ==="
Write-Output "Repo: $(Get-Location)"
Write-Output "Git HEAD: $(git rev-parse --short HEAD 2>$null)"

# 1. Node version check (package.json requires >= 24)
$nodeVer = (node -v 2>$null)
Write-Output "[INFO] Node version: $nodeVer (required >= 24)"

# 2. Check desktop build freshness
$desktopMain = "desktop\dist\main.mjs"
if (Test-Path $desktopMain) {
    $distTime = (Get-Item $desktopMain).LastWriteTime
    $latestSrc = Get-ChildItem -Recurse -File @("desktop", "web\src", "server", "shared") -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch '\\(dist|node_modules)\\' -and $_.Extension -in @('.ts','.tsx','.js','.mjs','.css','.html') } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($latestSrc -and $latestSrc.LastWriteTime -gt $distTime) {
        Write-Output "[STALE] Source ($($latestSrc.Name) @ $($latestSrc.LastWriteTime)) is newer than $desktopMain ($distTime). Run npm run desktop:build."
        $ok = $false
    } else {
        Write-Output "[OK] Desktop build ($desktopMain) is newer than source."
    }
} else {
    Write-Output "[WARN] Desktop build missing: $desktopMain (run npm run desktop:build)."
    $ok = $false
}

# 3. Port status (read-only)
foreach ($p in @($WebPort, $ServerPort)) {
    $c = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) {
        $pr = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
        Write-Output "[INFO] Port $p listening (PID=$($c.OwningProcess), Name=$($pr.ProcessName))"
    }
}

if ($ok) { exit 0 } else { exit 1 }
