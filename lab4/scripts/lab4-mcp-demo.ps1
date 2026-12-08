$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    node scripts/lab4/mcp-demo.mjs
    if ($LASTEXITCODE -ne 0) { throw 'MCP demonstration failed' }
} finally { Pop-Location }
