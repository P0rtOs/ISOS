param([switch]$Web)
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    $arguments = @('scripts/lab4/inspector.mjs')
    if ($Web) { $arguments += '--web' }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw 'MCP Inspector failed' }
} finally { Pop-Location }
