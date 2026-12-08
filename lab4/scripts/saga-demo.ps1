param(
    [string]$BaseUrl = 'http://localhost:8280',
    [ValidateSet('all','success','failure','timeout')][string]$Scenario = 'all'
)
. (Join-Path $PSScriptRoot 'common.ps1') -BaseUrl $BaseUrl
$scenarios = if ($Scenario -eq 'all') { @('success','failure','timeout') } else { @($Scenario) }
$results = @()
foreach ($name in $scenarios) {
    $user = New-DemoUser
    $null = Invoke-BudgetApi POST '/api/budgets' @{ userId = $user.id; month = '2026-10'; totalLimit = '1000.00'; currency = 'UAH' }
    $baseline = if ($name -eq 'success') { '0.00' } else { '100.00' }
    if ($baseline -eq '100.00') {
        $null = Invoke-BudgetApi POST '/api/transactions' @{
            userId = $user.id; type = 'expense'; amount = '100.00'; currency = 'UAH'; categoryId = 'food'; date = '2026-10-27'
        }
        $null = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
            param($s) $s.budget.spent -eq '100.00' -and $s.summary.totalExpenses -eq '100.00'
        }
    }
    $before = Get-DemoState $user.id
    $mode = switch ($name) { 'success' { 'none' } 'failure' { 'reject' } 'timeout' { 'timeout' } }
    $saga = Invoke-BudgetApi POST '/api/transactions/sagas' @{
        userId = $user.id; type = 'expense'; amount = '850.00'; currency = 'UAH'; categoryId = 'food'; date = '2026-10-27'; failureMode = $mode
    }
    Write-Host "[$name] Source SQL committed. Saga: $($saga.sagaId), transaction: $($saga.transactionId)"
    $provisional = $null
    if ($name -eq 'timeout') {
        $provisional = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
            param($s) $s.summary.totalExpenses -eq '950.00' -and $s.budget.spent -eq '100.00'
        }
        Write-Host '[timeout] Before compensation: Analytics = 950.00, Budget = 100.00. Waiting for the persisted deadline.'
    }
    $expectedStatus = if ($name -eq 'success') { 'succeeded' } else { 'compensated' }
    $finished = Wait-BudgetState -Fetch { Invoke-BudgetApi GET "/api/transactions/sagas/$($saga.sagaId)" } -Condition {
        param($s) $s.status -eq $expectedStatus
    } -TimeoutSeconds 120
    $expectedAmount = if ($name -eq 'success') { '850.00' } else { '100.00' }
    $after = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
        param($s) $s.budget.spent -eq $expectedAmount -and $s.summary.totalExpenses -eq $expectedAmount
    }
    $sourceExists = $true
    try { $null = Invoke-BudgetApi GET "/api/transactions/$($saga.transactionId)" } catch {
        if ($null -ne $_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 404) { $sourceExists = $false } else { throw }
    }
    if ($name -eq 'success') {
        Assert-Budget $sourceExists 'Successful source transaction is missing'
    } else {
        Assert-Budget (-not $sourceExists) 'Failed source transaction was not physically deleted'
        Assert-Budget ($after.summary.transactionCount -eq 1) 'Original transaction must be preserved'
        Assert-Budget ($finished.compensatedSteps.Count -eq 2) 'Both consumers must confirm compensation'
        Assert-Budget ($after.notifications.Count -eq 0) 'Rolled-back budget thresholds leaked a notification'
    }
    $results += [pscustomobject]@{
        scenario = $name; userId = $user.id; saga = $finished; before = $before;
        provisional = $provisional; after = $after; sourceExists = $sourceExists
    }
    Write-Host "PASS [$name]: $($finished.status); Budget=$($after.budget.spent); Analytics=$($after.summary.totalExpenses); sourceExists=$sourceExists"
}
$runtime = Join-Path (Split-Path $PSScriptRoot -Parent) '.runtime'
$null = New-Item -ItemType Directory -Path $runtime -Force
$json = ConvertTo-Json -InputObject @($results) -Depth 15
[System.IO.File]::WriteAllText((Join-Path $runtime 'saga-demo.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
$results | Select-Object scenario, @{Name='Status';Expression={$_.saga.status}},
    @{Name='Budget';Expression={$_.after.budget.spent}}, @{Name='Analytics';Expression={$_.after.summary.totalExpenses}}, sourceExists | Format-Table -AutoSize
Write-Host 'Evidence saved to .runtime/saga-demo.json'
