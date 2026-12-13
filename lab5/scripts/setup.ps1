$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    node scripts/security/setup.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Lab5 setup failed' }
} finally { Pop-Location }
