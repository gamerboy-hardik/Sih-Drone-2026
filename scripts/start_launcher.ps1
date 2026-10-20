param([int]$BackendPort = 3000, [int]$DashboardPort = 3001)

$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LogDirectory = Join-Path $ProjectRoot 'logs\launcher'
$SecretPath = Join-Path $ProjectRoot 'config\launcher-secrets.env'
if (-not (Test-Path -LiteralPath $SecretPath)) {
    Write-Warning "Pi credential is not installed. Laptop presentation mode remains available; Pi-controlled profiles will be disabled."
} else {
    Write-Host "Launcher credential file found; the backend will load it server-side (token value is never printed)."
}
New-Item -ItemType Directory -Path $LogDirectory -Force | Out-Null

foreach ($Port in @($BackendPort, $DashboardPort)) {
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
        throw "Port $Port is already in use. Stop the existing service or choose another port."
    }
}

if (-not $env:DATABASE_URL) { $env:DATABASE_URL = 'postgresql://disaster:local-development-only@localhost:55432/disaster' }
if (-not $env:HOST) { $env:HOST = '0.0.0.0' }
$env:PORT = "$BackendPort"
if (-not $env:NEXT_PUBLIC_API_BASE_URL) { $env:NEXT_PUBLIC_API_BASE_URL = "http://127.0.0.1:$BackendPort/api" }

$Backend = Start-Process -FilePath 'node' -ArgumentList 'backend/src/server.js' -WorkingDirectory $ProjectRoot `
    -RedirectStandardOutput (Join-Path $LogDirectory 'backend.stdout.log') `
    -RedirectStandardError (Join-Path $LogDirectory 'backend.stderr.log') -WindowStyle Hidden -PassThru
$Backend.Id | Set-Content (Join-Path $LogDirectory 'backend.pid')

$DashboardArgs = @('node_modules/next/dist/bin/next', 'dev', '-p', "$DashboardPort")
$Dashboard = Start-Process -FilePath 'node' -ArgumentList $DashboardArgs -WorkingDirectory (Join-Path $ProjectRoot 'dashboard') `
    -RedirectStandardOutput (Join-Path $LogDirectory 'dashboard.stdout.log') `
    -RedirectStandardError (Join-Path $LogDirectory 'dashboard.stderr.log') -WindowStyle Hidden -PassThru
$Dashboard.Id | Set-Content (Join-Path $LogDirectory 'dashboard.pid')

Write-Host "Launcher control plane starting: http://127.0.0.1:$DashboardPort/launcher"
Write-Host "Backend PID $($Backend.Id); dashboard PID $($Dashboard.Id)"
Write-Host "Logs: $LogDirectory"
