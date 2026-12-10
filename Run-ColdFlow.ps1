# ==============================================================================
# ColdFlow - Unified 3D Digital Twin Master Launcher & Supervisor
# ==============================================================================
$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  COLDFLOW: SMART COLD-CHAIN WAREHOUSE 3D DIGITAL TWIN   " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Check Root Directory
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptDir

# 2. Load .env variables safely
$envFile = Join-Path $scriptDir ".env"
if (Test-Path $envFile) {
    Get-Content $envFile | Where-Object { $_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$' } | ForEach-Object {
        $varName = $matches[1]
        $varVal = $matches[2].Trim().Trim('"').Trim("'")
        if (-not [System.Environment]::GetEnvironmentVariable($varName)) {
            [System.Environment]::SetEnvironmentVariable($varName, $varVal)
        }
    }
}

if (-not $env:COLDFLOW_DB_PASSWORD) {
    Write-Warning "COLDFLOW_DB_PASSWORD is not configured in environment or .env file. Running in local fallback mode unless configured."
}

[System.Environment]::SetEnvironmentVariable("COLDFLOW_ALLOW_LOOPBACK_SHUTDOWN", "true")
$port = if ($env:COLDFLOW_SERVER_PORT) { $env:COLDFLOW_SERVER_PORT } else { "8080" }
$bindHost = if ($env:COLDFLOW_SERVER_HOST) { $env:COLDFLOW_SERVER_HOST } else { "127.0.0.1" }
$browseHost = if ($bindHost -eq "0.0.0.0") { "127.0.0.1" } else { $bindHost }

Write-Host "[1/5] Configuration verified (Target: http://${browseHost}:${port})" -ForegroundColor Green

# 3. Compile Java Sources
Write-Host "[2/5] Compiling ColdFlow Java Core & Unified Server..." -ForegroundColor Yellow
$buildDir = Join-Path $env:TEMP "coldflow-build-run"
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir | Out-Null }
New-Item -ItemType Directory -Force $buildDir | Out-Null

$classpath = "Java\lib\postgresql-42.7.14.jar;Java\lib\gson-2.10.1.jar"
$javaSources = Get-ChildItem "Java\src" -Recurse -Filter *.java | ForEach-Object FullName

$javacCommand = Get-Command javac -ErrorAction SilentlyContinue
if (-not $javacCommand -and (Test-Path "C:\Program Files\Microsoft\jdk-21.0.12.101-hotspot\bin\javac.exe")) {
    $javacCommand = Get-Command "C:\Program Files\Microsoft\jdk-21.0.12.101-hotspot\bin\javac.exe"
}
if (-not $javacCommand) {
    Write-Error "JDK 21 javac not found in PATH."
    exit 1
}

$javacVersionOutput = & $javacCommand.Source -version 2>&1
$javacMajor = [regex]::Match(($javacVersionOutput -join " "), "(\d+)").Groups[1].Value
if ([int]$javacMajor -lt 21) {
    Write-Error "Java 21 or newer is required. javac resolved to: $($javacCommand.Source)"
    exit 1
}

$javaHome = Split-Path -Parent (Split-Path -Parent $javacCommand.Source)
$javaExe = Join-Path $javaHome "bin\java.exe"

& $javacCommand.Source -cp $classpath -d $buildDir $javaSources
if ($LASTEXITCODE -ne 0) {
    Write-Error "Java compilation failed."
    exit 1
}
Write-Host "      Compilation successful." -ForegroundColor Green

# 4. Start ColdFlow Backend Process
Write-Host "[3/5] Starting ColdFlow Unified Backend Server..." -ForegroundColor Yellow
$javaProc = Start-Process -FilePath $javaExe `
    -ArgumentList "-cp `"$buildDir;$classpath`" coldflow.Main" `
    -PassThru -NoNewWindow

Write-Host "      ColdFlow Java process started (PID: $($javaProc.Id))." -ForegroundColor Green

# 5. Await Server Health Check
Write-Host "[4/5] Awaiting Server Readiness on http://${browseHost}:${port}/api/health..." -ForegroundColor Yellow
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $resp = Invoke-RestMethod -Uri "http://${browseHost}:${port}/api/health" -Method Get -TimeoutSec 2 -ErrorAction SilentlyContinue
        if ($resp -and $resp.status -eq "ONLINE") {
            $ready = $true
            break
        }
    } catch {}
}

if (-not $ready) {
    Write-Error "ColdFlow server failed to start within timeout."
    Stop-Process -Id $javaProc.Id -Force -ErrorAction SilentlyContinue
    exit 1
}
Write-Host "      Server is ONLINE (DB Connected=$($resp.databaseConnected), C++=$($resp.cppEngineMode))." -ForegroundColor Green

# 6. Locate Microsoft Edge for Native App Mode
Write-Host "[5/5] Launching 3D Digital Twin in Native Application Mode..." -ForegroundColor Yellow
$edgePaths = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
)
$edgePath = $edgePaths | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($edgePath) {
    Write-Host "      Launching borderless desktop window via Edge App Mode..." -ForegroundColor Green
    $edgeProfileDir = Join-Path $env:TEMP ("coldflow-edge-" + [guid]::NewGuid().ToString("N"))
    $edgeProc = Start-Process -FilePath $edgePath `
        -ArgumentList "--user-data-dir=`"$edgeProfileDir`" --no-first-run --app=http://${browseHost}:${port} --window-size=1600,1000 --window-position=50,50 --app-title=`"ColdFlow | 3D Digital Twin`"" `
        -PassThru -Wait

    if (Test-Path $edgeProfileDir) {
        Remove-Item -Recurse -Force $edgeProfileDir -ErrorAction SilentlyContinue
    }

    Write-Host "`n[Supervisor] 3D Digital Twin window was closed by user." -ForegroundColor Cyan
} else {
    Write-Host "      Edge not found; opening in default system browser..." -ForegroundColor Yellow
    Start-Process "http://${browseHost}:${port}"
    Write-Host "Press ENTER to terminate ColdFlow Server..." -ForegroundColor Yellow
    [void][System.Console]::ReadLine()
}

# 7. Clean Shutdown
Write-Host "[Supervisor] Initiating clean shutdown of Java backend (PID: $($javaProc.Id))..." -ForegroundColor Yellow
try {
    Invoke-RestMethod -Uri "http://${browseHost}:${port}/api/shutdown" -Method Post -TimeoutSec 2 -ErrorAction SilentlyContinue | Out-Null
} catch {}

Start-Sleep -Milliseconds 600
if (-not $javaProc.HasExited) {
    Stop-Process -Id $javaProc.Id -Force -ErrorAction SilentlyContinue
}
Write-Host "[Supervisor] ColdFlow system shutdown complete. No orphaned processes remain." -ForegroundColor Green
