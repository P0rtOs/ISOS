$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try { node scripts/security/demos.mjs cors; if ($LASTEXITCODE -ne 0) { throw 'CORS demo failed' } } finally { Pop-Location }
