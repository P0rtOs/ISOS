param([string]$BaseUrl = 'http://localhost:8480')
. (Join-Path $PSScriptRoot 'common.ps1') -BaseUrl $BaseUrl
foreach ($prefix in @('users','transactions','budgets','analytics','notifications')) {
    $health = Invoke-BudgetApi GET "/api/$prefix/health"
    Assert-Budget ($health.status -eq 'ready') "$prefix is not ready"
    Write-Host "PASS health: $prefix ($($health.instanceId))"
}
$user = New-DemoUser
$null = Invoke-BudgetApi POST '/api/budgets' @{ userId = $user.id; month = '2026-10'; totalLimit = '1000.00'; currency = 'UAH' }
$body = @{ userId = $user.id; type = 'expense'; amount = '850.00'; currency = 'UAH'; categoryId = 'food'; date = '2026-10-22' }
$operation = Invoke-BudgetApi POST '/api/transactions' $body
$null = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
    param($s) $s.budget.usagePercent -eq '85.00' -and $s.summary.totalExpenses -eq '850.00' -and $s.notifications.Count -eq 1
}
Write-Host 'PASS event flow: transaction -> budget + analytics -> notification'
$null = Invoke-BudgetApi PATCH "/api/transactions/$($operation.id)" @{ amount = '300.00' }
$null = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
    param($s) $s.budget.spent -eq '300.00' -and $s.summary.totalExpenses -eq '300.00' -and $s.summary.transactionCount -eq 1
}
Write-Host 'PASS transaction update'
$null = Invoke-BudgetApi DELETE "/api/transactions/$($operation.id)"
$null = Wait-BudgetState -Fetch { Get-DemoState $user.id } -Condition {
    param($s) $s.budget.spent -eq '0.00' -and $s.summary.transactionCount -eq 0
}
Write-Host 'PASS transaction delete'
$body.userId = [guid]::NewGuid().ToString()
try {
    $null = Invoke-BudgetApi POST '/api/transactions' $body
    throw 'Expected 403 for an attempt to use another identity'
} catch {
    if ($null -eq $_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 403) { throw }
}
$invalid = @(Invoke-BudgetApi GET "/api/transactions?userId=$($user.id)" | ForEach-Object { $_ })
Assert-Budget ($invalid.Count -eq 0) 'Transaction for a missing user was saved'
Write-Host 'PASS JWT identity binding rejects a substituted userId before saving'
Write-Host 'All smoke tests passed.'
