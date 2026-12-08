$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$envPath = Join-Path $projectRoot '.env'
if (Test-Path -LiteralPath $envPath) {
    Write-Host '.env already exists; keeping the existing local credentials.'
    exit 0
}
$content = Get-Content -LiteralPath (Join-Path $projectRoot '.env.example') -Raw
$random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try {
    foreach ($key in @('POSTGRES_PASSWORD','USERS_DB_PASSWORD','TRANSACTIONS_DB_PASSWORD','BUDGETS_DB_PASSWORD','ANALYTICS_DB_PASSWORD','NOTIFICATIONS_DB_PASSWORD','RABBITMQ_PASSWORD','LAB4_ACCESS_TOKEN')) {
        $bytes = New-Object byte[] 24
        $random.GetBytes($bytes)
        $password = ([System.BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
        $content = $content.Replace("$key=CHANGE_ME", "$key=$password")
    }
} finally { $random.Dispose() }
[System.IO.File]::WriteAllText($envPath, $content, (New-Object System.Text.UTF8Encoding($false)))
Write-Host 'Created .env with random local credentials. Start with: docker compose up -d --build --wait'
