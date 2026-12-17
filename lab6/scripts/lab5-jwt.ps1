$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try { node scripts/security/demos.mjs jwt; if ($LASTEXITCODE -ne 0) { throw 'JWT demo failed' } } finally { Pop-Location }
