param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9.-]+$')]
    [string]$PiHost,

    [ValidatePattern('^[a-z_][a-z0-9_-]*$')]
    [string]$PiUser = 'trushal'
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$SecretDirectory = Join-Path $ProjectRoot 'config'
$SecretPath = Join-Path $SecretDirectory 'launcher-secrets.env'
$ConfigPath = Join-Path $ProjectRoot 'logs\launcher-config.json'

function New-LauncherToken {
    $Bytes = [byte[]]::new(32)
    $Generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $Generator.GetBytes($Bytes) } finally { $Generator.Dispose() }
    return [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function Write-Utf8NoBom([string]$Path, [string]$Contents) {
    [IO.File]::WriteAllText($Path, "$Contents`n", [Text.UTF8Encoding]::new($false))
}

New-Item -ItemType Directory -Path $SecretDirectory -Force | Out-Null
if (-not (Test-Path -LiteralPath $SecretPath)) {
    $Token = New-LauncherToken
    Write-Utf8NoBom $SecretPath "PI_AGENT_TOKEN=$Token"
    Write-Host "Generated a persistent PI agent credential at $SecretPath"
} else {
    $ExistingLine = Get-Content -LiteralPath $SecretPath | Where-Object { $_ -match '^PI_AGENT_TOKEN=[A-Za-z0-9_-]{32,}$' }
    if (@($ExistingLine).Count -ne 1) { throw "Existing secret file is invalid: $SecretPath" }
    $Token = ($ExistingLine -split '=', 2)[1]
    Write-Host "Reusing the existing persistent PI agent credential."
}

try {
    $CurrentIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $AclOutput = & icacls.exe $SecretPath /inheritance:r /grant:r "${CurrentIdentity}:(F)" 2>&1
    if ($LASTEXITCODE -ne 0) { throw "icacls returned exit code $LASTEXITCODE" }
} catch {
    Write-Warning "Could not apply optional user-only DACL hardening; launcher setup will continue. $($_.Exception.Message)"
}

$TemporaryName = "disaster-pi-agent-$([Guid]::NewGuid().ToString('N')).env"
$TemporaryLocal = Join-Path ([IO.Path]::GetTempPath()) $TemporaryName
$TemporaryRemote = "/tmp/$TemporaryName"
$Uploaded = $false
try {
    Write-Utf8NoBom $TemporaryLocal "PI_AGENT_TOKEN=$Token"
    Get-Content -LiteralPath $TemporaryLocal -Raw | & ssh "${PiUser}@${PiHost}" "umask 077 && cat > $TemporaryRemote"
    if ($LASTEXITCODE -ne 0) { throw "SSH failed while transferring the one-time Pi credential" }
    $Uploaded = $true
    & ssh "${PiUser}@${PiHost}" "sudo bash /home/trushal/Disaster/scripts/install_pi_agent.sh --credential-file $TemporaryRemote"
    if ($LASTEXITCODE -ne 0) { throw "Pi systemd installation failed" }
} finally {
    Remove-Item -LiteralPath $TemporaryLocal -Force -ErrorAction SilentlyContinue
    if ($Uploaded) { & ssh "${PiUser}@${PiHost}" "rm -f -- $TemporaryRemote" | Out-Null }
}

if (Test-Path -LiteralPath $ConfigPath) {
    $Config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
} else {
    $ValidationModule = Join-Path $ProjectRoot 'backend\src\launcher\validation.js'
    $DefaultJson = & node -e "process.stdout.write(JSON.stringify(require(process.argv[1]).cloneDefaults()))" $ValidationModule
    if ($LASTEXITCODE -ne 0) { throw "Could not load launcher defaults" }
    $Config = $DefaultJson | ConvertFrom-Json
    New-Item -ItemType Directory -Path (Split-Path $ConfigPath) -Force | Out-Null
}
$Config.pi.base_url = "http://${PiHost}:8765"
$Config.sitl.distribution = 'Ubuntu-24.04'
$Config.sitl.px4_path = '/home/paltr/PX4-Autopilot'
$Config.sitl.project_path = '/mnt/c/Users/paltr/OneDrive/Dokumen/New project/Disaster'
$Config.sitl.telemetry_address = 'udpin://0.0.0.0:14550'
$Config.sitl.mission_address = 'udpin://0.0.0.0:14540'
if ($Config.network.mode -eq 'field' -and $PiHost -ne '10.10.10.2') {
    Write-Warning "The saved launcher profile is Field, so runtime Pi requests will use 10.10.10.2 instead of http://${PiHost}:8765. Select Normal in /launcher for the configured LAN address."
}
Write-Utf8NoBom $ConfigPath ($Config | ConvertTo-Json -Depth 10)

Write-Host "One-time launcher installation completed."
Write-Host "Pi agent URL: http://${PiHost}:8765"
Write-Host "Future startup requires only: .\scripts\start_launcher.ps1"
