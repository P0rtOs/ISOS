$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try { node scripts/security/run-tests.mjs; if ($LASTEXITCODE -ne 0) { throw 'Lab5 tests failed; inspect .runtime/lab5-*.log' } } finally { Pop-Location }
