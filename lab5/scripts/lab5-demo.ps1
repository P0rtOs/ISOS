param([switch]$SkipBuild, [switch]$SkipTests)
$ErrorActionPreference = 'Stop'
function Invoke-Lab5Command {
    param([string]$Command, [string[]]$CommandArguments)
    # Docker uses stderr for progress; Windows PowerShell must check its exit code.
    $ErrorActionPreference = 'Continue'
    & $Command @CommandArguments 2>&1 | ForEach-Object { Write-Host $_.ToString() }
    if ($LASTEXITCODE -ne 0) { throw "$Command failed: $LASTEXITCODE" }
}
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    & (Join-Path $PSScriptRoot 'setup.ps1')
    if (-not (Test-Path -LiteralPath 'node_modules')) {
        Invoke-Lab5Command -Command 'npm.cmd' -CommandArguments @('ci','--ignore-scripts','--no-audit','--no-fund')
    }
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.runtime/browsers'
    Invoke-Lab5Command -Command 'npx.cmd' -CommandArguments @('playwright','install','chromium')
    $arguments = @('compose','up','-d','--scale','transaction-service=3','--wait','--wait-timeout','300')
    if (-not $SkipBuild) { $arguments += '--build' }
    Invoke-Lab5Command -Command 'docker' -CommandArguments $arguments
    Invoke-Lab5Command -Command 'node' -CommandArguments @('scripts/security/demos.mjs','all')
    if (-not $SkipTests) { & (Join-Path $PSScriptRoot 'lab5-tests.ps1') }
    Write-Host 'Lab5 ready. Open http://localhost:8482 for real Keycloak browser login.'
} finally { Pop-Location }
