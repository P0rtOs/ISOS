param([switch]$SkipBuild, [switch]$CpuOnly)
$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 can treat normal native stderr progress as a terminating
# error when the caller redirects output. Check native exit codes explicitly.
function Invoke-Lab4Command {
    param([string]$Command, [string[]]$CommandArguments)
    $ErrorActionPreference = 'Continue'
    & $Command @CommandArguments 2>&1 | ForEach-Object { Write-Host $_.ToString() }
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE" }
}
Push-Location (Split-Path $PSScriptRoot -Parent)
$previousProvider = $env:LLM_PROVIDER
try {
    & (Join-Path $PSScriptRoot 'setup.ps1')
    if (-not (Test-Path -LiteralPath 'node_modules')) {
        Invoke-Lab4Command -Command 'npm.cmd' -CommandArguments @('ci','--ignore-scripts','--no-fund','--no-audit')
    }
    # The main demonstration always uses local inference, even with an older .env.
    $env:LLM_PROVIDER = 'ollama'
    $composeFiles = @('compose','-f','compose.yaml')
    if (-not $CpuOnly -and (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
        $composeFiles += @('-f','compose.gpu.yaml')
        Write-Host 'Local Ollama: NVIDIA GPU acceleration enabled.'
    } else { Write-Host 'Local Ollama: CPU execution selected.' }
    $composeArguments = $composeFiles + @('up','-d','--scale','transaction-service=3','--wait','--wait-timeout','240')
    if (-not $SkipBuild) { $composeArguments += '--build' }
    Invoke-Lab4Command -Command 'docker' -CommandArguments $composeArguments
    # Already installed weights are reused without contacting a registry.
    Invoke-Lab4Command -Command 'node' -CommandArguments @('scripts/lab4/prepare-ollama.mjs')
    & (Join-Path $PSScriptRoot 'lab4-function-demo.ps1')
    & (Join-Path $PSScriptRoot 'lab4-mcp-demo.ps1')
    & (Join-Path $PSScriptRoot 'lab4-a2a-demo.ps1')
    Write-Host 'All three Lab4 demonstrations passed. Evidence is in .runtime/lab4-*.json.'
} finally { $env:LLM_PROVIDER = $previousProvider; Pop-Location }
