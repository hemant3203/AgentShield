<#
.SYNOPSIS
    Start AgentShield and prepare a clean state for a live demo.

.DESCRIPTION
    One command for presentation day (manager review, hackathon judging):
      1. makes sure Docker Desktop is running (starts it if needed)
      2. builds and starts the stack with docker compose
      3. waits until the gateway reports healthy
      4. resets the demo state (empty audit log, fresh demo agents)
      5. runs the red-team suite once so the "Red-team & evals" screen has
         real numbers before anyone asks
      6. opens the Live demo screen in the default browser

    Run it from anywhere:
        powershell -ExecutionPolicy Bypass -File scripts\demo.ps1

    Options:
        -SkipBuild   reuse the existing images (faster when nothing changed)
        -NoReset     keep the current data instead of starting clean
        -NoBrowser   do not open the browser

    Ports come from .env (defaults: dashboard 8780, gateway 8700).
#>
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$NoReset,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

function Write-Step([string]$Message) {
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Get-EnvPort([string]$Name, [int]$Default) {
    # Read a port override from .env if present, so the script matches compose.
    $envFile = Join-Path $repoRoot '.env'
    if (Test-Path $envFile) {
        $line = Select-String -Path $envFile -Pattern "^\s*$Name\s*=\s*(\d+)" | Select-Object -First 1
        if ($line) { return [int]$line.Matches[0].Groups[1].Value }
    }
    return $Default
}

function Test-DockerEngine {
    docker info *> $null
    return ($LASTEXITCODE -eq 0)
}

$backendPort = Get-EnvPort 'BACKEND_HOST_PORT' 8700
$frontendPort = Get-EnvPort 'FRONTEND_HOST_PORT' 8780
$api = "http://localhost:$backendPort/v1"
$dashboard = "http://localhost:$frontendPort"

# The admin token is optional in dev; send it only if .env sets one.
$headers = @{}
$envFile = Join-Path $repoRoot '.env'
if (Test-Path $envFile) {
    $tokenLine = Select-String -Path $envFile -Pattern '^\s*AGENTSHIELD_ADMIN_TOKEN\s*=\s*(\S+)' | Select-Object -First 1
    if ($tokenLine) { $headers['X-Admin-Token'] = $tokenLine.Matches[0].Groups[1].Value }
}

# ---- 1. Docker ---------------------------------------------------------------
Write-Step 'Checking Docker'
if (-not (Test-DockerEngine)) {
    $dockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (-not (Test-Path $dockerDesktop)) {
        throw 'Docker Desktop is not running and was not found. Start Docker and try again.'
    }
    Write-Host '    Docker Desktop is not running, starting it...'
    Start-Process $dockerDesktop
    $deadline = (Get-Date).AddMinutes(3)
    while (-not (Test-DockerEngine)) {
        if ((Get-Date) -gt $deadline) { throw 'Docker engine did not start within 3 minutes.' }
        Start-Sleep -Seconds 3
    }
}
Write-Host '    Docker engine is ready.'

# ---- 2. Start the stack --------------------------------------------------------
Push-Location $repoRoot
try {
    if ($SkipBuild) {
        Write-Step 'Starting containers (no rebuild)'
        docker compose up -d
    } else {
        Write-Step 'Building and starting containers (first build takes a few minutes)'
        docker compose up --build -d
    }
    if ($LASTEXITCODE -ne 0) { throw 'docker compose failed; run "docker compose logs" for details.' }
} finally {
    Pop-Location
}

# ---- 3. Wait for health ----------------------------------------------------------
Write-Step "Waiting for the gateway on port $backendPort"
$deadline = (Get-Date).AddMinutes(2)
while ($true) {
    try {
        $health = Invoke-RestMethod "$api/health" -TimeoutSec 3
        if ($health.status -eq 'healthy') { break }
    } catch {
        # not up yet; keep waiting
    }
    if ((Get-Date) -gt $deadline) { throw 'Gateway did not become healthy; check "docker compose logs backend".' }
    Start-Sleep -Seconds 2
}
Write-Host "    Gateway healthy (version $($health.version), mode $($health.mode), environment $($health.environment))."
if ($health.environment -notin @('dev', 'test')) {
    Write-Warning 'The live demo endpoints exist only when AGENTSHIELD_ENVIRONMENT is dev or test.'
}

# ---- 4. Clean demo state -----------------------------------------------------------
if (-not $NoReset) {
    Write-Step 'Resetting demo state'
    $reset = Invoke-RestMethod -Method Post "$api/demo/reset" -Headers $headers -ContentType 'application/json' -Body '{}'
    Write-Host "    Clean state with $($reset.agents) demo agents."
}

# ---- 5. Red-team numbers -------------------------------------------------------------
Write-Step 'Running the red-team suite (about 20 seconds)'
$report = Invoke-RestMethod -Method Post "$api/redteam/run" -Headers $headers -TimeoutSec 300
$report.configurations | Format-Table name, asr, held, utility, fpr, p95_ms -AutoSize | Out-String | Write-Host

# ---- 6. Open the dashboard -------------------------------------------------------------
Write-Step 'Ready'
Write-Host "    Live demo:  $dashboard/demo"
Write-Host "    Dashboard:  $dashboard"
Write-Host "    API docs:   http://localhost:$backendPort/docs"
Write-Host '    Presenter guide: docs/demo-script.md'
if (-not $NoBrowser) {
    Start-Process "$dashboard/demo"
}
