$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    node scripts/lab4/a2a-demo.mjs
    if ($LASTEXITCODE -ne 0) { throw 'A2A demonstration failed' }
} finally { Pop-Location }
