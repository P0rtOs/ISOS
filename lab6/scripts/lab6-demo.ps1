param([switch]$SkipBuild, [switch]$SkipTests)
$ErrorActionPreference = 'Stop'
function Invoke-Lab6 {
    param([string]$Command, [string[]]$Arguments)
    $ErrorActionPreference = 'Continue'
    & $Command @Arguments 2>&1 | ForEach-Object { Write-Host $_.ToString() }
    if ($LASTEXITCODE -ne 0) { throw "$Command failed: $LASTEXITCODE" }
}
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    Invoke-Lab6 node @('scripts/security/setup.mjs')
    Invoke-Lab6 npm.cmd @('ci', '--ignore-scripts', '--no-audit', '--no-fund')
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.runtime/browsers'
    Invoke-Lab6 npx.cmd @('playwright', 'install', 'chromium')
    $arguments = @('compose', 'up', '-d', '--scale', 'transaction-service=3', '--wait', '--wait-timeout', '360')
    if (-not $SkipBuild) { $arguments += '--build' }
    Invoke-Lab6 docker $arguments
    Invoke-Lab6 npm.cmd @('run', 'test:config')
    if (-not $SkipTests) {
        Invoke-Lab6 npm.cmd @('run', 'check')
        Invoke-Lab6 npm.cmd @('test')
        Invoke-Lab6 npm.cmd @('run', 'test:security:unit')
        Invoke-Lab6 npm.cmd @('run', 'test:observability')
        Invoke-Lab6 npm.cmd @('run', 'test:observability:live')
    }
    Write-Host 'BudgetFlow: http://localhost:8482 ; Grafana: http://localhost:8491'
} finally { Pop-Location }
