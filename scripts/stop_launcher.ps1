$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LogDirectory = Join-Path $ProjectRoot 'logs\launcher'

foreach ($Name in @('dashboard', 'backend')) {
    $PidFile = Join-Path $LogDirectory "$Name.pid"
    if (-not (Test-Path -LiteralPath $PidFile)) { continue }
    $OwnedPid = [int](Get-Content -LiteralPath $PidFile -Raw)
    $Process = Get-Process -Id $OwnedPid -ErrorAction SilentlyContinue
    if ($Process) {
        Stop-Process -Id $OwnedPid
        Write-Host "Stopped launcher-owned $Name process (PID $OwnedPid)."
    }
    Remove-Item -LiteralPath $PidFile -Force
}
