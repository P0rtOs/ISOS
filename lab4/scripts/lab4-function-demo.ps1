$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    node scripts/lab4/function-demo.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Function Calling demonstration failed' }
} finally { Pop-Location }
