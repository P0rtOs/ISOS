param([string]$BaseUrl = 'http://localhost:8480', [switch]$SkipScale)
. (Join-Path $PSScriptRoot 'common.ps1') -BaseUrl $BaseUrl
$projectRoot = Split-Path $PSScriptRoot -Parent
Push-Location $projectRoot
try {
    if (-not $SkipScale) {
        docker compose up -d --scale transaction-service=3 --wait --wait-timeout 180
        if ($LASTEXITCODE -ne 0) { throw 'Docker Compose scaling failed' }
    }
    $user = New-DemoUser
    $ids = @()
    foreach ($amount in @('10.10','20.20','30.30')) {
        $operation = Invoke-BudgetApi POST '/api/transactions' @{
            userId = $user.id; type = 'expense'; amount = $amount; currency = 'UAH'; categoryId = 'food'; date = '2026-10-22'
        }
        $ids += $operation.id
    }
    $instances = @()
    $readInstances = @()
    for ($i = 0; $i -lt 30; $i++) {
        $instance = Invoke-BudgetApi GET '/api/transactions/debug/instance'
        $instances += $instance.instanceId
        $response = Invoke-WebRequest -UseBasicParsing -Uri "$script:BudgetBaseUrl/api/transactions?userId=$($user.id)" -Headers (Get-BudgetHeaders $user.id) -TimeoutSec 10
        $operations = @($response.Content | ConvertFrom-Json)
        foreach ($id in $ids) { Assert-Budget ($operations.id -contains $id) "Missing transaction $id on a replica" }
        $readInstances += $response.Headers['X-Instance-Id']
    }
    $distribution = @($instances | Group-Object)
    Assert-Budget ($distribution.Count -eq 3) "Expected 3 real replicas, saw $($distribution.Count)"
    Assert-Budget (@($readInstances | Select-Object -Unique).Count -eq 3) 'Shared data was not read from all three replicas'
    $distribution | Select-Object @{Name='InstanceId';Expression={$_.Name}}, Count | Format-Table -AutoSize
    Write-Host 'PASS: 30 requests reached 3 replicas; each replica returned the same 3 transactions.'
    docker compose ps
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose status failed' }
} finally { Pop-Location }
