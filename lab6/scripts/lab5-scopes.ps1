$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try { node scripts/security/demos.mjs scopes; if ($LASTEXITCODE -ne 0) { throw 'Scopes demo failed' } } finally { Pop-Location }
